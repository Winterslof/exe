/* ===== App part B: views, modals, glue ===== */
const NAV = [['dashboard', '🏠', 'Home'], ['studio', '🎚', 'Studio'], ['datasets', '🗂', 'Datasets'], ['memory', '🧠', 'Memory'], ['resources', '📦', 'Resources'], ['diagnostics', '🩺', 'Diagnostics'], ['history', '🕘', 'History']];
const TONES = [['natural', 'Natural & faithful'], ['dub', 'Dub-quality (speakable, lip-flap friendly)'], ['formal', 'Formal'], ['casual', 'Casual / colloquial'], ['literary', 'Literary'], ['concise', 'Concise subtitles']];

function go(view) {
  if (view === 'studio' && !S.p) { const last = S.projects[0]; if (last) return openProject(last.id); toast('Upload a recording first.'); view = 'dashboard'; }
  S.view = view; render(); if (view !== 'studio') pause();
}
function shell(inner) {
  return `<div class="shell"><nav class="side"><div class="brand"><div class="logo">♪</div><div>Transcription<br>Studio</div></div>
  ${NAV.map(([k, ic, n]) => `<button class="nav ${S.view === k ? 'on' : ''}" data-act="nav" data-v="${k}"><span class="ic">${ic}</span><span>${n}</span></button>`).join('')}
  <div class="spacer"></div><button class="nav hide-m" data-act="theme"><span class="ic">◐</span><span>Theme</span></button></nav>
  <main class="main" id="main">${inner}</main></div>`;
}
function render() {
  let inner = '';
  if (S.view === 'dashboard') inner = viewDashboard();
  else if (S.view === 'studio') inner = viewStudio();
  else if (S.view === 'datasets') inner = viewDatasets();
  else if (S.view === 'memory') inner = viewMemory();
  else if (S.view === 'resources') inner = viewResources();
  else if (S.view === 'diagnostics') inner = viewDiagnostics();
  else if (S.view === 'setup') inner = viewSetup();
  else if (S.view === 'processing') inner = viewProcessing();
  else inner = viewHistory();
  const keepScroll = $('#main') ? $('#main').scrollTop : 0;
  $('#app').innerHTML = shell(inner);
  if (S.view === 'studio') afterStudio(); else $('#main').scrollTop = 0 * keepScroll;
}

/* ---------- dashboard ---------- */
function viewDashboard() {
  const verified = S.datasets.filter(d => d.verified), hrs = verified.reduce((a, d) => a + (d.project.duration || 0), 0) / 3600;
  return `<h1>Transcription Studio</h1><p class="sub">Upload audio or video, align or import a transcript, correct it word-by-word against the waveform, translate it, and export — while every correction feeds your own datasets.</p>
  <div class="drop" id="drop" data-act="pick"><div class="big">⬆</div><b>Drop an audio or video file here</b><div class="help">or click to browse · MP3, WAV, M4A, FLAC, OGG, MP4, MOV, WEBM · analysed locally in your browser</div></div>
  <input type="file" id="file" hidden accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.mp4,.mov,.webm,.mkv">
  <div class="grid g3" style="margin:16px 0"><div class="stat"><b>${S.projects.length}</b><span>sessions</span></div><div class="stat"><b>${S.datasets.length}</b><span>dataset examples (${verified.length} verified · ${hrs.toFixed(2)} h)</span></div><div class="stat"><b>${S.corr.length}</b><span>corrections learned</span></div></div>
  ${Store.persistent ? '' : '<div class="note">Browser storage is unavailable in this view, so sessions and datasets only last until you close the tab. Use <b>Export</b> in Datasets to keep your work.</div>'}
  <h2>Recent sessions</h2><div class="list">${S.projects.length ? S.projects.slice(0, 12).map(p => `<div class="item"><div class="grow"><div class="t">${esc(p.name)}</div><div class="m">${esc(C.langName(p.lang))} · ${dur(p.duration)} · ${p.lines.length} lines · edited ${ago(p.updatedAt)}</div></div><button class="btn sm pri" data-act="openProject" data-id="${p.id}">Open</button><button class="btn sm danger" data-act="delProject" data-id="${p.id}">Delete</button></div>`).join('') : '<div class="empty">No sessions yet — drop a recording above to begin.</div>'}</div>`;
}

/* ---------- new session ---------- */
function handleFile(file) {
  if (!file) return;
  if (!/^(audio|video)\//.test(file.type) && !/\.(mp3|wav|m4a|aac|flac|ogg|opus|mp4|mov|webm|mkv)$/i.test(file.name)) { toast('That does not look like an audio or video file.'); return; }
  S.pending = { file, an: undefined, dur: 0, mode: 'paste', text: '', imp: null, label: '' };
  sessionModal();
  analyze(file, f => { const b = $('#aprog'); if (b) b.style.width = (f * 100) + '%'; }).then(async an => {
    if (!S.pending || S.pending.file !== file) return;
    S.pending.an = an; S.pending.dur = an ? an.duration : await mediaDuration(file);
    const st = $('#astat'); if (st) st.innerHTML = an ? `<span class="chip ok">Analysed</span> ${dur(an.duration)} · ${an.voiced.length} speech segments detected` + (an.duration > 2700 ? ' · <span class="chip warn">long file: editing may be slow</span>' : '') : `<span class="chip warn">Waveform unavailable</span> this codec could not be decoded here; playback and timing still work.`;
    const pr = $('#aprogw'); if (pr) pr.style.display = 'none'; const b = $('#btnCreate'); if (b) b.disabled = false;
  }).catch(() => { S.pending.an = null; const b = $('#btnCreate'); if (b) b.disabled = false; });
}
function sessionModal() {
  const P = S.pending, isV = /^video/.test(P.file.type) || /\.(mp4|mov|webm|mkv)$/i.test(P.file.name);
  modal(`<h2>New session</h2><div class="row"><span class="chip">${isV ? '🎬' : '🎧'} ${esc(P.file.name)}</span><span class="chip">${(P.file.size / 1048576).toFixed(1)} MB</span></div>
  <div id="aprogw" class="prog" style="margin:10px 0"><i id="aprog"></i></div><div id="astat" class="help" style="margin-bottom:8px">Analysing audio…</div>
  <div class="grid g2"><div><label class="f">Session name</label><input type="text" id="sName" value="${esc(P.file.name.replace(/\.[^.]+$/, ''))}"></div>
  <div><label class="f">Spoken / sung language</label><select id="sLang">${langOpts('auto', true)}</select></div></div>
  <label class="f">How should the text get here?</label>
  <div class="grid g2" id="modes">
   <div class="choice on" data-act="mode" data-m="paste"><b>Paste transcript → auto-align</b><div class="help">Paste the words (one subtitle line per row, any language or script). Word timings are fitted to the audio.</div></div>
   <div class="choice" data-act="mode" data-m="import"><b>Import SRT / VTT / JSON</b><div class="help">Bring output from any speech-recognition engine or an existing subtitle file.</div></div>
   <div class="choice" data-act="mode" data-m="empty"><b>Start empty</b><div class="help">Type while listening and tap-time each word.</div></div>
   <div class="choice off" title="Needs a speech-recognition engine"><b>Automatic speech recognition <span class="chip warn">needs engine</span></b><div class="help">No ASR model can run inside this page (model downloads and external APIs are blocked). Run one externally and import the result — see Models.</div></div>
  </div>
  <div id="modeBody" style="margin-top:10px"></div>
  <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="btnCreate" data-act="createSession" ${P.an !== undefined ? '' : 'disabled'}>Create session</button></div>`, () => modeBody());
}
function modeBody() {
  const P = S.pending, b = $('#modeBody'); if (!b) return;
  $$('#modes .choice').forEach(c => c.classList.toggle('on', c.dataset.m === P.mode));
  if (P.mode === 'paste') b.innerHTML = `<textarea id="sText" rows="7" placeholder="One line per subtitle line…" class="prev" style="max-height:none">${esc(P.text)}</textarea><div class="help">Tip: for songs, put each lyric line on its own row. Words are placed on detected vocal activity, weighted by syllables.</div>`;
  else if (P.mode === 'import') b.innerHTML = `<input type="file" id="sImp" accept=".srt,.vtt,.json,.txt"><div class="grid g2"><div><label class="f">Engine that produced it (for evaluation)</label><input type="text" id="sEng" placeholder="e.g. whisper-large-v3, human, vendor-x" value="${esc(P.label)}"></div><div><label class="f">Correction lexicon</label><label class="row" style="padding:6px 0"><input type="checkbox" id="sLex" ${S.lexOn ? 'checked' : ''}> apply my learned corrections</label></div></div><div class="help">${P.imp ? '✓ ' + esc(P.imp.name) : 'Subtitle files give line timings; word timings inside are estimated until you refine them. JSON with word times is used as-is.'}</div>`;
  else b.innerHTML = '<div class="help">An empty session opens with no lines. Use “Add line at playhead” in the Studio.</div>';
}
async function createSession() {
  const P = S.pending; if (!P) return; const name = $('#sName').value.trim() || 'Untitled', langSel = $('#sLang').value;
  if (P.mode === 'paste') P.text = $('#sText') ? $('#sText').value : P.text;
  const duration = P.dur || 1, an = P.an; let lines = [], align = 'none', hyp, engine;
  try {
    if (P.mode === 'paste') {
      const rows = P.text.split('\n').map(s => s.trim()).filter(Boolean);
      if (!rows.length) { toast('Paste some text first, or choose “Start empty”.'); return; }
      lines = C.alignLines(rows, an ? an.voiced : null, duration, an ? an.env : null); align = an ? 'energy-aligner-v1' : 'uniform';
    } else if (P.mode === 'import') {
      const f = $('#sImp') && $('#sImp').files[0]; if (!f) { toast('Choose a file to import.'); return; }
      const txt = await f.text(); engine = $('#sEng').value.trim() || undefined;
      if (/\.json$/i.test(f.name)) lines = C.linesFromJSON(JSON.parse(txt)); else if (/\.txt$/i.test(f.name)) lines = C.alignLines(txt.split('\n').filter(s => s.trim()), an ? an.voiced : null, duration, an ? an.env : null); else lines = C.cuesToLines(C.parseCues(txt));
      if (!lines.length) { toast('No usable lines found in that file.'); return; }
      align = /\.json$/i.test(f.name) ? 'imported-words' : 'imported-cues';
      if ($('#sLex') && $('#sLex').checked) applyLexicon(lines, langSel === 'auto' ? null : langSel);
      hyp = lines.map(l => C.lineText(l, 'orig')).join('\n');
    }
  } catch (e) { toast('Could not read that input: ' + e.message); return; }
  const all = lines.map(l => C.lineText(l, 'orig')).join(' ');
  let lang = langSel; if (lang === 'auto') { const sc = C.detectScript(all); lang = sc && sc !== 'latin' ? sc : 'und'; }
  const id = C.uid(), isV = /^video/.test(P.file.type) || /\.(mp4|mov|webm|mkv)$/i.test(P.file.name);
  const proj = { id, name, kind: isV ? 'video' : 'audio', lang, duration, lines, translate: { on: false, target: 'en', tone: 'natural', note: '' }, alignMethod: align, engine, hyp, createdAt: Date.now(), updatedAt: Date.now(), mediaKey: id, fileName: P.file.name };
  await Store.put('media', { id, blob: P.file, name: P.file.name, type: P.file.type });
  S.projects.unshift(proj); await Store.put('projects', proj); logEvent('Created session', name, `${P.mode} · ${lines.length} lines · ${align}`, id);
  closeModal(); S.pending = null; await openInStudio(proj, P.file, an);
}
function applyLexicon(lines, lang) {
  const m = lexicon(lang); let n = 0;
  lines.forEach(l => l.words.forEach(w => { const bare = w.t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), k = bare.toLowerCase(); if (m.has(k)) { w.t = w.t.replace(bare, m.get(k)); n++; } }));
  return n;
}
function lexicon(lang) {
  const counts = new Map();
  S.corr.forEach(c => { if (lang && c.lang && c.lang !== lang && c.lang !== 'und') return; if (/\s/.test(c.from.trim()) || /\s/.test(c.to.trim())) return; const f = c.from.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase(), t = c.to.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); if (!f || !t || f === t.toLowerCase() && c.from === c.to) return; const k = f + '\u0000' + t; counts.set(k, (counts.get(k) || 0) + 1); });
  const best = new Map();
  counts.forEach((n, k) => { const [f, t] = k.split('\u0000'); if (n >= 2 && (!best.has(f) || best.get(f).n < n)) best.set(f, { t, n }); });
  return new Map([...best].map(([f, v]) => [f, v.t]));
}
function busy(msg) { modal(`<h2>${esc(msg)}</h2><div class="prog"><i id="bprog" style="width:30%"></i></div>`); }
async function openInStudio(proj, blob, an) {
  if (an === undefined) { busy('Loading ' + proj.name + '…'); an = await analyze(blob, f => { const b = $('#bprog'); if (b) b.style.width = (f * 100) + '%'; }).catch(() => null); closeModal(); }
  mountMedia(blob, proj.kind === 'video'); S.an = an; S.p = proj; S.sel = null; S.undo = []; S.redo = []; S.stopAt = null; S.loop = null; S.curL = S.curW = -1;
  if (an && an.duration) proj.duration = an.duration; reindex(); S.view = 'studio'; render(); fitView(); seek(0);
}
async function openProject(id) {
  const p = S.projects.find(x => x.id === id); if (!p) return; const m = await Store.get('media', p.mediaKey);
  if (!m) { toast('The audio for this session is no longer stored.'); return; } await openInStudio(p, m.blob);
}

