# Bilgin 4I-E3A — Rapor bileşenleri sözleşmesi ve sunum tercihleri kabul kaydı (10.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Ham model
> yanıtları, ekran görüntüleri, indirilen Word belgeleri, PDF çizimleri ve köprü defterleri depoya konmadı; depo dışındaki
> sentetik kabul dizininde tutuldu. Bu kayıt kurum içi model nitelendirmesi ya da üretim kabulü **DEĞİLDİR**.

| Alan | Değer |
| --- | --- |
| Taban | `main` @ `404af06` (PR #138, 4I-E2 birleştirmesi) |
| Ortam | Linux kapsayıcı, Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi; gerçek SQL Server kullanılmadı |
| Tarayıcı | Playwright 1.63.0, kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2.7.2 (DOCX → PDF → sayfa görüntüleri), her sayfa görsel incelendi |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü (`scripts/planner-model-adapter.mjs`), `scripts/haftalik-ekip-raporu-kiyasi.mjs` üzerinden; yalnızca yalıtılmış geliştirme kabulü. Üretim model kaydı ve nitelendirme politikası değişmedi |

## Katman özeti

Bu tablo ilk kabulün ve ilk inceleme düzeltmelerinin tarihsel sonuçlarını gösterir. Sözleşme ve kıyas satırları
`5b7e49a3` revizyonuna, 8.583 sınamalık tam paket `4758b603` kaydına aittir. Sonraki revizyonlarda eklenen
senaryolar bu sonuçlara eklenmedi.

| Katman | Kapsam | Sonuç | Kanıt |
| --- | --- | --- | --- |
| A — sözleşme | `rapor-bileseni-1` (sekiz tür, kimlik, sahiplik/köken, tipli değer, tablo/kart/grafik, metin, gönderge, bölüm kuralları, v1/v2 izdüşümü ve v1 izdüşümünün v1 kurallarıyla doğrulanması, verilme geçmişinden kimlik) ve `bolum-sunumu-1` (varsayılan, tekli, çoklu, tümü, tekrar, ret kodları, rol zorunluluğu, bölüm yaşam döngüsü); üretimin yeni alanları reddetmesi; üretim kodunun saf modülleri içe aktarmaması | 22/22 | `test/ai-executive-report-component-contract.test.mjs` |
| B — bütünleşme | Gerçek Stüdyo hizmeti, kanıt, plan, yazar, ayrıştırıcı, kaynak oturumu, kompozisyon, onay ve Word; yalnızca model yanıtı belirlenimci | 30/30 | `test/ai-executive-report-component-integration.test.mjs` |
| B′ — sunum ve plan | Sunum bileşen durumları, rapor planı, gerçek v1/v2 kompozisyonuyla uyum, Yapılandır DOM durumları | 11/11 | `test/ai-executive-report-presentation-plan.test.mjs` |
| B″ — 50 görevli kıyas | Cetvel tutarlılığı, belge metinleri, Kapsamlı/Standart seçim, ölçü toplamları, kaynak ve hariç belge, Rota/kaynaklı taban, değerlendirici (ölçülmemiş Word belgesi `null`), kıyas betiğinin kayıt dizini yineleme koruması, uçtan uca onay ve Word | 11/11 | `test/ai-executive-report-weekly-team-benchmark.test.mjs` |
| C — tarayıcı | Üretim derlemesi; `sunum` kümesi 15 senaryo (1920/1366/1440/1024/960@2x/768/390/360/320; açık/koyu; mor, petrol, kehribar, gül vurgu; %125 yazı; %200 yakınlaştırma; klavye ve hareket azaltma; zorunlu renkler; stil yüklenemedi; dokunmatik) | 15/15 | `node scripts/kurumsal-arayuz-kabul.mjs <dış-dizin> sunum` |
| C — mevcut kümeler | `yapi` ve `davranislar` | `yapi` 19/19; `davranislar` 83/84 (düşen `takvim-gunu-419` Stüdyo dışı; tek başına 3/3 geçti) | aynı betik |
| D — Word | 6 kabul belgesi ve 50 görevli canlı belge: 7 belge, 26 sayfa | Taşma, kesik tablo, bozuk başlık ya da işaret izi yok | Depo dışı |
| E — canlı vekil | 2 sağlayıcı isteği: belge metinleri ve 50 görevli rapor | İkisi de ilk istekte geçerli; rapor onaylandı ve indirildi | `canli-model-kullanimi.json` |
| E′ — yeniden oynatma | Aynı ham yanıt, model çağrısı yok | Aynı istem ve yanıt özeti, aynı ölçüm | `canli-model-kullanimi.json` (`yeniden_oynatma`) |
| Regresyon | Tam paket, lint, derleme, `git diff --check`, 48 senaryoluk E1 bayt eşitliği | 8.583/8.583 (inceleme düzeltmelerinden sonra); temiz; başarılı; temiz; özet değişmedi | CI |

48 senaryoluk E1 yazar iletisi özeti (`LEGACY_WRITER_DIGEST`) değişmedi:
`17e7d45df9613fda056181aa01019f2cd14b43926f1061bdcac637d209243992`. Kompozisyon v1/v2 sınamaları, Word sınamaları ve
fikstür özetleri de değişmeden geçti. E3A üretim yazım yolunu, yapılandırma sürümünü ve kompozisyon sürümünü
değiştirmez.

## Katman B senaryoları (özet)

30 senaryo `bileşen-01`…`bileşen-30` olarak adlandırılmıştır. Kapsanan eksenler:

- **Kapsam:** kişi, ekip, birim, müdürlük, direktörlük, tek proje, çoklu proje; **yaklaşım:** bugünkü yapı, akıllı,
  faaliyet, proje, program/portföy, karma; **kip:** akıllı ve özelleştirilmiş (altı özel bölüm, 100 karakterlik başlık,
  yeniden sıralama, kapatılmış isteğe bağlı bölüm).
- **Sunum:** Anlatı odaklı, Dengeli, Veri zengin; Kısa/Standart/Kapsamlı; açık kapak ve uzun künye; hazır ayar.
- **Kaynaklar:** kaynaksız, tek DOCX otomatik yerleşim, DOCX + PDF + XLSX + ek bilgi çoktan çoğa atama, beş belge sınırı
  ve altıncının reddi, rapor dışı belge, silinen belge ve süresi dolan oturum, çelişen kaynaklar.
- **Yaşam döngüsü ve güvenlik:** bayraklar kapalı, başka kullanıcı, eski taslak, kanonik eşdeğer kayıt, yeniden
  oluşturma, iptal, geçersiz model yanıtı (yeniden deneme yok), iddia kararları (açık işaret onayı engeller, karar
  sürüme bağlı, içerik değişikliği kararı düşürür), onayın kompozisyon özetine bağlılığı.

Her senaryoda gerçek kompozisyon `rapor-bileseni-1`'e kayıpsız izdüşer, `bolum-sunumu-1` tercihleri gerçek yapıya karşı
doğrulanır ve üretim yolu (yapılandırma, kayıt, Word) E3A alanı taşımaz.

## 50 görevli haftalık ekip raporu kıyası

**Senaryo:** sentetik "Dijital Dönüşüm Ekibi". Ekip lideri bir üst yöneticiye bağlıdır; 10 ekip üyesi, 4 iş akışı (saha
kurulumu, veri platformu, siber güvenlik, destek), dönem 02–08 Kasım 2026, rapor tarihi 09 Kasım 2026. Haftalık, ekip
kapsamı, Kapsamlı ayrıntı, görev notları dahil, üst yönetim okuru.

**Gerçeklik cetveli** (`test/fixtures/weekly-team-report/haftalik-ekip-cetveli.json`) model koşusundan **önce**
hazırlandı ve isteme hiçbir zaman konmaz. İçeriği: 50 yetkili görev (19 tamamlanan, 15'i dönem içinde; 31 açık; 7
geciken; 8 yaklaşan; 6 kilometre taşı; 12 notlu görev; 4 bağımlılık), 4 başarı, 3 risk, 3 kilometre taşı, 2 karar,
1 Rota-belge çelişkisi, 3 kaynak örtüşmesi, 12 kritik olgu ve iş akışı/sorumlu dağılımları. **Negatif kontroller:**
ekip dışı sorumlu, kapalı proje, silinmiş görev, kesit sonrası görev, atanmamış görev ve rapor dışı bırakılan belge;
bayt düzeyinde aranır. Silinmiş görev benzersiz başlığıyla, diğer kontroller kendi izleriyle ölçülür.
Cetvelde G19’un gerçekleşen başlangıcı 2 Kasım 2026, bitişten başlangıca bağlı olduğu G15’in gerçekleşen
bitişi 5 Kasım 2026’dır. Bu tarih farkı planlanan bağımlılık ile gerçekleşme arasındaki tutarsızlığı gösterir.
Tarihsel cetvel ve ölçüm karşılaştırılabilirliği için iki tarih ve bağımlılık kaydı korunur.

**Belgeler:** yönetici notu (Y0), DOCX toplantı notu (Y1), metin tabanlı PDF (Y2), XLSX gösterge çizelgesi (Y3; sayılar
cetvelden, açıklama sütunu modelden) ve hariç tutulan DOCX (Y4). Metinler Haiku 5.5 ile tek istekle üretildi ve
`belge-metinleri.json` olarak depoya kondu; cetvelle tutarlılığı (zorunlu olgular, çelişki, hariç belge izi) sınanır.
Baytlar sınamada belirlenimci olarak üretilir.

**Kanıt seçimi (model çağrısı yok):**

| Ayrıntı | Kaynak | Uygun görev | Pakete giren | Dışarıda kalan | Not | Yazar istemi (karakter) |
| --- | --- | --- | --- | --- | --- | --- |
| Kapsamlı (sınır 60) | Yalnız Rota | 50 | 50 | 0 | 12 | 44.553 (4 ileti) |
| Kapsamlı (sınır 60) | Rota + 4 kaynak | 50 | 50 | 0 | 12 | 51.920 (5 ileti) |
| Standart (sınır 45) | Yalnız Rota | 50 | 45 | 5 | 12 | 43.449 (4 ileti) |
| Standart (sınır 45) | Rota + 4 kaynak | 50 | 45 | 5 | 12 | 50.816 (5 ileti) |

Standart'ta dışarıda kalan 5 görev engelli, geciken ya da kritik değildir; gösterge ölçüleri (ör. açık görev 31) bütün
yetkili kapsamdan hesaplanmaya devam eder. Kaynak eklemek Rota kanıt iletilerini ve tamlık özetini değiştirmez.
Negatif kontrollerin izi ve başlığı hiçbir yazar iletisinde yoktur. Sınırlar yükseltilmedi.

**Canlı koşu (Kapsamlı, kaynaklı, tek istek):** geçerli taslak; ilk denemede onaylandı ve indirildi (81.260 bayt);
işaretli iddia 0.

| Ölçü | Değer |
| --- | --- |
| Yetkili / kapsamda uygun / modele giden / dışarıda kalan görev | 50 / 50 / 50 / 0 |
| Atıf yapılan görev | 40 / 50 |
| Atıf yapılan belge | Y0, Y1, Y2, Y3 (Y4 hariç ve hiç görünmedi) |
| Paragraf / atıfsız paragraf | 18 / 0 |
| İddia kaydı | 50 (39 `nesnel_olgu`, 11 `desteklenen_yorum`) |
| Atıfla izlenen kritik olgu | 12 / 12 (B1–B4, R1–R3, M2, M3 görev atfıyla; K1, K2, C1 belge atfıyla) |
| Negatif iz: ileti / taslak / Word | 0 / 0 / 0 |
| Özgün ölçümde taslak genelinde bulunan görev başlığı | 20 |

**Ölçümün sınırı:** kritik olgu ölçüsü yapısal izlenebilirliktir (olguyla ilgili görevin ya da belgenin atıfla
anılması); cümlenin olguyu doğru söylediğini kanıtlamaz. Türkçe anlam için düzenli ifade ya da anahtar sözcük
kullanılmadı. Anlamsal doğruluk aşağıdaki insan incelemesiyle değerlendirildi.

**İnsan incelemesi (tek okuyucu, kör değil):**

- Dönem sayıları, gecikme gün sayıları ve gecikme oranı (%22,6) cetvelle uyumlu.
- C1 cetvelinde Rota kaydı ile Y1 toplantı notu 23 Kasım tarihinde uyuşur. Y0 yönetici notunda 30 Kasım’a
  kaydırma olasılığı ve 13 Kasım karar tarihi yer alır. Saklanan ölçüm C1 için kaynak atfını gösterir.
- Rapor dışı belge hiçbir biçimde kullanılmadı; negatif kontrol görevleri anılmadı.
- **Kusurlar:** (1) uç nokta lisansı ile uzak masaüstü lisansı arasında kaynakta olmayan bir bağlantı kuruldu; (2) yönetici
  notundaki 13 Kasım tarihi "görev notlarına" atfedildi (atıf göndergesi doğruydu); (3) ana tespit bölümler arasında
  tekrarlandı. Özgün ölçümdeki 20 başlık taslak alanlarının tamamında aranmıştı. Yalnız anlatıyı tarayan güncel
  ölçümle bu tarihsel sayı yeniden hesaplanmadı.
- Bunlar istem ve kurum içi nitelendirmede ele alınacak içerik gözlemleridir; sunucuya mekanik Türkçe kuralı eklenmedi.

**Word:** 9 sayfa (kapak, anlatı, gösterge kartları, Şekil 1, Tablo 1, riskler, öncelikler, genel sonuç, Kaynak ve
Yöntem Notu, 4 sayfalık Ek A'da 50 görev). Engelli görevler Word'de "Devam ediyor" görünür: Rota'nın kalıcı durum
normalleştirmesi (`blocked` → `in_progress`) ürün davranışıdır, E3A değişikliği değildir.

**Yeniden kullanım:** `node scripts/haftalik-ekip-raporu-kiyasi.mjs <kip> --kayit <depo-dışı-dizin>`; kipler
`belgeler`, `taban`, `kosu`, `oynat`. `--ayrinti` yalnızca `taban`, `kosu` ve `oynat` kiplerinde kullanılır.
`taban` ve `oynat` çevrimdışıdır ve sağlayıcı kimlik bilgisi gerektirmez. `taban` hem yalnızca Rota hem ek kaynaklı
varyantı ölçer ve `belge-metinleri.json` fikstürünü gerektirir. Kayıt dizini operatörün denetiminde olmalı ve
yardımcı günlük için olağan dosya kullanmalıdır.

`kosu` ve `belgeler` için Claude CLI ve köprünün yalıtılmış evinde geçerli kimlik doğrulaması gerekir.
Köprü `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` ve `CLAUDE_CODE_OAUTH_TOKEN` değişkenlerini devreder.
Olağan CLI oturumu yalıtılmış eve taşınmaz. Kimlik doğrulamasını canlı denemeye yer ayırmadan önce hazırlayın.
`kosu` ve `belgeler` ön denetimden sonra bir canlı çağrı için yer ayırır. Yeniden deneme ve model yükseltme
yapılmaz. Kayıt dizinine köprünün döndürdüğü yanıt metni yazılır. Sağlayıcı zaman aşımında veya köprü
hatasında kısmi metin dönmeyebilir. Köprü önceki harcamayı denetler, istenen çıktı
sınırını ve süre aşımını çağrı öncesinde ayarlar. İstek sayacı köprüde gözlenen ayrı asistan ileti kimliklerinden
türetilir. Ağ düzeyindeki istek sayısı bu sayaçtan doğrulanamaz. Önbelleksiz girdi (önbelleğe yazılanlar dahil) ve
çıktı kullanımı çağrı sonrasında defterden ölçülür. İlk isteğin önbelleksiz girdisi gönderimden önce bilinmez.

`belgeler` üretim kaydını yazdıktan sonra doğrulanmış fikstürü etkinleştirir. İki dosya ayrı ayrı yayımlanır.
Süreç iki dosyanın yayımı arasında kesilirse önceki fikstür etkin kalır. Üretim kaydıyla etkin fikstürün
eşleşmesi için yanıt özetlerini karşılaştırın.

Y3 açıklamalarının uzunluğu ve zorunlu sentetik olgu parçaları otomatik doğrulanır. Tek cümle yönergesi editoryal
bir ölçüttür. Tarihsel Y1 toplantı notunda katılımcı listesi yer almaz. Kayıt özgün model metnini korur.

İşaret kararı açık `--yonetici-karari korundu` seçeneğiyle uygulanır. Onay bekleyen taslak, beklenmeyen onay hatası,
onay sonrası indirme hatası ve başarılı indirme ayrı kaydedilir. `oynat` model çağrısı yapmaz. Kabul için tamamlanmış
özgün koşu ölçümü, doğrulanmış bütçe ve eşleşen kıyas, cetvel, ayrıntı, istem ve yanıt gerekir. Özgün kullanım
doğrulanamazsa veya bütçe aşılmışsa oynatma kabul edilmez. `oynat-olcumu.json` son oynatmanın sonucunu
tutar. Özgün koşu kayıtları korunur. `kosular.jsonl` yardımcı özettir. Yazma hatası uyarı üretir. Bütçe
doğrulamasında sağlayıcı kullanım defteri ve özgün koşu ölçümü kullanılır. `taban` her ayrıntının ölçümünü ayrı
`taban-<ayrinti>-olcumu.json` dosyasına yazar. Yeni ölçümlerde görev sayısı yanında seçilen görev kimlikleri ve
yakalanan yazar iletilerinin karakter sayısı da saklanır.
Yukarıdaki canlı ölçüm ve yeniden oynatma, kayıtlı tarihsel sonuçlardır. CI belirlenimci sınamaları çalıştırır.

## Katman D — Word görsel kabulü

| Belge | Ayar | Sayfa | Gözlem |
| --- | --- | --- | --- |
| veri-zengin | Veri zengin, varsayılan kapak | 3 | Kartlar, Tablo 1, Ek A |
| dengeli | Dengeli | 2 | Ek yok |
| anlati-odakli | Anlatı odaklı | 2 | Sunucu görseli yok, yalnızca kaynak notu |
| kapsamli-ekler | Dengeli, Kapsamlı | 3 | Ek A |
| ozel-yapi | Özel yapı ("Tedarik ve Lisanslar"), riskler kapalı, kaynak atamalı | 4 | Özel bölüm sırası, kapalı bölüm yok |
| beyaz-kapak | Açık kapak, 116 karakterlik başlık, Kapsamlı | 3 | Başlık kapakta 3 satıra sarıldı, taşma yok |
| 50 görevli canlı | Veri zengin, Kapsamlı, kaynaklı | 9 | Yukarıda |

İki kapak, uzun başlık, kaynaklı ve kaynaksız, yoğun ve seyrek belgeler kapsandı. `word/comments.xml` yok; işaret, iddia
ya da negatif kontrol izi yok.

## Bilinçli olarak yapılmayanlar

- İkinci (seyrek/çelişkili) canlı durum koşulmadı; Standart seçimi belirlenimci ölçüldü.
- Bileşen ve bölüm sunum sözleşmeleri üretime bağlanmadı (yeni uç, bayrak, yapılandırma ya da kompozisyon sürümü yok);
  bağlama E3B'dedir.

## Bekleyen dış ön koşullar

4I-B kurum içi model nitelendirmesi; Microsoft Word görsel kabulü; gerçek ekran okuyucu sınaması; gerçek SQL Server
doğrulaması; resmî logo ile markalı kabul; kör editoryal değerlendirme.
