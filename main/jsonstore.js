'use strict';
// Small record stores (corrections, datasets, models, history) as atomic JSON files in Settings/.
const fs = require('fs');
const path = require('path');
const { atomicWrite } = require('./projects');
class JsonStore {
  constructor(dir) { this.dir = dir; this.cache = {}; fs.mkdirSync(dir, { recursive: true }); }
  file(n) { if (!/^[a-z]+$/.test(n)) throw new Error('bad store'); return path.join(this.dir, n + '.json'); }
  all(n) {
    if (!this.cache[n]) {
      try { this.cache[n] = JSON.parse(fs.readFileSync(this.file(n), 'utf8')); }
      catch { try { this.cache[n] = JSON.parse(fs.readFileSync(this.file(n) + '.bak', 'utf8')); } catch { this.cache[n] = []; } }
    }
    return this.cache[n];
  }
  flush(n) { const f = this.file(n); try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak'); } catch { } atomicWrite(f, JSON.stringify(this.cache[n])); }
  put(n, rec) { const a = this.all(n), i = a.findIndex((r) => r.id === rec.id); if (i >= 0) a[i] = rec; else a.push(rec); this.flush(n); return true; }
  del(n, id) { this.cache[n] = this.all(n).filter((r) => r.id !== id); this.flush(n); return true; }
  clear(n) { this.cache[n] = []; this.flush(n); return true; }
}
module.exports = { JsonStore };
