'use strict';
// FFmpeg/ffprobe wrappers. Original recordings are never modified; working copies live in the project folder.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const Core = require('../shared/core.js');

function tools(resDir) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const dir = require('./resources').binDir(resDir, 'ffmpeg');
  return { ffmpeg: process.env.TS_FFMPEG || path.join(dir, 'ffmpeg' + exe), ffprobe: process.env.TS_FFPROBE || path.join(dir, 'ffprobe' + exe) };
}

function probe(t, file) {
  return new Promise((resolve, reject) => {
    execFile(t.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { windowsHide: true, maxBuffer: 16 << 20, timeout: 60000 }, (err, out) => {
      if (err) return reject(new Error('This file could not be read as media: ' + (err.message || '').split('\n')[0]));
      let j; try { j = JSON.parse(out); } catch { return reject(new Error('Unreadable media information')); }
      const streams = j.streams || [];
      const audio = streams.filter((s) => s.codec_type === 'audio').map((s, i) => ({ ordinal: i, index: s.index, codec: s.codec_name, channels: s.channels, sampleRate: +s.sample_rate || null, layout: s.channel_layout, lang: s.tags && s.tags.language, title: s.tags && s.tags.title }));
      const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
      const rate = (r) => { if (!r) return null; const [a, b] = r.split('/').map(Number); return b ? a / b : null; };
      const dur = +(j.format && j.format.duration) || +(audio[0] && streams.find((s) => s.index === audio[0].index).duration) || 0;
      if (!audio.length) return reject(new Error('This file has no audio track.'));
      resolve({
        container: j.format && j.format.format_name, durationSec: dur, sizeBytes: +(j.format && j.format.size) || null, bitRate: +(j.format && j.format.bit_rate) || null,
        audio, video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: rate(v.avg_frame_rate), rFps: rate(v.r_frame_rate), variableFrameRate: !!(v.avg_frame_rate && v.r_frame_rate && Math.abs(rate(v.avg_frame_rate) - rate(v.r_frame_rate)) > 0.01) } : null,
      });
    });
  });
}

