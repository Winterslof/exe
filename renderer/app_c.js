/* ===== App part C: desktop glue — first-run setup, import, progress, memory, resources, diagnostics ===== */
const fmtBytes = (n) => (n == null ? '—' : n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? Math.round(n / 1048576) + ' MB' : Math.round(n / 1024) + ' KB');
const errText = (r) => (r && r.__error) || null;

S.setup = { ready: false, pct: 0, detail: 'Starting…', steps: [], step: 0, error: null, running: false };
S.proc = null; // { id, name, stage, pct, detail, error, done, cancelled, startedAt }
S.diag = null;

/* ---------- saving ---------- */
async function saveFile(name, data) {
  const r = typeof data === 'string' ? await api.saveText(name, data) : await api.saveZip(name, data);
  if (r && r.__error) { toast('Could not save: ' + r.__error); return false; }
  return !!r;
}

/* ---------- backend events ---------- */
api.onEvent((m) => {
  if (m.type === 'setup') {
    Object.assign(S.setup, { pct: m.pct ?? S.setup.pct, detail: m.detail || S.setup.detail, steps: m.steps || S.setup.steps, step: m.step ?? S.setup.step, error: m.error || null });
    if (m.done) { S.setup.ready = true; S.setup.running = false; if (S.view === 'setup') { S.view = 'dashboard'; render(); return; } }
    if (m.error) S.setup.running = false;
    if (S.view === 'setup') updateSetupView();
  } else if (m.type === 'pipeline') {
    const P = S.proc; if (!P || (m.id && P.id !== m.id)) return;
    if (m.stage) P.stage = m.stage; if (m.pct != null) P.pct = m.pct; if (m.detail) P.detail = m.detail;
    if (m.error) P.error = m.error; if (m.cancelled) P.cancelled = true; if (m.done) P.done = true;
    if (S.view === 'processing') updateProcessingView();
  } else if (m.type === 'proxy') {
    toast('Preparing a preview copy of this video…');
  }
});

/* ---------- first-run setup ---------- */
function viewSetup() {
  const s = S.setup;
  return `<div class="setupwrap"><h1>Setting up Transcription Studio</h1>
  <p class="sub">This happens once. Your computer is checked, the speech model is downloaded (a few hundred MB, resumable) and everything is tested with a real recording. Your recordings never leave this computer.</p>
  <div class="card"><div class="prog"><i id="setupBar" style="width:${s.pct}%"></i></div>
  <div class="help" id="setupDetail" style="margin:8px 0">${esc(s.detail)}</div><ol id="setupSteps" class="steps">${(s.steps || []).map((n, i) => `<li class="${i < s.step ? 'done' : i === s.step ? 'cur' : ''}">${esc(n)}</li>`).join('')}</ol></div>
  <div id="setupErr">${s.error ? setupErrorHtml(s.error) : ''}</div></div>`;
}
const setupErrorHtml = (e) => `<div class="note bad"><b>Setup could not finish.</b><div style="margin:6px 0">${esc(e)}</div><div class="help">Nothing is broken: completed downloads are kept and resume where they stopped. Check your internet connection and free disk space, then try again.</div><div class="row" style="margin-top:10px"><button class="btn pri" data-act="setupRetry">Try again</button><button class="btn" data-act="nav" data-v="diagnostics">Diagnostics</button></div></div>`;
function updateSetupView() {
  const s = S.setup; const b = $('#setupBar'); if (!b) return;
  b.style.width = s.pct + '%'; $('#setupDetail').textContent = s.detail;
  $('#setupSteps').innerHTML = (s.steps || []).map((n, i) => `<li class="${i < s.step ? 'done' : i === s.step ? 'cur' : ''}">${esc(n)}</li>`).join('');
  $('#setupErr').innerHTML = s.error ? setupErrorHtml(s.error) : '';
}
async function runSetup() {
  if (S.setup.running) return; S.setup.running = true; S.setup.error = null; S.setup.detail = 'Starting…';
  const r = await api.startSetup();
  if (r && r.__error) { S.setup.running = false; S.setup.error = r.__error; if (S.view === 'setup') updateSetupView(); }
}

