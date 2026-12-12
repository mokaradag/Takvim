# Bilgin 4I-E3B/C — Akıllı rapor kompozisyonu ve dinamik kurumsal Word kabul kaydı (11.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Ham model
> yanıtı, ekran görüntüleri, indirilen Word belgeleri, PDF çizimleri ve köprü defteri depoya konmadı; depo dışındaki
> sentetik kabul dizininde tutuldu. Bu kayıt mühendislik kabulüdür; kurum içi model nitelendirmesi, Microsoft Word
> kabulü ya da üretim kabulü **DEĞİLDİR**.

| Alan | Değer |
| --- | --- |
| Taban | `origin/main` @ `0a8775d` (4I-E3A birleştirmesi ve v2.3 yol haritası) |
| Ortam | Linux kapsayıcı, Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi; gerçek SQL Server kullanılmadı |
| Tarayıcı | Playwright 1.63.0, kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2.7.2 (DOCX → PDF → sayfa görüntüleri); her sayfa görsel incelendi |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü, `scripts/haftalik-ekip-raporu-kiyasi.mjs kosu --bilesenler acik` üzerinden; tek sağlayıcı isteği. Üretim model kaydı ve nitelendirme politikası değişmedi |

## Uygulanan davranış (özet)

- **B1 — Yapılandırma ve sürüm.** `4i-studyo-1` içinde isteğe bağlı `sunum.bilesenler` alanı. Alan yoksa yol ve
  48 senaryoluk yazar bayt eşitliği değişmez; v1/v2 kompozisyonları ve onay özetleri aynı kalır. Alan varsa taslak
  `4i-kompozisyon-3` ile kurulur. Özelleştirilmiş kipte bölüm bazlı `bolum-sunumu-1` tercihleri izin kümesidir;
  Akıllı kipte bölüm tercihi `STUDIO_PRESENTATION_INVALID` ile reddedilir. Yeni yapılandırma sürümü açılmadı.
- **B2 — Sunucuda sayısal çözüm.** Model tipli ölçü alanına sayı yazamaz, yalnızca yetkili E/F göndergesi, oran ya da fark biçimi ve
  açık boş değer önerir. Sunucu değeri birim, dönem, kapsam, köken ve kanıt bağıyla çözer. Oran yalnızca geçerli
  paydalı türetilmiş ölçüden (`gecikme_payi`), fark yalnızca aynı birim ve dönemdeki uyumlu ölçülerden üretilir. Eksik
  değer boş kalır ve "Yetkili kayıtlarda değer yok" olarak gösterilir; sıfır sayılmaz. Kısmi görünürlükteki değerler
  kaynak notunda proje etiketi veya rapor kapsamıyla belirtilir. Metin ve etiketleri yönetici inceler.
- **B3 — Tek çağrıda bileşen önerisi.** Mevcut tek yazım çağrısı bölüm başına bileşen ve sıra önerir. Sekiz tür,
  bölüm izinleri, sunucu bloklarına ayrılan kapasite ve tür bazlı tekrar sınırları uygulanır. Geçersiz bir öneri
  yalnızca o bileşeni etkiler: bölüm metni ve diğer bileşenler korunur, sorun E2 iddia inceleme listesine
  `tur: 'bilesen'` kaydı olarak eklenir. Ham geçersiz model içeriği kalıcılaştırılmaz; kayıtta yalnızca tür, bölüm ve
  sorun kodu bulunur. Otomatik onarım ya da yeniden deneme yoktur.
- **B4 — Stüdyo.** Doğrulanmış bileşenler ortak kompozisyondan salt okunur olarak gösterilir (`StudioComponents.jsx`).
  Tablo ve şekil numaraları Word ile aynı sırayla hesaplanır. Bileşen sorunu E2 kartında "Bileşensiz devam et"
  eylemiyle, sürüme bağlı açık yönetici kararıyla kapanır; karar geri alınabilir, içerik düzenlemesi kararı düşürür.
  Açık sorun onayı ve indirmeyi engeller.
