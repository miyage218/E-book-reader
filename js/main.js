'use strict';

/* =========================================================
   Kitaplık olayları
   ========================================================= */
$$('.file-books').forEach((el) => el.addEventListener('change', (e) => {
  importFiles([...e.target.files]);
  e.target.value = '';
}));
$('#library').addEventListener('click', (e) => {
  const more = e.target.closest('[data-more]');
  if (more) { openActions(more.dataset.more); return; }
  const item = e.target.closest('[data-id]');
  if (item) openBook(item.dataset.id);
});
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (b) { libFilter = b.dataset.f; renderLibrary(); }
});
$('#libSearchBtn').addEventListener('click', () => {
  const box = $('#libSearch');
  box.hidden = !box.hidden;
  if (box.hidden) { libQuery = ''; box.value = ''; renderLibrary(); } else box.focus();
});
$('#libSearch').addEventListener('input', (e) => { libQuery = e.target.value; renderLibrary(); });
$('#sortSel').addEventListener('change', (e) => { settings.sort = e.target.value; saveSettings(); renderLibrary(); });
$('#viewBtn').addEventListener('click', () => { settings.view = settings.view === 'grid' ? 'list' : 'grid'; saveSettings(); renderLibrary(); });
$('#week').addEventListener('click', openStats);
$('#statsBtn').addEventListener('click', openStats);
$('#libTheme').addEventListener('click', () => { syncSettingsUi(); openSheet('#sheetAa'); });
$('#sheetBook').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) runAction(b.dataset.act);
});
const setGoal = (d) => { settings.goal = Math.max(5, Math.min(180, settings.goal + d)); saveSettings(); $('#goalVal').textContent = `${settings.goal} dk`; renderLibrary(); };
$('#goalMinus').addEventListener('click', () => setGoal(-5));
$('#goalPlus').addEventListener('click', () => setGoal(5));
$('#backupOut').addEventListener('click', exportBackup);
$('#backupIn').addEventListener('change', (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; });
$('#scrim').addEventListener('click', closeSheets);
$('#askCancel').addEventListener('click', closeSheets);

/* =========================================================
   Okuyucuda dokunma: çevir, sürükle, uzun bas, yakınlaştır
   ========================================================= */
const tz = $('#tapzone');
const fingers = new Map();
let g = null; // süren hareket
let skipClick = false;

