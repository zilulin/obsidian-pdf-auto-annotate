'use strict';

const { Plugin, PluginSettingTab, Setting, Notice, loadPdfJs, normalizePath } = require('obsidian');

const DEFAULT_SETTINGS = {
  sourceFolder: '原件',
  outputFolder: '阅读文件',
  openAfterCreate: true,
  notifyOnCreate: true,
  backfillOnStart: true
};

/* -------------------------------------------------------------------------- */
/* Title extraction                                                           */
/* -------------------------------------------------------------------------- */

const LIGATURE_MAP = {
  '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl', '\uFB05': 'ft', '\uFB06': 'st'
};

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\uFB00-\uFB06]/g, (ch) => LIGATURE_MAP[ch] || ch)
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKey(value) {
  return cleanText(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const JOURNAL_NAME_PATTERNS = [
  /^(the\s+)?(international\s+)?journal\s+of\b/i,
  /^(international\s+)?journal\b/i,
  /^proceedings\s+of\b/i,
  /^proc\.?\s*r\.?\s*soc\.?\b/i,
  /^transactions\s+(of|on)\b/i,
  /^annals\s+of\b/i,
  /^bulletin\s+(of|de)\b/i,
  /^computer\s+methods\s+in\b/i,
  /^comput(?:er|\.)?\s+methods\b/i,
  /^computer\s+physics\s+communications\b/i,
  /^engineering\s+analysis\s+with\b/i,
  /^applied\s+ocean\s+research\b/i,
  /^ocean\s+engineering\b/i,
  /^marine\s+structures\b/i,
  /^journal\s+of\b/i,
  /^royal\s+society\b/i,
  /^royalsocietypublishing\b/i,
  /^arxiv\b/i,
  /^letters\s+in\b/i,
  /^communications\s+in\b/i
];

const KNOWN_JOURNALS = new Set([
  'journal of sound and vibration',
  'engineering analysis with boundary elements',
  'computer methods in applied mechanics and engineering',
  'computer physics communications',
  'applied ocean research',
  'ocean engineering',
  'marine structures',
  'journal of fluids and structures',
  'journal of computational physics',
  'proceedings of the royal society a',
  'proceedings of the royal society a mathematical physical and engineering sciences',
  'royal society open science',
  'journal of offshore mechanics and arctic engineering',
  'applied mathematical modelling',
  'computers structures',
  'computers and structures',
  'international journal for numerical methods in engineering',
  'international journal for numerical methods in fluids',
  'nonlinear dynamics',
  'mechanical systems and signal processing',
  'journal of marine science and engineering',
  'ships and offshore structures',
  'journal of marine science and technology',
  'coastal engineering',
  'applied sciences',
  'energies',
  'journal of hydrodynamics',
  'china ocean engineering',
  'journal of ship research',
  'ship technology research',
  'marine technology',
  'journal of vibration and acoustics',
  'structural and multidisciplinary optimization',
  'advances in engineering software',
  'engineering structures',
  'thin walled structures',
  'composite structures',
  'applied energy',
  'renewable energy',
  'energy',
  'journal of wind engineering and industrial aerodynamics',
  'international journal of offshore and polar engineering',
  'journal of waterway port coastal and ocean engineering'
].map(normalizeKey));

const JUNK_PATTERNS = [
  /^contents lists available\b/i,
  /journal homepage/i,
  /journalhomepage/i,
  /\bwww\./i,
  /^https?:\/\//i,
  /doi\s*[:.]?\s*10\./i,
  /\bdoi\.org\//i,
  /^received\b/i,
  /^accepted\b/i,
  /^available online\b/i,
  /^published\b/i,
  /^article history$/i,
  /^keywords?\b/i,
  /^abstract$/i,
  /^a\s*r\s*t\s*i\s*c\s*l\s*e\s*(i\s*n\s*f\s*o|h\s*i\s*s\s*t\s*o\s*r\s*y)?$/i,
  /^research$/i,
  /^original article$/i,
  /^research article$/i,
  /^review article$/i,
  /^short communication$/i,
  /^technical note$/i,
  /^open access$/i,
  /^check for updates$/i,
  /^cite this article\b/i,
  /^program summary$/i,
  /^article info$/i,
  /^sciencedirect$/i,
  /royalsocietypublishing/i,
  /\.org\/journal/i,
  /^microsoft\s+word\b/i,
  /^untitled\b/i
];

function buildHints(info) {
  const hints = [];
  const subject = cleanText(info && info.Subject);
  if (subject && !/doi|https?:|www\./i.test(subject)) {
    const first = subject.split(/[,;]/)[0].trim();
    if (first.length >= 5 && first.length <= 120) hints.push(first);
  }
  return hints;
}

function isJournalName(text, hints) {
  const cleaned = cleanText(text);
  if (!cleaned) return false;
  if (JOURNAL_NAME_PATTERNS.some((re) => re.test(cleaned))) return true;
  const key = normalizeKey(cleaned);
  if (KNOWN_JOURNALS.has(key)) return true;
  for (const hint of hints || []) {
    const hintKey = normalizeKey(hint);
    if (hintKey.length < 5) continue;
    if (key === hintKey) return true;
    if (key.startsWith(hintKey) && key.length - hintKey.length <= 40) return true;
    if (hintKey.startsWith(key) && key.length >= 12) return true;
  }
  return false;
}

function isJunkFragment(text) {
  return JUNK_PATTERNS.some((re) => re.test(text));
}

function looksLikeTitle(text, hints) {
  const t = cleanText(text);
  if (!t) return false;
  if (t.length < 6 || t.length > 400) return false;
  if (!/\p{L}/u.test(t)) return false;
  const words = t.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (words.length < 2) return false;
  if (t.length < 10 && words.length < 3) return false;
  if (isJunkFragment(t)) return false;
  if (/\.(pdf|docx?|pptx?|tex|dvi|indd|epub)$/i.test(t)) return false;
  if (isJournalName(t, hints)) return false;
  if (/\bvol\.?\s*\d+/i.test(t) && /\bpp?\.?\s*\d+/i.test(t)) return false;
  if (/\bdoi\b/i.test(t)) return false;
  if (/\b(?:received|accepted|available online)\b\s*:?\s*\d/i.test(t)) return false;
  return true;
}

function validateMetadataTitle(raw, hints) {
  const t = cleanText(raw);
  if (!looksLikeTitle(t, hints)) return null;
  if (t.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < 2) return null;
  return t;
}

function joinBlockLines(lines) {
  let out = '';
  for (const line of lines) {
    const t = cleanText(line.text);
    if (!t) continue;
    if (!out) {
      out = t;
      continue;
    }
    if (/[-–—/]$/.test(out) && /^[a-zà-ÿ]/.test(t)) out += t;
    else out += ' ' + t;
  }
  return cleanText(out);
}

function buildFragments(items) {
  const raw = [];
  for (const item of items || []) {
    if (!item || typeof item.str !== 'string') continue;
    const text = cleanText(item.str);
    if (!text) continue;
    const tr = item.transform || [];
    const a = Number(tr[0]) || 0;
    const b = Number(tr[1]) || 0;
    const c = Number(tr[2]) || 0;
    const d = Number(tr[3]) || 0;
    if (Math.abs(a) < 1e-6) continue;
    if (Math.abs(b) > Math.abs(a) * 0.5) continue;
    const fs = (Number(item.height) > 0 ? Number(item.height) : Math.hypot(c, d)) || 1;
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;
    const width = Number(item.width) > 0 ? Number(item.width) : text.length * fs * 0.5;
    raw.push({ text, fs, x, y, end: x + width });
  }
  if (!raw.length) return [];

  raw.sort((p, q) => q.y - p.y || p.x - q.x);
  const lines = [];
  for (const it of raw) {
    let line = null;
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 8; i--) {
      const cand = lines[i];
      if (Math.abs(cand.y - it.y) <= Math.max(2, Math.min(cand.fs, it.fs) * 0.35)) {
        line = cand;
        break;
      }
    }
    if (!line) {
      line = { y: it.y, fs: it.fs, items: [] };
      lines.push(line);
    }
    line.items.push(it);
    if (it.fs > line.fs) line.fs = it.fs;
  }

  const fragments = [];
  const finish = (cur) => {
    let text = '';
    let prev = null;
    for (const it of cur.items) {
      if (prev) {
        const gap = it.x - prev.end;
        if (gap > Math.max(0.18 * Math.max(prev.fs, it.fs), 0.5) && !/\s$/.test(text) && !/^\s/.test(it.text)) {
          text += ' ';
        }
      }
      text += it.text;
      prev = it;
    }
    return { text: cleanText(text), fs: cur.fs, x: cur.x, y: cur.y, end: cur.end };
  };
  for (const line of lines) {
    line.items.sort((p, q) => p.x - q.x);
    let cur = null;
    for (const it of line.items) {
      if (!cur) {
        cur = { fs: it.fs, x: it.x, end: it.end, items: [it] };
        continue;
      }
      const gap = it.x - cur.end;
      if (gap > Math.max(10, 0.9 * Math.max(cur.fs, it.fs))) {
        fragments.push(finish(cur));
        cur = { fs: it.fs, x: it.x, end: it.end, items: [it] };
      } else {
        cur.items.push(it);
        cur.fs = Math.max(cur.fs, it.fs);
        cur.end = Math.max(cur.end, it.end);
      }
    }
    if (cur) fragments.push(finish(cur));
  }
  return fragments.filter((f) => f.text);
}

function extractPageTitle(items, pageHeight, hints) {
  const fragments = buildFragments(items);
  if (!fragments.length) return null;
  const maxY = Math.max(...fragments.map((f) => f.y));
  const pageH = Number(pageHeight) > 0 ? Number(pageHeight) : maxY + 50;

  const usable = fragments.filter((f) => {
    if (f.y < pageH * 0.12) return false;
    if (!/\p{L}/u.test(f.text)) return false;
    if (f.text.length < 2) return false;
    if (isJunkFragment(f.text)) return false;
    if (isJournalName(f.text, hints)) return false;
    return true;
  });
  if (!usable.length) return null;

  const maxFs = Math.max(...usable.map((f) => f.fs));
  const tiers = [...new Set(usable.map((f) => Math.round(f.fs * 10) / 10))]
    .sort((a, b) => b - a)
    .filter((fs) => fs >= Math.max(5, maxFs * 0.6) && fs <= 60);

  for (const tierFs of tiers) {
    const lines = usable
      .filter((f) => Math.abs(f.fs - tierFs) <= Math.max(0.8, tierFs * 0.06))
      .slice()
      .sort((p, q) => q.y - p.y || p.x - q.x);
    if (!lines.length) continue;

    const blocks = [];
    let cur = null;
    for (const line of lines) {
      if (!cur) {
        cur = { lines: [line], anchorX: line.x, lastY: line.y };
        continue;
      }
      const gap = cur.lastY - line.y;
      const xDiff = Math.abs(line.x - cur.anchorX);
      if (gap > tierFs * 2.2 || gap < -1 || xDiff > Math.max(80, tierFs * 6)) {
        blocks.push(cur);
        cur = { lines: [line], anchorX: line.x, lastY: line.y };
      } else {
        cur.lines.push(line);
        cur.lastY = line.y;
      }
    }
    if (cur) blocks.push(cur);

    const candidates = [];
    for (const block of blocks) {
      const text = joinBlockLines(block.lines);
      if (!looksLikeTitle(text, hints)) continue;
      const words = text.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
      candidates.push({ text, words, y: block.lines[0].y, len: text.length });
    }
    if (candidates.length) {
      candidates.sort((a, b) => b.words - a.words || b.len - a.len || a.y - b.y);
      const best = candidates[0];
      if (best.words >= 2) return best.text;
    }
  }
  return null;
}

function pickTitle({ info, items, pageHeight, filename }) {
  const hints = buildHints(info);
  const metaTitle = validateMetadataTitle(info && (info.Title || info.title), hints);
  if (metaTitle) return { title: metaTitle, source: 'metadata' };
  const pageTitle = extractPageTitle(items, pageHeight, hints);
  if (pageTitle) return { title: pageTitle, source: 'page' };
  const base = typeof filename === 'string' ? filename.replace(/\.[^.]+$/, '') : '';
  const fallback = cleanText(base.replace(/[_\-.]+/g, ' '));
  return { title: fallback || 'Untitled', source: 'filename' };
}

/* -------------------------------------------------------------------------- */
/* Filename / path helpers                                                    */
/* -------------------------------------------------------------------------- */

function cleanFolderPath(value) {
  let p = String(value || '').trim().replace(/\\/g, '/');
  p = p.replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
  if (p === '.' || p === '/') return '';
  return p;
}

function joinPath(folder, name) {
  const base = cleanFolderPath(folder);
  return base ? `${base}/${name}` : name;
}

function vaultDirname(p) {
  const s = String(p || '');
  const i = s.lastIndexOf('/');
  return i > 0 ? s.slice(0, i) : '';
}

const FILENAME_REPLACEMENTS = {
  '<': '＜', '>': '＞', ':': '：', '"': '”', '/': '／', '\\': '＼',
  '|': '｜', '?': '？', '*': '＊', '#': '＃', '^': '＾', '[': '［', ']': '］'
};

function utf8Length(str) {
  try {
    return new TextEncoder().encode(str).length;
  } catch (e) {
    return unescape(encodeURIComponent(str)).length;
  }
}

function truncateFilename(name, maxChars, maxBytes) {
  let chars = Array.from(name);
  let out = '';
  for (const ch of chars) {
    if (out.length + ch.length > maxChars) break;
    if (utf8Length(out + ch) > maxBytes) break;
    out += ch;
  }
  return out;
}

function sanitizeFilename(rawTitle) {
  let s = cleanText(rawTitle);
  s = s.replace(/[<>:"/\\|?*#^\[\]]/g, (ch) => FILENAME_REPLACEMENTS[ch] || '');
  s = s.replace(/[\u0000-\u001F\u007F]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^\.+/, '').replace(/[. ]+$/, '');
  s = truncateFilename(s, 180, 240).replace(/[. ]+$/, '').trim();
  if (!s) s = 'Untitled';
  return s;
}

function yamlScalar(value) {
  const s = String(value);
  const plain = /^[^\s:#'"\[\]{},&*!?|>@`%]+(?:\s+[^\s:#'"\[\]{},&*!?|>@`%]+)*$/;
  if (plain.test(s) && !/^\s|\s$/.test(s)) return s;
  return JSON.stringify(s);
}

function normalizeTargetPath(value) {
  let p = String(value || '').trim().replace(/\\/g, '/');
  p = p.replace(/^vault:\/?/i, '');
  p = p.replace(/^\/+/, '');
  try { p = decodeURIComponent(p); } catch (e) { /* keep as is */ }
  return normalizePath(p);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function titleDedupKey(value) {
  const s = cleanText(value).toLowerCase();
  try {
    return s.replace(/[\s\p{P}\p{S}]+/gu, '');
  } catch (e) {
    return s.replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
  }
}

async function hashBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    if (globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === 'function') {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) { /* fall through */ }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < data.length; i++) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= data[data.length - 1 - i];
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `fallback-${data.length}-${h1.toString(16)}-${h2.toString(16)}`;
}

function readFileArrayBuffer(file) {
  if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsArrayBuffer(file);
  });
}

/* -------------------------------------------------------------------------- */
/* Folder import helpers                                                     */
/* -------------------------------------------------------------------------- */

function safeLocalName(name) {
  let s = cleanText(String(name || '')).replace(/[\\/]/g, '／').replace(/\0/g, '');
  if (!s || s === '.' || s === '..') s = 'Untitled';
  if (s.startsWith('.')) s = '_' + s;
  if (utf8Length(s) > 240) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 ? s.slice(dot) : '';
    const base = dot > 0 ? s.slice(0, dot) : s;
    s = truncateFilename(base, 180, 240 - utf8Length(ext)) + ext;
  }
  return s;
}

