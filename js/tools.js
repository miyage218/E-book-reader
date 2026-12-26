'use strict';

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* =========================================================
   Yer imleri
   ========================================================= */
function bookmarkHere() {
  const list = (R.book && R.book.bms) || [];
  if (R.mode === 'page') return list.find((m) => m.p === R.pdfPage);
  const next = R.page < R.pages - 1 ? nextPageOffset() : (R.secs[R.sec + 1] ? R.paras[R.secs[R.sec + 1].start].o : R.total);
  return list.find((m) => (m.o != null ? m.o >= R.offset && m.o < next : m.p === pageOfOffset(R.offset)));
}
/* Bir sonraki ekranın ilk karakteri */
function nextPageOffset() {
  R.page++;
  const o = currentOffset();
  R.page--;
  return o;
}
function toggleBookmark() {
  const b = R.book;
  const here = bookmarkHere();
  if (here) b.bms = b.bms.filter((m) => m !== here);
  else {
    const text = R.mode === 'text';
    const i = text ? paraIndexForOffset(R.offset) : 0;
    b.bms = [...(b.bms || []), {
      id: newId(), o: text ? R.offset : null, p: R.curPdfPage, t: Date.now(), q: text ? snippet(i, R.offset - R.paras[i].o) : '',
    }];
  }
  updateFooter();
  saveNow();
  toast(here ? 'Yer imi kaldırıldı' : 'Yer imi eklendi', 1400);
}

/* =========================================================
   Metin seçme, vurgu ve not
   Uzun basınca sözcük seçilir; sürükleyince ya da başka sözcüğe dokununca uzar.
   ========================================================= */
