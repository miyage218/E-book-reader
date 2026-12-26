'use strict';

/* =========================================================
   Alt sayfalar ve pencereler
   ========================================================= */
let dialogDone = null;
function closeSheets() {
  $$('.sheet').forEach((s) => { s.hidden = true; });
  $('#scrim').hidden = true;
  if (dialogDone) { const d = dialogDone; dialogDone = null; d(null); }
}
function openSheet(sel) {
  closeSheets();
  $(sel).hidden = false;
  $(sel).scrollTop = 0;
  $('#scrim').hidden = false;
}
/* Metin sorar (value verilirse) ya da onay ister. Vazgeçilirse null döner. */
function ask({ title, text = '', value = null, long = false, ok = 'Kaydet', danger = false }) {
  openSheet('#sheetAsk');
  $('#askTitle').textContent = title;
  $('#askText').textContent = text;
  $('#askText').hidden = !text;
  const inp = $('#askInput'), area = $('#askArea');
  inp.hidden = value == null || long;
  area.hidden = value == null || !long;
  const field = long ? area : inp;
  if (value != null) { field.value = value; field.focus(); }
  $('#askOk').textContent = ok;
  $('#askOk').classList.toggle('danger', danger);
  return new Promise((resolve) => {
    dialogDone = resolve;
    const done = () => {
      dialogDone = null;
      closeSheets();
      resolve(value == null ? true : field.value.trim());
    };
    $('#askOk').onclick = done;
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(); };
  });
}

/* =========================================================
   Okuma günlüğü: gün -> saniye
   ========================================================= */
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const readingLog = () => readJson('reading-log', {});
function streakOf(log) {
  let n = 0;
  for (let i = (log[dayKey()] || 0) >= 60 ? 0 : 1; (log[dayKey(daysAgo(i))] || 0) >= 60; i++) n++;
  return n;
}
/* Kişisel okuma hızı; yeterli ölçüm yoksa ortalama (~220 kelime/dk) */
function charsPerMin() {
  const s = readJson('reading-speed', { c: 0, s: 0 });
  return s.s > 600 ? Math.min(3000, Math.max(400, (s.c / s.s) * 60)) : 1100;
}

/* =========================================================
   Kitaplık
   ========================================================= */
let libFilter = 'all', libQuery = '';

