# Okuyucu

Telefonda kullanılmak üzere tasarlanmış PDF, EPUB ve TXT okuyucu (HTML / PWA).
Tamamen tarayıcıda çalışır; kitaplar hiçbir sunucuya gönderilmez.

## Özellikler
- **Kitaplık:** kaldığın cümle, haftalık okuma süresi ve günlük hedef, arama, filtre, sıralama, kapak/liste görünümü.
- **Okuma:** Metin görünümü (yazı tipi, boyut, aralık, 6 tema, parlaklık) ve Orijinal sayfa görünümü (yakınlaştırma, boş kenarları kırpma).
- **Vurgu ve not:** sözcüğe uzun bas, sürükle; renk seç, not yaz, kopyala, çevir. "Çevir" seçilen metni Google Çeviri'de açar.
- **Yer imi, içindekiler, kitapta arama** ve atlamadan sonra eski sayfaya dönüş.
- **Sesli okuma:** cümleyi işaretler, sayfayı kendi çevirir.
- **Yedek:** konum, not ve yer imleri tek dosyada (kitap dosyaları hariç).
- Çevrimdışı çalışır, yeni sürümü kendiliğinden alır.

## Veriler
Kitaplar IndexedDB'de (`kindle-reader`, sürüm 1), ayarlar ve okuma günlüğü localStorage'da durur.
Bu adları, veritabanı sürümünü ve kitap kimliğini (`dosyaadı::boyut`) değiştirmeyin; kullanıcıların kitapları kaybolur.
Sayfa kapanırken IndexedDB'ye yazmayın; Safari veritabanını kilitleyebiliyor (bkz. `saveOnExit`).

## Yeni sürüm yayınlama
`master` dalına gönderilen her değişiklik GitHub Pages'te yayınlanır. Önce sürüm numarasını üç yerde birlikte artırın:
`sw.js` (`VERSION`), `js/core.js` (`APP_V`), `index.html` (`?v=`). Artırılmazsa telefonlardaki kopya eski kalır.

## Dosyalar
`js/core.js` depolama ve ayarlar, `extract.js` PDF/EPUB/TXT metni, `library.js` kitaplık, `reader.js` okuyucu,
`tools.js` not/arama/sesli okuma, `main.js` olaylar. Deneme: `python3 -m http.server`.

PDF işleme: [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0). Yazı tipleri: Literata (OFL), Atkinson Hyperlegible.
