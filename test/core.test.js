const C = require('../shared/core.js'); const assert = require('assert');
const sr = 16000, dur = 6; const x = new Float32Array(sr*dur);
const bursts = [[0.5,2.0],[2.8,4.2],[4.6,5.4]];
for (const [a,b] of bursts) for (let i=Math.floor(a*sr); i<Math.floor(b*sr); i++) x[i] = 0.4*Math.sin(i*0.3)*(0.6+0.4*Math.sin(i*0.002)) ;
for (let i=0;i<x.length;i++) x[i]+= (Math.random()-0.5)*0.004;
const env = C.envelope(x, sr), v = C.detectVoiced(env);
console.log('voiced', v.map(s=>[s.s.toFixed(2), s.e.toFixed(2)]));
assert.strictEqual(v.length, 3);
bursts.forEach(([a,b],i)=>{ assert(Math.abs(v[i].s-a)<0.12 && Math.abs(v[i].e-b)<0.12, 'seg '+i); });
const lines = C.alignLines(['Hello wonderful world today','Καλημέρα κόσμε','你好世界'], v, dur, env);
console.log(JSON.stringify(lines.map(l=>[l.start,l.end,l.words.map(w=>w.t+':'+w.s+'-'+w.e).join(' ')]),null,0));
assert.strictEqual(lines.length,3);
let prevE=0; lines.forEach(l=>l.words.forEach(w=>{assert(w.e>=w.s); assert(w.s>=prevE-1e-6,'monotonic '+w.t); prevE=w.e;}));
// exports
const srt = C.toSRT(lines,'orig',{}); assert(/^1\n00:00:0\d,\d{3} --> /.test(srt));
assert(C.toVTT(lines,'orig',{}).startsWith('WEBVTT'));
const ass = C.toASS(lines,'orig',{},{karaoke:true}); assert(ass.includes('\\kf') && ass.includes('Dialogue:'));
console.log(ass.split('\n').slice(8,10).join('\n'));
// parse round trip
const cues = C.parseCues(srt); assert.strictEqual(cues.length,3);
const vtt = C.parseCues(C.toVTT(lines,'orig',{})); assert.strictEqual(vtt.length,3);
assert.strictEqual(C.parseCues('WEBVTT\n\n01:02.500 --> 01:04.000\nhi <b>there</b>\n')[0].start, 62.5);
// chunking
const ch = C.cuesFor(lines,'orig',{maxChars:12}); assert(ch.length>3);
// wer
assert.strictEqual(C.wer('the cat sat','the cat sat'),0); assert(Math.abs(C.wer('the cat sat','the bat sat')-1/3)<1e-9);
assert.strictEqual(C.detectScript('Καλημέρα κόσμε'),'el'); assert.strictEqual(C.detectScript('hello'),'latin');
assert.strictEqual(C.tokenizeLine('你好世界,ok').length,5);
// retime
const l0 = lines[0]; const nw = C.retimeLineText(l0,'Hello wonderful world'); assert.strictEqual(nw.length,3);
assert.deepStrictEqual(C.validatePayload({language:'el',lines:[{text:'a',words:[{text:'a',start:2,end:1}]}]}).length,1);
assert.strictEqual(C.fmt(61.9996,','),'00:01:02,000');
console.log(C.boundaryError(lines));
console.log('ALL OK');
