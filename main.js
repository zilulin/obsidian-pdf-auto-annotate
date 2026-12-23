'use strict';

const { Plugin, PluginSettingTab, Setting, Notice, Modal, loadPdfJs, normalizePath, requestUrl } = require('obsidian');

const DEFAULT_SETTINGS = {
  sourceFolder: '原件',
  outputFolder: '阅读文件',
  openAfterCreate: true,
  notifyOnCreate: true,
  backfillOnStart: true,
  feishuFolderToken: '',
  feishuSyncPdfs: true,
  feishuSyncNotes: true,
  feishuMirrorFolders: true,
  feishuDirection: 'both',
  feishuAppId: '',
  feishuAppSecret: '',
  feishuRedirectUri: 'http://127.0.0.1:17890/callback',
  feishuAuth: null,
  feishuSyncState: {},
  feishuLastSyncAt: 0
};

const FEISHU_AUTHORIZE_URL = 'https://accounts.feishu.cn/open-apis/authen/v1/authorize';
const FEISHU_TOKEN_URL = 'https://accounts.feishu.cn/oauth/v3/token';
const FEISHU_API_BASE = 'https://open.feishu.cn/open-apis';
const FEISHU_SCOPES = [
  'drive:drive:readonly',
  'drive:file:upload',
  'drive:file:download',
  'space:folder:create',
  'space:document:delete',
  'offline_access'
];
const FEISHU_SINGLE_UPLOAD_LIMIT = 20 * 1024 * 1024;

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
/* Feishu Drive sync helpers                                                  */
/* -------------------------------------------------------------------------- */

class FeishuError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'FeishuError';
    this.code = code;
    this.status = status;
  }
}

function parseFeishuFolderToken(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const folderMatch = /(?:folder\/|folder_token=)([A-Za-z0-9_-]+)/i.exec(raw);
  if (folderMatch) return folderMatch[1];
  const tokenMatch = /\b(fld[A-Za-z0-9_-]+)\b/.exec(raw);
  if (tokenMatch) return tokenMatch[1];
  return raw;
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount || 16);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function remoteKindFromName(name) {
  const s = String(name || '');
  const dot = s.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = s.slice(dot + 1).toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'md') return 'note';
  return null;
}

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

function feishuErrorMessage(data, status) {
  if (!data) return `HTTP ${status || 'error'}`;
  if (typeof data === 'string') return data || `HTTP ${status || 'error'}`;
  const parts = [];
  if (data.code !== undefined && data.code !== null && data.code !== 0) parts.push(`[${data.code}]`);
  let msg = data.msg || data.message || data.error_description || '';
  if (!msg && typeof data.error === 'string') msg = data.error;
  if (!msg && data.error && typeof data.error === 'object') {
    msg = data.error.message || data.error.msg || '';
  }
  if (msg) parts.push(msg);
  else if (status) parts.push(`HTTP ${status}`);
  const violations = data.error && Array.isArray(data.error.permission_violations)
    ? data.error.permission_violations
    : (Array.isArray(data.permission_violations) ? data.permission_violations : []);
  if (violations.length) {
    parts.push(`缺少权限：${violations.map((v) => v.subject || v.type || '').filter(Boolean).join(', ')}`);
  }
  if (data.code === 99991679) {
    parts.push('（请在飞书开发者后台开通上面列出的权限并发布应用版本，然后在插件设置中重新点击「连接飞书」完成授权）');
  }
  return parts.join(' ') || `HTTP ${status || 'error'}`;
}