let sel = null; // { a0, a1, a, b, mark }
function wordAt(o) {
  const pr = R.paras[paraIndexForOffset(o)];
  const isWord = (c) => c && /[\p{L}\p{N}'’\-]/u.test(c);
  let a = o - pr.o, b = a + 1;
  while (isWord(pr.t[a]) && isWord(pr.t[a - 1])) a--;
  while (isWord(pr.t[b - 1]) && isWord(pr.t[b])) b++;
  return [pr.o + a, pr.o + b];
}
function startSelection(x, y) {
  if (R.mode !== 'text') return false;
  const c = charAt(x, y);
  if (!c) return false;
  stopSpeech();
  const [a, b] = wordAt(c.o);
  sel = { a0: a, a1: b, a, b, mark: null };
  $('#selBar').hidden = true;
  setFlash({ a, b });
  if (navigator.vibrate) navigator.vibrate(8);
  return true;
}
function extendSelection(x, y) {
  const c = sel && charAt(x, y);
  if (!c) return;
  const [a, b] = wordAt(c.o);
  const na = Math.min(sel.a0, a), nb = Math.max(sel.a1, b);
  if (na === sel.a && nb === sel.b) return;
  sel.a = na;
  sel.b = nb;
  setFlash({ a: na, b: nb });
}
function selectedText() {
  let out = '';
  for (let i = paraIndexForOffset(sel.a); i < R.paras.length && R.paras[i].o < sel.b; i++) {
    const p = R.paras[i];
    out += (out ? '\n' : '') + p.t.slice(Math.max(0, sel.a - p.o), sel.b - p.o);
  }
  return out;
}
/* Seçim çubuğunu metnin üstüne, yer yoksa altına koyar */
function showSelBar() {
  const bar = $('#selBar');
  bar.hidden = false;
  delete bar.dataset.sure;
  bar.classList.toggle('has-mark', !!sel.mark);
  $$('#selBar [data-c]').forEach((el) => el.classList.toggle('on', !!sel.mark && el.dataset.c === sel.mark.c));
  const note = $('#selNote');
  note.hidden = !(sel.mark && sel.mark.note);
  note.textContent = sel.mark ? sel.mark.note || '' : '';
  const rectOf = (o) => { const i = paraIndexForOffset(o), el = paraEl(i); return el && charRect(el, o - R.paras[i].o); };
  const r1 = rectOf(sel.a), r2 = rectOf(sel.b - 1) || r1;
  const h = bar.offsetHeight;
  const top = r1 && colOf(r1) === R.page ? r1.top : 0;
  const bottom = r2 && colOf(r2) === R.page ? r2.bottom : window.innerHeight / 2;
  let y = top - h - 12;
  if (y < 50) y = bottom + 12;
  bar.style.top = `${Math.max(50, Math.min(y, window.innerHeight - h - 50))}px`;
}
function endSelection() {
  if (!sel) return;
  sel = null;
  $('#selBar').hidden = true;
  setFlash(null);
}
function markAt(o) {
  return (R.book.marks || []).find((m) => o >= m.o && o < m.e);
}
function openMark(m) {
  sel = { a0: m.o, a1: m.e, a: m.o, b: m.e, mark: m };
  showSelBar();
}
function saveMark(c) {
  const b = R.book;
  if (sel.mark) {
    sel.mark.c = c;
    repaint(sel.a, sel.b);
  } else {
    const { a, b: e } = sel;
    const overlap = (b.marks || []).filter((m) => m.o < e && m.e > a);
    const note = overlap.map((m) => m.note).filter(Boolean).join('\n');
    const m = { id: newId(), o: a, e, c, note, q: selectedText(), p: pageOfOffset(a), t: Date.now() };
    b.marks = [...(b.marks || []).filter((x) => !overlap.includes(x)), m];
    sel.mark = m;
    overlap.forEach((x) => repaint(x.o, x.e));
    setFlash(null);
    repaint(a, e);
  }
  saveNow();
  return sel.mark;
}
async function selAction(el) {
  if (!sel) return;
  if (el.dataset.c) { saveMark(el.dataset.c); endSelection(); return; }
  const act = el.dataset.s, text = selectedText();
  if (act === 'note') {
    const m = sel.mark || saveMark('y');
    endSelection();
    const note = await ask({ title: 'Not', value: m.note || '', long: true });
    if (note != null) { m.note = note; repaint(m.o, m.e); saveNow(); }
  } else if (act === 'copy') {
    endSelection();
    try { await navigator.clipboard.writeText(text); toast('Kopyalandı'); } catch (e) { toast('Kopyalanamadı'); }
  } else if (act === 'translate') {
    endSelection();
    window.open(`https://translate.google.com/?sl=auto&tl=${isTurkish() ? 'en' : 'tr'}&op=translate&text=${encodeURIComponent(text.slice(0, 1500))}`, '_blank', 'noopener');
  } else if (act === 'speak') {
    const o = sel.a;
    endSelection();
    startSpeech(o);
  } else if (act === 'remove') {
    const m = sel.mark;
    if (m.note && !$('#selBar').dataset.sure) {
      $('#selBar').dataset.sure = '1';
      toast('Bu vurguda not var. Silmek için bir kez daha dokun.');
      return;
    }
    R.book.marks = R.book.marks.filter((x) => x !== m);
    endSelection();
    repaint(m.o, m.e);
    saveNow();
  } else endSelection();
}

/* =========================================================
   İçindekiler, yer imleri, notlar
   ========================================================= */
async function loadOutline() {
  if (R.outline) return R.outline;
  const doc = R.doc, out = [];
  if (!R.textOnly) {
    try {
      const walk = async (items, depth) => {
        for (const it of items || []) {
          let page = null;
          try {
            let dest = it.dest;
            if (typeof dest === 'string') dest = await doc.getDestination(dest);
            if (Array.isArray(dest) && dest[0]) page = typeof dest[0] === 'number' ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1;
          } catch (e) { /* yok say */ }
          out.push({ title: it.title, page, depth });
          if (depth < 2) await walk(it.items, depth + 1);
        }
      };
      await walk(await doc.getOutline(), 0);
    } catch (e) { /* yok say */ }
  }
  if (R.doc === doc) R.outline = out;
  return out;
}

let tocTab = 'toc';
async function openToc(tab = tocTab) {
  tocTab = tab;
  hideMenu();
  if ($('#sheetToc').hidden) openSheet('#sheetToc');
  $$('#tocTabs button').forEach((b) => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
  const list = $('#tocList');
  const none = (t) => { list.innerHTML = `<li class="none">${t}</li>`; };
  if (tab === 'toc') {
    none('Yükleniyor…');
    let items = await loadOutline();
    if (tocTab !== 'toc' || !R.book) return;
    // kitapta içindekiler yoksa algılanan başlıkları kullan
    if (!items.length) items = R.paras.filter((p) => p.h).slice(0, 300).map((p) => ({ title: p.t, page: p.p, o: p.o, depth: 0 }));
    if (!items.length) { none('Bu kitapta içindekiler bilgisi yok. Menüdeki kaydırıcıyla istediğin sayfaya gidebilirsin.'); return; }
    let cur = -1;
    items.forEach((it, i) => { if (it.page && it.page <= R.curPdfPage) cur = i; });
    list.innerHTML = items.map((it, i) => `
      <li><button class="${i === cur ? 'cur' : ''}" data-page="${it.page || ''}" ${it.o != null ? `data-o="${it.o}"` : ''} style="padding-left:${it.depth * 16}px">
        <span>${esc(it.title)}</span><span class="pg">${it.page || ''}</span></button></li>`).join('');
    const el = list.querySelector('.cur');
    if (el) el.scrollIntoView({ block: 'center' });
  } else if (tab === 'bms') {
    const items = [...(R.book.bms || [])].sort((a, b) => a.p - b.p || (a.o || 0) - (b.o || 0));
    if (!items.length) { none('Henüz yer imi yok. Okurken menüdeki yer imi düğmesine dokun.'); return; }
    list.innerHTML = items.map((m) => `
      <li><button data-page="${m.p}" ${m.o != null ? `data-o="${m.o}"` : ''}><span>${esc(m.q || `${m.p}. sayfa`)}</span><span class="pg">${m.p}</span></button></li>`).join('');
  } else {
    const items = [...(R.book.marks || [])].sort((a, b) => a.o - b.o);
    if (!items.length) { none('Henüz vurgu ya da not yok. Metinde bir sözcüğe uzun bas, sürükleyerek seç.'); return; }
    list.innerHTML = items.map((m) => `
      <li><button data-page="${m.p}" data-o="${m.o}"><span><q class="hl-${esc(m.c)}">${esc(m.q.length > 220 ? `${m.q.slice(0, 220)}…` : m.q)}</q>${m.note ? `<em>${esc(m.note)}</em>` : ''}</span><span class="pg">${m.p}</span></button></li>`).join('')
      + '<li><button class="share" data-share>Notları paylaş</button></li>';
  }
}
function goFromList(el) {
  if (el.dataset.share != null) { shareNotes(R.book); return; }
  if (!el.dataset.page) return;
  closeSheets();
  if (R.mode === 'text' && el.dataset.o) jumpTo(+el.dataset.o);
  else jumpToPdfPage(+el.dataset.page);
}

/* =========================================================
   Kitapta arama
   ========================================================= */
let foldCache = { id: null, list: [] };
async function openSearch() {
  hideMenu();
  openSheet('#sheetSearch');
  $('#searchInput').focus();
  if (!R.paras.length) {
    const ok = await loadText();
    hideLoading();
    if (!ok) $('#searchList').innerHTML = '<li class="none">Bu PDF taranmış; içinde arama yapılamıyor.</li>';
  }
}
function runSearch() {
  const q = fold($('#searchInput').value.trim());
  const list = $('#searchList');
  if (q.length < 2 || !R.paras.length) { list.innerHTML = ''; return; }
  if (foldCache.id !== R.book.id) foldCache = { id: R.book.id, list: R.paras.map((p) => fold(p.t)) };
  const hits = [];
  let total = 0;
  foldCache.list.forEach((t, i) => {
    for (let k = t.indexOf(q); k >= 0; k = t.indexOf(q, k + q.length)) {
      total++;
      if (hits.length < 200) hits.push({ i, k });
    }
  });
  if (!total) { list.innerHTML = '<li class="none">Sonuç yok. Daha kısa bir sözcük dene.</li>'; return; }
  list.innerHTML = `<li class="none">${total > 200 ? `${total} sonuç var, ilk 200 gösteriliyor` : `${total} sonuç`}</li>` + hits.map(({ i, k }) => {
    const p = R.paras[i];
    const a = Math.max(0, k - 45);
    return `<li><button data-page="${p.p}" data-o="${p.o + k}" data-len="${q.length}"><span>${a ? '…' : ''}${esc(p.t.slice(a, k))}<mark>${esc(p.t.slice(k, k + q.length))}</mark>${esc(p.t.slice(k + q.length, k + q.length + 70))}</span><span class="pg">${p.p}</span></button></li>`;
  }).join('');
}
function goSearchHit(el) {
  $('#searchInput').blur();
  goFromList(el);
  if (R.mode !== 'text') return;
  const a = +el.dataset.o;
  setFlash({ a, b: a + +el.dataset.len });
  setTimeout(() => { if (R.flash && R.flash.a === a && !sel) setFlash(null); }, 3000);
}

/* =========================================================
   Sesli okuma
   ========================================================= */
const T = { on: false, paused: false, token: 0, a: 0, b: 0 };
function isTurkish() {
  if (R.book.tr == null) {
    const s = R.paras.slice(0, 400).map((p) => p.t).join(' ');
    R.book.tr = (s.match(/[ığşİĞŞ]/g) || []).length > s.length * 0.005;
  }
  return R.book.tr;
}
/* o konumundan başlayan cümlenin sınırları; paragraf dışına taşmaz */
function sentenceAt(o) {
  const p = R.paras[paraIndexForOffset(o)];
  let a = Math.min(o - p.o, p.t.length);
  while (a < p.t.length && /\s/.test(p.t[a])) a++;
  if (a >= p.t.length) return null;
  const m = p.t.slice(a).match(/^[\s\S]{1,280}?[.!?…]+["”’»)]*(?=\s|$)/) || p.t.slice(a).match(/^[\s\S]{1,280}(?=\s|$)/);
  const len = m ? m[0].length : Math.min(280, p.t.length - a);
  return { a: p.o + a, b: p.o + a + len, t: p.t.slice(a, a + len) };
}
async function startSpeech(o) {
  if (!('speechSynthesis' in window)) { toast('Bu tarayıcı sesli okumayı desteklemiyor'); return; }
  if (R.mode !== 'text') {
    if (!R.paras.length) { toast('Sesli okuma için önce Aa menüsünden Metin görünümüne geç'); return; }
    await setMode('text', { page: R.pdfPage });
  }
  hideMenu();
  T.on = true;
  $('#speech').hidden = false;
  speak(o == null ? R.offset : o);
}
function speak(o) {
  const token = ++T.token;
  speechSynthesis.cancel();
  let s = null;
  while (o < R.total && !(s = sentenceAt(o))) {
    const i = paraIndexForOffset(o) + 1;
    if (i >= R.paras.length) break;
    o = R.paras[i].o;
  }
  if (!s) { stopSpeech(); toast('Kitabın sonuna geldin'); return; }
  T.a = s.a;
  T.b = s.b;
  T.paused = false;
  syncSpeech();
  // cümle başka sayfadaysa oraya geç
  const i = paraIndexForOffset(s.a);
  const el = secForPara(i) === R.sec ? paraEl(i) : null;
  const rc = el && charRect(el, s.a - R.paras[i].o);
  if (!rc || colOf(rc) !== R.page) { countTime(0); gotoOffset(s.a); }
  setFlash({ a: s.a, b: s.b });
  const u = new SpeechSynthesisUtterance(s.t);
  u.lang = isTurkish() ? 'tr-TR' : 'en-US';
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').startsWith(u.lang.slice(0, 2)));
  if (voice) u.voice = voice;
  u.rate = settings.rate;
  u.onend = () => { if (token === T.token && T.on && !T.paused) speak(s.b); };
  u.onerror = (e) => {
    if (token !== T.token || e.error === 'interrupted' || e.error === 'canceled') return;
    stopSpeech();
    toast('Ses başlatılamadı. Telefonun ayarlarından Türkçe ses yükleyip yeniden dene.', 4500);
  };
  speechSynthesis.speak(u);
}
function toggleSpeech() {
  if (T.paused) { speak(T.a); return; }
  T.paused = true;
  T.token++;
  speechSynthesis.cancel();
  syncSpeech();
}
function skipSentence(dir) {
  if (dir > 0) { speak(T.b); return; }
  const i = paraIndexForOffset(T.a), p = R.paras[i];
  let start = p.o, prev = null;
  if (T.a === p.o && i > 0) { start = R.paras[i - 1].o; }
  for (let s = sentenceAt(start); s && s.a < T.a; s = sentenceAt(s.b)) { prev = s.a; if (s.b >= T.a) break; }
  speak(prev == null ? start : prev);
}
function stopSpeech() {
  if (!T.on) return;
  T.on = false;
  T.token++;
  speechSynthesis.cancel();
  $('#speech').hidden = true;
  if (R.book && !sel) setFlash(null);
}
function syncSpeech() {
  $('#spPlay').innerHTML = icon(T.paused ? 'play' : 'pause');
  $('#spPlay').setAttribute('aria-label', T.paused ? 'Devam et' : 'Duraklat');
  $('#spRate').textContent = `${String(settings.rate).replace('.', ',')}×`;
}
function cycleRate() {
  const rates = [0.8, 1, 1.2, 1.4, 1.7];
  settings.rate = rates[(rates.indexOf(settings.rate) + 1) % rates.length];
  saveSettings();
  if (T.paused) syncSpeech(); else speak(T.a);
}
