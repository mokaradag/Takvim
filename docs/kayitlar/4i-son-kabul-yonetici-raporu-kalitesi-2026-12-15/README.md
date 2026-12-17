# Bilgin son mühendislik paketi — yönetici raporu kalitesi, akıllı görselleştirme ve profesyonel belge sunumu kabul kaydı (15–16.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Ham model
> yanıtları, köprü defterleri, ekran görüntüleri, indirilen Word belgeleri, PDF çizimleri ve geçici günlükler depoya
> konmadı; depo dışındaki sentetik kabul dizininde tutuldu. Bu kayıt bir mühendislik kabulüdür. Kurum içi model
> nitelendirmesi, Microsoft Word kabulü, ekran okuyucu kabulü ya da üretim kabulü **DEĞİLDİR**. Canlı koşu ön beyanı
> [`on-beyan.md`](on-beyan.md) dosyasındadır ve koşulardan sonra değiştirilmedi.

| Alan | Değer |
| --- | --- |
| Taban | `origin/main` @ `e5960bd` (PR #143, 4I-E4B birleştirmesi) |
| Ortam | Linux kapsayıcı (4 çekirdek), Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi. Gerçek SQL Server kullanılmadı. |
| Tarayıcı | Playwright ve kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2 ile DOCX → PDF → sayfa görüntüleri; sayfalar görsel olarak incelendi. Microsoft Word kullanılmadı. |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü (değiştirilmedi). Beş vaka, 6 sağlayıcı isteği (aşağıda) |

**Durumlar ayrı tutulur.**

- Uygulandı: evet.
- Sınandı: aşağıdaki katmanlarda.
- Doğrulandı: kapsayıcıda; belirlenimci yanıtlar, gerçek tarayıcı ve LibreOffice ile.
- Birleştirildi: hayır (PR açık).
- Kurum içi nitelendirme: yapılmadı.
- Üretim kabulü: yapılmadı.

Paket yeni bir artım değildir ve artım numarası almaz. 4J'ye girmez. Mimari ayrıntı
[`BILGIN-4I-YONETICI-RAPORU-MIMARISI.md` §12.5](../../BILGIN-4I-YONETICI-RAPORU-MIMARISI.md), yol haritası kaydı
[`BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md` §13.5](../../BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md) bölümündedir.

## Uygulanan davranış (özet)

İlke: **Bilgin anlar ve önerir; sunucu doğrular; yönetici karar verir; belge üreticisi sunar.** Önce düzyazı, her
zaman kanıt, anlamlı olduğu yerde görsel.

### A — Editoryal nitelik

- Yazar istemi `yazar-istemi-5` → `yazar-istemi-7`; rapor stili 1.2.0 → 1.3.0.
- Sözcük bantları:

  | Dönem | Kısa | Standart | Kapsamlı |
  | --- | --- | --- | --- |
  | Haftalık (ve 15 günden kısa özel dönem) | 400–700 | 900–1.400 | 1.400–2.200 |
  | Aylık ve en az 15 günlük özel dönem | 700–1.100 | 1.500–2.500 | 2.500–3.200 |

  Aylık Kapsamlı üst sınırı istenen 4.000 yerine **3.200**'dür (sapma, aşağıda gerekçesiyle).
- İstem kuralları: anlatı bölümler arasında yinelenmez; bir risk bir kez ayrıntılandırılır, sonraki bölümler ona
  kısaca bağlanır; alt küme bütüne eklenmez; birbirinden bağımsız eylem ve öncelikler uygun yerde madde işaretli
  listeyle verilir; yöntem ve kapsam açıklaması Kaynak ve Yöntem Notu'na bırakılır; sunucunun gösterdiği kart ve
  tablo değerleri yeniden görselleştirilmez; anlatı bandın alt sınırına ulaşacak kadar zengin yazılır.
- **Resmî rapor kipi (yönetici geri bildirimi, 16.12.2026).** Stil 1.3.0'ın tonu cümlelerin resmî rapor kipiyle
  kurulmasını ister: süren iş için *devam etmektedir, sürmektedir*, tamamlanan iş için *tamamlanmıştır, teslim
  edilmiştir*, gereklilik için *netleştirilmelidir*; *devam ediyor, tamamlandı, gerekiyor* gibi konuşma dili kipleri
  kullanılmaz. Ton ilk yazım, bölüm düzeltmesi ve dönüşüm istemlerinin üçünde de "Dilin:" satırında yer alır. Yazar
  istemindeki örnek de resmî kipe çevrildi ("geciken iş bulunmamaktadır"). Düzeltme ve dönüşüm şablonları
  değişmedi: ton önceki değeriyle yer değiştirince o iletiler 4I-E4A baytlarına birebir döner (sınamada gösterilir).
- Kural yalnızca istemdedir. Ürün düzyazıyı sözcük kalıbıyla denetlemez; konuşma dili kipi taşıyan geçerli taslak
  reddedilmez (sınamada gösterilir). Kipin canlı çıktıda tutulup tutulmadığı yalnızca yeni bir canlı koşuyla
  ölçülebilir; bu koşu yapılmadı (aşağıda, [canlı koşular](#canlı-vekil-koşuları-ön-beyanlı-beş-vaka-yeniden-deneme-yok)).
- Türkçe anlam düzenli ifade ya da anahtar sözcükle sınıflandırılmaz; ikinci değerlendirici model yoktur.

### B — Görselleştirme kataloğu, kartlar ve tablolar

- Dokuz çizim türü tek kapalı seri×nokta yüküyle taşınır: sütun (`cubuk`), yatay çubuk, çizgi, pasta, halka,
  yığılmış sütun, yığılmış yatay çubuk, %100 yığılmış sütun ve %100 yığılmış yatay çubuk.
- Parça–bütün türleri (pasta, halka, yığılmış) yalnızca sayım (`adet`) taşır ve yalnızca sunucunun ilan ettiği
  bölüntülerle kurulur: açık = geciken + 7 gün içinde terminli + diğer açık; proje kırılımı = kapsam toplamı. Bir alt
  küme bütünüyle yan yana dilim olamaz. Paylar sunucuda bir ondalıkla hesaplanır; değerler yeniden ölçeklenmez,
  yuvarlama sapması yazılır.
- Gösterge kartları: tamamlanan kartı karşılaştırma döneminde "Önceki dönem: N" ve değişimi gösterir; geciken kartı
  gecikme payını metin ve pay çubuğuyla verir. Değişimin yönü renkle yorumlanmaz.
- Proje kırılımı yalnızca 2–12 görünür proje ve tam proje görünürlüğünde kurulur; kısmi görünürlükte hiç kurulmaz.
  Bileşensiz raporların kanıt paketi önceki sürümle bayt düzeyinde aynıdır.

### Uygunluk ve tekrarsızlık (yönetici geri bildirimi)

- **Az veri, büyük grafik olmaz (`UYGUNLUK`).** Çizgi en az üç ardışık dönem ister (iki noktalı çizgi kurulmaz;
  kategoriler üzerinde çizgi çizilmez). Pasta ve halka en az üç dilim, yığılmış türler en az iki kategori, sütun ve
  çubuk en az üç bilinen değer ister. Kural model önerisine, yöneticinin tür dönüşümüne ve ölçüden bileşen kurmaya
  uygulanır. Uygun olmayan seçenek nedeniyle birlikte kapalı gösterilir.
- **Aynı değer bir kez gösterilir (`TEKRAR`).** Sunucu kartlarının değerleri, önceki dönem değeri, gecikme payı,
  Tablo 1'in proje tamamlanmaları ve önceki bölümlerde kabul edilen kart ve grafik değerleri yinelenmez. Kart tek
  değeri yineliyorsa, grafik bütün değerleri yineliyorsa düşer. Grafik kartta olmayan bir değer taşıyorsa (ör.
  projelere göre geciken) yeni bilgi verir ve kalır.
- **Şekil 1.** Kanonik kartlar açık, geciken ve yaklaşan görevleri gösterdiğinden açık görev dağılımı ayrıca
  çizilmez. Yapılandır adımındaki sunum kartı bunu "Bu sunumda yok" ve gerekçesiyle söyler.
- Sorunlu bileşen raporu geçersiz kılmaz; yalnızca kendi yerinde düşer. Yönetici "Bileşensiz devam et" kararı
  verene kadar onay kapalıdır. Otomatik onarım için model çağrılmaz.

### C — Uyarlanabilir sunum ve Word

- Boyut: Otomatik, Kompakt (metin genişliğinin %55'i), Standart (%75) ve Tam genişlik (%100). Otomatik boyut tür,
  kategori, seri ve etiket uzunluğundan belirlenimci seçilir. Model boyut öneremez.
- **Gerçek merkezleme.** Dar grafikte dış kutu, başlık, değerler ve notlar birlikte ortalanır. Stüdyo'da tek kutu
  kullanılır, Word'de aynı genişlikte iki yandan eşit girinti.
- Boyut ve tür değişikliği model çağırmaz, değerleri değiştirmez ve canlı bölgeyle duyurulur ("Grafik boyutu:
  Kompakt; değerler değişmedi.").
- Word: her grafik yerel ve düzenlenebilir DrawingML'dir ve kendi gömülü Excel çalışma kitabını taşır. Dış ilişki,
  makro, OLE ya da ActiveX yoktur. Etiketler çalışma kitabının değerleridir; dolgu üstündeki etiketin rengi
  karşıtlığa göre seçilir.
- Stüdyo: mevcut belirteçler (lacivert `#003087`, turuncu `#FF5620`, camgöbeği `#077780`, koyu turuncu `#B8400F`),
  açık ve koyu tema, zorla renk kipi, klavye ve büyük yazı.

### Karmaşıklık bütçesi

Aşağıdakilerin hepsi 0'dır: yeni uç, HTTP yöntemi, veri tabanı geçişi, bağımlılık, arka plan işi, özellik bayrağı,
kompozisyon ya da yapılandırma sürümü, otomatik düzeltme döngüsü, görselleştirme ya da dışa aktarma için model
çağrısı ve anlamsal sınıflandırıcı. Açıklanan zorunluluklar: 1 istem sürümü (`yazar-istemi-7`), 1 stil sürümü
(1.3.0), `rapor-bileseni-1` içinde 6 yeni çizim türü ve isteğe bağlı `boyut` ve `onceki` alanları, 2 sorun kodu
(`UYGUNLUK`, `TEKRAR`), 1 anlık ölçü (`acik_diger`), bileşen açıkken pakete eklenen proje kırılımları, sentetik aylık
cetvel ve kıyas betiğinde `--senaryo aylik`.

## Tehdit modeli incelemesi

İnceleme uygulamadan önce ve PR'dan önce iki kez yapıldı. Saldırı yüzeyi büyümedi.

| Tehdit | Önlem |
| --- | --- |
| Modelin serbest grafik yapılandırması, HTML, betik, XML ya da CSS göndermesi | Kapalı anahtar listesi, sayılı türler, sınırlı seri, nokta ve dilim (≤ 6); metin alanları kaçışlanır; renk ve stil sunucudan gelir |
| Modelin sayı uydurması | Değer yalnızca kanıt göndergesiyle sunucuda çözülür; eksik değer boş kalır (`VERI_YOK`), sıfır yazılmaz |
| Hariç, yetkisiz, silinmiş ya da kapsam dışı verinin sızması | Kırılım yalnızca yetkili sorgudan ve tam proje görünürlüğünde; aylık cetvelin negatif kontrolleri istem, taslak ve Word'de aranır (sınamada ve canlı koşularda 0) |
| Alt kümenin bütünle dilimlenmesi | Yalnızca sunucunun ilan ettiği bölüntüler |
| Tarayıcının düzen alanlarını kötüye kullanması | `boyut` sayılıdır; dönüşüm ve katalog mevcut düzen doğrulamasından geçer; yeni uç yok |
| Word paketinde etkin içerik | Çalışma kitabı sunucuda üretilir; makro, dış bağlantı, OLE ve ActiveX olmadığı sınanır |
| Kaynak tüketimi | Kategori (≤ 12), seri ve dilim sınırları; ek model çağrısı ve arka plan işi yok |
| Model köprüsü | `scripts/planner-model-adapter.mjs` değişmedi; yalıtım ve sınırlar gevşetilmedi |

PR öncesi farkta `innerHTML`, `eval`, `new Function`, alt süreç, ağ çağrısı ya da yeni ortam değişkeni bulunmadı.
Dinamik içe aktarmalar yalnızca kabul betiklerinde ve sınama yardımcılarındadır.

## Taban ve doğrulama

- **Taban (`e5960bd`):** `npm test` 8.861/8.861 (209,6 sn).
- **Bu dal:** sonuçlar aşağıdaki [son kapı](#son-kapı) bölümündedir.
- **Yeni ve güncellenen sınamalar:** `test/ai-executive-report-visualization.test.mjs` (yeni, 13 sınama): aylık
  cetvel ve paket, kırılımın yalnızca bileşen açıkken girmesi, dokuz türün uygunluk ve tekrarsızlığı, Word'de yerel
  grafik ve çalışma kitabı, çizgi kuralı, etiket karşıtlığı, kartlar ve Tablo 1 ile tekrarsızlık, parça–bütün
  sözleşmesi, karşılaştırma kartı, yerleşim, paylar, uzun dönem bütçesi ve kıyas betiği. Bileşen, kompozisyon
  düzenleme, Word, yapı ve kıyas sınamaları yeni sözleşmeye göre güncellendi; hiçbiri gevşetilmedi. Tekrar kuralı
  nedeniyle değişen beklentiler açık `TEKRAR` iddialarıyla yazıldı.
- **Resmî rapor kipi sınaması** (`test/ai-executive-report-writer.test.mjs`): kipin ilk yazım, düzeltme ve dönüşüm
  istemlerinde örnekleriyle bulunduğunu, yazar istemindeki örneğin resmî kipte olduğunu ve konuşma dili kipli geçerli
  taslağın reddedilmediğini gösterir.
- **Sentetik aylık senaryo:** `test/fixtures/monthly-team-report/aylik-ekip-cetveli.json` (64 görev, Ekim
  karşılaştırmalı, negatif kontrollü) ve `test/helpers/monthlyTeamReportScenario.mjs`. 50 görevli haftalık cetvel
  değiştirilmedi ve modele verilmedi.

## Tarayıcı kabulü

Üretim derlemesiyle (`next build` + `next start`), gerçek Chromium'da. Ekran görüntüleri ve indirilen Word
belgeleri incelendi; depoya konmadı.

- **`gorsellestirme` (yeni, 10 senaryo):** 1920, 1440 koyu, 1366 klavye, 1024 koyu, 768, 390, 320 koyu, %200
  yakınlaştırma, büyük yazı ve zorla renk. Her senaryo tek yazım çağrısıdır. Denetlenenler:
  - sorun sayısı ve Türkçe sorun metinleri;
  - Şekil 1'in çizilmemesi ve "Önceki dönem" kartı;
  - kabul edilen türler ve çizgi grafiğin hiç kurulmaması;
  - grafiğin ±1,5 px içinde ortalanması, taşma olmaması ve çizim yüksekliğinin ≤ 560 px olması;
  - boyut oranı, erişilebilir ad ve klavye ile işaretçiyle boyut değişikliği (değerler değişmez);
  - çizgi seçeneğinin gerekçesiyle kapalı olması ve tür dönüşümünün gidiş-dönüşü;
  - kayıt ve bütün sorunlara klavyeyle karar verilmesi;
  - Word'de tür başına yerel grafik, gömülü çalışma kitabı, dış ilişki olmaması, Stüdyo ile aynı boyut oranı ve
    numaralar, iz bırakılmaması.
- **Regresyon kümeleri:** `bilesen`, `kompozisyon`, `sunum`, `yapi`, `kaynakDonusum`, `davranislar`. Sonuçlar
  [son kapı](#son-kapı) bölümündedir.

## Word (LibreOffice çizimi, Microsoft Word değil)

- Kabul betiğinin `gorsellestirme` belgeleri ile canlı ve yeniden oynatılan belgeler çizildi.
- Kompakt yığılmış grafik, başlığı, değerleri ve notlarıyla birlikte sayfada ortalanmıştır (önceki turda başlık ve
  notlar tam genişlikte sola yaslıydı; düzeltildi ve sınandı).
- Kartlar ve Tablo 1 bir kez görünür. Madde işaretli öncelik listesi okunur. Kesik etiket, taşma ve boş sayfa yoktur.

## Canlı vekil koşuları (ön beyanlı, beş vaka, yeniden deneme yok)

Ön beyan 15.12.2026 16:46 UTC'de, koşulardan önce yazıldı. Beş vakanın istem özetleri ön beyanla aynıdır. Koşular
`yazar-istemi-6` ile yapıldı. Bu dal sürümü olan `yazar-istemi-7`, koşulardan sonra yönetici geri bildirimiyle
eklenen kuralları taşır (aşağıda).

Hedefler bölüm bütçeleri toplamı ile rapor bütçesinin kesişimidir. H-K ve A-S için bölüm üst sınırları
(720 ve 2.520) rapor sınırına çekildi. Ölçülen sonuçlar aynı koşulara aittir.

| Vaka | Sonuç | İstek | Önbelleksiz girdi | Önbellek yazma | Önbellek okuma | Çıktı (düşünme) | Süre | Anlatı / hedef | Kritik olgu | İşaret | Bileşen |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H-K | Geçerli | 1 | 2 | 31.967 | 0 | 45.858 (39.015) | 174,6 sn | 626 / 440–700 | 10/12 | 2 (korundu) | faaliyetler sütun (proje tamamlanmaları) |
| H-S | **Reddedildi** (`PLANNER_CALL_COUNT_UNEXPECTED`) | 2 | 6 | 84.985 | 43.646 | 58.957 (49.290) | 217,2 sn | — | — | — | — |
| H-P | Geçerli | 1 | 2 | 28.682 | 7.801 | 46.610 (35.818) | 171,5 sn | 1.280 / 1.400–2.200 | 12/12 | 0 | yok |
| A-S | Geçerli | 1 | 2 | 33.464 | 0 | 39.633 (30.893) | 151,3 sn | 969 / 1.500–2.500 | 12/12 | 0 | kart (tamamlanan + önceki, açık), faaliyetler yatay çubuk, risk vurgusu |
| A-P | Geçerli | 1 | 2 | 28.718 | 7.391 | 43.005 (31.218) | 167,5 sn | 1.386 / 2.520–3.200 | 12/12 | 1 (korundu) | öne çıkanlar sütun, risk vurgusu, öncelikler madde listesi |
| **Toplam** | 4 geçerli, 1 ret | **6** | 14 | 207.816 | 58.838 | 234.063 (186.234) | 882,1 sn | | | | |

- **Bütçe sapması.** Ön beyan toplam 5 istek öngörüyordu; H-S'de köprü ikinci bir sağlayıcı isteği gözledi ve koşuyu
  reddetti. Toplam 6 istektir. H-S'nin bütçe durumu "aşıldı"dır. Vaka yeniden denenmedi.
- **Negatif iz:** Beş istemde 0. Tamamlanan dört taslakta ve Word belgesinde 0, atıfsız paragraf sayısı 0. H-S için taslak ve Word belgesi oluşmadığından bu ölçümler yapılamadı.
- **Karşılaştırma:** aylık vakalarda F1 (tamamlanan 22, önceki 14, fark +8, %57,1) atıflı ve doğru.
- **Eksik kritik olgu (H-K):** KO8 (kilometre taşı M2) ve KO10 (karar K1). Kısa ayrıntıda bekleniyordu; eşik 9/12.
- **İşaretli iddialar:** kıyas betiği ön beyandaki `--yonetici-karari korundu` seçeneğiyle karar verdi; onay ve
  indirme başarılı.

**Ön beyanlı yapısal eşik** (geçerli taslak, negatif iz yok, kritik olgu ≥ 9/12, anlatı ≥ alt sınırın %90'ı):

| Vaka | Sonuç | Gerekçe |
| --- | --- | --- |
| H-K | **Geçti** | 626 sözcük bantta |
| H-S | **Kaldı** | Köprü reddi |
| H-P | **Geçti** | 1.280 = alt sınırın %91,4'ü |
| A-S | **Kaldı** | 969 = alt sınırın %64,6'sı |
| A-P | **Kaldı** | 1.386 = alt sınırın %55,0'ı |

Aylık vakalar kısa kaldı. Model haftalıkta bandı tutturdu, aylıkta tutturamadı. Bu, `yazar-istemi-7`'nin zenginlik
kuralının nedenidir; etkisi canlı olarak ölçülmedi.

### Editoryal değerlendirme (uygulayıcı puanı, bağımsız değil)

Ölçütler ön beyandadır: 1 yönetici özeti, 2 derinlik ve sentez, 3 tekrarsızlık, 4 sayısal bütünlük, 5 görselleştirme
uygunluğu, 6 uzunluk, 7 dil ve üslup, 8 belge sunumu. Puanlar özgün koşu belgelerine (`yazar-istemi-6`) aittir.

| Vaka | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | Gözlem |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H-K | 4 | 4 | 3 | 4 | 2 | 5 | 4 | 4 | İyi sentez. Veri göçü ve canlı geçiş üç bölümde yinelendi; yöntem cümlesi anlatıda. Sunucu Şekil 1'i kartları, model grafiği Tablo 1'i yineledi |
| H-P | 5 | 4 | 2 | 5 | 3 | 4 | 5 | 4 | Çelişki doğru ele alındı (Rota 23 Kasım, ek bilgi 30 Kasım). Üç risk dört bölümde yinelendi; öncelikler düzyazıydı. Şekil 1 kartları yineledi |
| A-S | 4 | 3 | 2 | 5 | 1 | 2 | 4 | 4 | Havale/EFT ve güvenlik duvarı beş bölümde yinelendi; yöntem paragrafı anlatıda; öncelikler düzyazı. Model kartı sunucu kartlarını, grafik Tablo 1'i yineledi |
| A-P | 4 | 4 | 3 | 4 | 3 | 2 | 4 | 4 | Öncelikler madde listesiyle; risk vurgusu yerinde. Grafik Tablo 1'i yineledi; 10 sayfa |

**Dil kipi gözlemi (resmî kip kuralından önce).** Yönetici, düzyazının resmî rapor kipiyle yazılmasını istedi. Dört
geçerli taslağın anlatı ve bileşen metinlerinde konuşma dili kipi baskındı. Sayım, ham yanıtların `metin`
alanlarında yalnızca kabul kaydı için yapıldı. Ürün bu sayımı yapmaz.

| Vaka | `-iyor` çekimi | Resmî çekim (`-mektedir`, `-mıştır`, `-malıdır`) | En sık konuşma dili örnekleri |
| --- | --- | --- | --- |
| H-K | 18 | 0 | ediyor, görünüyor, geliyor |
| H-P | 34 | 5 | gösteriyor, sürüyor, ediyor |
| A-S | 24 | 1 | çıkıyor, görünüyor, alıyor |
| A-P | 42 | 4 | gösteriyor, ediyor, gerektiriyor |

Sayım `-dı` geçmiş zamanını ("15 görev tamamlandı") içermez; o kip de taslaklarda yaygındı.

### Bu dalın kurallarıyla model çağrısız yeniden ölçüm

Dört geçerli vakanın ham yanıtları bu dalın doğrulama kurallarıyla yeniden oynatıldı. Yeni model çağrısı yapılmadı.
Depodaki `oynat` kipi istem özeti uyuşmazlığını reddeder (`KIYAS_ISTEM_UYUSMAZ`) ve bu koruma gevşetilmedi. Ölçüm,
yalnızca bu denetimi atlayan depo dışı geçici bir kopyayla yapıldı. Kopya depoya konmadı. Sonuç `yazar-istemi-7`
ölçümü **değildir**: aynı yanıtın yeni sunucu kurallarından nasıl geçtiğini gösterir.

| Vaka | Kalan bileşenler | Düşen (`TEKRAR`) | Anlatı | Kritik olgu | Onay ve indirme |
| --- | --- | --- | --- | --- | --- |
| H-K | yok | faaliyetler grafiği (Tablo 1'i yineliyor) | 626 | 10/12 | Başarılı |
| H-P | yok | — | 1.280 | 12/12 | Başarılı |
| A-S | risk vurgusu | öne çıkanlar kartı, faaliyetler grafiği | 969 | 12/12 | Başarılı |
| A-P | risk vurgusu, öncelikler madde listesi | öne çıkanlar grafiği | 1.386 | 12/12 | Başarılı |

Dört belgede de Şekil 1 çizilmedi; kartlar ve Tablo 1 bir kez göründü. A-P belgesi (9 sayfa) LibreOffice ile çizildi
ve incelendi: yinelenen grafik yoktur.

## Grafik kapsamı

| Tür | Sözleşme ve uygunluk sınaması | Word (yerel + çalışma kitabı) | Tarayıcı (`gorsellestirme`) | Ürünün sentetik verisinde ulaşılabilir |
| --- | --- | --- | --- | --- |
| Sütun | Evet | Evet | katalog-a | Evet (en az üç değer) |
| Yatay çubuk | Evet | Evet | katalog-b; kompozisyon tablo→grafik | Evet |
| Çizgi | Evet (bitişik üç dönem kabul; iki dönem, sırasız ve boşluklu dönem ret) | **Sınanmadı**: kod yolu E3B/C'den gelir; yerel çizgi grafiğini üreten Word sınaması yok | Ret yolu: iki noktalı çizgi `UYGUNLUK`, seçenek kapalı | **Hayır**: kanıt paketi bugün en çok iki dönem taşır |
| Pasta | Evet | Evet | katalog-b | Evet (bölüntü, ≥ 3 dilim) |
| Halka | Evet | Evet | katalog-a | Evet |
| Yığılmış sütun | Evet | Evet | katalog-c | Evet (çok projeli kırılım) |
| Yığılmış yatay çubuk | Evet | Evet | rapor | Evet |
| %100 yığılmış sütun | Evet | Evet | katalog-d | Evet |
| %100 yığılmış yatay çubuk | Evet | Evet | katalog-e | Evet |

## Kaynak tasarımdan bilinçli sapmalar

- **Aylık Kapsamlı üst sınırı 3.200** (istenen 2.500–4.000). Tek çağrılı yazımın çıktı isteği
  `min(65.536, üst sınır × 6 + 1.500 + 40.960 + (bileşenler açıksa 6.000, kapalıysa 0))` belirteçtir.
  Köprüde `PLANNER_CLAUDE_OUTPUT_CAP` varsayılanı 4.096 iken bu koşularda 64.000 seçildi. Canlı koşularda düşünme
  30–50 bin belirteç tuttu. Üst sınırı yükseltmek kesilme riskini artırır ve gizli ikinci çağrı ya da onarım
  gerektirirdi; ikisi de yasaktır.
- **Şekil 1 kanonik kartlarla çizilmez.** Kaynak tasarım Şekil 1'i sunucu görseli olarak korur. Yönetici geri
  bildirimi aynı değerin kart ve grafikte yinelenmemesini istedi; kartlar aynı üç sayıyı gösterdiğinden dağılım
  ayrıca çizilmez. Kartları göstermeyen bir kurumsal stilde Şekil 1 önceki gibi çizilir.
- **Doğrulanmış hedef kartı uygulanmadı.** Kanıt paketinde hedef değer yoktur; uydurulmaz.
- **Kart varyantları:** karşılaştırma ve pay varyantları uygulandı. Dağılım varyantı kanonik kartlarla kurulmaz
  (aynı değerler).
- **Model tabloları ile Tablo 1'in ayrımı** yalnızca istem kuralıdır: tablolar `TEKRAR` kuralına girmez, çünkü kesin
  değeri karar bağlamıyla veren ayrı roldedir.

## Bilinen sınırlar

- Canlı koşular `yazar-istemi-6` ile yapıldı. Bu daldaki `yazar-istemi-7` (zenginlik, tekrarsızlık, madde listesi ve
  sunucu görselleri kuralları) ve stil tonundaki resmî rapor kipi canlı olarak ölçülmedi. Ek canlı koşu yalnızca
  kullanıcı onayıyla yapılır.
- Resmî kip yalnızca istemle istenir ve sunucuda denetlenmez. Model kipi tutmazsa yönetici düzenleme ya da "Bilgin
  ile düzenle" (aynı tonu taşıyan düzeltme istemi) ile düzeltir.
- Aylık vakalar uzunluk eşiğini geçemedi (%65 ve %55). Tekrarsızlık istem kuralına ve sunucunun bileşen denetimine
  dayanır; anlatıdaki tekrar mekanik olarak denetlenmez.
- Çizgi grafik üründe ulaşılamaz: eğilim için en az üç dönem gerekir ve paket en çok iki dönem taşır. Word'deki
  çizgi grafiği otomatik sınamayla kapsanmıyor.
- Varsayılan sentetik tohum ince olduğundan Stüdyo yolculuklarında yalnızca bir yinelemesiz grafik kurulabilir;
  zengin türler katalog kümeleriyle sınanır.
- Uygulayıcı editoryal puanları bağımsız değerlendirme değildir.

## Dış ön koşullar (yapılmadı)

Microsoft Word görsel kabulü, gerçek ekran okuyucu (WCAG 2.2 AA), kurum içi model nitelendirmesi, gerçek SQL Server,
resmî kurumsal kimlik, gerçek donanımda başarım, kör ve bağımsız editoryal değerlendirme, pilot ve üretim kabulü.

## Son kapı

Değişiklikler sabitlendikten sonra, bu dalın son kaynağıyla:

| Kapı | Sonuç |
| --- | --- |
| `npm test` | **8.876/8.876** (taban 8.861; son kaynakla 294,9 sn) |
| `npm run lint` | Temiz |
| `npm run build` | Başarılı (son kaynakla; tarayıcı kümeleri `next start` üretim sunucusunda, aşağıdaki nota bakınız) |
| `git diff --check` | Temiz |
| `gorsellestirme` | **10/10** |
| `bilesen` | **13/13** |
| `kompozisyon` | **12/12** |
| `sunum` | **16/16** |
| `yapi` | **19/19** |
| `kaynakDonusum` | **24/24** |
| `davranislar` | **84/84** |

Tarayıcı kümeleri resmî kip değişikliğinden önceki derlemeyle koşuldu. Değişiklik yalnızca stil tonunu ve istem
metnini etkiler; stil belgesi çalışma anında okunur ve tarayıcı senaryoları model çağırmaz. Son kaynağın derlemesinde
`gorsellestirme` masaüstü 1920 senaryosu yeniden koşuldu ve geçti. Çizgi dönem düzeltmesinden (PR sonrası) sonra
yeniden derlendi ve `gorsellestirme` dizüstü 1366 klavye senaryosu geçti.

Belge çizimi (LibreOffice): kabul kümesinden 3 belge (21 sayfa), canlı 4 belge (33 sayfa), bu dalın kurallarıyla
yeniden oynatılan 4 belge (30 sayfa: H-K 6, H-P 8, A-S 7, A-P 9).

### Son turda bulunan ve düzeltilen kusurlar

- **Word'de dar grafiğin başlığı ve notları** tam genişlikte sola yaslıydı. Şimdi çizimle aynı genişlikte
  girintilidir ve sınanmıştır. Stüdyo'da da başlık, değerler ve notlar aynı kutuya alındı.
- **Halka grafikte şekil başlığı** gösterge listesine yapışıktı; araya boşluk eklendi.
- **Resmî rapor kipi** (yönetici geri bildirimi): stil tonuna eklendi; yazar istemindeki konuşma dili örneği
  düzeltildi. Yeni sınama, kuralın üç istemde de örnekleriyle bulunduğunu ve ürünün kipi sözcük kalıbıyla
  denetlemediğini gösterir. İstem baytlarını sabitleyen üç sınamanın özeti bilinçli değişiklik olarak yeniden ölçüldü:
  - yazar iletilerinin 48 senaryo özeti;
  - S01 kaynaksız ileti özeti;
  - düzeltme iletilerinin 4I-E4A baytları. Bunlar önceki ton yerine konunca birebir döner.

  Kanıt ve kapanış iletilerinin özetleri değişmedi.
- **Tablo 1 ile tekrar.** Proje tamamlanmalarını yeniden çizen model grafiği artık `TEKRAR` ile düşer. Etkilenen
  sınamalar açık `TEKRAR` iddialarıyla güncellendi.
- **Kabul betiği beklentileri** yeni sözleşmeye göre güncellendi; ürün değişmedi:
  - Yapılandır kartında Şekil 1 "Bu sunumda yok"tur.
  - Ölçüden grafik kurarken dönem ölçüsü ile anlık ölçü aynı grafikte birleşmez; yolculuk aynı dönemli üç proje
    ölçüsü seçer.
  - Bölüm sonundaki alt başlığın tek içeriği olan liste kaldırılamaz. Yolculuk bu reddi ve nedenini doğrular, önce
    alt başlığı kaldırır.

### PR sonrası inceleme

PR denetimleri: Quality (`test-and-build`, Windows ve macOS planlayıcı işleri), CodeQL, bağımlılık incelemesi ve
Revix Security başarılı. Codacy zorunlu bir denetim değildir ve `action_required` verdi. Codacy'nin 20 notunun her
biri okundu.

**Düzeltilen notlar.**

- **Çizgi grafikte boşluklu dönemler** (Revix önerisi). Kural "en az üç ardışık dönem" diye belgelenmişti. Kod
  yalnızca dönemlerin sıralı ve örtüşmeyen olmasını denetliyordu; Temmuz, Ekim ve Kasım gibi boşluklu bir dizi
  kesintisiz eğilim gibi çizilebilirdi. Artık her dönem bir öncekinin bittiği günün ertesinde başlamalıdır. Kusur
  ürünün bugünkü verisinde gizliydi, çünkü paket en çok iki dönem taşır. Sınama boşluklu diziyi, artık yıl ve yıl
  dönümünde bitişik dönemleri ve örtüşen dönemi kapsar.
- **Sınamada kurulan iki düzenli ifade** (Codacy, güvenlik). Değerler sınamanın hesapladığı tam sayılardı. Yine de
  aynı sıkılıkta düz metin denetimine çevrildiler.

**Değiştirilmeyen notlar.**

- Kaydedilmiş sentetik fikstürü sabit yoldan okuyan sınama yardımcısı (dosya yolu uyarısı).
- Yazar istemindeki `<o projenin acik ölçüsü>` yer tutucuları ("HTML benzeri şablon"). Metin modele düz metin
  olarak gider ve HTML olarak hiç çizilmez.
- `86_400_000`: geçerli ES2021 sayı ayırıcısıdır; çözümleyicinin ayrıştırıcısı onu tanımıyor.
- `StudioComponents.jsx` satırı zaten şablon dizgesidir.
- Bayt özeti sınamalarında `JSON.stringify` uyarıları. Diziler sabit sırayla kurulur; özet, gönderilen JSON'un tam
  baytlarını sabitlemek içindir.
- Nesne değişmezini "gereksiz blok" sanan not.
- Yedi karmaşıklık notu. Bunlar `assembleSectionComponents`, `reportServerShownValues`, `partWholeIssue`,
  `comparisonCardIssue`, kanıt paketinin `assemble` adımı, kıyas betiği ve bir sınamadır. Bölmek, tarayıcıda ve
  Word'de doğrulanmış davranışı yeniden açmayı gerektirir; bu PR'da yapılmadı.