function buildMultipartBody(fields, file) {
  const encoder = new TextEncoder();
  const boundary = '----ObsidianFeishuBoundary' + randomHex(16);
  const chunks = [];
  for (const [name, value] of Object.entries(fields || {})) {
    chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`));
  }
  if (file) {
    const filename = String(file.filename || 'file').replace(/["\\\r\n]/g, '_');
    chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${file.name || 'file'}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    chunks.push(data);
    chunks.push(encoder.encode('\r\n'));
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    body: out.buffer,
    contentType: `multipart/form-data; boundary=${boundary}`,
    size: total
  };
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
    this.feishuAuthServer = null;
    this.feishuAuthTimer = null;
    this.feishuAuthResolve = null;
    this.feishuAuthReject = null;
    this.feishuTokenPromise = null;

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

    this.addCommand({
      id: 'feishu-sync',
      name: '同步飞书云文档',
      callback: () => {
        void this.syncFeishu();
      }
    });

    this.addCommand({
      id: 'feishu-upload',
      name: '上传本地论文到飞书云文档',
      callback: () => {
        void this.syncFeishu('upload');
      }
    });

    this.addCommand({
      id: 'feishu-download',
      name: '从飞书云文档下载论文',
      callback: () => {
        void this.syncFeishu('download');
      }
    });

    this.addCommand({
      id: 'feishu-cleanup-all-files',
      name: '清理飞书目标文件夹下的所有文件',
      callback: () => {
        void this.promptCleanupFeishuFolderFiles();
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
    this.stopFeishuAuthServer();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings.sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    this.settings.outputFolder = cleanFolderPath(this.settings.outputFolder);
    if (!['both', 'upload', 'download'].includes(this.settings.feishuDirection)) this.settings.feishuDirection = 'both';
    this.settings.feishuFolderToken = String(this.settings.feishuFolderToken || '');
    this.settings.feishuAppId = String(this.settings.feishuAppId || '');
    this.settings.feishuAppSecret = String(this.settings.feishuAppSecret || '');
    this.settings.feishuRedirectUri = String(this.settings.feishuRedirectUri || DEFAULT_SETTINGS.feishuRedirectUri);
    this.settings.feishuSyncPdfs = this.settings.feishuSyncPdfs !== false;
    this.settings.feishuSyncNotes = this.settings.feishuSyncNotes !== false;
    this.settings.feishuMirrorFolders = this.settings.feishuMirrorFolders !== false;
    if (!this.settings.feishuSyncState || typeof this.settings.feishuSyncState !== 'object' || Array.isArray(this.settings.feishuSyncState)) {
      this.settings.feishuSyncState = {};
    }
    if (this.settings.feishuAuth && typeof this.settings.feishuAuth !== 'object') this.settings.feishuAuth = null;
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
    const folder = this.app.vault.getAbstractFileByPath(folderPath);
    if (!folder || !folder.children) return map;
    for (const child of folder.children) {
      if (!this.isMarkdownFile(child)) continue;
      let target = null;
      const cache = this.app.metadataCache.getFileCache(child);
      if (cache && cache.frontmatter && typeof cache.frontmatter['annotation-target'] === 'string') {
        target = cache.frontmatter['annotation-target'];
      }
      if (!target) {
        try {
          const text = await this.app.vault.cachedRead(child);
          const fm = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(text);
          if (fm) {
            const m = /^annotation-target\s*:\s*(.+?)\s*$/m.exec(fm[1]);
            if (m) {
              let v = m[1].trim();
              if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
                try {
                  v = JSON.parse(v);
                } catch (e) {
                  v = v.slice(1, -1);
                }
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

  /* ------------------------------ Feishu sync ------------------------------ */

  stopFeishuAuthServer() {
    this.finishFeishuAuth(new Error('飞书授权已取消'));
  }

  finishFeishuAuth(err, auth) {
    if (this.feishuAuthTimer) {
      clearTimeout(this.feishuAuthTimer);
      this.feishuAuthTimer = null;
    }
    if (this.feishuAuthServer) {
      try { this.feishuAuthServer.close(); } catch (e) { /* ignore */ }
      this.feishuAuthServer = null;
    }
    const resolve = this.feishuAuthResolve;
    const reject = this.feishuAuthReject;
    this.feishuAuthResolve = null;
    this.feishuAuthReject = null;
    if (err) {
      if (reject) reject(err);
    } else if (resolve) {
      resolve(auth);
    }
  }

  startFeishuAuth() {
    this.stopFeishuAuthServer();
    const appId = String(this.settings.feishuAppId || '').trim();
    const appSecret = String(this.settings.feishuAppSecret || '').trim();
    const redirectUri = String(this.settings.feishuRedirectUri || '').trim();
    if (!appId || !appSecret) {
      return Promise.reject(new Error('请先填写飞书应用的 App ID 和 App Secret'));
    }
    let redirectUrl;
    try {
      redirectUrl = new URL(redirectUri);
    } catch (e) {
      return Promise.reject(new Error('回调地址格式不正确，例如 http://127.0.0.1:17890/callback'));
    }
    if (redirectUrl.protocol !== 'http:') {
      return Promise.reject(new Error('回调地址需使用 http://127.0.0.1:<端口>/callback 格式'));
    }
    const host = redirectUrl.hostname || '127.0.0.1';
    const port = Number(redirectUrl.port) || 80;
    const callbackPath = redirectUrl.pathname || '/callback';
    const state = randomHex(24);
    const params = new URLSearchParams({
      client_id: appId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: FEISHU_SCOPES.join(' '),
      state
    });
    const authorizeUrl = `${FEISHU_AUTHORIZE_URL}?${params.toString()}`;
    let http;
    try {
      http = require('http');
    } catch (err) {
      return Promise.reject(new Error('无法启动本地回调服务（该功能需要桌面版 Obsidian）'));
    }

    return new Promise((resolve, reject) => {
      this.feishuAuthResolve = resolve;
      this.feishuAuthReject = reject;
      const sendHtml = (res, status, title, body) => {
        try {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:32px;line-height:1.6;"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p></body></html>`);
        } catch (e) { /* ignore */ }
      };
      const server = http.createServer((req, res) => {
        void (async () => {
          try {
            const reqUrl = new URL(req.url || '/', redirectUri);
            if (reqUrl.pathname !== callbackPath) {
              sendHtml(res, 404, 'Not Found', '页面不存在。');
              return;
            }
            const receivedState = reqUrl.searchParams.get('state');
            const code = reqUrl.searchParams.get('code');
            const errorCode = reqUrl.searchParams.get('error');
            if (receivedState !== state) {
              sendHtml(res, 400, '授权校验失败', 'state 不匹配，请回到 Obsidian 重新发起授权。');
              return;
            }
            if (!code) {
              const message = errorCode === 'access_denied' ? '你拒绝了飞书授权。' : `未收到授权码（${errorCode || '未知错误'}）。`;
              sendHtml(res, 400, '飞书授权失败', message);
              this.finishFeishuAuth(new Error(message));
              return;
            }
            try {
              const auth = await this.exchangeFeishuCode(code, redirectUri);
              this.settings.feishuAuth = auth;
              await this.saveSettings();
              sendHtml(res, 200, '飞书授权成功', '可以关闭此页面并返回 Obsidian。');
              this.finishFeishuAuth(null, auth);
            } catch (err) {
              const message = err && err.message ? err.message : String(err);
              sendHtml(res, 400, '飞书授权失败', message);
              this.finishFeishuAuth(err);
            }
          } catch (err) {
            sendHtml(res, 500, '飞书授权失败', err && err.message ? err.message : String(err));
            this.finishFeishuAuth(err);
          }
        })();
      });
      server.on('error', (err) => {
        this.finishFeishuAuth(new Error(`无法监听回调端口 ${host}:${port}：${err && err.message ? err.message : err}`));
      });
      server.listen(port, host, () => {
        this.feishuAuthServer = server;
        try {
          if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
            void navigator.clipboard.writeText(authorizeUrl).catch(() => {});
          }
        } catch (e) { /* ignore */ }
        let opened = null;
        try {
          opened = window.open(authorizeUrl, '_blank');
        } catch (e) {
          opened = null;
        }
        if (!opened) {
          new Notice('无法自动打开浏览器，授权链接已复制到剪贴板，请在浏览器中打开完成飞书授权。', 9000);
        } else {
          new Notice('已在浏览器打开飞书授权页，请完成授权。', 6000);
        }
      });
      this.feishuAuthTimer = setTimeout(() => {
        new Notice('飞书授权超时（5 分钟），请重试。', 6000);
        this.finishFeishuAuth(new Error('飞书授权超时（5 分钟），请重试'));
      }, 5 * 60 * 1000);
    });
  }

  async exchangeFeishuCode(code, redirectUri) {
    const appId = String(this.settings.feishuAppId || '').trim();
    const appSecret = String(this.settings.feishuAppSecret || '').trim();
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: appId,
      client_secret: appSecret,
      code,
      redirect_uri: redirectUri
    });
    return this.feishuFetchToken(params, '授权');
  }

  async feishuFetchToken(params, label) {
    let res;
    try {
      res = await requestUrl({
        url: FEISHU_TOKEN_URL,
        method: 'POST',
        contentType: 'application/x-www-form-urlencoded',
        body: params.toString(),
        throw: false
      });
    } catch (err) {
      throw new Error(`飞书${label || '授权'}网络请求失败：${err && err.message ? err.message : err}`);
    }
    let data = null;
    try {
      data = res.json;
    } catch (e) {
      try {
        data = res.text ? JSON.parse(res.text) : null;
      } catch (e2) {
        data = null;
      }
    }
    if (res.status < 200 || res.status >= 300 || !data || data.error || (data.code !== undefined && data.code !== 0) || !data.access_token) {
      throw new FeishuError(`飞书${label || '授权'}失败：${feishuErrorMessage(data, res.status)}`, data && data.code, res.status);
    }
    const expiresIn = Number(data.expires_in) || 0;
    const refreshExpiresIn = Number(data.refresh_token_expires_in) || 0;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresAt: expiresIn > 0 ? Date.now() + expiresIn * 1000 : 0,
      refreshExpiresAt: refreshExpiresIn > 0 ? Date.now() + refreshExpiresIn * 1000 : null,
      scope: data.scope || '',
      tokenType: data.token_type || 'Bearer',
      appId: String(this.settings.feishuAppId || '').trim(),
      updatedAt: Date.now()
    };
  }

  async disconnectFeishu() {
    this.stopFeishuAuthServer();
    this.settings.feishuAuth = null;
    await this.saveSettings();
    new Notice('已断开飞书连接', 4000);
  }

  async ensureFeishuToken(forceRefresh) {
    const auth = this.settings.feishuAuth;
    const appId = String(this.settings.feishuAppId || '').trim();
    const appSecret = String(this.settings.feishuAppSecret || '').trim();
    if (!auth || !auth.accessToken) {
      throw new Error('尚未连接飞书，请在插件设置中点击「连接飞书」完成授权');
    }
    if (auth.appId && appId && auth.appId !== appId) {
      throw new Error('飞书 App ID 已变更，请重新连接飞书');
    }
    if (!forceRefresh && auth.expiresAt && Date.now() < auth.expiresAt - 60 * 1000) {
      return auth.accessToken;
    }
    if (this.feishuTokenPromise) return this.feishuTokenPromise;
    const snapshot = auth;
    this.feishuTokenPromise = (async () => {
      if (!snapshot.refreshToken) {
        throw new Error('飞书授权已过期，请重新连接飞书');
      }
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: appId,
        client_secret: appSecret,
        refresh_token: snapshot.refreshToken
      });
      const fresh = await this.feishuFetchToken(params, '刷新授权');
      if (!fresh.refreshToken) fresh.refreshToken = null;
      this.settings.feishuAuth = fresh;
      await this.saveSettings();
      return fresh.accessToken;
    })().finally(() => {
      this.feishuTokenPromise = null;
    });
    return this.feishuTokenPromise;
  }

  async refreshFeishuTokenIfNeeded(failedToken) {
    const auth = this.settings.feishuAuth;
    if (auth && auth.accessToken && auth.accessToken !== failedToken) return auth.accessToken;
    return this.ensureFeishuToken(true);
  }

  async feishuApiRequest(options, retried) {
    const token = await this.ensureFeishuToken(false);
    const query = options.query ? '?' + new URLSearchParams(options.query).toString() : '';
    const url = FEISHU_API_BASE + options.path + query;
    const headers = Object.assign({ Authorization: `Bearer ${token}` }, options.headers || {});
    const req = {
      url,
      method: options.method || 'GET',
      headers,
      throw: false
    };
    if (options.contentType) req.contentType = options.contentType;
    if (options.body !== undefined) req.body = options.body;
    let res;
    try {
      res = await requestUrl(req);
    } catch (err) {
      throw new Error(`飞书网络请求失败：${err && err.message ? err.message : err}`);
    }
    const authInvalidCodes = [99991661, 99991663, 99991664, 99991665, 99991668, 99991677];
    if (options.binaryResponse) {
      if (res.status >= 200 && res.status < 300) return res.arrayBuffer;
      let data = null;
      try { data = res.json; } catch (e) {
        try { data = res.text ? JSON.parse(res.text) : null; } catch (e2) { data = null; }
      }
      if (data && authInvalidCodes.includes(data.code) && !retried) {
        await this.refreshFeishuTokenIfNeeded(token);
        return this.feishuApiRequest(options, true);
      }
      throw new FeishuError(`飞书下载失败：${feishuErrorMessage(data, res.status)}`, data && data.code, res.status);
    }
    let data = null;
    try {
      data = res.json;
    } catch (e) {
      try { data = res.text ? JSON.parse(res.text) : null; } catch (e2) { data = null; }
    }
    if (res.status === 401 || (data && authInvalidCodes.includes(data.code))) {
      if (!retried) {
        await this.refreshFeishuTokenIfNeeded(token);
        return this.feishuApiRequest(options, true);
      }
    }
    if (res.status < 200 || res.status >= 300 || !data || (data.code !== undefined && data.code !== 0)) {
      throw new FeishuError(`飞书接口错误：${feishuErrorMessage(data, res.status)}`, data && data.code, res.status);
    }
    return data.data !== undefined ? data.data : data;
  }

  getSyncTopNames() {
    const source = cleanFolderPath(this.settings.sourceFolder);
    const output = cleanFolderPath(this.settings.outputFolder);
    const sourceParts = source ? source.split('/').filter(Boolean) : [];
    const outputParts = output ? output.split('/').filter(Boolean) : [];
    const pdf = sourceParts.length ? sourceParts[sourceParts.length - 1] : '原件';
    let note = outputParts.length ? outputParts[outputParts.length - 1] : '阅读文件';
    if (note === pdf) note += ' (笔记)';
    return { pdf: pdf || '原件', note: note || '阅读文件' };
  }

  mapRemoteKeyToLocal(remoteKey) {
    const mirror = this.settings.feishuMirrorFolders !== false;
    const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    const outputFolder = cleanFolderPath(this.settings.outputFolder);
    const key = String(remoteKey || '');
    if (!key) return null;
    if (mirror) {
      const topNames = this.getSyncTopNames();
      const parts = key.split('/');
      if (parts.length < 2) return null;
      const top = parts[0];
      const restParts = parts.slice(1);
      if (restParts.some((part) => !part || part === '.' || part === '..')) return null;
      const rest = restParts.join('/');
      const kind = remoteKindFromName(rest);
      if (top === topNames.pdf && kind === 'pdf' && this.settings.feishuSyncPdfs) {
        return {
          kind: 'pdf',
          folder: sourceFolder,
          localPath: joinPath(sourceFolder, rest),
          name: restParts[restParts.length - 1],
          dirRel: restParts.slice(0, -1).join('/')
        };
      }
      if (top === topNames.note && kind === 'note' && this.settings.feishuSyncNotes) {
        return {
          kind: 'note',
          folder: outputFolder,
          localPath: joinPath(outputFolder, rest),
          name: restParts[restParts.length - 1],
          dirRel: restParts.slice(0, -1).join('/')
        };
      }
      return null;
    }
    if (key.includes('/')) return null;
    const kind = remoteKindFromName(key);
    if (kind === 'pdf' && this.settings.feishuSyncPdfs) {
      return { kind: 'pdf', folder: sourceFolder, localPath: joinPath(sourceFolder, key), name: key, dirRel: '' };
    }
    if (kind === 'note' && this.settings.feishuSyncNotes) {
      return { kind: 'note', folder: outputFolder, localPath: joinPath(outputFolder, key), name: key, dirRel: '' };
    }
    return null;
  }

  mapRemoteFolderToLocal(remoteFolder) {
    if (this.settings.feishuMirrorFolders === false) return null;
    const topNames = this.getSyncTopNames();
    const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    const outputFolder = cleanFolderPath(this.settings.outputFolder);
    const p = String(remoteFolder || '');
    if (!p) return null;
    const pdfPrefix = topNames.pdf + '/';
    const notePrefix = topNames.note + '/';
    if (p === topNames.pdf && this.settings.feishuSyncPdfs) return sourceFolder;
    if (p.startsWith(pdfPrefix) && this.settings.feishuSyncPdfs) return joinPath(sourceFolder, p.slice(pdfPrefix.length));
    if (p === topNames.note && this.settings.feishuSyncNotes) return outputFolder;
    if (p.startsWith(notePrefix) && this.settings.feishuSyncNotes) return joinPath(outputFolder, p.slice(notePrefix.length));
    return null;
  }

  async listFeishuFolderTree(folderToken, recursive, topNames) {
    const files = new Map();
    const folders = new Map();
    const visited = new Set();
    const allowedTop = topNames ? new Set([topNames.pdf, topNames.note]) : null;
    const walk = async (token, relPrefix, depth) => {
      if (depth > 20 || visited.has(token)) return;
      visited.add(token);
      let pageToken = '';
      for (let page = 0; page < 100; page++) {
        const query = {
          folder_token: token,
          page_size: '200',
          order_by: 'EditedTime',
          direction: 'DESC'
        };
        if (pageToken) query.page_token = pageToken;
        const data = await this.feishuApiRequest({ path: '/drive/v1/files', method: 'GET', query });
        for (const item of (data && data.files) || []) {
          if (!item || typeof item.name !== 'string') continue;
          const relPath = relPrefix ? `${relPrefix}/${item.name}` : item.name;
          if (item.type === 'folder') {
            if (!recursive) continue;
            if (depth === 0 && allowedTop && !allowedTop.has(item.name)) continue;
            if (!folders.has(relPath)) folders.set(relPath, item.token);
            await walk(item.token, relPath, depth + 1);
          } else if (item.type === 'file') {
            if (!files.has(relPath)) {
              files.set(relPath, {
                key: relPath,
                name: item.name,
                path: relPath,
                token: item.token,
                modified_time: item.modified_time,
                created_time: item.created_time,
                parentToken: token
              });
            }
          }
        }
        if (!data || !data.has_more || !data.next_page_token) break;
        pageToken = data.next_page_token;
      }
    };
    await walk(folderToken, '', 0);
    return { files, folders };
  }

  async createFeishuFolder(parentToken, name) {
    const data = await this.feishuApiRequest({
      path: '/drive/v1/files/create_folder',
      method: 'POST',
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ name, folder_token: parentToken })
    });
    if (!data || !data.token) throw new Error('飞书创建文件夹未返回 token');
    return data.token;
  }

  async ensureRemoteFolderPath(rootToken, remoteDirPath, remoteFolders) {
    const dir = String(remoteDirPath || '').split('/').filter(Boolean).join('/');
    if (!dir) return rootToken;
    let parentToken = rootToken;
    let current = '';
    for (const part of dir.split('/')) {
      current = current ? `${current}/${part}` : part;
      let token = remoteFolders.get(current);
      if (!token) {
        token = await this.createFeishuFolder(parentToken, part);
        remoteFolders.set(current, token);
      }
      parentToken = token;
    }
    return parentToken;
  }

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

  async collectLocalFeishuFiles() {
    const mirror = this.settings.feishuMirrorFolders !== false;
    const topNames = this.getSyncTopNames();
    const entries = [];
    const folders = [];
    const walk = async (folderObj, baseFolder, topName, relDir, kind) => {
      for (const child of folderObj.children || []) {
        if (Array.isArray(child.children)) {
          if (!mirror) continue;
          const childRel = relDir ? `${relDir}/${child.name}` : child.name;
          folders.push({
            topName,
            relPath: childRel,
            kind,
            remotePath: `${topName}/${childRel}`
          });
          await walk(child, baseFolder, topName, childRel, kind);
          continue;
        }
        if (kind === 'pdf' && !this.isPdfFile(child)) continue;
        if (kind === 'note' && !this.isMarkdownFile(child)) continue;
        const stat = await this.safeStat(child);
        const relPath = relDir ? `${relDir}/${child.name}` : child.name;
        entries.push({
          key: mirror ? `${topName}/${relPath}` : child.name,
          name: child.name,
          kind,
          file: child,
          path: child.path,
          folder: baseFolder,
          folderPath: baseFolder,
          topName: mirror ? topName : null,
          relPath,
          dirRel: relDir,
          mtimeMs: stat && stat.mtime ? Number(stat.mtime) : 0,
          size: stat && stat.size ? Number(stat.size) : 0
        });
      }
    };
    const sourceFolder = cleanFolderPath(this.settings.sourceFolder);
    if (this.settings.feishuSyncPdfs) {
      if (mirror) folders.push({ topName: topNames.pdf, relPath: '', kind: 'pdf', remotePath: topNames.pdf });
      const source = sourceFolder ? this.app.vault.getAbstractFileByPath(sourceFolder) : null;
      if (source && source.children) {
        await walk(source, sourceFolder, topNames.pdf, '', 'pdf');
      }
    }
    const outputFolder = cleanFolderPath(this.settings.outputFolder);
    if (this.settings.feishuSyncNotes) {
      if (mirror) folders.push({ topName: topNames.note, relPath: '', kind: 'note', remotePath: topNames.note });
      const output = outputFolder ? this.app.vault.getAbstractFileByPath(outputFolder) : null;
      if (output && output.children) {
        await walk(output, outputFolder, topNames.note, '', 'note');
      }
    }
    return { entries, folders, topNames };
  }

  async uploadLocalEntryToFeishu(entry, existingRemoteToken, parentToken) {
    let dataBytes;
    if (entry.kind === 'pdf') {
      dataBytes = new Uint8Array(await this.app.vault.readBinary(entry.file));
    } else {
      const text = await this.app.vault.read(entry.file);
      dataBytes = new TextEncoder().encode(text);
    }
    if (!dataBytes.byteLength) throw new Error('文件为空，无法上传');

    if (dataBytes.byteLength <= FEISHU_SINGLE_UPLOAD_LIMIT) {
      const fields = {
        file_name: entry.name,
        parent_type: 'explorer',
        parent_node: parentToken,
        size: String(dataBytes.byteLength)
      };
      if (existingRemoteToken) fields.file_token = existingRemoteToken;
      const multipart = buildMultipartBody(fields, {
        name: 'file',
        filename: entry.name,
        data: dataBytes
      });
      const result = await this.feishuApiRequest({
        path: '/drive/v1/files/upload_all',
        method: 'POST',
        contentType: multipart.contentType,
        body: multipart.body
      });
      if (!result || !result.file_token) throw new Error('飞书上传未返回 file_token');
      return result.file_token;
    }

    const prepareBody = {
      file_name: entry.name,
      parent_type: 'explorer',
      parent_node: parentToken,
      size: dataBytes.byteLength
    };
    if (existingRemoteToken) prepareBody.file_token = existingRemoteToken;
    const prepare = await this.feishuApiRequest({
      path: '/drive/v1/files/upload_prepare',
      method: 'POST',
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(prepareBody)
    });
    if (!prepare || !prepare.upload_id || !prepare.block_num) {
      throw new Error('飞书分片上传预上传返回数据不完整');
    }
    const uploadId = prepare.upload_id;
    const blockSize = Number(prepare.block_size) || 4 * 1024 * 1024;
    const blockNum = Number(prepare.block_num);
    for (let seq = 0; seq < blockNum; seq++) {
      const start = seq * blockSize;
      const end = Math.min(dataBytes.byteLength, start + blockSize);
      const chunk = dataBytes.subarray(start, end);
      const multipart = buildMultipartBody({
        upload_id: uploadId,
        seq: String(seq),
        size: String(chunk.byteLength)
      }, {
        name: 'file',
        filename: 'chunk.bin',
        data: chunk
      });
      await this.feishuApiRequest({
        path: '/drive/v1/files/upload_part',
        method: 'POST',
        contentType: multipart.contentType,
        body: multipart.body
      });
    }
    const finish = await this.feishuApiRequest({
      path: '/drive/v1/files/upload_finish',
      method: 'POST',
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ upload_id: uploadId, block_num: blockNum })
    });
    if (!finish || !finish.file_token) throw new Error('飞书分片上传未返回 file_token');
    return finish.file_token;
  }

  async renameFeishuFile(fileToken, newTitle) {
    return this.feishuApiRequest({
      path: `/drive/v1/files/${encodeURIComponent(fileToken)}`,
      method: 'PATCH',
      query: { type: 'file' },
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ new_title: newTitle })
    });
  }

  async feishuDownloadToLocal(remoteItem, mapping, existingLocal) {
    const targetPath = mapping.localPath;
    const parentDir = vaultDirname(targetPath);
    const arrayBuffer = await this.feishuApiRequest({
      path: `/drive/v1/files/${encodeURIComponent(remoteItem.token)}/download`,
      method: 'GET',
      binaryResponse: true
    });
    if (parentDir) await this.ensureVaultFolder(parentDir);
    let file = existingLocal && existingLocal.file ? existingLocal.file : this.app.vault.getAbstractFileByPath(targetPath);
    if (mapping.kind === 'note') {
      const text = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer));
      if (file && typeof file.path === 'string' && !Array.isArray(file.children)) {
        await this.app.vault.modify(file, text);
      } else {
        file = await this.app.vault.create(targetPath, text);
      }
    } else {
      if (file && typeof file.path === 'string' && !Array.isArray(file.children)) {
        await this.app.vault.modifyBinary(file, arrayBuffer);
      } else {
        file = await this.app.vault.createBinary(targetPath, arrayBuffer);
      }
    }
    return file;
  }

  async findCleanupCandidates() {
    const folderToken = parseFeishuFolderToken(this.settings.feishuFolderToken);
    if (!folderToken) throw new Error('请先在插件设置中填写飞书云文档文件夹链接或 token');
    await this.ensureFeishuToken(false);
    const tree = await this.listFeishuFolderTree(folderToken, true, null);
    const candidates = Array.from(tree.files.values()).sort((a, b) => a.path.localeCompare(b.path));
    return { folderToken, candidates, folders: Array.from(tree.folders.keys()) };
  }

  async promptCleanupFeishuFolderFiles() {
    if (this.cleaning) {
      new Notice('正在清理飞书文件夹中的文件，请稍候…', 3000);
      return;
    }
    try {
      const { folderToken, candidates } = await this.findCleanupCandidates();
      if (!candidates.length) {
        new Notice('飞书目标文件夹下没有可清理的文件', 5000);
        return;
      }
      new CleanupFeishuFolderModal(this.app, this, candidates, folderToken).open();
    } catch (err) {
      new Notice(`检查飞书文件夹失败：${err && err.message ? err.message : err}`, 8000);
    }
  }

  async deleteFeishuFolderFiles(candidates, folderToken) {
    if (this.cleaning) return null;
    this.cleaning = true;
    const progress = new Notice('正在清理飞书文件夹中的文件…', 0);
    let deleted = 0;
    const errors = [];
    try {
      for (const item of candidates) {
        try {
          await this.feishuApiRequest({
            path: `/drive/v1/files/${encodeURIComponent(item.token)}`,
            method: 'DELETE',
            query: { type: 'file' }
          });
          deleted += 1;
        } catch (err) {
          if (err && err.code === 1061007) {
            deleted += 1;
          } else {
            errors.push(`${item.path || item.name}: ${err && err.message ? err.message : err}`);
            continue;
          }
        }
        const state = this.settings.feishuSyncState || {};
        for (const key of Object.keys(state)) {
          const value = state[key];
          if (key === item.path || key === item.name || (value && value.remoteToken === item.token)) delete state[key];
        }
      }
      if (deleted > 0) await this.saveSettings();
      if (progress) progress.hide();
      const summary = `飞书文件夹清理完成：已删除 ${deleted} 个文件${errors.length ? `，失败 ${errors.length}` : ''}`;
      new Notice(errors.length ? `${summary}\n${errors[0]}` : summary, errors.length ? 9000 : 5000);
      return { deleted, failed: errors.length, errors };
    } finally {
      this.cleaning = false;
      if (progress) {
        try { progress.hide(); } catch (e) { /* ignore */ }
      }
    }
  }

  async syncFeishu(directionOverride) {
    if (this.syncing) {
      new Notice('正在同步飞书云文档，请稍候…', 3000);
      return null;
    }
    const direction = directionOverride || this.settings.feishuDirection || 'both';
    const folderToken = parseFeishuFolderToken(this.settings.feishuFolderToken);
    if (!folderToken) {
      new Notice('飞书同步失败：请先在插件设置中填写飞书云文档文件夹链接或 token', 7000);
      return null;
    }
    if (!this.settings.feishuSyncPdfs && !this.settings.feishuSyncNotes) {
      new Notice('飞书同步失败：请至少开启同步 PDF 原件或阅读笔记', 6000);
      return null;
    }
    this.syncing = true;
    const report = { uploaded: 0, downloaded: 0, skipped: 0, failed: 0, renamed: 0, errors: [] };
    let progressNotice = null;
    try {
      progressNotice = new Notice('正在同步飞书云文档…', 0);
      await this.ensureFeishuToken(false);
      const mirror = this.settings.feishuMirrorFolders !== false;
      const topNames = this.getSyncTopNames();
      const tree = await this.listFeishuFolderTree(folderToken, mirror, mirror ? topNames : null);
      const remoteMap = tree.files;
      const remoteFolders = tree.folders;
      let localData = await this.collectLocalFeishuFiles();
      let localEntries = localData.entries;
      const localMap = new Map(localEntries.map((entry) => [entry.key, entry]));
      const state = Object.assign({}, this.settings.feishuSyncState || {});
      const touchedNames = new Set();
      const failedNames = new Set();
      const allowedKind = (kind) => kind === 'pdf'
        ? !!this.settings.feishuSyncPdfs
        : (kind === 'note' ? !!this.settings.feishuSyncNotes : false);

      // Mirror local folders to Feishu first (including empty folders).
      if (mirror && direction !== 'download') {
        for (const folder of localData.folders) {
          if (!allowedKind(folder.kind)) continue;
          try {
            await this.ensureRemoteFolderPath(folderToken, folder.remotePath, remoteFolders);
          } catch (err) {
            report.failed += 1;
            report.errors.push(`创建飞书文件夹失败 ${folder.remotePath}: ${err && err.message ? err.message : err}`);
          }
        }
      }

      // Mirror remote folders to local (including empty folders).
      if (mirror && direction !== 'upload') {
        for (const remoteFolderPath of remoteFolders.keys()) {
          const localFolder = this.mapRemoteFolderToLocal(remoteFolderPath);
          if (!localFolder) continue;
          try {
            await this.ensureVaultFolder(localFolder);
          } catch (err) {
            report.failed += 1;
            report.errors.push(`创建本地文件夹失败 ${localFolder}: ${err && err.message ? err.message : err}`);
          }
        }
      }

      // Local rename -> remote rename (same remote folder only).
      if (direction !== 'download') {
        for (const entry of localEntries) {
          if (remoteMap.has(entry.key)) continue;
          if (!allowedKind(entry.kind)) continue;
          let oldKey = null;
          for (const [candidateKey, prev] of Object.entries(state)) {
            if (candidateKey === entry.key) continue;
            if (localMap.has(candidateKey)) continue;
            const remoteOld = remoteMap.get(candidateKey);
            if (!remoteOld) continue;
            if (remoteKindFromName(candidateKey) !== entry.kind) continue;
            if (!prev || !prev.remoteToken || prev.remoteToken !== remoteOld.token) continue;
            if (String(prev.remoteMtime) !== String(remoteOld.modified_time)) continue;
            if (prev.localMtime && Math.abs(Number(entry.mtimeMs) - Number(prev.localMtime)) > 2000) continue;
            if (vaultDirname(candidateKey) !== vaultDirname(entry.key)) continue;
            oldKey = candidateKey;
            break;
          }
          if (!oldKey) continue;
          const remoteOld = remoteMap.get(oldKey);
          try {
            await this.renameFeishuFile(remoteOld.token, entry.name);
            const nowSec = String(Math.floor(Date.now() / 1000));
            remoteMap.delete(oldKey);
            remoteMap.set(entry.key, Object.assign({}, remoteOld, { key: entry.key, name: entry.name, path: entry.key, modified_time: nowSec }));
            delete state[oldKey];
            state[entry.key] = {
              localMtime: entry.mtimeMs || 0,
              remoteMtime: nowSec,
              remoteToken: remoteOld.token
            };
            touchedNames.add(entry.key);
            report.renamed += 1;
          } catch (err) {
            console.warn('[pdf-auto-annotate] feishu rename failed', oldKey, entry.key, err);
          }
        }
      }

      // Remote rename/move -> local rename/move.
      if (direction !== 'upload') {
        const tokenToRemote = new Map();
        for (const [key, item] of remoteMap.entries()) tokenToRemote.set(item.token, { key, item });
        for (const [oldKey, prev] of Object.entries(state)) {
          if (!prev || !prev.remoteToken) continue;
          const found = tokenToRemote.get(prev.remoteToken);
          if (!found || found.key === oldKey) continue;
          const newKey = found.key;
          const localOld = localMap.get(oldKey);
          if (!localOld) continue;
          if (localMap.has(newKey)) continue;
          if (!allowedKind(localOld.kind)) continue;
          const mapping = this.mapRemoteKeyToLocal(newKey);
          if (!mapping || mapping.kind !== localOld.kind) continue;
          try {
            await this.ensureVaultFolder(vaultDirname(mapping.localPath));
            const renamedFile = await this.app.vault.rename(localOld.file, mapping.localPath);
            const stat = await this.safeStat(renamedFile || localOld.file);
            const parts = newKey.split('/');
            const updated = Object.assign({}, localOld, {
              key: newKey,
              name: mapping.name,
              file: renamedFile || localOld.file,
              path: mapping.localPath,
              folder: mapping.folder,
              folderPath: mapping.folder,
              topName: mirror ? parts[0] : null,
              relPath: mirror ? parts.slice(1).join('/') : newKey,
              dirRel: mirror ? parts.slice(1, -1).join('/') : '',
              mtimeMs: stat && stat.mtime ? Number(stat.mtime) : localOld.mtimeMs
            });
            localMap.delete(oldKey);
            localEntries = localEntries.filter((item) => item !== localOld);
            localEntries.push(updated);
            localMap.set(newKey, updated);
            delete state[oldKey];
            state[newKey] = {
              localMtime: updated.mtimeMs || 0,
              remoteMtime: String(found.item.modified_time || ''),
              remoteToken: found.item.token || ''
            };
            touchedNames.add(newKey);
            report.renamed += 1;
          } catch (err) {
            console.warn('[pdf-auto-annotate] local rename for remote rename failed', oldKey, newKey, err);
          }
        }
      }

      const allNames = Array.from(new Set([...localMap.keys(), ...remoteMap.keys()]))
        .sort((a, b) => a.localeCompare(b));

      for (const name of allNames) {
        const local = localMap.get(name) || null;
        const remote = remoteMap.get(name) || null;
        let kind = local ? local.kind : null;
        let mapping = null;
        if (!local) {
          mapping = this.mapRemoteKeyToLocal(name);
          if (!mapping) continue;
          kind = mapping.kind;
        }
        if (!kind || !allowedKind(kind)) continue;
        try {
          if (local && !remote) {
            if (direction === 'download') {
              report.skipped += 1;
              continue;
            }
            const parentToken = mirror
              ? await this.ensureRemoteFolderPath(folderToken, vaultDirname(name), remoteFolders)
              : folderToken;
            await this.uploadLocalEntryToFeishu(local, null, parentToken);
            report.uploaded += 1;
            touchedNames.add(name);
          } else if (!local && remote) {
            if (direction === 'upload') {
              report.skipped += 1;
              continue;
            }
            const prevDeleted = state[name] || null;
            const remoteUnchanged = prevDeleted &&
              prevDeleted.remoteToken === remote.token &&
              String(prevDeleted.remoteMtime) === String(remote.modified_time);
            if (prevDeleted && remoteUnchanged && direction !== 'download') {
              // The local file was deleted or renamed after the last sync; do not resurrect it.
              report.skipped += 1;
              continue;
            }
            await this.feishuDownloadToLocal(remote, mapping, null);
            report.downloaded += 1;
            touchedNames.add(name);
          } else {
            const prev = state[name] || null;
            const localMtime = Number(local.mtimeMs) || 0;
            const remoteMtime = Number(remote.modified_time) * 1000 || 0;
            const localChanged = !prev || !prev.localMtime || Math.abs(localMtime - Number(prev.localMtime)) > 1500;
            const remoteChanged = !prev || String(prev.remoteMtime) !== String(remote.modified_time);
            if (!localChanged && !remoteChanged) {
              report.skipped += 1;
              continue;
            }
            let action;
            if (localChanged && !remoteChanged) action = 'upload';
            else if (!localChanged && remoteChanged) action = 'download';
            else {
              if (Math.abs(localMtime - remoteMtime) <= 1500) {
                report.skipped += 1;
                continue;
              }
              action = localMtime > remoteMtime ? 'upload' : 'download';
            }
            if (action === 'upload') {
              if (direction === 'download') {
                report.skipped += 1;
                continue;
              }
              const parentToken = mirror
                ? await this.ensureRemoteFolderPath(folderToken, vaultDirname(name), remoteFolders)
                : folderToken;
              await this.uploadLocalEntryToFeishu(local, remote.token, parentToken);
              report.uploaded += 1;
              touchedNames.add(name);
            } else {
              if (direction === 'upload') {
                report.skipped += 1;
                continue;
              }
              mapping = mapping || this.mapRemoteKeyToLocal(name);
              if (!mapping) {
                report.failed += 1;
                failedNames.add(name);
                report.errors.push(`${name}: 无法映射到本地路径`);
                continue;
              }
              await this.feishuDownloadToLocal(remote, mapping, local);
              report.downloaded += 1;
              touchedNames.add(name);
            }
          }
        } catch (err) {
          report.failed += 1;
          failedNames.add(name);
          report.errors.push(`${name}: ${err && err.message ? err.message : err}`);
          console.error('[pdf-auto-annotate] feishu sync item failed', name, err);
        }
      }

      let remoteAfter = null;
      if (touchedNames.size > 0) {
        try {
          remoteAfter = (await this.listFeishuFolderTree(folderToken, mirror, mirror ? topNames : null)).files;
        } catch (err) {
          console.warn('[pdf-auto-annotate] could not refresh remote list for sync state', err);
        }
      }
      const localAfterMap = new Map((await this.collectLocalFeishuFiles()).entries.map((entry) => [entry.key, entry]));
      const effectiveRemote = remoteAfter || remoteMap;
      const newState = Object.assign({}, state);
      for (const name of touchedNames) {
        if (failedNames.has(name)) continue;
        const local = localAfterMap.get(name) || null;
        const remote = effectiveRemote.get(name) || null;
        if (local && remote) {
          newState[name] = {
            localMtime: local.mtimeMs || 0,
            remoteMtime: String(remote.modified_time || ''),
            remoteToken: remote.token || ''
          };
        }
      }
      const presentNames = new Set([...localAfterMap.keys(), ...effectiveRemote.keys()]);
      for (const key of Object.keys(newState)) {
        if (!presentNames.has(key)) delete newState[key];
      }
      this.settings.feishuSyncState = newState;
      this.settings.feishuLastSyncAt = Date.now();
      await this.saveSettings();

      if (progressNotice) {
        progressNotice.hide();
        progressNotice = null;
      }
      const summary = `飞书同步完成：上传 ${report.uploaded}，下载 ${report.downloaded}${report.renamed ? `，重命名 ${report.renamed}` : ''}，跳过 ${report.skipped}${report.failed ? `，失败 ${report.failed}` : ''}`;
      if (report.failed) {
        new Notice(`${summary}\n${report.errors[0]}`, 9000);
      } else {
        new Notice(summary, 5000);
      }
      return report;
    } catch (err) {
      if (progressNotice) {
        progressNotice.hide();
        progressNotice = null;
      }
      console.error('[pdf-auto-annotate] feishu sync failed', err);
      new Notice(`飞书同步失败：${err && err.message ? err.message : err}`, 8000);
      return null;
    } finally {
      this.syncing = false;
      if (progressNotice) {
        try { progressNotice.hide(); } catch (e) { /* ignore */ }
      }
    }
  }
}

