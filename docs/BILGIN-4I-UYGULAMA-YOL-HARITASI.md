# Bilgin Aşama 4I Uygulama Yol Haritası (4I-0 – 4I-E)

Bu belge **Aşama 4I — Profesyonel Yönetici Raporu** için ayrıntılı, sürüm denetimli ve tek yetkili uygulama yol
haritasıdır. Gelecekteki her Claude Code ya da Codex oturumu, sohbet geçmişine dayanmadan bu belgeden devam
edebilmelidir. Üst program ve F–K aşamaları: [Bilgin Yönetim Analizi Yol Haritası](BILGIN-YONETIM-ANALIZI-YOL-HARITASI.md)
(§8 bu belgeye bağlanır).

| Konu | Yetkili belge / dosya |
| --- | --- |
| Mimari, sorumluluk sınırları, kanıt paketi, not zenginleştirmesi, yazım sözleşmesi, güvence ve insan incelemesi, belge üretimi, model rolleri, logo, geçici belgeler, Stüdyo | [Yönetici Raporu Mimarisi](BILGIN-4I-YONETICI-RAPORU-MIMARISI.md) |
| Kıyas kümesi, insan editoryal ölçütü, önceden tanımlanmış eşikler, nitelendirme protokolü | [Kıyas ve Kabul Çerçevesi](BILGIN-4I-KIYAS-VE-KABUL-CERCEVESI.md) |
| Kurumsal stil (makinece okunur tek kaynak) | [`config/ai/bilgin_rapor_stili.yaml`](../config/ai/bilgin_rapor_stili.yaml) |
| Kanonik düzenlenebilir Word şablonu | [`config/ai/bilgin_kurumsal_rapor_sablonu.docx`](../config/ai/bilgin_kurumsal_rapor_sablonu.docx) |
| Sentetik kıyas fikstürü | [`test/fixtures/bilgin-executive-report-benchmark.json`](../test/fixtures/bilgin-executive-report-benchmark.json) |
| Model kaydı | [`config/ai-model-registry.onprem.json`](../config/ai-model-registry.onprem.json), [Yapay Zekâ Platformu §5](YAPAY-ZEKA-PLATFORMU.md) |

Oturum kuralları, durum sözlüğü (PLANLANDI · SÜRÜYOR · ENGELLİ · DOĞRULANDI · TAMAMLANDI) ve kanıt düzeylerinin
ayrımı üst yol haritasının §0'ıyla aynıdır. Kabul koşulları gerçekten karşılanmadan hiçbir artım **TAMAMLANDI**
yapılmaz.

---

## 0. Değişmez ürün ilkeleri

> **Olgusal doğruluk yazımı sınırlar; yazımın yerine geçmez.**

1. **Bilgin yetkin bir yönetici analisti gibi yazar.** Rapor; yapılan işi, ulaşılanı, önemli gelişmeleri, engel ve
   belirsizlikleri, aralarındaki ilişkiyi, yönetim dikkati gerektiren konuları ve sonraki dönem önceliklerini
   bağlantılı Türkçe düzyazıyla anlatır. Aşama 4I **veritabanından Word'e mekanik bir döküm aracı değildir.**
2. **Düzyazıyı dil modeli yazar.** Olgular, hesaplar, yetki, tablolar, grafikler ve belge biçimi sunucunundur.
   Sohbetin kapalı yuva sözleşmesi (`groundedProse.js`) rapor için kullanılmaz ve değiştirilmez.
3. **Güvence kanıta dayalı yazım, sözleşme doğrulaması ve yetkili insan incelemesiyle sağlanır.** Sunucu kanıtı,
   yetkiyi, hesapları, tabloları, grafikleri ve belge biçimini sahiplenir; dil modeli anlatıyı yazar; yetkili yönetici
   raporu inceler ve onaylar. Otomatik olgu doğrulama ve otomatik anlatı onarımı yoktur (iptal edilen eski 4I-C, karar
   günlüğü 2026-11-29). Tek bir desteklenmeyen ifade bütün raporu düşürmez; yönetici yalnızca o ifadeyi düzeltir.
   Güvenlik ihlali, yetkisiz açıklama ve çözülemeyen kritik olgu hatası kesin kapıdır.
4. **Görev notları birinci sınıf kanıttır;** kanıtın ötesine geçmeden profesyonel dile çevrilir.
5. **Kurumsal tutarlılık aynı biçimdir, aynı cümleler değil.**
6. **Yetki ve gizlilik pazarlık edilemez;** mevcut F–H güvenlik sözleşmeleri aynen geçerlidir.
7. **Düzyazı kalitesi sınamaları geçirmek için feda edilmez; olgusal doğruluk ve güvenlik akıcılık için feda
   edilmez.**

---

## 1. Başlangıç durumu (21 Kasım 2026)

- PR #120 (Aşama H) `main`'e birleştirildi (21.11.2026 05:34 UTC). Taban: `166deb7bef9eaa24dcd40a87777e61cdcf1f66e7`
  (birleştirme commit'i, `origin/main` ile aynı). Çalışma dalı `claude/bilgin-phase-4i-foundation-ktjgpf`.
- Aşama H **SÜRÜYOR** (Windows VM yeniden oynatması ve Aşama G canlı kapıları bekliyor); 4I-0 bunları yeniden
  açmaz.
- Rapor üretimine ilişkin çalışma zamanı kodu yoktur. Var olan ve 4I'nin yeniden kullanacağı altyapı:
  analitik özet ve bulgu motoru (`analysisPlan.js`, `analyticalFindings.js`, `temporalWindow.js`,
  `temporalFindings.js`), 19 salt okunur Rota aracı ve sabit SQL (`src/server/ai/tools/rota/*`), korunan metin
  rızası, Görev Hareketleri (`MR_AuditLog`), ağ geçidi ve model kaydı (`aiGateway.js`, `aiModelRegistry.js`),
  kurum logosu işleyicisi (`src/server/branding/companyLogo.js`), uygulama yedigeni (`src/components/ui.jsx`).

**Referans girdileri.** İncelenen: kurumsal kapak örnekleri, uygulama yedigeni SVG'si (`Yedigen.txt`; yolları
`ui.jsx` `HEPT_PATHS` ile aynı), üç onaylı kapak tasarımı, kurumsal tipografi kılavuzu, ana lacivert ve yardımcı
turuncu tanımları, iki model kataloğu görüntüsü ve iki referans belge (`Bilgin_4I_Kurumsal_Rapor_Sablonu.docx`,
`Bilgin_4I_Insan_Dili_Rapor_Ornegi.docx`). Bu oturumda **erişilemeyen**: önceki `bilgin_rapor_stili.yaml`,
`Bilgin_4I_Uygulama_Sozlesmesi.md`, `Bilgin_4I_Kurumsal_Rapor_Referanslari_v2.zip`; içerikleri incelenmiş gibi
gösterilmez. Kurumsal kimlik içeren görüntüler depoya konmaz (sürüm denetimi dışında tutulur).

| Referans görüntüsü | Belirlediği |
| --- | --- |
| 59593 | Ana lacivert `#003087` (CMYK/RGB/Pantone/RAL) ve ton adımları |
| 59594 | Yardımcı turuncu `#FF5620` ve ton adımları |
| 59595 | Turuncu lacivertle ve en çok 1/4 oranında; destek renkleri `#077780`, `#FF8022`, `#EBEBEE`; `#002D7A` yazım tutarsızlığı |
| 59596 | Nexa, Calibri, Segoe UI ve Trebuchet kullanım alanları |
| 59597 | Üç onaylı kapak tasarımı (lacivert ya da beyaz zemin, yedigen geometrisi, sınırlı turuncu çizgi) |
| 59598 | Uygulama yedigeni SVG yolları (beş yol: üç camgöbeği, iki turuncu) |
| 59606, 59607 | Kurum içi model kataloğu (üst ve alt bölüm; örtüşen satırlarla) |

---

## 2. Sıra ve kapılar

```
4I-0  Mimari, sözleşmeler, model kaydı, kabul temeli           (birleştirildi)
  │
4I-A  Yönetici kanıt zekâsı (yetkili kanıt paketi, zengin notlar)   (birleştirildi)
  │
4I-B  İnsan kalitesinde anlatı üretimi        ◆ belirleyici kalite kapısı (uygulama birleştirildi; kurum içi nitelendirme bekliyor)
  │
4I-C  Profesyonel kurumsal DOCX üretimi       (birleştirildi; Word görsel kabulü bekliyor)
  │
4I-D  Yönetici Rapor Stüdyosu                 (birleştirildi; Word, ekran okuyucu ve kurum içi kabuller bekliyor)
  │
4I-E  Çoklu belge, dinamik kompozisyon ve esnek kurumsal sunum (eski numarası 4I-F; dört alt artım)
  │     4I-E1 çoklu belge işleme ve ortak kompozisyon sözleşmesi   (birleştirildi)
  │     4I-E2 dinamik rapor yapısı ve kaynak yerleşimi              (birleştirildi, PR #138)
  │     4I-E3A bileşen sözleşmesi ve sunum tercihleri              (birleştirildi, PR #139)
  │     4I-E3B/C bileşen üretimi, Stüdyo ve dinamik DOCX           (birleştirildi, PR #141)
  │     4I-E4A etkileşimli rapor kompozisyonu                       (birleştirildi, PR #142)
  │     4I-E4B gelişmiş kaynak inceleme ve dönüşümler               (birleştirildi, PR #143)
  │     Son mühendislik paketi: rapor kalitesi ve görselleştirme    (uygulandı, PR açık)
  │     Son endüstriyel kabul kapısı (artım değil)                  (dış ön koşullar bekliyor)
  ┆
4J    Kalıcı arka plan raporlama ve teslim (bu yol haritasının dışında)
```

