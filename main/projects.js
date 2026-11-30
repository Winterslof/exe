'use strict';
// Project storage: one folder per project, atomic writes, rotating backups, automatic recovery.
const fs = require('fs');
const path = require('path');

function atomicWrite(file, data) {
  const tmp = file + '.tmp'; const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
class Projects {
  constructor(root) { this.root = root; this.dir = path.join(root, 'Projects'); this.bak = path.join(root, 'Backups'); this.lastBackup = new Map(); }
  folder(id) { if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Bad project id'); return path.join(this.dir, id); }
  create(id) { const f = this.folder(id); fs.mkdirSync(f, { recursive: true }); return f; }
  save(project) {
    const f = this.folder(project.id); fs.mkdirSync(f, { recursive: true });
    const file = path.join(f, 'project.json'); const json = JSON.stringify(project);
    if (fs.existsSync(file)) { // keep the previous good version as a rolling backup (at most one per minute, 8 kept)
      const now = Date.now();
      if (now - (this.lastBackup.get(project.id) || 0) > 60000) {
        const bd = path.join(this.bak, project.id); fs.mkdirSync(bd, { recursive: true });
        try { fs.copyFileSync(file, path.join(bd, new Date(now).toISOString().replace(/[:.]/g, '-') + '.json')); } catch { }
        this.lastBackup.set(project.id, now);
        const old = fs.readdirSync(bd).sort(); while (old.length > 8) fs.rmSync(path.join(bd, old.shift()), { force: true });
      }
    }
    atomicWrite(file, json); return true;
  }
  load(id) {
    const f = this.folder(id), file = path.join(f, 'project.json');
    try { return { project: JSON.parse(fs.readFileSync(file, 'utf8')), recovered: false }; } catch (e) {
      const bd = path.join(this.bak, id);
      const list = fs.existsSync(bd) ? fs.readdirSync(bd).sort().reverse() : [];
      for (const b of list) { try { const p = JSON.parse(fs.readFileSync(path.join(bd, b), 'utf8')); atomicWrite(file, JSON.stringify(p)); p.recoveredFrom = b; return { project: p, recovered: true }; } catch { } }
      throw new Error('Project data is unreadable and no backup could be restored.');
    }
  }
  list() {
    if (!fs.existsSync(this.dir)) return [];
    const out = [];
    for (const d of fs.readdirSync(this.dir)) {
      try { const { project, recovered } = this.load(d); out.push({ id: project.id, name: project.name, lang: project.lang, duration: project.duration, updatedAt: project.updatedAt, createdAt: project.createdAt, lines: project.lines ? project.lines.length : 0, status: project.status, recovered }); } catch { }
    }
    return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  remove(id) { fs.rmSync(this.folder(id), { recursive: true, force: true }); }
}
module.exports = { Projects, atomicWrite };