/* ---------- dashboard / import ---------- */
function viewDashboard() {
  const verified = S.datasets.filter(d => d.verified);
  return `<h1>Transcription Studio</h1><p class="sub">Choose a recording. It is transcribed on this computer, word timings are added, subtitles are written, and the project is saved for editing.</p>
  <div class="drop" id="drop" data-act="pick"><div class="big">⬆</div><b>Drop an audio or video file here, or click to choose one</b><div class="help">MP3, WAV, M4A, FLAC, OGG, MP4, MKV, MOV, WEBM, TS and more · nothing is uploaded anywhere</div></div>
  <div class="grid g3" style="margin:16px 0"><div class="stat"><b>${S.projects.length}</b><span>projects</span></div><div class="stat"><b>${S.corr.length}</b><span>corrections remembered</span></div><div class="stat"><b>${verified.length}</b><span>verified dataset examples</span></div></div>
  ${S.setup.ready ? '' : `<div class="note warn">Setup has not finished. <button class="btn sm" data-act="nav" data-v="setup">Open setup</button></div>`}
  <h2>Projects</h2><div class="list">${S.projects.length ? S.projects.map(p => `<div class="item"><div class="grow"><div class="t">${esc(p.name)}</div><div class="m">${esc(C.langName(p.lang))} · ${dur(p.duration)} · ${p.lines} lines · ${p.status === 'ready' ? 'edited ' + ago(p.updatedAt) : '<span class="chip warn">unfinished</span>'}${p.recovered ? ' · <span class="chip warn">recovered from backup</span>' : ''}</div></div>
   <button class="btn sm pri" data-act="openProject" data-id="${p.id}">Open</button><button class="btn sm" data-act="projFolder" data-id="${p.id}">Exports folder</button><button class="btn sm danger" data-act="delProject" data-id="${p.id}">Delete</button></div>`).join('') : '<div class="empty">No projects yet. Choose a recording above to begin.</div>'}</div>`;
}
async function pickAndImport() {
  if (!S.setup.ready) { toast('Setup is still running.'); return go('setup'); }
  const p = await api.pickFile(); if (p && p.__error) return toast(p.__error); if (p) importPath(p);
}
function handleFile(file) {
  if (!file) return; const p = api.pathForFile(file);
  if (!p) return toast('Could not read that file path.'); if (!S.setup.ready) { toast('Setup is still running.'); return go('setup'); } importPath(p);
}
async function importPath(srcPath) {
  if (S.proc && !S.proc.done && !S.proc.error && !S.proc.cancelled) return toast('A recording is already being processed.');
  busy('Reading the file…'); const info = await api.probe(srcPath); closeModal();
  if (info && info.__error) return toast(info.__error);
  const base = srcPath.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  S.pending = { srcPath, info, name: base };
  const tracks = info.audio.length > 1 ? `<label class="f">Audio track</label><select id="iTrack">${info.audio.map(a => `<option value="${a.ordinal}">Track ${a.ordinal + 1} · ${esc(a.lang || 'unknown language')} · ${a.channels || '?'} ch · ${esc(a.codec || '')}</option>`).join('')}</select>` : '';
  modal(`<h2>Transcribe this recording</h2><div class="row"><span class="chip">${info.video ? '🎬' : '🎧'} ${esc(srcPath.split(/[\\/]/).pop())}</span><span class="chip">${dur(info.durationSec)}</span><span class="chip">${fmtBytes(info.sizeBytes)}</span></div>
   <div class="grid g2" style="margin-top:10px"><div><label class="f">Project name</label><input type="text" id="iName" value="${esc(base)}"></div><div><label class="f">Spoken language</label><select id="iLang">${langOpts('auto', true)}</select></div></div>${tracks}
   <div class="help" style="margin-top:8px">Automatic: the language is detected on the part of the recording with the most speech. Choose the language yourself if you know it — that is more reliable for dubbed or noisy material.</div>
   <div class="help" style="margin-top:6px">Typical speed on a laptop processor is roughly real time or slower; long files are processed in chunks and can be cancelled safely.</div>
   <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="startTranscribe">Start transcribing</button></div>`);
}
async function startTranscribe() {
  const P = S.pending; if (!P) return;
  const req = { id: C.uid() + C.uid().slice(0, 4), srcPath: P.srcPath, name: ($('#iName').value || P.name).trim(), lang: $('#iLang').value, audioOrdinal: $('#iTrack') ? +$('#iTrack').value : 0, segmentation: {} };
  closeModal(); S.pending = null;
  S.proc = { id: req.id, name: req.name, stage: 'Starting', pct: 0, detail: '', startedAt: Date.now() }; S.view = 'processing'; render();
  try {
    const r = await api.startPipeline(req);
    if (r && r.__error) { if (!/Cancelled/.test(r.__error)) S.proc.error = S.proc.error || r.__error; S.proc.cancelled = /Cancelled/.test(r.__error); S.projects = await api.projects.list(); if (S.view === 'processing') updateProcessingView(); return; }
    S.projects = await api.projects.list(); S.log = await Store.all('log'); S.proc.done = true; S.proc.projectId = r.id;
    if (S.view === 'processing') updateProcessingView();
  } catch (e) { S.proc.error = e.message; if (S.view === 'processing') updateProcessingView(); }
}
function viewProcessing() {
  const P = S.proc; if (!P) return viewDashboard();
  return `<h1>${P.done ? 'Finished' : P.error ? 'Something went wrong' : P.cancelled ? 'Cancelled' : 'Transcribing'}: ${esc(P.name)}</h1><div class="card" id="procCard">${procBody()}</div>`;
}
function procBody() {
  const P = S.proc, secs = Math.round((Date.now() - P.startedAt) / 1000);
  if (P.error) return `<div class="note bad"><b>${esc(P.error)}</b></div><div class="help" style="margin:8px 0">Progress made so far is kept. Starting the same file again resumes from the last finished chunk.</div><div class="row"><button class="btn pri" data-act="nav" data-v="dashboard">Back to Home</button><button class="btn" data-act="nav" data-v="diagnostics">Diagnostics</button></div>`;
  if (P.cancelled) return `<div class="note">Cancelled. Anything already transcribed is kept; start the file again to continue.</div><div class="row" style="margin-top:10px"><button class="btn pri" data-act="nav" data-v="dashboard">Back to Home</button></div>`;
  if (P.done) return `<div class="note ok">Subtitles and the project are saved.</div><div class="row" style="margin-top:12px"><button class="btn pri" data-act="openProject" data-id="${P.projectId || P.id}">Open in editor</button><button class="btn" data-act="projFolder" data-id="${P.projectId || P.id}">Show subtitle files</button><button class="btn" data-act="nav" data-v="dashboard">Home</button></div>`;
  return `<div class="prog"><i style="width:${Math.max(2, P.pct || 0)}%"></i></div><div style="margin:10px 0"><b>${esc(P.stage)}</b> <span class="help">· ${Math.round(P.pct || 0)}% · ${dur(secs)} elapsed</span></div><div class="help">${esc(P.detail || '')}</div><div class="row" style="margin-top:12px"><button class="btn danger" data-act="cancelProc">Cancel</button><span class="help">You can leave this screen; processing continues.</span></div>`;
}
function updateProcessingView() {
  const c = $('#procCard'); if (!c) return render(); const P = S.proc;
  if (P.done || P.error || P.cancelled) return render(); c.innerHTML = procBody();
}
setInterval(() => { if (S.view === 'processing' && S.proc && !S.proc.done && !S.proc.error && !S.proc.cancelled) updateProcessingView(); }, 1000);