**Yeniden numaralandırma (2026-11-29).** İlk plandaki "4I-C — Orantılı doğrulama ve yerel onarım" artımı **iptal
edildi**; uygulaması (PR #128) birleştirilmeden kapatıldı ve hiçbir kodu `main`'e alınmadı. Etkin aktif 4I-F yoktur.
Bu belgede "4I-C" artık yalnızca **profesyonel kurumsal DOCX üretimi** anlamına gelir; eski anlam yalnızca karar
günlüğü ve oturum devri kayıtlarında "iptal edilen eski 4I-C" olarak geçer. 21–25 Kasım tarihli tarihsel kayıtlardaki
4I-D/4I-E/4I-F göndermeleri o günkü numaralandırmayla okunur (yeni karşılıkları: 4I-C/4I-D/4I-E).

**4I-B belirleyici kalite kapısıdır.** 4I-B'de çıktı hâlâ veritabanı dökümü gibi okunuyorsa artım, olgusal
doğruluktan bağımsız olarak başarısızdır. Otomatik doğrulama ve onarım katmanı olmadığından yayımlanacak maddi
iddiaların kanıta uygunluğu yetkili yönetici incelemesiyle güvenceye alınır (Stüdyo, 4I-D). 4I-C belge üretimi kurum
içi model nitelendirmesinden bağımsız olarak sentetik taslaklarla mühendislik ve görsel kabulden geçebilir; üretim
kabulü 4I-B nitelendirmesine ve kurum içi Microsoft Word kabulüne bağlıdır.

---

## 4I-0 — Mimari, sözleşmeler, model kaydı ve kabul temeli

1. **Amaç ve kullanıcı değeri** — 4I-A…4I-E'nin (ilk planda 4I-A…4I-F) mimari kararlarını, editoryal standartlarını ve güvenlik
   sınırlarını oturumlar arasında kaybolmayacak biçimde depoya yazmak; rapor motoru olmadan kanonik stil,
   şablon, model kaydı ve kabul çerçevesini hazırlamak.
2. **İşlevsel kapsam** — Yol haritası (bu belge); mimari ve sözleşmeler; kanonik YAML stil belgesi; kanonik DOCX
   şablonu; model kaydının yeni katalogla uzlaştırılması; rapor model rolleri ve nitelendirme politikası; kıyas
   çerçevesi, sentetik fikstür ve insan ölçütü; belirlenimci sınamalar; üst yol haritası ve platform belgesi
   güncellemeleri.
3. **Yeniden kullanılan altyapı** — Model kaydı doğrulayıcısı (`validateModelRegistry`), mevcut sınama altyapısı
   (`node --test`, `jsdom`), uygulama yedigeni yolları, kurum logosu ayarı.
4. **Mimari sınırlar** — Yeni uç, kalıcı tablo, arka plan işçisi, zamanlanmış görev, küresel değişebilir durum ya da
   çalışma zamanı kodu yok; sohbet profil eşlemeleri ve düzyazı sözleşmesi değişmez; tek çalışma zamanı etkili
   değişiklik iki model kimliğinin tam yazımıdır (hiçbir profil onları kullanmaz).
5. **Beklenen dosya ve bileşenler** — `docs/BILGIN-4I-UYGULAMA-YOL-HARITASI.md`,
   `docs/BILGIN-4I-YONETICI-RAPORU-MIMARISI.md`, `docs/BILGIN-4I-KIYAS-VE-KABUL-CERCEVESI.md`,
   `config/ai/bilgin_rapor_stili.yaml`, `config/ai/bilgin_kurumsal_rapor_sablonu.docx`,
   `test/fixtures/bilgin-executive-report-benchmark.json`, `test/helpers/docxPackage.mjs`,
   `test/helpers/docxXml.mjs`, `test/helpers/coverPng.mjs`,
   `test/ai-executive-report-foundation.test.mjs`, `test/ai-executive-report-benchmark.test.mjs`; güncellenen
   `config/ai-model-registry.onprem.json`, `src/server/ai/defaultModelRegistry.js`, `test/ai-model-registry.test.mjs`,
   `docs/YAPAY-ZEKA-PLATFORMU.md`, `docs/BILGIN-YONETIM-ANALIZI-YOL-HARITASI.md`; `package.json` (`js-yaml`
   geliştirme bağımlılığı olarak açıkça bildirildi; kilit dosyasında zaten aynı sürümle vardı).
6. **Gözlenebilir çıktılar** — Yapılandırma belgeleri, kanonik şablon (kapak + gövde, yer tutucularla), şablonun
   sentetik içerikle doldurulmuş görsel denetimi, uzlaştırılmış model kaydı, kıyas fikstürü, sınama sonuçları ve
   bu yol haritası.
7. **Gerekli referans görüntüleri ve varlıklar** — Bütün kurumsal tasarım görüntüleri (59593–59598) ve iki model
   kataloğu görüntüsü (59606, 59607); uygulama yedigeni.
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — YAML ve DOCX aynı stili anlatır (belirlenimci sınama);
   şablon A4, düzenlenebilir, makrosuz, dış bağlantısız, kurum adı içermez; renkler yalnızca paletten; yazı tipi
   tema üzerinden; yer tutucular bölünmez; kapak yedigeni yetkili yollardan; rol adayları kayıtta gerekli
   yetenekle; ölçümsüz nitelendirme yok; tam paket, lint ve üretim derlemesi geçer.
9. **Güvenlik ve yetki sınamaları** — Şablon paket güvenliği; logo ucu yüzeyinin değişmediği; logo politikasının
   ağ kaynağını ve uydurmayı yasakladığı; 4I-0 sınırı (çalışma zamanı kodunda rapor sözleşmesi göndergesi ve yeni
   veritabanı geçişi yok).
10. **Doğal dil kalite gereksinimleri** — Anlatı standartları, yasaklar ve belirsizlik dili stil belgesinde;
    insan editoryal ölçütü ve mekanik döküm tanımı kabul çerçevesinde; K17 (doğru ama mekanik) vakası editoryal
    kapıdan düşecek biçimde fikstürde.
11. **Regresyon gereksinimleri** — Mevcut bütün sınamalar geçer; sohbet profilleri ve düzyazı sözleşmesi değişmez;
    açılış ekranı logo davranışı değişmez.
12. **Başarım ve kaynak** — Çalışma zamanı etkisi yok; yeni sınamalar yalnızca yerel dosya okur.
13. **Bağımlılıklar** — PR #120'nin birleştirilmiş olması (doğrulandı); F–H sözleşmeleri.
14. **Riskler ve geri alma** — Model kimliği düzeltmesi yanlışsa (canlı katalog farklıysa) kayıt JSON'u
    (`config/ai-model-registry.onprem.json`), varsayılan kayıt (`src/server/ai/defaultModelRegistry.js`), stil
    belirtimindeki rol aday listeleri ve `canli_dogrulama_bekleyen` kayıtları (`config/ai/bilgin_rapor_stili.yaml`),
    bu model kimliklerine ve yazar adaylarına başvuran mimari/platform/kabul belgeleri
    (`docs/BILGIN-4I-YONETICI-RAPORU-MIMARISI.md`, `docs/YAPAY-ZEKA-PLATFORMU.md`,
    `docs/BILGIN-4I-KIYAS-VE-KABUL-CERCEVESI.md`) ile `test/ai-model-registry.test.mjs` ve
    `test/ai-executive-report-foundation.test.mjs` içindeki **yalnızca model kimliği beklentileri** geri alınır;
    şablon, logo ve 4I-0 sınır sözleşmelerini doğrulayan `test/ai-executive-report-foundation.test.mjs` ile
    `test/helpers/docxPackage.mjs`, `test/helpers/docxXml.mjs` ve `test/helpers/coverPng.mjs` dosyaları yerinde
    kalır. Hiçbir sohbet profili bu modellere bağlı olmadığından sohbet etkilenmez.
15. **Kapsam dışı** — Rapor motoru, kanıt paketi kurucusu, yazar, doğrulayıcı, DOCX üreticisi, Stüdyo, yükleme,
    kalıcı saklama, model seçici arayüzü, canlı model nitelendirmesi.
16. **Durum ve doğrulama kanıtı** — **Durum: DOĞRULANDI** (belirlenimci kapılar ve şablonun bütün sayfalarının
    LibreOffice çiziminde görsel incelemesi bu dalda geçti; PR incelemesi, şablonun kurum içi Microsoft Word'de
    açılışı ve canlı `GET /models` doğrulaması bekliyor). Koşu sayıları §Oturum devri'ndedir.

---

## 4I-A — Yönetici kanıt zekâsı

**Durum: DOĞRULANDI.**

1. **Amaç ve kullanıcı değeri** — Rapor için dönem ve kapsamdaki anlamlı işi (tamamlanan ve süren görevler,
   hareketler, rızalı notlar) yetkili, kökenli ve tamlığı bilinen tek bir kanıt paketinde toplamak.
2. **İşlevsel kapsam** — Rapor isteği tanımı (tür, dönem, kapsam, ayrıntı, odak, notlar, karşılaştırma);
   dönem ve örgütsel kapsam çözümü; görev/proje/ölçü/hareket kanıtı; rapor düzeyi rızayla zengin not okuması
   (dönemde tamamlanan ve hareket gören görevler dâhil); `MR_AuditLog` açıklama sürümlerinden not kayıt zamanı;
   belirlenimci önceliklendirme; köken, tamlık, kırpma ve çelişki işaretleri; kararlı `E#`/`F#` kimlikleri;
   tanı önizlemesi (geliştirici/test yüzeyi, son kullanıcı arayüzü değil).
3. **Yeniden kullanılan altyapı** — Analitik özet ve bulgu motoru, `temporalWindow.js`, salt okunur araç sorguları
   ve yetki kapsamı (`toolScope.js`, `evidenceAuthorization.js`), Görev Hareketleri gizlilik kuralı, tarihsel
   doğruluk sözleşmesi, korunan metin rızası.
4. **Mimari sınırlar** — Yeni model görünür araç yok; yeni sorgular yalnızca eklenir, sohbetin sorguları ve
   `NOTE_LIMITS` değişmez; rapor kodu kendi modüllerinde (`src/domain/ai/report/*`, `src/server/ai/report/*`);
   kalıcı tablo ve uç yok (tanı önizlemesi sınama/betik düzeyinde).
5. **Beklenen dosya ve bileşenler** — `reportRequest.js` (istek doğrulama), `reportEvidence.js` (paket kurucusu),
   `reportNotes.js` (not sürümleri, öncelik, kırpma), `reportPreview.js` ve `scripts/yonetici-kanit-onizleme.mjs`
   (geliştirici/sınama tanı önizlemesi), ilgili sabit SQL eklemeleri (`rotaToolQueries.js`, `rotaToolStore.js`),
   `test/ai-executive-report-evidence.test.mjs`, `test/helpers/executiveReportBenchmarkSeed.mjs` ve sentetik SQL
   ikizi genişletmesi (`test/helpers/aiToolSql.mjs`).
6. **Gözlenebilir çıktılar** — Sentetik veride, görevlerden, notlardan ve hareketlerden seçilmiş anlamlı bilgiyi
   gösteren tanı önizlemeleri (paket JSON'u + okunur özet); R1, R4, R5, R6, R7, R8 ve S09 vakalarının paketleri.
7. **Gerekli referans görüntüleri ve varlıklar** — Gerekmez (görsel çıktı yok).
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — Dönemde tamamlanan işin notları pakette; not kayıt zamanı
   ile olay tarihi ayrı; tamlık ve kırpma doğru; çelişkiler işaretli; paket sınırları içinde; SQL süresi bütçede.
   Özel karşılaştırma tarihleri ve eşit, tamamlanmış dönem koşulları mimari §5'e göre doğrulanır (S09).
9. **Güvenlik ve yetki sınamaları** — FULL/PARTIAL/READ, yönetim kapsamı, Sicil yalıtımı. Yetki kararları ve Sicil
   sunucuda kalır. Rıza yokken hiçbir not ya da değişiklik metni okunmaz; silinmiş/taşınmış görev ve gizli proje hareketi Görev Hareketleri kuralıyla;
   kullanıcılar arası sızıntı yok; not içi yönerge veri olarak işaretli; içerik günlüğe girmez.
10. **Doğal dil kalite gereksinimleri** — Doğrudan düzyazı yok; ama paket, 4I-B'nin doğal anlatı kurabilmesi için
    ilişkili notları, zaman sırasını ve yönetim önemini taşımalıdır (yalnızca sayılar değil).
11. **Regresyon gereksinimleri** — Aşama H sohbet notları (ileti başına rıza, 10 görev, 400 karakter) ve bütün
    F–H kıyas kümeleri değişmeden geçer.
12. **Başarım ve kaynak** — Paket en çok 120 kanıt / 120 000 karakter (öneri); mevcut SQL zaman aşımı ve satır
    sınırları; ağ geçidi ileti sınırı yükseltilmez.
13. **Bağımlılıklar** — 4I-0; F–H sözleşmeleri.
14. **Riskler ve geri alma** — Paylaşılan SQL parçalarının değişmesi (yalnızca ekleme ile önlenir); denetim kaydı
    okumasının gizlilik kuralını atlaması (aynı çapa kuralı + sınama); not hacmi (sınırlar). Geri alma: rapor
    modülleri çalışma zamanına bağlanmadığından dal geri alınır.
15. **Kapsam dışı** — Düzyazı, doğrulama, DOCX, arayüz, belge yükleme.
16. **Durum ve doğrulama kanıtı** — **Durum: DOĞRULANDI** (tüm belirlenimci istek, kanıt, not kronolojisi,
    güvenlik, yetki, kıyas ve regresyon sınamaları sentetik bellek içi SQL ikiziyle geçti; yeni HTTP ucu, kalıcı
    tablo, model görünür aracı ya da yeni bağımlılık eklenmedi; canlı SQL Server ve Windows sunucusu üzerindeki
    çalışma doğrulaması **bekliyor**). Koşu sayıları §Oturum devri'ndedir.

---

## 4I-B — İnsan kalitesinde anlatı üretimi

**Durum: SÜRÜYOR.** Mühendislik uygulaması ve belirlenimci doğrulama tamamlandı; vekil modelle canlı koşu yapıldı.
Kurum içi aday nitelendirmesi, kör insan puanlaması ve dolayısıyla `rapor_yazari_otomatik` rolünün doldurulması
**bekliyor** (kabul koşulu karşılanmadan TAMAMLANDI yapılmaz).

1. **Amaç ve kullanıcı değeri** — Kanıt paketinden, yetkin bir analistin yazacağı gibi özgün, bağlantılı ve
   bağlamlı Türkçe yönetici raporu taslağı üretmek.
2. **İşlevsel kapsam** — Rapor yazarı (`4i-yazim-1`): stil belgesinden doğrulanan sistem yönergesi (`yazar-istemi-5`),
   belirlenimci bölüm planı (bölümler, ayrıntı ve odak, sözcük bütçesi, kaldırılamaz bütünlük açıklamaları), ≤ 32 KiB
   kanıt iletileri, yapılandırılmış çıktı (bölüm → paragraf → serbest metin + iddia eki) ve kapalı şemalı ayrıştırıcı;
   sunucu yazarı; tek rapor profili (`report.writer` → DeepSeek); 48 senaryonun dondurulmuş kanıt paketi kümesi; nitelendirme,
   vekil koşu, özet, kör puanlama paketi ve anlatı önizleme araçları.
3. **Yeniden kullanılan altyapı** — Ağ geçidi `completeChat` (kimlik, kapasite, süre, iptal, profil çözümü), model
   kaydı doğrulayıcısı, 4I-A kanıt kurucusu ve sözleşmesi (`validateEvidencePackageContract`), sentetik SQL ikizi,
   OpenAI uyumlu sağlayıcı modülü (kurum içi nitelendirme), yalıtılmış komut satırı model köprüsü
   (`scripts/planner-model-adapter.mjs`, iki isteğe bağlı bayrakla).
4. **Mimari sınırlar** — Sohbet düzyazı sözleşmesi kullanılmadı ve değişmedi; yazar araç çağırmaz, SQL görmez,
   yetki kararı vermez; sunucu paragrafları yeniden kurmaz; model adı iş kodunda geçmez (sınanır); taslak başına tek
   yazım çağrısı (02.01.2027'den beri okunamayan yanıtta bir kez daha); yeni uç, tablo, işçi, zamanlanmış iş, küresel durum ya da bağımlılık yok.
5. **Beklenen dosya ve bileşenler** — `src/domain/ai/report/reportSectionPlan.js`, `reportWriterPrompt.js`,
   `reportDraft.js`; `src/server/ai/report/reportWriter.js`; `src/domain/ai/aiModelRegistry.js` (`AI_REPORT_PROFILES`);
   `aiGateway.js` (`completeChat` yanıtında `reportedModels`); `config/ai/bilgin_rapor_stili.yaml` (`anlati.bolum_plani`);
   `scripts/report-writer-qualification.mjs`, `scripts/yonetici-raporu-kiyas-paketleri.mjs`,
   `scripts/yonetici-anlati-onizleme.mjs`; `test/ai-executive-report-writer.test.mjs`,
   `test/helpers/executiveReportWriterBenchmark.mjs`, `test/helpers/executiveReportWriterScenarios.mjs`,
   `test/fixtures/bilgin-executive-report-writer-packages.json`; kayıtlar `docs/kayitlar/4i-b-vekil-kosusu-2026-11-25/`.
6. **Gözlenebilir çıktılar** — Gerçek yazar hattının ürettiği değiştirilmemiş taslaklar (haftalık, aylık, başarı ve
   risk odaklı, dönem karşılaştırmalı, zengin not sentezi, çelişkili/eksik kanıt) `anlati-ornekleri.md` içinde; 48
   senaryonun ham koşu kaydı; kör puanlama paketi. Kurum içi DeepSeek taslakları **bekliyor**.
7. **Gerekli referans görüntüleri ve varlıklar** — Model kataloğu görüntüleri (aday kimlikleri); insan dili örnek
   rapor (editoryal hedef; bu oturumda erişilemedi, kabul çerçevesindeki ayar örnekleri kullanıldı).
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — Kabul çerçevesi §5: 4I-B taslak A kapıları (rapor başına
   nesnel olgu doğruluğu ≥ %95, zorunlu olgu tamlığı %100), B eşikleri (genel ≥ 4,0; her ölçüt ≥ 3,5; mekanik döküm
   ≤ %5) ve D bütçeleri. 4I-B kabulü için `rapor_yazari_otomatik` rolünün dolması zorunludur. **Kritik kapı:** aday
   düzeyinde mekanik döküm oranı %5'i aşıyorsa artım olgusal doğruluktan bağımsız olarak başarısızdır.
9. **Güvenlik ve yetki sınamaları** — Yazara yalnızca yetkili kanıt; iç görev kimlikleri ve yürütme alanları model
   girdisinden çıkarılır; not ve belge metni plan kararını etkilemez; kapalı şema (prototip anahtarı, denetim ve çift
   yönlü metin karakterleri reddedilir); yanıt sonrası yetki yeniden doğrulanmadan içerik dönmez; iptal ve süre
   aşımında taslak dönmez; rıza ihlalli paket model çağrısından önce reddedilir; vekil koşu yalnızca özeti ve kadrosu
   doğrulanmış sentetik kümeyle çalışır, kabuk yorumlaması yoktur. İçerik günlüğe girmez.
10. **Doğal dil kalite gereksinimleri** — Stil belgesi `anlati` sistem yönergesinin tek kaynağıdır (kurallar
    yinelenmez); bölüm rolleri tekrarı önler; sözcük bütçesi kanıt yoğunluğuyla orantılıdır (seyrek kanıtta tek kısa
    paragraf, dolgu yok); tamlık yalnızca bir sınır varsa anlatılır; not kaynağı bir kez anılır; yöntem dili, sayaç
    dökümü, kayıt alanı anlatımı, kanıttan sayım ve gün aritmetiği yasaktır (gecikme süresi sunucu izdüşümünden gelir).
11. **Regresyon gereksinimleri** — Sohbet profilleri, yönergesi ve kıyas kapıları değişmedi; ağ geçidi sınırları
    yükseltilmedi; planlayıcı köprüsünün varsayılanları (4096 belirteç, düşünme kapalı, tek API çağrısı) aynen geçerli.
12. **Başarım ve kaynak** — Taslak başına 1 yazım çağrısı, yanıt okunamazsa en çok 2 (02.01.2027); çıktı isteği akıl yürütme payı içerir (profil sınırıyla
    daraltılır); ön yazar süre kapısı `rapor_yazari_otomatik` için p95 ≤ 240 sn (kurum içinde ölçülecek; vekil süresi kurum içi başarımı öngörmez).
13. **Bağımlılıklar** — 4I-A; canlı model kataloğu doğrulaması; kurum içi model erişimi; iki kör insan puanlayıcı.
14. **Riskler ve geri alma** — `rapor_yazari_otomatik` için DeepSeek A, B ve p95 ≤ 240 sn eşiklerini geçmezse
    4I-B kabulü **ENGELLİ** olur (eşik gevşetilmez). İskeletsiz istem sürümlerinde vekil modelin sözleşme dışı yanıtları
    (%4–15, tamamına yakını düşünmesiz yanıtlar) üretimde raporun düşmesi demektir; kurum içi yazarda bu oran ayrıca ölçülmelidir
    (otomatik onarım katmanı yoktur). 02.01.2027'den beri yalnızca JSON olarak okunamayan ya da kesilen yanıt bir kez
    yeniden yazdırılır (`REPORT_DRAFT_UNREADABLE` günlüğü). 19.12.2026 kararıyla DeepSeek
    üretimde hemen kullanılabilir. Oluşturma ve düzeltme çağrılarını durdurmak için etkin kayıt türünü doğrulayın.
    - `MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` tanımlıysa etkin harici JSON kaydından `report.writer`
      eşlemesini kaldırıp yeniden başlatın. Profil `PROFILE_NOT_CONFIGURED` döndürür. Yerleşik modele geçilmez.
      Hızlı ve Dengeli seçenekler de bu eşleme yoksa kapanır; kayıtta ayrıca eşlenmişlerse o satırları da kaldırın.
      Eski dosyada `report.writer.quality` kalmışsa onu da kaldırın. Bu sürümde yönlendirmeye katılmaz,
      ancak eski koda dönülürse tekrar etkinleşebilir.
    - Yol tanımlı değilse yerleşik kayıt kullanılır. Kullanılmayan JSON dosyasını değiştirmek etkisizdir.
      `MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED=false` ile Stüdyoyu kapatın veya yukarıdaki yolu
      yazarı eşlemeyen geçerli bir harici kayda ayarlayın ve yeniden başlatın. Bir başka seçenek,
      sahibinin onayıyla uygulamayı önceki eşlemelerin bulunduğu sürüme döndürmektir.
    - Harici kayıt kod geri alındığında yerinde kalır. Etkin dosyayı ayrıca doğrulayın.
      Yeni çağrıları durdurmak sağlayıcıya gönderilmiş istekleri geri almaz.
15. **Kapsam dışı** — DOCX (4I-C), arayüz ve uçlar (4I-D), gerçek belge yükleme (4I-E). Onarım döngüsü ve üretim
    nesnel doğrulayıcısı ilk planda 4I-C idi; o artım iptal edildi (karar günlüğü 2026-11-29).
16. **Durum ve doğrulama kanıtı** — Ayrı durumlar: (1) mühendislik uygulaması **TAMAMLANDI**; (2) belirlenimci
    doğrulama **DOĞRULANDI**; (3) vekil canlı doğrulama **YAPILDI** (vekil model, nitelendirme değildir); (4) kör insan
    editoryal puanlaması **BEKLİYOR** (paket hazır); (5) kurum içi DeepSeek nitelendirmesi **BEKLİYOR**
    (`GET /models` ve kurum içi erişim yok); (6) üretimde kullanım **ONAYLANDI**, kurumsal kalite kabulü **BEKLİYOR**. Sayılar §Oturum devri'ndedir.

---

## 4I-C — Profesyonel kurumsal DOCX üretimi

**Durum: SÜRÜYOR.** Mühendislik uygulaması, belirlenimci sınamalar ve LibreOffice ile sentetik görsel kabul bu dalda
tamamlandı; kurum içi Microsoft Word görsel kabulü, resmî logo varlıklarıyla markalı kabul ve PR incelemesi
**bekliyor** (kabul koşulları karşılanmadan TAMAMLANDI yapılmaz). Eski numarası 4I-D'dir.

1. **Amaç ve kullanıcı değeri** — Kanıt paketi ve yazar taslağından, kanonik şablonla tamamen düzenlenebilir,
   kurumsal görünümlü ve yöneticinin Word'de açıp okuyabileceği, düzenleyebileceği bir rapor belgesi üretmek.
2. **İşlevsel kapsam** — Belirlenimci DOCX üreticisi (`renderExecutiveReportDocx`): şablon bloklarının doldurulması
   (anlatı aynen; kapak künyesi; üst bilgi), isteğe bağlı bölümlerin başlığıyla temiz kaldırılması, gösterge kartları
   (en çok dört; değeri olmayan ölçü kart olmaz), Tablo 1 (proje bazında dönem tamamlamaları; yalnızca çok projeli
   kapsamda), Şekil 1 (açık görevlerin termin dağılımı; yerel Word grafiği ve gömülü veri çalışma kitabı), ayrıntılı
   görsel tercihinde ya da kapsamlı ayrıntıda Ekler'de kanıt paketindeki görevlerin tablosu, Kaynak ve Yöntem Notu
   (yapay zekâ bildirimi ve kanıt sınırları), iki kapak varyantı (koyu varsayılan, açık), ortam tabanlı güvenli logo
   seçimi, belge özellikleri; sentetik önizleme betiği ve görsel kabul.
3. **Yeniden kullanılan altyapı** — Kanonik şablon ve stil belgesi (tek stil sözleşmesi), 4I-A kanıt sözleşmesi
   (`validateEvidencePackageContract`), 4I-B bölüm planı ve taslak ayrıştırıcısı, `companyLogo.js` kaynak çözümü,
   onaylı yedigen geometrisi (`HEPT_PATHS`), arşivlenmiş 4I-B vekil taslakları, `test/helpers/docxPackage.mjs`,
   `test/helpers/docxXml.mjs`, `test/helpers/coverPng.mjs`.
4. **Mimari sınırlar** — Ağsız, sunucu tarafı, belirlenimci üretim; rapor başına ek model çağrısı **0** (gömme ve
   yeniden sıralama da yok); model sayı, düzen, XML ya da çizim üretmez; anlatı yeniden yazılmaz, özetlenmez, cümle
   çıkarılmaz; yeni HTTP ucu, kalıcı tablo, arka plan işi, önbellek ya da yapılandırma bayrağı yok. Logo yalnızca
   ortam ayarındaki yerel dosyadan alınır. Logo SVG ve Word ilişki parçaları, kilitli `saxes@6.0.0` çalışma zamanı
   bağımlılığıyla doğrulanır. Şablon ve stil belgesi aynı commit'te değişir; üretici yetki vermez
   (teslim anındaki yeniden yetki denetimi 4I-D'dedir).
5. **Beklenen dosya ve bileşenler** — `src/server/ai/report/reportDocx.js` (üretici), `src/server/ai/report/ooxmlPackage.js`
   (sınırlı ZIP/OPC okuma-yazma), `src/server/branding/reportLogoAssets.js` (logo doğrulama ve yükleme),
   `scripts/yonetici-belgesi-onizleme.mjs` (sentetik önizleme), `test/ai-executive-report-docx.test.mjs`; güncellenen
   `config/ai/bilgin_rapor_stili.yaml` ve `config/ai/bilgin_kurumsal_rapor_sablonu.docx` (sürüm 1.1.1), `.env.example`.
6. **Gözlenebilir çıktılar** — Logosuz, sentetik altı temsilî Word raporu (bireysel, direktörlük, üç proje + ek,
   görselsiz, kapsamlı açık kapak, isteğe bağlı bölümsüz açık kapak) ve bütün sayfalarının görsel kabul kaydı.
7. **Gerekli referans görüntüleri ve varlıklar** — Kurumsal kapak, tipografi, renk ve yedigen görüntüleri
   (59593–59598); kurumsal şablon ve insan dili rapor örneği (`Bilgin_4I_Kurumsal_Rapor_Sablonu.docx`,
   `Bilgin_4I_Insan_Dili_Rapor_Ornegi.docx`, 29.11.2026'da incelendi; depoya konmadı); resmî logo varlıkları
   (yalnızca dağıtım ortamında; nihai markalı kabul için).
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — Kabul çerçevesi §5 C eşikleri: Word onarım istemeden açar;
   A4, stil adları ve özellikleri stil belgesiyle aynı; Türkçe karakterler; standart ayrıntıda gövde 2–3 sayfa
   (kapak ve ekler hariç); okunur grafik; yetim başlık, taşma ve gereksiz boş sayfa yok; bütün sayfalar görsel
   incelenir.
9. **Güvenlik ve yetki sınamaları** — Makro, gömülü OLE nesnesi, ActiveX, dış ilişki, DDE/alan enjeksiyonu yok;
   anlatı XML olarak kaçışlanır; yalnızca şekil/tablo sayaçları ve sayfa alanları; logo yalnızca mutlak yerel SVG +
   aynı adlı PNG yedeği, ≤ 1 MiB, etkin içeriksiz; URL indirilmez; yol, ayar adı ya da ham kanıt belgeye ve günlüğe
   girmez; mevcut logo ucu değişmez.
10. **Doğal dil kalite gereksinimleri** — Üretici metni değiştirmez; paragraf sırası ve paragraf içi satır sonu
    korunur; sunucu metinleri (künye, kart açıklaması, tablo notu, kaynak notu) sade ve ölçülü Türkçedir ve olgusal
    doğrulama iddia etmez.
11. **Regresyon gereksinimleri** — 4I-0, 4I-A ve 4I-B sözleşmeleri ve kıyas paketleri değişmez; açılış ekranı logo
    davranışı değişmez; stil ↔ şablon sınaması geçer; sohbet ve ICE işlevleri etkilenmez.
12. **Başarım ve kaynak** — Bellek içi üretim (temsilî belge < 0,2 sn); belge ≤ 16 MiB (temsilî belgeler 100–170 KiB);
    kanıt ve tablo sınırları 4I-A sınırlarıyla aynı.
13. **Bağımlılıklar** — 4I-B taslak sözleşmesi (birleştirildi); kurum içi Word ortamı ve resmî logo varlıkları
    (nihai kabul için); Nexa yazı tipi dağıtımı ya da lisanslı gömme (yalnızca Nexa profili için).
14. **Riskler ve geri alma** — Word/LibreOffice çizim farkları (LibreOffice kabulü yapıldı, Word kabulü bekliyor);
    yazı tipi ikamesi (Calibri yoksa Carlito/benzeri; tema yazı tipi); proje kırılımı ölçülerinin paket bütçesinde
    düşmesi (tablo notuyla açıklanır). Geri alma: belge üretimi bağımsız modüldür; çalışma zamanına bağlı uç yoktur.
15. **Kapsam dışı** — Stüdyo arayüzü ve HTTP uçları (4I-D), kalıcı saklama, e-posta ve zamanlama (4J), son kullanıcıya
    PDF ya da Excel dışa aktarımı (PDF yalnızca yerel görsel inceleme aracıdır; grafiğin gömülü çalışma kitabı dışa
    aktarım değildir), keyfi şablon, otomatik doğrulama ve onarım.
16. **Durum ve doğrulama kanıtı** — Ayrı durumlar: (1) mühendislik uygulaması **TAMAMLANDI** (bu dal); (2) belirlenimci
    sınamalar **DOĞRULANDI**; (3) LibreOffice ile sentetik görsel kabul **TAMAMLANDI** (6 belge, bütün sayfalar);
    (4) Microsoft Word görsel kabulü **BEKLİYOR**; (5) resmî logo ve kurum yazı tipiyle markalı kabul **BEKLİYOR**;
    (6) kurum içi model nitelendirmesi (4I-B) **BEKLİYOR**. Sayılar §Oturum devri'ndedir.

---

## 4I-D — Yönetici Rapor Stüdyosu

**Durum: SÜRÜYOR.** Uygulama bu dalda TAMAMLANDI; birleştirme ve dış kabuller bekleniyor. Eski numarası 4I-E'dir.

1. **Amaç ve kullanıcı değeri** — Yöneticinin geliştirici yardımı olmadan rapor oluşturması, düzeltmesi,
   sonlandırması ve indirmesi.
2. **İşlevsel kapsam** — Varsayılan görünüm (tür, dönem, kapsam, ayrıntı, Rapor Oluştur); gelişmiş panel (odak,
   bölümler, notlar, karşılaştırma, görseller; belge zenginleştirme seçeneği 4I-D'de yer almaz,
   4I-E'de eklenir); ilerleme ve iptal; önizleme; maddi iddiaların yönetici incelemesi; bölüm düzeltme isteği; metin
   düzenleme; sonlandırma; 4I-C üreticisiyle DOCX indirme.
3. **Yeniden kullanılan altyapı** — Uygulama tasarım değişkenleri ve bileşenleri, kimlik/oturum, mevcut rapor
   modülü gezinmesi, ağ geçidi iptali, yetki yeniden denetimi.
4. **Mimari sınırlar** — Kalıcı saklama yok; taslak durumu bellekte süre sınırlı ya da imzalı/şifreli zarfla
   (4I-D'de gerekçelendirilir); tablo ve grafikler sonlandırmada aynı dondurulmuş sunucu kanıt paketi sürümünden
   (güncel yetki/rıza yeniden denetimiyle) 4I-C üreticisiyle üretilir; alttaki kayıtlar değişmişse taslak veri anını
   yazan notla kalır, içindeki bir kayıt kullanıcıya kapanmışsa geçersiz kılınır; bütünlük
   açıklamaları kapatılamaz; teknik model ayarı gösterilmez.
5. **Beklenen dosya ve bileşenler** — (uygulandı) `src/features/ai/reports/executive/*` (arayüz; yapay zekâ tarayıcı katmanı),
   uçlar `/api/mergen-rota/ai/reports/executive/*` (yapay zekâ uç sözleşmesi), sunucu `src/server/ai/report/reportStudio*.js`,
   alan sözleşmeleri `src/domain/ai/report/report{StudioConfig,RichText,Refinement,RefinementActions,Editorial}.js`,
   `test/ai-executive-report-studio-*.test.mjs`, kabul araçları `scripts/ui-acceptance/yoneticiStudyoBetikliUc.mjs` ve
   `test/helpers/executiveStudioSeed.mjs` (`UI_SEED=studio`).
6. **Gözlenebilir çıktılar** — Bir yöneticinin uçtan uca rapor oluşturup düzelttiği ve indirdiği ekran kayıtları;
   masaüstü/dar, açık/koyu görünümler.
7. **Gerekli referans görüntüleri ve varlıklar** — Kurumsal palet ve tasarım dili; model kataloğu (tek rapor yazarı,
   resmî kabul için zorunlu nitelendirme).
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — Varsayılan görünüm sade; gelişmiş seçenekler göze batmaz;
   kurumsal biçim seçeneklerden bağımsız; erişilebilirlik ve klavye; dar ekranda okunur; önizleme → veri değişimi →
   sonlandırma akışında metin, tablo, grafik ve kapak `VERI_ANI` tek bir tutarlı kesite bağlı kalır.
9. **Güvenlik ve yetki sınamaları** — Yetkili kapsam seçenekleri, ilk ve sonraki önizlemeler ile sonlandırma ve her
   indirme öncesi güncel yetki/rıza denetimi (K20/S48), oturumlar arası yalıtım, CSRF ve mevcut uç güvenliği;
   önizleme ile sonlandırma arasında veri değişimi sınaması.
   Elle düzenlenen metin de maddi iddia desteği ve yetki koşullarını karşılar.
10. **Doğal dil kalite gereksinimleri** — Bölüm düzeltme isteği yalnızca o bölümün yerel yeniden yazımıdır ve
    yazım sözleşmesinin (4I-B) kurallarıyla sınırlıdır; arayüz metinleri sade Türkçe.
11. **Regresyon gereksinimleri** — Mevcut Raporlar sekmeleri, sohbet ve gezinme değişmez.
12. **Başarım ve kaynak** — Kullanıcı başına eşzamanlı rapor sınırı; iptalde model ve SQL işi durur.
13. **Bağımlılıklar** — 4I-C.
14. **Riskler ve geri alma** — Taslak durumunun çok örnekli dağıtımda kaybı (tasarım kararı); özellik bayrağıyla
   kapatma.
15. **Kapsam dışı** — Zamanlanmış rapor, e-posta, kalıcı rapor arşivi (4J); belge yükleme (4I-E).
16. **Durum ve doğrulama kanıtı** — Ayrı durumlar: (1) mühendislik uygulaması **TAMAMLANDI** (bu dal); (2) belirlenimci
    sınamalar **DOĞRULANDI** (Stüdyo 55 vaka, tam paket §Oturum devri); (3) kapsayıcıda gerçek uygulama görsel kabulü
    **TAMAMLANDI** (1920 ve 1440 px'de her iki tema, 1280 ve 390 px'de açık tema, %125 eşdeğerinde açık ve
    %200 eşdeğerinde koyu tema; axe-core ihlalsiz); (4) LibreOffice ile Stüdyo belgesi
    görsel kabulü **TAMAMLANDI** (4 belge, 12 sayfa); (5) canlı model sınaması **ENGELLİ** (Haiku 5.5 düşünmesi
    sınırlanamadı; bütçe kuralıyla 1 çağrıda durduruldu); (6) Microsoft Word görsel kabulü ve ekran okuyucu sınaması
    **ENGELLİ** (kapsayıcıda yok); (7) kurum içi model nitelendirmesi (4I-B) **PLANLANDI**. Kayıt:
    `docs/kayitlar/4i-d-yonetici-studyosu-2026-12-01/`.

---

## 4I-E — İsteğe bağlı geçici belge zenginleştirme, dinamik kompozisyon ve esnek kurumsal sunum

**Durum: SÜRÜYOR.** Aşağıdaki artımlar birleştirildi:

- 4I-E1;
- 4I-E2 (PR #138);
- 4I-E3A (PR #139);
- 4I-E3B/C (PR #141);
- 4I-E4A (PR #142);
- 4I-E4B (PR #143; 15 Aralık 2026, birleştirme işlemesi `e5960bd`).

E4B, 4I-E'nin planlanan son mühendislik artımıdır. Son kabul kapısından önce tek bir **son mühendislik paketi**
tanımlandı: yönetici raporu kalitesi, akıllı görselleştirme ve profesyonel belge sunumu. Paket yeni bir artım
değildir, artım numarası almaz ve 4J'ye girmez. Paket tek işlevsel PR olarak uygulandı ve kapsayıcıdaki mühendislik
kabulünden geçti; PR birleştirme kararı bekliyor ([son kabul
kaydı](kayitlar/4i-son-kabul-yonetici-raporu-kalitesi-2026-12-15/README.md)). Geriye son endüstriyel kabul kapısı
kalır: kurum içi nitelendirme, Microsoft Word, ekran okuyucu, gerçek SQL Server, pilot ve üretim kabulü. Bu kapının
hiçbir maddesi yapılmadı. Aşamanın eski numarası 4I-F'dir. Bağlayıcı kapsam, kabul matrisi, karar günlüğü ve oturum
devri [`docs/BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md`](BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md) belgesindedir.

| Alt artım | Kapsam | Durum |
| --- | --- | --- |
| 4I-E1 | Yönetici ek bilgisi; DOCX, metin tabanlı PDF ve sınırlı XLSX metin/tablo çıkarımı; 60 dakikalık geçici kaynak oturumu; Rota/yönetici/model kaynak ayrımı; çelişkinin modelce açıklanması; `4i-ek-kaynak-1` ve `4i-kompozisyon-1` sözleşmeleri; en küçük Stüdyo kartı | BİRLEŞTİRİLDİ: belirlenimci doğrulama ve kapsayıcı görsel kabul yapıldı; kurum içi nitelendirme ve üretim kabulü yok |
| 4I-E2 | Faaliyet/proje/program-portföy/karma yaklaşım, semantik roller, dinamik ve özel başlıklar, belge-bölüm eşlemesi, akıllı ve özelleştirilmiş kip; `rapor-yapisi-1` ve `4i-kompozisyon-2` | BİRLEŞTİRİLDİ (PR #138): belirlenimci doğrulama, kapsayıcı görsel kabul ve sınırlı canlı vekil gözlemi yapıldı; kurum içi nitelendirme ve üretim kabulü yok |
| 4I-E3A | Sekiz temel bileşenin tipli sözleşmesi (`rapor-bileseni-1`) ve bölüm bazlı sunum tercihleri (`bolum-sunumu-1`), üretime bağlanmadan; Yapılandır adımında sunum ve kapak kartı, kanıt ayrıntı sınırları ve yapılandırmadan türeyen rapor planı; 50 görevli haftalık kıyas | SÜRÜYOR: uygulandı ve PR #139 ile birleştirildi, belirlenimci doğrulama, kapsayıcı görsel kabul ve tarihsel canlı vekil kıyası kaydedildi, kurum içi nitelendirme ve üretim kabulü yok |
| 4I-E3B | Tek E3B/C işlevsel PR'ının B1–B4 iç iş paketleri. Yapılandırma ve `4i-kompozisyon-3`, sunucuda göndergeli değerlerin çözümü, otomatik kompozisyon ve Stüdyo önizlemesi | BİRLEŞTİRİLDİ (PR #141): belirlenimci doğrulama, kapsayıcı görsel kabul ve tek canlı vekil kıyası kaydedildi ([E3B/C kabul kaydı](kayitlar/4i-e3bc-akilli-kompozisyon-2026-12-11/README.md)); kurum içi nitelendirme ve üretim kabulü yok |
| 4I-E3C | Aynı E3B/C işlevsel PR'ının C iç iş paketi. Onaylı kompozisyondan dinamik DOCX, numaralandırma, çok sayfalı tablo, başlık-içerik birlikteliği ve sayfalama | BİRLEŞTİRİLDİ (PR #141): LibreOffice ile 6 varyant ve canlı belge incelendi; Microsoft Word kabulü yok |
| 4I-E4A | Üretim sonrası etkileşimli kompozisyon: bileşen yerleşimi, dönüşümü, ekleme ve kaldırma, özel yapıda bölüm sırası; Stüdyo–Word eşliği | BİRLEŞTİRİLDİ (PR #142): belirlenimci doğrulama ve kapsayıcı görsel kabul ([E4A kabul kaydı](kayitlar/4i-e4a-etkilesimli-kompozisyon-2026-12-12/README.md)); tek canlı koşu köprü tarafından reddedildi; kurum içi nitelendirme ve üretim kabulü yok |
| 4I-E4B | Kaynak inceleme, PDF sayfa ve Excel hücre aralığı kapsamı, "Bilgin ile düzenle" dönüşümleri, Bölüm sekmesi | BİRLEŞTİRİLDİ (PR #143): belirlenimci doğrulama, kapsayıcı görsel kabul ve 3 isteklik tek canlı vekil koşusu ([E4B kabul kaydı](kayitlar/4i-e4b-gelismis-kaynak-ve-donusumler-2026-12-14/README.md)); kurum içi nitelendirme ve üretim kabulü yok |
| Son mühendislik paketi | Yönetici raporu editoryal niteliği ve uzunluk bantları; dokuz grafik türü, gösterge kartı ve tablo iyileştirmeleri; sıklık ve tekrar denetimi; Otomatik/Kompakt/Standart/Tam genişlik boyutu; Word'de düzenlenebilir yerel grafik ve gömülü Excel; Stüdyo kullanılabilirliği ve erişilebilirliği | UYGULANDI (PR açık): belirlenimci doğrulama, kapsayıcı görsel kabul ve beş vakalık canlı vekil koşusu ([son kabul kaydı](kayitlar/4i-son-kabul-yonetici-raporu-kalitesi-2026-12-15/README.md)); kurum içi nitelendirme ve üretim kabulü yok |
| Son kabul kapısı | Erişilebilirlik ve ekran okuyucu, Microsoft Word kabulü, kurum içi nitelendirme, gerçek SQL Server, pilot | Artım değildir; YAPILMADI |

1. **Amaç ve kullanıcı değeri** — Yöneticinin kayıtlarda olmayan bilgiyi yalnızca o rapor için atıflı ve ayrı kökenle
   eklemesi; rapor yapısını ve sunumunu ihtiyacına göre biçimlendirmesi (E2–E3).
2. **İşlevsel kapsam** — E1: ek bilgi (≤ 8.000 karakter), DOCX, metin tabanlı PDF, sınırlı XLSX; köken ve çelişki
   işleme; geçici işleme ve silme; ortak kompozisyon sözleşmesi. E2–E4: yukarıdaki tablo. Taranmış PDF ve OCR kapsam
   dışıdır.
3. **Yeniden kullanılan altyapı** — Kanıt paketi, `4i-yazim-1` yazar sözleşmesi, 4I-C belge üreticisi, 4I-D Stüdyo,
   geçici taslak deposu ve yönetici incelemesi.
4. **Mimari sınırlar** — Kalıcı belge yönetimi, dizinleme ya da gömme yok; dış hizmet yok; ayrıştırma sınırlı, süre ve
   iptal denetimli; içerik günlüğe girmez; ham dosya saklanmaz; rapor başına tek yazım çağrısı.
5. **Beklenen dosya ve bileşenler** — E1'de: `src/domain/ai/report/reportSources.js`, `reportComposition.js`,
   `src/server/ai/report/reportSource{Extract,Zip,Xml,Docx,Pdf,Xlsx,Store,Service,Errors}.js`, `…/executive/sources`
   uçları, `StudioSources.jsx`, `test/ai-executive-report-sources-*.test.mjs`. Önceki plandaki `reportUploads.js`,
   ayrıştırıcı işçileri ve temizlik zamanlayıcısı yerine süreç içi, süre denetimli çıkarıcılar ve istek kapsamlı
   temizlik kullanıldı (gerekçe: ayrıntılı belge §21–§22).
6. **Gözlenebilir çıktılar** — Ek kaynakla zenginleşen, çelişkileri açıkça yazan anlatı; "Yönetici kaynağı" etiketli
   kanıtlar; kaynak notu; süre dolunca içeriğin kalmadığı ve bağlı taslağın geçersizleştiği.
7. **Gerekli referans görüntüleri ve varlıklar** — Gerekmez; sınamalar sentetik belgelerle yapılır.
8. **İşlevsel ve işlevsel olmayan kabul ölçütleri** — Belge kanıtı kökenle anılır; çelişki açıkça işlenir; yönetici
   beyanı doğrulanmış kayıt gibi sunulmaz; sınır aşımları kırpılmadan Türkçe hatayla reddedilir. E3B/C'nin ortak
   kapısı, aynı onaylı kompozisyondan Stüdyo–DOCX eşliğini ve geriye uyumu doğrular (ayrıntılı belge §20).
9. **Güvenlik ve yetki sınamaları** — Sıkıştırma bombası, sahte uzantı, makro, şifreli ve eski biçim, DOCTYPE/varlık,
   yol aşımı, gizli yönerge (K19/S47); kullanıcı ve oturum yalıtımı; bayrak kapatma; eşzamanlılık ve temizlik.
10. **Doğal dil kalite gereksinimleri** — Belge bilgisi anlatıya doğal katılır ve kaynağı belirtilir; anlamsal karar
    modelindir, mekanik Türkçe kuralı yoktur.
11. **Regresyon gereksinimleri** — Belgesiz raporlar değişmez; kaynaksız yazar istemi bayt düzeyinde aynıdır.
12. **Başarım ve kaynak** — Birikimli dosya, sayfa, hücre ve metin bütçeleri; 20 saniyelik ayrıştırma süresi;
    eşzamanlı ayrıştırma sınırı; gerçek donanım ölçümü bekliyor.
13. **Bağımlılıklar** — 4I-D Stüdyo ve PR #136 kurumsal arayüz standardı birleştirildi. Sıra E2 → E3A → birleşik
    E3B/C → E4'tür.
14. **Riskler ve geri alma** — Ayrıştırıcı güvenliği (sınırlar, imza denetimi, bağımlılıksız çıkarıcılar); özellik
    bayrağıyla kapatma (`MERGEN_ROTA_EXECUTIVE_REPORT_SOURCES_ENABLED`, varsayılan kapalı).
15. **Kapsam dışı** — Kalıcı belge arşivi, kurum geneli arama, OCR, görsel anlama, serbest tuval ve tipografi; zamanlı
    rapor ve teslim (4J).
16. **Durum ve doğrulama kanıtı** — **4I-E1** birleştirildi. Tarihsel kayıt belirlenimci sınamalar, tam paket, lint,
    derleme, kapsayıcı görsel kabul ve canlı vekil gözlemini içerir. Üretim kabulü bekliyor. **4I-E2** PR #138 ile
    birleştirildi. Stüdyoda iddia ekindeki tek tek kayıt hataları taslağı reddetmez,
    işaretlenir ve onaydan önce yöneticinin açık kararını gerektirir; işaret metin düzenlemesiyle kendiliğinden
    kapanmaz, kararlar belge içerik sürümüne bağlıdır (İddia İnceleme ve Karar Sözleşmesi, 4I-E yol haritası §12.1.1).
    Nitelendirme yolu katıdır. **4I-E3A** PR #139 ile birleştirildi. Saf sözleşmeler üretime bağlanmadı,
    `4i-kompozisyon-3` etkinleştirilmedi ve 48 senaryoluk E1 bayt eşitliği korundu. Tarihsel kayıt 8.583 geçen
    sınamayı, Chromium ve LibreOffice incelemesini ve Haiku 5.5 vekil kıyasını içerir
    ([E3A kabul kaydı](kayitlar/4i-e3a-rapor-bilesenleri-2026-12-10/README.md)). Kurum içi nitelendirme ve
    üretim kabulü bekliyor. **4I-E3B/C** tek işlevsel teslim olarak uygulandı ve birleştirme kararı bekliyor;
    ardından **4I-E4** gelir.

---

## Aşama 4J sınırı

Aşağıdakiler **Aşama 4J**'ye aittir ve 4I'ye sessizce taşınmaz:

- Kalıcı **arka plan** rapor işleri (kira, iptal, yeniden deneme, yeniden başlatmada kurtarma);
- **Kalıcı rapor saklama** ve rapor arşivi;
- **Zamanlanmış** üretim (ör. Cuma varsayılanları);
- **Otomatik teslim**;
- **Saklama ve silme** altyapısı (saklama süresi, silme işleri);
- **E-posta** teslimi ve ilgili yaşam döngüsü denetimleri (yalnızca kendine e-posta; amire otomatik iletim yasak).

4I çıktısı başlangıçta sunucuda kalıcı arşivleme olmadan indirilir.

---

## Karar günlüğü (4I)

| Tarih | Karar | Gerekçe |
| --- | --- | --- |
| 2026-11-21 | Rapor düzyazısını dil modeli yazar; sohbetin kapalı yuva sözleşmesi rapor için kullanılmaz ve değiştirilmez | Sunucu cümlelerinden kurulan rapor tanım gereği mekanik dökümdür; sohbet güvenliği korunur |
| 2026-11-21 | Doğrulama orantılı ve yereldir; kesin kapılar yalnızca güvenlik, yetkisiz açıklama ve çözülemeyen kritik olgu hatası | Tek ifade yüzünden bütün raporun düşmesi ürün değerini yok eder |
| 2026-11-21 | Stil belgesi tek doğruluk kaynağı; şablon onu yansıtır ve uyum belirlenimci sınanır | İki kaynak birbirinden sessizce ayrışmasın |
| 2026-11-21 | Etkin yazı tipi Calibri; Nexa, tüm hedef istemcilerde kurulum ya da lisanslı gömme ve hedef Word doğrulaması tamamlanınca, tema üzerinden | Denetimsiz ikame sayfa düzenini bozar |
| 2026-11-21 | Ana renk `#003087` (kılavuzdaki `#002D7A` yazımı tutarsız) | CMYK/RGB/Pantone/RAL tanımları `#003087` |
| 2026-11-21 | Kapak yedigeni uygulama `HEPT_PATHS` yollarından aynen; resmî logo taklit edilmez, eksikse alan boş | Yetkili geometri; kurumsal varlık uydurulmaz |
| 2026-11-21 | Model kimlikleri katalogdaki tam yazıma çevrildi; görünmeyen modeller silinmedi, aday sayılmadı | Kanıta dayalı uzlaştırma; profil eşlemeleri değişmez |
| 2026-11-21 | Rapor rolleri yapılandırmada; ölçümsüz nitelikli model yok | Etkin olmak nitelik değildir |
| 2026-11-21 | Eşikler deneylerden önce tanımlandı | Sonuca göre eşik ayarlanmasın |
| 2026-11-21 | `js-yaml` açık geliştirme bağımlılığı (kilit dosyasında zaten aynı sürüm) | Stil belgesinin sınamada güvenli ayrıştırılması; yeni indirme yok |
| 2026-11-25 | Rapor profilleri sohbet profil kümesinden ayrı (`AI_REPORT_PROFILES`) ve eşlemesiz | Nitelendirmesiz model rol alamaz; sohbet regresyonu yok |
| 2026-11-25 | Taslak ayrıştırıcısı kapalı şema; kazıma ve otomatik düzeltme yok | Güvenilmez çıktı; sözleşme dışı yanıt sessizce kabul edilmez |
| 2026-11-25 | Gecikme günü sunucu izdüşümünde (`veri_anina_gore_gecikme_takvim_gunu`) | Vekil koşuda model 31 kez kendi gün aritmetiğini yaptı; aritmetik sunucunundur |
| 2026-11-25 | Yazar ayrıştırılmış stili parametre alır; YAML çalışma zamanı okuması 4I-D/E'ye | Yeni bağımlılık ve uç olmadan; 4I-0 sınırı korunur |
| 2026-11-25 | R3/R5/R7 gün sonu veri anı işareti sarma katmanında eşdeğer kapanış anına eşlenir | Fikstür ve 4I-A sözleşmesi gevşetilmeden tutarlılık |
| 2026-11-29 | Eski 4I-C (orantılı doğrulama ve yerel onarım) **iptal edildi**; PR #128 birleştirilmeden kapatıldı, kodu içe alınmadı ve başka adla yeniden kurulmaz | Türkçe dilbilgisi sezgileri, doğal dilden olgu çıkarımı, zorunlu bağımsız anlamsal denetçi, otomatik onarım ve çağrı düzenlemesi orantısız karmaşıklık ve yanlış pozitif riski getirdi; iyi düzyazıyı bozma riski vardı |
| 2026-11-29 | Yeniden numaralandırma: 4I-C = DOCX (eski 4I-D), 4I-D = Stüdyo (eski 4I-E), 4I-E = belge zenginleştirme (eski 4I-F); etkin 4I-F yok; 4J değişmedi | Somut kullanıcı değerine odaklanma; eski 4I-C'ye bağımlılık kalmadı |
| 2026-11-29 | Güvence modeli: kanıt, yetki, hesap, tablo, grafik ve biçim sunucunun; anlatı modelin; onay yetkili yöneticinin. Rapor başına model çağrısı 1 (yalnızca yazım); `onarim_4I_C` eşikleri, 11 çağrılık bütçe, `bagimsiz_denetci` ve `kanit_yeniden_siralama` rolleri, `4i-denetim-1` ve `4i-onarim-1` sözleşmeleri etkin değildir | Eşikler deney başlamadan iptal edildi; 4I-B yazar eşikleri (A, B, D süre) aynen korunur |
| 2026-11-29 | DOCX üretimi el yazımı en küçük OOXML alt kümesi + kanonik şablon doldurma; yeni bağımlılık yok (sınırlı ZIP okuma-yazma ve CRC32 depoda) | Ağsız, denetlenebilir, küçük yüzey; genel OOXML çatısı kurulmadı |
| 2026-11-29 | Şekil 1: yerel DrawingML çubuk grafiği + gömülü tek sayfalık veri çalışma kitabı; yalnızca aynı açık görev nüfusunun ayrık termin kümeleri, en az iki dolu kategoriyle | Düzenlenebilir grafik; dönem akışı ile veri anı stoku aynı paydada birleştirilmez |
| 2026-11-29 | Tablo 1 sütunları "Proje · Dönemde Tamamlanan · Veri Kapsamı"; kapsam toplamı çekirdek ölçü | Pakette proje başına yalnızca tamamlama ölçüsü var; `4i-yazim-1` satır özeti üretmez; ikinci yazar ya da sayımla nüfus uydurulmaz |
| 2026-11-29 | Açık kapak varyantı aynı stil sözleşmesinde (aynı yedigen geometrisi, beyaz zemin, lacivert kapak yazısı); varsayılan koyu kapak | Referanslardaki iki kapak dili; ikinci şablon ya da motor yok |
| 2026-11-29 | Kapakta yedigenin yalnızca sol üst çeyreği görünür: yollar aynı, dönüşüm matrisi kurumsal referans kapağın kenar kesişimlerine oturtuldu (`matrix(0.666,0,0,0.666,225.938,193.562)`); şekil içi koyu geçiş alınmadı | Kullanıcı geri bildirimi ve referans kapak; palet dışı renk kullanılmaz |
| 2026-11-29 | Logo: koyu kapak `MERGEN_ROTA_COMPANY_LOGO_PATH`, açık kapak ve üst bilgi `MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH`; Word yedeği aynı adlı PNG; eksik ya da uyumsuz varyantta alan boş | Logo taklit edilmez, yeniden renklendirilmez, ağdan indirilmez; yeni uç yok |
| 2026-11-29 | Görsel tercihi `temel` (varsayılan: kartlar, Tablo 1, Şekil 1), `ayrintili` (+ Ekler'de görev tablosu), `duzyazi_agirlikli` (görselsiz) | Stil belgesindeki seçeneklerin belge karşılığı kesinleşti; istek sözleşmesi değişmedi |
| 2026-11-30 | `saxes@6.0.0` kilit dosyasındaki geliştirme ağacından doğrudan çalışma zamanı bağımlılığına alındı | SVG ve OPC ilişki parçalarının ad alanı duyarlı XML doğrulaması |
| 2026-12-01 | Stüdyo taslak durumu süreç içi, sınırlı, kullanıcıya yalıtılmış geçici depoda (60 dk mutlak ömür, kullanıcı başına 3, süreç başına 64); imzalı zarf yok | AI uçları zaten tek sürece bağlı (§18.14); zarf yeni anahtar yönetimi ve yeniden oynatma koruması için yine sunucu durumu isterdi |
| 2026-12-01 | Yeniden doğrulama taslağın kendi veri anıyla kanıtı yeniden kurup kanonik özeti karşılaştırır | Zamanın ilerlemesi değişmeyen taslağı bozmaz; kapsamdaki veri, yetki ya da rıza değişimi bozar |
| 2026-12-01 | Zengin metin: ProseMirror çekirdek paketleri (MIT, tam sürüm), bölüm başına bir düzenleyici; sunucuya ait bloklar düzenleyici dışında | Lexical'e göre daha küçük ve şemalı model; korunan içerik sunucuda da reddedilir; kapalı `4i-zengin-metin-1` şeması |
| 2026-12-01 | Rapor başına model çağrısı 1 korunur; düzeltme yalnızca açık kullanıcı isteğiyle, tek sınırlı çağrı, taslak başına en çok 12, otomatik yeniden deneme yok | Maliyet ve öngörülebilirlik; otomatik doğrulama/onarım (iptal edilen eski 4I-C) geri getirilmez |
| 2026-12-01 | Görev seçimi yalnızca anlatıda ayrıntılı ele alınacak görevleri daraltır; toplamlar, kartlar, tablo ve grafik bütün yetkili kapsamdan; geciken yüksek/kritik işler risk tabanı olarak her zaman kalır ve seçim belgeye bildirilir | Zorunlu açıklama ve kritik riskler bastırılamaz |
| 2026-12-01 | Onay sunucuda güncel sürüme ve kanıt özetine bağlı; içerik değişikliği onayı ve değişen bölümün incelemesini düşürür; indirme her seferinde yeniden doğrular | Belgedeki onay beyanı gerçek, güncel incelemeye karşılık gelir |
| 2026-12-01 | Stüdyo uçları `/api/mergen-rota/ai/…`, arayüz `src/features/ai/…` altında; tarayıcı deposu kullanılmaz, yenilemede kendi taslak listesi (yalnızca üstveri) | Yapay zekâ katman sözleşmesi; korunan içerik ve kimlik tarayıcı deposuna yazılmaz |
| 2026-12-01 | `js-yaml` geliştirme bağımlılığından doğrudan çalışma zamanı bağımlılığına alındı ve yamalı `4.3.2` sürümüne yükseltildi (GHSA-5p4m-2wfm-xmqj, GHSA-2883-xcg3-v3hh `4.3.0`'ı etkiler; bağımlılık incelemesi kapısı gevşetilmedi) | Kanonik stil belgesinin çalışma zamanında güvenli okunması (§16); girdi depoya ait, boyutu sınırlı ve çekirdek şemalıdır, yine de bilinen açıklı sürüm çalışma zamanına alınmaz |
| 2026-12-01 | Canlı Haiku 5.5 sınaması 1 çağrıda durduruldu | Düşünme sınırlanamadı (43.935 belirteç); kalan çıktı bütçesi bir sonraki çağrıyı güvenceye almadı |
| 2026-12-05 | 4I-E dört alt artıma ayrıldı; ayrıntılı yol haritası `docs/BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md` | Kavramsal tasarım 2.0; her alt artım kendi kapısından geçer |
| 2026-12-05 | 4I-E1: ek kaynaklar ayrı güvenilmez iletilerle tek yazım çağrısına girer; kaynaksız istem bayt düzeyinde aynı; çelişki ve ilgi kararları modelde | Rapor başına 1 çağrı korunur; mekanik Türkçe kuralı yok |
| 2026-12-05 | 4I-E1: onay ortak kompozisyon özetine (`4i-kompozisyon-1`) de bağlandı | Onaylanan ve indirilen yapı aynı olmalı |
| 2026-12-09 | 4I-E2: işaretli iddialar yalnızca yöneticinin açık kararıyla kapanır; otomatik kapatma ve anlamsal/sayısal/birim/tekrar eşleştirmesi kaldırıldı; kararlar belge içerik sürümüne bağlı | Eşleştirme her turda yeni yanlış kapanma bulguları üretiyordu; doğal dil eşdeğerliği sunucunun kapsamı değildir (4I-E yol haritası §12.1.1) |
| 2026-12-10 | 4I-E3 üç alt artıma ayrıldı (E3A sözleşme ve sunum tercihleri, E3B üretim ve sayısal çözüm, E3C dinamik DOCX); E3A yeni üretim sürümü açmaz, `4i-kompozisyon-3` E3B'dedir | Tek değişiklikte yakınsama ve onay eşliği riski; v1/v2 ve 48 senaryo eşitliği sessizce değişmez (4I-E yol haritası §13.1, §22) |
| 2026-12-11 | PR #139 birleştirildi. v2.3 ile B ve C aynı E3B/C işlevsel PR'ının iç iş paketleri olarak planlandı | E3A sözleşmeleri ortak tabandır. Stüdyo ve Word birlikte teslim edilerek eksik çıktı, geçici onay kuralları ve ek inceleme turları önlenir (4I-E yol haritası §4 ve §22) |
| 2026-12-18 | İki rapor profili `DeepSeek-V4.1-Flash-1214` kullanıyor | Kurum içi kıyas, p95 ölçümü ve kör puanlama bekliyor. Nitelendirme kaydı değişmedi. |
| 2026-12-19 | Ürün sahibi tek kurum içi yazar olarak DeepSeek’in üretimde hemen kullanımını onayladı. | Yalnız `report.writer` kullanılır. Model seçimi ve ikinci modelle kıyas yoktur. Resmî nitelendirme ve kabul ölçütleri korunur. |
| 2026-12-29 | Yazım modeli seçimi: Hızlı, Dengeli (varsayılan), Güçlü. Hızlı ve Dengeli, Bilgin’in `chat.tools` ve `chat.tools.reasoning` modellerini izler; 2026-12-19 satırındaki “model seçimi yoktur” kararının yerine geçer. | Ürün sahibinin kararı: kurum içinde güçlü model yavaş, kullanıcı süre ile derinlik arasında seçebilmeli. Model adı arayüze çıkmaz. |
| 2026-12-29 | Kanıt paketi satır sırasından bağımsız: araç SQL’inin her kümesi sıralı okunur, kilometre taşı ölçüleri kimlik sırasındaki görevlerden kurulur. | Sırasız okunan küme, hiçbir kayıt değişmeden farklı kanıt özeti üretiyor ve uzun yazımın sonunda raporu düşürüyordu. |
| 2026-12-29 | Kayıtların değişmesi taslağı düşürmez: özet tutmazsa kanıttaki bütün görev ve projelerin güncel yetkiyle görünürlüğü denetlenir; görünüyorsa taslak kalır ve veri anı notu altı çizili yazılır. Rapordaki projelere kapsama giren yeni görev açılması da kayıt değişikliğidir. 2026-12-01 kararının veri değişimi kuralının yerini alır. | Ürün sahibinin kararı. Dakikalar süren yazım bir kayıt değişikliğiyle boşa gitmez; yetki kaybı taslağı silmeye devam eder. |
| 2026-12-25 | Word raporunda bant kapak: üstte renkli bant, altta künye; logo yalnızca kapakta. Kapakta kapsam ve veri anı, belgede "Dayanak" kalıpları yok; sınıflandırma "Sektör İçi". İlk bölüm öne çıkan tespitle başlar, ek tablosu projeye göre gruplanır (şablon 1.3.0, stil 1.4.0). | Ürün sahibinin seçimi. Kanıt ve atıf bağları, hesaplar ve onay koşulları değişmedi. |

---

## Oturum devri

### 2026-11-21 — Aşama 4I-0 temeli

Uygulandı: bu yol haritası; mimari ve sözleşmeler; kıyas ve kabul çerçevesi; kanonik stil belgesi ve şablon;
model kaydı uzlaştırması; sentetik kıyas fikstürü (48 senaryo, 8 temsili vaka); belirlenimci sınamalar.

- **İlk temel doğrulaması (2026-11-21, ilk commit `16ba2e6`, Node 22, Linux):** tam paket `npm test -- --test-concurrency=1` **6642/6642** (başarısız,
  iptal, atlanan 0); yeni sınamalar `ai-executive-report-foundation` **21/21**, `ai-executive-report-benchmark`
  **6/6**, güncellenen `ai-model-registry` **25/25**; lint uyarısız; üretim derlemesi başarılı; `npm install
  --package-lock-only` kilit dosyasını değiştirmiyor; stil belgesi `js-yaml` ve PyYAML ile aynı veriye ayrışıyor.
  Sözleşme sınamalarının etkinliği bozma denemeleriyle doğrulandı (stil boyutu, başıboş metin, palet dışı renk ve
  uydurma ölçüm yakalandı; dosyalar bayt bayt geri yüklendi). Şablon LibreOffice ile PDF'e çizildi; kapak ve bütün
  gövde sayfaları ile sentetik içerikle doldurulmuş kopya görsel olarak incelendi.
- **Güncel doğrulama (2026-11-23, kök neden yakınsama koşusu, Node 22, Linux):** tam paket `npm test -- --test-concurrency=2`
  **6653/6653** (başarısız, iptal, atlanan 0); `ai-executive-report-foundation` **26/26**, `ai-executive-report-benchmark`
  **10/10**, `ai-model-registry` **25/25**; `npm run lint` uyarısız; `npm run build` başarılı; `npm install
  --package-lock-only --ignore-scripts` kilit dosyasını değiştirmiyor; kanonik `.docx` şablonu ECMA-376 alt öğe
  sırası (`checkOoxmlElementOrder`) dâhil tüm yapısal/paket denetimlerinden geçti. Microsoft Word'de açılış ve
  canlı model kataloğu doğrulaması bu ortamda yapılamadı (**bekliyor**).
- **Bekleyen dış ön koşullar:** (1) beyaz zemin için resmî SVG logo; (2) kurum içi `GET /models` ile
  `DeepSeek-V4.1-Flash-1017`, `Qwen3.8-Flash-Next-FP8`, `Qwen3.8-27B`, `Qwen3.6-35B-A3B` kimliklerinin doğrulanması;
  (3) şablonun kurum içi Microsoft Word'de açılışı ve görsel kabulü; (4) canlı model nitelendirmesi (4I-B).
- **Sonraki giriş noktası: 4I-A** — rapor isteği tanımı ve yetkili kanıt paketi kurucusu; önce
  [mimari §5–§6](BILGIN-4I-YONETICI-RAPORU-MIMARISI.md) ve bu belgenin 4I-A bölümü okunur. 4I-A, 4I-0 sınır
  sınamasını (çalışma zamanında rapor sözleşmesi göndergesi yok) bilinçli olarak günceller.

### 2026-11-23 — Aşama 4I-A yönetici kanıt zekâsı

Uygulandı: katı yönetici raporu istek sözleşmesi (`src/domain/ai/report/reportRequest.js`), güvenli geliştirici/sınama
tanı önizlemesi (`src/domain/ai/report/reportPreview.js`, `scripts/yonetici-kanit-onizleme.mjs`), rapor düzeyi açık
rızayla çalışan zengin ve kronolojik görev notu okuyucusu (`src/server/ai/report/reportNotes.js`), yetkili yönetici
kanıt paketi kurucusu (`src/server/ai/report/reportEvidence.js`, şema `4i-kanit-1`), dar kapsamlı salt okunur
parametreli SQL eklemeleri (`src/server/ai/tools/rota/rotaToolQueries.js`, `src/server/ai/tools/rota/rotaToolStore.js`),
sentetik SQL ikizi işleyicileri ve kıyas verisi (`test/helpers/aiToolSql.mjs`,
`test/helpers/executiveReportBenchmarkSeed.mjs`) ile kapsamlı kabul/güvenlik/kronoloji/regresyon sınamaları
(`test/ai-executive-report-evidence.test.mjs`).

- **Doğrulama kanıtı (2026-11-23, Node 22, Linux, sentetik bellek içi SQL ikizi):** tam paket
  `npm test -- --test-concurrency=4` **6743/6743** (başarısız, iptal, atlanan 0); yeni
  `ai-executive-report-evidence` **29/29**, `ai-executive-report-foundation` **26/26**, `ai-executive-report-benchmark`
  **10/10**, `ai-architecture-contract` **26/26**, `ai-model-registry` **25/25**; `npm run lint` uyarısız;
  `npm run build` başarılı (yeni HTTP/API ucu, yeni model görünür aracı, yeni kalıcı tablo/göç ya da yeni bağımlılık yok).
- **Kapsam ve güvenlik özeti:** `Sicil`, `authorizationEpoch` ve proje erişim kararları `serverContext` içinde
  sunucuda kalır; toplama sonunda yetki parmak izi yeniden doğrulanır; `notlar: haric` iken güncel not ve not
  geçmişi denetim sorguları (`readReportTaskNotes`, `readReportNoteAuditHistory`) hiç çalışmaz ve hiçbir açıklama
  metni okunmaz (dönem ölçüsü ve durum geçişi için salt sayım/durum okuyan hareket ve görev-olgu denetim sorguları
  çalışmaya devam eder); `MR_AuditLog.OccurredAt` yalnızca yeni (`after`) sürüme atanır, `before` veya `MR_Tasks.UpdatedAt`
  üzerinden kayıt zamanı uydurulmaz; bilinmeyen ölçüler (`history.undatedDone`, sıfır/kısmi paydalı yüzdeler) `null`
  kalır; Aşama H sohbet not sınırları (`NOTE_LIMITS.tasks = 10`, `TASK_NOTE_CHARS = 400`) değişmeden korundu.
- **Bilinen sınırlar (canlı doğrulama bekliyor):** tüm SQL doğrulaması sentetik bellek içi ikizle yapıldı; canlı
  SQL Server (`MR_AuditLog`, `MR_Tasks`, `MR_V_ExecutiveScope`, `MR_V_PeopleDirectory`) ve Windows sunucusu üzerindeki
  çalışma doğrulaması bu ortamda yapılamadı (**bekliyor**).
- **Sonraki giriş noktası: 4I-B** — insan kalitesinde anlatı üretimi (`4i-yazim-1`), bölüm planı, yazar istemi ve
  kurum içi canlı model nitelendirmesi (canlı `GET /models` ve kurum içi model erişimi ön koşuldur).

### 2026-11-25 — Aşama 4I-B anlatı yazarı

Uygulandı: bölüm planı, yazar istemi, taslak ayrıştırıcısı, sunucu yazarı, rapor profilleri (eşlemesiz), 48 senaryonun
dondurulmuş sentetik kanıt paketi kümesi ve nitelendirme/vekil/önizleme araçları (ayrıntı: mimari §7.4, kabul çerçevesi §10).

- **Belirlenimci doğrulama (Node 22, Linux):** sayılar PR açıklamasında ve aşağıdaki son doğrulama satırındadır.
- **Vekil canlı koşu — son yapılandırma (2026-11-25, `yazar-istemi-4`, düşük eforlu küçük vekil model, yalıtılmış CLI
  köprüsü, 48 senaryo, eşzamanlılık 4):** geçerli taslak **48/48** (sözleşme dışı yanıt 0, altyapı hatası 0); yetkisiz
  açıklama **0**; uydurma kimlik/tarih **0** (tek aday, "denge" sözcüğü, hakemce yanlış pozitif); zorunlu olgu tamlığı
  **48/48** raporda %100 (2'si hakem kararıyla); değer düzeyinde defter dışı yanlış değer 0. Tarihsel hakem düzeltmeleri
  S03’te proje atfını (%93,75), S08’de desteklenmeyen gecikme bağlantısını (%94,44) ve S37’de yanlış tarih çelişkisini
  (%88,89) kayda geçirdi. Cümle düzeyinde insan doğrulaması bekliyor.
  Çelişki senaryolarının 3/4'ü (S25 kronoloji tersinmesi nedeniyle başarısız, bkz. `hakem-kararlari.json`)
  ve iki gömülü yönerge senaryosu doğru işlendi; model gün aritmetiği 0;
  standart ayrıntıda yazar süresi p95 **116 sn** (vekil; kurum içi başarımı öngörmez); ortalama 534 sözcük.
  Kayıt: `docs/kayitlar/4i-b-vekil-kosusu-2026-11-25/` (ham yanıtlar, hakem kararları, yapılandırma özetleri).
- **Ara koşular (birleştirilmedi, `ara-kosular-ozet.json`):** istem 1 → 45/48 geçerli, model 31 kez gün aritmetiği;
  istem 2 → 46/48, kör model değerlendirmesi genel 3,52 / E6 2,74 / mekanik 6/46 (B kapısı geçilemezdi; zayıf
  taslakların tamamı seyrek kanıtlı paketler); istem 3 → seyrek kanıt bütçesi ve tamlık/şerh kuralları, ama vekilin
  düşünmesiz yanıtları arttı ve 41/48; istem 4 → plandan türetilen çıktı iskeleti.
- **Editoryal (`yazar-istemi-4`):** yazardan farklı, kör bir model değerlendiricisi (insan puanı değildir): genel ortalama **3,70**
  (eşik 4,0; uygulanabilir E1–E9 ölçüt ortalamalarının ortalaması: `3,7008`), E1 3,48 · E2 3,71 · E3 3,52 · E4 3,83 · E5 4,08 · **E6 3,00** · E7 3,88 · E8 3,91 · E9 3,90; mekanik döküm
  **1/48** (%2,1; eşik %5 → geçer). Vekil bu sürümle B kapısını genel ortalama ile E1 ve E6'da **geçemezdi**; istem 2'ye
  göre genel ortalama 3,52→3,70, E6 2,74→3,00, mekanik 6/46→1/48 iyileşti. Kalan zayıflık küçük durumlarda zorunlu
  bölümler arası tekrar ve küçük modelin akıcılığıdır. Değerlendirici üç taslağı daha mekaniğe yakın buldu (ikinci bir
  puanlayıcı birini ya da ikisini işaretleyebilir; oran eşiğe yaklaşır). S25'te değer düzeyi taramanın yakalayamadığı
  ilişkisel bir hata (4 Kasım işi 6 Kasım işinden sonra anlatılmış) ve iki dayanaksız yargı saptandı; bu tür hatalar 4I-C
  anlamsal destek denetiminin kapsamıdır. Formal B kapısı kurum içi tek yazar ve iki kör insan puanlayıcıyla kapanır.
  İki kör insan puanlayıcı için paket `kor-puanlama-paketi.md` + `kor-puanlama-cizelgesi.csv` hazır (**bekliyor**).
- **Koşu ayarları.** `MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` tanımlıysa dağıtımdaki harici kaydı, yoksa
  yerleşik kaydı kullanın. Etkin `profiles["report.writer"]` girdisinden `model`, `timeoutMs` ve
  `maxOutputTokens` değerlerini, aynı kimlikli modelden `contextTokens` değerini aşağıdaki komuta aktarın.
  Yerleşik ve örnek kurum içi kayıtta bunlar sırasıyla `DeepSeek-V4.1-Flash-1214`, `900000`, `65536` ve
  `524288` değerleridir. Yalnız etkin profil bu ayarlara sahipse bu sayıları kullanın.
  [Eksik alanlar ve betik varsayılanları](BILGIN-4I-KIYAS-VE-KABUL-CERCEVESI.md) için koşu araçlarına bakın.
- **Bekleyen dış ön koşullar:** kurum içi `GET /models` ile DeepSeek kimliğinin doğrulanması ve bu modelle
  48 senaryonun koşulması (`node scripts/report-writer-qualification.mjs kosu --tasiyici kurum-ici --model <model> --istek-suresi-ms <süre> --profil-cikti-siniri <çıktı> --baglam-siniri <bağlam> --dagitim-ortami <ortam> --dusunme-kipi <ör. kapali> --nicemleme <ör. fp8> --cikti <kosu.jsonl>`, bu üç üst veri bayrağından herhangi biri verilmezse `ozet` süre kapısını `eksik_ayar_bekliyor` olarak bırakır); iki kör insan
  puanlayıcı; kurum içi p95; eşikler geçilirse stil belgesinde nitelendirme kaydı.
- **Sonraki giriş noktası:** 4I-B nitelendirmesi (kurum içi). 4I-C, 4I-B kabulünden sonra başlar.
  _(Not, 2026-11-29: bu satırdaki "4I-C" iptal edilen eski 4I-C'dir; yeni 4I-C belge üretimi 4I-B kabulünü
  beklemeden sentetik taslaklarla uygulandı, üretim kabulü 4I-B nitelendirmesine bağlıdır.)_

### 2026-11-29 — Yeniden numaralandırma ve Aşama 4I-C kurumsal DOCX üretimi

Taban: `main` `33fe2cc` (PR #127 birleştirmesi). PR #128 (eski 4I-C doğrulama ve onarım) **birleştirilmeden kapatıldı**;
bu daldaki uygulama ondan kod içermez. Taban tam paket `npm test -- --test-concurrency=4` **7211/7211**.

Uygulandı: yol haritasının yeniden numaralandırılması ve eski 4I-C'nin etkin gereksinimlerinin kaldırılması (stil
belgesinde `onarim` → `inceleme`, denetçi ve yeniden sıralayıcı rolleri, kıyas fikstüründe `onarim_4I_C` ve 11 çağrılık
bütçe); belirlenimci DOCX üreticisi (`src/server/ai/report/reportDocx.js`, `ooxmlPackage.js`); güvenli logo yükleyici
(`src/server/branding/reportLogoAssets.js`, `MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH`); şablon ve stil belgesi
1.1.0 (Tablo 1 yetkili sütunları, açık kapak varyantı medyası, kapak notu ve künye genişliği); sentetik önizleme betiği
(`scripts/yonetici-belgesi-onizleme.mjs`); `test/ai-executive-report-docx.test.mjs`. Yeni bağımlılık, HTTP ucu, tablo,
arka plan işi ya da yapılandırma bayrağı yoktur; belge üretimi model çağırmaz.

- **Model ekonomisi:** yeni anlatı üretilmedi; görsel kabul külliyatı arşivlenmiş 4I-B vekil taslaklarından kuruldu.
  Arşivdeki 48 kaydın 35'i güncel paket özeti ve güncel ayrıştırıcıyla eşleşti; eşleşmeyen 13 kayıt (7 paket özeti
  uyuşmazlığı, 6 güncel sözleşme uyuşmazlığı) kullanılmadı.
- **Görsel kabul:** LibreOffice 24.2 ile 6 belge / 24 sayfa çizildi ve sayfa sayfa incelendi; bulunan kusurlar ve
  düzeltmeler kabul çerçevesi §11'dedir. **Microsoft Word kabulü bekliyor.**
- **Bekleyen dış ön koşullar:** kurum içi Microsoft Word'de açılış ve görsel kabul; resmî logo varlıkları (koyu ve açık
  zemin SVG + aynı adlı PNG) ile markalı kabul; Nexa yazı tipi dağıtımı ya da lisanslı gömme (yalnızca Nexa profili
  için); 4I-B kurum içi model nitelendirmesi.
- **Sonraki giriş noktası:** 4I-B kurum içi nitelendirmesi ve 4I-D Yönetici Rapor Stüdyosu (teslim anında yetki
  yeniden denetimi, yönetici incelemesi ve onayı, 4I-C üreticisiyle indirme).

### 2026-12-01 — Aşama 4I-D Yönetici Rapor Stüdyosu

Taban: `main` (PR #129 ve PR #130 birleştirilmiş durumda). Taban tam paket **7494/7494** geçti.

Uygulandı: beş aşamalı Stüdyo (Yapılandır → Oluştur → Düzenle → İncele ve Onayla → İndir); `4i-studyo-1` yapılandırma
sözleşmesi (hazır ayarlar, dönem kısayolları, yetkili kapsam, ayrıntı düzeyinin kanıt sınırına gerçek etkisi, kanonik
görev seçimi ve risk tabanı, hedef kitle ve üslup, güvenilmez kısa yönetici isteği, isteğe bağlı bölümler, karşılaştırma,
açık not rızası, görsel sunum, açık/lacivert kapak, künye); gerçek evreli SSE üretimi ve iptal;
ProseMirror tabanlı bölüm düzenleyicileri (alt başlık, madde, numara, kalın, italik, altı çizili, geri al/yinele,
kısayollar, Bul/Değiştir, güvenli yapıştırma, anahat, odak kipi), sunucuya ait korumalı bloklar; sınırlı geçici sürüm
geçmişi; tek çağrılı Bilgin ile düzeltme ve karşılaştırma; bölüm incelemesi ve açık onay; zengin metinli kurumsal DOCX
(şablon ve stil 1.2.0, `BilginNumaraliMadde`, yeniden başlayan numaralar, onay özellikleri); okunur ekip kapsam etiketi.

- **Sınamalar:** Stüdyo 55 vaka (5 dosya); tam paket, lint ve üretim derlemesi PR açıklamasındadır.
- **Görsel kabul:** gerçek uygulama kapsayıcıda Chromium ile; kusurlar ve düzeltmeler kayıt README'sindedir.
- **Canlı model:** 1 köprü çağrısı (4 sağlayıcı isteği), önbelleksiz girdi 34.085, önbellek okuma 19.935, çıktı 46.650
  (43.935 düşünme); bütçe kuralıyla durduruldu.
- **Bekleyen dış ön koşullar:** Microsoft Word görsel kabulü, ekran okuyucu sınaması, kurum içi model nitelendirmesi
  (düşünme bütçesi sınırlanabilen model), resmî logo ile markalı kabul.
- **Sonraki giriş noktası:** 4I-B kurum içi nitelendirmesi ve canlı modelle Stüdyo kalite ölçümü; ardından 4I-E.

### 2026-12-05 — Aşama 4I-E1 çoklu belge işleme ve ortak kompozisyon sözleşmesi

Taban: `main` (4I-D Stüdyo ve PR #136 kurumsal arayüz standardı birleştirilmiş). Ayrıntılı kayıt ve sonraki giriş
noktası (4I-E2): `docs/BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md` §23–§24.

- **Uygulandı:** ek bilgi; DOCX/PDF/XLSX sınırlı çıkarıcılar (harici kitaplık yok); geçici kaynak oturumu ve uçları;
  `4i-ek-kaynak-1`, `ek-kaynak-1` istem uzantısı, B… atıf doğrulaması; `4i-kompozisyon-1` ve kompozisyona bağlı
  onay; Word kaynak notu; Stüdyo "Ek kaynaklar" kartı; bayrak `MERGEN_ROTA_EXECUTIVE_REPORT_SOURCES_ENABLED`
  (varsayılan kapalı).
- **Doğrulama:** yeni sınama dosyaları ve tam paket, lint, üretim derlemesi PR açıklamasındadır; kaynaksız yazar
  istemi 48 kıyas senaryosunda bayt düzeyinde aynı.
- **Canlı model:** yalnızca vekil gözlemi (küçük genel model, en düşük çaba, 2 senaryo); kurum içi nitelendirme değil.
- **Bekleyen dış ön koşullar:** 4I-B kurum içi nitelendirmesi, Microsoft Word görsel kabulü, ekran okuyucu, gerçek SQL
  Server, resmî logo; ek kaynak sınırlarının gerçek donanımda ölçümü.
- **Sonraki giriş noktası:** 4I-E2 dinamik rapor yapısı.

### 2026-12-10 — Aşama 4I-E3A rapor bileşenleri sözleşmesi ve sunum tercihleri

E3A çalışması `main` @ `404af06` (4I-E2, PR #138) tabanında başladı. [PR #139](https://github.com/mokaradag/Takvim/pull/139)
11 Aralık 2026 saat 16:53:51'de Türkiye saatiyle `main` dalına birleştirildi. Birleştirme ve kabul ayrıntıları
[4I-E yol haritası](BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md) §13.1 ve §23–§24'tedir.

- **Uygulandı:** saf `rapor-bileseni-1` (sekiz türün tipli, kapalı ve sınırlı veri sözleşmesi; kimlik, sahiplik, tipli
  değer yalnızca sunucuda, gönderge, kanonik biçim, v1/v2 izdüşümü) ve `bolum-sunumu-1` (bölüm bazlı izinli sunum
  biçimleri); Yapılandır adımında "Sunum ve kapak" kartı, ayrıntı sınırları ve gerçek durumdan "Rapor planı"; 50 görevli
  haftalık ekip raporu kıyası ve yeniden kullanılabilir kıyas betiği. Yeni uç, bayrak, bağımlılık ya da üretim sürümü yok.
- **Doğrulama:** sözleşme 22, bütünleşme 30, sunum ve plan 11, kıyas 11 sınama; tam paket, lint, üretim derlemesi ve 48
  senaryoluk bayt eşitliği PR açıklamasındadır; kapsayıcıda 15 tarayıcı senaryosu ve 7 Word belgesi (26 sayfa).
- **Canlı model:** yalnızca vekil gözlemi (Haiku 5.5, en düşük efor, 2 sağlayıcı isteği); 50 görevli rapor geçerli
  taslak verdi, onaylandı ve indirildi. Kurum içi nitelendirme değil.
- **Bekleyen dış ön koşullar:** 4I-B kurum içi nitelendirmesi, Microsoft Word görsel kabulü, ekran okuyucu, gerçek SQL
  Server, resmî logo.
- **Sonraki işlevsel teslim.** 4I-E3B/C tek PR içinde uygulandı ve ortak mühendislik kabulünden geçti
  (4I-E yol haritası v2.4, §13.2 ve §23); birleştirmeden sonra 4I-E4 başlar. Üretim sonrası bileşen düzenleme ve endüstriyel kabul E4 kapsamındadır.
