'use strict';
// Resource manager: memory checks before heavy stages and a monitor that records pressure during them.
const os = require('os');
const freeMB = () => Math.round(os.freemem() / 1048576);
const totalMB = () => Math.round(os.totalmem() / 1048576);

async function waitForMemory(needMB, { timeoutMs = 45000, signal, onWait } = {}) {
  const t0 = Date.now();
  while (freeMB() < needMB) {
    if (signal && signal.aborted) throw new Error('Cancelled');
    if (Date.now() - t0 > timeoutMs) return false;
    onWait && onWait(freeMB(), needMB);
    await new Promise((r) => setTimeout(r, 2000));
  }
  return true;
}

class Monitor {
  constructor(floorMB, onPressure, intervalMs = 2000) { this.floor = floorMB; this.cb = onPressure; this.iv = intervalMs; this.min = freeMB(); this.samples = 0; this.t = null; }
  start() { this.t = setInterval(() => { const f = freeMB(); this.samples++; if (f < this.min) this.min = f; if (f < this.floor && this.cb) this.cb(f); }, this.iv); return this; }
  stop() { clearInterval(this.t); return { minFreeMB: this.min, samples: this.samples, totalMB: totalMB() }; }
}
module.exports = { freeMB, totalMB, waitForMemory, Monitor };
