'use strict';

/* =========================================================
   PDF'ten metin çıkarma (Kindle benzeri yeniden akış için)
   ========================================================= */
const END_RE = /[.!?:;…]["'”’»)\]]*$/;
const UPPER_START = /^[A-ZÇĞİÖŞÜÂÎÛ0-9"“«'‘(\[—–-]/;
const LOWER_START = /^[a-zçğıöşüâîû]/;
const PAGE_NO_RE = /^[-–—\s]*(sayfa|page|s\.)?\s*[0-9ivxlc]{1,5}[-–—\s]*$/i;

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
}

async function pageLines(page) {
  const tc = await page.getTextContent();
  const lines = [];
  let cur = null;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    const s = it.str;
    if (cur && Math.abs(y - cur.y) > Math.max(h, cur.h) * 0.6) { lines.push(cur); cur = null; }
    if (!cur) {
      if (!s.trim()) continue;
      cur = { t: '', x, y, h, end: x };
    }
    if (s) {
      if (cur.t && x - cur.end > h * 0.18 && !/\s$/.test(cur.t) && !/^\s/.test(s)) cur.t += ' ';
      cur.t += s;
      cur.end = Math.max(cur.end, x + (it.width || 0));
      cur.h = Math.max(cur.h, h);
    }
    if (it.hasEOL) { lines.push(cur); cur = null; }
  }
  if (cur) lines.push(cur);

  return lines
    .map((l) => ({ ...l, t: l.t.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.t);
}

/* Her sayfada yinelenen üst/alt bilgileri (kitap adı, bölüm adı…) bulup atar */
const runKey = (l) => l.t.toLowerCase().replace(/[0-9]+/g, '#').trim();
function dropRunningLines(pages) {
  const count = new Map();
  const edges = (ls) => (ls.length > 3 ? [ls[0], ls[ls.length - 1]] : []);
  for (const ls of pages) for (const l of edges(ls)) count.set(runKey(l), (count.get(runKey(l)) || 0) + 1);
  const min = Math.max(4, pages.length * 0.03);
  for (const ls of pages) {
    const bodyH = median(ls.map((l) => l.h));
    for (const l of edges(ls)) {
      if (l.t.length < 90 && l.h <= bodyH * 1.2 && count.get(runKey(l)) >= min) ls.splice(ls.indexOf(l), 1);
    }
  }
}

function linesToParas(ls) {
  // sayfa numaralarını at
  if (ls.length && PAGE_NO_RE.test(ls[0].t)) ls.shift();
  if (ls.length && PAGE_NO_RE.test(ls[ls.length - 1].t)) ls.pop();
  if (!ls.length) return [];

  const gaps = [];
  for (let i = 1; i < ls.length; i++) {
    const g = ls[i - 1].y - ls[i].y;
    if (g > 0) gaps.push(g);
  }
  const med = median(gaps) || ls[0].h * 1.2;
  const baseX = quantile(ls.map((l) => l.x), 0.2);
  const fullW = quantile(ls.map((l) => l.end - l.x), 0.85);
  const bodyH = median(ls.map((l) => l.h));

  const paras = [];
  let p = null;
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (!p) { p = { t: l.t, h: l.h }; continue; }
    const prev = ls[i - 1];
    const g = prev.y - l.y;
    const prevShort = prev.end - prev.x < fullW * 0.8;
    const ends = END_RE.test(prev.t);
    const indented = l.x > baseX + l.h * 0.8;
    const sizeChange = Math.abs(l.h - prev.h) > bodyH * 0.25;
    const brk =
      g > med * 1.45 ||
      sizeChange ||
      (ends && prevShort) ||
      (ends && indented) ||
      (prevShort && UPPER_START.test(l.t) && g > 0);
    if (brk) {
      paras.push(p);
      p = { t: l.t, h: l.h };
    } else if (/[A-Za-zçğıöşüÇĞİÖŞÜ]-$/.test(p.t) && LOWER_START.test(l.t)) {
      p.t = p.t.slice(0, -1) + l.t; // satır sonu tirelemesini birleştir
    } else {
      p.t += ' ' + l.t;
    }
  }
  if (p) paras.push(p);

  return paras.map((q) => {
    const head = q.t.length < 80 && !END_RE.test(q.t) &&
      (q.h > bodyH * 1.2 || /^(bölüm|kısım|chapter|part|önsöz|giriş|sonsöz)\b/i.test(q.t) ||
        (q.t === q.t.toLocaleUpperCase('tr') && /[A-ZÇĞİÖŞÜ]/.test(q.t) && q.t.length > 2));
    return head ? '#' + q.t : q.t; // '#' ile başlayan = başlık
  });
}

async function extractText(doc, onProgress) {
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    try {
      const page = await doc.getPage(i);
      pages.push(await pageLines(page));
      page.cleanup();
    } catch (e) {
      pages.push([]);
    }
    if (i % 3 === 0 || i === doc.numPages) onProgress(i / doc.numPages);
  }
  dropRunningLines(pages);
  return pages.map(linesToParas);
}

