'use strict';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* =========================================================
   Depolama (IndexedDB)
   books : kitap bilgisi + okuma konumu
   files : PDF dosyasının kendisi
   texts : PDF'ten çıkarılmış metin (bir kez hesaplanır)
   ========================================================= */
let dbPromise;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('kindle-reader', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ['books', 'files', 'texts']) {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function tx(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    const req = fn(t.objectStore(store));
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const idb = {
  get: (s, k) => tx(s, 'readonly', (st) => st.get(k)),
  all: (s) => tx(s, 'readonly', (st) => st.getAll()),
  put: (s, v) => tx(s, 'readwrite', (st) => st.put(v)),
  del: (s, k) => tx(s, 'readwrite', (st) => st.delete(k)),
};

/* =========================================================
   Ayarlar
   ========================================================= */
const APP_V = '2.0.0'; // sw.js ve index.html içindeki ?v= ile aynı olmalı
const DEFAULTS = {
  font: 'literata', size: 19, lh: '1.6', margin: 'md', theme: 'paper', justify: 'true',
  autoDark: 'false', dim: 0, anim: 'true', crop: 'false', goal: 20, view: 'grid', sort: 'recent', rate: 1,
};
const FONTS = {
  atkinson: "'Atkinson Hyperlegible', system-ui, sans-serif",
  literata: "'Literata', Georgia, serif",
  georgia: "Georgia, 'Times New Roman', serif",
  sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};
const MARGINS = { sm: 16, md: 28, lg: 44 };
const THEME_COLORS = { white: '#ffffff', paper: '#f4f1ea', sepia: '#f2e8d3', gray: '#d9dcd9', dark: '#17191a', black: '#000000' };

let settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('reader-settings') || '{}')); } catch (e) { /* yok say */ }
function saveSettings() {
  try { localStorage.setItem('reader-settings', JSON.stringify(settings)); } catch (e) { /* yok say */ }
}
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function activeTheme() {
  const isDark = settings.theme === 'dark' || settings.theme === 'black';
  return settings.autoDark === 'true' && darkQuery.matches && !isDark ? 'dark' : settings.theme;
}
/* Geniş ekranda satırlar çok uzamasın diye kenar boşluğu büyür */
function marginPx() {
  return Math.max(MARGINS[settings.margin] || 28, Math.round((window.innerWidth - 700) / 2));
}
function applySettings() {
  const root = document.documentElement;
  const theme = activeTheme();
  root.dataset.theme = theme;
  root.style.setProperty('--rfont', FONTS[settings.font] || FONTS.literata);
  root.style.setProperty('--rsize', settings.size + 'px');
  root.style.setProperty('--rlh', settings.lh);
  root.style.setProperty('--m', marginPx() + 'px');
  $('#flow').classList.toggle('justify', settings.justify === 'true');
  $('#dim').style.opacity = settings.dim / 100;
  $('meta[name=theme-color]').setAttribute('content', THEME_COLORS[theme]);
}

/* =========================================================
   Yardımcılar
   ========================================================= */
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function fmtMinutes(min) {
  min = Math.max(1, Math.round(min));
  if (min < 60) return `${min} dk`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} sa ${m} dk` : `${h} sa`;
}
function timeAgo(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'az önce';
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} saat önce`;
  if (s < 86400 * 2) return 'dün';
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} gün önce`;
  return new Date(ts).toLocaleDateString('tr-TR');
}
function fmtBytes(b) {
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* yer yok */ } };
/* Aramada büyük/küçük harf ve Türkçe harf farkını yok sayar; uzunluğu değiştirmez */
const FOLD = { ı: 'i', ç: 'c', ğ: 'g', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const fold = (s) => s.replace(/[İI]/g, 'i').toLowerCase().replace(/[ıçğöşüâîû]/g, (c) => FOLD[c]);
const icon = (n) => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