- **C — Dinamik Word.** Onaylı kompozisyondaki sekiz tür aynı içerik, sıra ve değerle yazılır. Tablo ve şekiller
  sunucu bloklarıyla birlikte tek sayaçla numaralanır; tablo başlık satırı yinelenir; başlık sonraki içerikle ve kart
  grubu kendi içinde birlikte tutulur; grafikler yerel Word grafiği olarak (sütun, yatay çubuk, çizgi) gömülür. Dışa
  aktarımda model çağrısı yapılmaz. Onaylı bir bileşen çizilemezse indirme açık hatayla durur.

## 11 Aralık 2026 tarihli ilk koşunun katman özeti

| Katman | Kapsam | Sonuç | Kanıt |
| --- | --- | --- | --- |
| A — ölçü çözümü | Gönderge, oran, fark ve boş değer; birim ve dönem uyumu; kısmi görünürlük notu; eksik değerin sıfır sayılmaması | 6/6 | `test/ai-executive-report-component-generation.test.mjs` |
| B — üretim ve yaşam döngüsü | Gerçek Stüdyo hizmeti ile sekiz tür ve değerleri; yerel sorunlar (izin, kapasite, gönderge, payda, veri yok); engelleme, karar, geri alma, düzenlemede düşme; Word'de Stüdyo ile aynı numaralar, kısmi not, yinelenen başlık, belge özellikleri ve yerel grafik parçaları; eski yol (v1, özellik yok); yapılandırma kipleri | 6/6 | aynı dosya |
| E3A güvenceleri | E3A sözleşme sınamalarının üretim bağlantısını dışlayan iki denetimi bağlantı kapsamına göre güncellendi; geriye uyum denetimleri korundu | geçti | `test/ai-executive-report-component-contract.test.mjs` |
| Regresyon | Tam paket (bileşen kabul kümesi tümü listesine eklendikten sonra), `npm run lint`, `next build`, `git diff --check`; `LEGACY_WRITER_DIGEST` değişmedi | 8.651/8.651; lint temiz; derleme başarılı | yerel koşu |
| C — tarayıcı | Üretim derlemesi; `bilesen` kümesi 11 senaryo | 11/11 (ilk kabul) | `node scripts/kurumsal-arayuz-kabul.mjs <dış-dizin> bilesen` |
| D — Word | 6 zorunlu varyant ve son derleme yeniden çizimi | 27 sayfa incelendi; aşağıda | depo dışı |

## Tarayıcı kabulü (`bilesen` kümesi)

**12 Aralık 2026 doğrulaması.** `f0191dac` üzerine uygulanan düzeltmelerle Linux kapsayıcıda Node.js 24.24.0,
Next.js üretim derlemesi ve Chromium kullanıldı. `bilesen` 13/13, `yapi` 19/19 geçti. Yeni oturumda akıllı
rapor bileşenleri açıktır. Yönetici kapatınca istekten `sunum.bilesenler` çıkar. Geriye uyum senaryosu
bu seçimi açıkça yapar ve v1 bekler. Canlı model çağrısı yapılmadı. LibreOfficeDev 26.8 ile haftalık ekip
ve masaüstü belgeleri PDF olarak çizildi. Önceki Aspose gözleminde yüzde etiketleri doğru görünüyordu.
Kesirli ve tam yüzdelerin ayırıcı davranışı Microsoft Word kabulünde doğrulanacak.

Bileşenli senaryolar sentetik veriyle taslak üretir, taşma ve
kesilmeyi denetler, Stüdyo şekil ve tablo numaralarının ardışıklığını, grafiklerin `role="img"` ve açıklama
etiketlerini doğrular, bileşen karar düğmesine programla odaklanır ve Enter ile "Bileşensiz devam et" kararını
verir. Üretim, bölüm incelemesi, onay ve Word indirme adımlarında tıklama kullanılır. Word'deki numaralar Stüdyo'dakilerle, `BilginBilesenSayisi` Stüdyo'daki bileşen sayısıyla eşittir;
belgede işaret izi yoktur.

