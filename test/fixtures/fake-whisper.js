#!/usr/bin/env node
// Stand-in for whisper-cli used only by tests: honours the flags the pipeline passes and writes whisper.cpp-shaped JSON.
const fs = require('fs'); const a = process.argv.slice(2);
const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
if (a.includes('-h')) { console.error('usage: whisper-cli [options] file0.wav\n  -m FNAME, --model FNAME\n  -sow, --split-on-word\n  -pp, --print-progress\n  -ng, --no-gpu\n  --prompt PROMPT\n  --vad\n  -dl, --detect-language'); process.exit(0); }
if (a.includes('-dl')) { console.error('whisper_full_with_state: auto-detected language: el (p = 0.97)'); process.exit(0); }
if (process.env.FAKE_FAIL) { console.error('boom'); process.exit(3); }
const words = [[' And', 0, 400], [' so', 400, 700], [' my', 700, 900], [' fellow', 900, 1400], [' Americans', 1400, 2200], [',', 2200, 2200], [' ask', 2400, 2700], [' not', 2700, 3000], [' what', 3000, 3200], [' your', 3200, 3400], [' country', 3400, 3900], [' can', 3900, 4100], [' do', 4100, 4300], [' for', 4300, 4500], [' you', 4500, 5000], ['.', 5000, 5000], [' [MUSIC]', 5200, 6000]];
const j = { systeminfo: 'AVX2 = 1', result: { language: arg('-l') === 'auto' ? 'en' : arg('-l') }, transcription: words.map(([t, f, to]) => ({ offsets: { from: f, to }, text: t, tokens: [{ text: t, p: 0.9, id: 1 }, { text: '[_TT_5]', p: 0.1, id: 50400 }] })) };
console.error('progress = 50%'); console.error('progress = 100%');
fs.writeFileSync(arg('-of') + '.json', JSON.stringify(j)); process.exit(0);
