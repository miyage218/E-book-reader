'use strict';

/* =========================================================
   Okuyucu
   Metindeki her yer, kitabın başından sayılan karakter konumuyla (o) tutulur.
   ========================================================= */
const R = {
  book: null, doc: null, mode: 'text', textOnly: false,
  paras: [], total: 1, secs: [], sec: -1, page: 0, pages: 1, step: 1,
  pdfPage: 1, renderTask: null, outline: null, menu: false,
  anchor: null, offset: 0, flash: null, back: null, crops: {},
};
const Z = { s: 1, x: 0, y: 0 }; // orijinal sayfa yakınlaştırması

const flow = $('#flow');
const pageview = $('#pageview');

function showLoading(text, frac) {
  $('#loading').hidden = false;
  $('#loadingText').textContent = text;
  $('#loadingBar').style.width = frac == null ? '0' : `${Math.round(frac * 100)}%`;
  $('.lbar').style.visibility = frac == null ? 'hidden' : 'visible';
}
const hideLoading = () => { $('#loading').hidden = true; };

async function openBook(id) {
  const book = await idb.get('books', id);
  const file = await idb.get('files', id);
  if (!book || !file) { toast('Kitabın dosyası bulunamadı'); return; }

  $('#library').hidden = true;
  $('#reader').hidden = false;
  history.pushState({ reader: id }, '', '#oku');
  hideMenu();
  showLoading('Açılıyor…');
  Object.assign(R, { outline: null, paras: [], sec: -1, flash: null, back: null, crops: {}, anchor: null, textPos: null, textOnly: book.kind === 'epub' || book.kind === 'txt' });
  $('#backPill').hidden = true;

  try {
    if (R.textOnly) R.doc = { numPages: book.numPages, destroy() {} };
    else R.doc = await openPdf(new Uint8Array(await file.blob.arrayBuffer()));
  } catch (e) {
    console.error(e);
    hideLoading();
    toast('Kitap açılamadı');
    history.back();
    return;
  }
  R.book = book;
  document.body.classList.toggle('text-book', R.textOnly);
  $('#mTitle').textContent = book.title;
  $('#slider').max = book.numPages;

  let mode = book.mode || 'text';
  if (mode === 'text') {
    const ok = await loadText();
    if (!R.book) return; // hazırlanırken geri çıkıldı
    if (!ok) {
      mode = 'page';
      if (!book.mode) toast('Bu PDF taranmış görünüyor; orijinal sayfa olarak açıldı', 4500);
    }
  }
  book.lastReadAt = Date.now();
  await setMode(mode, book.pos != null && mode === 'text' ? { o: book.pos } : { page: book.pdfPage || 1 });
  hideLoading();
  startTimer();
  keepAwake();
  saveNow();
}

async function loadText() {
  if (R.paras.length) return true;
  const book = R.book, doc = R.doc;
  let rec = await idb.get('texts', book.id);
  if (!rec || (rec.v !== 2 && !R.textOnly)) {
    const old = rec;
    showLoading('Kitap hazırlanıyor…', 0);
    const pages = await extractText(doc, (f) => showLoading('Kitap hazırlanıyor…', f));
    if (R.book !== book) return false;
    rec = { id: book.id, v: 2, pages };
    if (old && book.pos != null) movePosition(book, old.pages, pages);
    try {
      await idb.put('texts', rec);
      await idb.put('books', { ...book });
    } catch (e) { /* yer yoksa önemli değil */ }
  }
  if (rec.outline && rec.outline.length) R.outline = rec.outline;
  const { paras, total } = buildParas(rec.pages);
  // neredeyse hiç metin yoksa taranmış PDF'tir
  if (!paras.length || (!R.textOnly && total < book.numPages * 25)) return false;
  R.paras = paras;
  R.total = total;
  R.secs = buildSections(paras);
  return true;
}

/* Metin yeni yöntemle yeniden çıkarılınca eski okuma konumunu aynı cümleye taşır */
function movePosition(book, oldPages, newPages) {
  const a = buildParas(oldPages), b = buildParas(newPages);
  let i = a.paras.length - 1;
  while (i > 0 && a.paras[i].o > book.pos) i--;
  book.pos = null;
  // eski metindeki üst bilgi satırı yeni metinde yoktur; sonraki paragraflara da bak
  for (const at of a.paras.slice(i, i + 4)) {
    const want = at.t.slice(0, 40);
    const hit = at.t.length > 15 && b.paras.find((p) => Math.abs(p.p - at.p) <= 1 && p.t.includes(want));
    if (hit) { book.pos = hit.o + hit.t.indexOf(want); return; }
  }
}