tz.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { tz.setPointerCapture(e.pointerId); } catch (err) { /* yok say */ }
  if (fingers.size === 2 && g) {
    clearTimeout(g.timer);
    if (g.type === 'drag') slideTo(-R.page * R.step, true);
    skipClick = true;
    if (R.mode === 'page') {
      const [a, b] = [...fingers.values()];
      g = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s: Z.s, zx: Z.x, zy: Z.y };
    } else g = { type: 'none' };
    return;
  }
  if (fingers.size > 2) return;
  skipClick = false;
  g = { type: null, x: e.clientX, y: e.clientY, zx: Z.x, zy: Z.y, time: Date.now() };
  const me = g;
  if (!sel && !R.menu) g.timer = setTimeout(() => {
    if (g === me && !g.type && startSelection(g.x, g.y)) { g.type = 'select'; skipClick = true; }
  }, 380);
});
tz.addEventListener('pointermove', (e) => {
  const f = fingers.get(e.pointerId);
  if (!f || !g) return;
  f.x = e.clientX;
  f.y = e.clientY;
  if (g.type === 'pinch' && fingers.size === 2) {
    const [a, b] = [...fingers.values()];
    const s = Math.max(1, Math.min(5, (g.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.d));
    const cx = window.innerWidth / 2, cy = window.innerHeight / 2, k = s / g.s;
    setZoom(s, (a.x + b.x) / 2 - cx - (g.mx - cx - g.zx) * k, (a.y + b.y) / 2 - cy - (g.my - cy - g.zy) * k);
    return;
  }
  if (g.type === 'select') { extendSelection(e.clientX, e.clientY); return; }
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (!g.type && Math.hypot(dx, dy) > 10) {
    clearTimeout(g.timer);
    skipClick = true;
    g.type = R.mode === 'page' && Z.s > 1 ? 'pan' : Math.abs(dx) > Math.abs(dy) && !sel ? 'drag' : 'none';
    if (g.type === 'drag' && R.menu) hideMenu();
  }
  if (g.type === 'pan') setZoom(Z.s, g.zx + dx, g.zy + dy);
  if (g.type === 'drag' && R.mode === 'text' && settings.anim === 'true') {
    const edge = (dx < 0 && R.page >= R.pages - 1) || (dx > 0 && R.page === 0);
    slideTo(-R.page * R.step + (edge ? dx * 0.25 : dx), false);
  }
});
function endPointer(e) {
  if (!fingers.delete(e.pointerId) || !g) return;
  clearTimeout(g.timer);
  if (g.type === 'pinch') { if (Z.s > 1) renderPdfPage(R.pdfPage, true); g = { type: 'none' }; return; }
  if (fingers.size) return;
  if (g.type === 'select') { if (sel) showSelBar(); }
  if (g.type === 'drag') {
    const dx = e.clientX - g.x;
    const fast = Math.abs(dx) / (Date.now() - g.time) > 0.35;
    if (e.type !== 'pointercancel' && (Math.abs(dx) > window.innerWidth * 0.22 || (fast && Math.abs(dx) > 24))) turn(dx < 0 ? 1 : -1);
    else if (R.mode === 'text') slideTo(-R.page * R.step, true);
  }
  g = null;
}
tz.addEventListener('pointerup', endPointer);
tz.addEventListener('pointercancel', endPointer);
tz.addEventListener('contextmenu', (e) => e.preventDefault());

let menuTimer = null;
tz.addEventListener('click', (e) => {
  if (skipClick) { skipClick = false; return; }
  if (!R.book) return;
  const x = e.clientX, y = e.clientY, w = window.innerWidth;
  if (R.menu) { hideMenu(); return; }
  if (sel) {
    // seçim açıkken başka sözcüğe dokunmak seçimi uzatır, boşluğa dokunmak kapatır
    const c = charAt(x, y);
    if (!sel.mark && c && c.exact) { extendSelection(x, y); showSelBar(); } else endSelection();
    return;
  }
  if (R.mode === 'text') {
    const c = (R.book.marks || []).length && charAt(x, y);
    const m = c && c.exact && markAt(c.o);
    if (m) { openMark(m); return; }
  }
  if (x > w - 64 && y < 64) { toggleBookmark(); return; }
  if (R.mode === 'page') {
    if (Z.s === 1 && x < w * 0.3) { prevPage(); return; }
    if (Z.s === 1 && x > w * 0.7) { nextPage(); return; }
    // ortaya çift dokunma yakınlaştırır
    if (menuTimer) {
      clearTimeout(menuTimer);
      menuTimer = null;
      if (Z.s > 1) setZoom(1, 0, 0);
      else { setZoom(2.2, (w / 2 - x) * 1.2, (window.innerHeight / 2 - y) * 1.2); renderPdfPage(R.pdfPage, true); }
      return;
    }
    menuTimer = setTimeout(() => { menuTimer = null; if (R.book) showMenu(); }, 260);
    return;
  }
  if (x < w * 0.3) prevPage();
  else if (x > w * 0.7) nextPage();
  else showMenu();
});

document.addEventListener('keydown', (e) => {
  if ($('#reader').hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    if (e.key === 'Escape') closeSheets();
    return;
  }
  if (e.key === 'Escape') {
    if (!$('#scrim').hidden) closeSheets(); else if (sel) endSelection(); else history.back();
  } else if (!$('#scrim').hidden || !R.book || e.target.closest('button')) { /* düğme kendi işini yapsın */ }
  else if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); nextPage(); }
  else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); prevPage(); }
});

