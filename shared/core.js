/* ===== Core logic: pure functions, no DOM. Tested in node. ===== */
const Core = (() => {
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r3 = (v) => Math.round(v * 1000) / 1000;

  /* ---------- time formatting ---------- */
  function fmt(t, sep = ',', ms = true) {
    t = Math.max(0, t);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
    let mil = Math.round((t - Math.floor(t)) * 1000);
    let ss = s;
    if (mil === 1000) { mil = 0; ss += 1; }
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(h)}:${p(m)}:${p(ss)}${ms ? sep + p(mil, 3) : ''}`;
  }
  function fmtShort(t) {
    t = Math.max(0, t);
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${m}:${s.toFixed(2).padStart(5, '0')}`;
  }
  function fmtAss(t) {
    t = Math.max(0, t);
    let cs = Math.round(t * 100);
    const h = Math.floor(cs / 360000); cs -= h * 360000;
    const m = Math.floor(cs / 6000); cs -= m * 6000;
    const s = Math.floor(cs / 100); cs -= s * 100;
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }
  function parseTime(str) {
    const m = String(str).trim().match(/^(?:(\d+):)?(\d+):(\d+)(?:[.,](\d{1,3}))?$/);
    if (!m) return NaN;
    return (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +('0.' + m[4]) : 0);
  }

  /* ---------- tokenising ---------- */
  const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯฀-๿]/;
  function tokenizeLine(text) {
    const out = [];
    for (const chunk of String(text).trim().split(/\s+/).filter(Boolean)) {
      if (CJK.test(chunk)) {
        // unspaced scripts: one token per character, attach trailing punctuation to previous
        const parts = chunk.match(/[぀-ヿ㐀-鿿豈-﫿가-힯฀-๿]|[^぀-ヿ㐀-鿿豈-﫿가-힯฀-๿]+/gu) || [];
        for (const p of parts) {
          if (CJK.test(p)) out.push(p);
          else if (!/[\p{L}\p{N}]/u.test(p) && out.length) out[out.length - 1] += p; // pure punctuation sticks to previous
          else out.push(p);
        }
      } else out.push(chunk);
    }
    return out;
  }
  const VOWELS = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœαεηιουωάέήίόύώϊϋΐΰаеёиоуыэюяіїєѐѝ]+/giu;
  function weight(word) {
    const w = word.replace(/[^\p{L}\p{N}]/gu, '');
    if (!w) return 0.3;
    if (CJK.test(w)) return 2 * Array.from(w).length;
    const v = w.match(VOWELS);
    let n = v ? v.length : Math.ceil(w.length / 3);
    if (/^[\p{L}]+$/u.test(w) && !v) n = Math.max(1, Math.ceil(w.length / 3));
    // consonant load slightly lengthens a word
    return Math.max(1, n) + w.length * 0.08;
  }

  /* ---------- audio analysis ---------- */
  function envelope(samples, sr, hop = 0.01) {
    const hs = Math.max(1, Math.round(sr * hop)), win = hs * 2;
    const n = Math.floor(samples.length / hs);
    const env = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0, c = 0;
      const a = i * hs, b = Math.min(samples.length, a + win);
      for (let j = a; j < b; j++) { acc += samples[j] * samples[j]; c++; }
      env[i] = c ? Math.sqrt(acc / c) : 0;
    }
    return env;
  }
  function percentile(arr, p) {
    const c = Float32Array.from(arr).sort();
    return c[Math.min(c.length - 1, Math.floor(c.length * p))] || 0;
  }
  function detectVoiced(env, hop = 0.01, opts = {}) {
    const { mergeGap = 0.18, minLen = 0.08, pad = 0.03 } = opts;
    if (!env.length) return [];
    // smooth
    const sm = new Float32Array(env.length);
    for (let i = 0; i < env.length; i++) {
      let a = 0, c = 0;
      for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < env.length) { a += env[j]; c++; } }
      sm[i] = a / c;
    }
    const floor = percentile(sm, 0.1), hi = percentile(sm, 0.95);
    if (hi < 1e-4 || hi <= floor * 1.5) return []; // effectively silent / flat
    const on = floor + (hi - floor) * (opts.sensitivity ?? 0.12), off = floor + (hi - floor) * ((opts.sensitivity ?? 0.12) * 0.6);
    const segs = [];
    let cur = null;
    for (let i = 0; i < sm.length; i++) {
      if (!cur && sm[i] > on) cur = { s: i * hop, e: i * hop };
      else if (cur) {
        if (sm[i] > off) cur.e = (i + 1) * hop;
        else if (i * hop - cur.e > 0) { /* wait for merge */ }
      }
      if (cur && sm[i] <= off && i * hop - cur.e > mergeGap) { segs.push(cur); cur = null; }
    }
    if (cur) segs.push(cur);
    const dur = env.length * hop;
    return segs.filter(s => s.e - s.s >= minLen).map(s => ({ s: Math.max(0, s.s - pad), e: Math.min(dur, s.e + pad) }));
  }

  /* ---------- forced alignment (heuristic) ----------
     Distributes transcript words over the voiced stretches of the audio, weighted by
     estimated syllable load, then snaps shared boundaries to the nearest energy minimum. */
  function alignLines(lineTexts, voiced, duration, env, hop = 0.01) {
    const lines = lineTexts.map(t => ({ toks: tokenizeLine(t) })).filter(l => l.toks.length);
    const flat = [];
    lines.forEach((l, li) => l.toks.forEach(t => flat.push({ t, li, w: weight(t) })));
    if (!flat.length) return [];
    let segs = voiced && voiced.length ? voiced : [{ s: 0, e: duration }];
    const V = segs.reduce((a, s) => a + (s.e - s.s), 0);
    const W = flat.reduce((a, x) => a + x.w, 0);
    const toTime = (off, isEnd) => {
      let acc = 0;
      for (const s of segs) {
        const len = s.e - s.s;
        if (isEnd ? off <= acc + len + 1e-9 : off < acc + len - 1e-9) return s.s + clamp(off - acc, 0, len);
        acc += len;
      }
      return segs[segs.length - 1].e;
    };
    // cumulative boundaries in voiced-time units; snap to pauses (segment edges) when close
    const offs = [0]; let c = 0;
    flat.forEach(x => { c += x.w; offs.push((c / W) * V); });
    const segEdges = []; { let acc = 0; segs.forEach((s, i) => { acc += s.e - s.s; if (i < segs.length - 1) segEdges.push(acc); }); }
    const tol = 0.3, used = new Set();
    segEdges.forEach((b, k) => {
      let bi = -1, bd = tol;
      for (let i = 1; i < offs.length - 1; i++) { const d = Math.abs(offs[i] - b); if (d < bd && !used.has(i)) { bd = d; bi = i; } }
      if (bi > 0) {
        const lo = offs[bi - 1] + 0.05, hi = offs[bi + 1] - 0.05;
        if (b >= lo && b <= hi) { offs[bi] = b; used.add(bi); }
      }
    });
    flat.forEach((x, i) => {
      x.s = toTime(offs[i], false); x.e = toTime(offs[i + 1], true);
      if (x.e < x.s) x.e = x.s;
    });
    // snap near-touching boundaries to energy minima
    if (env && env.length) {
      for (let i = 1; i < flat.length; i++) {
        const a = flat[i - 1], b = flat[i];
        if (b.s - a.e < 0.06) {
          const mid = (a.e + b.s) / 2, lo = Math.max(a.s + 0.03, mid - 0.08), hi = Math.min(b.e - 0.03, mid + 0.08);
          if (hi <= lo) continue;
          let best = mid, bv = Infinity;
          for (let t = lo; t <= hi; t += hop) { const v = env[Math.min(env.length - 1, Math.floor(t / hop))]; if (v < bv) { bv = v; best = t; } }
          a.e = best; b.s = best;
        }
      }
    }
    return lines.map((l, li) => {
      const ws = flat.filter(x => x.li === li).map(x => ({ t: x.t, s: r3(x.s), e: r3(x.e), a0: r3(x.s), a1: r3(x.e) }));
      return { id: uid(), start: ws[0].s, end: ws[ws.length - 1].e, words: ws, tr: '' };
    });
  }

  function evenLineWords(text, start, end) {
    const toks = tokenizeLine(text);
    const ws = toks.map(weight), W = ws.reduce((a, b) => a + b, 0) || 1;
    let c = 0;
    return toks.map((t, i) => {
      const s = start + (c / W) * (end - start); c += ws[i];
      const e = start + (c / W) * (end - start);
      return { t, s: r3(s), e: r3(e), a0: r3(s), a1: r3(e) };
    });
  }
  function retimeLineText(line, newText) {
    const toks = tokenizeLine(newText);
    if (!toks.length) return [];
    if (toks.length === line.words.length) return line.words.map((w, i) => ({ ...w, t: toks[i] }));
    return evenLineWords(newText, line.start, line.end);
  }

  /* ---------- parsing ---------- */
  function parseCues(text) {
    const t = String(text).replace(/\r/g, '').replace(/^﻿/, '');
    const blocks = t.split(/\n{2,}/);
    const cues = [];
    for (const b of blocks) {
      const ls = b.split('\n').filter(l => l.trim() !== '');
      const ti = ls.findIndex(l => /-->/.test(l));
      if (ti < 0) continue;
      const m = ls[ti].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
      if (!m) continue;
      const s = parseTime(m[1].replace(/^(\d+:\d+[.,]\d+)$/, '00:$1')), e = parseTime(m[2].replace(/^(\d+:\d+[.,]\d+)$/, '00:$1'));
      if (isNaN(s) || isNaN(e)) continue;
      const txt = ls.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim();
      if (txt) cues.push({ start: s, end: e, text: txt });
    }
    return cues;
  }
  function cuesToLines(cues) {
    return cues.map(c => {
      const ws = evenLineWords(c.text, c.start, c.end);
      return { id: uid(), start: r3(c.start), end: r3(c.end), words: ws, tr: '' };
    });
  }
  function linesFromJSON(obj) {
    const src = Array.isArray(obj) ? obj : (obj.lines || obj.segments || []);
    const out = [];
    for (const l of src) {
      const text = l.text ?? (l.words ? l.words.map(w => w.text ?? w.word ?? w.t).join(' ') : '');
      const words = (l.words || []).filter(w => (w.start ?? w.s) != null).map(w => {
        const s = +(w.start ?? w.s), e = +(w.end ?? w.e);
        return { t: String(w.text ?? w.word ?? w.t).trim(), s: r3(s), e: r3(e), a0: r3(s), a1: r3(e), pron: w.pron || w.ipa || undefined };
      });
      const start = +(l.start ?? (words[0] && words[0].s) ?? 0), end = +(l.end ?? (words.length ? words[words.length - 1].e : start + 1));
      out.push({ id: uid(), start: r3(start), end: r3(end), words: words.length ? words : evenLineWords(text, start, end), tr: l.translation || l.tr || '' });
    }
    return out.filter(l => l.words.length);
  }
  function validatePayload(p) {
    const errs = [];
    if (!p || typeof p !== 'object') return ['Payload must be a JSON object'];
    if (!p.language || typeof p.language !== 'string') errs.push('"language" (ISO code) is required');
    if (!p.lines && !p.text) errs.push('Provide "lines" (with timings) or plain "text"');
    if (p.lines) {
      if (!Array.isArray(p.lines)) errs.push('"lines" must be an array');
      else p.lines.slice(0, 5000).forEach((l, i) => {
        if (typeof (l.text ?? (l.words && l.words.length)) === 'undefined') errs.push(`lines[${i}] needs "text" or "words"`);
        if (l.words) l.words.forEach((w, j) => {
          if (!(w.text ?? w.word ?? w.t)) errs.push(`lines[${i}].words[${j}] has no text`);
          if (isNaN(+(w.start ?? w.s)) || isNaN(+(w.end ?? w.e))) errs.push(`lines[${i}].words[${j}] needs numeric start/end`);
          else if (+(w.end ?? w.e) < +(w.start ?? w.s)) errs.push(`lines[${i}].words[${j}] ends before it starts`);
        });
      });
    }
    return errs.slice(0, 12);
  }

  /* ---------- exporting ---------- */
  const lineText = (l, field) => {
    if (field === 'tr') return (l.tr || '').trim();
    const o = l.words.map(w => w.t).join(' ').replace(/\s+([，。！？、])/g, '$1');
    return field === 'both' && (l.tr || '').trim() ? o + '\n' + l.tr.trim() : o;
  };
  function chunkLine(l, field, o) {
    const maxChars = o.maxChars || 0, maxDur = o.maxDur || 0;
    if (field === 'tr') {
      const txt = lineText(l, 'tr'); if (!txt) return [];
      if (!maxChars || txt.length <= maxChars) return [{ start: l.start, end: l.end, text: txt }];
      const words = txt.split(/\s+/), parts = []; let cur = '';
      for (const w of words) { if (cur && (cur + ' ' + w).length > maxChars) { parts.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
      if (cur) parts.push(cur);
      const tot = parts.reduce((a, p) => a + p.length, 0); let t = l.start;
      return parts.map(p => { const d = (l.end - l.start) * p.length / tot; const c = { start: t, end: t + d, text: p }; t += d; return c; });
    }
    if (field === 'both') return [{ start: l.start, end: l.end, text: lineText(l, 'both') }];
    if (!maxChars && !maxDur) return [{ start: l.start, end: l.end, text: lineText(l, 'orig'), words: l.words }];
    const out = []; let cur = [];
    const flush = () => { if (cur.length) { out.push({ start: cur[0].s, end: cur[cur.length - 1].e, text: cur.map(w => w.t).join(' '), words: cur }); cur = []; } };
    for (const w of l.words) {
      const nt = cur.length ? cur.map(x => x.t).join(' ') + ' ' + w.t : w.t;
      if (cur.length && ((maxChars && nt.length > maxChars) || (maxDur && w.e - cur[0].s > maxDur))) flush();
      cur.push(w);
    }
    flush();
    return out;
  }
  function cuesFor(lines, field, o = {}) {
    const cues = [];
    lines.forEach(l => chunkLine(l, field, o).forEach(c => cues.push(c)));
    return cues.map(c => ({ ...c, end: Math.max(c.end, c.start + (o.minDur || 0.2)) }));
  }
  function toSRT(lines, field, o) {
    return cuesFor(lines, field, o).map((c, i) => `${i + 1}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${c.text}\n`).join('\n');
  }
  function toVTT(lines, field, o) {
    return 'WEBVTT\n\n' + cuesFor(lines, field, o).map((c, i) => `${i + 1}\n${fmt(c.start, '.')} --> ${fmt(c.end, '.')}\n${c.text}\n`).join('\n');
  }
  function toTXT(lines, field, o = {}) {
    return lines.map(l => {
      const t = lineText(l, field); if (!t) return null;
      return o.timestamps ? `[${fmt(l.start, '.', false)}] ${t}` : t;
    }).filter(x => x !== null).join('\n') + '\n';
  }
  function hexToAss(hex, alpha = 0) {
    const m = String(hex).replace('#', '').match(/^([0-9a-f]{6})$/i); const h = m ? m[1] : 'ffffff';
    const r = h.slice(0, 2), g = h.slice(2, 4), b = h.slice(4, 6);
    return `&H${alpha.toString(16).toUpperCase().padStart(2, '0')}${b}${g}${r}`.toUpperCase().replace('&H', '&H');
  }
  const assEsc = (s) => s.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N');
  function toASS(lines, field, o = {}, st = {}) {
    const s = Object.assign({ font: 'Arial', size: 48, primary: '#ffffff', secondary: '#ffd54a', outline: '#000000', back: '#000000', bold: true, outlineW: 2.5, shadow: 1, align: 2, marginV: 40, resX: 1920, resY: 1080, karaoke: false, boxed: false }, st);
    const head = `[Script Info]\nTitle: ${assEsc(o.title || 'Transcript')}\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\nPlayResX: ${s.resX}\nPlayResY: ${s.resY}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,${s.font},${s.size},${hexToAss(s.primary)},${hexToAss(s.secondary)},${hexToAss(s.outline)},${hexToAss(s.back, s.boxed ? 0x60 : 0x80)},${s.bold ? -1 : 0},0,0,0,100,100,0,0,${s.boxed ? 3 : 1},${s.outlineW},${s.shadow},${s.align},60,60,${s.marginV},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
    const ev = cuesFor(lines, field, o).map(c => {
      let text;
      if (s.karaoke && field !== 'tr' && c.words && c.words.length) {
        let t = c.start; text = '';
        c.words.forEach(w => {
          const gap = Math.max(0, Math.round((w.s - t) * 100)); if (gap > 0) text += `{\\k${gap}}`;
          const d = Math.max(1, Math.round((w.e - w.s) * 100)); text += `{\\kf${d}}${assEsc(w.t)} `; t = w.e;
        });
        text = text.trim();
      } else text = assEsc(c.text);
      return `Dialogue: 0,${fmtAss(c.start)},${fmtAss(c.end)},Default,,0,0,0,,${text}`;
    }).join('\n');
    return head + ev + '\n';
  }
  function toJSONExport(project, o = {}) {
    return JSON.stringify({
      format: 'transcription-studio/1', title: project.name, language: project.lang, duration: project.duration,
      translation: project.translate && project.translate.on ? { target: project.translate.target, tone: project.translate.tone } : null,
      alignment: { method: project.alignMethod || 'unknown', note: 'a0/a1 = machine-estimated times, start/end = current (possibly human-corrected) times' },
      lines: project.lines.map(l => ({
        id: l.id, start: l.start, end: l.end, text: lineText(l, 'orig'), translation: o.includeTranslation === false ? undefined : (l.tr || undefined),
        words: l.words.map(w => ({ text: w.t, start: w.s, end: w.e, pron: w.pron, machine_start: w.a0, machine_end: w.a1, confidence: w.conf, verified: w.v ? true : undefined }))
      }))
    }, null, o.pretty === false ? 0 : 2);
  }
  function bilingualTXT(lines) { return lines.map(l => `${lineText(l, 'orig')}\n${l.tr || ''}\n`).join('\n'); }

  /* ---------- evaluation ---------- */
  const norm = (s) => String(s).toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);
  function editDistance(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  function wer(ref, hyp) { const r = norm(ref), h = norm(hyp); return r.length ? editDistance(r, h) / r.length : (h.length ? 1 : 0); }
  function cer(ref, hyp) { const r = Array.from(norm(ref).join(' ')), h = Array.from(norm(hyp).join(' ')); return r.length ? editDistance(r, h) / r.length : (h.length ? 1 : 0); }
  function boundaryError(lines) { // |human - machine| in ms for words that have machine times
    const errs = [];
    lines.forEach(l => l.words.forEach(w => { if (w.a0 != null) { errs.push(Math.abs(w.s - w.a0) * 1000); errs.push(Math.abs(w.e - w.a1) * 1000); } }));
    if (!errs.length) return null;
    errs.sort((a, b) => a - b);
    return { n: errs.length, median: errs[Math.floor(errs.length / 2)], mean: errs.reduce((a, b) => a + b, 0) / errs.length, p90: errs[Math.floor(errs.length * 0.9)] };
  }


  /* ---------- minimal ZIP writer (store, no compression) ---------- */
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function makeZip(files) {
    const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
    const u16 = (v) => [v & 255, (v >> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const head = new Uint8Array([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
      chunks.push(head, name, data);
      central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
      off += head.length + name.length + data.length;
    }
    const cdSize = central.reduce((a, c) => a + c.length, 0);
    const end = new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), ...u16(0)]);
    const all = [...chunks, ...central, end], out = new Uint8Array(all.reduce((a, c) => a + c.length, 0)); let p = 0;
    for (const c of all) { out.set(c, p); p += c.length; }
    return out;
  }


  /* ---------- correction memory ----------
     scope: 'auto' (reusable once the same fix was made twice), 'global', 'language', 'project', 'once' (never reused). */
  const bare = (s) => String(s).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  function eligibleCorrections(corr, lang, pid) {
    const autoCount = new Map();
    corr.forEach((c) => { if (!c.disabled && (c.scope || 'auto') === 'auto') { const k = c.from + '\u0000' + c.to; autoCount.set(k, (autoCount.get(k) || 0) + 1); } });
    const seen = new Set(), out = [];
    for (const c of corr) {
      if (c.disabled || !c.from || !c.to) continue; const sc = c.scope || 'auto';
      let ok = false;
      if (sc === 'global') ok = true;
      else if (sc === 'language') ok = !lang || c.lang === lang;
      else if (sc === 'project') ok = !!pid && c.pid === pid;
      else if (sc === 'auto') ok = autoCount.get(c.from + '\u0000' + c.to) >= 2 && (!lang || c.lang === lang || c.lang === 'und');
      if (ok) { const k = c.from + '\u0000' + c.to; if (!seen.has(k)) { seen.add(k); out.push(c); } }
    }
    return out;
  }
  function memoryRules(corr, lang, pid) { // single-word substitutions for imports and re-processing
    const m = new Map();
    eligibleCorrections(corr, lang, pid).forEach((c) => { if (/\s/.test(c.from.trim()) || /\s/.test(c.to.trim())) return; const f = bare(c.from).toLowerCase(), t = bare(c.to); if (f && t && bare(c.from) !== t) m.set(f, t); });
    return m;
  }
  function promptTerms(corr, lang, pid) { // vocabulary hint for the recogniser's initial prompt (names, terms) — a decoding hint, not training
    const seen = new Set(), terms = [];
    eligibleCorrections(corr, lang, pid).forEach((c) => { const t = c.to.trim(); if (t.length <= 40 && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); terms.push(t); } });
    const s = terms.slice(-40).join(', '); return s.length > 220 ? s.slice(0, 220) : s;
  }

  /* ---------- language ---------- */
  function detectScript(text) {
    const sets = { el: /[Ͱ-Ͽἀ-῿]/g, ru: /[Ѐ-ӿ]/g, ar: /[؀-ۿ]/g, he: /[֐-׿]/g, ja: /[぀-ヿ]/g, zh: /[一-鿿]/g, ko: /[가-힯]/g, th: /[฀-๿]/g, hi: /[ऀ-ॿ]/g, bn: /[ঀ-৿]/g, ta: /[஀-௿]/g, ka: /[Ⴀ-ჿ]/g, hy: /[԰-֏]/g };
    const total = (text.match(/\p{L}/gu) || []).length; if (!total) return null;
    let best = null, bc = 0;
    for (const [k, re] of Object.entries(sets)) { const c = (text.match(re) || []).length; if (c > bc) { bc = c; best = k; } }
    if (best && bc / total > 0.4) return best === 'zh' && /[぀-ヿ]/.test(text) ? 'ja' : best;
    return 'latin';
  }
  const LANGS = [['en','English'],['el','Greek'],['fr','French'],['es','Spanish'],['de','German'],['it','Italian'],['pt','Portuguese'],['nl','Dutch'],['sv','Swedish'],['no','Norwegian'],['da','Danish'],['fi','Finnish'],['pl','Polish'],['cs','Czech'],['sk','Slovak'],['hu','Hungarian'],['ro','Romanian'],['bg','Bulgarian'],['sr','Serbian'],['hr','Croatian'],['sl','Slovenian'],['uk','Ukrainian'],['ru','Russian'],['be','Belarusian'],['lt','Lithuanian'],['lv','Latvian'],['et','Estonian'],['tr','Turkish'],['az','Azerbaijani'],['ka','Georgian'],['hy','Armenian'],['he','Hebrew'],['ar','Arabic'],['fa','Persian'],['ur','Urdu'],['hi','Hindi'],['bn','Bengali'],['ta','Tamil'],['te','Telugu'],['mr','Marathi'],['gu','Gujarati'],['pa','Punjabi'],['ne','Nepali'],['si','Sinhala'],['th','Thai'],['vi','Vietnamese'],['id','Indonesian'],['ms','Malay'],['tl','Filipino'],['zh','Chinese (Mandarin)'],['yue','Cantonese'],['ja','Japanese'],['ko','Korean'],['mn','Mongolian'],['kk','Kazakh'],['uz','Uzbek'],['sw','Swahili'],['am','Amharic'],['yo','Yoruba'],['ha','Hausa'],['zu','Zulu'],['af','Afrikaans'],['sq','Albanian'],['mk','Macedonian'],['bs','Bosnian'],['is','Icelandic'],['ga','Irish'],['cy','Welsh'],['mt','Maltese'],['ca','Catalan'],['eu','Basque'],['gl','Galician'],['la','Latin'],['eo','Esperanto'],['mixed','Mixed / multiple']];
  const langName = (c) => c === 'und' ? 'Not set' : (LANGS.find(l => l[0] === c) || [c, c])[1];

  return { eligibleCorrections, memoryRules, promptTerms, bare, crc32, makeZip, uid, clamp, r3, fmt, fmtShort, fmtAss, parseTime, tokenizeLine, weight, envelope, detectVoiced, alignLines, evenLineWords, retimeLineText, parseCues, cuesToLines, linesFromJSON, validatePayload, lineText, cuesFor, toSRT, toVTT, toTXT, toASS, toJSONExport, bilingualTXT, wer, cer, boundaryError, detectScript, LANGS, langName, hexToAss };
})();
if (typeof module !== 'undefined') module.exports = Core;