function runFfmpeg(t, args, { duration, onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(t.ffmpeg, ['-nostdin', '-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.stdout.on('data', (d) => { const m = String(d).match(/out_time_(?:us|ms)=(\d+)/g); if (m && duration && onProgress) { const v = +m[m.length - 1].split('=')[1]; onProgress(Math.min(1, v / 1e6 / duration)); } });
    const abort = () => { try { p.kill(); } catch { } };
    if (signal) signal.addEventListener('abort', abort, { once: true });
    p.on('error', (e) => reject(new Error('FFmpeg could not start: ' + e.message)));
    p.on('close', (code) => { if (signal && signal.aborted) return reject(new Error('Cancelled')); code === 0 ? resolve() : reject(new Error('FFmpeg failed: ' + err.split('\n').filter(Boolean).slice(-2).join(' '))); });
  });
}

// 16 kHz mono PCM working copy of the chosen audio stream.
function extractWav(t, src, dst, audioOrdinal, opts) {
  return runFfmpeg(t, ['-i', src, '-map', `0:a:${audioOrdinal || 0}`, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dst], opts);
}
function cutWav(t, src, dst, start, end, opts) {
  return runFfmpeg(t, ['-ss', String(start), '-to', String(end), '-i', src, '-c', 'copy', dst], opts);
}
function makeProxy(t, src, dst, duration, opts) {
  return runFfmpeg(t, ['-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=-2:480', '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libvorbis', '-ac', '2', dst], { duration, ...opts });
}

function wavDataRange(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = Buffer.alloc(12); fs.readSync(fd, h, 0, 12, 0);
    if (h.toString('ascii', 0, 4) !== 'RIFF' || h.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
    let pos = 12; const size = fs.fstatSync(fd).size, ch = Buffer.alloc(8);
    while (pos + 8 <= size) {
      fs.readSync(fd, ch, 0, 8, pos); const id = ch.toString('ascii', 0, 4); let len = ch.readUInt32LE(4);
      if (id === 'data') { if (len === 0xffffffff || pos + 8 + len > size) len = size - pos - 8; return { offset: pos + 8, length: len }; }
      pos += 8 + len + (len & 1);
    }
    throw new Error('No audio data in WAV');
  } finally { fs.closeSync(fd); }
}

// Streams the WAV once, producing waveform peaks (400/s min,max Int16) and a 10 ms RMS envelope. Bounded memory.
async function analyseWav(wav, outDir) {
  const { offset, length } = wavDataRange(wav), sr = 16000, PEAK = 40, ENV = 160;
  const nPeaks = Math.ceil(length / 2 / PEAK), nEnv = Math.floor(length / 2 / ENV);
  const peaks = new Int16Array(nPeaks * 2), env = new Float32Array(nEnv);
  const stream = fs.createReadStream(wav, { start: offset, end: offset + length - 1, highWaterMark: 1 << 20 });
  let carry = Buffer.alloc(0), si = 0, pMin = 32767, pMax = -32768, pc = 0, pi = 0, eAcc = 0, ec = 0, ei = 0;
  for await (const chunk of stream) {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk, n = buf.length >> 1;
    for (let i = 0; i < n; i++) {
      const v = buf.readInt16LE(i * 2);
      if (v < pMin) pMin = v; if (v > pMax) pMax = v; if (++pc === PEAK) { peaks[pi++] = pMin; peaks[pi++] = pMax; pMin = 32767; pMax = -32768; pc = 0; }
      const f = v / 32768; eAcc += f * f; if (++ec === ENV) { if (ei < nEnv) env[ei++] = Math.sqrt(eAcc / ENV); eAcc = 0; ec = 0; }
      si++;
    }
    carry = (buf.length & 1) ? buf.subarray(buf.length - 1) : Buffer.alloc(0);
  }
  if (pc > 0 && pi < peaks.length) { peaks[pi++] = pMin; peaks[pi++] = pMax; }
  fs.writeFileSync(path.join(outDir, 'peaks.bin'), Buffer.from(peaks.buffer, peaks.byteOffset, peaks.byteLength));
  fs.writeFileSync(path.join(outDir, 'env.bin'), Buffer.from(env.buffer, env.byteOffset, env.byteLength));
  const duration = si / sr, voiced = Core.detectVoiced(env, 0.01);
  let peak = 0; for (let i = 0; i < peaks.length; i++) peak = Math.max(peak, Math.abs(peaks[i]));
  return { duration, samples: si, peakLevel: peak / 32768, voicedSeconds: voiced.reduce((a, s) => a + s.e - s.s, 0), voicedSegments: voiced.length, env, voiced };
}

// Splits long recordings into bounded chunks, cutting where the signal is quietest.
function chunkPlan(env, duration, chunkSec = 900) {
  if (duration <= chunkSec * 1.25) return [[0, duration]];
  const cuts = [0];
  for (let t = chunkSec; t < duration - chunkSec * 0.25; t += chunkSec) {
    let best = t, bv = Infinity; const lo = Math.max(cuts[cuts.length - 1] + 60, t - 30), hi = Math.min(duration - 30, t + 30);
    for (let x = lo; x <= hi; x += 0.01) { const i = Math.floor(x / 0.01); let a = 0; for (let k = -10; k <= 10; k++) a += env[Math.min(env.length - 1, Math.max(0, i + k))]; if (a < bv) { bv = a; best = x; } }
    cuts.push(Math.round(best * 100) / 100);
  }
  cuts.push(duration);
  return cuts.slice(0, -1).map((s, i) => [s, cuts[i + 1]]);
}
module.exports = { tools, probe, extractWav, cutWav, makeProxy, analyseWav, chunkPlan, runFfmpeg };
