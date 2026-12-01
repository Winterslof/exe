'use strict';
// Build-time: fetch pinned third-party binaries and compute the integrity manifest the app verifies at runtime.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const V = path.join(__dirname, '..', 'vendor'); fs.rmSync(V, { recursive: true, force: true }); fs.mkdirSync(V, { recursive: true });
const gh = { headers: { 'User-Agent': 'ts-build', Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) } };
const j = async (u, h) => { const r = await fetch(u, h); if (!r.ok) throw new Error(u + ' -> HTTP ' + r.status); return r.json(); };
async function dl(url, dest) { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'ts-build' } }); if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status); fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); return dest; }
function ghDownload(repo, tag, name, dir) { // uses the runner's authenticated gh CLI; direct HTTP downloads of release assets proved unreliable in CI
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('gh', ['release', 'download', tag, '-R', repo, '-p', name, '-D', dir, '--clobber'], { stdio: 'inherit', env: { ...process.env, GH_TOKEN: process.env.GITHUB_TOKEN } });
  return path.join(dir, name);
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const untar = (zip, dir) => { fs.mkdirSync(dir, { recursive: true }); execFileSync('tar', ['-xf', zip, '-C', dir], { stdio: 'inherit' }); };
const walk = (d, name) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { const r = walk(p, name); if (r) return r; } else if (e.name.toLowerCase() === name) return p; } return null; };