async function setMode(mode, target) {
  R.mode = mode;
  document.body.classList.toggle('page-mode', mode === 'page');
  pageview.hidden = mode !== 'text';
  $('#pdfview').hidden = mode !== 'page';
  syncSettingsUi();
  if (mode === 'text') {
    try { await document.fonts.load(`16px ${FONTS[settings.font]}`, 'ağ'); } catch (e) { /* yok say */ }
    gotoOffset(target.o != null ? target.o : offsetForPdfPage(target.page || 1));
  } else {
    await renderPdfPage(target.page || 1);
  }
}

/* ---------- Metin görünümü ---------- */
function paraIndexForOffset(o) {
  const ps = R.paras;
  let lo = 0, hi = ps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ps[mid].o <= o) lo = mid; else hi = mid - 1;
  }
  return lo;
}
function offsetForPdfPage(n) {
  const i = R.paras.findIndex((p) => p.p >= n);
  return i < 0 ? R.paras[R.paras.length - 1].o : R.paras[i].o;
}
const pageOfOffset = (o) => R.paras[paraIndexForOffset(o)].p;
const secForPara = (i) => R.secs.findIndex((s) => i >= s.start && i < s.end);
const paraEl = (i) => flow.querySelector(`p[data-i="${i}"]`);

/* Paragrafı vurguları, seçimi ve sesli okunan cümlesiyle çizer */
function fillPara(el, i) {
  const pr = R.paras[i], end = pr.o + pr.t.length;
  const ranges = [];
  for (const m of R.book.marks || []) if (m.o < end && m.e > pr.o) ranges.push({ a: m.o, b: m.e, cls: `hl hl-${m.c}${m.note ? ' noted' : ''}` });
  if (R.flash && R.flash.a < end && R.flash.b > pr.o) ranges.push({ a: R.flash.a, b: R.flash.b, cls: 'flash' });
  if (!ranges.length) { el.textContent = pr.t; return; }
  const cuts = new Set([0, pr.t.length]);
  ranges.forEach((r) => { cuts.add(Math.max(0, r.a - pr.o)); cuts.add(Math.min(pr.t.length, r.b - pr.o)); });
  const pts = [...cuts].sort((x, y) => x - y);
  el.textContent = '';
  for (let k = 0; k < pts.length - 1; k++) {
    const text = pr.t.slice(pts[k], pts[k + 1]);
    const cls = ranges.filter((r) => r.a - pr.o <= pts[k] && r.b - pr.o >= pts[k + 1]).map((r) => r.cls).join(' ');
    if (cls) {
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = text;
      el.appendChild(s);
    } else el.appendChild(document.createTextNode(text));
  }
}
function repaint(a, b) {
  if (R.mode !== 'text' || !R.paras.length) return;
  for (let i = paraIndexForOffset(a); i < R.paras.length && R.paras[i].o < b; i++) {
    const el = paraEl(i);
    if (el) fillPara(el, i);
  }
}
function setFlash(range) {
  const old = R.flash;
  R.flash = range;
  if (old) repaint(old.a, old.b);
  if (range) repaint(range.a, range.b);
}

function layoutSection(si) {
  const s = R.secs[si];
  const frag = document.createDocumentFragment();
  let afterHead = true;
  for (let i = s.start; i < s.end; i++) {
    const el = document.createElement('p');
    el.dataset.i = i;
    fillPara(el, i);
    if (R.paras[i].h) el.className = 'head';
    else if (afterHead) el.className = 'first';
    afterHead = R.paras[i].h;
    frag.appendChild(el);
  }
  if (si === R.secs.length - 1) {
    const end = document.createElement('p');
    end.className = 'book-end';
    end.textContent = 'Kitap burada bitiyor.';
    frag.appendChild(end);
  }
  const sentinel = document.createElement('div');
  sentinel.className = 'end';
  frag.appendChild(sentinel);

  flow.innerHTML = '';
  const W = pageview.clientWidth - marginPx() * 2;
  const gap = marginPx() * 2;
  flow.style.columnWidth = W + 'px';
  flow.style.columnGap = gap + 'px';
  flow.appendChild(frag);
  R.step = W + gap;
  R.sec = si;
  R.pages = colOf(sentinel.getBoundingClientRect()) + 1;
  // bitiş işareti tek başına yeni sayfaya taştıysa sayma
  const last = [...sentinel.previousSibling.getClientRects()].pop();
  if (last) R.pages = Math.max(1, colOf(last) + 1);
}