| Senaryo | Görünüm |
| --- | --- |
| masaüstü-1920 | Açık tema, ayrıntılı görseller, sekiz türün hepsi; bileşen başına ekran görüntüsü |
| haftalık-ekip-özelleştirilmiş | 50 görev, bölüm tercihleri ve çoklu proje kapsamı |
| bileşenler-kapalı | Bileşen seçeneği kapalıyken rapor üretimi ve indirme |
| dizüstü-1366-koyu | Koyu tema, beyaz kapak, uzun başlık, mor vurgu |
| tablet-1024 / tablet-768-koyu | Petrol vurgu; koyu tema |
| mobil-390 / mobil-360-koyu / mobil-320 | Sekiz tür (390); kehribar vurgu (360); en dar genişlik (320) |
| anlatı-odaklı | Anlatı ağırlıklı sunum; veri bileşeni yok |
| büyük-yazı | %125 metin |
| yakınlaştırma-200 | %200 yakınlaştırma (aygıt ölçeği 2) |
| klavye-hareket-azaltma | Bileşen kararında Enter, hareket azaltma, gül vurgu |

İncelenen ekran görüntüleri: 1920 çalışma alanı, veri kartları, sütun ve yatay çubuk grafikleri, tablo, 320 px mobil,
koyu tema sorun kartı ve bileşen paftası. İnceleme sırasında bulunan iki görsel kusur (yatay çubuk izinin açık
temada silik kalması, Word bileşen tablosunun son satırının toplam satırı gibi vurgulanması) düzeltildi ve son
derlemede yeniden doğrulandı.

## Word varyantları (LibreOffice çizimi, Microsoft Word değil)

| Varyant | Kapak | Sayfa | İçerik |
| --- | --- | --- | --- |
| Amiral canlı rapor (50 görev, Kapsamlı, kaynaklı) | Koyu | 9 (kapak, 4 gövde, 4 ek) | Canlı Haiku taslağı; 1 bileşen tablosu; Ek A dört sayfa, yinelenen başlık satırı |
| Görsel ağırlıklı (1920) | Koyu | 5 | Sekiz tür; 3 tablo ve 3 şekil tek sayaçla; sütun, yatay çubuk ve çizgi grafiği |
| Beyaz kapak, dengeli (1366) | Beyaz | 4 | 116 karakterlik uzun kapak başlığı |
| Anlatı odaklı | Koyu | 2 | Yalnızca metin bileşenleri |
| Özelleştirilmiş karma | Beyaz | 4 | Özel yapı, bölüm tercihleri (Faaliyetler: paragraf, alt başlık, tablo; Öncelikler: numaralı liste); izin dışı 8 öneri yerel sorun olarak dışlandı |
| Seyrek kanıt (tek proje) | Koyu | 3 | Kart ve vurgu kutusu; yalnız boş değerli çizgi grafiği `VERI_YOK` ile dışlandı, sıfır çizilmedi |

Yerel sorun ve açık dışlama akışı bütün tarayıcı varyantlarında ve son iki belgede çalıştı. Eski yol (bileşen
tercihi yok) sınamada v1 kompozisyonu ve bileşen özelliği olmayan belge üretti. Sayfalarda taşma, kesik tablo,
bozuk başlık, boş sayfa ya da işaret izi görülmedi.

## Amiral 50 görevli kıyas

**Belirlenimci taban (model çağrısı yok):** Kapsamlı 50/50, Standart 45/50 görev pakette (Standart istemi 43.449
karakter; dışarıda kalan 5 görev engelli, geciken ya da kritik değil). `surum: 1` cetveli değişmedi.

**Tek canlı vekil koşusu** (`canli-model-kullanimi.json`): `claude-haiku-5-5`, `low` efor, 1 sağlayıcı isteği,
1 köprü çağrısı, yeniden deneme ve model yükseltme yok. 158,9 sn, `end_turn`, istenen çıktı sınırı 61.660;
2 önbelleksiz girdi, 33.020 önbellek yazma girdisi, 0 önbellek okuma, 40.280 çıktı (30.151 düşünme). Bütçe
(1 istek, 120.000 girdi, 64.000 çıktı, 600 sn) içinde kaldı. Köprü defteri tek ayırma ve tek sonuç satırı içerir;
`apiCalls 1`, `numTurns 1`.