/* -------------------------------------------------------------------------- */
/* Plugin                                                                     */
/* -------------------------------------------------------------------------- */

class PdfAutoAnnotatePlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.pendingTimers = new Map();
    this.processing = new Set();
    this.scanning = false;
    this.importing = false;
    this.pdfMetaCache = new Map();
    this.syncing = false;
    this.cleaning = false;

    this.addSettingTab(new PdfAutoAnnotateSettingTab(this.app, this));

    this.registerEvent(this.app.vault.on('create', (file) => {
      if (this.isPdfFile(file) && this.isInSourceFolder(file)) {
        this.schedulePdf(file, { open: this.settings.openAfterCreate, silent: false });
      }
    }));

    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      void this.handleRename(file, oldPath);
    }));

    this.addCommand({
      id: 'scan-missing-annotate-notes',
      name: '为原件文件夹中缺少笔记的 PDF 生成笔记',
      callback: () => {
        void this.scanMissing({ silent: false });
      }
    });

    this.addCommand({
      id: 'import-pdf-folder',
      name: '从本地文件夹批量导入论文',
      callback: () => {
        this.choosePdfImportFolder();
      }
    });





    this.app.workspace.onLayoutReady(() => {
      if (this.settings.backfillOnStart) {
        setTimeout(() => {
          void this.scanMissing({ silent: true, summaryNotice: true });
        }, 1200);
      }
    });
  }

  onunload() {
    for (const timer of (this.pendingTimers || new Map()).values()) {
      clearTimeout(timer);
    }
    if (this.pendingTimers) this.pendingTimers.clear();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings.sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    this.settings.outputFolder = cleanFolderPath(this.settings.outputFolder);
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  isPdfFile(file) {
    return !!file && typeof file.path === 'string' && typeof file.extension === 'string' &&
      !Array.isArray(file.children) && file.extension.toLowerCase() === 'pdf';
  }

  isMarkdownFile(file) {
    return !!file && typeof file.path === 'string' && typeof file.extension === 'string' &&
      !Array.isArray(file.children) && file.extension.toLowerCase() === 'md';
  }

  isInSourceFolder(file) {
    const folder = cleanFolderPath(this.settings.sourceFolder);
    if (!folder) return false;
    return file.path.startsWith(folder + '/');
  }

  schedulePdf(file, options) {
    const key = file.path;
    const existingTimer = this.pendingTimers.get(key);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      this.pendingTimers.delete(key);
      void this.processPdfWithRetry(file, options, 0);
    }, 800);
    this.pendingTimers.set(key, timer);
  }

  async processPdfWithRetry(file, options, attempt) {
    if (!file || !this.app.vault.getAbstractFileByPath(file.path)) return null;
    const abstract = this.app.vault.getAbstractFileByPath(file.path);
    if (!this.isPdfFile(abstract)) return null;
    try {
      return await this.createNoteForPdf(abstract, options);
    } catch (err) {
      if (attempt < 4 && this.app.vault.getAbstractFileByPath(file.path)) {
        await sleep(1200 * (attempt + 1));
        return this.processPdfWithRetry(abstract, options, attempt + 1);
      }
      console.error('[pdf-auto-annotate] failed for', file.path, err);
      if (this.settings.notifyOnCreate && !options.silent) {
        new Notice(`生成阅读笔记失败：${file.name}\n${err && err.message ? err.message : err}`, 7000);
      }
      return null;
    }
  }

  async handleRename(file, oldPath) {
    try {
      if (!file || typeof file.path !== 'string') return;
      if (this.isPdfFile(file)) {
        // Keep existing notes pointing at a renamed PDF.
        if (this.isInSourceFolder(file) || cleanFolderPath(oldPath).startsWith(cleanFolderPath(this.settings.sourceFolder) + '/')) {
          const oldTarget = normalizeTargetPath(oldPath);
          const index = await this.buildNoteIndex();
          const note = this.findNoteInIndex(index, oldTarget);
          if (note) {
            await this.updateAnnotationTarget(note, file.path);
          } else if (this.isInSourceFolder(file)) {
            this.schedulePdf(file, { open: false, silent: false });
          }
        }
      }
    } catch (err) {
      console.error('[pdf-auto-annotate] rename handling failed', err);
    }
  }

  async ensureOutputFolder() {
    const folder = cleanFolderPath(this.settings.outputFolder);
    if (!folder) return;
    const existing = this.app.vault.getAbstractFileByPath(folder);
    if (existing) return;
    try {
      await this.app.vault.createFolder(folder);
    } catch (err) {
      if (!this.app.vault.getAbstractFileByPath(folder)) throw err;
    }
  }

  async buildNoteIndex() {
    const map = new Map();
    const folderPath = cleanFolderPath(this.settings.outputFolder);
    const folder = folderPath ? this.app.vault.getAbstractFileByPath(folderPath) : null;
    if (!folder || !folder.children) return map;
    const scan = async (dir) => {
      for (const child of dir.children || []) {
        if (Array.isArray(child.children)) {
          await scan(child);
          continue;
        }
        if (!this.isMarkdownFile(child)) continue;
        let target = null;
        const cache = this.app.metadataCache.getFileCache(child);
        const fm = cache && cache.frontmatter;
        if (fm) {
          for (const key of ['annotation-target', 'pdf-source']) {
            if (typeof fm[key] === 'string' && fm[key].trim()) {
              target = fm[key].trim();
              break;
            }
          }
        }
        if (!target) {
          try {
            const text = await this.app.vault.cachedRead(child);
            const block = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(text);
            if (block) {
              const m = /^(?:annotation-target|pdf-source)\s*:\s*(.+?)\s*$/mi.exec(block[1]);
              if (m) {
                let v = m[1].trim();
                if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
                  try { v = JSON.parse(v); } catch (e) { v = v.slice(1, -1); }
                }
                target = v;
              }
            }
          } catch (err) {
            console.warn('[pdf-auto-annotate] could not read note', child.path, err);
          }
        }
        if (!target) continue;
        const normalized = normalizeTargetPath(target);
        map.set(normalized, child);
        map.set(normalized.toLowerCase(), child);
      }
    };
    await scan(folder);
    return map;
  }

  findNoteInIndex(index, pdfPath) {
    const normalized = normalizeTargetPath(pdfPath);
    return index.get(normalized) || index.get(normalized.toLowerCase()) || null;
  }

  async createNoteForPdf(file, options) {
    if (this.processing.has(file.path)) return null;
    this.processing.add(file.path);
    try {
      const beforeIndex = await this.buildNoteIndex();
      const already = this.findNoteInIndex(beforeIndex, file.path);
      if (already) return null;

      const pdfInfo = await this.readPdfInfo(file);
      const picked = pickTitle({
        info: pdfInfo.info,
        items: pdfInfo.items,
        pageHeight: pdfInfo.pageHeight,
        filename: file.name
      });

      await this.ensureOutputFolder();
      const outputFolder = cleanFolderPath(this.settings.outputFolder);
      const baseName = sanitizeFilename(picked.title);
      const notePath = this.chooseUniqueNotePath(outputFolder, baseName);
      const content = `---\nannotation-target: ${yamlScalar(file.path)}\n---\n\n`;

      const noteFile = await this.app.vault.create(notePath, content);

      if (this.settings.notifyOnCreate && !options.silent) {
        if (picked.source === 'filename') {
          new Notice(`无法读取 PDF 标题，已按文件名生成：${noteFile.basename}`, 6000);
        } else {
          new Notice(`已生成阅读笔记：${noteFile.basename}`, 4500);
        }
      }

      if (options.open && !options.isBackfill) {
        try {
          const leaf = this.app.workspace.getLeaf('tab');
          await leaf.openFile(noteFile);
        } catch (err) {
          console.warn('[pdf-auto-annotate] could not open new note', err);
        }
      }
      return noteFile;
    } finally {
      this.processing.delete(file.path);
    }
  }

  chooseUniqueNotePath(folderPath, baseName) {
    const existing = new Set();
    const folder = this.app.vault.getAbstractFileByPath(folderPath);
    if (folder && folder.children) {
      for (const child of folder.children) {
        existing.add(child.name.toLowerCase());
      }
    }
    let name = baseName;
    let counter = 2;
    while (true) {
      const fileName = `${name}.md`;
      const fullPath = joinPath(folderPath, fileName);
      if (!existing.has(fileName.toLowerCase()) && !this.app.vault.getAbstractFileByPath(fullPath)) {
        return normalizePath(fullPath);
      }
      name = `${baseName} (${counter})`;
      counter += 1;
    }
  }

  async readPdfInfo(file) {
    const raw = await this.app.vault.readBinary(file);
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    return this.readPdfInfoFromBytes(bytes);
  }

  async readPdfInfoFromBytes(bytes) {
    const data = (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).slice();
    const pdfjs = await loadPdfJs();
    const loadingTask = pdfjs.getDocument({
      data: data,
      cMapUrl: '/lib/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/lib/pdfjs/standard_fonts/',
      wasmUrl: '/lib/pdfjs/wasm/',
      isEvalSupported: false,
      verbosity: 0
    });
    let doc = null;
    try {
      doc = await loadingTask.promise;
      let info = {};
      try {
        const meta = await doc.getMetadata();
        info = (meta && meta.info) || {};
      } catch (err) {
        info = {};
      }
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      return {
        info,
        items: textContent.items || [],
        pageHeight: viewport.height,
        pageWidth: viewport.width
      };
    } finally {
      try {
        if (doc) await doc.destroy();
        else if (loadingTask && loadingTask.destroy) await loadingTask.destroy();
      } catch (err) {
        /* ignore cleanup errors */
      }
    }
  }

  async updateAnnotationTarget(noteFile, newTarget) {
    try {
      const content = await this.app.vault.read(noteFile);
      const fm = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(content);
      if (!fm) return;
      const updatedInner = fm[1].replace(
        /^annotation-target\s*:.*$/m,
        `annotation-target: ${yamlScalar(normalizeTargetPath(newTarget))}`
      );
      if (updatedInner === fm[1]) return;
      const newContent = `---\n${updatedInner}\n---` + content.slice(fm[0].length);
      await this.app.vault.modify(noteFile, newContent);
    } catch (err) {
      console.error('[pdf-auto-annotate] could not update note target', noteFile.path, err);
    }
  }

  async scanMissing({ silent = false, summaryNotice = false } = {}) {
    if (this.scanning) return;
    this.scanning = true;
    try {
      const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
      const source = sourceFolder ? this.app.vault.getAbstractFileByPath(sourceFolder) : null;
      if (!source || !source.children) {
        if (!silent) new Notice(`找不到原件文件夹：${sourceFolder || '(未设置)'}`, 6000);
        return;
      }
      const pdfs = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (this.isPdfFile(child)) pdfs.push(child);
          else if (child.children) walk(child);
        }
      };
      walk(source);

      const index = await this.buildNoteIndex();
      const missing = pdfs.filter((pdf) => !this.findNoteInIndex(index, pdf.path));
      if (!missing.length) {
        if (!silent) new Notice('原件文件夹里的 PDF 都已有阅读笔记');
        return;
      }

      let created = 0;
      for (const pdf of missing) {
        if (!this.app.vault.getAbstractFileByPath(pdf.path)) continue;
        const note = await this.processPdfWithRetry(pdf, {
          open: false,
          silent: true,
          isBackfill: true
        }, 0);
        if (note) created += 1;
      }

      if (created > 0 && (summaryNotice || !silent) && this.settings.notifyOnCreate) {
        new Notice(`已为 ${created} 个 PDF 自动生成阅读笔记`, 5000);
      } else if (!silent) {
        new Notice(created > 0 ? `已生成 ${created} 个阅读笔记` : '没有生成新的阅读笔记');
      }
    } finally {
      this.scanning = false;
    }
  }

  /* --------------------------- Folder PDF import --------------------------- */

  async ensureVaultFolder(folderPath) {
    const folder = cleanFolderPath(folderPath);
    if (!folder) return;
    if (this.app.vault.getAbstractFileByPath(folder)) return;
    const parts = folder.split('/');
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current);
        } catch (err) {
          if (!this.app.vault.getAbstractFileByPath(current)) throw err;
        }
      }
    }
  }

  async safeStat(fileOrPath) {
    const path = typeof fileOrPath === 'string' ? fileOrPath : (fileOrPath && fileOrPath.path);
    if (!path) return null;
    try {
      const stat = await this.app.vault.adapter.stat(path);
      if (stat && typeof stat.mtime === 'number') return stat;
    } catch (err) { /* fall through */ }
    if (fileOrPath && typeof fileOrPath === 'object' && fileOrPath.stat && typeof fileOrPath.stat.mtime === 'number') {
      return fileOrPath.stat;
    }
    return null;
  }

  choosePdfImportFolder() {
    if (this.importing) {
      new Notice('正在导入论文，请稍候…', 3000);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.style.display = 'none';
    let removed = false;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      try { input.remove(); } catch (e) { /* ignore */ }
    };
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      cleanup();
      if (!files.length) return;
      void this.importPdfFiles(files);
    });
    document.body.appendChild(input);
    input.click();
    setTimeout(cleanup, 120000);
  }

  chooseUniqueVaultPath(destPath) {
    if (!this.app.vault.getAbstractFileByPath(destPath)) return destPath;
    const slash = destPath.lastIndexOf('/');
    const dir = slash >= 0 ? destPath.slice(0, slash) : '';
    const fileName = slash >= 0 ? destPath.slice(slash + 1) : destPath;
    const dot = fileName.lastIndexOf('.');
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let index = 2;
    let candidate = destPath;
    do {
      candidate = joinPath(dir, `${base} (${index})${ext}`);
      index += 1;
    } while (this.app.vault.getAbstractFileByPath(candidate));
    return candidate;
  }

  async buildExistingPdfIndex() {
    const hashes = new Set();
    const titles = new Set();
    const names = new Set();
    const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    const root = sourceFolder ? this.app.vault.getAbstractFileByPath(sourceFolder) : null;
    const walk = async (folder) => {
      for (const child of folder.children || []) {
        if (Array.isArray(child.children)) {
          await walk(child);
          continue;
        }
        if (!this.isPdfFile(child)) continue;
        names.add(String(child.name || '').toLowerCase());
        const stat = await this.safeStat(child);
        const cached = this.pdfMetaCache.get(child.path);
        const mtime = stat && stat.mtime ? Number(stat.mtime) : 0;
        const size = stat && stat.size ? Number(stat.size) : 0;
        if (cached && cached.mtime === mtime && cached.size === size) {
          if (cached.hash) hashes.add(cached.hash);
          if (cached.titleKey) titles.add(cached.titleKey);
          continue;
        }
        try {
          const bytes = new Uint8Array(await this.app.vault.readBinary(child));
          const hash = await hashBytes(bytes);
          hashes.add(hash);
          let titleKey = '';
          try {
            const info = await this.readPdfInfoFromBytes(bytes);
            const picked = pickTitle({ info: info.info, items: info.items, pageHeight: info.pageHeight, filename: child.name });
            if (picked && picked.source !== 'filename') titleKey = titleDedupKey(picked.title);
          } catch (e) { /* ignore title extraction errors */ }
          if (titleKey) titles.add(titleKey);
          this.pdfMetaCache.set(child.path, { mtime, size, hash, titleKey });
        } catch (err) {
          console.warn('[pdf-auto-annotate] could not read existing PDF', child.path, err);
        }
      }
    };
    if (root && root.children) await walk(root);
    return { hashes, titles, names };
  }

  async importPdfFiles(files) {
    if (this.importing) {
      new Notice('正在导入论文，请稍候…', 3000);
      return null;
    }
    const pdfFiles = Array.from(files || []).filter((file) => file && /\.pdf$/i.test(String(file.name || '')));
    if (!pdfFiles.length) {
      new Notice('所选文件夹中没有 PDF 文件', 5000);
      return null;
    }
    this.importing = true;
    const progress = new Notice('正在核对并导入文件夹中的 PDF…', 0);
    const summary = { imported: 0, notes: 0, skipped: 0, errors: [], importedFiles: [] };
    try {
      const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
      const outputFolder = cleanFolderPath(this.settings.outputFolder);
      await this.ensureVaultFolder(sourceFolder);
      await this.ensureVaultFolder(outputFolder);
      const existing = await this.buildExistingPdfIndex();

      for (const file of pdfFiles) {
        try {
          const arrayBuffer = await readFileArrayBuffer(file);
          const bytes = new Uint8Array(arrayBuffer);
          const hash = await hashBytes(bytes);
          let picked = null;
          try {
            const pdfInfo = await this.readPdfInfoFromBytes(bytes);
            picked = pickTitle({
              info: pdfInfo.info,
              items: pdfInfo.items,
              pageHeight: pdfInfo.pageHeight,
              filename: file.name
            });
          } catch (err) {
            picked = null;
          }
          const titleKey = picked && picked.source !== 'filename' ? titleDedupKey(picked.title) : '';
          const nameKey = String(file.name || '').toLowerCase();
          const duplicate = existing.hashes.has(hash) ||
            (titleKey ? existing.titles.has(titleKey) : existing.names.has(nameKey));
          existing.hashes.add(hash);
          if (titleKey) existing.titles.add(titleKey);
          existing.names.add(nameKey);
          if (duplicate) {
            summary.skipped += 1;
            continue;
          }

          const rawRel = String(file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
          const parts = rawRel.split('/').filter(Boolean);
          const relParts = parts.length > 1 ? parts.slice(1) : parts;
          const safeParts = relParts.map((part) => (part === '.' || part === '..' ? '_' : safeLocalName(part)));
          let destPath = joinPath(sourceFolder, safeParts.join('/'));
          if (!/\.pdf$/i.test(destPath)) destPath += '.pdf';
          destPath = this.chooseUniqueVaultPath(destPath);
          const parentDir = vaultDirname(destPath);
          if (parentDir) await this.ensureVaultFolder(parentDir);
          const newFile = await this.app.vault.createBinary(destPath, arrayBuffer);
          summary.imported += 1;
          summary.importedFiles.push(newFile.path);

          try {
            const noteFile = await this.createNoteForPdf(newFile, { open: false, silent: true, isBackfill: true });
            if (noteFile) summary.notes += 1;
          } catch (noteErr) {
            summary.errors.push(`${file.name}: 创建笔记失败 ${noteErr && noteErr.message ? noteErr.message : noteErr}`);
          }
        } catch (err) {
          summary.errors.push(`${file.name || 'PDF'}: ${err && err.message ? err.message : err}`);
          console.error('[pdf-auto-annotate] import failed', file && file.name, err);
        }
      }

      if (progress) progress.hide();
      const message = `文件夹导入完成：新增 ${summary.imported} 篇论文，创建笔记 ${summary.notes} 篇，跳过已存在 ${summary.skipped} 篇${summary.errors.length ? `，失败/警告 ${summary.errors.length}` : ''}`;
      if (summary.errors.length) {
        new Notice(`${message}\n${summary.errors[0]}`, 9000);
      } else {
        new Notice(message, 5000);
      }
      return summary;
    } catch (err) {
      if (progress) progress.hide();
      console.error('[pdf-auto-annotate] folder import failed', err);
      new Notice(`文件夹导入失败：${err && err.message ? err.message : err}`, 8000);
      return null;
    } finally {
      this.importing = false;
      if (progress) {
        try { progress.hide(); } catch (e) { /* ignore */ }
      }
    }
  }


}

class PdfAutoAnnotateSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'PDF 自动生成 Annotate 笔记' });

    new Setting(containerEl)
      .setName('原件文件夹')
      .setDesc('PDF 拖进这个文件夹后会自动生成 Annotate 笔记（相对仓库根目录的路径）')
      .addText((text) => text
        .setPlaceholder('原件')
        .setValue(this.plugin.settings.sourceFolder)
        .onChange(async (value) => {
          this.plugin.settings.sourceFolder = cleanFolderPath(value);
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('阅读文件夹')
      .setDesc('自动生成的 Markdown 笔记存放位置')
      .addText((text) => text
        .setPlaceholder('阅读文件')
        .setValue(this.plugin.settings.outputFolder)
        .onChange(async (value) => {
          this.plugin.settings.outputFolder = cleanFolderPath(value);
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('新建后打开笔记')
      .setDesc('拖入新 PDF 并生成笔记后，自动在 Annotate 模式中打开该笔记')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.openAfterCreate)
        .onChange(async (value) => {
          this.plugin.settings.openAfterCreate = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('生成后弹出提示')
      .setDesc('显示笔记已生成或失败的通知')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.notifyOnCreate)
        .onChange(async (value) => {
          this.plugin.settings.notifyOnCreate = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('启动时补全缺失的笔记')
      .setDesc('Obsidian 启动（打开本仓库）时，为原件文件夹中还没有笔记的 PDF 自动补全')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.backfillOnStart)
        .onChange(async (value) => {
          this.plugin.settings.backfillOnStart = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('立即补全')
      .setDesc('扫描原件文件夹，为还没有 Annotate 笔记的 PDF 生成笔记')
      .addButton((button) => button
        .setButtonText('立即扫描')
        .onClick(() => {
          void this.plugin.scanMissing({ silent: false });
        }));

    new Setting(containerEl)
      .setName('从本地文件夹导入论文')
      .setDesc('选择一个本地文件夹，读取其中所有 PDF：核对是否已在「原件」中（按 PDF 内容哈希和论文标题查重），不存在则复制到「原件」并在「阅读文件」创建 Annotate 笔记')
      .addButton((button) => button
        .setButtonText('选择文件夹并导入')
        .setCta()
        .onClick(() => {
          this.plugin.choosePdfImportFolder();
        }));

  }
}

module.exports = PdfAutoAnnotatePlugin;
module.exports._internals = {
  pickTitle,
  sanitizeFilename,
  yamlScalar,
  normalizeTargetPath,
  cleanFolderPath,
  joinPath,
  cleanText,
  isJournalName,
  validateMetadataTitle,
  extractPageTitle
};