/* Dikdörtgenin bulunduğu ekran sayfası; animasyondan etkilenmez */
function colOf(rect) {
  return Math.max(0, Math.floor((rect.left - flow.getBoundingClientRect().left + 2) / R.step));
}
function charRect(el, k) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (k < n.length) {
      const r = document.createRange();
      r.setStart(n, k);
      r.setEnd(n, k + 1);
      return r.getClientRects()[0] || null;
    }
    k -= n.length;
  }
  return null;
}
/* before(rect) doğru olan son karakterden sonrakini ikili aramayla bulur */
function searchChar(el, len, before) {
  let lo = 0, hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let k = mid, rc = charRect(el, k);
    while (k < hi - 1 && (!rc || !rc.width)) rc = charRect(el, ++k); // satır sonu boşluğu
    if (rc && before(rc)) lo = k + 1; else hi = mid;
  }
  return Math.min(lo, len - 1);
}

function gotoOffset(o) {
  if (!R.paras.length) return;
  o = Math.max(0, Math.min(o, R.total - 1));
  const pi = paraIndexForOffset(o);
  const si = secForPara(pi);
  if (si !== R.sec) layoutSection(si);
  const el = paraEl(pi);
  let k = o - R.paras[pi].o, rect = null;
  const t = R.paras[pi].t;
  while (k < t.length - 1 && /\s/.test(t[k])) k++;
  if (k > 0) rect = charRect(el, k);
  if (!rect) rect = el.getClientRects()[0];
  showPage(Math.min(rect ? colOf(rect) : 0, R.pages - 1), false);
  R.anchor = o; // yeniden düzenlemelerde kaymayı önlemek için hedefi koru
}
/* Uzak bir yere atlar ve geri dönüş düğmesi gösterir */
let backTimer;
function jumpTo(o) {
  const from = { o: R.anchor, page: R.curPdfPage };
  gotoOffset(o);
  offerBack(from);
}
function offerBack(from) {
  R.back = from;
  $('#backPill').hidden = false;
  $('#backPill span').textContent = `${from.page}. sayfaya dön`;
  clearTimeout(backTimer);
  backTimer = setTimeout(() => { $('#backPill').hidden = true; }, 12000);
}

function slideTo(x, animate) {
  flow.style.transition = animate && settings.anim === 'true' ? 'transform .24s cubic-bezier(.2,.7,.2,1)' : 'none';
  flow.style.transform = `translate3d(${x}px,0,0)`;
}
function showPage(n, animate) {
  R.page = n;
  slideTo(-n * R.step, animate);
  updateFooter();
  R.anchor = R.offset;
  saveSoon();
}

/* Ekrandaki ilk karakterin kitap içindeki konumu */
function currentOffset() {
  if (!R.paras.length || R.sec < 0) return 0;
  for (const el of flow.children) {
    if (el.dataset.i == null) continue;
    const pr = R.paras[+el.dataset.i];
    const cols = [...el.getClientRects()].map(colOf);
    const r = cols.indexOf(R.page);
    if (r === 0) return pr.o;
    if (r > 0) return pr.o + searchChar(el, pr.t.length, (rc) => colOf(rc) < R.page);
  }
  return R.paras[R.secs[R.sec].start].o;
}

/* Dokunulan yerdeki karakter: { o, exact } */
function charAt(px, py) {
  for (const el of flow.children) {
    if (el.dataset.i == null) continue;
    const box = [...el.getClientRects()].find((r) => colOf(r) === R.page && py >= r.top - 3 && py <= r.bottom + 3);
    if (!box) continue;
    const pr = R.paras[+el.dataset.i];
    const k = searchChar(el, pr.t.length, (rc) => {
      const c = colOf(rc);
      if (c !== R.page) return c < R.page;
      if (rc.bottom <= py) return true;
      if (rc.top > py) return false;
      return rc.right < px;
    });
    const rc = charRect(el, k);
    return { o: pr.o + k, exact: !!rc && px >= rc.left - 3 && px <= rc.right + 3 && py >= rc.top - 4 && py <= rc.bottom + 4 };
  }
  return null;
}

