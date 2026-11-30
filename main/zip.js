'use strict';
// Minimal, safe ZIP extractor (store + deflate). Rejects path traversal, absolute paths and oversize entries.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');

function readEntries(fd, size) {
  const tailLen = Math.min(size, 65557), tail = Buffer.alloc(tailLen);
  fs.readSync(fd, tail, 0, tailLen, size - tailLen);
  let e = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Not a zip file');
  const count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  if (count === 0xffff || cdOff === 0xffffffff) throw new Error('ZIP64 archives are not supported');
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
  const out = []; let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
    const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), off = cd.readUInt32LE(p + 42);
    out.push({ name: cd.toString('utf8', p + 46, p + 46 + nl), method, csize, usize, off });
    p += 46 + nl + xl + cl;
  }
  return out;
}

async function extract(zipPath, destDir, { maxTotalBytes = 3e9 } = {}) {
  const fd = fs.openSync(zipPath, 'r'), size = fs.fstatSync(fd).size;
  const root = path.resolve(destDir); fs.mkdirSync(root, { recursive: true });
  const files = [];
  try {
    const entries = readEntries(fd, size); let total = 0;
    for (const en of entries) {
      const norm = en.name.replace(/\\/g, '/');
      if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || norm.split('/').includes('..')) throw new Error('Unsafe path in archive: ' + en.name);
      const target = path.resolve(root, norm);
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Unsafe path in archive: ' + en.name);
      if (norm.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
      total += en.usize; if (total > maxTotalBytes) throw new Error('Archive too large');
      if (en.method !== 0 && en.method !== 8) throw new Error('Unsupported zip compression method ' + en.method);
      const lh = Buffer.alloc(30); fs.readSync(fd, lh, 0, 30, en.off);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('Corrupt zip entry');
      const dataOff = en.off + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const input = fs.createReadStream(zipPath, { start: dataOff, end: dataOff + en.csize - 1 });
      const output = fs.createWriteStream(target);
      if (en.method === 8) await pipeline(input, zlib.createInflateRaw(), output); else await pipeline(input, output);
      if (fs.statSync(target).size !== en.usize) throw new Error('Size mismatch extracting ' + en.name);
      files.push(target);
    }
  } finally { fs.closeSync(fd); }
  return files;
}
module.exports = { extract };