/* ---------- studio ---------- */
function viewStudio() {
  const p = S.p, tr = p.translate;
  return `<div class="topbar"><input class="name" id="pname" value="${esc(p.name)}" title="Rename session">
   <span class="chip acc" id="langchip" data-act="langMenu" style="cursor:pointer" title="Change language">🌐 ${esc(C.langName(p.lang))}</span>
   <button class="btn sm ${tr.on ? 'on' : ''}" data-act="toggleTr">⇄ Translation</button><span class="help" id="counts"></span><span style="flex:1"></span>
   <button class="btn sm" data-act="undo" title="Ctrl+Z">↶</button><button class="btn sm" data-act="redo" title="Ctrl+Shift+Z">↷</button>
   <button class="btn" data-act="saveDs">🗂 Save to dataset</button><button class="btn pri" data-act="export">Export</button></div>
  <div class="studio"><div class="left">
   <div class="card player"><div id="pl"></div>
    <div class="transport"><button class="btn sm" data-act="prevWord" title="Previous word (Alt+←)">⏮</button><button class="btn pri" id="btnPlay" data-act="toggle" style="min-width:46px;justify-content:center">▶</button><button class="btn sm" data-act="nextWord" title="Next word (Alt+→)">⏭</button>
     <span class="time"><b id="tcur">0:00.00</b> / ${C.fmtShort(p.duration)}</span><span style="flex:1"></span>
     <select id="rate" style="width:auto" title="Speed">${[0.5, 0.75, 1, 1.25, 1.5, 2].map(r => `<option ${r === S.rate ? 'selected' : ''} value="${r}">${r}×</option>`).join('')}</select>
     <input type="range" id="vol" min="0" max="1" step="0.05" value="${S.vol}" title="Volume">
     <button class="btn sm ${S.follow ? 'on' : ''}" data-act="follow" title="Follow playhead">⤓ Follow</button>
     <button class="btn sm" data-act="zoomOut">−</button><button class="btn sm" data-act="zoomIn">+</button><button class="btn sm" data-act="fit">Fit</button></div>
    <div class="wavewrap" style="margin-top:10px"><canvas id="wave"></canvas></div><canvas id="mini"></canvas>
    <div class="help" style="margin-top:6px">Click the waveform to seek · drag the purple handles of the selected word to retime · <span class="kbd">Ctrl</span>+scroll to zoom</div></div>
   <div class="card"><div class="row" style="margin-bottom:8px"><h2 style="margin:0">Transcript</h2><span style="flex:1"></span><button class="btn sm" data-act="addLine">＋ Line at playhead</button></div>
    ${tr.on ? `<div class="row" id="trbar" style="margin-bottom:8px"><span class="help">Translate</span><span class="chip">${esc(C.langName(p.lang))}</span><span>→</span><select id="trTarget" style="width:auto">${langOpts(tr.target)}</select><select id="trTone" style="width:auto">${TONES.map(([k, n]) => `<option value="${k}" ${tr.tone === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><input type="text" id="trNote" class="grow" placeholder="Context for the translator (characters, setting, glossary…)" value="${esc(tr.note)}"><span class="help">Manual translation. Automatic local translation is not included in this version.</span><div class="prog grow" id="trprogw" style="display:none"><i id="trprog"></i></div></div>` : ''}
    <div class="tr" id="tr"></div></div></div>
   <div class="card insp" id="insp"></div></div>`;
}
function afterStudio() {
  if (S.p.kind === 'video' && S.media) $('#pl').appendChild(S.media);
  renderTranscript(); renderInsp(); updateCounts(); syncPlayBtn();
  resizeWave(); wavePointer();
  const wrap = $('.wavewrap'); if (window.ResizeObserver && wrap) { let first = true; new ResizeObserver(() => { if (first) { first = false; return; } resizeWave(); }).observe(wrap); }
  $('#pname').addEventListener('change', e => { S.p.name = e.target.value.trim() || S.p.name; changed({}); });
  $('#rate').addEventListener('change', e => { S.rate = +e.target.value; S.media.playbackRate = S.rate; });
  $('#vol').addEventListener('input', e => { S.vol = +e.target.value; S.media.volume = S.vol; });
  if ($('#trTarget')) {
    $('#trTarget').addEventListener('change', e => { S.p.translate.target = e.target.value; changed({}); });
    $('#trTone').addEventListener('change', e => { S.p.translate.tone = e.target.value; changed({}); });
    $('#trNote').addEventListener('change', e => { S.p.translate.note = e.target.value; changed({}); });
  }
}
function renderTranscript() {
  const host = $('#tr'); if (!host) return; const two = S.p.translate.on;
  S.wEls = []; S.lEls = [];
  if (!S.p.lines.length) { host.innerHTML = '<div class="empty">No lines yet. Place the playhead and choose “＋ Line at playhead”, or start a new session with pasted text.</div>'; return; }
  host.innerHTML = (two ? `<div class="hdr"><span style="width:62px"></span><span style="flex:1">Original · ${esc(C.langName(S.p.lang))}</span><span style="flex:1">Translation · ${esc(C.langName(S.p.translate.target))}</span><span style="width:70px"></span></div>` : '') +
    S.p.lines.map((l, i) => `<div class="line ${two ? 'two' : ''}" data-li="${i}"><div class="ltime" data-act="seekLine" data-l="${i}" title="Play from line start">${C.fmtShort(l.start)}<br>${C.fmtShort(l.end)}</div>
    <div class="words">${l.words.map((w, j) => `<span class="w${w.conf != null && w.conf < 0.6 ? ' low' : ''}${w.v ? ' ver' : ''}${S.sel && S.sel.l === i && S.sel.w === j ? ' sel' : ''}" data-l="${i}" data-w="${j}">${esc(w.t)}</span>`).join('')}</div>
    ${two ? `<div><textarea data-tr="${i}" rows="2" placeholder="Translation…">${esc(l.tr)}</textarea></div>` : ''}
    <div class="lact"><button class="btn sm" data-act="playLine" data-l="${i}" title="Play line">▶</button><button class="btn sm" data-act="editLine" data-l="${i}" title="Edit line text">✎</button></div></div>`).join('');
  $$('.line', host).forEach((el, i) => { S.lEls[i] = el; S.wEls[i] = $$('.w', el); });
  S.curL = S.curW = -1; updateHead(T());
}
function renderInsp() {
  const el = $('#insp'); if (!el || !S.p) return;
  if (!S.sel || !S.p.lines[S.sel.l] || !S.p.lines[S.sel.l].words[S.sel.w]) {
    const nw = S.p.lines.reduce((a, l) => a + l.words.length, 0), edited = S.p.lines.reduce((a, l) => a + l.words.filter(w => w.a0 != null && (w.s !== w.a0 || w.e !== w.a1)).length, 0);
    el.innerHTML = `<h2>Inspector</h2><div class="help"><p>Click a word to jump there and play on. <b>Shift+click</b> selects without playing; <b>double-click</b> edits its text.</p></div>
    <h3>Shortcuts</h3><div class="help"><p><span class="kbd">Space</span> play / pause</p><p><span class="kbd">Alt ←/→</span> previous / next word</p><p><span class="kbd">Enter</span> play selected word</p><p><span class="kbd">T</span> tap-time: set start of selected word to now, advance</p><p><span class="kbd">Ctrl Z</span> undo</p></div>
    <h3>Session</h3><div class="help"><p>${nw} words · ${edited} retimed by you</p><p>Timing method: <b>${esc(S.p.alignMethod || '—')}</b></p></div>
    <div class="row"><button class="btn sm" data-act="realign">Re-align from text</button></div>
    <label class="f">Shift all timings (ms)</label><div class="row"><input type="number" id="shiftMs" value="0" step="10" style="width:100px"><button class="btn sm" data-act="shiftAll">Apply</button></div>`;
    return;
  }
  const { l, w } = S.sel, L = S.p.lines[l], wd = L.words[w];
  el.innerHTML = `<h2>Word</h2><div class="big">${esc(wd.t)}</div>
  <div class="row" style="margin:6px 0"><button class="btn sm pri" data-act="playWord">▶ Word</button><button class="btn sm" data-act="loopWord" title="Loop this word">↻ Loop</button><button class="btn sm" data-act="playFrom">Play from here</button></div>
  <label class="f">Text <span class="help">(a space splits the word)</span></label><input type="text" id="inT" value="${esc(wd.t)}">
  <label class="f">Pronunciation (IPA or respelling)</label><div class="row"><input type="text" id="inP" class="grow" value="${esc(wd.pron || '')}" placeholder="e.g. /ˈkɔː.li.mɛ.ra/"></div>
  <div id="inspTimes"><div class="pair"><div><label class="f">Start (s)</label><input type="number" id="inS" step="0.01" value="${wd.s.toFixed(3)}"></div><div><label class="f">End (s)</label><input type="number" id="inE" step="0.01" value="${wd.e.toFixed(3)}"></div></div></div>
  <div class="nudge">${[['s', -0.05], ['s', -0.01], ['s', 0.01], ['s', 0.05]].map(([k, d]) => `<button class="btn sm" data-act="nudge" data-k="${k}" data-d="${d}">S ${d > 0 ? '+' : ''}${d * 1000}</button>`).join('')}${[['e', -0.05], ['e', -0.01], ['e', 0.01], ['e', 0.05]].map(([k, d]) => `<button class="btn sm" data-act="nudge" data-k="${k}" data-d="${d}">E ${d > 0 ? '+' : ''}${d * 1000}</button>`).join('')}</div>
  <div class="row"><button class="btn sm" data-act="setStart">Start = playhead</button><button class="btn sm" data-act="setEnd">End = playhead</button><button class="btn sm" data-act="tap" title="T">Tap-time</button></div>
  <label class="row" style="margin:10px 0"><input type="checkbox" id="inV" ${wd.v ? 'checked' : ''}> Timing &amp; text verified by me</label>
  <h3>Structure</h3><div class="row"><button class="btn sm" data-act="addWord">＋ Word after</button><button class="btn sm" data-act="mergeNext">Merge next</button><button class="btn sm danger" data-act="delWord">Delete</button><button class="btn sm" data-act="splitLine" ${w === 0 ? 'disabled' : ''}>Split line here</button><button class="btn sm" data-act="mergeLines" ${S.p.lines[l + 1] ? '' : 'disabled'}>Merge line below</button></div>
  <div class="help" style="margin-top:8px">${wd.a0 != null ? `Machine estimate: ${wd.a0.toFixed(2)}–${wd.a1.toFixed(2)} s` : 'No machine estimate'}${wd.conf != null ? ` · confidence ${(wd.conf * 100) | 0}%` : ''}</div>`;
  $('#inT').addEventListener('change', e => setWordText(l, w, e.target.value));
  $('#inP').addEventListener('change', e => { pushUndo(); wd.pron = e.target.value.trim() || undefined; changed({}); });
  const tm = () => setWordTimes(l, w, parseFloat($('#inS').value), parseFloat($('#inE').value));
  $('#inS').addEventListener('change', tm); $('#inE').addEventListener('change', tm);
  $('#inV').addEventListener('change', e => { pushUndo(); wd.v = e.target.checked || undefined; changed({ full: true }); });
}

/* ---------- translation & language (Claude) ---------- */
async function translateLines(onlyEmpty) {
  const p = S.p, t = p.translate; if (!p.lines.length) return;
  const idx = p.lines.map((_, i) => i).filter(i => !onlyEmpty || !p.lines[i].tr.trim()); if (!idx.length) { toast('Nothing to translate.'); return; }
  const src = p.lang === 'und' ? 'the original language (detect it)' : C.langName(p.lang), tgt = C.langName(t.target);
  const tone = { natural: 'natural, faithful, idiomatic', dub: 'dub-quality: natural spoken register that could be performed aloud, matching the speaker’s attitude and rhythm, avoiding stiff literal phrasing', formal: 'formal and polite', casual: 'casual, colloquial', literary: 'literary and expressive', concise: 'concise, subtitle-friendly' }[t.tone] || 'natural';
  const bar = $('#trprog'), wrap = $('#trprogw'); if (wrap) wrap.style.display = ''; pushUndo(); let done = 0, fail = 0;
  for (let b = 0; b < idx.length; b += 25) {
    const batch = idx.slice(b, b + 25), first = batch[0];
    const ctx = []; for (let k = Math.max(0, first - 3); k < first; k++) ctx.push({ original: C.lineText(p.lines[k], 'orig'), translation: p.lines[k].tr || undefined });
    const prompt = `You are an expert subtitle translator and localisation editor. Translate from ${src} into ${tgt}.
Style: ${tone}.${t.note ? '\nProject context from the user: ' + t.note : ''}
Rules: preserve meaning, context, tone, humour and emotional expression; prefer natural idiomatic ${tgt} over literal wording; keep names consistent; keep each translation speakable and not much longer than the original; never merge, split, skip or reorder lines; fragments stay fragments consistent with their neighbours. Do not add commentary.
Preceding lines for context only (do not translate): ${JSON.stringify(ctx)}
Translate exactly ${batch.length} lines. Return ONLY a JSON array of ${batch.length} strings, in order.
${JSON.stringify(batch.map(i => C.lineText(p.lines[i], 'orig')))}`;
    let arr = null;
    for (let attempt = 0; attempt < 2 && !arr; attempt++) {
      try { const a = parseLooseJSON(await ai(prompt)); if (Array.isArray(a) && a.length === batch.length) arr = a.map(x => String(x)); } catch (e) { if (/not available|not_granted/i.test(e.message || e.code || '')) { toast('Claude translation is not available in this view.'); if (wrap) wrap.style.display = 'none'; return; } }
    }
    if (!arr) { fail += batch.length; continue; }
    batch.forEach((i, k) => { p.lines[i].tr = arr[k]; const ta = $(`textarea[data-tr="${i}"]`); if (ta) ta.value = arr[k]; });
    done += batch.length; if (bar) bar.style.width = ((b + batch.length) / idx.length * 100) + '%';
  }
  if (wrap) wrap.style.display = 'none'; changed({}); logEvent('Translated', p.name, `${done} lines → ${tgt}` + (fail ? ` (${fail} failed)` : ''), p.id);
  toast(fail ? `Translated ${done} lines; ${fail} failed — use “Fill empty” to retry.` : `Translated ${done} lines.`);
}
async function detectLang() {
  const p = S.p, text = p.lines.map(l => C.lineText(l, 'orig')).join(' ').slice(0, 900); if (!text.trim()) { toast('Add some text first — language is detected from the transcript.'); return; }
  const sc = C.detectScript(text);
  if (sc && sc !== 'latin') { p.lang = sc; changed({}); render(); toast('Detected: ' + C.langName(sc)); return; }
  try {
    const r = parseLooseJSON(await ai(`Identify the language of this text (it may contain several languages; give the dominant one). Return ONLY JSON like {"code":"fr","confidence":0.9,"mixed":false}. Use ISO 639-1 codes (639-3 if none), or "mixed" when no language dominates.\n\n${text}`, { modelTier: 'quick' }));
    if (r && C.LANGS.some(x => x[0] === r.code)) { p.lang = r.code; changed({}); render(); toast(`Detected: ${C.langName(r.code)} (${Math.round((r.confidence || 0) * 100)}%)`); } else toast('Could not decide — choose the language manually.');
  } catch (e) { toast('Language detection needs Claude, which is unavailable here — choose it manually.'); }
}
async function ipaLine() {
  if (!S.sel) return; const L = S.p.lines[S.sel.l], words = L.words.map(w => w.t);
  try {
    const arr = parseLooseJSON(await ai(`Give a broad IPA transcription for each word below as pronounced in ${C.langName(S.p.lang)} (standard pronunciation unless the line is clearly dialectal). Return ONLY a JSON array of ${words.length} strings, same order, no slashes.\n${JSON.stringify(words)}`, { modelTier: 'quick' }));
    if (!Array.isArray(arr) || arr.length !== words.length) throw new Error('bad shape'); pushUndo(); L.words.forEach((w, i) => { w.pron = String(arr[i]); }); changed({}); toast('Suggested pronunciations added — please verify them.');
  } catch (e) { toast('Pronunciation suggestions need Claude, which is unavailable or returned an unusable answer.'); }
}

/* ---------- export ---------- */
S.exp = { content: 'orig', fmt: 'srt', maxChars: 0, maxDur: 0, minDur: 0.2, ts: false, pretty: true, karaoke: false, font: 'Arial', size: 48, primary: '#ffffff', secondary: '#ffd54a', outline: '#000000', outlineW: 2.5, shadow: 1, align: 2, marginV: 40, bold: true, boxed: false, idx: 0 };
function buildExport() {
  const E = S.exp, p = S.p, base = safeName(p.name), so = p.lang, st = p.translate.target, o = { maxChars: +E.maxChars || 0, maxDur: +E.maxDur || 0, minDur: +E.minDur || 0.2, title: p.name, timestamps: E.ts };
  const style = { font: E.font, size: +E.size, primary: E.primary, secondary: E.secondary, outline: E.outline, outlineW: +E.outlineW, shadow: +E.shadow, align: +E.align, marginV: +E.marginV, bold: E.bold, boxed: E.boxed, karaoke: E.karaoke };
  const mk = (field) => ({ srt: () => C.toSRT(p.lines, field, o), vtt: () => C.toVTT(p.lines, field, o), txt: () => C.toTXT(p.lines, field, o), ass: () => C.toASS(p.lines, field, o, style), json: () => field === 'orig' ? C.toJSONExport(p, { includeTranslation: false, pretty: E.pretty }) : field === 'tr' ? JSON.stringify({ language: st, lines: p.lines.filter(l => l.tr.trim()).map(l => ({ start: l.start, end: l.end, text: l.tr.trim() })) }, null, E.pretty ? 2 : 0) : C.toJSONExport(p, { includeTranslation: true, pretty: E.pretty }) }[E.fmt])();
  const files = [], f = E.fmt;
  if (E.content === 'orig' || E.content === 'both') files.push({ name: `${base}.${so}.${f}`, text: mk('orig') });
  if (E.content === 'tr' || E.content === 'both') files.push({ name: `${base}.${st}.${f}`, text: mk('tr') });
  if (E.content === 'stack') files.push({ name: `${base}.${so}-${st}.${f}`, text: mk('both') });
  return files;
}
function exportModal() {
  const E = S.exp, p = S.p, hasTr = p.lines.some(l => l.tr && l.tr.trim());
  if (!hasTr && E.content !== 'orig') E.content = 'orig';
  const files = buildExport(); E.idx = Math.min(E.idx, files.length - 1);
  const cur = files[E.idx], sub = ['srt', 'vtt', 'ass'].includes(E.fmt);
  const inp = (k, label, type = 'number', extra = '') => `<div><label class="f">${label}</label><input type="${type}" data-ex="${k}" value="${esc(E[k])}" ${extra}></div>`;
  modal(`<h2>Export</h2>
  <div class="row"><span class="help">Content</span><div class="seg">${[['orig', 'Original'], ['tr', 'Translation'], ['both', 'Both (2 files)'], ['stack', 'Bilingual stacked']].map(([k, n]) => `<button class="${E.content === k ? 'on' : ''}" data-act="exSet" data-k="content" data-v="${k}" ${k !== 'orig' && !hasTr ? 'disabled style="opacity:.4"' : ''}>${n}</button>`).join('')}</div></div>
  <div class="row" style="margin-top:8px"><span class="help">Format</span><div class="seg">${['srt', 'vtt', 'txt', 'ass', 'json'].map(k => `<button class="${E.fmt === k ? 'on' : ''}" data-act="exSet" data-k="fmt" data-v="${k}">${k.toUpperCase()}</button>`).join('')}</div></div>
  <div class="opt" style="margin-top:10px">${sub ? inp('maxChars', 'Max characters / cue (0 = off)') + inp('maxDur', 'Max seconds / cue (0 = off)', 'number', 'step="0.5"') + inp('minDur', 'Min seconds / cue', 'number', 'step="0.1"') : ''}
   ${E.fmt === 'txt' ? `<label class="row"><input type="checkbox" data-exc="ts" ${E.ts ? 'checked' : ''}> timestamps</label>` : ''}${E.fmt === 'json' ? `<label class="row"><input type="checkbox" data-exc="pretty" ${E.pretty ? 'checked' : ''}> pretty-print</label>` : ''}</div>
  ${E.fmt === 'ass' ? `<h3>ASS style</h3><div class="opt">${inp('font', 'Font', 'text')}${inp('size', 'Size')}${inp('primary', 'Text colour', 'color')}${inp('secondary', 'Karaoke colour', 'color')}${inp('outline', 'Outline colour', 'color')}${inp('outlineW', 'Outline', 'number', 'step="0.5"')}${inp('shadow', 'Shadow', 'number', 'step="0.5"')}${inp('marginV', 'Bottom margin')}
   <div><label class="f">Position</label><select data-ex="align">${[[2, 'Bottom centre'], [8, 'Top centre'], [5, 'Middle'], [1, 'Bottom left'], [3, 'Bottom right']].map(([v, n]) => `<option value="${v}" ${+E.align === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
   <label class="row"><input type="checkbox" data-exc="bold" ${E.bold ? 'checked' : ''}> bold</label><label class="row"><input type="checkbox" data-exc="boxed" ${E.boxed ? 'checked' : ''}> opaque box</label><label class="row"><input type="checkbox" data-exc="karaoke" ${E.karaoke ? 'checked' : ''}> word-by-word karaoke</label></div>` : ''}
  <div class="row" style="margin:12px 0 6px">${files.map((f, i) => `<button class="btn sm ${i === E.idx ? 'on' : ''}" data-act="exFile" data-i="${i}">${esc(f.name)}</button>`).join('')}</div>
  <textarea class="prev" id="exPrev" readonly rows="10">${esc(cur.text.slice(0, 20000))}${cur.text.length > 20000 ? '\n…' : ''}</textarea>
  <div class="row" style="justify-content:flex-end;margin-top:12px"><span class="help grow">${sub ? 'Subtitle files are delivered inside a .zip (the host only saves certain extensions); files inside have the correct names.' : ''}</span><button class="btn" data-act="exCopy">Copy</button><button class="btn pri" data-act="exSave">Download ${files.length > 1 || sub ? '.zip' : '.' + E.fmt}</button><button class="btn" data-act="closeModal">Close</button></div>`);
  $$('[data-ex]').forEach(el => el.addEventListener('change', () => { E[el.dataset.ex] = el.value; exportModal(); }));
  $$('[data-exc]').forEach(el => el.addEventListener('change', () => { E[el.dataset.exc] = el.checked; exportModal(); }));
}

/* ---------- datasets ---------- */
function dsStats(d) { const ws = d.project.lines.flatMap(l => l.words); return { words: ws.length, pron: ws.length ? ws.filter(w => w.pron).length / ws.length : 0, human: ws.length ? ws.filter(w => w.v || (w.a0 != null && (w.s !== w.a0 || w.e !== w.a1))).length / ws.length : 0 }; }
S.dsF = { q: '', lang: '', status: '' };
function viewDatasets() {
  const F = S.dsF, list = S.datasets.filter(d => (!F.q || d.name.toLowerCase().includes(F.q.toLowerCase())) && (!F.lang || d.lang === F.lang) && (!F.status || (F.status === 'v' ? d.verified : !d.verified)));
  const ver = S.datasets.filter(d => d.verified), hrs = ver.reduce((a, d) => a + d.project.duration, 0) / 3600, langs = new Set(S.datasets.map(d => d.lang));
  const used = [...langs];
  return `<h1>Datasets</h1><p class="sub">Verified audio + transcript + word-timing examples. Reuse them for evaluation and fine-tuning. Corrections you make in normal sessions are kept separately as learning signals (see Models).</p>
  <div class="grid g3" style="margin-bottom:14px"><div class="stat"><b>${S.datasets.length}</b><span>examples</span></div><div class="stat"><b>${ver.length}</b><span>verified · ${hrs.toFixed(2)} h of audio</span></div><div class="stat"><b>${langs.size}</b><span>languages</span></div></div>
  <div class="row" style="margin-bottom:12px"><input type="text" id="dsq" class="grow" placeholder="Search examples…" value="${esc(F.q)}"><select id="dsl" style="width:auto"><option value="">All languages</option>${used.map(c => `<option value="${c}" ${F.lang === c ? 'selected' : ''}>${esc(C.langName(c))}</option>`).join('')}</select><select id="dss" style="width:auto"><option value="">Any status</option><option value="v" ${F.status === 'v' ? 'selected' : ''}>Verified</option><option value="u" ${F.status === 'u' ? 'selected' : ''}>Unverified</option></select>
   <button class="btn" data-act="dsAdd">＋ Add example</button><button class="btn" data-act="dsExport">Export JSON</button></div><input type="file" id="dsFile" hidden accept=".json">
  <div class="list">${list.length ? list.map(d => { const s = dsStats(d); return `<div class="item"><div class="grow"><div class="t">${esc(d.name)}</div><div class="m">${esc(C.langName(d.lang))} · ${dur(d.project.duration)} · ${s.words} words · pronunciation ${Math.round(s.pron * 100)}% · human-checked timing ${Math.round(s.human * 100)}%${d.engine ? ' · from ' + esc(d.engine) : ''}${d.notes ? ' · ' + esc(d.notes) : ''}</div></div>
   <span class="chip ${d.verified ? 'ok' : 'warn'}">${d.verified ? 'verified' : 'unverified'}</span>${d.noAudio ? '<span class="chip bad">no audio</span>' : ''}
   <button class="btn sm pri" data-act="dsOpen" data-id="${d.id}">${d.noAudio ? 'Attach audio' : 'Open'}</button><button class="btn sm" data-act="dsVer" data-id="${d.id}">${d.verified ? 'Unverify' : 'Verify'}</button><button class="btn sm danger" data-act="dsDel" data-id="${d.id}">Delete</button></div>`; }).join('') : `<div class="empty">${S.datasets.length ? 'No examples match the filters.' : 'No examples yet. Open a session and choose “Save to dataset”, or add one here.'}</div>`}</div>`;
}
function saveDsModal() {
  const p = S.p, ex = S.datasets.find(d => d.id === p.dsId);
  modal(`<h2>${ex ? 'Update dataset example' : 'Save to dataset'}</h2><label class="f">Example name</label><input type="text" id="dsName" value="${esc(ex ? ex.name : p.name)}">
  <label class="f">Notes (speaker, accent, recording conditions…)</label><input type="text" id="dsNotes" value="${esc(ex ? ex.notes || '' : '')}">
  <label class="row" style="margin:10px 0"><input type="checkbox" id="dsVer" ${ex ? (ex.verified ? 'checked' : '') : 'checked'}> I have checked this transcript and its timings against the audio (verified)</label>
  <div class="help">The audio, transcript, word timings, pronunciations and your timing corrections vs. the machine estimate are stored with the example.</div>
  <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="dsSave">Save</button></div>`);
}
async function saveDs() {
  const p = S.p, id = p.dsId || C.uid(), prev = S.datasets.find(d => d.id === id);
  const m = await Store.get('media', p.mediaKey);
  if (m) await Store.put('media', { id: 'ds_' + id, blob: m.blob, name: m.name, type: m.type });
  const entry = { id, name: $('#dsName').value.trim() || p.name, notes: $('#dsNotes').value.trim(), lang: p.lang, verified: $('#dsVer').checked, createdAt: prev ? prev.createdAt : Date.now(), updatedAt: Date.now(), engine: p.engine, hyp: p.hyp, mediaKey: m ? 'ds_' + id : null, noAudio: !m, fileName: p.fileName, project: JSON.parse(JSON.stringify({ name: p.name, kind: p.kind, lang: p.lang, duration: p.duration, lines: p.lines, translate: p.translate, alignMethod: p.alignMethod })) };
  p.dsId = id; await Store.put('datasets', entry); const i = S.datasets.findIndex(d => d.id === id); if (i >= 0) S.datasets[i] = entry; else S.datasets.unshift(entry);
  await saveProject(); logEvent(prev ? 'Updated dataset example' : 'Added dataset example', entry.name, entry.verified ? 'verified' : 'unverified', p.id); closeModal(); toast('Saved to datasets.');
}
async function ingestPayload(raw) {
  let data; try { data = JSON.parse(raw); } catch (e) { return { ok: false, errors: ['Not valid JSON: ' + e.message] }; }
  const items = Array.isArray(data) ? data : [data]; const out = [];
  for (const p of items) {
    const errs = C.validatePayload(p); if (errs.length) return { ok: false, errors: errs };
    let lines = p.lines ? C.linesFromJSON({ lines: p.lines }) : (p.text || '').split('\n').filter(s => s.trim()).map((t, i) => { const ws = C.evenLineWords(t, i * 2, i * 2 + 2); return { id: C.uid(), start: i * 2, end: i * 2 + 2, words: ws, tr: '' }; });
    const d = p.audio && +p.audio.duration || (lines.length ? lines[lines.length - 1].end : 0), id = C.uid();
    const entry = { id, name: (p.audio && p.audio.filename) || p.name || 'api-' + id, notes: p.notes || '', lang: p.language, verified: !!p.verified, createdAt: Date.now(), updatedAt: Date.now(), engine: p.engine || p.source, hyp: p.hypothesis, mediaKey: null, noAudio: true, source: 'api', project: { name: p.name || 'api-' + id, kind: 'audio', lang: p.language, duration: d, lines, translate: { on: false, target: 'en', tone: 'natural', note: '' }, alignMethod: p.lines ? 'external' : 'none' } };
    await Store.put('datasets', entry); S.datasets.unshift(entry); out.push(entry.name); logEvent('API ingest', entry.name, `${lines.length} lines · ${p.language}${p.verified ? ' · verified' : ''}`);
  }
  return { ok: true, names: out };
}
function downloadJSON(name, obj) { return saveText(name, JSON.stringify(obj, null, 2)); }

/* ---------- models / learning ---------- */
function viewModels() {
  const lex = lexicon(null), cor = S.corr.length, ver = S.datasets.filter(d => d.verified);
  const byLang = {}; ver.forEach(d => byLang[d.lang] = (byLang[d.lang] || 0) + d.project.duration);
  const ev = S.datasets.filter(d => d.verified && d.hyp); const groups = {};
  ev.forEach(d => { const ref = d.project.lines.map(l => C.lineText(l, 'orig')).join(' '), g = d.engine || 'unlabelled'; (groups[g] ||= []).push({ n: d.name, w: C.wer(ref, d.hyp), c: C.cer(ref, d.hyp) }); });
  const bAll = []; S.datasets.filter(d => d.verified).forEach(d => { const b = C.boundaryError(d.project.lines); if (b) bAll.push(b); });
  const bnd = bAll.length ? { n: bAll.reduce((a, b) => a + b.n, 0), med: bAll.map(b => b.median).sort((a, b) => a - b)[Math.floor(bAll.length / 2)], mean: bAll.reduce((a, b) => a + b.mean * b.n, 0) / bAll.reduce((a, b) => a + b.n, 0) } : null;
  return `<h1>Models &amp; learning</h1><p class="sub">The learning loop: <b>collect</b> recordings → <b>verify</b> transcript &amp; timings → <b>evaluate</b> engines against verified truth → <b>train</b> externally → <b>register</b> the result.</p>
  <div class="grid g2"><div class="card"><h2>Engines</h2><div class="list">
   <div class="item"><div class="grow"><div class="t">Energy-based forced aligner v1</div><div class="m">Fits pasted/imported words to vocal activity (syllable-weighted, snapped to pauses). Built in.</div></div><span class="chip ok">active</span></div>
   <div class="item"><div class="grow"><div class="t">Correction lexicon</div><div class="m">${Object.keys(Object.fromEntries(lex)).length} rule(s) learned from your repeated fixes (≥2 times).</div></div><label class="row"><input type="checkbox" id="lexOn" ${S.lexOn ? 'checked' : ''}> apply</label></div>
   <div class="item"><div class="grow"><div class="t">Claude text services</div><div class="m">Translation, language detection from text, pronunciation suggestions.</div></div><span class="chip" id="claudeChip">checking…</span></div>
   <div class="item"><div class="grow"><div class="t">Speech recognition (Whisper-class)</div><div class="m">Cannot run in this page: model files and external ASR APIs are blocked by the host. Run it externally, then import SRT/JSON.</div></div><span class="chip warn">external</span></div></div>
   <div class="note info" style="margin-top:12px"><b>Recommended hybrid pipeline</b> for hard recordings: separate vocals (Demucs) → transcribe (Whisper large-v3, language forced when known) → refine word times with CTC forced alignment (WhisperX / MMS) → import here → correct → verify → Save to dataset.</div></div>
  <div class="card"><h2>Learning signals</h2><div class="help">Every text correction you make is recorded. Repeated ones become rules applied to future imports.</div>
   <div class="grid g2" style="margin:10px 0"><div class="stat"><b>${cor}</b><span>corrections</span></div><div class="stat"><b>${lex.size}</b><span>active rules</span></div></div>
   <table><tr><th>Heard</th><th>Corrected</th></tr>${[...lex].slice(0, 8).map(([f, t]) => `<tr><td>${esc(f)}</td><td>${esc(t)}</td></tr>`).join('') || '<tr><td colspan="2" class="help">None yet — fix the same word twice and a rule appears.</td></tr>'}</table>
   <div class="row" style="margin-top:10px"><button class="btn sm" data-act="corrExport" ${cor ? '' : 'disabled'}>Export corrections (JSONL)</button><button class="btn sm danger" data-act="corrClear" ${cor ? '' : 'disabled'}>Clear</button></div></div></div>
  <div class="card" style="margin-top:14px"><h2>Evaluation</h2>
   <div class="help">Word/character error rate of imported engine output against your verified transcripts (needs examples that were imported and then verified), and how far the aligner’s word boundaries were from your corrections.</div>
   <table style="margin-top:8px"><tr><th>Engine</th><th>Examples</th><th>WER</th><th>CER</th></tr>${Object.entries(groups).map(([g, a]) => `<tr><td>${esc(g)}</td><td>${a.length}</td><td>${(a.reduce((x, y) => x + y.w, 0) / a.length * 100).toFixed(1)}%</td><td>${(a.reduce((x, y) => x + y.c, 0) / a.length * 100).toFixed(1)}%</td></tr>`).join('') || '<tr><td colspan="4" class="help">No eligible examples yet.</td></tr>'}</table>
   <div class="help" style="margin-top:8px">${bnd ? `Alignment: ${bnd.n} verified boundaries — median shift ${bnd.med.toFixed(0)} ms, mean ${bnd.mean.toFixed(0)} ms from the machine estimate.` : 'Alignment: no verified examples with machine estimates yet.'}</div></div>
  <div class="card" style="margin-top:14px"><h2>Training pack</h2><div class="help">Exports verified examples (audio + manifest with word timings + pronunciations) and a starter LoRA fine-tuning script for Whisper. Training itself runs on your own GPU or cloud — review the script before use.</div>
   <div class="row" style="margin:10px 0">${Object.entries(byLang).map(([c, s]) => `<span class="chip">${esc(C.langName(c))}: ${(s / 60).toFixed(1)} min</span>`).join('') || '<span class="help">No verified examples yet.</span>'}</div>
   <div class="row"><button class="btn pri" data-act="trainPack" ${ver.length ? '' : 'disabled'}>Build training pack (.zip)</button><button class="btn" data-act="manifestOnly" ${ver.length ? '' : 'disabled'}>Manifest only (JSONL)</button></div></div>
  <div class="card" style="margin-top:14px"><h2>Model registry</h2><div class="help">Log each model you train or adopt, so evaluations stay comparable.</div>
   <div class="row" style="margin:10px 0"><input type="text" id="mName" class="grow" placeholder="Name (e.g. whisper-small-el-v2)"><input type="text" id="mBase" class="grow" placeholder="Base model"><input type="text" id="mWer" style="width:110px" placeholder="WER %"><input type="text" id="mNote" class="grow" placeholder="Notes / dataset snapshot"><button class="btn" data-act="modelAdd">Add</button></div>
   <div class="list">${S.models.length ? S.models.map(m => `<div class="item"><div class="grow"><div class="t">${esc(m.name)}</div><div class="m">base ${esc(m.base || '—')} · WER ${esc(m.wer || '—')} · ${new Date(m.ts).toLocaleDateString()} ${esc(m.note || '')}</div></div><button class="btn sm danger" data-act="modelDel" data-id="${m.id}">Remove</button></div>`).join('') : '<div class="empty">No models registered.</div>'}</div></div>`;
}
function afterModels() {
  getSample().then(s => { const c = $('#claudeChip'); if (c) { c.textContent = s ? 'available' : 'unavailable here'; c.className = 'chip ' + (s ? 'ok' : 'warn'); } });
  const l = $('#lexOn'); if (l) l.addEventListener('change', e => { S.lexOn = e.target.checked; });
}
function manifestLines(ents) { return ents.map(d => JSON.stringify({ id: d.id, audio: d.mediaKey ? `audio/${d.id}.${(d.fileName || 'wav').split('.').pop().toLowerCase()}` : null, language: d.lang, duration: d.project.duration, text: d.project.lines.map(l => C.lineText(l, 'orig')).join(' '), lines: d.project.lines.map(l => ({ start: l.start, end: l.end, text: C.lineText(l, 'orig'), words: l.words.map(w => ({ text: w.t, start: w.s, end: w.e, pron: w.pron })) })) })).join('\n') + '\n'; }
const TRAIN_PY = `# Starter LoRA fine-tune for Whisper on the exported manifest. Review and adapt before running.
# pip install torch transformers peft datasets accelerate evaluate jiwer soundfile librosa
import json, sys, torch, librosa
from dataclasses import dataclass
from datasets import Dataset
from transformers import WhisperForConditionalGeneration, WhisperProcessor, Seq2SeqTrainer, Seq2SeqTrainingArguments
from peft import LoraConfig, get_peft_model
import evaluate

BASE = "openai/whisper-small"      # pick a size your GPU can handle
LANG, TASK = sys.argv[1] if len(sys.argv) > 1 else "greek", "transcribe"   # full language name as Whisper expects
rows = [json.loads(l) for l in open("manifest.jsonl", encoding="utf-8")]
rows = [r for r in rows if r["audio"]]
proc = WhisperProcessor.from_pretrained(BASE, language=LANG, task=TASK)
model = WhisperForConditionalGeneration.from_pretrained(BASE)
model = get_peft_model(model, LoraConfig(r=32, lora_alpha=64, target_modules=["q_proj", "v_proj"], lora_dropout=0.05))
model.config.forced_decoder_ids = None

def prep(r):
    audio, _ = librosa.load(r["audio"], sr=16000)
    return {"input_features": proc.feature_extractor(audio, sampling_rate=16000).input_features[0],
            "labels": proc.tokenizer(r["text"]).input_ids}
ds = Dataset.from_list(rows).map(prep, remove_columns=list(rows[0].keys())).train_test_split(test_size=0.1, seed=1)

@dataclass
class Collator:
    def __call__(self, feats):
        b = proc.feature_extractor.pad([{"input_features": f["input_features"]} for f in feats], return_tensors="pt")
        l = proc.tokenizer.pad([{"input_ids": f["labels"]} for f in feats], return_tensors="pt")
        b["labels"] = l["input_ids"].masked_fill(l["attention_mask"].ne(1), -100)
        return b

wer = evaluate.load("wer")
def metrics(p):
    p.label_ids[p.label_ids == -100] = proc.tokenizer.pad_token_id
    return {"wer": 100 * wer.compute(predictions=proc.batch_decode(p.predictions, skip_special_tokens=True),
                                      references=proc.batch_decode(p.label_ids, skip_special_tokens=True))}

args = Seq2SeqTrainingArguments("out", per_device_train_batch_size=8, learning_rate=1e-3, num_train_epochs=5,
    eval_strategy="epoch", fp16=torch.cuda.is_available(), predict_with_generate=True, remove_unused_columns=False,
    label_names=["labels"], logging_steps=10, save_strategy="epoch")
Seq2SeqTrainer(model=model, args=args, train_dataset=ds["train"], eval_dataset=ds["test"], data_collator=Collator(),
               compute_metrics=metrics, tokenizer=proc.feature_extractor).train()
model.save_pretrained("out/lora")   # then log the model and its WER in the Studio's Model registry
`;

/* ---------- API ---------- */
const API_EXAMPLE = JSON.stringify({ language: 'el', audio: { filename: 'episode-12.wav', duration: 4.2 }, verified: true, engine: 'whisper-large-v3+human', source: 'my-app', lines: [{ start: 0.4, end: 2.1, text: 'Καλημέρα κόσμε', words: [{ text: 'Καλημέρα', start: 0.4, end: 1.3, pron: 'kaliˈmera' }, { text: 'κόσμε', start: 1.3, end: 2.1 }] }] }, null, 2);
const SERVER_PY = `# Reference ingest server (FastAPI). Run:  pip install fastapi uvicorn python-multipart  &&  uvicorn server:app
# Accepts the same payload the Studio's ingest console validates, plus optional audio. Add your own auth before exposing it.
import json, pathlib, uuid
from fastapi import FastAPI, File, Form, UploadFile, HTTPException, Header
ROOT = pathlib.Path("data"); (ROOT / "audio").mkdir(parents=True, exist_ok=True)
app = FastAPI(title="Transcription Studio ingest")

def check(p):
    if not isinstance(p, dict) or not p.get("language"): raise HTTPException(422, '"language" required')
    if not p.get("lines") and not p.get("text"): raise HTTPException(422, 'need "lines" or "text"')
    for i, l in enumerate(p.get("lines", [])):
        for j, w in enumerate(l.get("words", [])):
            if not ("text" in w and "start" in w and "end" in w) or w["end"] < w["start"]:
                raise HTTPException(422, f"lines[{i}].words[{j}] invalid")

@app.post("/v1/examples")
async def add(metadata: str = Form(...), audio: UploadFile | None = File(None), authorization: str = Header(None)):
    p = json.loads(metadata); check(p); id = uuid.uuid4().hex[:12]
    if audio: (ROOT / "audio" / f"{id}-{audio.filename}").write_bytes(await audio.read()); p["audio_file"] = f"{id}-{audio.filename}"
    (ROOT / f"{id}.json").write_text(json.dumps(p, ensure_ascii=False), encoding="utf-8")
    return {"id": id, "status": "stored"}

@app.get("/v1/examples")
def list_all(language: str | None = None, verified: bool | None = None):
    out = [json.loads(f.read_text("utf-8")) | {"id": f.stem} for f in ROOT.glob("*.json")]
    return [o for o in out if (language is None or o["language"] == language) and (verified is None or o.get("verified") == verified)]

@app.get("/v1/export.jsonl")        # feed this to the training pack / your own fine-tuning job
def export():
    return "\\n".join(f.read_text("utf-8") for f in ROOT.glob("*.json"))
`;
function viewApi() {
  return `<h1>API &amp; integrations</h1><p class="sub">One payload format for external apps to submit recordings, transcripts, language and word-level timings into the same learning system.</p>
  <div class="note"><b>Honest limit:</b> an artifact is a static page — it cannot listen for inbound HTTP requests. So the API is delivered as (1) a precise contract, (2) a reference server you can host anywhere, and (3) an ingest console here that accepts the same payloads, validates them, and files them in your datasets.</div>
  <div class="grid g2"><div class="card"><h2>Contract</h2><table><tr><th>Endpoint</th><th>Purpose</th></tr>
   <tr><td><code>POST /v1/examples</code></td><td>multipart: <code>metadata</code> (JSON below) + optional <code>audio</code></td></tr>
   <tr><td><code>GET /v1/examples</code></td><td>list; filter by <code>language</code>, <code>verified</code></td></tr>
   <tr><td><code>GET /v1/export.jsonl</code></td><td>training manifest</td></tr></table>
   <h3>Fields</h3><div class="help"><p><code>language</code> ISO code (required) · <code>lines[]</code> with <code>start,end,text</code> and optional <code>words[]</code> (<code>text,start,end,pron</code>) · or plain <code>text</code> · <code>verified</code> bool · <code>engine</code> / <code>source</code> label · <code>hypothesis</code> raw ASR text (enables WER) · <code>audio.filename/duration</code> · <code>notes</code></p></div>
   <div class="row" style="margin-top:10px"><button class="btn" data-act="serverDl">Download reference server (.py as .txt)</button></div></div>
  <div class="card"><h2>Ingest console</h2><div class="help">Paste one payload or an array. It is validated, then filed as a dataset example (attach its audio later from Datasets).</div>
   <textarea id="apiIn" class="prev" rows="12" style="max-height:none;margin-top:8px">${esc(API_EXAMPLE)}</textarea><div class="row" style="margin-top:8px"><button class="btn pri" data-act="ingest">Validate &amp; ingest</button></div><div id="apiOut" class="help" style="margin-top:8px"></div></div></div>`;
}

/* ---------- history ---------- */
function viewHistory() {
  return `<h1>Processing history</h1><p class="sub">Everything that has happened in this workspace.</p><div class="list">${S.log.length ? S.log.slice(0, 200).map(e => `<div class="item"><div class="grow"><div class="t">${esc(e.action)} — ${esc(e.name)}</div><div class="m">${esc(e.detail)}</div></div><span class="m">${ago(e.ts)}</span>${e.pid && S.projects.some(p => p.id === e.pid) ? `<button class="btn sm" data-act="openProject" data-id="${e.pid}">Open</button>` : ''}</div>`).join('') : '<div class="empty">Nothing yet.</div>'}</div>${S.log.length ? '<div class="row" style="margin-top:12px"><button class="btn sm danger" data-act="logClear">Clear history</button></div>' : ''}`;
}

/* ---------- actions ---------- */
const ACT = {
  nav: el => go(el.dataset.v), pick: () => $('#file').click(), closeModal,
  theme: () => { const l = document.documentElement.classList.toggle('light'); try { localStorage.setItem('ts-theme', l ? 'light' : 'dark'); } catch { } readColors(); drawWave(); },
  mode: el => { if (S.pending.mode === 'paste' && $('#sText')) S.pending.text = $('#sText').value; S.pending.mode = el.dataset.m; modeBody(); },
  createSession, openProject: el => { closeModal(); openProject(el.dataset.id).then(() => { }); },
  delProject: async el => { const id = el.dataset.id; S.projects = S.projects.filter(p => p.id !== id); await Store.del('projects', id); if (!S.datasets.some(d => d.mediaKey === id)) await Store.del('media', id); if (S.p && S.p.id === id) S.p = null; render(); },
  toggle: () => toggle(), prevWord: () => stepWord(-1), nextWord: () => stepWord(1),
  follow: el => { S.follow = !S.follow; el.classList.toggle('on', S.follow); },
  zoomIn: () => setZoom(S.pps * 1.5), zoomOut: () => setZoom(S.pps / 1.5), fit: () => fitView(),
  undo: () => undo(false), redo: () => undo(true),
  seekLine: el => { const L = S.p.lines[+el.dataset.l]; seek(L.start); S.stopAt = null; play(); },
  playLine: el => { const L = S.p.lines[+el.dataset.l]; playRange(L.start, L.end); },
  editLine: el => { const i = +el.dataset.l, L = S.p.lines[i]; modal(`<h2>Edit line ${i + 1}</h2><textarea id="elT" class="prev" rows="4" style="max-height:none">${esc(C.lineText(L, 'orig'))}</textarea><div class="help">Word timings are kept when the word count is unchanged; otherwise words are re-spread across the line.</div><div class="row" style="justify-content:space-between;margin-top:10px"><button class="btn danger" data-act="elDel" data-l="${i}">Delete line</button><span class="row"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="elSave" data-l="${i}">Save</button></span></div>`, () => $('#elT').focus()); },
  elSave: el => { setLineText(+el.dataset.l, $('#elT').value); closeModal(); }, elDel: el => { deleteLine(+el.dataset.l); closeModal(); },
  addLine: () => modal(`<h2>Add line at ${C.fmtShort(T())}</h2><textarea id="alT" class="prev" rows="3" style="max-height:none" placeholder="Text…"></textarea><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="alSave">Add</button></div>`, () => $('#alT').focus()),
  alSave: () => { const t = $('#alT').value.trim(); if (t) addLineAt(T(), t); closeModal(); },
  toggleTr: () => { S.p.translate.on = !S.p.translate.on; changed({}); render(); }, trAll: () => translateLines(false), trEmpty: () => translateLines(true),
  detectLang: detectLang, ipaLine,
  langMenu: () => modal(`<h2>Language</h2><select id="lgSel">${langOpts(S.p.lang)}</select><div class="help" style="margin-top:6px">Set this to the language actually spoken or sung. Choose “Mixed” for code-switching recordings.</div><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="lgSave">Set</button></div>`),
  lgSave: () => { S.p.lang = $('#lgSel').value; closeModal(); changed({}); render(); },
  playWord: () => { const w = S.p.lines[S.sel.l].words[S.sel.w]; playRange(w.s, w.e); },
  loopWord: () => { const w = S.p.lines[S.sel.l].words[S.sel.w]; playRange(w.s, w.e, true); },
  playFrom: () => { const w = S.p.lines[S.sel.l].words[S.sel.w]; seek(w.s); S.stopAt = null; S.loop = null; play(); },
  nudge: el => nudge(el.dataset.k, +el.dataset.d), tap: tapTime,
  setStart: () => { const wd = S.p.lines[S.sel.l].words[S.sel.w]; setWordTimes(S.sel.l, S.sel.w, T(), Math.max(wd.e, T() + 0.02)); },
  setEnd: () => { const wd = S.p.lines[S.sel.l].words[S.sel.w]; setWordTimes(S.sel.l, S.sel.w, Math.min(wd.s, T() - 0.02), T()); },
  addWord: () => addWordAfter(S.sel.l, S.sel.w), mergeNext: () => mergeNext(S.sel.l, S.sel.w), delWord: () => deleteWord(S.sel.l, S.sel.w),
  splitLine: () => splitLineAt(S.sel.l, S.sel.w), mergeLines: () => mergeLines(S.sel.l),
  shiftAll: () => { const v = parseFloat($('#shiftMs').value) || 0; if (v) shiftAll(v / 1000); },
  realign: () => { if (!S.p.lines.length) return; pushUndo(); const rows = S.p.lines.map(l => C.lineText(l, 'orig')), tr = S.p.lines.map(l => l.tr); const nl = C.alignLines(rows, S.an ? S.an.voiced : null, S.p.duration, S.an ? S.an.env : null); nl.forEach((l, i) => { l.tr = tr[i] || ''; }); S.p.lines = nl; S.p.alignMethod = S.an ? 'energy-aligner-v1' : 'uniform'; S.sel = null; changed({ full: true }); toast('Re-aligned from text (undo with Ctrl+Z).'); },
  saveDs: saveDsModal, dsSave: saveDs, export: exportModal,
  exSet: el => { S.exp[el.dataset.k] = el.dataset.v; S.exp.idx = 0; exportModal(); }, exFile: el => { S.exp.idx = +el.dataset.i; exportModal(); },
  exCopy: async () => { const f = buildExport()[S.exp.idx]; try { await navigator.clipboard.writeText(f.text); toast('Copied.'); } catch { const t = $('#exPrev'); t.removeAttribute('readonly'); t.value = f.text; t.select(); toast('Press Ctrl+C to copy.'); } },
  exSave: async () => { const files = buildExport(), E = S.exp, sub = ['srt', 'vtt', 'ass'].includes(E.fmt); let ok; if (files.length === 1 && !sub) ok = await saveFile(files[0].name, files[0].text); else ok = await saveFile(`${safeName(S.p.name)}-${E.fmt}.zip`, C.makeZip(files.map(f => ({ name: f.name, data: f.text })))); if (ok) { logEvent('Exported', S.p.name, `${E.fmt.toUpperCase()} · ${E.content}`, S.p.id); toast('Saved.'); } },
  dsAdd: () => { go('dashboard'); setTimeout(() => $('#file') && $('#file').click(), 50); },
  dsImport: () => $('#dsFile').click(),
  dsExport: () => downloadJSON('datasets-manifest.json', { format: 'transcription-studio-datasets/1', exported: new Date().toISOString(), examples: S.datasets.map(d => ({ ...d, mediaKey: undefined })) }),
  dsOpen: async el => { const d = S.datasets.find(x => x.id === el.dataset.id); if (d.noAudio) { S.attach = d.id; $('#attachFile') ? $('#attachFile').click() : attachPicker(); return; } const m = await Store.get('media', d.mediaKey); if (!m) { toast('Audio missing for this example.'); return; } const proj = { id: C.uid(), ...JSON.parse(JSON.stringify(d.project)), engine: d.engine, hyp: d.hyp, dsId: d.id, createdAt: Date.now(), updatedAt: Date.now(), fileName: d.fileName }; proj.mediaKey = proj.id; await Store.put('media', { id: proj.id, blob: m.blob, name: m.name, type: m.type }); S.projects.unshift(proj); await Store.put('projects', proj); await openInStudio(proj, m.blob); },
  dsVer: async el => { const d = S.datasets.find(x => x.id === el.dataset.id); d.verified = !d.verified; await Store.put('datasets', d); render(); },
  dsDel: async el => { const id = el.dataset.id; S.datasets = S.datasets.filter(d => d.id !== id); await Store.del('datasets', id); await Store.del('media', 'ds_' + id); render(); },
  corrExport: () => saveText('corrections.jsonl', S.corr.map(c => JSON.stringify({ from: c.from, to: c.to, language: c.lang, ts: c.ts })).join('\n') + '\n'),
  corrClear: async () => { S.corr = []; await Store.clear('corrections'); render(); },
  manifestOnly: () => saveText('manifest.jsonl', manifestLines(S.datasets.filter(d => d.verified))),
  trainPack: async () => {
    const ents = S.datasets.filter(d => d.verified); busy('Building training pack…'); const files = [];
    try { for (const d of ents) { if (!d.mediaKey) continue; const m = await Store.get('media', d.mediaKey); if (m) files.push({ name: `audio/${d.id}.${(d.fileName || m.name || 'wav').split('.').pop().toLowerCase()}`, data: new Uint8Array(await m.blob.arrayBuffer()) }); } } catch (e) { closeModal(); toast('Could not read stored audio: ' + e.message); return; }
    files.push({ name: 'manifest.jsonl', data: manifestLines(ents) }, { name: 'train_whisper_lora.py', data: TRAIN_PY }, { name: 'README.md', data: `# Training pack\n\n${ents.length} verified examples exported ${new Date().toISOString()}.\n\n- manifest.jsonl: one JSON object per example (audio path, language, text, line and word timings, pronunciations)\n- audio/: the recordings\n- train_whisper_lora.py: starter script — \`python train_whisper_lora.py greek\`\n\nAfter training, evaluate on held-out verified data and log the model in the Studio.\n` });
    closeModal(); const ok = await saveFile('training-pack.zip', C.makeZip(files)); if (ok) logEvent('Built training pack', `${ents.length} examples`, `${files.length - 3} audio files`);
  },
  modelAdd: async () => { const name = $('#mName').value.trim(); if (!name) return; const m = { id: C.uid(), ts: Date.now(), name, base: $('#mBase').value.trim(), wer: $('#mWer').value.trim(), note: $('#mNote').value.trim() }; S.models.unshift(m); await Store.put('models', m); render(); },
  modelDel: async el => { S.models = S.models.filter(m => m.id !== el.dataset.id); await Store.del('models', el.dataset.id); render(); },
  serverDl: () => saveText('server.py.txt', SERVER_PY),
  ingest: async () => { const r = await ingestPayload($('#apiIn').value); const o = $('#apiOut'); if (r.ok) o.innerHTML = `<span class="chip ok">Ingested</span> ${r.names.map(esc).join(', ')} — see Datasets.`; else o.innerHTML = `<span class="chip bad">Rejected</span><ul>${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`; },
  logClear: async () => { S.log = []; await Store.clear('log'); render(); }
};
function attachPicker() { const i = document.createElement('input'); i.type = 'file'; i.accept = 'audio/*,video/*'; i.id = 'attachFile'; i.onchange = async () => { const f = i.files[0]; i.remove(); if (!f) return; const d = S.datasets.find(x => x.id === S.attach); if (!d) return; const dd = await mediaDuration(f); d.noAudio = false; d.mediaKey = 'ds_' + d.id; d.fileName = f.name; if (!d.project.duration) d.project.duration = dd; await Store.put('media', { id: d.mediaKey, blob: f, name: f.name, type: f.type }); await Store.put('datasets', d); toast('Audio attached. Open it to align and verify.'); render(); }; i.click(); }
function stepWord(dir) {
  const f = S.flat; if (!f.length) return; let i = S.sel ? f.findIndex(x => x.l === S.sel.l && x.w === S.sel.w) : locate(T()); i = C.clamp(i + dir, 0, f.length - 1);
  selectWord(f[i].l, f[i].w, { seek: true, play: S.media && !S.media.paused });
}

/* ---------- global events & init ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (el && ACT[el.dataset.act]) { if (el.dataset.act === 'pick' && e.target.closest('input')) return; ACT[el.dataset.act](el, e); return; }
  const w = e.target.closest('.w'); if (w && S.p) { const l = +w.dataset.l, i = +w.dataset.w; selectWord(l, i, e.shiftKey ? {} : { seek: true, play: true }); }
});
document.addEventListener('dblclick', e => { const w = e.target.closest('.w'); if (w && S.p) { selectWord(+w.dataset.l, +w.dataset.w, {}); const t = $('#inT'); if (t) { t.focus(); t.select(); } } });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'file') handleFile(t.files[0]);
  else if (t.id === 'dsFile') { const f = t.files[0]; if (!f) return; f.text().then(async txt => { try { const j = JSON.parse(txt); let n = 0; for (const d of (j.examples || [])) { d.id = d.id || C.uid(); d.noAudio = true; d.mediaKey = null; await Store.put('datasets', d); S.datasets = S.datasets.filter(x => x.id !== d.id); S.datasets.unshift(d); n++; } toast(`Imported ${n} example(s) without audio — attach audio from the list.`); render(); } catch (err) { toast('Not a valid dataset file.'); } }); }
  else if (t.id === 'sImp' && S.pending) { S.pending.imp = t.files[0]; const e2 = $('#sEng'); if (e2) S.pending.label = e2.value; modeBody(); }
  else if (t.id === 'dsl') { S.dsF.lang = t.value; render(); } else if (t.id === 'dss') { S.dsF.status = t.value; render(); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset && t.dataset.tr != null && S.p) { const L = S.p.lines[+t.dataset.tr]; if (L) { L.tr = t.value; S.p.updatedAt = Date.now(); clearTimeout(saveTimer); saveTimer = setTimeout(saveProject, 900); } }
  else if (t.id === 'dsq') { S.dsF.q = t.value; const pos = t.selectionStart; render(); const n = $('#dsq'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }
});
document.addEventListener('dragover', e => { if ($('#drop')) { e.preventDefault(); $('#drop').classList.add('over'); } });
document.addEventListener('dragleave', e => { if (e.target === $('#drop')) $('#drop').classList.remove('over'); });
document.addEventListener('drop', e => { const d = $('#drop'); if (d) { e.preventDefault(); d.classList.remove('over'); handleFile(e.dataTransfer.files[0]); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeModal(); return; }
  if (S.view !== 'studio' || !S.p || $('#modal')) return;
  const tag = (e.target.tagName || '').toLowerCase(), typing = ['input', 'textarea', 'select'].includes(tag);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(e.shiftKey); return; }
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); toggle(); }
  else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); stepWord(1); } else if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); stepWord(-1); }
  else if (e.key === 'Enter' && S.sel) { e.preventDefault(); ACT.playWord(); }
  else if (e.key.toLowerCase() === 't') { e.preventDefault(); tapTime(); }
});
window.addEventListener('resize', () => { if (S.view === 'studio') resizeWave(); });