/* ---------- opening projects ---------- */
async function openProject(id) {
  busy('Opening project…'); const r = await api.projects.open(id); closeModal();
  if (r && r.__error) return toast('Could not open: ' + r.__error);
  const p = r.project; const an = await loadAnalysis(p.id, p.duration);
  p.mediaKey = p.id; mountMedia(r.originalUrl || r.wavUrl, p.kind === 'video' && !!r.originalUrl, r.wavUrl);
  if (r.recovered) toast('This project was recovered from its automatic backup.', 5000);
  if (r.originalMissing) toast('The original file has moved; playing the working audio copy.', 5000);
  S.an = an; S.p = p; S.sel = null; S.undo = []; S.redo = []; S.stopAt = null; S.loop = null; S.curL = S.curW = -1;
  reindex(); S.view = 'studio'; render(); fitView(); seek(0);
}
async function openInStudio(p) { return openProject(p.id); }

/* ---------- memory (learned corrections) ---------- */
const SCOPES = [['auto', 'Automatic (after 2 identical fixes)'], ['global', 'Always'], ['language', 'This language only'], ['project', 'This project only'], ['once', 'Once only'], ['disabled', 'Never apply']];
function viewMemory() {
  const rules = C.memoryRules ? C.memoryRules(S.corr, null) : new Map();
  const terms = C.promptTerms ? C.promptTerms(S.corr, null) : [];
  return `<h1>Correction memory</h1><p class="sub">Every word you correct in the editor is remembered here. Corrections you repeat are applied to future transcripts and the recognised names and terms are given to the speech engine as a hint. This is a decoding hint and a find-and-replace list — it does <b>not</b> retrain the model.</p>
  <div class="grid g3" style="margin-bottom:14px"><div class="stat"><b>${S.corr.length}</b><span>corrections stored</span></div><div class="stat"><b>${rules.size}</b><span>rules active now</span></div><div class="stat"><b>${terms.length}</b><span>terms sent as a hint</span></div></div>
  <div class="row" style="margin-bottom:12px"><button class="btn" data-act="corrExport">Export</button><button class="btn danger" data-act="corrClear">Delete all</button></div>
  <div class="list">${S.corr.length ? S.corr.slice(0, 400).map(c => `<div class="item"><div class="grow"><div class="t">${esc(c.from)} → ${esc(c.to)}</div><div class="m">${esc(C.langName(c.lang || 'und'))} · ${ago(c.ts)}</div></div><select data-corrscope="${c.id}" style="width:auto">${SCOPES.map(([k, n]) => `<option value="${k}" ${(c.scope || 'auto') === k ? 'selected' : ''}>${n}</option>`).join('')}</select><button class="btn sm danger" data-act="corrDel" data-id="${c.id}">Delete</button></div>`).join('') : '<div class="empty">Nothing learned yet. Correct a word in the editor and it appears here.</div>'}</div>`;
}

