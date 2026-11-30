'use strict';
// Deterministic subtitle segmentation from timed words. Word timings are never altered here.
const DEFAULTS = { maxChars: 42, maxLines: 2, minDur: 1.0, maxDur: 7.0, maxCPS: 17, pauseSplit: 0.8, minCharsForSentenceSplit: 14, speakerSplit: true };
const CJKRE = /[぀-ヿ㐀-鿿豈-﫿가-힯฀-๿]/;
const SENT = /[.!?…。！？]["')\]]*$/;

function segment(words, opts = {}) {
  const o = { ...DEFAULTS, ...opts }, lines = []; let cur = [];
  const text = (ws) => ws.map((w) => w.t).join(CJKRE.test(ws[0] ? ws[0].t : '') ? '' : ' ');
  const flush = () => { if (cur.length) { lines.push(cur); cur = []; } };
  words.forEach((w) => {
    if (w.kind === 'sound') { flush(); lines.push([w]); return; }
    if (cur.length) {
      const prev = cur[cur.length - 1], gap = w.s - prev.e, cjk = CJKRE.test(w.t), limit = (cjk ? Math.round(o.maxChars * 0.5) : o.maxChars) * o.maxLines;
      const len = text(cur).length + 1 + w.t.length, dur = w.e - cur[0].s;
      if (gap >= o.pauseSplit || (o.speakerSplit && w.speaker !== prev.speaker) || len > limit || dur > o.maxDur ||
        (SENT.test(prev.t) && text(cur).length >= o.minCharsForSentenceSplit)) flush();
    }
    cur.push(w);
  });
  flush();
  return lines.map((ws, i) => ({
    id: Math.random().toString(36).slice(2, 10) + i, start: ws[0].s, end: ws[ws.length - 1].e, tr: '',
    words: ws.map(({ t, s, e, conf, a0, a1, flags, kind, speaker }) => ({ t, s, e, a0, a1, conf, flags, kind, speaker })),
  }));
}

// Flags suspicious results; flags never delete or change text.
function audit(lines, duration) {
  const issues = [];
  lines.forEach((l, li) => l.words.forEach((w, wi) => {
    const f = [];
    if (!(w.e >= w.s)) f.push('negative-duration');
    if (w.s < 0 || (duration && w.e > duration + 0.05)) f.push('outside-media');
    if (w.kind !== 'sound' && w.e - w.s > 2.5) f.push('long-word');
    if (w.conf != null && w.conf < 0.4) f.push('low-probability');
    if (f.length) { w.flags = [...new Set([...(w.flags || []), ...f])]; issues.push({ line: li, word: wi, flags: f }); }
  }));
  // repetition loops (a common recogniser failure on music/silence)
  const flat = lines.flatMap((l, li) => l.words.map((w, wi) => ({ w, li, wi })));
  for (let i = 0; i < flat.length;) {
    let j = i; while (j + 1 < flat.length && flat[j + 1].w.t.toLowerCase() === flat[i].w.t.toLowerCase()) j++;
    if (j - i >= 7) for (let k = i; k <= j; k++) { flat[k].w.flags = [...new Set([...(flat[k].w.flags || []), 'repeat-loop'])]; }
    if (j - i >= 7) issues.push({ line: flat[i].li, word: flat[i].wi, flags: ['repeat-loop'], count: j - i + 1 });
    i = j + 1;
  }
  return issues;
}
module.exports = { segment, audit, DEFAULTS };
