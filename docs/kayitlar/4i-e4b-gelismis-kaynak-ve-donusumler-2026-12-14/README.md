# Bilgin 4I-E4B — Gelişmiş kaynak inceleme, yapay zekâ destekli dönüşümler ve bütünleşik Stüdyo kabul kaydı (14.12.2026)

> Bütün veri **sentetiktir**. Gerçek kurum, kişi, proje, belge, logo ya da kimlik bilgisi kullanılmadı. Ham model
> yanıtları, köprü defterleri, ekran görüntüleri, indirilen Word belgeleri, PDF çizimleri ve geçici günlükler depoya
> konmadı. Hepsi depo dışındaki sentetik kabul dizininde tutuldu. Bu kayıt bir mühendislik kabulüdür. Kurum içi model
> nitelendirmesi, Microsoft Word kabulü, ekran okuyucu kabulü ya da üretim kabulü **DEĞİLDİR**.

| Alan | Değer |
| --- | --- |
| Taban | `origin/main` @ `196370b` (PR #142, 4I-E4A birleştirmesi) |
| Ortam | Linux kapsayıcı (4 çekirdek), Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi. Gerçek SQL Server kullanılmadı. |
| Tarayıcı | Playwright 1.63.0 ve kapsayıcıya önceden kurulu Chromium |
| Belge çizimi | LibreOffice 24.2.7.2 ile DOCX → PDF → sayfa görüntüleri. Her sayfa görsel olarak incelendi. Microsoft Word kullanılmadı. |
| Canlı vekil | `claude-haiku-5-5`, `low` efor, deponun Claude CLI köprüsü (değiştirilmedi). 3 sağlayıcı isteği, üçü de ilk istekte geçerli (aşağıda) |

**Durumlar ayrı tutulur.**

- Uygulandı: evet.
- Sınandı: aşağıdaki katmanlarda.
- Doğrulandı: kapsayıcıda; belirlenimci yanıtlar, gerçek tarayıcı ve LibreOffice ile.
- Birleştirildi: hayır (PR açık).
- Kurum içi nitelendirme: yapılmadı.
- Üretim kabulü: yapılmadı.

## Uygulanan davranış (özet)

İlke: **Bilgin anlar, sunucu doğrular, yönetici karar verir, belge üreticisi sunar.** Ayrıntılar yol haritasının
§13.4 bölümündedir.

### A — Kaynak inceleme ve kapsam

- **İnceleme.** Kaynak kartında her belgenin "İncele" düğmesi vardır. Düğme, yükleme anında yapılan sınırlı çıkarımı
  salt metin olarak gösteren erişilebilir bir pencere açar.
  - PDF için sayfa sayfa okuma durumu verilir: okundu, kısmi ya da metinsiz.
  - Excel için gizli olmayan çalışma sayfaları ve dolu hücreler gösterilir.
  - Word ve not için çıkarılan bölümler gösterilir.
  - Yeniden ayrıştırma, ham bayt, görsel, gömülü nesne, HTML, bağlantı izleme ya da etkin içerik yoktur. Formül
    çalıştırılmaz: önbellekteki değer gösterilir. Önbellekte değer yoksa hücre boş kalır ve sıfır sayılmaz.
- **Kapsam.** Kapsam yalnızca iki biçimde seçilir:
  - PDF sayfa aralığı (`{ tur: 'sayfa', sayfa: [ilk, son] }`);
  - Excel çalışma sayfası ve hücre aralığı (`{ tur: 'hucre', sayfa, aralik: 'A2:H51' }`). Aralık, çalışma
    sayfasının dolu alanı içinde kalmalıdır.

  Tüm belgeyle aynı içeriği veren kapsam, kapsam yok sayılır.
  Hatalı istek kapalı Türkçe hata iletisi alır: `SOURCE_SCOPE_INVALID`, `SOURCE_SCOPE_EMPTY` ya da
  `SOURCE_SCOPE_UNSUPPORTED`. İleti belge içeriğini yansıtmaz.
- **Etkin kanıt.** Seçilen kapsam yazar ve dönüşüm paketinin tek kaynağıdır; kapsam dışı içerik modele, taslağa ve
  Word'e ulaşmaz.
  - Kaynak iletisi isteğe bağlı `secilen_kapsam` etiketini taşır.
  - Word kaynak notu, belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığının kullanıldığını yazar.
- **Yaşam döngüsü.** İnceleme hiçbir şeyi değiştirmez ve model çağırmaz. Kapsam değişikliği, belgeyi kullanan
  taslakları mevcut kaynak yaşam döngüsüyle hemen geçersiz kılar. Pencere bu sonucu onaydan önce açıklar. Taslak varsa
  yönetici "Kapsamı uygula…" ile onaylar, yoksa doğrudan uygular. Sahiplik, oturum yalıtımı, 60 dakikalık süre,
  meşguliyet kilidi ve bütçeler değişmedi.
- **Uç.** Mevcut `…/executive/sources/[sessionId]` yoluna `PATCH` yöntemi eklendi. Yalnızca inceleme için `{ belge }`,
  kapsam değişikliği için `{ belge, kapsam, kapsamSurumu }` gönderilir. Sürüm, inceleme yanıtındaki güncel
  `belge.kapsamSurumu` değeridir. Küçük gövde sınırı geçerlidir. Yeni yol açılmadı.

### B — "Bilgin ile düzenle" dönüşümleri

- Altı eylem vardır:
  - Madde işaretli listeye dönüştür;
  - Düzyazıya dönüştür;
  - Daha özlü ifade et;
  - Kanıtlara dayanarak detaylandır;
  - Yönetici diline uygunlaştır;
  - Bölümü yeniden sentezle.

  Bu eylemler mevcut sınırlı düzeltme yolundan geçer (`4i-duzeltme-1`, istem sürümü `duzeltme-istemi-2`). Blok
  listesi döndüren eylemler seçili bitişik bloklarda (`blok` kapsamı) ya da bölümün tamamında çalışır. Yeniden
  sentez yalnızca bölümün tamamında çalışır.
- Yeniden sentez yalnızca şu girdileri alır: bölümün yetkili kanıt alt kümesi, bölüm amacı ve rehberi, bölüme izin
  verilen ek kaynaklar (seçilen kapsamla). "Otomatik yerleştir" kipinde rapordaki bütün ek kaynaklar bölüme izinlidir;
  atamalı yapıda bölüme atanan ve otomatik yerleşime bırakılan kaynaklara izin verilir. Yalnızca başka bölümlere atanmış ya da rapordan çıkarılmış
  kaynak iletiye girmez. Alt başlıklı bölüm bütün olarak yeniden sentezlenemez.
- **İnceleme.** Öneri önce/sonra yapısal karşılaştırmayla gösterilir: "Yapı: 2 paragraf yerine 2 madde" satırı,
  "Mevcut metin" ve "Bilgin önerisi" bölmeleri, isteğe bağlı sözcük düzeyi farkı. Yönetici "Öneriyi uygula",
  "Reddet" ya da "Seçeneklere dön" ile karar verir.
  - Reddedilen, başarısız, iptal edilen ya da süresi dolan öneri taslağı değiştirmez.
  - Bayat öneri yeni düzenlemenin üzerine yazılamaz: sürüm denetlenir.
- Sayı denetimi, kota, iptal ve `allowRetry: false` korunur. Gizli yeniden deneme ya da düzeltme döngüsü yoktur.
- İddia işaretleri ve `STUDIO_CLAIMS_UNRESOLVED` korunur. Otomatik iddia kapatma ve anlamsal eşleştirme yoktur.
- Olağan düzenleme model çağırmaz: biçim, bileşen, kayıt, inceleme, onay ve dışa aktarma.

### C — Bölüm yönetimi

- Bağlamsal panelin "Bölüm" sekmesi bölümün başlığını, rolünü, amacını, uzunluğunu (önerilen aralıkla),
  bileşenlerini, kullanabildiği ek kaynakları (seçilen kapsamla birlikte) ve durumunu tek yerde gösterir. İkinci bir
  durum modeli yoktur: her değer taslağın sunucu görünümünden okunur.
- Değişikliğin etkisi türüne göre açıklanır:
  - Biçim ve yerleşim hemen uygulanır.
  - Metin bölüm incelemesini yeniler.
  - Başlık, amaç ve kaynak ataması Yapılandır aşamasında değişir ve rapor yeniden üretilmelidir.
  - Özelleştirilmiş yapıda bölüm sırası anahattan değişir (E4A); yeniden üretim gerekmez, kayıt onayı düşürür.
  - Kaynak kapsamı ve kaynağın kaldırılması taslağı geçersiz kılar.
- Panel bölüm eylemlerine bağlanır: yeniden sentez, bileşenleri düzenleme, Yapılandır'a dönüş ve kaynak inceleme.
  Sonuç doğuran değişiklikler mevcut onaylarla yapılır: kapsam penceresi ve Yapılandır'daki yeniden üretme.
- **Sınır:** başlık, amaç ve kaynak ataması bu panelde yerinde düzenlenmez. Bu değişiklikler yeniden üretim
  gerektirdiği için Yapılandır'da kalır.

### Karmaşıklık bütçesi

Aşağıdaki kalemlerin hepsi **0**'dır:

- yeni bağımlılık;
- veri tabanı geçişi;
- dış hizmet;
- arka plan işi;
- özellik bayrağı;
- onay mekanizması;
- bileşen türü;
- zengin metin düzenleyicisi;
- kompozisyon ya da yapılandırma sürümü;
- otomatik düzeltme döngüsü;
- olağan düzenleme için model çağrısı;
- anlamsal düzenli ifade ya da anahtar sözcük sınıflandırıcısı.

**Açıklanan zorunluluklar:**

1. Mevcut kaynak yoluna 1 HTTP yöntemi (`PATCH`) eklendi. İnceleme ve kapsam kararı oturuma bağlı tek belge
   işlemidir; yeni yol açmamak için var olan yola eklendi.
2. Dönüşüm iletisi için yeni istem sürümü `duzeltme-istemi-2` açıldı. Mevcut düzeltme istemi (`duzeltme-istemi-1`)
   bayt düzeyinde aynıdır.
3. Düzeltme isteğine `blok` kapsamı eklendi.
4. Kaynak iletisine isteğe bağlı `secilen_kapsam` alanı eklendi. Kapsamsız belgede ileti aynıdır.
5. Kıyas betiğine `donusum` kipi eklendi. Bu bir geliştirme aracıdır ve uygulama yolunda değildir.
6. Bölüm düzenleyicisine **Alt+F10** kısayolu eklendi (düzenleyici araç çubuğu klavye kalıbı; `aria-keyshortcuts`
   ile bildirilir). Odak, seçim ve etkin bölüm korunarak biçim araç çubuğuna geçer. Yeni düzenleyici ya da bileşen türü
   değildir; mevcut tuş eşlemine bir satırdır. Gerekçe: klavye yolculuğu gerçek tuşlarla yapılınca, sonraki bir
   bölümde paragraf seçen klavye kullanıcısının Shift+Tab ile araç çubuğuna dönerken önceki bölüm düzenleyicilerinden
   geçtiği ve etkin bölümün değiştiği görüldü (aşağıda, CodeRabbit incelemesi).

## Taban (değişiklikten önce, `196370b`)

- `npm test`: ilk koşu 8.756/8.758. Haftalık kıyas dosyasındaki tek bir alt sınama, eşzamanlı yük altında beklenen
  `STUDIO_VERSION_CONFLICT` yerine `SOURCE_TOO_COMPLEX` aldı ve üst sınaması da düştü. Bu, ayrıştırma süre
  bütçesine bağlı, yüke duyarlı bir davranış; E4B öncesinde `main` üzerinde var. Aynı tabanda yeniden koşu
  **8.758/8.758** geçti.
- `npm run lint` temiz, `npm run build` başarılı.
- Tarayıcı kümelerinin `main` üzerindeki tabanı bu oturumda yeniden koşulmadı. Referans olarak E4A kaydındaki
  14.12.2026 sonuçları alındı: `kompozisyon` 12/12, `bilesen` 13/13, `yapi` 19/19, `sunum` 16/16, `rapor-studyosu`
  8/8. Bu sonuçlar PR #142'nin birleştirme öncesi koduna aittir.
- Değişiklikten önceki durum:
  - Kaynak kartı yalnızca ad, tür, sayfa ya da hücre sayısı ve uyarıları gösteriyordu.
  - İçerik incelemesi ve kapsam daraltma yoktu.
  - Düzeltme yalnızca seçili metinde ya da bölümde serbest yeniden yazımdı; yapı dönüştüren eylem yoktu.

## Katman özeti

| Katman | Kapsam | Sonuç | Kanıt |
| --- | --- | --- | --- |
| A — alan ve hizmet | Hücre aralığı ayrıştırma ve biçimleme, kapsam anahtarı, PDF ve Excel kapsamı, eksik hücre, formül önbelleği, kapsam dışı içeriğin pakete girmemesi, tek hücre kapsamı, sahiplik ve oturum yalıtımı, meşgul oturum, hatalı istek, geçersizleşme, aynı kapsamın değiştirmemesi, dizinde yalnızca kullanılan birleşimler ve kapsamlı uyarı metni | 12/12 | `test/ai-executive-report-sources-scope.test.mjs` |
| A — yaşam döngüsü | Kapsam değişikliğinin taslağı kapatması, incelemenin hiçbir şeyi değiştirmemesi | geçti | `test/ai-executive-report-sources-lifecycle.test.mjs` |
| B — dönüşüm | Eylem kataloğu, `blok` kapsamı, istem sürümü, biçim kuralları, yeniden sentezin yalnızca izinli kanıt ve kaynakla çalışması, kapsam dışı içeriğin iletilere girmemesi, bayat öneri, sayı içeren öneriler, işaretlerin korunması, liste sonrası bileşen konumu ve blok sınırında tek blok listenin reddi | 13/13 | `test/ai-executive-report-studio-transforms.test.mjs` |
| B/C — arayüz (jsdom) | İnceleme penceresi, kapsam sonucu açıklaması, odak, yeniden yükleme sırasında kapsamın engellenmesi; blok önerisinin yapısal karşılaştırması ve etkin eylem kümesi; Bölüm sekmesi (inceleme rozeti, bileşen eylemi, odak tespitteyken yeniden sentez); Alt+F10 | 7/7 ve 63/63 | `…-studio-inspector-ui.test.mjs`, `…-studio-workspace.test.mjs` |
| Kıyas | `donusum` kipi: başarı, iki istekli üretimde yedek taslak ve toplam istek sınırı, yinelenen koşunun reddi, tamamlanmamış yer ayırmanın ölçülmemiş sayılması, bütün belirteçle sayı karşılaştırması | 59/59 (4 yeni) | `test/ai-executive-report-weekly-team-benchmark.test.mjs` |
| C — tarayıcı | `kaynakDonusum` 24/24 | geçti | `node scripts/kurumsal-arayuz-kabul.mjs <dış-dizin> kaynakDonusum` |
| C — regresyon | `kompozisyon` 12/12, `bilesen` 13/13, `yapi` 19/19, `sunum` 16/16, `davranislar` içindeki `rapor-studyosu` 8/8 (aynı üretim derlemesi, 7 dk 23 sn) | geçti | aynı betik |
| C — Word | Yolculuktaki 21 belge (97 sayfa) ve canlı anlatının yeniden oynatılan belgesi (9 sayfa): 22 belge, 106 sayfa LibreOffice ile çizildi ve incelendi | geçti | depo dışı |
| D — canlı | 1 üretim, 1 paragraf dönüşümü, 1 yeniden sentez (Haiku 5.5, `low`) | 3/3 ilk istekte geçerli; yeniden sentezde 2 hatalı ifade (aşağıda) | `canli-model-kullanimi.json` |

## Yönetici yolculuğu (24 adım, `raporKaynakDonusumu`)

1. Yapılandır: ayrıntı, görsel sunum ve kapak seçimi; isteğe bağlı Özelleştirilmiş yapı.
2. Ek kaynak yükleme: Word, 4 sayfalık PDF (biri metinsiz), iki çalışma sayfalı Excel. Amiral senaryoda haftalık
   ekip belgeleri de yüklenir.
3. PDF inceleme: sayfa durumları erişilebilir adlarla verilir ("Sayfa 4, Okundu, kapsam dışında"), metinsiz sayfa
   açıklanır ve yalnızca salt metin gösterilir.
4. PDF kapsamı 1–3. Değişiklik yokken ya da aralık okunamıyorsa uygulama kapalıdır. "Geri dön" istek göndermez ve
   odağı geri verir. Onay tek kapsam isteği gönderir.
5. Excel inceleme: çalışma sayfası seçimi; eksik hücre boş görünür, sıfır görünmez; "2 çalışma sayfası · 9 dolu
   hücre".
6. Excel kapsamı `A2:B4`. Geçersiz girdi varyantında aralık biçimi ve dolu alan sınırı hatası gösterilir.
7. Üretim: tek model çağrısı. Yazar iletileri üç kapsam dışı işaretin hiçbirini içermez: kapsam dışındaki PDF
   sayfası, seçilmeyen çalışma sayfası (`Arşiv`) ve seçilen çalışma sayfasında aralığın dışında kalan hücre
   (`Ölçümler!A1`). Aralığın içi ("Teslim edilen paket") iletidedir ve `secilen_kapsam` etiketi taşınır. Haftalık
   senaryoda pakette 50 görev bulunur.
8. Kapsam değişikliğinin sonucu onaydan önce açıklanır ("rapor taslakları kullanılamaz olur"). Onaydan sonra taslak
   `STUDIO_DRAFT_INVALIDATED` olur. Kapsam değişikliği model çağırmaz.
9. İki bitişik paragrafı seçme. Klavyede gerçek tuşlarla: düzenleyiciye gelinir, imleç Ctrl+Home ve ok tuşlarıyla
   ilk paragrafın başına taşınır, Shift+↓ ve Shift+End ile ikinci paragrafın sonuna dek seçilir; Alt+F10 ile araç
   çubuğuna geçilir ve Tab ile araç çubuğu içinde "Bilgin ile düzenle" düğmesine ilerlenir. Dokunmatikte imleç gerçek
   dokunuşla (`tap`) konur. Sürükleme tutamaçlarıyla aralık seçimi otomatik tarayıcıda taklit edilemediğinden
   dokunmatik ve işaretçi varyantlarında aralık DOM seçimiyle genişletilir.
10. "Bilgin ile düzenle" ve "Madde işaretli listeye dönüştür".
11. Yapısal karşılaştırma ve "Seçeneklere dön"; aynı eylem yeniden istenir.
12. Öneriyi uygulama. Liste düzenleyicide görünür. Hata ve iptal varyantlarında taslak değişmez. İptal varyantı
    sabit gecikme kullanmaz: sınama ağ geçidi ilk dönüşümün başladığını bildirir, yanıtı pencere kapanana dek
    bekletir, sonra bırakır; geç yanıt taslağı değiştirmez ve pencereyi yeniden açmaz.
13. Bölüm sekmesi: başlık, amaç, kaynaklar, kapsam ve değişiklik etkileri. İnceleme penceresi Düzenle aşamasında
    salt okunurdur ve kapsam uygulanamaz.
14. Süresi dolmuş kaynak varyantı: taslak kapanır (`STUDIO_DRAFT_INVALIDATED` ya da `STUDIO_DRAFT_EXPIRED`) ve
    model çağrısı yapılmaz.
15. Başka bir bölümde "Bölümü yeniden sentezle". İletiler üç kapsam dışı işaretin hiçbirini taşımaz; izinli ek
    kaynağı ve seçilen aralığın içini taşır.
16. Bayat öneri varyantı: öneri beklerken taslak başka pencerede değişir. Uygulama yeni düzenlemenin üzerine
    yazmaz. Reddedilen öneri taslağı değiştirmez. Kabul varyantında sentez bölümü baştan yazar.
17. Kayıt.
18. Sekme değiştirip yeniden açma. Kabul edilen öneri korunur.
19. Bölüm incelemeleri.
20. Onay.
21. Word indirme.
22. Word içeriği: her madde, `word/document.xml` ayrıştırılarak kendi paragrafında ve `BilginListeMaddesi` stilinde
    aranır (numaralandırma doğrudan `<w:numPr>` ile değil, stilden devralınır; stilin numaralandırması `word/styles.xml`
    içinde denetlenir) ya da kabul edilen sentez paragrafı aranır. Kapsam cümlesi yalnızca kapsamlı kaynakta bulunur ve
    PDF sayfası, çalışma sayfası ya da hücre aralığı dışındaki üç işaretin hiçbiri yoktur.
23. Word'de arayüz izi yok: "Seçeneklere dön", "Öneriyi uygula", `data-ers`, "Bilgin ile düzenle".
24. Model çağrıları: üretim, iki dönüşüm isteği ve yeniden sentez. İptal ya da hata varyantında yöneticinin istediği
    bir ek çağrı vardır. Olağan düzenleme model çağırmaz ve gizli yeniden deneme yapılmaz.

## Tarayıcı kabulü (`kaynakDonusum` kümesi, 24/24)

| Senaryo | Genişlik ve tema | Odak |
| --- | --- | --- |
| `amiral-haftalik-1920` | 1920, açık | 50 görevli haftalık ekip, Kapsamlı, tam yolculuk |
| `masaustu-1920-koyu` | 1920, koyu | yeniden sentezin kabulü |
| `yapay-zeka-hatasi-1920` | 1920 | dönüşüm hatası; taslak değişmez |
| `dizustu-1366` | 1366 | beyaz kapak, Özelleştirilmiş yapı |
| `dizustu-1366-koyu-gecersizlesme` | 1366, koyu | üretimden sonra kapsam değişikliği ve geçersizleşme |
| `kaynaksiz-1366` | 1366 | ek kaynak yok |
| `suresi-dolmus-kaynak-1366` | 1366 | süresi dolmuş kaynak |
| `bayat-oneri-1440` | 1440 | bayat öneri |
| `tablet-1024` | 1024 | yeniden sentezin kabulü |
| `tablet-1024-koyu-gecersiz-girdi` | 1024, koyu | geçersiz sayfa ve hücre aralığı |
| `tablet-768-dokunmatik`, `tablet-768-koyu-iptal` | 768 | dokunma; yükleniyor ve iptal |
| `mobil-390-*`, `mobil-320-*` | 390 ve 320, açık ve koyu, dokunma | dar düzen, yatay taşma yok |
| `yakinlastirma-125`, `yakinlastirma-200-koyu` | %125 ve %200 | yakınlaştırma |
| `klavye-hareket-azaltma`, `klavye-koyu` | klavye | yalnızca klavye (gerçek tuşlarla seçim, Alt+F10); hareket azaltma |
| `buyuk-yazi` | büyütülmüş yazı | metin ölçeği |
| `zorunlu-renkler`, `zorunlu-renkler-koyu` | zorla renk | Windows yüksek karşıtlık öykünmesi |
| `haftalik-ekip-768` | 768 | 50 görevli haftalık ekip, dar görünüm |

Altı vurgu rengi senaryolara dağıtıldı. Her senaryo, çalışma alanının ve inceleme penceresinin yatayda taşmadığını
denetler. Pencerenin görünüm içinde kalması da denetlenir.

**Görsel inceleme ve bulunan sorunlar.** Senaryo ekran görüntüleri incelendi: 1920, 1366, 1024, 768, 390 ve 320
genişlikleri, açık ve koyu tema, zorla renk. Bulunan sorunlar düzeltildi:

1. Seçenek kartlarındaki gizli radyo düğmeleri, `components.css` içindeki genel `:disabled` kuralı yüzünden soluk
   daireler olarak görünüyordu. Bu sorun E4B öncesinden vardı ve "Seçili metin" seçeneğini de etkiliyordu. Özgüllük
   düzeltildi.
2. Paragraftan listeye dönüşümde sözcük farkı okunamıyordu. Yapısal karşılaştırma eklendi.
3. 390 ve 320 pikselde kaynak satırı yeni "İncele" düğmesiyle 84 piksel taşıyordu. Satır sarmalanır.

## Word varyantları (LibreOffice çizimi, Microsoft Word değil)

Yolculuğun indirdiği 21 belgenin 97 sayfası LibreOffice 24.2.7.2 ile PDF'e ve sayfa görüntülerine çevrildi. Belge
başına bir pafta hazırlandı ve her sayfa incelendi.

- Amiral haftalık belge 9 sayfadır: kapak, 4 gövde sayfası ve 4 ek sayfası.
- `haftalik-ekip-768` 9 sayfadır.
- Diğer senaryolar 2–5 sayfadır.
- "Öne çıkan noktalar" listesi Word listesi olarak çizilir. Yeniden sentez varyantlarında bölüm paragrafları yerindedir.
- Kaynak notu kapsam cümlesini taşır: "… belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığı
  kullanılmıştır". Kaynaksız belgede bu cümle yoktur.
- Taşma, kırpılma ya da arayüz izi görülmedi.
- Gözlem: iki noktalı çizgi grafik gereğinden çok boşluk bırakıyor. Bu, E3B/C bileşen çiziminden gelir; E4B onu
  değiştirmedi.
- Canlı anlatının belgesi aşağıdaki canlı koşu bölümündedir. Böylece toplam 22 belgenin 106 sayfası incelendi.

## Canlı vekil koşusu (tek koşu, 3 istek, yeniden deneme yok)

Sınırlar koşudan önce, saat 16:40:45 UTC'de depo dışı bir dosyaya yazıldı:

- Üretim: 1 istek, en çok 120.000 önbelleksiz girdi, 64.000 çıktı ve 600 saniye.
- Her dönüşüm: 1 istek, en çok 60.000 önbelleksiz girdi, 24.576 çıktı ve 300 saniye.
- Toplam: 3 istek.

Betik her adımdan önce tamamlanan çağrıların kayıtlarını denetler. Sayı belirsizse, beklenmeyen çoklu istek varsa veya bütçe
dolmuşsa yeni canlı adım başlatmaz. Köprünün tek çağrıda harcadığı gerçek istek sayısı çağrıdan sonra ölçülür.
Köprü içinde kesin bir ön sınır garanti edilemez.

E4A'nın `PLANNER_CALL_COUNT_UNEXPECTED` sonucundan bu ders çıkarıldı: Kapsamlı üretim bileşensiz yapıldı. Bu
istem daha kısadır (51.920 karakter) ve istenen çıktı sınırı 55.660'tır. Uygulamanın çıktı sınırları değiştirilmedi.

| Adım | Sonuç | İstek | Süre | Önbellek yazma / okuma | Çıktı (düşünme) |
| --- | --- | --- | --- | --- | --- |
| Üretim (Kapsamlı, ek kaynaklı) | geçerli taslak: 6 bölüm, 979 sözcük, 0 işaret | 1 | 150,2 sn | 30.678 / 0 | 39.607 (31.580) |
| Madde işaretli listeye dönüştür (2 paragraf) | geçerli öneri: 10 madde, 119 → 114 sözcük | 1 | 11,8 sn | 14.893 / 0 | 2.707 (2.064) |
| Bölümü yeniden sentezle | geçerli öneri: 7 paragraf ve 4 madde, 135 → 432 sözcük | 1 | 39,2 sn | 13.571 / 1.835 | 9.360 (7.393) |

Toplam: 3 sağlayıcı isteği, 202 saniye, 51.674 çıktı belirteci (41.037 düşünme).

- **Üretimin cetvel ölçümü.** Model çağrısız yeniden oynatmada istem özeti kayıtla eşleşti. Değişmemiş 50 görevli
  cetvele göre:
  - Kritik olgular 12/12 kapsandı.
  - 36 göreve ve Y0–Y3 belgelerine atıf yapıldı.
  - Atıfsız paragraf 0, desteksiz maddi iddia 0.
  - Negatif kontrol izi iletide, taslakta ve Word'de 0.
- **Canlı anlatının Word belgesi.** Aynı yeniden oynatmada bölüm incelemesi, beyanlı onay ve dışa aktarım yapıldı;
  model çağrısı yoktu. LibreOffice çizimi 9 sayfadır:
  - kapak;
  - gövde: üç dolu sayfa ve 5. sayfada kaynak notunun iki satırlık taşması;
  - 4 ek sayfası.

  Gövde, 4–6 sayfalık editoryal hedefin altındadır (979 sözcük). Kritik olgular ve yönetim bağlamı korunduğu için
  kısa ama yeterli değerlendirildi. Kaynak notunun tek başına sayfaya taşması E3C sayfalamasından gelir; E4B onu
  değiştirmedi.
- **Editoryal okuma.** Bu, uygulayıcının tek okumasıdır; bağımsız insan puanı değildir.
  - Başarılar, kilometre taşları ve proje başına ilerleme somut olarak aktarıldı.
  - Bağımlılık zinciri açıklandı: doğrulama testi → canlı geçiş, yedek donanım → Bölge 3, lisans süresi.
  - Karar bekleyen konular (canlı geçiş tarihi, ek bütçe, lisans onayı) ve tarihli öncelikler yazıldı.
  - Ek kaynak bilgisi doğal dille atfedildi. Tarih çelişkisinde Rota kaydının yetkili olduğu yazıldı.
  - Tekrar ortadır: üç ana risk üç bölümde yineleniyor.
  - Dil akıcı ve doğaldır.
  - Genel olarak yönetim için kullanılabilir bir rapordur; veri dökümü ya da aşırı özet değildir.
- **Paragraf dönüşümü.** Maddeler iki paragrafın olgularını sırasıyla taşır. İstemde bulunmayan sayı 0.

  Bu ölçü CodeRabbit incelemesinden sonra düzeltilen kıyas betiğiyle yeniden hesaplandı: sayılar artık alt dize
  olarak değil, bütün belirteç olarak karşılaştırılır. Model çağrısız yeniden oynatmada (depo dışındaki kayıtlı
  yanıtlar) üç istemin özeti de canlı kayıtla eşleşti. İki dönüşümde de sonuç değişmedi: 0.
- **Yeniden sentez: insan incelemesinde iki hatalı ifade bulundu.**
  1. "Ölçüm tablosunda geciken görev 7, Rota kaydında 4" diye bir çelişki yazıldı. Cetvele göre Rota'da 7 geciken
     görev vardır; çelişki yoktur.
  2. Kullanıcı erişim matrisinin aktarımı için "Rota kaydında ayrıca görünmüyor" yazıldı. Görev Rota kaydında
     vardır.

  Diğer olgular cetvelle uyumludur: kilometre taşları ve tarihleri, bağımlılıklar ve canlı geçiş çelişkisi.

  Kök neden değerlendirmesi: dönüşüm iletisi yalnızca bölüme ayrılmış kanıt alt kümesini taşır. Model bu alt
  kümeyi bütün kayıt gibi okuyarak sayım ve yokluk çıkarımı yaptı. Bu bir çıkarımdır.

  Sunucu önerinin yapısını ve belge sınırlarını doğrular. Kıyas betiği kabul edilen önerideki sayıları sonradan
  istemle karşılaştırır. İki sayı da istemde geçtiği için bu ölçüm sıfır çıktı. İddiaların doğruluğunu yönetici
  inceler.

  Arayüzde öneri yöneticinin önce/sonra incelemesini bekler. Kıyas betiği ise öneriyi "Öneriyi uygula" yoluyla
  uygular ve bu bir yönetici kararı değildir. İstem bu koşudan sonra değiştirilmedi; ölçülen istem ile depodaki istem
  aynıdır. Alt küme uyarısı yol haritası §21'e açık risk olarak yazıldı.
- **Uzunluk.** Dönüşüm isteminde sözcük hedefi yoktur ve yeniden sentez bölümü üç katına çıkardı. Bölüm sekmesi
  uzunluğu önerilen aralıkla birlikte gösterir.

## Son kapı (bu dal, değişiklikler sabitlendikten sonra)

- `npm test`: ilk tam koşu 8.786/8.788 sonuç verdi. E4B'nin bozduğu iki mevcut sınama bulundu ve gerçek duruma göre
  güncellendi; ikisi de gevşetilmedi:
  1. `test/notification-modal-layering.test.mjs`: yeni odak tuzağı çağıranı `StudioSourceInspector.jsx` katman
     tablosuna bildirilmemişti. Tabloya `--z-modal` ve `ers-modal-backdrop` ile eklendi; öncelik 500 bu katmana
     karşılık gelir.
  2. `test/ai-executive-report-foundation.test.mjs`: genel 4I yol haritasının durum satırları eskimişti. Sınama artık
     şunları denetler: E3B ve E3C birleştirildi (PR #141), E4A birleştirildi (PR #142), E4B uygulandı (PR açık), son
     kabul kapısı yapılmadı ve bölünmemiş `| 4I-E4 |` satırı yok.

  Yeniden koşu **8.788/8.788** geçti (4 dk 27 sn). Bu, tabana göre 30 yeni sınamadır.
- `npm run lint` temiz.
- `npm run build` başarılı (üretim derlemesi).
- `git diff --check` temiz.
- Tarayıcı kümeleri yukarıdaki katman özetindeki sonuçlarla geçti. O aşamadaki iki düzeltme yalnızca sınama ve belge
  dosyalarını değiştirdi; uygulama koduna dokunmadı.
- **PR sonrası Codacy değerlendirmesi.** Codacy zorunlu bir denetim değildir; PR #142 de `action_required` ile
  birleştirildi. 41 notun her biri okundu:
  - En büyük not yeni inceleme penceresinin karmaşıklığıydı (87). Pencere davranış değiştirmeden sunum parçalarına
    bölündü: olgular, PDF bölmesi, çalışma sayfası bölmesi, Word bölmesi ve alt çubuk. Durum ve sunucu çağrıları ana
    bileşende kaldı; DOM çıktısı aynıdır.
  - Kaynak hizmetindeki gereksiz şablon dizgesi kaldırıldı.
  - Diğer notlar değiştirilmedi. Bunlar sınırlı düzenli ifade (`\d{1,4}`) için ReDoS uyarısı, nesne dönüşünün
    "gereksiz blok" sayılması, gerçek şablon dizgeleri, yalnızca iç nesneler üzerinde `Object.assign` kullanan
    kıyas betiği ve bayt eşliği sınamalarla sabitlenen istem kurucularının karmaşıklık notlarıdır. İstem
    kurucularına dokunmak ölçülen istemi değiştirme riski taşır.

  Bölmeden sonra odaklı sınamalar 118/118, `kaynakDonusum` 24/24 (yeni üretim derlemesiyle, 4 dk 43 sn) ve tam paket
  8.788/8.788 geçti; `lint` ve `git diff --check` temiz. Yeni ekran görüntüleri açılıp incelendi (1920 açık, 320
  koyu).
- **PR sonrası CodeRabbit incelemesi (18 bulgu, `ce48d3d` üzerinde).** Her bulgu kodla karşılaştırılarak doğrulandı.
  Geçerli olanların hepsi düzeltildi; düzeltilen davranış için, düzeltme olmadan düşen sınama eklendi.
  - **Ürün kodu:**
    - Blok dönüşümünden sonra bileşen konumu, sonuç bloklarında listeyi bölmeyen ilk geçerli sınıra taşınır. Önceden
      paragraf listeye dönüşünce bileşen listenin ortasında kalabiliyordu; düzenleyici, sunucu ve kıyas betiği aynı
      kuralı kullanır.
    - Bölüm blok sınırındayken tek bloğu madde listesine dönüştürme isteği, model çağrılmadan ve düzeltme hakkı
      harcanmadan reddedilir.
    - Excel inceleme dizini yalnızca dolu hücreden başlayan birleşimleri saklar. Boş sayfada birleşim kalmaz.
    - Kapsamlı kaynakta, sayısı seçilen kapsam için ayrıca ölçülmeyen uyarılar (görsel, form ve formül sayıları)
      bunun belgenin tamamına ait olduğunu yazar. Kapsamsız kaynağın metni değişmedi.
    - İstemcide, aralık dışında yalnızca metinsiz sayfa bırakan PDF seçimi sunucu gibi kapsam sayılmaz.
    - Önizleme yeniden yüklenirken eski görünümden kapsam uygulanamaz.
    - Bölüm sekmesindeki "İncelendi" rozeti anahattaki kuralı kullanır: kaydedilmemiş düzenlemesi olan bölüm
      incelenmiş görünmez. "Bileşenleri düzenle" yalnızca bileşen düzenleme açıkken gösterilir. Bölüm sırasının
      etkisi doğru yazılır: Özelleştirilmiş yapıda anahattan değişir ve yeniden üretim gerektirmez.
    - Bölüm sekmesindeki "Bölümü yeniden sentezle…" düğmesi, düzenleyici odağı öne çıkan tespit ya da bileşendeyken
      de pencereyi açar.
  - **Kıyas betiği:**
    - Tamamlama satırı olmayan yer ayırma (ör. köprü ayırmadan sonra sonlandırıldı) artık ölçülmemiş sayılır ve
      sonraki canlı adımları durdurur. Önceden sıfır istek sayılıyordu. Yer ayırma ile tamamlama `callId` ile eşlenir.
    - "İstemde olmayan sayı" bütün belirteç karşılaştırmasıyla ölçülür. Canlı değerler model çağrısız yeniden
      oynatmayla yeniden hesaplandı; üç istemin özeti de eşleşti, sonuç değişmedi (0 ve 0).
  - **Tarayıcı yolculuğu:**
    - Seçilen çalışma sayfasında aralık dışına (`Ölçümler!A1`) ayrı bir işaret kondu. Üretim, dönüşüm, yeniden
      sentez ve Word bu işareti taşımaz; aralığın içi iletidedir.
    - İptal varyantı sabit gecikme yerine ağ geçidi olayına bağlandı (yukarıda, adım 12).
    - Word denetimi XML'i ayrıştırır: her madde kendi paragrafında ve `BilginListeMaddesi` stilindedir;
      numaralandırma stilden devralınır. Önceki kayıttaki "`<w:numPr>` ile" ifadesi düzeltildi.
    - Etkin eylem kümesi tam olarak denetlenir (blok kapsamında yalnızca üç blok dönüşümü).
    - Klavye varyantı gerçek tuşlarla seçer. Bu, gerçek bir erişilebilirlik açığını ortaya çıkardı: sonraki bir
      bölümde paragraf seçen klavye kullanıcısı Shift+Tab ile araç çubuğuna dönerken önceki bölüm
      düzenleyicilerinden geçiyor ve etkin bölüm değişiyordu. Eski betik düğmeye doğrudan `focus()` verdiği için
      bunu görmüyordu. Düzenleyiciye Alt+F10 eklendi (karmaşıklık bütçesi, madde 6).
    - Dokunmatik varyant imleci gerçek dokunuşla koyar. Aralık seçimi (uzun basma ve tutamaçlar) otomatik
      tarayıcıda taklit edilemediği için DOM seçimiyle genişletilir. Bu sınır aşağıda yazılıdır.
  - **Revix:** inceleme tablosunun yapışkan başlıkları ham `z-index` yerine `--z-sticky` ölçeğini kullanır.

  CodeRabbit düzeltmelerinden sonra (yeni üretim derlemesiyle):
  - `npm test` **8.797/8.797** (4 dk 13 sn). Bu turda 9 yeni sınama eklendi; tabana göre toplam 39 yeni sınama.
  - `npm run lint` temiz, `npm run build` başarılı, `git diff --check` temiz.
  - `kaynakDonusum` 24/24 (277 sn).
  - Regresyon: `kompozisyon` 12/12, `bilesen` 13/13, `yapi` 19/19, `sunum` 16/16, `rapor-studyosu` 8/8 (456 sn).
  - Yeni ekran görüntüleri açılıp incelendi: 1920 koyu Excel incelemesi (aralık dışındaki `A1` işareti seçimin
    dışında), 320 dokunmatik Excel incelemesi, klavye yolculuğunda üçüncü bölümde "Seçili 2 paragraf".

### Kaynak ve dönüşüm regresyonları (14.12.2026)

- Stüdyo, üretim isteğinde `kaynaklar.belgeKimlikleri` ile aynı sırada isteğe bağlı `kapsamlar` dizisini gönderir.
  Değer, kanonik kapsam anahtarı veya tüm belge için `null` olur. Etiket yalnızca gösterilir. Sunucu, rapora giren belgelerde
  uyuşmazlığı model çağrısından önce `SOURCE_SELECTION_CHANGED` ile reddeder. Eski istek biçimi geçerlidir.
  Kapsam değişikliği ve hata sonrası okuma, taslağın kendi kaynak bağını denetler.
- Blok dönüşümünde seçimin ve bileşenlerin konumları, gereksiz liste ayırıcıları çıkarıldıktan sonra aynı
  sınırlara eşlenir. Stüdyo, hizmet ve kıyas, dönüşüm iletisini aynı işlevle oluşturup ölçer. Numaralı liste
  veya 24 bloktan uzun seçim için biçimi koruyan detaylandırma sunulmaz. Kısalabilen dönüşümler aynı çıktı
  sınırında kalır. Öneri, kaybolacak satır içi biçimleri ve numaraları kabulden önce açıklar.
- Süre aşımında ölçülemeyen sağlayıcı isteği bilinmiyor olarak kaydedilir. Toplam doğrulanamazsa sonraki
  canlı kıyas adımları başlamaz. Kıyas sınamaları 60/60 geçti.
- `npm test` 8.810/8.810 geçti. İlk koşuda geçici dosya sisteminde POSIX ACL desteklenmediği için iki
  denetim başarısız oldu. Aynı durum `196370b` tabanında doğrulandı. `TMPDIR`, `TEMP` ve `TMP` ext4
  üzerindeki özel dizine alındığında iki denetim her iki dalda da geçti. Tüm sınamalar bu ortamda yeniden
  çalıştırıldı. `npm run lint`, `npm run build` ve `git diff --check` başarılı.
- Üretim derlemesinde Chromium ile `kaynakDonusum` 24/24, `kompozisyon` 12/12, `bilesen` 13/13,
  `yapi` 19/19, `sunum` 16/16 ve `rapor-studyosu` 8/8 geçti. Kapsam onayı, geri dönüş, Ctrl+F,
  genişlik değişimi ve geçersiz taslağın düzenleme ve onay adımları tarayıcıda denetlendi.
- `kaynakDonusum` çıktısı 21 DOCX belgesinin XML içeriği denetlendi ve LibreOffice ile çizilen 97 sayfa
  görsel olarak incelendi. 1920 ve 768 pikseldeki haftalık raporların her birinde 12 kritik olgunun her biri
  bir kez yer aldı. Her raporda kapak, dört gövde sayfası ve 50 görevli dört ek sayfası vardı.
  Seçim dışındaki sayfa, çalışma sayfası ve hücre işaretleri çıktıda yoktu.
- Bu tur sentetik yanıtlar ve kıyasın kayıt oynatma sınamalarını kullandı. Yukarıdaki canlı koşu tekrarlanmadı.
  Sentetik bileşendeki “Geciken iş kalmaması korunacak.” cümlesi yedi gecikmiş işle tutarsızdır.
  Veri seti ve değerlendirme ölçütleri korunmuştur. Bu sonuç bağımsız editoryal kabul sağlamaz.

## Bilinen sınırlar

- Başlık, amaç ve kaynak ataması Bölüm sekmesinde yerinde düzenlenmez; Yapılandır'da değişir ve yeniden üretim
  gerektirir.
- Dönüşüm iletisi bölümle sınırlı kanıt alt kümesini taşır. Model bu alt kümeyi bütün kayıt sanabilir (yukarıdaki
  canlı gözlem). Sunucu bunu anlamsal olarak denetlemez; yönetici incelemesi zorunludur.
- Word ve not belgelerinde kapsam daraltma yoktur. Kapsam yalnızca PDF sayfa aralığı ve Excel hücre aralığıdır.
- Kapsam değişikliği yürürlükteki taslağı geçersiz kılar ve yeniden üretim gerekir. Bu, mevcut kaynak yaşam
  döngüsüdür.
- Canlı koşu N = 1'dir. Bileşensiz Kapsamlı istemin her zaman tek istekte kalacağını kanıtlamaz.
- Dokunmatik aralık seçimi (uzun basma ve sürükleme tutamaçları) otomatik tarayıcıda taklit edilemez. Dokunmatik
  varyantlar imleci gerçek dokunuşla koyar, aralığı DOM seçimiyle genişletir; gerçek cihazda dokunmatik seçim
  sınanmadı.

## Dış ön koşullar (yapılmadı)

4I-B kurum içi model nitelendirmesi, Microsoft Word görsel kabulü, gerçek ekran okuyucu, gerçek SQL Server, resmî
kurumsal kimlik, gerçek donanımda başarım, bağımsız editoryal değerlendirme, pilot ve üretim kabulü.
