const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), { execFileSync } = require('child_process');
const Core = require('../shared/core.js'); const Z = require('../main/zip'); const R = require('../main/resources'); const { segment, audit } = require('../main/segment');
const ASR = require('../main/asr'); const { Projects } = require('../main/projects'); const M = require('../main/media'); const MEM = require('../main/memory');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ts-'));

test('zip extraction works and blocks path traversal', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'ok.zip'), Core.makeZip([{ name: 'a/b.txt', data: 'hello' }]));
  const files = await Z.extract(path.join(d, 'ok.zip'), path.join(d, 'out')); assert.strictEqual(fs.readFileSync(files[0], 'utf8'), 'hello');
  fs.writeFileSync(path.join(d, 'bad.zip'), Core.makeZip([{ name: '../evil.txt', data: 'x' }]));
  await assert.rejects(Z.extract(path.join(d, 'bad.zip'), path.join(d, 'out2')), /Unsafe path/);
  // deflate-compressed entries (made by python when available; Windows runners have `python`)
  const py = "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED);z.writestr('x/y.bin','abc'*5000);z.close()";
  let made = false; for (const exe of ['python3', 'python']) { try { execFileSync(exe, ['-c', py, path.join(d, 'df.zip')], { stdio: 'ignore' }); made = true; break; } catch { } }
  if (made) { const f2 = await Z.extract(path.join(d, 'df.zip'), path.join(d, 'out3')); assert.strictEqual(fs.statSync(f2[0]).size, 15000); }
});

test('downloader resumes after interruption and verifies sha256', async () => {
  const body = crypto.randomBytes(300000), sha = crypto.createHash('sha256').update(body).digest('hex'); let calls = 0, ranges = [];
  const srv = http.createServer((req, res) => {
    calls++; const r = req.headers.range; let start = 0; if (r) { start = +r.match(/bytes=(\d+)-/)[1]; ranges.push(start); }
    res.writeHead(r ? 206 : 200, { 'Content-Length': body.length - start }); const part = body.subarray(start);
    if (calls === 1) { res.write(part.subarray(0, 100000)); setTimeout(() => res.destroy(), 20); } else res.end(part);
  }).listen(0); const url = `http://127.0.0.1:${srv.address().port}/f.bin`; const d = tmp(), dest = path.join(d, 'f.bin');
  await R.download({ url, dest, sha256: sha, size: body.length, retries: 3 }); srv.close();
  assert.ok(ranges.length >= 1 && ranges[0] > 0, 'resumed with a Range request'); assert.ok(fs.readFileSync(dest).equals(body));
  const again = await R.download({ url: 'http://127.0.0.1:1/never', dest, sha256: sha, size: body.length }); assert.ok(again.reused);
  fs.rmSync(dest); const srv2 = http.createServer((q, s) => { s.writeHead(200); s.end(body); }).listen(0);
  await assert.rejects(R.download({ url: `http://127.0.0.1:${srv2.address().port}/`, dest, sha256: 'a'.repeat(64), size: body.length, retries: 0 }), /Checksum mismatch/); srv2.close();
  assert.ok(!fs.existsSync(dest), 'bad file never installed');
});

test('whisper JSON parsing: words, punctuation, sound events, probabilities, normalisation', () => {
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.json'), 'utf8'));
  const r = ASR.parseWhisperJson(j, 10); const w = r.words;
  assert.strictEqual(w[4].t, 'Americans,'); assert.ok(Math.abs(w[0].s - 10) < 1e-9); assert.strictEqual(w[w.length - 1].kind, 'sound');
  assert.ok(w.every((x) => x.e > x.s) && w.every((x, i) => i === 0 || x.s >= w[i - 1].e - 1e-9)); assert.ok(Math.abs(w[0].conf - 0.9) < 1e-9); assert.strictEqual(r.language, 'en');
});

test('segmentation: pauses, sentences, length; timings untouched; audit flags loops', () => {
  const mk = (t, s, e) => ({ t, s, e }); const ws = [mk('Hello', 0, .4), mk('there.', .4, .9), mk('How', 1, 1.2), mk('are', 1.2, 1.4), mk('you?', 1.4, 1.8), mk('Fine', 4, 4.4)];
  const L = segment(ws); assert.strictEqual(L.length, 2); assert.strictEqual(L[0].words.length, 5); assert.strictEqual(L[0].words[2].s, 1);
  const loop = Array.from({ length: 9 }, (_, i) => mk('la', i, i + .5)); const L2 = segment(loop); const iss = audit(L2, 20); assert.ok(iss.some((x) => x.flags.includes('repeat-loop')));
  const a = segment([{ t: 'a', s: 0, e: 1, speaker: 1 }, { t: 'b', s: 1, e: 2, speaker: 2 }]); assert.strictEqual(a.length, 2);
});

test('projects: atomic save, backup, corruption recovery', () => {
  const root = tmp(); fs.mkdirSync(path.join(root, 'Projects')); fs.mkdirSync(path.join(root, 'Backups')); const P = new Projects(root);
  P.save({ id: 'p1', name: 'one', lines: [1, 2], updatedAt: 1 }); P.lastBackup.clear(); P.save({ id: 'p1', name: 'one', lines: [1, 2, 3], updatedAt: 2 });
  fs.writeFileSync(path.join(P.folder('p1'), 'project.json'), '{broken');
  const r = P.load('p1'); assert.ok(r.recovered); assert.strictEqual(r.project.lines.length, 2);
  assert.throws(() => P.folder('../x'));
});