function turn(dir) {
  if (R.mode === 'page') {
    const n = R.pdfPage + dir;
    if (n > R.doc.numPages) { toast('Kitabın sonuna geldin'); return; }
    if (n < 1) return;
    countTime(0);
    renderPdfPage(n);
    return;
  }
  const from = R.offset;
  const p = R.page + dir;
  if (p >= 0 && p < R.pages) showPage(p, true);
  else if (dir > 0 && R.sec < R.secs.length - 1) { layoutSection(R.sec + 1); showPage(0, false); }
  else if (dir < 0 && R.sec > 0) { layoutSection(R.sec - 1); showPage(R.pages - 1, false); }
  else {
    slideTo(-R.page * R.step, true);
    if (dir > 0) toast('Kitabın sonuna geldin');
    return;
  }
  countTime(Math.max(0, R.offset - from));
}
const nextPage = () => turn(1);
const prevPage = () => turn(-1);

function atBookEnd() {
  return R.mode === 'text'
    ? R.sec === R.secs.length - 1 && R.page === R.pages - 1
    : R.pdfPage === R.doc.numPages;
}

/* Okunan yerin bölümü */
function chapterAt(page) {
  let name = '';
  for (const it of R.outline || []) if (it.page && it.page <= page) name = it.title;
  if (!name && R.paras.length && R.mode === 'text') {
    for (let i = paraIndexForOffset(R.offset); i >= 0; i--) if (R.paras[i].h) return R.paras[i].t;
  }
  return name;
}

function updateFooter() {
  const N = R.doc.numPages;
  const end = atBookEnd();
  let pct, page, left;
  if (R.mode === 'text') {
    R.offset = currentOffset();
    pct = end ? 1 : R.offset / R.total;
    page = pageOfOffset(R.offset);
    R.minLeft = end ? 0 : (R.total - R.offset) / charsPerMin();
    left = end ? 'Bitti' : `${fmtMinutes(R.minLeft)} kaldı`;
  } else {
    page = R.pdfPage;
    pct = page / N;
    R.minLeft = 0;
    left = end ? 'Bitti' : `${N - page} sayfa kaldı`;
  }
  R.curPdfPage = page;
  $('#fPct').textContent = `%${Math.floor(pct * 100)}`;
  $('#fPage').textContent = `${page} / ${N}`;
  $('#fLeft').textContent = left;
  $('#fBar i').style.width = `${pct * 100}%`;
  const marked = !!bookmarkHere();
  $('#ribbon').classList.toggle('on', marked);
  $('#btnMark').classList.toggle('on', marked);
  $('#btnMark').setAttribute('aria-pressed', marked);
  if (!R.sliding) {
    $('#slider').value = page;
    if (R.menu) $('#sliderLabel').innerHTML = `<b>${esc(chapterAt(page) || R.book.title)}</b><span>${page}. sayfa</span>`;
  }
}