function buildParas(pages) {
  const paras = [];
  let o = 0;
  pages.forEach((list, pi) => {
    list.forEach((raw, k) => {
      const head = raw[0] === '#';
      const t = head ? raw.slice(1) : raw;
      const prev = paras[paras.length - 1];
      // sayfa sınırında bölünmüş paragrafı birleştir
      if (k === 0 && prev && !prev.h && !head && !END_RE.test(prev.t) && LOWER_START.test(t)) {
        const joined = /[A-Za-zçğıöşü]-$/.test(prev.t) ? prev.t.slice(0, -1) + t : prev.t + ' ' + t;
        o += joined.length - prev.t.length;
        prev.t = joined;
        return;
      }
      paras.push({ t, p: pi + 1, o, h: head });
      o += t.length;
    });
  });
  return { paras, total: Math.max(1, o) };
}

function buildSections(paras) {
  const secs = [];
  let start = 0, chars = 0;
  for (let i = 0; i < paras.length; i++) {
    chars += paras[i].t.length;
    const nextIsHead = paras[i + 1] && paras[i + 1].h;
    if (chars > 24000 || (chars > 9000 && nextIsHead)) {
      secs.push({ start, end: i + 1 });
      start = i + 1;
      chars = 0;
    }
  }
  if (start < paras.length || !secs.length) secs.push({ start, end: paras.length });
  return secs;
}

/* =========================================================
   EPUB ve TXT
   Metin, PDF ile aynı yapıya (sayfa -> paragraf listesi) çevrilir.
   ========================================================= */
const TEXT_PAGE = 1800; // bir "sayfa" sayılan karakter

async function openZip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip değil');
  const files = new Map();
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const nl = v.getUint16(p + 28, true);
    files.set(dec.decode(u8.subarray(p + 46, p + 46 + nl)), {
      method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true),
    });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const bytes = async (name) => {
    const f = files.get(name) || files.get(decodeURIComponent(name));
    if (!f) return null;
    const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const raw = u8.slice(s, s + f.size);
    if (f.method === 0) return raw;
    const st = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(st).arrayBuffer());
  };
  return { has: (n) => files.has(n), bytes, text: async (n) => { const b = await bytes(n); return b ? dec.decode(b) : ''; } };
}

function joinPath(base, rel) {
  const out = base.split('/').slice(0, -1);
  for (const s of rel.split('#')[0].split('/')) {
    if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
}
const byTag = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];