function bookStats(b) {
  const pct = Math.floor((b.progress || 0) * 100);
  const done = (b.progress || 0) >= 0.995;
  return { pct: done ? 100 : pct, done, started: !!b.lastReadAt, left: Math.max(0, (b.numPages || 0) - (b.pdfPage || 1)) };
}
function coverHtml(b) {
  if (b.cover) return `<div class="cover"><img src="${esc(b.cover)}" alt="" loading="lazy"></div>`;
  let h = 0;
  for (const c of b.title) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<div class="cover ph" style="--h:${h}"><span>${esc(b.title)}</span></div>`;
}
function statusText(b, st) {
  if (st.done) return 'Bitti';
  if (!st.started) return 'Yeni';
  return `%${st.pct}`;
}

async function renderLibrary() {
  const all = await idb.all('books');
  all.sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
  const empty = !all.length;
  $('#empty').hidden = !empty;
  $('#shelf').hidden = empty;

  /* Kaldığın yer */
  const last = all.find((b) => b.lastReadAt && !bookStats(b).done);
  const cont = $('#continue');
  cont.hidden = !last;
  if (last) {
    const st = bookStats(last);
    const left = last.minLeft ? `${fmtMinutes(last.minLeft)} kaldı` : `${st.left} sayfa kaldı`;
    cont.innerHTML = `
      <button class="resume" data-id="${esc(last.id)}">
        ${last.snip ? `<span class="snip">${esc(last.snip)}…</span>` : ''}
        <span class="resume-row">
          ${coverHtml(last)}
          <span class="resume-info">
            <span class="resume-title">${esc(last.title)}</span>
            <span class="resume-left">%${st.pct} okundu, ${left}</span>
          </span>
          <span class="go">${icon('play')}</span>
        </span>
        <span class="pbar"><i style="width:${st.pct}%"></i></span>
      </button>`;
  }

  /* Bu hafta */
  const log = readingLog();
  $('#week').hidden = empty;
  if (!empty) {
    const goal = settings.goal * 60;
    const today = log[dayKey()] || 0;
    const streak = streakOf(log);
    const days = [6, 5, 4, 3, 2, 1, 0].map((n) => {
      const d = daysAgo(n), s = log[dayKey(d)] || 0;
      const name = d.toLocaleDateString('tr-TR', { weekday: 'short' });
      return `<span class="day${n ? '' : ' today'}${s >= goal ? ' met' : ''}"><i><b style="height:${Math.min(100, (s / goal) * 100)}%"></b></i>${name}</span>`;
    }).join('');
    $('#week').innerHTML = `
      <span class="week-text"><b>Bugün ${Math.floor(today / 60)} dk</b><span>${today >= goal ? 'Hedefe ulaştın' : `Hedef ${settings.goal} dk`}${streak > 1 ? `, ${streak} gündür aralıksız` : ''}</span></span>
      <span class="days" aria-hidden="true">${days}</span>`;
  }

  /* Raf */
  const count = { all: all.length, reading: 0, new: 0, done: 0 };
  const kind = (b) => { const s = bookStats(b); return s.done ? 'done' : s.started ? 'reading' : 'new'; };
  all.forEach((b) => { count[kind(b)]++; });
  $$('#filters button').forEach((el) => {
    const k = el.dataset.f;
    el.classList.toggle('on', k === libFilter);
    el.setAttribute('aria-pressed', k === libFilter);
    el.querySelector('span').textContent = count[k];
  });
  const q = fold(libQuery.trim());
  const books = all.filter((b) => (libFilter === 'all' || kind(b) === libFilter) && (!q || fold(`${b.title} ${b.author || ''}`).includes(q)));
  if (settings.sort === 'title') books.sort((a, b) => a.title.localeCompare(b.title, 'tr'));
  if (settings.sort === 'added') books.sort((a, b) => b.addedAt - a.addedAt);
  if (settings.sort === 'progress') books.sort((a, b) => (b.progress || 0) - (a.progress || 0));
  $('#sortSel').value = settings.sort;
  $('#viewBtn').innerHTML = icon(settings.view === 'grid' ? 'list' : 'grid');
  $('#viewBtn').setAttribute('aria-label', settings.view === 'grid' ? 'Liste görünümü' : 'Kapak görünümü');
  const list = $('#bookList');
  list.className = settings.view === 'grid' ? 'grid' : 'rows';
  list.innerHTML = books.map((b) => {
    const st = bookStats(b);
    return `
      <li class="book${st.done ? ' done' : ''}">
        <button class="open" data-id="${esc(b.id)}">
          ${coverHtml(b)}
          <span class="info">
            <span class="title">${esc(b.title)}</span>
            ${b.author ? `<span class="author">${esc(b.author)}</span>` : ''}
            <span class="pbar"><i style="width:${st.pct}%"></i></span>
          </span>
        </button>
        <span class="under"><span>${statusText(b, st)}${settings.view === 'list' ? (b.lastReadAt ? `, ${timeAgo(b.lastReadAt)}` : `, ${b.numPages} sayfa`) : ''}</span>
          <button class="more" data-more="${esc(b.id)}" aria-label="${esc(b.title)} seçenekleri">${icon('more')}</button></span>
      </li>`;
  }).join('') || '<li class="none">Bu ölçüte uyan kitap yok.</li>';
}

/* =========================================================
   Kitap ekleme
   ========================================================= */
async function renderCover(doc) {
  try {
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 300 / vp1.width });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL('image/jpeg', 0.75);
  } catch (e) {
    return null;
  }
}
const openPdf = (data) => pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
const kindOf = (f) => (/\.epub$/i.test(f.name) || f.type === 'application/epub+zip' ? 'epub'
  : /\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? 'pdf'
    : /\.txt$/i.test(f.name) || f.type === 'text/plain' ? 'txt' : null);

let importing = false;
async function importFiles(files) {
  const list = [...files].filter(kindOf);
  if (!list.length) { toast('PDF, EPUB veya TXT dosyası seçin'); return; }
  importing = true;
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* yok say */ }

  const existing = new Set((await idb.all('books')).map((b) => b.id));
  const problems = [];
  let added = 0;
  for (const f of list) {
    const id = `${f.name}::${f.size}`;
    if (existing.has(id)) { problems.push(`“${f.name}” zaten kitaplıkta`); continue; }
    toast(`Ekleniyor: ${f.name}`, 60000);
    try {
      const kind = kindOf(f);
      const buf = await f.arrayBuffer();
      const blob = new Blob([buf], { type: f.type || 'application/octet-stream' });
      const book = {
        id, kind, title: f.name.replace(/\.(pdf|epub|txt)$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim(),
        fileName: f.name, size: f.size, addedAt: Date.now(), lastReadAt: 0, progress: 0, pdfPage: 1, pos: null, mode: null, cover: null,
      };
      if (kind === 'pdf') {
        const doc = await openPdf(new Uint8Array(buf));
        book.numPages = doc.numPages;
        book.cover = await renderCover(doc);
        try { book.author = ((await doc.getMetadata()).info.Author || '').trim().slice(0, 80); } catch (e) { /* yok say */ }
        doc.destroy();
      } else {
        const r = kind === 'epub' ? await parseEpub(buf) : parseTxt(buf);
        if (!r.pages.length) throw new Error('boş');
        book.numPages = r.pages.length;
        book.cover = r.cover || null;
        book.author = r.author || '';
        if (r.title) book.title = r.title;
        await idb.put('texts', { id, v: 2, pages: r.pages, outline: r.outline });
      }
      const pending = readJson('pending-restore', {});
      if (pending[id]) {
        Object.assign(book, pending[id]);
        delete pending[id];
        writeJson('pending-restore', pending);
      }
      await idb.put('files', { id, blob });
      await idb.put('books', book);
      existing.add(id);
      added++;
    } catch (e) {
      console.error(e);
      problems.push(e && e.name === 'QuotaExceededError' ? 'Telefonda yer kalmadı'
        : e && e.message === 'drm' ? `“${f.name}” kopya korumalı, açılamıyor`
          : `“${f.name}” açılamadı; dosya bozuk ya da şifreli olabilir`);
    }
  }
  importing = false;
  const ok = added ? (added === 1 ? 'Kitap eklendi' : `${added} kitap eklendi`) : '';
  toast([ok, ...problems].filter(Boolean).join('. '), problems.length ? 5000 : 2600);
  renderLibrary();
}

/* =========================================================
   Kitap işlemleri
   ========================================================= */
let actionBookId = null;
async function openActions(id) {
  const b = await idb.get('books', id);
  if (!b) return;
  actionBookId = id;
  const st = bookStats(b);
  $('#asTitle').textContent = b.title;
  $('#asMeta').textContent = [b.author, `${b.numPages} sayfa`, fmtBytes(b.size || 0)].filter(Boolean).join(', ');
  $('[data-act=notes]').hidden = !(b.marks || []).length;
  $('[data-act=finish]').hidden = st.done;
  openSheet('#sheetBook');
}
async function runAction(act) {
  const id = actionBookId;
  closeSheets();
  const b = id && await idb.get('books', id);
  if (!b) return;
  if (act === 'rename') {
    const name = await ask({ title: 'Kitabın adı', value: b.title });
    if (name) await idb.put('books', { ...b, title: name });
  } else if (act === 'notes') {
    shareNotes(b);
  } else if (act === 'finish') {
    await idb.put('books', { ...b, progress: 1, lastReadAt: b.lastReadAt || Date.now() });
  } else if (act === 'reset') {
    if (!await ask({ title: 'Baştan başlansın mı?', text: 'Okuma konumu silinir. Notların ve yer imlerin kalır.', ok: 'Baştan başla' })) return;
    await idb.put('books', { ...b, progress: 0, pdfPage: 1, pos: null, lastReadAt: 0, snip: '', minLeft: 0 });
  } else if (act === 'delete') {
    const n = (b.marks || []).length;
    if (!await ask({ title: 'Kitap silinsin mi?', text: `“${b.title}”${n ? ` ve içindeki ${n} vurgu/not` : ''} bu cihazdan silinir.`, ok: 'Sil', danger: true })) return;
    for (const s of ['books', 'files', 'texts']) await idb.del(s, id);
    toast('Kitap silindi');
  }
  renderLibrary();
}

/* ---- Paylaşma ---- */
async function shareOrSave(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function shareNotes(b) {
  const lines = [b.title, b.author || '', ''];
  [...(b.marks || [])].sort((x, y) => x.o - y.o).forEach((m) => {
    lines.push(`Sayfa ${m.p}`, `“${m.q}”`);
    if (m.note) lines.push(`Not: ${m.note}`);
    lines.push('');
  });
  shareOrSave(`${b.title.replace(/[\\/:*?"<>|]/g, '')} notlar.txt`, lines.join('\n'), 'text/plain');
}

/* =========================================================
   İstatistik ve yedek
   ========================================================= */
async function openStats() {
  openSheet('#sheetStats');
  const log = readingLog();
  const books = await idb.all('books');
  const sum = (n) => { let t = 0; for (let i = 0; i < n; i++) t += log[dayKey(daysAgo(i))] || 0; return t; };
  const dur = (s) => (s < 60 ? '0 dk' : fmtMinutes(s / 60));
  const rows = [
    ['Bugün', dur(sum(1))], ['Son 7 gün', dur(sum(7))], ['Son 30 gün', dur(sum(30))],
    ['Aralıksız', `${streakOf(log)} gün`], ['Biten kitap', books.filter((b) => bookStats(b).done).length],
    ['Okuma hızı', `${Math.round(charsPerMin() / 5.5)} kelime/dk`],
  ];
  $('#statRows').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  const max = Math.max(settings.goal * 60, ...Array.from({ length: 30 }, (_, i) => log[dayKey(daysAgo(i))] || 0));
  $('#month').innerHTML = Array.from({ length: 30 }, (_, i) => `<i style="height:${Math.max(3, ((log[dayKey(daysAgo(29 - i))] || 0) / max) * 100)}%"></i>`).join('');
  $('#goalVal').textContent = `${settings.goal} dk`;
  let space = '';
  try { space = `, ${fmtBytes((await navigator.storage.estimate()).usage || 0)} yer kaplıyor`; } catch (e) { /* yok say */ }
  $('#appInfo').textContent = `Sürüm ${APP_V}. ${books.length} kitap${space}.`;
}

const BACKUP_KEYS = ['title', 'author', 'progress', 'pdfPage', 'pos', 'mode', 'lastReadAt', 'marks', 'bms', 'snip', 'minLeft'];
async function exportBackup() {
  const books = {};
  for (const b of await idb.all('books')) books[b.id] = Object.fromEntries(BACKUP_KEYS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
  const data = { app: 'okuyucu', v: 1, date: new Date().toISOString(), books, log: readingLog(), speed: readJson('reading-speed', null), settings };
  shareOrSave(`okuyucu-yedek-${dayKey()}.json`, JSON.stringify(data), 'application/json');
}
async function importBackup(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch (e) { d = null; }
  if (!d || d.app !== 'okuyucu' || !d.books) { toast('Bu dosya bir Okuyucu yedeği değil'); return; }
  const pending = readJson('pending-restore', {});
  let hit = 0, wait = 0;
  for (const [id, r] of Object.entries(d.books)) {
    const rec = Object.fromEntries(BACKUP_KEYS.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
    const b = await idb.get('books', id);
    if (b) {
      const newer = (rec.lastReadAt || 0) > (b.lastReadAt || 0);
      const merge = (x = [], y = []) => [...new Map([...x, ...y].map((m) => [m.id, m])).values()];
      await idb.put('books', { ...b, ...(newer ? rec : {}), marks: merge(b.marks, rec.marks), bms: merge(b.bms, rec.bms) });
      hit++;
    } else { pending[id] = rec; wait++; }
  }
  writeJson('pending-restore', pending);
  const log = readingLog();
  for (const [k, v] of Object.entries(d.log || {})) log[k] = Math.max(log[k] || 0, +v || 0);
  writeJson('reading-log', log);
  closeSheets();
  toast(`${hit} kitabın kaydı geri yüklendi.${wait ? ` ${wait} kitabın dosyasını eklediğinde kaydı kendiliğinden gelecek.` : ''}`, 6000);
  renderLibrary();
}
