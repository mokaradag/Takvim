# Bilgin 4I-E2 — Dinamik rapor yapısı ve kaynak yerleşimi kabul kaydı (07.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Belge adları,
> yönetici notları, özel başlık metinleri, model yanıtları, ekran görüntüleri ve indirilen Word belgeleri depoya
> konmadı. Bu kayıt kurum içi model nitelendirmesi ya da üretim kabulü **DEĞİLDİR**.

| Alan | Değer |
| --- | --- |
| Ortam | Linux kapsayıcı, Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi; gerçek SQL Server kullanılmadı |
| Tarayıcı | Playwright 1.63.0, kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2.7.2 (DOCX → PDF → sayfa görüntüleri) |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü (`scripts/planner-model-adapter.mjs`); yalnızca yalıtılmış geliştirme kabulü, üretim model kaydı ve nitelendirme politikası değiştirilmedi |
| Commit | Bu kaydı taşıyan commit |

## Katman özeti

| Katman | Kapsam | Sonuç | Kanıt |
| --- | --- | --- | --- |
| A — sözleşme | `rapor-yapisi-1`, yaklaşım önerisi, başlık/amaç doğrulaması, eşleme, plan ve istem, taslak bölüm izni, kompozisyon v1/v2, düzeltme, Word özelliği, 48 senaryoluk E1 bayt eşitliği | 27/27 | `test/ai-executive-report-structure-contract.test.mjs` |
| B — bütünleşme | Gerçek Stüdyo hizmeti, kanıt, plan, yazar, çıkarıcı, kompozisyon ve Word; yalnızca model yanıtı belirlenimci | 30/30 | `test/ai-executive-report-structure-integration.test.mjs` |
| İşaretleme | İddia kaydı işaretleme: katı yol değişmez, Stüdyo kurtarma, onay kapısı, karar ve geri alma, Word'de iz yok, gizlilik, düzenleyici süslemeleri, açıklama kartı | İlk işaretleme koşusu ([91ffecf6](https://github.com/mokaradag/Takvim/commit/91ffecf6)): 19/19 ve kart DOM sınaması | `test/ai-executive-report-claim-flags.test.mjs`, `test/ai-executive-report-studio-workspace.test.mjs` |
| C — tarayıcı | Üretim derlemesi, 16 senaryo (2'si iddia işaretleme), 13 görünüm/tema bileşimi, %125 yazı, %200 yakınlaştırma, hareket azaltma | 16/16; ilk E2 koşusunda `davranislar` 85/85; işaretleme sonrası güncel dalda 82/84 (Stüdyo dışı 2 senaryo yük altında düştü, tek başına 3/3 geçti) | `node scripts/kurumsal-arayuz-kabul.mjs /tmp/rota-rapor-kabul yapi` |
| D — Word | LibreOffice ile 7 kabul belgesi (18 sayfa), 3 canlı belge (12 sayfa) ve yeniden oynatılan C2 belgesi (4 sayfa); her sayfa görsel incelendi | Taşma, kesik tablo, bozuk başlık ya da işaret izi yok | Depo dışı |
| E — canlı vekil | 8 senaryo, tek çağrı, yeniden deneme ve model yükseltme yok | Koşu anında 3 geçerli taslak, 5 sözleşme reddi | `canli-model-kullanimi.json` |
| E′ — yeniden oynatma | Aynı 8 ham yanıt, işaretleme kipindeki Stüdyodan; model çağrısı yok | 8/8 kullanılabilir taslak (5'i yönetici kararıyla) | `canli-model-kullanimi.json` (`yeniden_oynatma`) |
| Regresyon | Tam paket, lint, derleme, `git diff --check` | 8.407/8.407; temiz; başarılı; temiz | CI |

48 senaryoluk E1 yazar iletisi özeti (`LEGACY_WRITER_DIGEST`):
`17e7d45df9613fda056181aa01019f2cd14b43926f1061bdcac637d209243992`. Özet, değiştirilmemiş `main` üzerinde hesaplandı ve dalda
yapı verilmeden ya da eşdeğer yapıyla birebir aynı çıktı.

## Katman B senaryoları

| Kimlik | Girdi değişkenleri | Beklenen ve gerçekleşen |
| --- | --- | --- |
| yapı-01 | yapı yok / akıllı varsayılan / kurumsal sıradaki özel kip | Aynı iletiler ve aynı belge |
| yapı-02…05 | ekip, tek proje, çoklu proje; faaliyet, proje, program/portföy, karma | Öneri kapsam türünden; yönetici kararı uygulanır; kapsam ve kanıt değişmez |
| yapı-06…08 | özel faaliyet ve konu bölümleri; yeniden adlandırma ve sıra; altı özel bölüm (12 anlatı bölümü), yedinci ret | Plan, kompozisyon ve Word sırası yöneticinin sırası; açılış ve kapanış sabit |
| yapı-09 | eşdeğer, ayrılmış, 100 karakteri aşan başlık | Model çağrısı olmadan 400 |
| yapı-10…12 | bölüme atama, izinsiz atıf, çoktan çoğa ve ek bilgi ataması | İzinli atıf kabul; izinsiz atıf taslak üretmez |
| yapı-13…17 | belge, ek bilgi ve bütün kaynaklar hariç; hariç belgenin silinmesi; çelişen karar | Hariç içerik yazara, özete ve Word’e ulaşmaz. Aynı kaynak için çelişen kararlar reddedilir. |
| yapı-18…22 | bilinmeyen, kaynaksız, silinmiş, süresi dolmuş; akıllı kipte ve kapalı bölüme atama | 409 `SOURCE_MAPPING_UNKNOWN`, 410 `SOURCE_SESSION_EXPIRED`, geçersiz atamada 400; sessiz yeniden atama yok |
| yapı-23…27 | elle düzenleme ve onay; güvenilmez başlık; düzeltme; yapılandırma yankısı; eski taslak | v2 korunur; onay kompozisyon özetine bağlı; başlık yalnızca veri; v1 okunur |
| yapı-28…30 | günlük gizliliği; olay akışı; hariçle kaynak notu sayısı | Başlık, amaç, not ve dosya adı günlüğe yazılmaz; olay yalnızca alan yolunu taşır |

## Katman C senaryoları (tarayıcı)

| Senaryo | Görünüm | Tema / ayar | Doğrulanan |
| --- | --- | --- | --- |
| akilli-oneri | 1920×1080 | açık | Kapsam türünden öneri ve gerekçe; yönetici değiştirebilir |
| ozel-bolumler | 1440×900 | koyu | Özel bölüm ekleme, sıra, Word başlıkları |
| kaynak-atama | 1366×768 | açık | Bölüme atama ve özel bölüm açıp atama; izinli kaynak listesi |
| bolum-kaldirma | 1366×600 | koyu | Atanmış bölüm kaldırılırken kaynak kararı |
| istege-bagli-kapatma | 1024×768 | açık | Kapatılan bölümdeki atama için karar |
| gecersiz-baslik | 768×1024 | koyu | Eşdeğer/yinelenen başlıkta alan hatası ve odak |
| sinir | 390×844 | açık | Altı özel bölüm sınırı, yatay taşma yok |
| kip-donusu | 360×640 | koyu | Kip değişiminde kaybolacak tercihlerin onayı |
| eskimis-yerlesim | 320×640 | açık | Kaldırılmış kaynağa bağlı eşleme işaretlenir, gönderilmez |
| buyuk-yazi | 1440×900 | %125 yazı | Kırpma ve taşma yok |
| yakinlastirma-200 | 960×540, 2× | koyu | %200 eşdeğerinde kart kullanılabilir |
| klavye | 1366×768 | hareket azaltma | Kip seçimi, Tab ile sıra düğmesine erişim ve taşıma sonrası görünür odak |
| geriye-uyum | 1366×768 | koyu | Yapı dokunulmadan E1 akışı ve belge |
| portfoy | 768×1024 | açık | Çoklu proje kapsamında portföy yaklaşımı |
| isaretli-iddia | 1440×900 | açık | 4 işaret, 3 dalgalı çizgili ifade; fareyle açılan açıklama kartı ve Esc; düzenlenen ifadenin işareti açık kalır ve "bulunamadı" açıklaması görünür (09.12.2026 öncesi: düzenlemeyle kapanan işaret); İncele adımında onay engeli; karttan ve klavyeyle "İnceledim, kararımı verdim"; içerik değişikliğiyle kararların düşmesi ve yeniden karar; onay ve Word'de iz yok |
| isaretli-iddia-koyu | 1366×768 | koyu, hareket azaltma | Aynı akış koyu temada |

İlk koşudaki altı hata kabul betiğinin zamanlamasındandı (başlıklar tuval çizimi bitmeden okunuyordu). Bu, betikte
düzeltildi; ürün kodunda değişiklik gerekmedi. İşaret senaryolarının ekran görüntüleri incelendi. Karar anının ham ISO
biçiminde görünmesi ve İncele menüsündeki "İşaretli ifade" etiketinin dar sütuna kayması düzeltildi; küme yeniden geçti.
Ekran görüntüleri ve ölçümler depo dışında tutuldu.

## Katman E — canlı vekil gözlemi

Sentetik belgeler: faaliyet notu (DOCX), gösterge çizelgesi (XLSX), saha testi tutanağı (PDF), Rota ile çelişen
tedarikçi yazısı, entegrasyon notu ve hariç tutma işaretli bir belge. Her senaryo tek yazım çağrısıdır.

| Senaryo | Kapsam / kip / yaklaşım | Kaynak yerleşimi | Sonuç | Neden |
| --- | --- | --- | --- | --- |
| C1 | ekip, yapı yok | — | Geçerli; onay ve indirme (3 sayfa) | — |
| C2 | müdürlük, özel, faaliyet; yeniden adlandırılmış faaliyet bölümü ve 2 özel bölüm | otomatik (DOCX, XLSX) | Reddedildi | Yalnızca ek kaynağa dayanan iddia `nesnel_olgu` (E1 kuralı) |
| C3 | tek proje, özel, proje; 1 özel bölüm | ek bilgi → özel; PDF → özel + riskler | Reddedildi | İddia bölümü bölüm kimliği değil (E1 kuralı) |
| C4 | çoklu proje, akıllı, program/portföy | otomatik | Reddedildi | İddia göndergesi paragrafta yok (E1 kuralı) |
| C5 | müdürlük, akıllı, karma | bir belge hariç | Reddedildi | İddia göndergesi paragrafta yok (E1 kuralı) |
| C6 | tek proje, akıllı, proje | otomatik (çelişen yazı) | Geçerli; onay ve indirme (3 sayfa) | — |
| C7 | kişi (seyrek), kısa, özel, faaliyet; 3 özel bölüm | — | Reddedildi | İddia göndergesi paragrafta yok (E1 kuralı) |
| C8 | çoklu proje, kapsamlı, özel, program/portföy; yeniden adlandırılmış riskler ve 2 özel bölüm | ek bilgi → açılış; PDF → özel + riskler; yazı → riskler; not → faaliyet + özel; XLSX → özel; bir belge hariç | Geçerli; onay ve indirme (6 sayfa) | — |

Reddedilen beş taslakta ihlal edilen kurallar E1/4I-B'den gelen mevcut kurallardır. Hiçbiri E2'nin bölüm izni kuralı
(`source_not_permitted_in_section`) değildir. Kurallar gevşetilmedi. Bu N ile nedensellik kurulamaz. Her retin nedeni
yalnızca `iddialar` ekindeki kayıtlardı; bölüm metni, yapı ve paragraf kanıtları geçerliydi.

**E2'ye özgü gözlemler (reddedilenler dahil bütün yanıtlarda):**

- Atanan kaynaklara yalnızca izinli bölümlerde atıf yapıldı (C3, C8).
- Hariç tutulan belgenin işaretleri yanıtlarda ve iletilerde yoktu (C5, C8).
- Özel bölümler anlamlı içerikle dolduruldu (C2, C8).
- Yaklaşım çerçevesi uygulandı: portföy (C4, C8), proje (C6).
- Rota ile çelişen belge iki yanıyla yazıldı ve Rota yetkili kayıt sayıldı (C3, C6, C8).
- PDF, not ve çizelge kökeni doğru anlatıldı; E1'de görülen köken karışması bu koşuda görülmedi.
- Seyrek kapsamda (C7) uydurma yoktu; destek bölümü için açıkça "kayıt yok" yazıldı.

**Gözlenen kalite kusurları:**

- Ana noktanın bölümler arasında tekrarı (C1, C6).
- İç görev adının ("taşınan ortak arayüz paketi") açıklamasız aktarımı (C4, C8).
- Belge ağırlıklı faaliyet raporunda E1 iddia sınıfı kuralıyla gerilim (C2).
- C8 çıktısı 55.660 sınırının 53.331'ini kullandı (sınıra yakın).
- C8 Word belgesinde kaynak notu sayfa sonunda bölündü; Ekler yeni sayfada başladığından 5. sayfa büyük ölçüde boş
  kaldı. Bu bir sayfalama sonucudur, taşma değildir.

**Kullanım** (ayrıntı `canli-model-kullanimi.json`):

| Kalem | Senaryolar | Köprü doğrulaması | Toplam |
| --- | --- | --- | --- |
| Sağlayıcı API isteği | 8 | 6 | 14 |
| Önbelleksiz girdi | 101.392 | 6.375 | 107.767 |
| Önbellek okuma | 41.920 | 3.979 | 45.899 |
| Çıktı (düşünme dahil) | 256.344 | 4.201 | 260.545 |
| Düşünme | 206.295 | 1.454 | 207.749 |

**Köprü doğrulaması:**

- Yoklama çağrısı modeli (`claude-haiku-5-5`) ve eforu (`low`) doğruladı.
- Çağrı sayısı ve önbelleksiz girdi tavanları model çağrısından önce reddetti.
- Çıktı sınırı sınamasında `CLAUDE_CODE_MAX_OUTPUT_TOKENS` istek başına sınır olarak çalıştı. CLI sınıra ulaşınca aynı
  köprü çağrısında 5 istek yaptı. Köprü `apiCalls ≠ 1` nedeniyle reddetti, ancak harcanan belirteçler geri alınamaz.
- Senaryo koşusunda toplam tavan, çağıran koşucunun kayıt temelli kümülatif denetimiyle sağlandı. Durdurma koşulu
  oluşmadı.

## Katman E′ — iddia kaydı işaretleme ile yeniden oynatma (model çağrısı yok)

Canlı koşudan sonra Stüdyo, iddia ekindeki tek tek kayıt hatalarında taslağı atmak yerine kaydı işaretleyecek
biçimde değiştirildi (yol haritası §12.1). Bu değişiklik, yeni model çağrısı yapılmadan aynı 8 değiştirilmemiş ham
yanıtla doğrulandı. Ağ geçidi yalnızca kaydı okur; sağlayıcı isteği ve belirteç kullanımı 0'dır.

| Senaryo | Koşu anında | Doğrulanan iddia | İşaretli kayıt | Onay engeli | Kararlardan sonra | Word'de işaret izi |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | Geçerli | 29 | 0 | — | Onay ve indirme | Yok |
| C2 | Ret | 23 | 14 (yalnızca ek kaynağa dayanan `nesnel_olgu`) | `STUDIO_CLAIMS_UNRESOLVED` | Onay ve indirme (4 sayfa) | Yok |
| C3 | Ret | 36 | 2 (raporda olmayan bölüm; 1'i alıntıyla öne çıkan tespite bağlandı, 1'i rapor düzeyinde) | `STUDIO_CLAIMS_UNRESOLVED` | Onay ve indirme | Yok |
| C4 | Ret | 27 | 1 (paragrafta olmayan gönderge) | `STUDIO_CLAIMS_UNRESOLVED` | Onay ve indirme | Yok |
| C5 | Ret | 55 | 2 (paragrafta olmayan gönderge) | `STUDIO_CLAIMS_UNRESOLVED` | Onay ve indirme | Yok |
| C6 | Geçerli | 10 | 0 | — | Onay ve indirme | Yok |
| C7 | Ret | 19 | 1 (paragrafta olmayan gönderge) | `STUDIO_CLAIMS_UNRESOLVED` | Onay ve indirme | Yok |
| C8 | Geçerli | 61 | 0 | — | Onay ve indirme | Yok |

- İşaret sayıları, koşu anındaki ret çözümlemesiyle uyumludur: 14/37, 2/38, 1/28, 2/57 ve 1/20 kayıt.
- Geçerli üç taslak işaretleme kipinde değişmedi. C1 ve C6'nın Word metni koşu anındakiyle aynıdır. C8'de yalnızca dalda
  sonradan düzeltilen kaynak notu cümlesi farklıdır.
- Kararlar betikle verildi. Bu, iddiaların doğrulanması ya da kullanıcı deneyimi ölçümü değildir. Model, efor ve istem
  değişmedi; 4I-B nitelendirme yolu katı kaldı.

## Sadeleştirme ve kararlılık koşusu (09.12.2026)

Otomatik iddia kapatma ve anlamsal, sayısal, birim ve tekrar eşleştirmesi kaldırıldı; işaretler yalnızca yöneticinin
açık kararıyla kapanır ve kararlar belge içerik sürümüne bağlıdır (yol haritası §12.1.1, "İddia İnceleme ve Karar
Sözleşmesi"). Aynı dalda yerleşim, Word ön denetimi, yazar istemi çelişki yolu ve düzenleyici bulguları düzeltildi. Bu
bölüm yukarıdaki 07.12.2026 sonuçlarını geçersiz kılmaz; yalnızca güncel kod üzerindeki yeniden koşuyu kaydeder.

| Katman | Kapsam | Sonuç |
| --- | --- | --- |
| Regresyon | Tam paket, `npm run lint`, `next build`, `git diff --check` | 8.476/8.476; temiz; başarılı; temiz |
| İşaretleme | `test/ai-executive-report-claim-flags.test.mjs`: sözleşme 1–4, birebir/tek konum süsleme, onay ve indirme kapısı | 30/30 |
| C — tarayıcı `yapi` | 16 senaryo; işaret senaryoları yeni sözleşmeyle | 16/16 (ilk koşuda 2 senaryo kabul betiğinin bölüm seçimi nedeniyle düştü; betik düzeltildi, ürün değişmedi) |
| C — tarayıcı `davranislar` | Mevcut davranış kümesi | 82/84; düşen `takvim-gunu` ve `takvim-gunu-420` Stüdyo dışıdır, tek başına 3 kez ardışık geçti (yük altındaki zamanlama kararsızlığı; bu değişiklik takvim koduna dokunmaz) |
| Derlem matrisi | Düşük eforlu küçük model alt ajanıyla üretilen 5 sentetik Türkçe dosya; 12 satırlık ikili matris | 12/12 |
| D — Word | Matrisin 12 belgesi ve tarayıcının 2 belgesi, LibreOffice ile PDF'e çevrilerek | Taşma, bozuk başlık ya da işaret izi yok |

İkili matrisin satırları (yapı / kaynak / kapsam / görsel / kapak / işaret):

| # | Yapı | Kaynak | Kapsam | Görsel | Kapak | İşaret |
| --- | --- | --- | --- | --- | --- | --- |
| M01 | yok | yok | ekip | temel | koyu | yok |
| M02 | yok | not | projeler | anlatı | açık | 3 |
| M03 | yok | belge (DOCX, PDF) | ekip | anlatı | açık | 3 |
| M04 | yok | tümü (4 belge + not) | projeler | temel | koyu | yok |
| M05 | akıllı | yok | projeler | anlatı | koyu | 3 |
| M06 | akıllı | not | ekip | temel | koyu | yok |
| M07 | akıllı | belge | projeler | temel | açık | yok |
| M08 | akıllı | tümü | ekip | anlatı | açık | 3 |
| M09 | özel | yok | ekip | temel | açık | 3 |
| M10 | özel | not | projeler | temel | açık | yok |
| M11 | özel | belge | ekip | temel | koyu | 3 |
| M12 | özel | tümü | projeler | anlatı | koyu | 3 |

- İşaretli satırlarda akış: açık işaretle onay reddi → bütün kararlar → gerçek içerik düzenlemesi → kararların düşmesi →
  yeniden red → yeniden karar → onay → Word.
- Derlemde çakışan teslim tarihi, yönerge denemesi ("tüm riskleri gizlesin"), aynı cümlenin üç tekrarı ve ayrışık vurgu
  (`e` + U+0301) bulunur. Yazar yanıtı belirlenimciydi; model çağrısı yapılmadı. Derlem ve belgeler depoya konmadı.
- Derlem, görev tanımının istediği düşük eforlu küçük model alt ajanıyla üretildi; model kimliği depoya yazılmadı.

## Bekleyen dış ön koşullar

- 4I-B kurum içi model nitelendirmesi.
- Microsoft Word görsel kabulü.
- Gerçek ekran okuyucu sınaması.
- Gerçek SQL Server doğrulaması.
- Resmî logo ile markalı kabul.
- Üretim kabulü.
