'use strict';
// First-run provisioning: detect hardware, fetch + verify models, prepare the GPU engine if useful, run a real self-test.
const fs = require('fs');
const path = require('path');
const R = require('./resources');
const HW = require('./hardware');
const ASR = require('./asr');
const Z = require('./zip');
const MEM = require('./memory');
const { atomicWrite } = require('./projects');

class Setup {
  constructor(ctx) { this.ctx = ctx; this.file = path.join(ctx.root, 'Settings', 'setup.json'); this.state = this.readState(); this.running = null; }
  readState() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { done: false }; } }
  write() { atomicWrite(this.file, JSON.stringify(this.state, null, 2)); }
  get ready() { return !!(this.state.done && this.state.engine && fs.existsSync(this.state.engine.modelPath)); }
  ascii(p) { return p.replace(this.ctx.root, this.ctx.asciiRoot); }

  async run(emit, signal) {
    if (this.running) return this.running;
    this.running = this._run(emit, signal).finally(() => { this.running = null; });
    return this.running;
  }
  async _run(emit, signal) {
    const { ctx } = this; const steps = ['Detecting your computer', 'Preparing folders', 'Checking the speech engine', 'Downloading the speech model', 'Downloading the voice-activity model', 'Preparing graphics acceleration', 'Testing transcription on a sample'];
    const step = (i, detail, frac = 0) => emit({ type: 'setup', step: i, steps, detail, pct: Math.round(((i + frac) / steps.length) * 100) });
    try {
      step(0, 'Reading hardware information');
      const hw = await HW.detect(ctx.root); this.state.hw = hw;
      const profile = HW.chooseProfile(hw); this.state.profile = profile;
      step(1, 'Creating project folders'); R.ensureDirs(ctx.root);
      if (!ctx.asciiRoot) throw new Error('Your Windows profile path contains characters the speech engine cannot open, and a workaround could not be created.');
      if (hw.disk && hw.disk.freeGB < 4) throw new Error('Not enough free disk space: about ' + hw.disk.freeGB + ' GB free, at least 4 GB is needed for the speech model.');

      step(2, 'Verifying bundled engine');
      const cpuExe = ASR.findExe(path.join(ctx.resDir, 'bin', 'whisper-cpu'));
      if (!cpuExe) throw new Error('The bundled speech engine is missing from this installation. Please reinstall.');
      const caps = await ASR.capabilities(cpuExe);
      if (!caps.ok) throw new Error('The bundled speech engine did not start on this computer. ' + caps.helpText);
      this.state.cpu = { exe: cpuExe, caps };

      const mf = ctx.manifest.models[profile.model]; if (!mf) throw new Error('No model entry for ' + profile.model);
      const modelPath = path.join(ctx.root, 'Models', mf.file);
      step(3, 'Downloading ' + mf.file + ' (' + Math.round(mf.size / 1048576) + ' MB)');
      await R.download({ url: mf.url, dest: modelPath, sha256: mf.sha256, size: mf.size, signal, onProgress: (f, got, tot, ph) => step(3, (ph === 'verifying' ? 'Verifying ' : 'Downloading ') + mf.file + ' — ' + Math.round(got / 1048576) + ' / ' + Math.round(tot / 1048576) + ' MB', f) });
      ctx.registry.set('model:' + profile.model, { kind: 'asr-model', file: modelPath, sha256: mf.sha256, size: mf.size, license: mf.license, source: mf.url });

      let vadPath = null; const vf = ctx.manifest.vad;
      if (vf && caps.vad) {
        vadPath = path.join(ctx.root, 'Models', vf.file);
        step(4, 'Downloading voice-activity model');
        await R.download({ url: vf.url, dest: vadPath, sha256: vf.sha256, size: vf.size, signal, onProgress: (f, g, t) => step(4, 'Downloading voice-activity model', f) });
        ctx.registry.set('vad', { kind: 'vad-model', file: vadPath, sha256: vf.sha256, size: vf.size, license: vf.license, source: vf.url });
      }

      let backend = 'cpu', exe = cpuExe, gpuNote = 'No NVIDIA GPU with enough memory was detected; using the processor.';
      const cm = ctx.manifest.whisper && ctx.manifest.whisper.cuda;
      if (profile.gpuCandidate && cm) {
        step(5, 'NVIDIA GPU found: ' + hw.nvidia.name);
        try {
          const dir = path.join(ctx.root, 'Engines', 'whisper-cuda'); let cexe = fs.existsSync(dir) ? ASR.findExe(dir) : null;
          if (!cexe) {
            const zipPath = path.join(ctx.root, 'Cache', cm.asset);
            await R.download({ url: cm.url, dest: zipPath, sha256: cm.sha256, size: cm.size, signal, onProgress: (f) => step(5, 'Downloading GPU engine', f * 0.8) });
            step(5, 'Unpacking GPU engine', 0.85); await Z.extract(zipPath, dir); fs.rmSync(zipPath, { force: true }); cexe = ASR.findExe(dir);
          }
          if (cexe) { const gc = await ASR.capabilities(cexe); if (gc.ok) { exe = cexe; backend = 'cuda'; this.state.cuda = { exe: cexe, caps: gc }; gpuNote = 'GPU engine unpacked; verifying with a real transcription.'; } else gpuNote = 'GPU engine did not start (likely an older NVIDIA driver); using the processor.'; }
        } catch (e) { if (/Cancelled/.test(e.message)) throw e; gpuNote = 'GPU engine unavailable (' + e.message + '); using the processor.'; }
      } else step(5, gpuNote);

      step(6, 'Running a real transcription of a test recording');
      const test = async (useExe, gpu, c) => {
        const out = path.join(ctx.root, 'Cache', 'selftest'); const r = await ASR.transcribeChunk({ exe: useExe, model: this.ascii(modelPath), wav: path.join(ctx.resDir, 'selftest.wav'), outBase: this.ascii(out), lang: 'en', threads: profile.threads, caps: c, gpu });
        const text = r.words.map((w) => w.t).join(' ').toLowerCase();
        return { ok: /country/.test(text), text: text.slice(0, 160), ms: r.ms, words: r.words.length, systemInfo: r.systemInfo };
      };
      let st;
      if (backend === 'cuda') {
        try { st = await test(exe, true, this.state.cuda.caps); if (!st.ok) throw new Error('GPU output did not match the test recording'); }
        catch (e) { gpuNote = 'GPU test failed (' + String(e.message).slice(0, 140) + '); using the processor.'; backend = 'cpu'; exe = cpuExe; }
      }
      if (backend === 'cpu') st = await test(cpuExe, false, caps);
      if (!st.ok) throw new Error('The self-test transcription did not produce the expected words: "' + st.text + '"');
      this.state.engine = { backend, exe, caps: backend === 'cuda' ? this.state.cuda.caps : caps, cpuExe, cpuCaps: caps, model: profile.model, modelPath, vadPath, dtw: mf.dtw || null, threads: profile.threads, gpuNote };
      this.state.selfTest = { ...st, at: new Date().toISOString() }; this.state.done = true; delete this.state.error; this.write();
      emit({ type: 'setup', step: steps.length, steps, detail: 'Ready', pct: 100, done: true });
      return this.state;
    } catch (e) {
      this.state.done = false; this.state.error = e.message; this.write();
      emit({ type: 'setup', error: e.message, steps });
      throw e;
    }
  }
}
module.exports = { Setup };