/* ---------- Orijinal sayfa görünümü ---------- */
let pageToken = 0;
/* Sayfanın boş kenarlarını bulur (sayfa birimiyle kutu döner) */
async function cropBox(page, n) {
  if (R.crops[n]) return R.crops[n];
  const v1 = page.getViewport({ scale: 1 });
  const full = { x: 0, y: 0, w: v1.width, h: v1.height };
  const vp = page.getViewport({ scale: 240 / v1.width });
  const c = document.createElement('canvas');
  c.width = 240;
  c.height = Math.round(vp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i] + d[i + 1] + d[i + 2] < 690) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  const k = v1.width / 240, pad = 5;
  if (x1 - x0 < 40 || y1 - y0 < 20) return full;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width, x1 + pad); y1 = Math.min(c.height, y1 + pad);
  R.crops[n] = { x: x0 * k, y: y0 * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
  return R.crops[n];
}
async function renderPdfPage(n, keepZoom = false) {
  const token = ++pageToken;
  const doc = R.doc;
  n = Math.max(1, Math.min(n, doc.numPages));
  R.pdfPage = n;
  if (!keepZoom) { updateFooter(); saveSoon(); }
  if (R.renderTask) { try { R.renderTask.cancel(); } catch (e) { /* yok say */ } }
  try {
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const b = settings.crop === 'true' ? await cropBox(page, n) : { x: 0, y: 0, w: v1.width, h: v1.height };
    if (token !== pageToken) return;
    const box = $('#pdfview').getBoundingClientRect();
    const fit = Math.min(box.width / b.w, box.height / b.h);
    const px = Math.min(fit * Math.min(window.devicePixelRatio || 1, 3) * (keepZoom ? Z.s : 1), 4096 / Math.max(b.w, b.h));
    const off = document.createElement('canvas');
    off.width = Math.floor(b.w * px);
    off.height = Math.floor(b.h * px);
    const ctx = off.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, off.width, off.height);
    R.renderTask = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: px, offsetX: -b.x * px, offsetY: -b.y * px }) });
    await R.renderTask.promise;
    if (token !== pageToken) return;
    if (!keepZoom) setZoom(1, 0, 0);
    const c = $('#pdfCanvas');
    c.width = off.width;
    c.height = off.height;
    c.getContext('2d').drawImage(off, 0, 0);
    c.style.width = `${Math.floor(b.w * fit)}px`;
    c.style.height = `${Math.floor(b.h * fit)}px`;
  } catch (e) {
    if (e && e.name !== 'RenderingCancelledException' && R.doc === doc) console.error(e);
  }
}
function setZoom(s, x, y) {
  const box = $('#pdfview').getBoundingClientRect(), c = $('#pdfCanvas');
  Z.s = Math.max(1, Math.min(5, s));
  const mx = Math.max(0, (c.offsetWidth * Z.s - box.width) / 2), my = Math.max(0, (c.offsetHeight * Z.s - box.height) / 2);
  Z.x = Math.max(-mx, Math.min(mx, x));
  Z.y = Math.max(-my, Math.min(my, y));
  c.style.transform = `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`;
}

/* ---------- Konum kaydetme ---------- */
function posFields() {
  const b = R.book;
  if (!b || !R.doc) return null;
  const f = { mode: R.mode, minLeft: R.minLeft, lastReadAt: Date.now() };
  if (R.mode === 'text') {
    if (!R.paras.length || R.sec < 0) return null;
    f.pos = R.anchor != null ? R.anchor : currentOffset();
    const i = paraIndexForOffset(f.pos), pr = R.paras[i];
    f.pdfPage = pr.p;
    f.progress = atBookEnd() ? 1 : f.pos / R.total;
    f.snip = snippet(i, f.pos - pr.o);
  } else {
    Object.assign(f, { pos: null, pdfPage: R.pdfPage, progress: R.pdfPage / R.doc.numPages, snip: '' });
  }
  return f;
}
async function saveNow() {
  const f = posFields();
  if (!f) return;
  const b = Object.assign(R.book, f);
  try { await idb.put('books', { ...b }); } catch (e) { console.error(e); }
}
/* Uygulama kapanırken veritabanına yazılmaz: Safari yarım kalan işlemi kilitli bırakabiliyor.
   Konum anında localStorage'a konur, sonraki açılışta kitaba işlenir. */
function saveOnExit() {
  const f = posFields();
  if (f) writeJson('last-pos', { id: R.book.id, f });
}
async function applyLastPos() {
  const j = readJson('last-pos', null);
  if (!j) return;
  const b = await idb.get('books', j.id);
  if (b && j.f.lastReadAt > (b.lastReadAt || 0)) await idb.put('books', { ...b, ...j.f });
  localStorage.removeItem('last-pos');
}
const saveSoon = debounce(saveNow, 400);