/* ---------- resources & diagnostics ---------- */
function viewResources() {
  const d = S.diag; if (!d) { loadDiag(); return `<h1>Resources</h1><p class="sub">Reading this computer…</p>`; }
  const st = d.setup || {}, hw = d.hw || {}, eng = st.engine || {}, pr = st.profile || {};
  const row = (k, v) => `<div class="kv"><span>${k}</span><b>${esc(v == null || v === '' ? '—' : v)}</b></div>`;
  return `<h1>Resources</h1><p class="sub">What this computer has, and what Transcription Studio chose to use. Everything is stored under <code>${esc(d.root)}</code>.</p>
  <div class="grid g2"><div class="card"><h3>This computer</h3>${row('Processor', hw.cpu && hw.cpu.model)}${row('Cores (physical / logical)', hw.cpu && hw.cpu.physicalCores + ' / ' + hw.cpu.logicalThreads)}${row('Memory', fmtBytes((d.totalMB || 0) * 1048576) + ' total · ' + fmtBytes((d.freeMB || 0) * 1048576) + ' free')}${row('Graphics', (hw.gpus || []).map(g => g.name).join(', ') + (hw.nvidia ? ' · ' + hw.nvidia.vramTotalMB + ' MB video memory' : ''))}${row('Free disk space', hw.disk && hw.disk.freeGB + ' GB')}${row('Windows', hw.os && hw.os.caption)}</div>
  <div class="card"><h3>What is being used</h3>${row('Speech model', eng.model)}${row('Model file', eng.modelPath && eng.modelPath.split(/[\\/]/).pop())}${row('Engine', eng.backend === 'cuda' ? 'GPU (CUDA) with processor fallback' : 'Processor')}${row('Threads', pr.threads)}${row('Chosen for', hw.ram ? 'this computer\'s ' + Math.round(hw.ram.totalMB / 1024) + ' GB of memory' : '')}${row('Setup finished', st.done ? 'yes' : 'no')}</div></div>
  <div class="card" style="margin-top:14px"><h3>Memory safety</h3><div class="help">Recordings are processed in sequential chunks. If free memory drops too low, the current chunk is paused, retried with fewer threads and, if needed, the run stops with a clear message instead of freezing the computer. Chunk progress is checkpointed so work resumes after a cancel or a crash.</div></div>
  <div class="row" style="margin-top:14px"><button class="btn" data-act="openRoot">Open data folder</button><button class="btn" data-act="setupRetry">Re-run setup check</button></div>`;
}
async function loadDiag() { const r = await api.diagnostics(); if (r && r.__error) { toast(r.__error); S.diag = { root: '', setup: {}, hw: {} }; } else S.diag = r; if (S.view === 'resources' || S.view === 'diagnostics') render(); }
function viewDiagnostics() {
  const d = S.diag; if (!d) { loadDiag(); return `<h1>Diagnostics</h1><p class="sub">Collecting information…</p>`; }
  const report = JSON.stringify({ app: S.version, setup: d.setup, hw: d.hw, manifest: d.manifest, registry: d.registry }, null, 2);
  return `<h1>Diagnostics</h1><p class="sub">Everything here stays on this computer. If something goes wrong, copy this report to whoever is helping you.</p>
  <div class="row" style="margin-bottom:10px"><button class="btn" data-act="diagRefresh">Refresh</button><button class="btn" data-act="diagSave">Save report…</button><button class="btn" data-act="openRoot">Open data folder</button></div>
  <h3>Recent log</h3><textarea class="prev" readonly rows="12" style="max-height:none">${esc(d.logTail || '(empty)')}</textarea>
  <h3>System report</h3><textarea class="prev" readonly rows="14" style="max-height:none" id="diagReport">${esc(report)}</textarea>
  <h3>Licences</h3><div class="help">FFmpeg (LGPL build), whisper.cpp (MIT), the Whisper and Silero models (MIT) and Electron (MIT) are included or downloaded. Full notices are in <code>${esc(d.licensesDir || '')}</code>.</div>`;
}

