'use strict';
// Real end-to-end self-check (no mocks): provision, then run the bundled test recording through the production pipeline.
const fs = require('fs');
const path = require('path');
const Core = require('../shared/core.js');
const pipeline = require('./pipeline');

async function runSmoke(ctx, out) {
  const rep = { ok: false, steps: [], startedAt: new Date().toISOString() };
  try {
    rep.root = ctx.root;
    await ctx.setup.run((m) => { if (m.type === 'setup' && m.detail && rep.steps[rep.steps.length - 1] !== m.detail) rep.steps.push(m.detail); if (process.env.TS_VERBOSE && m.detail) console.log(m.pct + '% ' + m.detail); }, new AbortController().signal);
    const st = ctx.setup.state;
    rep.setup = { engine: { backend: st.engine.backend, model: st.engine.model, gpuNote: st.engine.gpuNote, caps: { vad: st.engine.caps.vad, prompt: st.engine.caps.prompt, splitOnWord: st.engine.caps.splitOnWord } }, selfTest: st.selfTest, hw: st.hw };
    const proj = await pipeline.processFile(ctx, { srcPath: path.join(ctx.resDir, 'selftest.wav'), name: 'selftest', lang: 'en' }, () => { }, new AbortController().signal);
    const text = proj.lines.map((l) => Core.lineText(l, 'orig')).join(' ');
    rep.pipeline = { lines: proj.lines.length, words: proj.processing.wordCount, text, seconds: proj.processing.seconds, exports: proj.processing.exports.files, minFreeMemoryMB: proj.processing.minFreeMemoryMB, alignMethod: proj.alignMethod, wordSample: proj.lines[0] && proj.lines[0].words.slice(0, 8).map((w) => [w.t, w.s, w.e, w.conf != null ? +w.conf.toFixed(2) : null]) };
    rep.ok = /ask not what your country can do for you/i.test(text) && proj.lines.every((l) => l.words.every((w) => w.e > w.s));
    rep.reload = ctx.projects.load(proj.id).project.lines.length === proj.lines.length;
    if (!rep.ok) rep.error = 'Transcript did not match the known test recording: ' + text;
  } catch (e) { rep.error = e.message; rep.stack = String(e.stack).split('\n').slice(0, 5); }
  rep.finishedAt = new Date().toISOString();
  fs.writeFileSync(out, JSON.stringify(rep, null, 2));
  return rep;
}
module.exports = { runSmoke };
