# Bilgin 4I-E4A — Etkileşimli rapor kompozisyonu ve gelişmiş Stüdyo deneyimi kabul kaydı (12.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Ham model
> yanıtı, ekran görüntüleri, indirilen Word belgeleri, PDF çizimleri, köprü defteri ve geçici günlükler depoya
> konmadı; depo dışındaki sentetik kabul dizininde tutuldu. Bu kayıt mühendislik kabulüdür; kurum içi model
> nitelendirmesi, Microsoft Word kabulü, ekran okuyucu kabulü ya da üretim kabulü **DEĞİLDİR**.

| Alan | Değer |
| --- | --- |
| Taban | `origin/main` @ `05e4f2e` (PR #141, 4I-E3B/C birleştirmesi) |
| Ortam | Linux kapsayıcı, Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi; gerçek SQL Server kullanılmadı |
| Tarayıcı | Playwright 1.63.0, kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2.7.2 (DOCX → PDF → sayfa görüntüleri); her sayfa görsel incelendi |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü; tek koşu, köprü tarafından reddedildi (aşağıda) |

**Durumlar ayrı tutulur.** Uygulandı: evet. Sınandı: aşağıdaki katmanlarda. Birleştirildi: hayır (PR açık).
Dış nitelendirme: yapılmadı. Üretim kabulü: yapılmadı.

## 14.12.2026 — Düzenleme ve kayıt geçişlerinin doğrulanması

`31211b4e` üzerine uygulanan düzeltme Linux kapsayıcıda Node.js 24.24.0 ile sınandı.
Üretim derlemesi, bellek içi SQL Server ikizi, Playwright 1.62.1 ve harici Chromium 158 kullanıldı.
Canlı model çağrısı yapılmadı.

- Odaklı 670 sınamanın tamamı geçti. `npm test -- --test-concurrency=4 --test-reporter=spec`
  ile 8.758/8.758 sınama geçti. Atlanan sınama yoktu. Geçici dizin ext4 üzerindeydi.
  `npm run lint`, `npm run build` ve `git diff --check` başarılıydı.
- Düzenleyici sınamalarında tam ve kısmi liste dönüşümü, boş paragraf çevresinde taşıma, başlığı
  geri ekleme, gövdesiz zorunlu bölümde kayıt bekletme ve son not kimliğiyle geri alma doğrulandı.
  Sentetik şablonda iki bölüm başlığı arasındaki yer işaretini tersine çevirecek kayıt sürümü değiştirmedi.
- Tarayıcıda `kompozisyon` 12/12 geçti. 50 görevli haftalık rapor, eklenmemiş nottan vazgeçmeyi
  iptal etme, masaüstü klavyesi, 320 ve 390 pikselde dokunma, yeniden açma, inceleme, onay ve
  dışa aktarma sınandı. İndirilen 12 DOCX paketinin bütünlük denetimi ve XML ayrıştırması geçti.
- Açık bileşen yerleşimi olmayan dört sentetik raporun Word çıktıları `05e4f2ef` ile karşılaştırıldı.
  V1, V2 ve iki V3 örneğinin her birinde SHA-256 özeti tabandaki eşine özdeşti.
  Her örnekte yalnız üretim sırasında tek benzetim çağrısı yapıldı.

## 14.12.2026 — Kararlılık doğrulaması

Aşağıdaki sonuçlar `5b009b87` üzerine uygulanan düzeltmeye aittir. Diğer bölümlerdeki süreler, araç
sürümleri ve canlı koşu 12 Aralık kaydıdır. Bu doğrulamada yeni canlı model çağrısı yapılmadı.

- Dört hedef dosyada 265/265, mimari ve kabul sözleşmelerinde 83/83 sınama geçti. İlk tam koşuda
  iki ACL sınaması `/tmp` üzerinde desteklenmeyen dosya sistemi işlemi nedeniyle kaldı. İkisi de
  `05e4f2e` üzerinde yeniden üretildi. `TMPDIR`, `TMP` ve `TEMP` ext4 dizinine yönlendirilince
  `npm test -- --test-concurrency=4 --test-reporter=spec` ile **8.749/8.749** geçti.
  `npm run lint`, `npm run build` ve `git diff --check` başarılıydı.
- Zorunlu bölüm geçici olarak boşken kayıt bekler. Notlar, karakter bütçesi ve kaynak sahipliği korunur.
  İki başlığı bitişik bırakacak silme ve notun geri alınmasına kimlik kalmayan boşaltma önceden durdurulur.
- Örtük düzen özgün bileşenleri kullanır. Açık boş dizi, özgün bileşenlerin gösterilmemesi gerektiğinde korunur.
  Ters dönüşüm yeni kimlik alır. Kaldırılan özgün bileşen kendi bölümüne yeniden eklenirse özgün kimliğiyle döner.
- Linux kapsayıcıda Node.js 24.24.0, üretim derlemesi, bellek içi veri ikizi, Playwright 1.62.1 ve harici
  Chromium 158 ile `kompozisyon` 12/12, `bilesen` 13/13, `yapi` 19/19, `sunum` 16/16 ve
  `davranislar` içindeki `rapor-studyosu` seçimi 8/8 geçti. Geniş açık tema ve 320 piksel koyu tema
  görüntüleri incelendi. Yolculuk klavye ve işaretçi kullanıyor. 1366 pikselde çekmece Escape ile
  kapatılınca odak ve bir sonraki eklemenin hedef bölümü doğrulandı. Son iki kompozisyon koşusunda
  12 belgenin 10'u bayt düzeyinde aynıydı. İkisinde yalnızca `docProps/custom.xml` içindeki
  `BilginTaslakSurumu` değişti. Belge gövdeleri ve grafikler 12 örnekte de aynı kaldı.
- 50 görevli haftalık senaryoda bölümün tamamını silip geri alma adımı eklenerek amiral koşusu tekrarlandı.
  İki koşunun DOCX çıktısı aynıydı. Kayıt ve yeniden açılışta ölçü kimlikleri, etiketler, değerler ve
  düzenlenen yönetici notu sınandı. Word paketinde grafik etiketleri ve değerleri (15, 29), notun son metni,
  sıralama ve listenin yalnız Öncelikler bölümünde bulunması doğrulandı. Kısmi kapsam uyarısı diğer 11
  kompozisyon belgesinin kaynak notlarında görüldü. Tam kapsamlı haftalık belgede bu uyarı beklenmiyor.
- Haftalık DOCX LibreOfficeDev 26.8 ile dokuz sayfa olarak çizildi. Sayfa görüntüleri ve metin çıktısında
  beş şekil, üç tablo ve 50 görevlik ek incelendi. Ayrıca aynı sentetik varsayılan düzen örneği
  `05e4f2e` ve düzeltilmiş kodla ayrı ayrı üretildi. İki DOCX'in SHA-256 özeti
  `3ededf9c20258ce75673936263fcccfcf40f95649ebed541bd87f13440a31296` oldu.

## Uygulanan davranış (özet)

İlke: **Bilgin anlar, sunucu doğrular, yönetici karar verir, belge üreticisi sunar.** Ayrıntı yol haritası §13.3'tedir.

- **Tek yetkili gösterim.** Yönetici düzeni, Stüdyo'nun kaydettiği zengin metin belgesinde (`4i-zengin-metin-1`)
  bölüm başına isteğe bağlı `bilesenler` dizisidir: `{ kimlik, konum, kaynak, baslik, cizim }`. `konum` bileşenden
  önceki kanonik blok sayısıdır, liste koşusunu bölemez. Alan yoksa E3B/C varsayılan düzeni geçerlidir. Yeni
  yapılandırma, kompozisyon ya da zengin metin sürümü açılmadı.
- **Kaynaklar.** `taslak` (doğrulanmış taslak bileşeni), `olcu` (yetkili ölçü kataloğundaki E/F göndergeleri; değer
  sunucuda çözülür), `yonetici` (yalnızca vurgu kutusu; kanıt göstermez, Word'de "(Yönetici notu)"). İstemci sayı
  göndermez; sunucu her kayıtta bileşeni yeniden kurar ve E3 sözleşmesi, bölüm izni ve kapasiteyle doğrular. Eksik
  değer eksik kalır, sıfır gösterilmez.
- **Kimlik.** `<bolum>:<tur>.<n>`; görünür metne, normalleştirilmiş dizgeye ya da dizi sırasına dayanmaz. Kullanılmış
  her kimlik türetim anahtarıyla saklanır; silinen kimlik başka bileşene verilmez. Tür dönüşümü ve bölümler arası
  taşıma yeni kimlik alır.
- **İşlemler.** Seçme, ekleme (yönetici vurgusu; ölçülerden kart, tablo, grafik; kaldırılan taslak bileşenini geri
  ekleme), kaldırma, sürükle-bırak, kart düğmeleri ve Alt+↑/↓ ile adım adım taşıma, bölümler arası taşıma,
  tablo↔grafik ve çizim türü dönüşümü, tablo ve şekil başlığı. Özelleştirilmiş yapıda açılış ile kapanış arasındaki
  bölümler anahattan yeniden sıralanır.
- **Yaşam döngüsü.** Düzen ve bölüm sırası maddi değişikliktir: sürüm artar, ilgili bölüm incelemesi ve onay düşer,
  revizyon kaydı oluşur. Anlatı değişmediği için yazar beyanları korunur. Sorun kayıtları kendiliğinden kapanmaz.
- **Word.** Anlatı `konum` değerlerinden bölünür, bileşenler araya yazılır; bölüm sırası plan sırasını izler.
  Dışa aktarımda ve düzenlemede model çağrısı yoktur.

**Karmaşıklık bütçesi:** yeni model çağrısı 0, bileşen türü 0, üretim bağımlılığı 0, uç 0, veri tabanı geçişi 0,
dış hizmet 0, arka plan işi 0, özellik bayrağı 0, onay mekanizması 0, anlamsal düzenli ifade 0, yeni kompozisyon
sürümü 0.

## Taban (değişiklikten önce, `05e4f2e`)

- `npm run build` başarılı (46 sn).
- `bilesen` kümesi 13/13 (1 dk 15 sn), model çağrısı yok.
- Haftalık ekip özelleştirilmiş belgesi LibreOffice'te 8 sayfa (kapak, 3 gövde, 4 ek). Bileşenler her bölümde
  anlatının sonundaydı; araya yerleştirme yoktu.
- Stüdyo bileşenleri salt okunurdu: seçme, taşıma, dönüştürme ve ekleme denetimi yoktu. 1366 genişlikte anahat ve
  panel menü düğmesinin arkasındaydı.

## Katman özeti

| Katman | Kapsam | Sonuç | Kanıt |
| --- | --- | --- | --- |
| A — alan | Düzen sözleşmesi, liste kuralı, belge düzeyinde tek kimlik, adım adım taşıma, dönüşümde değer ve eksik değer korunumu, ölçüden bileşen, kimlik üretimi, bölüm sırası ve köken bağı | 6/6 | `test/ai-executive-report-composition-editing.test.mjs` |
| B — bütünleşme | Gerçek Stüdyo hizmeti: araya yerleştirme, dönüştürme, yeni kimlik, yönetici vurgusu, kayıt, yeniden açma, silinen kimliğin yeniden kullanılamaması, inceleme, onay, Word sırası ve sayıları; bölümler arası taşıma; özel yapıda bölüm sırası ve onay düşmesi; akıllı yapıda sıranın reddi; model çağrısı 1 (yalnızca üretim) | 3/3 | aynı dosya |
| Regresyon | Tam paket, `npm run lint`, `npm run build`, `git diff --check` | 8.702/8.702 (3 dk 47 sn); lint temiz; derleme başarılı; diff temiz | yerel koşu (son kapı, aşağıda) |
| C — tarayıcı | `kompozisyon` 12/12; regresyon: `bilesen` 13/13, `yapi` 19/19, `sunum` 16/16, `davranislar` 83/84 (aşağıda) | geçti | `node scripts/kurumsal-arayuz-kabul.mjs <dış-dizin> <küme>` |
| C — Word | 8 belge, 49 sayfa LibreOffice ile çizildi ve incelendi | geçti; bir sayfalama gözlemi | depo dışı |
| D — canlı | Tek Haiku 5.5 (`low`) koşusu | **reddedildi** (`PLANNER_CALL_COUNT_UNEXPECTED`; 2 sağlayıcı isteği); yeniden denenmedi | `canli-model-kullanimi.json` |

## Yönetici yolculuğu (15 adım, `raporKompozisyonDuzenleme`)

1. Kapsamlı ayrıntı ve ayrıntılı sunumla tek üretim (50 görevli haftalık ekip fikstürü amiral senaryoda).
2. Bileşenler anlatının içinde çizilir; ayrı bileşen grubu yoktur.
3. Kart seçimi ve bağlamsal "Bileşen" paneli.
4. Klavyeyle taşıma (kart odağında Alt+↑/↓; dar ekranda kart düğmeleri).
5. Sürükleyerek iki paragraf arasına yerleştirme (Chromium'da gerçek `DataTransfer` olaylarıyla).
6. Tablo→grafik dönüşümü; değerler aynı, kimlik yeni.
7. Şekil yazısını yeniden adlandırma.
8. Yönetici vurgusu ekleme ("Karar ihtiyacı").
9. Yetkili ölçülerden grafik ekleme (yalnızca katalogdaki dolu, aynı birimli değerler).
10. Kaldırma ve "Geri ekle" menüsünün doğrulanması (liste kaldırılmış bırakılır; Word bunu yansıtır).
11. Özelleştirilmiş yapıda bölüm sırası: anahat düğmesi ve Alt+↑/↓; odak korunur, numaralar ardışık; açılış ve
    kapanışta denetim yok; akıllı yapıda denetim hiç görünmez.
12. Kaydetme (sürüm artar, ilgili inceleme düşer).
13. Sekme değiştirip yeniden açma: düzen ve bölüm sırası korunur.
14. Sorun kararları, bölüm incelemesi, onay ve Word indirme. Word'de başlık sırası, tablo ve şekil numaraları ve
    `BilginBilesenSayisi` Stüdyo ile aynı. Taşınan şekil ve vurgu yazılan paragraftan önce gelir. İz yok: `GİZLİ-`,
    `Bileşensiz devam et`, `data-ers`, `bileşenini düzenle`, `Geri ekle:`.
15. LibreOffice çizimi ve sayfa incelemesi (betik dışında; aşağıda).

## Tarayıcı kabulü (`kompozisyon` kümesi, 12/12, 1 dk 58 sn)

| Senaryo | Görünüm | Tema / vurgu | Ek |
| --- | --- | --- | --- |
| amiral-haftalik-1920 | 1920×1080 | Açık / turuncu | 50 görev, Kapsamlı |
| masaustu-1920-koyu | 1920×1080 | Koyu / mor | Özel yapı, bölüm sırası |
| dizustu-1366 | 1366×768 | Açık / petrol | Beyaz kapak, özel yapı, bölüm sırası |
| tablet-1024-koyu | 1024×768 | Koyu / kehribar | — |
| tablet-768 | 768×1024 | Açık / gül | — |
| mobil-390 | 390×844 | Açık / turuncu | Dokunmatik |
| mobil-320-koyu | 320×640 | Koyu / turuncu | Taşıma kart düğmeleriyle |
| yakinlastirma-125 | 1536×864, ölçek 1,25 | Açık | — |
| yakinlastirma-200 | 960×540, ölçek 2 | Koyu | — |
| klavye-hareket-azaltma | 1366×768 | Açık / mavi | Klavye ve fare, hareket azaltma, özel yapı |
| buyuk-yazi | 1440×900 | Açık | %125 yazı |
| zorunlu-renkler | 1366×768 | Açık | `forced-colors: active` |

Bütün senaryolarda belge yatay taşması 0'dır; Stüdyo içinde çalışma alanı taşması denetimi geçti. Rapor sayfasının
ilk açılışında (Performans sekmesi, Stüdyo açılmadan) dar görünümlerde ölçülen 111–359 px içerik taşması tabanla
birebir aynıdır ve E4A'dan bağımsızdır. İncelenen ekran görüntüleri: amiral sürükle-bırak ve bitmiş kompozisyon,
1920 koyu ve 1366 anahat bölüm sırası, zorla renk, 320 px.

**Kabul sırasında bulunan ve düzeltilen kusurlar.**

1. *Ürün:* bırakma konumu karakter uzaklığıyla seçiliyordu. Satır kaydıran paragraflarda (1024, 390, 960@2x)
   bileşen bölüm başına düşüyordu. Bırakma sınırı artık üst düzey bloğun dikey yarısından seçilir.
2. *Ürün:* 320 px'te kart etiketi sözcük ortasından bölünüyordu ("Alt başlı k"). Etiket artık bütün sözcükle sarar.
3. *Betik:* Word başlık sırası, bölüm sırası değiştikten sonra üretim anındaki başlıklarla karşılaştırılıyordu.
   Artık güncel başlıklar kullanılıyor.
4. *Betik:* E3B/C `bilesen` yolculuğu, düzenleme tuvalinde artık çizilmeyen `.ers-rc-group` öğesini bekliyordu.
   Grup E4A'da bilinçli olarak kaldırıldı ve yalnız salt okunur görünümde kaldı. Yolculuk artık `[data-ers-bilesen]`
   öğesini bekler. Düzeltmeden önceki koşu 1/13, sonraki koşu 13/13 geçti.

**Regresyon kümeleri.** `bilesen` 13/13 (1 dk 12 sn), `yapi` 19/19 (1 dk 45 sn), `sunum` 16/16 (1 dk 7 sn),
`davranislar` 83/84 (2 dk 38 sn). `davranislar` kümesinde düşen tek senaryo `takvim-gunu-419` oldu ("Yapışkan hafta
başlığı en az bir gün satırının görünür bölümünü bırakmalı"). Senaryo tek başına iki ayrı koşuda geçti. E4A takvim
koduna dokunmaz. Bu, tam küme yükü altında görülen aralıklı bir zamanlama hatası olarak kaydedildi; düzeltilmedi.

## Son kapı

| Denetim | Sonuç |
| --- | --- |
| `npm test` (ilk tam koşu) | 8.700/8.702. E4A'nın bozduğu 2 sınama: (1) yazar mimarisi, çünkü `reportStudioDraft.js` yazar planı modülünü içe aktarıyordu; (2) kabul kümesi listesi, çünkü `kompozisyon` eksikti |
| Düzeltme | Taşınabilir bölüm kimlikleri artık `reportStudioService.js` içinde hesaplanır ve parametreyle geçer; mimari sınır gevşetilmedi. Sınama listesine `kompozisyon` eklendi |
| `npm test` (son) | **8.702/8.702**, 0 başarısız, 0 atlanan (3 dk 47 sn) |
| `npm run lint` | Uyarı ya da hata yok |
| `npm run build` | Başarılı |
| `git diff --check` | Temiz |
| `kompozisyon` (son kodla yeniden) | 12/12 (1 dk 55 sn) |
| Codacy (PR #142, `620b613`) | 18 not. İki döngüsel karmaşıklık notu düzeltildi (`231280d`): `convertComponentData` 26'dan 10'a, `reportMeasureCatalog` 20'den 10'a (ESLint ölçüsü). Bu düzenlemenin doğurduğu "hesaplanmış anahtarla işlev çağırma" notu, prototipsiz iç içe `Map` ile giderildi (`f0aa2b1`). İki ReDoS notu `main`'deki çapalı ve sınırlı yapısal desenlere ait; 12 "gereksiz blok" notu `return { … }` nesne değişmezlerini blok sanıyor; sınırı bir aşan iki karmaşıklık notu (16) bırakıldı |
| Yeniden düzenlemenin eşdeğerliği | 5.204 dönüşüm birleşimi, 130 seçenek listesi, ölçüden 96 bileşen ve dört dönem varyantında katalog çıktısı önce/sonra bayt bayt aynı (depo dışı karakterizasyon betiği) |
| Son baş `f0aa2b1` | `npm test` **8.702/8.702** (3 dk 50 sn); lint temiz; derleme başarılı; diff temiz; `kompozisyon` 12/12 (1 dk 56 sn). Kümenin indirdiği 12 Word belgesinin 12'si de yeniden düzenleme öncesi koşuyla bayt bayt aynı |

## Word varyantları (LibreOffice çizimi, Microsoft Word değil)

| Varyant | Kapak | Sayfa | İçerik |
| --- | --- | --- | --- |
| A. Amiral önce (taban `05e4f2e`, haftalık ekip özelleştirilmiş) | Koyu | 8 | Bileşenler bölüm sonunda |
| B. Amiral sonra, varsayılan düzen (aynı senaryo, E4A kodu) | Koyu | 8 | A ile **bayt bayt aynı** DOCX; düzen alanı yokken çıktı değişmez |
| C. Amiral sonra, yönetici düzeni (50 görev, Kapsamlı) | Koyu | 9 | Tablodan dönüşen sütun grafiği ilk paragraftan sonra; "Karar ihtiyacı (Yönetici notu)"; ölçülerden yatay çubuk grafik (15 ve 29); yazılan paragraf bileşenlerden sonra; kaldırılan liste yok; Tablo 1–3 ve Şekil 1–5 ardışık |
| D. Görsel ağırlıklı, bölüm sırası (1920 koyu) | Koyu | 6 | Faaliyetler 02'ye taşındı; numaralar 01–05; kaynak notu "Bölüm düzeni yönetici tarafından belirlenmiştir" |
| E. Beyaz kapak, özel yapı (1366) | Beyaz | 6 | D ile aynı düzen, beyaz kapak |
| F. Uzun başlık, beyaz kapak (`bilesen` dizüstü-1366-koyu) | Beyaz | 4 | 116 karakterlik başlık üç satırda; varsayılan düzen |
| G. Anlatı odaklı | Koyu | 2 | Yalnızca metin bileşenleri |
| H. Seyrek kanıt (tek proje, PRJ-KUZEY) | Koyu | 6 | Gerçek Stüdyo hizmeti, sahte ağ geçidi; yönetici "Bilgi" vurgusu; ölçülerden üç değerli yatay çubuk grafik; 5 yerel sorun açık kararla dışlandı; gerçek sıfır değerler (Geciken 0) yetkili kayıttan |

Sayfalarda taşma, kesik tablo, bozuk başlık, boş sayfa ya da işaret izi görülmedi. **Gözlem:** şeklin altındaki
"Dayanak" notu sayfa sonunda şekilden ayrılıp sonraki sayfaya geçebiliyor (C'de Şekil 4, D/E'de Şekil 2). Bu,
E3C'nin tutma kuralından gelen bir davranıştır ve E4A'da değiştirilmedi. Varsayılan düzenin bayt eşitliğini korumak
için son kabul kapısına bırakıldı. H'deki tek noktalı çizgi grafik, E3B/C bileşen önerisinden gelir.

## Tek canlı vekil koşusu (başarısız; yeniden denenmedi)

Komut: `node scripts/haftalik-ekip-raporu-kiyasi.mjs kosu --kayit <depo-dışı-dizin> --ayrinti kapsamli --bilesenler acik`.
Uyumluluk koşudan önce denetlendi: kipler, seçenekler, depo dışı kayıt dizini ve bütçe (1 istek, 120.000
önbelleksiz girdi, 64.000 çıktı, 600 sn). Ayrıntı: `canli-model-kullanimi.json`.

| Ölçüm | Sonuç |
| --- | --- |
| Sonuç | **Reddedildi**: `PLANNER_CALL_COUNT_UNEXPECTED`; taslak, onay ve Word yok |
| Sağlayıcı isteği | 2 (köprü çağrısı 1, köprü turu 2, düşünme bloğu 2); bütçe yalnızca bu nedenle aşıldı |
| Süre | 236,4 sn (köprü 235,8 sn) |
| Belirteç | 6 önbelleksiz girdi; **95.357 önbellek yazma** (ücretsizdir sayılmaz); 33.616 önbellek okuma; 62.502 çıktı (51.445 düşünme) |
| Durdurma nedeni | Koşu kaydında yok (`null`); köprü defterinin son turu `end_turn` |
| İstem | 57.038 karakter, özet `10bcad60…`; model çağrısız üretimle HEAD ve `main` @ `05e4f2e` için birebir aynı |
| Yanıt | Köprü yanıt metni döndürmedi; boş metin Stüdyo'ya verilmedi |

**Yorum (çıkarım).** Toplam çıktı istenen sınırı (61.660) aşıyor ve ikinci istek birincinin istemini önbellekten
okuyor. Bu, ilk isteğin çıktı sınırına ulaşıp CLI'nın kendiliğinden bir devam turu açtığıyla tutarlıdır. CLI tamamlandığında köprü
iki sağlayıcı isteğini saydı ve tamamlanmış sonucu Stüdyo’ya iletmedi. Köprü istek başına bitiş nedenini kaydetmediği için bu kesin
değildir.

**E3B/C ile karşılaştırma (N = 1).** E3B/C koşusu 1 istekte 158,9 sn, 33.020 önbellek yazma ve 40.280 çıktıyla
(30.151 düşünme) geçerli taslak üretmişti. E4A yazar istemini ve üretim yolunu değiştirmez; düşünme uzunluğu
modelin kendi değişkenliğidir ve bu örneklemle genellenemez. Canlı taslak üretilemediği için canlı içerik üzerinde
E4A düzenlemesi ve Word kıyası yapılmadı. Amiral önce/sonra kıyası yukarıdaki belirlenimci koşudadır. Talimat gereği
ikinci koşu, model yükseltmesi ya da gizli devam yoktur.

**Sonraki adım için bulgu.** Kapsamlı ayrıntıda düşük çaba bile çıktı sınırına yaklaşabiliyor. Bu, istenen çıktı
sınırı ile düşünme bütçesinin ayarının 4I-B kurum içi nitelendirmesinde ele alınması gereken bir bulgudur. Bu PR'da
bütçe ya da sınır değiştirilmedi.

## Bilinen sınırlar

- Bölüm sırası yalnızca özelleştirilmiş yapıda ve açılış ile kapanış arasında değişir; akıllı yapıda kurumsal sıra
  geçerlidir.
- Ölçülerden kurulan bileşen yalnızca dolu ve aynı birimli değerleri kullanır; karışık birim dönüşümü kapalıdır.
- Çizgi grafik yalnızca özgün çizgi grafikten seçilebilir.
- Dokunmatik ekranda HTML5 sürükle-bırak kullanılamaz; aynı işlem kart düğmeleri ve panelle yapılır.
- Kaynak inceleme, PDF sayfa ve Excel hücre aralıkları ile yapay zekâ destekli dönüşümler E4B kapsamındadır.

## Dış ön koşullar (yapılmadı)

Microsoft Word görsel kabulü, gerçek ekran okuyucu (WCAG 2.2 AA), gerçek SQL Server, resmî logolu kabul, 4I-B kurum
içi model nitelendirmesi, gerçek donanımda başarım, bağımsız editoryal değerlendirme, pilot ve üretim kabulü.