class CleanupFeishuFolderModal extends Modal {
  constructor(app, plugin, candidates, folderToken) {
    super(app);
    this.plugin = plugin;
    this.candidates = candidates;
    this.folderToken = folderToken;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle('清理飞书目标文件夹下的所有文件');
    contentEl.createEl('p', {
      text: `将在飞书目标文件夹及其所有子文件夹中删除以下 ${this.candidates.length} 个文件（包括「原件」「阅读文件」里的同步文件）。文件夹本身会保留，本地文件不会删除，删除后文件会进入飞书回收站；之后再次同步会重新上传本地文件。`
    });
    const list = contentEl.createEl('ul');
    const maxShow = 50;
    for (const item of this.candidates.slice(0, maxShow)) {
      list.createEl('li', { text: item.path || item.name });
    }
    if (this.candidates.length > maxShow) {
      contentEl.createEl('p', { text: `……还有 ${this.candidates.length - maxShow} 个文件` });
    }
    new Setting(contentEl)
      .addButton((button) => button
        .setButtonText('取消')
        .onClick(() => this.close()))
      .addButton((button) => button
        .setButtonText(`删除 ${this.candidates.length} 个文件`)
        .setWarning()
        .onClick(() => {
          this.close();
          void this.plugin.deleteFeishuFolderFiles(this.candidates, this.folderToken);
        }));
  }

