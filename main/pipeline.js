'use strict';
// The automatic analyse → transcribe → align → segment → save → export pipeline.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Core = require('../shared/core.js');
const M = require('./media');
const ASR = require('./asr');
const MEM = require('./memory');
const HW = require('./hardware');
const { segment, audit } = require('./segment');
const { atomicWrite } = require('./projects');

const safe = (s) => String(s || 'recording').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'recording';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function promptFromMemory(corrections, lang) {
  const terms = []; const seen = new Set();
  for (const c of corrections) {
    if (c.disabled || c.scope === 'once') continue; if (c.lang && lang && c.lang !== lang && c.lang !== 'und') continue;
    const t = String(c.to || '').trim(); if (!t || t.length > 40 || seen.has(t.toLowerCase())) continue; seen.add(t.toLowerCase()); terms.push(t);
  }
  const s = terms.slice(-40).join(', '); return s.length > 220 ? s.slice(0, 220) : s;
}

function writeExports(root, project) {
  const dir = path.join(root, 'Exports', safe(project.name) + '-' + project.id.slice(0, 4)); fs.mkdirSync(dir, { recursive: true });
  const b = safe(project.name), L = project.lines, o = { title: project.name };
  const files = { [`${b}.srt`]: Core.toSRT(L, 'orig', o), [`${b}.vtt`]: Core.toVTT(L, 'orig', o), [`${b}.txt`]: Core.toTXT(L, 'orig', {}), [`${b}.ass`]: Core.toASS(L, 'orig', o, {}), [`${b}.json`]: Core.toJSONExport(project, { includeTranslation: false }) };
  Object.entries(files).forEach(([n, t]) => fs.writeFileSync(path.join(dir, n), t, 'utf8'));
  return { dir, files: Object.keys(files) };
}

