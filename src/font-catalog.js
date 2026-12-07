'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const NERD_RE = /nerd|\bnf\b|\bnfm\b|\bnfp\b/i;
const MONO_RE = /mono|code|menlo|monaco|courier|consola|hack|fira|jetbrains|meslo|maple|cascadia|inconsolata|iosevka|victor|berkeley|geist|ibm plex/i;

function readChunk(fd, offset, length) {
  const buf = Buffer.allocUnsafe(length);
  const bytesRead = fs.readSync(fd, buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

function decodeNameString(buf, offset, length, platformId, encodingId) {
  if (offset + length > buf.length) return '';
  let text = '';
  if (platformId === 3 || platformId === 0) {
    for (let i = 0; i + 1 < length; i += 2) {
      text += String.fromCharCode(buf.readUInt16BE(offset + i));
    }
  } else if (platformId === 1 && encodingId === 0) {
    text = buf.toString('latin1', offset, offset + length);
  }
  return text.replace(/\0/g, '').trim();
}

function parseNameTable(tbl) {
  if (tbl.length < 6) return '';
  const count = tbl.readUInt16BE(2);
  const strOff = tbl.readUInt16BE(4);
  let preferred = '';
  let legacy = '';
  for (let i = 0; i < count && 6 + i * 12 + 12 <= tbl.length; i++) {
    const rec = 6 + i * 12;
    const plat = tbl.readUInt16BE(rec);
    const enc = tbl.readUInt16BE(rec + 2);
    const nameId = tbl.readUInt16BE(rec + 6);
    if (nameId !== 1 && nameId !== 16) continue;
    const len = tbl.readUInt16BE(rec + 8);
    const off = strOff + tbl.readUInt16BE(rec + 10);
    const txt = decodeNameString(tbl, off, len, plat, enc);
    if (!txt) continue;
    if (nameId === 16 && !preferred) preferred = txt;
    if (nameId === 1 && !legacy) legacy = txt;
  }
  return preferred || legacy;
}

function parseFontFile(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const families = [];
  try {
    const head = readChunk(fd, 0, 128);
    if (head.length < 12) return families;
    const tag = head.toString('ascii', 0, 4);
    const offsets = [];
    if (tag === 'ttcf') {
      const count = Math.min(32, head.readUInt32BE(8));
      const tbl = readChunk(fd, 12, count * 4);
      for (let i = 0; i < count && i * 4 + 4 <= tbl.length; i++) {
        offsets.push(tbl.readUInt32BE(i * 4));
      }
    } else if (tag === '\x00\x01\x00\x00' || tag === 'OTTO' || tag === 'true') {
      offsets.push(0);
    }
    for (const off of offsets) {
      const sfnt = readChunk(fd, off, 12);
      if (sfnt.length < 12) continue;
      const numTables = Math.min(64, sfnt.readUInt16BE(4));
      const dir = readChunk(fd, off + 12, numTables * 16);
      for (let i = 0; i < numTables && i * 16 + 16 <= dir.length; i++) {
        const rec = i * 16;
        if (dir.toString('ascii', rec, rec + 4) === 'name') {
          const tblOff = dir.readUInt32BE(rec + 8);
          const tblLen = Math.min(65536, dir.readUInt32BE(rec + 12));
          if (tblLen < 6) break;
          const tbl = readChunk(fd, off + tblOff, tblLen);
          const name = parseNameTable(tbl);
          if (name) families.push(name);
          break;
        }
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return families;
}

function classifyFont(name) {
  if (NERD_RE.test(name)) return 'nerd';
  if (MONO_RE.test(name)) return 'mono';
  return 'other';
}

const KIND_ORDER = { nerd: 0, mono: 1, other: 2 };

function scanSystemFonts(dirs) {
  const roots = dirs || [
    path.join(os.homedir(), 'Library/Fonts'),
    '/Library/Fonts',
    '/System/Library/Fonts',
    '/System/Library/Fonts/Supplemental'
  ];
  const seen = new Set();

  function walk(dir, depth = 0) {
    if (depth > 2 || !dir || !fs.existsSync(dir)) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (/\.(ttf|otf|ttc)$/i.test(entry.name)) {
        try {
          for (const fam of parseFontFile(full)) {
            if (fam && !fam.startsWith('.')) seen.add(fam);
          }
        } catch {}
      }
    }
  }

  for (const root of roots) walk(root);
  return [...seen]
    .map(name => ({ name, kind: classifyFont(name) }))
    .sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || a.name.localeCompare(b.name));
}

let cachedFonts = null;
function getSystemFonts({ refresh = false, dirs } = {}) {
  if (dirs) return scanSystemFonts(dirs);
  if (!cachedFonts || refresh) cachedFonts = scanSystemFonts();
  return cachedFonts;
}

module.exports = { parseNameTable, parseFontFile, classifyFont, scanSystemFonts, getSystemFonts };