/* ---------- datasets (desktop versions) ---------- */
async function saveDs() {
  const p = S.p, prev = S.datasets.find(d => d.id === p.dsId);
  const r = await api.dataset.saveFromProject(p.id, { id: p.dsId, name: $('#dsName').value.trim() || p.name, notes: $('#dsNotes').value.trim(), verified: $('#dsVer').checked, createdAt: prev && prev.createdAt });
  if (r && r.__error) return toast('Could not save: ' + r.__error);
  await saveProject(); p.dsId = r.id; await saveProject(); S.datasets = await Store.all('datasets'); logEvent(prev ? 'Updated dataset example' : 'Added dataset example', r.name, r.verified ? 'verified' : 'unverified', p.id); closeModal(); toast('Saved to datasets.');
}
Object.assign(ACT, {
  pick: pickAndImport, dsSave: saveDs, startTranscribe,
  setupRetry: () => { S.setup.error = null; S.setup.ready = false; S.view = 'setup'; render(); runSetup(); },
  cancelProc: () => { api.cancelPipeline(); toast('Cancelling…'); },
  projFolder: async el => { const r = await api.projects.open(el.dataset.id); if (r && r.project && r.project.processing && r.project.processing.exports) api.revealPath(r.project.processing.exports.dir); else toast('No subtitle folder recorded for this project.'); },
  delProject: async el => { const p = S.projects.find(x => x.id === el.dataset.id); modal(`<h2>Delete “${esc(p ? p.name : '')}”?</h2><div class="help">The project, its working audio and its subtitle files in the data folder are removed. Your original recording is not touched.</div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn danger" data-act="delProjectYes" data-id="${el.dataset.id}">Delete</button></div>`); },
  delProjectYes: async el => { closeModal(); await api.projects.remove(el.dataset.id); if (S.p && S.p.id === el.dataset.id) S.p = null; S.projects = await api.projects.list(); render(); },
  corrDel: async el => { S.corr = S.corr.filter(c => c.id !== el.dataset.id); await Store.del('corrections', el.dataset.id); render(); },
  corrClear: () => modal(`<h2>Delete all learned corrections?</h2><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn danger" data-act="corrClearYes">Delete all</button></div>`),
  corrClearYes: async () => { closeModal(); S.corr = []; await Store.clear('corrections'); render(); },
  openRoot: () => { if (S.diag && S.diag.root) api.revealPath(S.diag.root); else loadDiag().then(() => S.diag && api.revealPath(S.diag.root)); },
  diagRefresh: () => { S.diag = null; render(); },
  diagSave: () => saveText('transcription-studio-diagnostics.txt', ($('#diagReport') ? $('#diagReport').value : '') + '\n\n' + (S.diag ? S.diag.logTail : '')),
  dsOpen: async el => { const d = S.datasets.find(x => x.id === el.dataset.id); if (d && d.projectId) openProject(d.projectId); else toast('This example has no linked project.'); },
  dsDel: async el => { S.datasets = S.datasets.filter(d => d.id !== el.dataset.id); await Store.del('datasets', el.dataset.id); render(); },
  trainPack: async () => { const r = await api.dataset.exportTraining(); if (r && r.__error) toast(r.__error); else if (r) toast('Training pack saved.'); },
  dsAdd: () => { go('dashboard'); },
});
document.addEventListener('change', e => {
  const t = e.target; if (!t.dataset || !t.dataset.corrscope) return;
  const c = S.corr.find(x => x.id === t.dataset.corrscope); if (c) { c.scope = t.value; Store.put('corrections', c); }
});

/* ---------- views that need the web-only engine are replaced ---------- */
function viewModels() { return viewMemory(); }
function viewApi() { return viewDashboard(); }
function afterModels() { }

/* ---------- boot ---------- */
(async function boot() {
  try { const th = localStorage.getItem('ts-theme'); if (th === 'light') document.documentElement.classList.add('light'); } catch { }
  readColors();
  const st = await api.getState(); S.version = st && st.version;
  const [pl, ds, co, lg] = await Promise.all([api.projects.list(), Store.all('datasets'), Store.all('corrections'), Store.all('log')]);
  S.projects = Array.isArray(pl) ? pl : []; S.datasets = ds; S.corr = co; S.log = lg.sort((a, b) => b.ts - a.ts);
  S.setup.ready = !!(st && st.setup && st.setup.ready);
  if (!S.setup.ready) { S.view = 'setup'; render(); runSetup(); } else { S.view = 'dashboard'; render(); }
})().catch((e) => { document.body.innerHTML = '<pre style="padding:20px;color:#f66">The interface failed to start: ' + String(e && e.message) + '</pre>'; });