const BLOCKS = new Set(['p', 'div', 'section', 'article', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'dt', 'dd', 'pre', 'figcaption', 'ul', 'ol', 'table', 'body', 'header', 'footer', 'aside', 'main']);
function htmlToParas(html) {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const out = [];
  let t = '', head = false;
  const flush = () => {
    t = t.replace(/\s+/g, ' ').trim();
    if (t) out.push(head ? '#' + t : t.replace(/^#/, '＃'));
    t = '';
  };
  const walk = (n) => {
    if (n.nodeType === 3) { t += n.data; return; }
    if (n.nodeType !== 1) return;
    const tag = n.localName;
    if (['script', 'style', 'svg', 'nav', 'title'].includes(tag)) return;
    if (tag === 'br') { flush(); return; }
    const block = BLOCKS.has(tag), wasHead = head;
    if (block) flush();
    if (/^h[1-4]$/.test(tag)) head = true;
    n.childNodes.forEach(walk);
    if (block) flush();
    head = wasHead;
  };
  walk(body);
  return out;
}
function paginate(paras) {
  const pages = [];
  let cur = [], n = 0;
  for (const p of paras) {
    if (n && n + p.length > TEXT_PAGE * 1.3) { pages.push(cur); cur = []; n = 0; }
    cur.push(p);
    n += p.length;
  }
  if (cur.length) pages.push(cur);
  return pages;
}

async function parseEpub(buf) {
  const zip = await openZip(buf);
  if (zip.has('META-INF/encryption.xml') && /EncryptedData[\s\S]*\.x?html/i.test(await zip.text('META-INF/encryption.xml'))) throw new Error('drm');
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const opfPath = byTag(xml(await zip.text('META-INF/container.xml')), 'rootfile')[0].getAttribute('full-path');
  const opf = xml(await zip.text(opfPath));
  const items = new Map(byTag(opf, 'item').map((i) => [i.getAttribute('id'), {
    path: joinPath(opfPath, i.getAttribute('href')), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '',
  }]));
  const pages = [], startOf = new Map();
  for (const ref of byTag(opf, 'itemref')) {
    const it = items.get(ref.getAttribute('idref'));
    if (!it) continue;
    startOf.set(it.path, pages.length + 1);
    pages.push(...paginate(htmlToParas(await zip.text(it.path))));
  }
  const outline = [];
  const add = (title, path, depth) => {
    const page = startOf.get(path);
    if (title && page && page <= pages.length) outline.push({ title: title.replace(/\s+/g, ' ').trim(), page, depth });
  };
  const all = [...items.values()];
  const nav = all.find((i) => /\bnav\b/.test(i.props));
  const ncx = all.find((i) => /ncx/.test(i.type));
  if (nav) {
    const d = new DOMParser().parseFromString(await zip.text(nav.path), 'text/html');
    const root = d.querySelector('nav[epub\\:type~="toc"]') || d.querySelector('nav');
    if (root) root.querySelectorAll('a[href]').forEach((a) => {
      let depth = -1;
      for (let n = a; n !== root; n = n.parentNode) if (n.localName === 'ol') depth++;
      add(a.textContent, joinPath(nav.path, a.getAttribute('href')), Math.max(0, Math.min(2, depth)));
    });
  }
  if (!outline.length && ncx) {
    for (const np of byTag(xml(await zip.text(ncx.path)), 'navPoint')) {
      const label = byTag(np, 'text')[0], c = byTag(np, 'content')[0];
      let depth = 0;
      for (let n = np.parentNode; n && n.localName === 'navPoint'; n = n.parentNode) depth++;
      if (label && c) add(label.textContent, joinPath(ncx.path, c.getAttribute('src')), Math.min(2, depth));
    }
  }
  const metaCover = byTag(opf, 'meta').find((m) => m.getAttribute('name') === 'cover');
  const ci = all.find((i) => /cover-image/.test(i.props)) || (metaCover && items.get(metaCover.getAttribute('content')));
  let cover = null;
  if (ci && /^image\//.test(ci.type)) {
    const b = await zip.bytes(ci.path);
    if (b) cover = await shrinkImage(new Blob([b], { type: ci.type }));
  }
  const dc = (n) => { const el = byTag(opf, n)[0]; return el ? el.textContent.trim() : ''; };
  return { pages, outline, cover, title: dc('title'), author: dc('creator') };
}

async function shrinkImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 300;
    c.height = Math.round((300 * img.naturalHeight) / img.naturalWidth);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.75);
  } catch (e) {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function parseTxt(buf) {
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { s = new TextDecoder('windows-1254').decode(buf); }
  s = s.replace(/\r\n?/g, '\n');
  const parts = /\n\s*\n/.test(s) ? s.split(/\n\s*\n+/) : s.split('\n');
  const paras = parts.map((p) => p.replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '')).filter(Boolean)
    .map((p) => (/^(bölüm|kısım|chapter|part|önsöz|giriş|sonsöz)\b/i.test(p) && p.length < 80 ? '#' + p : p));
  return { pages: paginate(paras), outline: [] };
}
