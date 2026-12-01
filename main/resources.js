'use strict';
// Paths, resource registry and a resumable, integrity-checked downloader.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');

function dataRoot(app) {
  if (process.env.TS_DATA_DIR) return process.env.TS_DATA_DIR;
  return path.join(app.getPath('documents'), 'TranscriptionProjects');
}
const SUBDIRS = ['Projects', 'Models', 'Engines', 'Dictionaries', 'Datasets', 'Exports', 'Cache', 'Backups', 'Logs', 'Settings'];
function ensureDirs(root) { SUBDIRS.forEach((d) => fs.mkdirSync(path.join(root, d), { recursive: true })); return root; }

function loadManifest(resourcesDir) {
  const p = path.join(resourcesDir, 'manifest.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function sha256File(file, onProgress) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256'); const size = fs.statSync(file).size; let done = 0;
    const s = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    s.on('data', (c) => { h.update(c); done += c.length; onProgress && onProgress(done / size); });
    s.on('error', reject); s.on('end', () => resolve(h.digest('hex')));
  });
}

// Registry: what is installed, from where, under which licence.
class Registry {
  constructor(file) { this.file = file; this.data = { resources: {}, history: [] }; try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { } }
  save() { const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.data, null, 2)); fs.renameSync(t, this.file); }
  get(id) { return this.data.resources[id]; }
  set(id, rec) { this.data.resources[id] = { ...rec, installedAt: new Date().toISOString() }; this.data.history.push({ id, at: new Date().toISOString(), sha256: rec.sha256 }); this.save(); }
  remove(id) { delete this.data.resources[id]; this.save(); }
}

// Resumable download with retry/backoff and SHA-256 verification. Never leaves a half file under the final name.
async function download({ url, dest, sha256, size, onProgress, signal, retries = 6, fetchImpl = fetch }) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && sha256) {
    if ((await sha256File(dest)) === sha256) { onProgress && onProgress(1, size, size, 'verified'); return { reused: true }; }
    fs.rmSync(dest, { force: true });
  }
  const part = dest + '.part';
  let attempt = 0, lastErr;
  while (attempt <= retries) {
    if (signal && signal.aborted) throw new Error('Cancelled');
    try {
      let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
      if (size && have > size) { fs.rmSync(part, { force: true }); have = 0; }
      if (!(size && have === size)) {
        const res = await fetchImpl(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal, redirect: 'follow' });
        if (res.status === 416) { fs.rmSync(part, { force: true }); throw new Error('Range rejected; restarting'); }
        if (!(res.status === 200 || res.status === 206)) throw new Error('HTTP ' + res.status);
        if (res.status === 200 && have) { fs.rmSync(part, { force: true }); have = 0; }
        const total = size || (+res.headers.get('content-length') || 0) + have;
        const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
        let got = have;
        await new Promise((resolve, reject) => {
          const rs = Readable.fromWeb(res.body);
          rs.on('data', (c) => { got += c.length; onProgress && onProgress(total ? got / total : 0, got, total, 'downloading'); });
          rs.on('error', reject); out.on('error', reject); out.on('finish', resolve);
          rs.pipe(out);
        });
      }
      if (size && fs.statSync(part).size !== size) throw new Error('Incomplete download');
      onProgress && onProgress(1, size, size, 'verifying');
      if (sha256) {
        const got = await sha256File(part);
        if (got !== sha256) { fs.rmSync(part, { force: true }); throw new Error('Checksum mismatch (expected ' + sha256.slice(0, 12) + '…, got ' + got.slice(0, 12) + '…)'); }
      }
      fs.renameSync(part, dest);
      return { reused: false };
    } catch (e) {
      lastErr = e; if (signal && signal.aborted) throw new Error('Cancelled');
      attempt++; if (attempt > retries) break;
      await new Promise((r) => setTimeout(r, Math.min(30000, 1000 * 2 ** attempt)));
    }
  }
  throw new Error('Download failed: ' + (lastErr && lastErr.message));
}
// whisper.cpp reads argv in the ANSI code page on Windows, so non-ASCII profile paths would break it.
// If the data root has such characters, expose it through an ASCII directory junction (no admin rights needed).
function asciiRoot(root) {
  if (/^[\x00-\x7f]*$/.test(root) || process.platform !== 'win32') return root;
  const alias = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'TranscriptionStudio');
  try {
    if (fs.existsSync(alias)) { try { if (fs.realpathSync(alias) === fs.realpathSync(root)) return alias; } catch { } try { fs.rmdirSync(alias); } catch { } }
    fs.symlinkSync(root, alias, 'junction'); return alias;
  } catch { return null; }
}
// Bundled tools live in resources/bin/<name> when packaged, and vendor/<name> in a development checkout.
function binDir(resDir, name) { const a = path.join(resDir, 'bin', name); return fs.existsSync(a) ? a : path.join(resDir, name); }
module.exports = { binDir, asciiRoot, dataRoot, ensureDirs, loadManifest, Registry, download, sha256File, SUBDIRS };