  onClose() {
    this.contentEl.empty();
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

    containerEl.createEl('h3', { text: '飞书云文档同步' });
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: '需要先在飞书开放平台创建自建应用并授权。插件只同步 PDF 与 Markdown 笔记；常规同步不会删除任何一端的文件。'
    });

    new Setting(containerEl)
      .setName('飞书云文档文件夹')
      .setDesc('粘贴飞书云文档文件夹链接（如 https://xxx.feishu.cn/drive/folder/fldcn...）或直接填文件夹 token（fldcn...）')
      .addText((text) => text
        .setPlaceholder('https://.../drive/folder/fldcn... 或 fldcn...')
        .setValue(this.plugin.settings.feishuFolderToken)
        .onChange(async (value) => {
          this.plugin.settings.feishuFolderToken = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('同步方向')
      .setDesc('双向同步时按修改时间较新的一方覆盖较旧的一方；不会删除任何文件')
      .addDropdown((dropdown) => dropdown
        .addOption('both', '双向同步')
        .addOption('upload', '仅上传到飞书')
        .addOption('download', '仅从飞书下载')
        .setValue(this.plugin.settings.feishuDirection)
        .onChange(async (value) => {
          this.plugin.settings.feishuDirection = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('同步 PDF 原件')
      .setDesc('同步「原件文件夹」中的 PDF 文件')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.feishuSyncPdfs)
        .onChange(async (value) => {
          this.plugin.settings.feishuSyncPdfs = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('同步阅读笔记')
      .setDesc('同时同步「阅读文件夹」中的 Markdown 笔记')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.feishuSyncNotes)
        .onChange(async (value) => {
          this.plugin.settings.feishuSyncNotes = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('保留文件夹结构')
      .setDesc('在飞书目标文件夹下按本地文件夹名建立子文件夹，并完整镜像子文件夹结构（需要 space:folder:create 权限）；关闭后所有文件平铺在目标文件夹根目录')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.feishuMirrorFolders)
        .onChange(async (value) => {
          this.plugin.settings.feishuMirrorFolders = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('飞书 App ID')
      .setDesc('飞书开放平台自建应用的 App ID')
      .addText((text) => text
        .setPlaceholder('cli_...')
        .setValue(this.plugin.settings.feishuAppId)
        .onChange(async (value) => {
          this.plugin.settings.feishuAppId = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('飞书 App Secret')
      .setDesc('保存在本仓库的插件 data.json 中，请勿公开或提交到公开仓库')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('App Secret')
          .setValue(this.plugin.settings.feishuAppSecret)
          .onChange(async (value) => {
            this.plugin.settings.feishuAppSecret = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName('本地回调地址')
      .setDesc('需与飞书开发者后台「安全设置 → 重定向 URL」中填写的完全一致，默认 http://127.0.0.1:17890/callback')
      .addText((text) => text
        .setPlaceholder('http://127.0.0.1:17890/callback')
        .setValue(this.plugin.settings.feishuRedirectUri)
        .onChange(async (value) => {
          this.plugin.settings.feishuRedirectUri = value.trim();
          await this.plugin.saveSettings();
        }));

    const feishuAuth = this.plugin.settings.feishuAuth;
    const authText = feishuAuth && feishuAuth.accessToken
      ? `已连接飞书${feishuAuth.scope ? `（已授权：${feishuAuth.scope}）` : ''}${feishuAuth.expiresAt ? `，当前 token 有效期至 ${new Date(feishuAuth.expiresAt).toLocaleString()}` : ''}`
      : '尚未连接飞书';
    const lastSyncText = this.plugin.settings.feishuLastSyncAt
      ? new Date(this.plugin.settings.feishuLastSyncAt).toLocaleString()
      : '从未同步';
    containerEl.createEl('p', { cls: 'setting-item-description', text: `连接状态：${authText}` });
    containerEl.createEl('p', { cls: 'setting-item-description', text: `上次同步：${lastSyncText}` });

    new Setting(containerEl)
      .setName('飞书账号授权')
      .setDesc('点击后在浏览器中打开飞书授权页，完成授权后会自动回到 Obsidian。需要应用已开通 drive:drive:readonly、drive:file:upload、drive:file:download、space:folder:create、space:document:delete、offline_access 权限')
      .addButton((button) => button
        .setButtonText('连接飞书')
        .setCta()
        .onClick(async () => {
          try {
            await this.plugin.startFeishuAuth();
            new Notice('飞书连接成功', 4000);
            this.display();
          } catch (err) {
            if (!err || !/取消/.test(String(err.message || err))) {
              new Notice(`飞书授权失败：${err && err.message ? err.message : err}`, 8000);
            }
            this.display();
          }
        }))
      .addButton((button) => button
        .setButtonText('断开连接')
        .onClick(async () => {
          await this.plugin.disconnectFeishu();
          this.display();
        }));

    new Setting(containerEl)
      .setName('立即同步')
      .setDesc('按当前同步方向和内容立即同步飞书云文档')
      .addButton((button) => button
        .setButtonText('立即同步')
        .setCta()
        .onClick(() => {
          void this.plugin.syncFeishu().then(() => this.display());
        }))
      .addButton((button) => button
        .setButtonText('仅上传')
        .onClick(() => {
          void this.plugin.syncFeishu('upload').then(() => this.display());
        }))
      .addButton((button) => button
        .setButtonText('仅下载')
        .onClick(() => {
          void this.plugin.syncFeishu('download').then(() => this.display());
        }));

    new Setting(containerEl)
      .setName('清理文件夹下的所有文件')
      .setDesc('删除飞书目标文件夹及其所有子文件夹中的全部文件（文件夹本身保留，本地文件不受影响；删除前会弹窗确认；需要 space:document:delete 权限）')
      .addButton((button) => button
        .setButtonText('清理所有文件')
        .setWarning()
        .onClick(() => {
          void this.plugin.promptCleanupFeishuFolderFiles();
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
  extractPageTitle,
  parseFeishuFolderToken,
  buildMultipartBody,
  feishuErrorMessage,
  safeLocalName,
  remoteKindFromName
};