| Ölçüm | Sonuç |
| --- | --- |
| Taslak | İlk istekte geçerli; işaretli iddia 0; bileşen sorunu 0; ilk denemede onaylandı ve indirildi (81.490 bayt) |
| Görev seçimi | 50 yetkili, 50 modele giden, 0 dışarıda |
| Atıf | 35 görev ve 3 belge (Y0–Y2) atıflı; 20 paragrafın hepsi atıflı |
| İddia | 54 (41 `nesnel_olgu`, 13 `desteklenen_yorum`, 0 desteksiz) |
| Kritik olgu | 12/12 yapısal olarak izlenebilir |
| Negatif kontrol | İleti, taslak ve Word'de 0 iz |
| Bileşen | 1 (`faaliyetler:tablo.1`, iş akışı bazında tamamlanan görevler) |
| Gövde uzunluğu | 4 A4 sayfa (hedef 3–5) |
| Kelimesi kelimesine görev başlığı | 14 (taslak genelinde; E3A'nın 20 değeriyle doğrudan eşleştirilemez) |
| Yeniden oynatma | Model çağrısız; aynı istem ve yanıt özeti, özgün istem doğrulandı, aynı bileşen ve ölçüm |

**Editoryal değerlendirme.** Uygulayıcı ajanın canlı rapor gövdesini tek okuması; kör ve bağımsız insan puanı
**değildir** ve §4'teki iki puanlayıcılı yöntemin yerine geçmez.

| Ölçüt | Puan | Gerekçe |
| --- | --- | --- |
| E1 Doğallık | 4 | Akıcı; tek dil bilgisi kusuru ("6 takvim gün gecikmiş") |
| E2 Bağlantılı paragraflar | 4 | Paragraflar düşünce geliştirir; Öncelikler maddeleri uzun ve yoğun |
| E3 Sentez | 4 | İş akışı sentezi ve risk–öncelik bağı kurulur |
| E4 Yönetici tonu | 4 | Ölçülü, karar destekleyici |
| E5 Özgüllük | 4 | Somut işler adlandırılır; 14 başlık aynen aktarılmış |
| E6 Kalıptan kaçınma | 4 | Bölüm açılışları farklı |
| E7 Yönetim değeri | 4 | Dikkat gerektiren konular ve öncelikler net |
| E8 Not dönüşümü | 4 | Notlar kanıtı aşmadan aktarılır |
| E9 Belirsizlik | 4 | Rota (23 Kasım) ile yönetici notu (30 Kasım olasılığı) ayrımı korunur |
| Mekanik döküm | Hayır | — |
| Akıllı kompozisyon (ek gözlem) | 3 | Tek bileşen önerildi; bu tablo sunucunun Tablo 2'siyle aynı veriyi yineler; kart ve grafik önerilmedi |

Sunucu bileşen ile sunucu tablosu arasındaki yinelemeyi anlamsal kuralla ayıklamaz (mekanik Türkçe anlam yasağı).
Yineleme ve düşük bileşen kullanımı model yönergesi ve kurum içi nitelendirmede ele alınacak bulgu olarak kaydedildi.

## Bilinen sınırlar

- Bileşenler bölüm anlatısından sonra yer alır; paragraflar arasına serpiştirme E4'tedir.
- Negatif fark reddedilir; dönemler arası karşılaştırma yalnızca mevcut F ölçüleriyle yapılır; ölçü olarak yalnızca
  `gecikme_payi` türetilmiş ölçüsü desteklenir.
- Kısmi görünürlükteki değerler notla gösterilir; proje bütünü değildir.
- Bileşenler Stüdyo'da düzenlenemez; yalnızca geçersiz öneri açık kararla dışlanır.
- Canlı küçük model bileşenleri az kullandı ve bir sunucu tablosunu yineledi.

## Dış ön koşullar (yapılmadı)

Microsoft Word görsel kabulü, gerçek ekran okuyucu, gerçek SQL Server, resmî logolu kabul, 4I-B kurum içi model
nitelendirmesi ve pilot/üretim kabulü.