async function processFile(ctx, req, emit, signal) {
  const { root, setup, projects, store } = ctx; const eng = setup.state.engine;
  if (!setup.ready) throw new Error('Setup has not finished yet.');
  const t = M.tools(ctx.resDir), id = req.id || Core.uid() + Core.uid().slice(0, 4), started = Date.now();
  const pdir = projects.create(id), stages = [];
  const stage = (name, pct, detail) => { stages.push({ name, at: Date.now() - started }); emit({ type: 'pipeline', id, stage: name, pct, detail }); };
  const say = (detail, pct) => emit({ type: 'pipeline', id, stage: stages.length ? stages[stages.length - 1].name : '', pct, detail });

  stage('Inspecting the recording', 2, req.srcPath);
  const info = await M.probe(t, req.srcPath);
  const ord = Math.min(req.audioOrdinal || 0, info.audio.length - 1);
  const proj = { id, name: req.name || path.basename(req.srcPath).replace(/\.[^.]+$/, ''), fileName: path.basename(req.srcPath), kind: info.video ? 'video' : 'audio', lang: 'und', duration: info.durationSec, lines: [], translate: { on: false, target: 'en', tone: 'natural', note: '' }, status: 'processing', createdAt: Date.now(), updatedAt: Date.now(), media: { original: req.srcPath, wav: 'audio.wav', info, audioOrdinal: ord }, alignMethod: 'pending' };
  projects.save(proj);

  const wav = path.join(pdir, 'audio.wav');
  stage('Extracting audio', 6, 'Decoding to a 16 kHz mono working copy; the original is untouched');
  await M.extractWav(t, req.srcPath, wav, ord, { duration: info.durationSec, signal, onProgress: (f) => say('Decoding audio', 6 + f * 12) });

  stage('Analysing the audio', 20, 'Waveform, loudness and speech activity');
  const an = await M.analyseWav(wav, pdir); proj.duration = an.duration;
  const notes = [];
  if (an.peakLevel < 0.02) notes.push('Very quiet recording (peak ' + (an.peakLevel * 100).toFixed(1) + '% of full scale).');
  if (an.voicedSeconds < 1) notes.push('Almost no speech-like activity was detected.');
  if (an.peakLevel > 0.99) notes.push('Possible clipping detected.');

  // Language: user override, else detect on the most speech-dense 30 s window (intros/music would mislead the first 30 s).
  let lang = req.lang && req.lang !== 'auto' ? req.lang : null, langProb = null;
  const modelA = setup.ascii(eng.modelPath), aroot = ctx.asciiRoot;
  const toA = (p) => p.replace(root, aroot);
  const wantGpu = async () => { if (eng.backend !== 'cuda') return false; const s = await HW.run('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits']); return !!s && +s.trim().split(/\r?\n/)[0] >= 1800; };
  let useGpu = await wantGpu(); let exe = useGpu ? eng.exe : eng.cpuExe, caps = useGpu ? eng.caps : eng.cpuCaps;
  const fallbackNotes = [];
  if (!useGpu && eng.backend === 'cuda') fallbackNotes.push('Not enough free GPU memory for this run; processor used.');
  if (!lang) {
    stage('Detecting language', 24, 'Sampling the most speech-dense part of the recording');
    try {
      let best = 0, bs = 0; const w = 30 * 100, e = an.env;
      if (e.length > w) { let acc = 0; const v = new Uint8Array(e.length); an.voiced.forEach((s) => { for (let i = Math.floor(s.s * 100); i < Math.min(e.length, Math.floor(s.e * 100)); i++) v[i] = 1; }); for (let i = 0; i < w; i++) acc += v[i]; best = acc; for (let i = w; i < e.length; i++) { acc += v[i] - v[i - w]; if (acc > best) { best = acc; bs = i - w + 1; } } }
      const slice = path.join(pdir, 'langprobe.wav'); await M.cutWav(t, wav, slice, bs / 100, Math.min(an.duration, bs / 100 + 30), { signal });
      const d = await ASR.detectLanguage(exe, modelA, toA(slice), eng.threads); fs.rmSync(slice, { force: true });
      if (d && d.prob >= 0.5) { lang = d.code; langProb = d.prob; } else notes.push('Language could not be determined confidently; the engine was left to decide per recording.');
    } catch (e) { if (/Cancelled/.test(e.message)) throw e; notes.push('Language detection step failed (' + e.message.slice(0, 80) + '); automatic mode used.'); }
  }

  const plan = M.chunkPlan(an.env, an.duration, 900);
  const corrections = store.all('corrections'); const prompt = promptFromMemory(corrections, lang);
  const cdir = path.join(pdir, 'chunks'); fs.mkdirSync(cdir, { recursive: true });
  const paramsHash = crypto.createHash('sha1').update(JSON.stringify({ m: eng.model, lang, prompt, plan })).digest('hex').slice(0, 12);
  let words = [], detected = lang, threads = eng.threads, norm = 0, minFree = Infinity, resumed = 0;
  proj.status = 'processing'; proj.processing = { model: eng.model, backend: useGpu ? 'cuda' : 'cpu', threads, chunks: plan.length };

  for (let ci = 0; ci < plan.length; ci++) {
    if (signal.aborted) throw new Error('Cancelled');
    const [s0, e0] = plan[ci], base = 30 + (ci / plan.length) * 58, span = 58 / plan.length;
    stage('Transcribing', base, `Part ${ci + 1} of ${plan.length} · ${eng.model} on ${useGpu ? 'GPU' : 'CPU'}`);
    const ckf = path.join(cdir, `chunk-${ci}.json`);
    if (fs.existsSync(ckf)) { try { const ck = JSON.parse(fs.readFileSync(ckf, 'utf8')); if (ck.hash === paramsHash) { words.push(...ck.words); detected = detected || ck.language; resumed++; continue; } } catch { } }
    const need = setup.state.profile.minFreeMBToStart;
    const ok = await MEM.waitForMemory(need, { signal, onWait: (f, n) => say(`Waiting for memory: ${f} MB free, ${n} MB needed — close other programs to speed this up`, base) });
    if (!ok) { threads = 2; fallbackNotes.push('Low free memory: reduced to 2 threads.'); }
    const cw = plan.length === 1 ? wav : path.join(pdir, `part-${ci}.wav`);
    if (plan.length > 1) await M.cutWav(t, wav, cw, s0, e0, { signal });
    let res = null, attempt = 0;
    while (!res) {
      const ac = new AbortController(); const onAbort = () => ac.abort(); signal.addEventListener('abort', onAbort, { once: true });
      const mon = new MEM.Monitor(350, () => ac.abort('memory')).start();
      try {
        res = await ASR.transcribeChunk({ exe, model: modelA, wav: toA(cw), outBase: toA(path.join(cdir, `out-${ci}`)), offsetSec: s0, lang: detected || 'auto', threads, prompt, vadModel: eng.vadPath ? setup.ascii(eng.vadPath) : null, caps, gpu: useGpu, signal: ac.signal, onProgress: (f) => say(`Part ${ci + 1} of ${plan.length}: ${Math.round(f * 100)}%`, base + f * span) });
      } catch (e) {
        const stat = mon.stop(); minFree = Math.min(minFree, stat.minFreeMB); signal.removeEventListener('abort', onAbort);
        if (signal.aborted) throw new Error('Cancelled');
        if (e.message === 'MEMORY_PRESSURE' && attempt < 1) { attempt++; threads = 2; fallbackNotes.push('Memory pressure: restarted part ' + (ci + 1) + ' with fewer threads.'); await MEM.waitForMemory(need, { signal, timeoutMs: 30000 }); continue; }
        if (useGpu && attempt < 2) { attempt++; useGpu = false; exe = eng.cpuExe; caps = eng.cpuCaps; fallbackNotes.push('GPU run failed (' + String(e.message).slice(0, 100) + '); switched to the processor.'); continue; }
        throw e;
      }
      const stat = mon.stop(); minFree = Math.min(minFree, stat.minFreeMB); signal.removeEventListener('abort', onAbort);
    }
    words.push(...res.words); norm += res.normalised; detected = detected || res.language;
    atomicWrite(ckf, JSON.stringify({ hash: paramsHash, language: res.language, words: res.words }));
    if (plan.length > 1) fs.rmSync(cw, { force: true });
    fs.rmSync(path.join(cdir, `out-${ci}.json`), { force: true });
  }

  stage('Building subtitles', 90, 'Deterministic segmentation; word timings are unchanged');
  words.sort((a, b) => a.s - b.s);
  const lines = segment(words, req.segmentation || {}); const issues = audit(lines, an.duration);
  proj.lines = lines; proj.lang = detected || 'und'; proj.updatedAt = Date.now(); proj.status = 'ready';
  proj.alignMethod = 'whisper.cpp token timestamps (' + eng.model + ')';
  proj.engine = 'whisper.cpp ' + eng.model; proj.hyp = lines.map((l) => Core.lineText(l, 'orig')).join('\n');
  proj.segmentation = { ...require('./segment').DEFAULTS, ...(req.segmentation || {}) };
  proj.processing = { model: eng.model, backend: useGpu ? 'cuda' : 'cpu', threads, chunks: plan.length, resumedChunks: resumed, language: proj.lang, languageProbability: langProb, languageSource: req.lang && req.lang !== 'auto' ? 'user' : 'detected', prompt: prompt || null, normalisedBoundaries: norm, minFreeMemoryMB: isFinite(minFree) ? minFree : null, totalMemoryMB: MEM.totalMB(), fallbacks: fallbackNotes, notes, issues: issues.length, wordCount: words.length, seconds: Math.round((Date.now() - started) / 100) / 10, stages, finishedAt: new Date().toISOString(), confidenceKind: 'whisper token probability (uncalibrated)' };
  if (!lines.length) proj.processing.notes.push('No speech was recognised in this recording.');
  projects.save(proj);

  stage('Writing subtitle files', 96, 'SRT, VTT, ASS, TXT and JSON');
  const ex = writeExports(root, proj); proj.processing.exports = ex; projects.save(proj);
  store.put('log', { id: Core.uid(), ts: Date.now(), action: 'Transcribed', name: proj.name, detail: `${lines.length} lines · ${proj.lang} · ${proj.processing.seconds}s · ${useGpu ? 'GPU' : 'CPU'}`, pid: id });
  emit({ type: 'pipeline', id, stage: 'Done', pct: 100, done: true, detail: ex.dir });
  return proj;
}
module.exports = { processFile, writeExports, promptFromMemory, safe };
