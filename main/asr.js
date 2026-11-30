'use strict';
// whisper.cpp runner and output parser. Runs as a child process so all model memory is released when it exits.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function findExe(dir) {
  const want = process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'main'];
  const walk = (d, depth) => {
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const n of want) { const hit = entries.find((e) => e.isFile() && e.name === n); if (hit) return path.join(d, n); }
    if (depth > 3) return null;
    for (const e of entries) if (e.isDirectory()) { const r = walk(path.join(d, e.name), depth + 1); if (r) return r; }
    return null;
  };
  return walk(dir, 0);
}

function capture(exe, args, timeout = 20000) {
  return new Promise((resolve) => {
    let out = ''; let p;
    try { p = spawn(exe, args, { windowsHide: true, cwd: path.dirname(exe) }); } catch (e) { return resolve({ ok: false, out: String(e) }); }
    const t = setTimeout(() => { try { p.kill(); } catch { } }, timeout);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, out: String(e) }); });
    p.on('close', (c) => { clearTimeout(t); resolve({ ok: true, code: c, out }); });
  });
}
async function capabilities(exe) {
  const r = await capture(exe, ['-h']);
  const t = r.out || '';
  const has = (f) => new RegExp('(^|\\s)' + f.replace(/[-]/g, '\\-') + '(,|\\s|=)').test(t);
  return { ok: r.ok && /usage|-m FNAME|--model/i.test(t), vad: has('--vad'), prompt: has('--prompt'), noGpu: has('-ng') || has('--no-gpu'), splitOnWord: has('-sow') || has('--split-on-word'), printProgress: has('-pp') || has('--print-progress'), helpText: t.slice(0, 200) };
}

const SOUND = /^[\[(♪*].*[\])♪*]$|^♪+$/;
function parseWhisperJson(json, offsetSec = 0) {
  const words = [];
  const tr = json.transcription || [];
  for (const e of tr) {
    const raw = String(e.text || ''); const text = raw.trim();
    if (!text) continue;
    const from = (e.offsets ? e.offsets.from : 0) / 1000 + offsetSec, to = (e.offsets ? e.offsets.to : 0) / 1000 + offsetSec;
    const ps = (e.tokens || []).filter((t) => !/^\[_/.test(t.text || '') && typeof t.p === 'number').map((t) => t.p);
    const conf = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : undefined;
    if (SOUND.test(text)) { words.push({ t: text, s: from, e: Math.max(to, from + 0.05), kind: 'sound', conf }); continue; }
    const punctOnly = !/[\p{L}\p{N}]/u.test(text);
    if (punctOnly && words.length && words[words.length - 1].kind !== 'sound') { const w = words[words.length - 1]; w.t += text; w.e = Math.max(w.e, to); continue; }
    words.push({ t: text, s: from, e: Math.max(to, from + 0.02), conf });
  }
  // Boundary normalisation: no negative durations and no overlap of consecutive words in one stream.
  let fixed = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i], p = words[i - 1];
    if (p && w.s < p.e) { if (p.e - w.s < 0.5) { w.s = p.e; fixed++; } }
    if (w.e < w.s + 0.02) w.e = w.s + 0.02;
    w.s = Math.round(w.s * 1000) / 1000; w.e = Math.round(w.e * 1000) / 1000; w.a0 = w.s; w.a1 = w.e;
  }
  return { words, language: json.result && json.result.language, normalised: fixed };
}

function buildArgs({ model, wav, outBase, lang, threads, prompt, vadModel, caps, gpu }) {
  const a = ['-m', model, '-f', wav, '-l', lang || 'auto', '-t', String(threads), '-ml', '1', '-ojf', '-of', outBase];
  if (caps.splitOnWord) a.push('-sow');
  if (caps.printProgress) a.push('-pp');
  if (!gpu && caps.noGpu) a.push('-ng');
  if (prompt && caps.prompt) a.push('--prompt', prompt);
  if (vadModel && caps.vad) a.push('--vad', '--vad-model', vadModel);
  return a;
}

function transcribeChunk(opts) {
  const { exe, wav, outBase, offsetSec = 0, onProgress, signal } = opts;
  return new Promise((resolve, reject) => {
    const args = buildArgs(opts); let log = '';
    const p = spawn(exe, args, { windowsHide: true, cwd: path.dirname(exe) });
    const started = Date.now();
    const onData = (d) => { const s = String(d); log = (log + s).slice(-8000); const m = s.match(/progress\s*=\s*(\d+)%/g); if (m && onProgress) onProgress(+m[m.length - 1].match(/(\d+)/)[1] / 100); };
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    const kill = () => { try { p.kill(); } catch { } };
    if (signal) signal.addEventListener('abort', kill, { once: true });
    p.on('error', (e) => reject(new Error('Speech engine could not start: ' + e.message)));
    p.on('close', (code) => {
      if (signal && signal.aborted) return reject(new Error(signal.reason === 'memory' ? 'MEMORY_PRESSURE' : 'Cancelled'));
      const jf = outBase + '.json';
      if (code !== 0 || !fs.existsSync(jf)) return reject(Object.assign(new Error('Speech engine failed (exit ' + code + '). ' + log.split('\n').filter(Boolean).slice(-3).join(' | ')), { engineLog: log, exitCode: code }));
      try {
        const j = JSON.parse(fs.readFileSync(jf, 'utf8')); const r = parseWhisperJson(j, offsetSec);
        resolve({ ...r, ms: Date.now() - started, systemInfo: j.systeminfo, log });
      } catch (e) { reject(new Error('Could not read the speech engine output: ' + e.message)); }
    });
  });
}
async function detectLanguage(exe, model, wav, threads) {
  const r = await capture(exe, ['-m', model, '-f', wav, '-dl', '-t', String(threads)], 120000);
  const m = (r.out || '').match(/auto-detected language:\s*([a-z]{2,3})\s*\(p\s*=\s*([\d.]+)\)/i);
  return m ? { code: m[1].toLowerCase(), prob: +m[2] } : null;
}
module.exports = { detectLanguage, findExe, capabilities, parseWhisperJson, buildArgs, transcribeChunk, capture };
