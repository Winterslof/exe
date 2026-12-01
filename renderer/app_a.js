/* ===== App part A: infrastructure, audio, waveform, playback, editing ops ===== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = Core;

/* ---------- persistence (main process JSON stores; projects have their own IPC) ---------- */
const Store = {
  persistent: true, async open() { return true; },
  async get(n, id) { const r = await api.store.all(n); return (r || []).find(x => x.id === id); },
  async put(n, v) { await api.store.put(n, v); }, async all(n) { const r = await api.store.all(n); return Array.isArray(r) ? r : []; },
  async del(n, id) { await api.store.del(n, id); }, async clear(n) { await api.store.clear(n); }
};

/* ---------- state ---------- */
const S = {
  view: 'dashboard', p: null, sel: null, an: null, media: null, mediaUrl: null, flat: [], pps: 80, v0: 0, follow: true,
  undo: [], redo: [], stopAt: null, loop: null, projects: [], datasets: [], corr: [], log: [], models: [], lexOn: true,
  sample: undefined, dl: undefined, pending: null, raf: 0, drag: null, wEls: [], lEls: [], curW: -1, curL: -1, rate: 1, vol: 1, busy: null
};

/* ---------- small helpers ---------- */
function toast(msg, ms = 2800) {
  $('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function modal(html, onMount) {
  closeModal();
  const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.id = 'modal';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.addEventListener('mousedown', e => { if (e.target === bg) closeModal(); });
  document.body.appendChild(bg); onMount && onMount(bg);
  return bg;
}
function closeModal() { $('#modal')?.remove(); }
const langOpts = (sel, auto) => (auto ? `<option value="auto" ${sel === 'auto' ? 'selected' : ''}>Auto-detect</option>` : '') + C.LANGS.map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('');
const safeName = (s) => String(s || 'transcript').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'transcript';
const dur = (s) => { s = Math.round(s || 0); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`; };
const ago = (ts) => { const d = (Date.now() - ts) / 1000; if (d < 60) return 'just now'; if (d < 3600) return Math.floor(d / 60) + ' min ago'; if (d < 86400) return Math.floor(d / 3600) + ' h ago'; return new Date(ts).toLocaleDateString(); };
async function logEvent(action, name, detail, pid) { const e = { id: C.uid(), ts: Date.now(), action, name, detail: detail || '', pid: pid || null }; S.log.unshift(e); await Store.put('log', e); }

/* ---------- desktop file helpers ---------- */
async function getSample() { return null; }
async function ai() { throw new Error('Not available in the desktop app.'); }
function parseLooseJSON(t) { return JSON.parse(t); }
async function saveText(filename, text) { const r = await api.saveText(filename, text); if (r && r.__error) { toast('Could not save: ' + r.__error); return false; } return !!r; }

/* ---------- audio analysis (computed by the main process while streaming the audio) ---------- */
async function loadAnalysis(id, duration) {
  const r = await api.projects.peaks(id); if (r && r.__error) return null;
  const pk = new Int16Array(r.peaks.slice().buffer), n = pk.length >> 1, mn = new Float32Array(n), mx = new Float32Array(n);
  for (let i = 0; i < n; i++) { mn[i] = pk[i * 2] / 32768; mx[i] = pk[i * 2 + 1] / 32768; }
  const env = new Float32Array(r.env.slice().buffer);
  return { duration, sr: 16000, env, voiced: Core.detectVoiced(env, 0.01), peaks: { min: mn, max: mx, sec: 40 / 16000 } };
}

/* ---------- media element & transport ---------- */
function mountMedia(url, isVideo, fallbackUrl) {
  if (S.media) { try { S.media.pause(); } catch { } S.media.remove(); }
  const el = document.createElement(isVideo ? 'video' : 'audio');
  el.src = url; el.preload = 'auto'; el.playsInline = true; el.playbackRate = S.rate; el.volume = S.vol;
  el.addEventListener('play', () => { cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(tick); syncPlayBtn(); });
  el.addEventListener('pause', () => { syncPlayBtn(); updateHead(el.currentTime); });
  el.addEventListener('ended', () => { syncPlayBtn(); });
  el.addEventListener('seeked', () => updateHead(el.currentTime));
  el.addEventListener('error', () => { if (el.dataset.fb) return; el.dataset.fb = '1'; if (isVideo && S.p) { toast('This video format cannot be previewed directly; preparing a preview copy…'); api.projects.proxy(S.p.id).then(u => { if (u && !u.__error) { const t = el.currentTime; el.src = u; el.currentTime = t; } else if (fallbackUrl) el.src = fallbackUrl; }); } else if (fallbackUrl) { el.src = fallbackUrl; } });
  S.media = el;
}
const T = () => (S.media ? S.media.currentTime : 0);
function seek(t) { if (!S.media) return; S.media.currentTime = C.clamp(t, 0, S.p ? S.p.duration || 1e9 : 1e9); updateHead(S.media.currentTime); }
async function play() { if (!S.media) return; try { await S.media.play(); } catch (e) { toast('Playback was blocked by the browser — press play again.'); } }
function pause() { S.media && S.media.pause(); }
function toggle() { if (!S.media) return; S.media.paused ? play() : pause(); }
function playRange(s, e, loop) { S.stopAt = e; S.loop = loop ? { s, e } : null; seek(s); play(); }
function syncPlayBtn() { const b = $('#btnPlay'); if (b && S.media) b.textContent = S.media.paused ? '▶' : '❚❚'; }
function tick() {
  if (!S.media || S.view !== 'studio') return;
  const t = S.media.currentTime;
  if (S.stopAt != null && t >= S.stopAt - 0.005) {
    if (S.loop) seek(S.loop.s); else { pause(); S.stopAt = null; S.media.currentTime = t; }
  }
  updateHead(S.media.currentTime);
  if (!S.media.paused) S.raf = requestAnimationFrame(tick);
}

/* ---------- indexing & location ---------- */
function reindex() {
  S.flat = [];
  if (!S.p) return;
  S.p.lines.forEach((l, li) => l.words.forEach((w, wi) => S.flat.push({ l: li, w: wi, s: w.s, e: w.e })));
  S.flat.sort((a, b) => a.s - b.s || a.l - b.l || a.w - b.w);
}
function locate(t) {
  const f = S.flat; let lo = 0, hi = f.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (f[m].s <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}
function updateHead(t) {
  const tm = $('#tcur'); if (tm) tm.textContent = C.fmtShort(t);
  const i = locate(t); let cw = -1, cl = -1;
  if (i >= 0) { const f = S.flat[i]; if (t <= f.e + 0.12) { cw = f.w; cl = f.l; } else if (S.p.lines[f.l] && t <= S.p.lines[f.l].end + 0.3) cl = f.l; }
  if (cl !== S.curL || cw !== S.curW) {
    if (S.lEls[S.curL]) S.lEls[S.curL].classList.remove('act');
    if (S.wEls[S.curL] && S.wEls[S.curL][S.curW]) S.wEls[S.curL][S.curW].classList.remove('cur');
    S.curL = cl; S.curW = cw;
    if (S.lEls[cl]) { S.lEls[cl].classList.add('act'); if (S.follow && S.media && !S.media.paused) S.lEls[cl].scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    if (S.wEls[cl] && S.wEls[cl][cw]) S.wEls[cl][cw].classList.add('cur');
  }
  if (S.follow && S.media && !S.media.paused) {
    const span = waveW() / S.pps;
    if (t > S.v0 + span * 0.9 || t < S.v0) S.v0 = Math.max(0, t - span * 0.1);
  }
  drawWave(); drawMini();
}

/* ---------- waveform ---------- */
const waveW = () => { const c = $('#wave'); return c ? c.clientWidth : 800; };
let colors = {};
function readColors() { const cs = getComputedStyle(document.documentElement); const g = n => cs.getPropertyValue(n).trim(); colors = { bg: g('--bg'), wave: g('--wave'), wave2: g('--wave2'), acc: g('--acc'), acc2: g('--acc2'), tx: g('--tx'), mut: g('--mut'), line: g('--line'), warn: g('--warn'), ok: g('--ok') }; }
function resizeWave() {
  const c = $('#wave'); if (!c) return; const r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  c.width = Math.max(10, Math.round(r.width * d)); c.height = Math.max(10, Math.round(r.height * d));
  const m = $('#mini'); if (m) { const r2 = m.getBoundingClientRect(); m.width = Math.max(10, Math.round(r2.width * d)); m.height = Math.round(r2.height * d); }
  readColors(); drawWave(); drawMini();
}
const BAND = 26;
function drawWave() {
  const c = $('#wave'); if (!c || !S.p) return;
  const g = c.getContext('2d'), d = window.devicePixelRatio || 1, W = c.width, H = c.height, pps = S.pps * d, v0 = S.v0, v1 = v0 + W / pps;
  if (!colors.bg) readColors();
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
  const top = BAND * d, mid = top + (H - top) / 2, amp = (H - top) / 2 - 4 * d;
  // word regions
  const f = S.flat; let i0 = Math.max(0, locate(v0) - 1);
  const sel = S.sel ? S.p.lines[S.sel.l]?.words[S.sel.w] : null;
  g.font = `${11 * d}px system-ui,sans-serif`; g.textBaseline = 'middle';
  for (let i = i0; i < f.length; i++) {
    const it = f[i]; if (it.s > v1) break; if (it.e < v0) continue;
    const w = S.p.lines[it.l].words[it.w], x1 = (w.s - v0) * pps, x2 = (w.e - v0) * pps, isSel = sel === w;
    g.fillStyle = isSel ? colors.acc2 + '55' : (i % 2 ? colors.acc + '14' : colors.acc + '0a');
    g.fillRect(x1, top, Math.max(1, x2 - x1), H - top);
    g.fillStyle = isSel ? colors.acc2 + 'cc' : colors.acc + '22'; g.fillRect(x1, 0, Math.max(1, x2 - x1), top - 2 * d);
    g.strokeStyle = colors.line; g.beginPath(); g.moveTo(x1 + .5, top); g.lineTo(x1 + .5, H); g.stroke();
    if (x2 - x1 > 18 * d) { g.save(); g.beginPath(); g.rect(x1, 0, x2 - x1, top); g.clip(); g.fillStyle = colors.tx; g.fillText(w.t, x1 + 4 * d, top / 2 - 1 * d); g.restore(); }
  }
  // voiced regions hint
  // peaks
  const P = S.an && S.an.peaks;
  g.strokeStyle = colors.wave; g.lineWidth = 1; g.beginPath();
  if (P) {
    const n = P.min.length;
    for (let x = 0; x < W; x++) {
      const t0 = v0 + x / pps; let a = Math.floor(t0 / P.sec), b = Math.max(a + 1, Math.floor((t0 + 1 / pps) / P.sec));
      if (b < 0 || a >= n) continue; a = Math.max(0, a); b = Math.min(n, b);
      let lo = 1, hi = -1; for (let k = a; k < b; k++) { if (P.min[k] < lo) lo = P.min[k]; if (P.max[k] > hi) hi = P.max[k]; }
      if (lo > hi) continue; const gain = S.gain || 1;
      g.moveTo(x + .5, mid - Math.min(1, hi * gain) * amp); g.lineTo(x + .5, mid - Math.max(-1, lo * gain) * amp + 1);
    }
  } else { g.moveTo(0, mid); g.lineTo(W, mid); }
  g.stroke();
  // time ruler ticks
  g.fillStyle = colors.mut; g.font = `${10 * d}px system-ui`; g.textBaseline = 'alphabetic';
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * pps >= 70 * d) || 600;
  for (let t = Math.ceil(v0 / step) * step; t < v1; t += step) { const x = (t - v0) * pps; g.fillRect(x, H - 6 * d, 1, 6 * d); g.fillText(C.fmtShort(t), x + 3 * d, H - 8 * d); }
  // selected handles
  if (sel) {
    const xs = (sel.s - v0) * pps, xe = (sel.e - v0) * pps; g.fillStyle = colors.acc2;
    [xs, xe].forEach((x, k) => { g.fillRect(x - 1 * d, top, 2 * d, H - top); g.beginPath(); g.arc(x, top + 8 * d, 5 * d, 0, 7); g.fill(); });
  }
  // playhead
  const px = (T() - v0) * pps;
  if (px >= 0 && px <= W) { g.fillStyle = colors.ok; g.fillRect(px - 1 * d, 0, 2 * d, H); }
}
function drawMini() {
  const m = $('#mini'); if (!m || !S.p) return; const g = m.getContext('2d'), W = m.width, H = m.height, D = S.p.duration || 1;
  g.clearRect(0, 0, W, H);
  const P = S.an && S.an.peaks;
  if (P) {
    g.fillStyle = colors.wave || '#456';
    for (let x = 0; x < W; x += 1) {
      const a = Math.floor((x / W) * D / P.sec), b = Math.max(a + 1, Math.floor(((x + 1) / W) * D / P.sec)); let hi = 0;
      for (let k = a; k < Math.min(P.max.length, b); k++) hi = Math.max(hi, P.max[k], -P.min[k]);
      const h = Math.min(1, hi) * H * 0.9; g.fillRect(x, (H - h) / 2, 1, Math.max(1, h));
    }
  }
  const x1 = (S.v0 / D) * W, x2 = ((S.v0 + waveW() / S.pps) / D) * W;
  g.fillStyle = (colors.acc || '#6aa7ff') + '33'; g.fillRect(x1, 0, Math.max(3, x2 - x1), H); g.strokeStyle = colors.acc || '#6aa7ff'; g.strokeRect(x1 + .5, .5, Math.max(3, x2 - x1) - 1, H - 1);
  g.fillStyle = colors.ok || '#4cd39a'; g.fillRect((T() / D) * W - 1, 0, 2, H);
}
function setZoom(pps, anchorT) {
  const span0 = waveW() / S.pps, a = anchorT ?? (S.v0 + span0 / 2), frac = (a - S.v0) / span0;
  S.pps = C.clamp(pps, 2, 1500); const span1 = waveW() / S.pps; S.v0 = Math.max(0, a - frac * span1); drawWave(); drawMini();
}
function fitView() { S.pps = Math.max(2, waveW() / Math.max(1, S.p.duration)); S.v0 = 0; drawWave(); drawMini(); }
function wavePointer() {
  const c = $('#wave'); if (!c) return;
  const xToT = (cx) => S.v0 + (cx - c.getBoundingClientRect().left) / S.pps;
  const selWord = () => (S.sel ? S.p.lines[S.sel.l]?.words[S.sel.w] : null);
  const wordAt = (t) => { const i = locate(t); if (i < 0) return null; const f = S.flat[i]; return t <= f.e ? f : null; };
  c.addEventListener('pointerdown', e => {
    const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = selWord();
    if (w) {
      const xs = (w.s - S.v0) * S.pps, xe = (w.e - S.v0) * S.pps, ds = Math.abs(x - xs), de = Math.abs(x - xe);
      if (Math.min(ds, de) <= 8) {
        pushUndo(); const which = ds <= de ? 's' : 'e'; const L = S.p.lines[S.sel.l];
        const prev = L.words[S.sel.w - 1], next = L.words[S.sel.w + 1];
        S.drag = { which, w, prevLink: which === 's' && prev && Math.abs(prev.e - w.s) < 0.003 ? prev : null, nextLink: which === 'e' && next && Math.abs(next.s - w.e) < 0.003 ? next : null };
        c.setPointerCapture(e.pointerId); e.preventDefault(); return;
      }
    }
    const t = xToT(e.clientX);
    if (y < BAND) { const f = wordAt(t); if (f) { selectWord(f.l, f.w, { seek: true }); return; } }
    seek(t); const f = wordAt(t); if (f && y >= BAND) selectWord(f.l, f.w, {});
  });
  c.addEventListener('pointermove', e => {
    const r = c.getBoundingClientRect(), x = e.clientX - r.left;
    if (S.drag) {
      const D = S.drag, t = C.r3(C.clamp(Math.round(xToT(e.clientX) * 200) / 200, 0, S.p.duration));
      if (D.which === 's') { D.w.s = Math.min(t, D.w.e - 0.02); if (D.prevLink) D.prevLink.e = D.w.s; }
      else { D.w.e = Math.max(t, D.w.s + 0.02); if (D.nextLink) D.nextLink.s = D.w.e; }
      drawWave(); const si = $('#inspTimes'); if (si) { $('#inS').value = D.w.s.toFixed(3); $('#inE').value = D.w.e.toFixed(3); } return;
    }
    const w = selWord(); let cur = 'pointer';
    if (w && Math.min(Math.abs(x - (w.s - S.v0) * S.pps), Math.abs(x - (w.e - S.v0) * S.pps)) <= 8) cur = 'ew-resize';
    c.style.cursor = cur;
  });
  const end = () => { if (S.drag) { S.drag = null; syncLines(); changed({ lines: true }); } };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  c.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) setZoom(S.pps * Math.exp(-e.deltaY * 0.0025), xToT(e.clientX));
    else { S.v0 = Math.max(0, S.v0 + (e.deltaX || e.deltaY) / S.pps); drawWave(); drawMini(); }
  }, { passive: false });
  const m = $('#mini'); let md = false;
  const mv = (e) => { const r = m.getBoundingClientRect(), t = ((e.clientX - r.left) / r.width) * S.p.duration, span = waveW() / S.pps; S.v0 = Math.max(0, t - span / 2); drawWave(); drawMini(); };
  m.addEventListener('pointerdown', e => { md = true; m.setPointerCapture(e.pointerId); mv(e); });
  m.addEventListener('pointermove', e => md && mv(e)); m.addEventListener('pointerup', () => md = false);
}

/* ---------- selection ---------- */
function selectWord(l, w, o = {}) {
  const prev = S.sel && S.wEls[S.sel.l] && S.wEls[S.sel.l][S.sel.w]; if (prev) prev.classList.remove('sel');
  S.sel = (l == null) ? null : { l, w };
  const el = S.sel && S.wEls[l] && S.wEls[l][w]; if (el) { el.classList.add('sel'); el.scrollIntoView({ block: 'nearest' }); }
  if (S.sel && o.seek) { const wd = S.p.lines[l].words[w]; seek(wd.s); S.stopAt = null; S.loop = null; if (o.play) play(); }
  if (S.sel) { const wd = S.p.lines[l].words[w], span = waveW() / S.pps; if (wd.s < S.v0 || wd.e > S.v0 + span) S.v0 = Math.max(0, wd.s - span * 0.25); }
  renderInsp(); drawWave();
}

/* ---------- editing operations ---------- */
function pushUndo() { S.undo.push(JSON.stringify(S.p.lines)); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
function undo(redo) {
  const from = redo ? S.redo : S.undo, to = redo ? S.undo : S.redo; if (!from.length) return;
  to.push(JSON.stringify(S.p.lines)); S.p.lines = JSON.parse(from.pop());
  if (S.sel && !(S.p.lines[S.sel.l] && S.p.lines[S.sel.l].words[S.sel.w])) S.sel = null;
  changed({ full: true });
}
function syncLines() { S.p.lines.forEach(l => { if (l.words.length) { l.start = C.r3(Math.min(...l.words.map(w => w.s))); l.end = C.r3(Math.max(...l.words.map(w => w.e))); } }); }
let saveTimer = 0;
function changed(o = {}) {
  S.p.updatedAt = Date.now(); reindex();
  if (o.full) { renderTranscript(); } else if (o.lines) { $$('.ltime').forEach(el => { const l = S.p.lines[+el.dataset.l]; if (l) el.innerHTML = `${C.fmtShort(l.start)}<br>${C.fmtShort(l.end)}`; }); }
  renderInsp(); drawWave(); drawMini(); updateCounts();
  clearTimeout(saveTimer); saveTimer = setTimeout(saveProject, 700);
}
async function saveProject() { if (!S.p) return; await api.projects.save(S.p); const i = S.projects.findIndex(x => x.id === S.p.id); const s = { id: S.p.id, name: S.p.name, lang: S.p.lang, duration: S.p.duration, updatedAt: S.p.updatedAt, createdAt: S.p.createdAt, lines: S.p.lines.length, status: S.p.status }; if (i >= 0) S.projects[i] = s; else S.projects.unshift(s); }
function setWordText(l, w, text) {
  text = text.trim(); const L = S.p.lines[l], wd = L.words[w]; if (!text) return deleteWord(l, w);
  if (text === wd.t) return;
  pushUndo(); const parts = C.tokenizeLine(text);
  if (parts.length <= 1) { recordCorrection(wd.t, text); wd.t = text; wd.v = undefined; }
  else { // split into several words across the same span
    const per = (wd.e - wd.s) / parts.length; recordCorrection(wd.t, text);
    const nw = parts.map((t, i) => ({ t, s: C.r3(wd.s + per * i), e: C.r3(wd.s + per * (i + 1)), a0: wd.a0, a1: wd.a1 }));
    L.words.splice(w, 1, ...nw);
  }
  changed({ full: true });
}
function setWordTimes(l, w, s, e) {
  const wd = S.p.lines[l].words[w]; s = C.r3(C.clamp(s, 0, S.p.duration || 1e9)); e = C.r3(C.clamp(e, 0, S.p.duration || 1e9));
  if (e < s + 0.01) { if (s !== wd.s) s = e - 0.01; else e = s + 0.01; }
  pushUndo(); wd.s = s; wd.e = e; syncLines(); changed({ lines: true });
}
function nudge(which, dt) { const wd = S.p.lines[S.sel.l].words[S.sel.w]; setWordTimes(S.sel.l, S.sel.w, which === 's' ? wd.s + dt : wd.s, which === 'e' ? wd.e + dt : wd.e); }
function deleteWord(l, w) {
  pushUndo(); const L = S.p.lines[l]; L.words.splice(w, 1);
  if (!L.words.length) S.p.lines.splice(l, 1); else syncLines();
  S.sel = null; changed({ full: true });
}
function addWordAfter(l, w) {
  pushUndo(); const L = S.p.lines[l], cur = L.words[w], next = L.words[w + 1];
  const s = cur.e, e = next ? Math.max(s + 0.05, next.s) : s + 0.3;
  L.words.splice(w + 1, 0, { t: '…', s: C.r3(s), e: C.r3(Math.min(e, s + 0.5)) }); syncLines(); changed({ full: true }); selectWord(l, w + 1, {});
  setTimeout(() => $('#inT') && $('#inT').select(), 30);
}
function mergeNext(l, w) {
  const L = S.p.lines[l], a = L.words[w], b = L.words[w + 1]; if (!b) return; pushUndo();
  a.t = a.t + b.t.replace(/^/, ' '); a.e = b.e; a.a1 = b.a1; L.words.splice(w + 1, 1); changed({ full: true });
}
function splitLineAt(l, w) {
  if (w <= 0) return; pushUndo(); const L = S.p.lines[l], rest = L.words.splice(w);
  S.p.lines.splice(l + 1, 0, { id: C.uid(), start: rest[0].s, end: rest[rest.length - 1].e, words: rest, tr: '' }); syncLines(); changed({ full: true });
}
function mergeLines(l) {
  const a = S.p.lines[l], b = S.p.lines[l + 1]; if (!b) return; pushUndo();
  a.words.push(...b.words); a.tr = [a.tr, b.tr].filter(Boolean).join(' '); S.p.lines.splice(l + 1, 1); syncLines(); S.sel = null; changed({ full: true });
}
function deleteLine(l) { pushUndo(); S.p.lines.splice(l, 1); S.sel = null; changed({ full: true }); }
function setLineText(l, text) {
  const L = S.p.lines[l]; pushUndo();
  const before = C.lineText(L, 'orig'); if (before !== text.trim()) recordCorrection(before, text.trim());
  const w = C.retimeLineText(L, text); if (!w.length) { S.p.lines.splice(l, 1); } else L.words = w; syncLines(); changed({ full: true });
}
function addLineAt(time, text) {
  pushUndo(); const toks = C.tokenizeLine(text); const d = Math.max(0.6, toks.length * 0.35), s = C.r3(time), e = C.r3(Math.min(S.p.duration || s + d, s + d));
  const line = { id: C.uid(), start: s, end: e, words: C.evenLineWords(text, s, e), tr: '' };
  let i = S.p.lines.findIndex(x => x.start > s); if (i < 0) i = S.p.lines.length; S.p.lines.splice(i, 0, line); changed({ full: true });
}
function shiftAll(dt) { pushUndo(); S.p.lines.forEach(l => l.words.forEach(w => { w.s = C.r3(Math.max(0, w.s + dt)); w.e = C.r3(Math.max(w.s + 0.01, w.e + dt)); })); syncLines(); changed({ full: true }); }
function tapTime() {
  if (!S.sel || !S.media) return; const t = C.r3(T()), { l, w } = S.sel, L = S.p.lines[l], wd = L.words[w];
  pushUndo(); const pw = L.words[w - 1];
  if (pw && t > pw.s && t - pw.e < 0.4) pw.e = t; // close the previous word where this one begins
  wd.s = t; if (wd.e <= t) wd.e = C.r3(t + 0.25);
  const nxt = L.words[w + 1]; let nl = l, nw = w + 1; if (!nxt) { nl = l + 1; nw = 0; }
  syncLines(); changed({ lines: true });
  if (S.p.lines[nl] && S.p.lines[nl].words[nw]) selectWord(nl, nw, {});
}
function updateCounts() { const el = $('#counts'); if (!el || !S.p) return; const nw = S.p.lines.reduce((a, l) => a + l.words.length, 0); el.textContent = `${S.p.lines.length} lines · ${nw} words`; }
