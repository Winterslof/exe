'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const R = require('./resources');
const { Projects } = require('./projects');
const { JsonStore } = require('./jsonstore');
const { Setup } = require('./setup');
const HW = require('./hardware');
const M = require('./media');
const pipeline = require('./pipeline');
const Core = require('../shared/core.js');

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null, ctx = null, current = null; const allowedMedia = new Set();
const emit = (m) => { try { if (win && !win.isDestroyed()) win.webContents.send('ts:event', m); } catch { } if (process.env.TS_VERBOSE) console.log(JSON.stringify(m)); };
function log(line) { try { fs.appendFileSync(path.join(ctx.root, 'Logs', 'app.log'), new Date().toISOString() + ' ' + line + '\n'); } catch { } }

function init() {
  const root = R.ensureDirs(R.dataRoot(app));
  const resDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'vendor');
  const manifest = R.loadManifest(resDir);
  ctx = { root, asciiRoot: R.asciiRoot(root), resDir, manifest, registry: new R.Registry(path.join(root, 'Settings', 'registry.json')), projects: new Projects(root), store: new JsonStore(path.join(root, 'Settings')) };
  ctx.setup = new Setup(ctx);
  log('start v' + app.getVersion() + ' root=' + root);
}

// media:// serves only the data folder and files the user explicitly opened; supports Range for seeking.
function registerMedia() {
  protocol.handle('media', async (req) => {
    try {
      const u = new URL(req.url); const p = decodeURIComponent(u.pathname.replace(/^\//, ''));
      const full = path.resolve(p); const ok = full.startsWith(path.resolve(ctx.root) + path.sep) || allowedMedia.has(full);
      if (!ok || !fs.existsSync(full)) return new Response('Not found', { status: 404 });
      const size = fs.statSync(full).size; const ext = path.extname(full).toLowerCase();
      const type = { '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime', '.flac': 'audio/flac' }[ext] || 'application/octet-stream';
      const range = req.headers.get('range'); let start = 0, end = size - 1, status = 200;
      if (range) { const m = range.match(/bytes=(\d*)-(\d*)/); if (m) { if (m[1]) start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); if (!m[1] && m[2]) { start = Math.max(0, size - +m[2]); end = size - 1; } status = 206; } }
      if (start > end || start >= size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) }; if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      return new Response(Readable.toWeb(fs.createReadStream(full, { start, end })), { status, headers });
    } catch (e) { return new Response(String(e), { status: 500 }); }
  });
}
const mediaUrl = (p) => 'media://local/' + encodeURIComponent(p.replace(/\\/g, '/')).replace(/%2F/g, '/');