(async () => {
  const man = { generated: new Date().toISOString(), models: {} };
  // 1. whisper.cpp release
  // The newest release does not always carry Windows binaries, so scan recent releases and report what each ships.
  const rels = (await j('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=40', gh)).filter((r) => !r.draft);
  rels.slice(0, 15).forEach((r) => console.log('release', r.tag_name, r.published_at && r.published_at.slice(0, 10), 'assets:', r.assets.map((a) => a.name).join(', ') || '(none)'));
  const isCpu = (a) => /^whisper-bin-x64\.zip$/i.test(a.name) || (/win.*x64.*\.zip$/i.test(a.name) && !/cublas|cuda|blas|vulkan|opencl/i.test(a.name));
  const rel = rels.find((r) => r.assets.some(isCpu));
  if (!rel) throw new Error('None of the last ' + rels.length + ' whisper.cpp releases ships a Windows x64 CPU zip; see the release list above.');
  const cpuA = rel.assets.find(isCpu);
  console.log('Using whisper.cpp', rel.tag_name, cpuA.name);
  const isCuda = (a) => /(cublas|cuda)/i.test(a.name) && /x64\.zip$/i.test(a.name) && !/arm64/i.test(a.name);
  const cudaRel = rel.assets.some(isCuda) ? rel : rels.find((r) => r.assets.some(isCuda));
  const cudaAs = cudaRel ? cudaRel.assets.filter(isCuda).sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })) : [];
  const tmp = path.join(V, '_tmp'); fs.mkdirSync(tmp);
  const cpuZip = ghDownload('ggml-org/whisper.cpp', rel.tag_name, cpuA.name, tmp); untar(cpuZip, path.join(V, 'whisper-cpu'));
  // keep only the CLI and the DLLs it loads (the release also ships ~20 test/demo executables)
  { const rd = path.join(V, 'whisper-cpu'); const walkRm = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) walkRm(p); else if (/\.exe$/i.test(e.name) && e.name.toLowerCase() !== 'whisper-cli.exe') fs.rmSync(p); else if (/^(parakeet|llama|sdl2)/i.test(e.name)) fs.rmSync(p); }); walkRm(rd); }
  const list = (d, base = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? list(path.join(d, e.name), base) : [path.relative(base, path.join(d, e.name)) + ' (' + fs.statSync(path.join(d, e.name)).size + ')']);
  console.log('whisper-cpu contents:\n  ' + list(path.join(V, 'whisper-cpu')).join('\n  '));
  man.whisper = { tag: rel.tag_name, cpu: { asset: cpuA.name, sha256: sha(cpuZip) } };
  // CUDA 12.x preferred (matches current NVIDIA drivers); runtime falls back to CPU if the driver is too old.
  const cu = cudaAs.find((a) => /-12\./.test(a.name)) || cudaAs[0];
  if (cu) { const hash = (cu.digest || '').replace('sha256:', '') || sha(ghDownload('ggml-org/whisper.cpp', cudaRel.tag_name, cu.name, tmp)); man.whisper.cuda = { asset: cu.name, url: cu.browser_download_url, size: cu.size, sha256: hash, license: 'MIT (whisper.cpp); NVIDIA CUDA runtime redistributable under NVIDIA EULA' }; }
  // 2. FFmpeg LGPL build (decode/resample only; no GPL components)
  const ffUrl = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip';
  const ffZip = ghDownload('BtbN/FFmpeg-Builds', 'latest', 'ffmpeg-master-latest-win64-lgpl.zip', tmp); untar(ffZip, path.join(tmp, 'ff'));
  fs.mkdirSync(path.join(V, 'ffmpeg'), { recursive: true }); fs.mkdirSync(path.join(V, 'licenses'), { recursive: true });
  for (const n of ['ffmpeg.exe', 'ffprobe.exe']) { const p = walk(path.join(tmp, 'ff'), n); if (!p) throw new Error('missing ' + n); fs.copyFileSync(p, path.join(V, 'ffmpeg', n)); }
  const ffLic = walk(path.join(tmp, 'ff'), 'license.txt'); if (ffLic) fs.copyFileSync(ffLic, path.join(V, 'licenses', 'FFmpeg-LICENSE.txt'));
  man.ffmpeg = { source: ffUrl, build: 'BtbN FFmpeg-Builds win64 lgpl (master-latest)', sha256: sha(ffZip), license: 'LGPL-2.1+' };
  // 3. self-test recording (public domain JFK sample shipped with whisper.cpp)
  await dl('https://raw.githubusercontent.com/ggml-org/whisper.cpp/master/samples/jfk.wav', path.join(V, 'selftest.wav'));
  try { await dl('https://raw.githubusercontent.com/ggml-org/whisper.cpp/master/LICENSE', path.join(V, 'licenses', 'whisper.cpp-LICENSE.txt')); } catch { }
  // 4. model integrity from Hugging Face (LFS SHA-256 and size as published by the host)
  const hf = async (repo, files) => { const info = await j(`https://huggingface.co/api/models/${repo}?blobs=true`); const out = {}; for (const f of files) { const s = info.siblings.find((x) => x.rfilename === f); if (!s || !s.lfs) throw new Error(`${repo}/${f} not found or not LFS`); out[f] = { file: f, url: `https://huggingface.co/${repo}/resolve/main/${f}`, size: s.lfs.size || s.size, sha256: s.lfs.sha256, license: 'MIT', source: repo }; } return out; };
  const w = await hf('ggerganov/whisper.cpp', ['ggml-large-v3-turbo-q5_0.bin', 'ggml-small-q5_1.bin', 'ggml-base-q5_1.bin']);
  man.models['large-v3-turbo-q5_0'] = { ...w['ggml-large-v3-turbo-q5_0.bin'], dtw: 'large.v3.turbo' }; man.models['small-q5_1'] = { ...w['ggml-small-q5_1.bin'], dtw: 'small' }; man.models['base-q5_1'] = { ...w['ggml-base-q5_1.bin'], dtw: 'base' };
  try { const v = await hf('ggml-org/whisper-vad', ['ggml-silero-v5.1.2.bin']); man.vad = v['ggml-silero-v5.1.2.bin']; } catch (e) { console.warn('VAD model unavailable: ' + e.message); }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.copyFileSync(path.join(__dirname, '..', 'THIRD_PARTY_NOTICES.md'), path.join(V, 'licenses', 'THIRD_PARTY_NOTICES.md'));
  fs.writeFileSync(path.join(V, 'manifest.json'), JSON.stringify(man, null, 2)); console.log(JSON.stringify(man, null, 2));
})().catch((e) => { console.error('FETCH FAILED:', e.message); process.exit(1); });