/* Kitaplıkta gösterilen "kaldığın cümle" */
function snippet(i, k) {
  while (R.paras[i] && R.paras[i].h && R.paras[i + 1]) { i++; k = 0; }
  let t = R.paras[i].t.slice(k);
  const m = k > 0 && t.match(/^[^.!?…]*[.!?…]+["”’»)]*\s+/);
  if (m && t.length - m[0].length > 40) t = t.slice(m[0].length);
  if (t.length < 40 && R.paras[i + 1] && !R.paras[i + 1].h) t = R.paras[i + 1].t;
  return t.length > 120 ? t.slice(0, 120).replace(/\s+\S*$/, '') : t.replace(/[.…]+$/, '');
}

async function closeReader() {
  stopSpeech();
  endSelection();
  countTime(0);
  if (R.book) await saveNow();
  closeSheets();
  hideMenu();
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if (R.doc) { try { R.doc.destroy(); } catch (e) { /* yok say */ } }
  pageToken++;
  Object.assign(R, { book: null, doc: null, paras: [], secs: [], sec: -1, anchor: null });
  flow.innerHTML = '';
  $('#reader').hidden = true;
  $('#library').hidden = false;
  await renderLibrary();
  if (reloadWaiting) location.reload();
}

/* ---------- Okuma süresi ---------- */
let lastTurn = 0;
const startTimer = () => { lastTurn = Date.now(); };
/* Sayfa başına en çok 3 dakika sayılır; telefon elden bırakılınca süre şişmesin */
function countTime(chars) {
  if (!lastTurn) return;
  const s = (Date.now() - lastTurn) / 1000;
  lastTurn = Date.now();
  if (s < 1) return;
  const log = readingLog(), k = dayKey();
  log[k] = Math.round((log[k] || 0) + Math.min(s, 180));
  writeJson('reading-log', log);
  if (chars > 100 && s > 5 && s < 180) {
    const v = readJson('reading-speed', { c: 0, s: 0 });
    const f = v.s > 7200 ? 0.5 : 1; // eski ölçümlerin ağırlığını azalt
    writeJson('reading-speed', { c: v.c * f + chars, s: v.s * f + s });
  }
}

/* Okurken ekran kapanmasın */
let wakeLock = null;
async function keepAwake() {
  try { if (navigator.wakeLock && R.book && !document.hidden) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* desteklenmiyor */ }
}

/* ---------- Menü ---------- */
function showMenu() {
  R.menu = true;
  $('#menuTop').hidden = false;
  $('#menuBottom').hidden = false;
  loadOutline().then(() => { if (R.menu && R.doc) updateFooter(); });
  updateFooter();
}
function hideMenu() {
  R.menu = false;
  $('#menuTop').hidden = true;
  $('#menuBottom').hidden = true;
}
async function jumpToPdfPage(n) {
  if (R.mode === 'text') { jumpTo(offsetForPdfPage(n)); return; }
  const from = { page: R.pdfPage };
  await renderPdfPage(n);
  offerBack(from);
}

/* ---------- Ayarlar paneli ---------- */
function syncSettingsUi() {
  $$('#sheetAa [data-key]').forEach((grp) => {
    const key = grp.dataset.key;
    const val = key === 'mode' ? R.mode : String(settings[key]);
    grp.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.v === val);
      b.setAttribute('aria-pressed', b.dataset.v === val);
    });
  });
  $('#fsVal').textContent = settings.size;
  $('#dimRange').value = 100 - settings.dim;
}
async function changeSetting(key, val) {
  if (key === 'mode') {
    if (val === R.mode) return;
    stopSpeech();
    const page = R.curPdfPage || 1;
    if (R.mode === 'text') R.textPos = { page, o: R.anchor }; // aynı sayfada geri dönülürse tam yere gelsin
    if (val === 'text') {
      showLoading('Açılıyor…');
      const ok = await loadText();
      hideLoading();
      if (!ok) { toast('Bu PDF’te okunabilir metin yok; sayfalar resim olarak taranmış'); return; }
    }
    await setMode(val, val === 'text' && R.textPos && R.textPos.page === page ? { o: R.textPos.o } : { page });
    saveNow();
    return;
  }
  const o = R.anchor;
  settings[key] = val;
  saveSettings();
  applySettings();
  syncSettingsUi();
  if (R.book && !['theme', 'autoDark', 'anim', 'dim'].includes(key)) relayout(o);
}
function relayout(o) {
  if (!R.book) return;
  if (R.mode === 'text' && R.paras.length) {
    if (o == null) o = R.anchor != null ? R.anchor : currentOffset();
    R.sec = -1;
    gotoOffset(o);
  } else if (R.mode === 'page' && R.doc) {
    renderPdfPage(R.pdfPage);
  }
}