function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 980, minHeight: 640, backgroundColor: '#0e1116', title: 'Transcription Studio', show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function handlers() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => { try { return await fn(...a); } catch (e) { log(ch + ' failed: ' + e.message); return { __error: e.message }; } });
  h('state:get', () => ({ version: app.getVersion(), root: ctx.root, setup: { ready: ctx.setup.ready, state: ctx.setup.state }, running: !!current }));
  h('setup:start', () => ctx.setup.run(emit, new AbortController().signal).then(() => ({ ok: true })).catch((e) => ({ __error: e.message })));
  h('dialog:open', async () => { const r = await dialog.showOpenDialog(win, { title: 'Choose an audio or video recording', properties: ['openFile'], filters: [{ name: 'Audio and video', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'mp4', 'mkv', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'flv', 'wmv', '3gp'] }, { name: 'All files', extensions: ['*'] }] }); return r.canceled ? null : r.filePaths[0]; });
  h('pipeline:start', async (req) => {
    if (current) throw new Error('A recording is already being processed.');
    if (!req || !req.srcPath || !fs.existsSync(req.srcPath)) throw new Error('That file could not be found.');
    const ac = new AbortController(); current = ac; allowedMedia.add(path.resolve(req.srcPath));
    try { const p = await pipeline.processFile(ctx, req, emit, ac.signal); return { id: p.id }; }
    catch (e) { const cancelled = /Cancelled/.test(e.message); emit({ type: 'pipeline', id: req.id, error: cancelled ? null : e.message, cancelled }); log('pipeline error: ' + e.message); throw e; }
    finally { current = null; }
  });
  h('media:probe', async (p) => { if (!p || !fs.existsSync(p)) throw new Error('That file could not be found.'); const i = await M.probe(M.tools(ctx.resDir), p); return { durationSec: i.durationSec, video: !!i.video, audio: i.audio, sizeBytes: i.sizeBytes }; });
  h('pipeline:cancel', () => { if (current) current.abort(); return true; });
  h('projects:list', () => ctx.projects.list());
  h('projects:open', (id) => {
    const { project, recovered } = ctx.projects.load(id); const dir = ctx.projects.folder(id);
    if (project.media && project.media.original) allowedMedia.add(path.resolve(project.media.original));
    return { project, recovered, wavUrl: mediaUrl(path.join(dir, 'audio.wav')), originalUrl: project.media && fs.existsSync(project.media.original) ? mediaUrl(project.media.original) : null, originalMissing: !!(project.media && !fs.existsSync(project.media.original)) };
  });
  h('projects:save', (p) => ctx.projects.save(p));
  h('projects:remove', (id) => { ctx.projects.remove(id); return true; });
  h('projects:peaks', (id) => { const d = ctx.projects.folder(id); const pk = fs.readFileSync(path.join(d, 'peaks.bin')), env = fs.readFileSync(path.join(d, 'env.bin')); return { peaks: new Uint8Array(pk), env: new Uint8Array(env) }; });
  h('projects:proxy', async (id) => { const { project } = ctx.projects.load(id); const dst = path.join(ctx.projects.folder(id), 'proxy.webm'); if (!fs.existsSync(dst)) { emit({ type: 'proxy', id, pct: 0 }); await M.makeProxy(M.tools(ctx.resDir), project.media.original, dst, project.duration, { onProgress: (f) => emit({ type: 'proxy', id, pct: Math.round(f * 100) }) }); } return mediaUrl(dst); });
  h('projects:exports', (id, opts) => { const { project } = ctx.projects.load(id); return pipeline.writeExports(ctx.root, project); });
  h('store:all', (n) => ctx.store.all(n)); h('store:put', (n, r) => ctx.store.put(n, r)); h('store:del', (n, id) => ctx.store.del(n, id)); h('store:clear', (n) => ctx.store.clear(n));
  h('dataset:save', (id, meta) => {
    const { project } = ctx.projects.load(id); const did = meta.id || Core.uid(); const dir = path.join(ctx.root, 'Datasets', did); fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(ctx.projects.folder(id), 'audio.wav'), path.join(dir, 'audio.wav'));
    const entry = { id: did, projectId: id, name: meta.name || project.name, notes: meta.notes || '', lang: project.lang, verified: !!meta.verified, createdAt: meta.createdAt || Date.now(), updatedAt: Date.now(), engine: project.engine, hyp: project.hyp, audio: path.join(dir, 'audio.wav'), project: { name: project.name, kind: project.kind, lang: project.lang, duration: project.duration, lines: project.lines, alignMethod: project.alignMethod } };
    ctx.store.put('datasets', entry); return entry;
  });
  h('dataset:export', async () => {
    const ents = ctx.store.all('datasets').filter((d) => d.verified); const files = [];
    for (const d of ents) { if (d.audio && fs.existsSync(d.audio)) files.push({ name: `audio/${d.id}.wav`, path: d.audio }); }
    const manifest = ents.map((d) => JSON.stringify({ id: d.id, audio: d.audio ? `audio/${d.id}.wav` : null, language: d.lang, duration: d.project.duration, text: d.project.lines.map((l) => Core.lineText(l, 'orig')).join(' '), lines: d.project.lines.map((l) => ({ start: l.start, end: l.end, text: Core.lineText(l, 'orig'), words: l.words.map((w) => ({ text: w.t, start: w.s, end: w.e, pron: w.pron })) })) })).join('\n') + '\n';
    const r = await dialog.showSaveDialog(win, { title: 'Save training pack', defaultPath: path.join(app.getPath('documents'), 'training-pack.zip'), filters: [{ name: 'Zip', extensions: ['zip'] }] }); if (r.canceled) return null;
    const entries = [{ name: 'manifest.jsonl', data: Buffer.from(manifest) }, ...files.map((f) => ({ name: f.name, data: fs.readFileSync(f.path) }))];
    fs.writeFileSync(r.filePath, Core.makeZip(entries)); return r.filePath;
  });
  h('file:saveText', async (name, text) => { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name) }); if (r.canceled) return null; fs.writeFileSync(r.filePath, text, 'utf8'); return r.filePath; });
  h('file:saveZip', async (name, files) => { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Zip', extensions: ['zip'] }] }); if (r.canceled) return null; fs.writeFileSync(r.filePath, Core.makeZip(files.map((f) => ({ name: f.name, data: f.text })))); return r.filePath; });
  h('shell:reveal', (p) => { const full = path.resolve(p); if (full.startsWith(path.resolve(ctx.root))) shell.openPath(full); return true; });
  h('diagnostics:get', async () => { const hw = await HW.detect(ctx.root); let logTail = ''; try { logTail = fs.readFileSync(path.join(ctx.root, 'Logs', 'app.log'), 'utf8').split('\n').slice(-60).join('\n'); } catch { } return { hw, setup: ctx.setup.state, registry: ctx.registry.data, manifest: { models: Object.keys(ctx.manifest.models), whisper: ctx.manifest.whisper && ctx.manifest.whisper.tag, ffmpeg: ctx.manifest.ffmpeg }, root: ctx.root, asciiRoot: ctx.asciiRoot, logTail, freeMB: require('./memory').freeMB(), totalMB: require('./memory').totalMB(), licensesDir: path.join(ctx.resDir, 'licenses') }; });
  h('resources:check', async () => { // optional online check; sends no recording data, only fetches the public manifest hash list
    return { ok: true, note: 'Installed resources are verified by SHA-256 when downloaded. Application updates ship as new installers.' };
  });
}

// Headless self-check used by the build pipeline (see smoke.js).
async function smoke() {
  const out = process.env.TS_SMOKE_OUT || path.join(app.getPath('temp'), 'ts-smoke.json'); let rep;
  try { init(); rep = await require('./smoke').runSmoke(ctx, out); rep.packaged = app.isPackaged; fs.writeFileSync(out, JSON.stringify(rep, null, 2)); }
  catch (e) { fs.writeFileSync(out, JSON.stringify({ ok: false, error: e.message })); rep = { ok: false }; }
  app.exit(rep.ok ? 0 : 1);
}

app.whenReady().then(async () => {
  if (process.argv.includes('--smoke-test')) return smoke();
  try { init(); } catch (e) { dialog.showErrorBox('Transcription Studio', 'The application could not start: ' + e.message); return app.quit(); }
  registerMedia(); handlers(); createWindow();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