const ff = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('media + full pipeline with a stand-in engine', { skip: !ff }, async () => {
  process.env.TS_FFMPEG = 'ffmpeg'; process.env.TS_FFPROBE = 'ffprobe';
  const root = tmp(), d = tmp(); const src = path.join(d, 'tone.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=8', '-f', 'lavfi', '-i', 'color=c=black:s=160x120:d=8', '-shortest', '-y', src]);
  const t = M.tools('/nonexistent'); const info = await M.probe(t, src); assert.ok(info.video && info.audio.length === 1 && Math.abs(info.durationSec - 8) < .3);
  await assert.rejects(M.probe(t, __filename), /could not be read|no audio/);
  const plan = M.chunkPlan(new Float32Array(100000).fill(0.1), 4000, 900); assert.ok(plan.length >= 4 && plan[0][0] === 0 && plan[plan.length - 1][1] === 4000);
  // build ctx like main.js does
  R.ensureDirs(root); const { JsonStore } = require('../main/jsonstore'); const { Setup } = require('../main/setup'); const pipeline = require('../main/pipeline');
  const eng = path.join(d, 'whisper-cli'); fs.copyFileSync(path.join(__dirname, 'fixtures', 'fake-whisper.js'), eng); fs.chmodSync(eng, 0o755);
  const model = path.join(root, 'Models', 'm.bin'); fs.writeFileSync(model, 'x'); const caps = await ASR.capabilities(eng); assert.ok(caps.ok && caps.vad && caps.splitOnWord && caps.noGpu);
  const ctx = { root, asciiRoot: root, resDir: d, manifest: {}, registry: new R.Registry(path.join(root, 'Settings', 'registry.json')), projects: new Projects(root), store: new JsonStore(path.join(root, 'Settings')) };
  ctx.setup = new Setup(ctx); ctx.setup.state = { done: true, profile: { minFreeMBToStart: 1 }, engine: { backend: 'cpu', exe: eng, caps, cpuExe: eng, cpuCaps: caps, model: 'test', modelPath: model, threads: 2 } };
  ctx.store.put('corrections', { id: 'c1', from: 'jon', to: 'Yiannis', lang: 'el', scope: 'language' });
  const events = []; const proj = await pipeline.processFile(ctx, { srcPath: src, name: 'Test Show', lang: 'auto' }, (e) => events.push(e), new AbortController().signal);
  assert.strictEqual(proj.lang, 'el'); assert.strictEqual(proj.processing.languageSource, 'detected'); assert.strictEqual(proj.processing.prompt, 'Yiannis');
  const text = proj.lines.map((l) => Core.lineText(l, 'orig')).join(' '); assert.match(text, /ask not what your country can do for you\./); assert.ok(proj.lines.some((l) => l.words.some((w) => w.kind === 'sound')));
  assert.ok(proj.lines.every((l) => l.words.every((w) => w.e > w.s))); assert.ok(events.some((e) => e.stage === 'Transcribing') && events.at(-1).done);
  const files = fs.readdirSync(proj.processing.exports.dir); for (const e of ['srt', 'vtt', 'ass', 'txt', 'json']) assert.ok(files.some((f) => f.endsWith('.' + e)), e);
  assert.ok(fs.statSync(path.join(root, 'Projects', proj.id, 'peaks.bin')).size > 1000); assert.ok(fs.existsSync(src), 'original untouched');
  assert.strictEqual(ctx.projects.load(proj.id).project.lines.length, proj.lines.length);
  // engine failure surfaces a clear error and leaves the project recoverable
  process.env.FAKE_FAIL = '1'; await assert.rejects(pipeline.processFile(ctx, { srcPath: src, name: 'x', lang: 'el' }, () => { }, new AbortController().signal), /Speech engine failed/); delete process.env.FAKE_FAIL;
  // cancellation
  const ac = new AbortController(); ac.abort(); await assert.rejects(pipeline.processFile(ctx, { srcPath: src, name: 'x', lang: 'el' }, () => { }, ac.signal), /Cancelled/);
});
test('memory helper reports sane values', async () => { assert.ok(MEM.freeMB() > 0 && MEM.totalMB() >= MEM.freeMB()); assert.strictEqual(await MEM.waitForMemory(1), true); });

test('correction memory scopes', () => {
  const c = (id, from, to, scope, extra = {}) => ({ id, from, to, lang: 'el', scope, ...extra });
  const mem = [c(1, 'jon', 'Yiannis', 'language'), c(2, 'teh', 'the', 'auto'), c(3, 'foo', 'Foo', 'auto'), c(4, 'foo', 'Foo', 'auto'), c(5, 'x', 'Y', 'once'), c(6, 'p', 'P', 'project', { pid: 'a' }), c(7, 'off', 'Off', 'global', { disabled: true })];
  const r = Core.memoryRules(mem, 'el', 'b'); assert.strictEqual(r.get('jon'), 'Yiannis'); assert.strictEqual(r.get('foo'), 'Foo');
  assert.ok(!r.has('teh') && !r.has('x') && !r.has('p') && !r.has('off'));
  assert.ok(Core.memoryRules(mem, 'el', 'a').has('p')); assert.ok(!Core.memoryRules(mem, 'en', 'a').has('jon'));
  assert.strictEqual(Core.promptTerms(mem, 'el', 'b'), 'Yiannis, Foo');
});