$('#btnBack').addEventListener('click', () => history.back());
$('#btnMark').addEventListener('click', toggleBookmark);
$('#btnSearch').addEventListener('click', openSearch);
$('#btnToc').addEventListener('click', () => openToc());
$('#btnSpeak').addEventListener('click', () => startSpeech());
$('#btnAa').addEventListener('click', () => { hideMenu(); syncSettingsUi(); openSheet('#sheetAa'); });
$('#tocTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) openToc(b.dataset.tab); });
$('#tocList').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) goFromList(b); });
$('#searchInput').addEventListener('input', debounce(runSearch, 200));
$('#searchList').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) goSearchHit(b); });
$('#selBar').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) selAction(b); });
$('#backPill').addEventListener('click', () => {
  $('#backPill').hidden = true;
  if (!R.back) return;
  if (R.mode === 'text' && R.back.o != null) gotoOffset(R.back.o);
  else if (R.mode === 'text') gotoOffset(offsetForPdfPage(R.back.page));
  else renderPdfPage(R.back.page);
});
$('#spPlay').addEventListener('click', toggleSpeech);
$('#spPrev').addEventListener('click', () => skipSentence(-1));
$('#spNext').addEventListener('click', () => skipSentence(1));
$('#spRate').addEventListener('click', cycleRate);
$('#spStop').addEventListener('click', stopSpeech);

const slider = $('#slider');
slider.addEventListener('input', () => {
  R.sliding = true;
  const n = +slider.value;
  $('#sliderLabel').innerHTML = `<b>${esc(chapterAtPage(n))}</b><span>${n}. sayfa</span>`;
});
slider.addEventListener('change', () => { R.sliding = false; jumpToPdfPage(+slider.value); });
function chapterAtPage(n) {
  let name = '';
  for (const it of R.outline || []) if (it.page && it.page <= n) name = it.title;
  return name || R.book.title;
}

$('#sheetAa').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) changeSetting(b.closest('[data-key]').dataset.key, b.dataset.v);
});
$('#fsMinus').addEventListener('click', () => changeSetting('size', Math.max(13, settings.size - 1)));
$('#fsPlus').addEventListener('click', () => changeSetting('size', Math.min(34, settings.size + 1)));
$('#dimRange').addEventListener('input', (e) => changeSetting('dim', 100 - e.target.value));

// Geri tuşu (Android) / tarayıcı geri
window.addEventListener('popstate', () => {
  if ($('#reader').hidden) return;
  if (!$('#scrim').hidden || sel) {
    closeSheets();
    endSelection();
    if (R.book) history.pushState({ reader: R.book.id }, '', '#oku');
    return;
  }
  closeReader();
});

// Ekran döndürme / boyut değişimi
let lastSize = `${window.innerWidth}x${window.innerHeight}`;
window.addEventListener('resize', debounce(() => {
  const size = `${window.innerWidth}x${window.innerHeight}`;
  // klavye açılınca yeniden dizme
  if (size === lastSize || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  lastSize = size;
  applySettings();
  endSelection();
  relayout(R.anchor);
}, 250));
// Yazı tipi geç yüklenirse sayfaları yeniden hesapla
document.fonts.addEventListener('loadingdone', () => { if (R.mode === 'text' && R.sec >= 0) relayout(R.anchor); });
darkQuery.addEventListener('change', applySettings);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { countTime(0); lastTurn = 0; saveOnExit(); return; }
  if (R.book) { startTimer(); keepAwake(); }
  if (swReg) swReg.update().catch(() => {});
});
window.addEventListener('pagehide', saveOnExit);

/* =========================================================
   Başlangıç ve otomatik güncelleme
   ========================================================= */
applySettings();
syncSettingsUi();
if (location.hash === '#oku') history.replaceState(null, '', location.pathname);
(async () => {
  const slow = setTimeout(() => { $('#stuck').hidden = false; }, 4000);
  try {
    await applyLastPos();
    await renderLibrary();
    $('#stuck').hidden = true;
  } catch (e) {
    console.error(e);
    $('#stuck').hidden = false;
  }
  clearTimeout(slow);
})();

let swReg = null;
var reloadWaiting = false; // yeni sürüm indi; kitap kapanınca yenilenecek
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (!e.data || !e.data.version || e.data.version === APP_V) return;
    if (R.book || importing || !$('#scrim').hidden) reloadWaiting = true;
    else location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((r) => { swReg = r; }).catch(() => {});
}
