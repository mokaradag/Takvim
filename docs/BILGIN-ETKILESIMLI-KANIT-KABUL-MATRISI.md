# Bilgin — Etkileşimli Kanıt Kartları Kabul Matrisi (ICE)

Bu belge ICE artımlarının zorunlu kabul kapılarını, her kapının kanıtını ve açık sınırlamaları tutar. Kapsam
[yol haritasında](BILGIN-ETKILESIMLI-KANIT-YOL-HARITASI.md), tasarım
[mimaride](BILGIN-ETKILESIMLI-KANIT-MIMARISI.md) bulunur. Bir kapı yalnızca gerçek kanıtla **KARŞILANDI** yazılır.

## ICE-1 kapıları (tarihsel)

Doğrulama tarihi: 27.11.2026 · Temel: `main` @ `afd602a` · Ortam: Linux kapsayıcı, Node 22, Chromium (Playwright),
bellek içi SQL Server ikizi ve sentetik veri (`scripts/ui-acceptance/uiSeed.mjs`).

| Kapı | Durum | Kanıt |
| --- | --- | --- |
| A — Olgusal doğruluk | KARŞILANDI | `test/ai-evidence-cards.test.mjs`: aynı sayının farklı nüfusları ayrı kartlara bağlanır; aynı kanıtı paylaşan sayım ve görev olguları ayrı kart türleridir; kısmi önizleme kesin toplamla bildirilir; tutarsız sayı, fazla satır, kesin toplamsız eksik kanıt, boş nüfus ve satırsız araç kart üretmez. Canlı Haiku 5.5 yanıtında aynı yanıttaki analitik "Gecikmiş **8** görevin…" cümlesi bağsız kaldı, yalnızca sayım önermesindeki "**8**" bağlandı. |
| B — Güvenlik | KARŞILANDI | İzdüşüm not/açıklama, anahtar sözcük, erişim düzeyi, Sicil ve gizli eş sorumlu adı taşımaz; farklı sorumlular sunucuda Sicil ile ayrılır (aynı adlı iki kişi ayrı). Veri metni işaret taklit edemez (`escapedFactText` denetim karakterlerini boşluğa çevirir). Bozuk/sahte/yinelenen/kalın dışı işaret bütün bağları düşürür. Tanımlayıcının her bozuk alanı bütün tanımlayıcıyı düşürür (17 bozulma). Atfedilmemiş, defterde geçerli olmayan ya da künyesiz kanıt kart üretmez. Üretim sırasında yetki kalkınca yanıt `unavailable` olur ve kart gönderilmez (`test/ai-evidence-cards-e2e.test.mjs`). Kötü niyetli görev adı metin olarak kalır. |
| C — Model bağımsızlığı | KARŞILANDI | Kart için model çağrısı, araç ya da yönerge yoktur. Uçtan uca testte düzen turu tektir ve model iletilerinde işaret yoktur; önerme `plain` metni ve varsayılan Markdown çizimi bayt bayt aynıdır. Model yönergeleri (`assistantPrompt.js`, `groundedPrompt.js`) değişmedi. |
| D — Görsel kalite | KARŞILANDI | Gerçek uygulamada (profil B, ekip lideri) Özet referans kartları ile karşılaştırmalı inceleme: koyu ve açık tema, 1440 px, 1080 px + %125 yazı ölçeği, 390 px mobil (dokunma). Koleksiyon, tekil görev, kısmi önizleme, farklı sorumlular, kaydırılabilir liste, görev çekmecesinin açılması. İnceleme sonrası düzeltmeler: satırda yinelenen "gecikmiş + Geciken rozeti" kaldırıldı, tarih sağ sütuna taşındı, tekil "1 farklı sorumlu" → "Sorumlu", kart saati kaynak listesiyle aynı biçime (Türkiye saati) getirildi, ilerleme etiketli satır oldu, eylem rengi nötrleşti, tamamlanmış satırda yinelenen termin kaldırıldı. |
| E — Yaşam döngüsü | KARŞILANDI | Tarayıcıda gerçek akış: canlı yanıtta 3 bağ; başka konuşmaya geçip dönünce 0; eski konuşmada yeni soruda yalnızca yeni yanıtta bağ; sayfa yenileme ve geçmişten açmada 0. Birim: kayıtlı iletiden kurulan tur kart taşımaz; en yeni 6 yanıt ve 15 dk sınırı; oturum hatası kartları siler; genel (Rota verisiz) yanıt kart taşımaz; yeniden oynatılan tur kart taşımaz; bozuk tanımlayıcı çözücüde atılır. |
| F — Başarım | KARŞILANDI | Sunucu: 30 satırlı kart, 3 bağ, 1.826 karakterlik yanıt için işaret sökme + kart kurma medyan 0,64 ms, p95 1,19 ms (500 tekrar); aynı ortamdaki betikli tam tur ~400–550 ms, canlı tur saniyeler mertebesinde (ek yük %0,3'ün altında). Tarayıcı: tıklamadan görünür karta medyan 13,5 ms (çizim karesi dahil); üzerine gelmede ~190 ms (bilinçli 90 ms gecikme ve sürücü yükü dahil). Kart açma/kaydırma/satır inceleme sırasında 0 ağ isteği (dolayısıyla SQL yok). Sınırlar: `EVIDENCE_CARD_LIMITS` (kart 8, bağ 16, satır 30/kart ve 120/yanıt, kişi 30, metin 160, 64.000 karakter). |
| G — Gerileme koruması | KARŞILANDI | Tam takım, lint ve üretim derlemesi aşağıdaki sonuçlarla geçer. `HoverListCard` mevcut kullanımı (rol yok, odak taşınmaz, iki bağımsız değişkenli satır çizimi, Esc) ayrı testle korunur. Mevcut `renderComposition`/`presentVerdict` metin sözleşmeleri değişmedi. |
| H — Mimari bütünlük | KARŞILANDI | Yeni HTTP ucu, tablo, geçiş, zamanlanmış/arka plan işi, küresel değişken durum ya da bağımlılık yok. Yönetici raporu modülleri (`src/server/ai/report`, `src/domain/ai/report`) değişen modüllere bağımlı değildir ve değiştirilmedi. |

### Tam takım, lint ve derleme

| Denetim | Sonuç |
| --- | --- |
| `npm test` (değişiklik öncesi) | 6.791 / 6.791 geçti |
| `npm test` (ICE-1 sonrası) | 6.824 / 6.824 geçti (33 yeni ICE testi dahil) |
| `npx next lint` | Uyarı ve hata yok |
| `npx next build` | Başarılı |

### Canlı model kullanımı

| Ölçü | Değer |
| --- | --- |
| Gözlenen model | `claude-haiku-5-5` (her çağrıda CLI kullanım kaydından doğrulandı) |
| Çaba | `low` |
| Köprü üzerinden çağrı | 10 (9 başarılı: 6 plan + 3 düzen; 1 düşünme nedeniyle bağdaştırıcı reddetti) |
| Doğrudan CLI denemesi | 3 (erişim ve düşünme denetimi) |
| Düşünme | **Kapatılamadı.** `MAX_THINKING_TOKENS=0` ve `alwaysThinkingEnabled:false` ile de uyarlamalı düşünme sürdü (çağrı başına ~140–1.300 belirteç). Görsel test için bağdaştırıcıya açık izin (`PLANNER_CLAUDE_THINKING=allow`) eklendi; varsayılan değişmedi ve düşünme her satırda kayda geçer. |
| Veri | Yalnızca sentetik veri; üretim kanıtı dış sağlayıcıya gönderilmedi. |

## ICE-2 kapıları

Doğrulama tarihi: 28.11.2026 · Temel: `main` @ `72a04ca` (PR #126 birleşmiş).
İlk ICE-2 koşusu Linux ve Node 22 ile, güncel yerel koşu Linux ve Node 24 ile yapıldı.
İki koşu da sentetik veri ve bellek içi SQL Server ikizi kullandı. Tarayıcı denetimlerinde Chromium kullanıldı.

| Kapı | Durum | Kanıt |
| --- | --- | --- |
| A — Görev sayısı kapsamı (birinci hedef) | KISMEN DOĞRULANDI | Düzeltilmiş belirlenimci koşuda 165/165 senaryo geçti. 667 görev sayısı geçerli çapaya bağlı. Bunların 73’ünde kimlik üyeliği bağımsız sentetik veriye karşı doğrulandı, 594’ünde biçim ve olgu denetlendi. 142 bağsız sayı gerekçeli ve başarısız ya da kapsam dışı yanıtlardaki 12 sayı ölçüm dışında. |
| B — Olgusal doğruluk | KISMEN DOĞRULANDI | Kapsam koşusunda yanlış bağ veya beklenmedik eksik bağ bulunmadı. Portföyde aynı sayılı üyelik değişimi, etkilenen ve etkilenmeyen projeler, teslimde yetki daralması ve bağımsız nüfus kontrolü hedefli sınamalardan geçti. Bütün birleşik iddiaların üyelikleri bağımsız biçimde ölçülmedi. |
| C — Kişi, proje, hesap, karşılaştırma, dönem ve risk kanıtı | KISMEN DOĞRULANDI | Belirlenimci koşuda 166 yüzde, 219 varlık sayısı ve 629 ad bağı denetlendi. 64 ad bağı bağımsız görev kimliğiyle doğrulandı. Fark yüzdesi iki dönemin işlenenleriyle doğrulanır. Tarihsel özetin iki ayrı kaynaktan gelen ortak sayısı ve gelecek terminleriyle güncel gecikmeleri birleştiren iddialar tek bir nüfusa bağlanmaz. |
| D — Güvenlik ve yetki | SINAMALAR GEÇTİ | Canlı kayıt model zarfı, kalıcı kanıt ve günlük dışında kalır. Sayısal kanıtın yanında geçici önizleme alanları da teslim anında doğrulanır. Yetkisi daralan kart düşerken yanıt ve etkilenmeyen kart korunur. SQL doğrulaması bellek içi SQL Server ikiziyle yapıldı. |
| E — Model bağımsızlığı | KARŞILANDI | Ek model çağrısı, araç, yönerge ya da önerme yok; `assistantPrompt.js` ve `groundedPrompt.js` değişmedi. Uçtan uca sınamada model düzeni kapalı yapılandırmada sunucu düzeni kart taşır ve düzen çağrısı 0'dır (`test/ai-evidence-cards-e2e.test.mjs`). |
| F — Görsel kalite ve etkileşim | KISMEN DOĞRULANDI | İlk ICE-2 koşusunda gerçek uygulamada sentetik veri ve betikli model ucu ile 1440 px, 1080 px + %125 ölçek, 390 px dokunma ve 667 × 300 koyu tema sınandı. 18 uzun adlı satırın bulunduğu koleksiyonun kaydırma alanı klavyeyle sona indi. Escape tetikleyicinin odağını geri verdi. Güncel düzeltmede Chromium ile KAP TOOL senaryosunda 7 çapa klavyeyle açıldı, 2 kart 667 × 300 görünümde kaydırıldı, hover ve 390 × 844 dokunma doğrulandı. Etkileşimde AI isteği gözlenmedi. |
| G — Yaşam döngüsü | KARŞILANDI | ICE-1 kuralları değişmedi: yalnızca yeni, başarılı yanıt; 15 dakika; en yeni 6 yanıt; oturum hatasında temizleme; geri yükleme ve yeniden oynatmada kart yok (mevcut sınamalar geçer). |
| H — Başarım | KISMEN DOĞRULANDI | İsteğe bağlı kart okumaları zorunlu araç okumalarından sonra kalan bütçeyi kullanır. Gerçek SQL Server ölçümü açık. İlk ICE-2 koşusunda aynı sentetik turlarda tam tur (12 tekrar, ilk 2 atılır): g31 214 → 262 ms, g05 185 → 243 ms, g45 değişmedi; ek SQL okuması tur başına 1–4, hepsi kimlikle sınırlı. Tanımlayıcı g31'de 87 KB. Kayıt kurulumu en kötü durumda (20.000 görev, 107 küme) ~112 ms. Tarayıcıda tıklamadan görünür karta medyan 17,0 ms, p95 21,7 ms (45 örnek); kart açma ve incelemede ağ isteği yok (görülen tek istek uygulamanın 60 saniyelik anlık görüntü yenilemesidir; etkileşimsiz ölçümle doğrulandı). |
| I — Canlı model nitelendirmesi | YENİDEN KOŞULMADI | Tarihsel 114/114 ölçümü güncel kabul kanıtı sayılmaz. Nitelendirme şimdi bitişi, soru kapsamını, kullanıcıya görünen çapayı ve koşunun bütünlüğünü denetler. Model düzeni ile sunucu anlatımı ayrı raporlanır. |
| J — Gerileme ve mimari bütünlük | KISMEN DOĞRULANDI | Güncel yerel koşuda 7.105/7.105 sınama, lint ve üretim derlemesi geçti. GitHub CI ayrıca izlenir. Yeni HTTP ucu, tablo, geçiş, zamanlanmış/arka plan işi, küresel değişken durum ya da bağımlılık yok. Yönetici raporu modülleri (`src/server/ai/report`, `src/domain/ai/report`) değiştirilmedi ve yeni modüllere bağımlı değildir. |

### Güncel gerileme koşusu (ICE-2)

Linux, Node 24 ve sentetik veriyle `npm test` 7.105/7.105, `npm run lint` ve
`npm run build` başarılı. Model ve gerçek SQL Server kabulü ayrı ölçümlerdir.

### Tarihsel tam takım, lint ve derleme (ICE-2)

| Denetim | Sonuç |
| --- | --- |
| `npm test` (değişiklik öncesi, `72a04ca`) | 6.857 / 6.857 geçti |
| `npm test` (ilk ICE-2 ölçümü) | 7.076 / 7.076 geçti. Bu tarihsel sonuç güncel koşunun yerine geçmez. |
| `npx next lint` | Uyarı ve hata yok |
| `npx next build` | Başarılı |

Gerileme sınamalarında yalnızca davranışı bilinçli olarak değişen dört beklenti güncellendi: sözleşme sürümü (v2), yeni sınırlarda
bütçe kırpması, model düzeni kapalıyken sunucu düzeninin kart taşıması ve kart önizlemesinin kimlikle sınırlı ek okuması (nüfus
okumalarının kapsam denetimleri aynen korunur).

### Tarihsel canlı model kullanımı (ilk ICE-2 koşusu)

Aşağıdaki kullanım kayıtları ilk ICE-2 koşusundandır. Bunlar düzeltilen nitelendirme kapısının sonucu değildir.

| Ölçü | Değer |
| --- | --- |
| Gözlenen model / çaba | `claude-haiku-5-5` / `low` (her çağrıda CLI kullanım kaydından) |
| Düşünme | Uyarlamalı düşünme açık kaldı (ICE-1 bulgusuyla aynı); açık izinle (`PLANNER_CLAUDE_THINKING=allow`) kabul edildi, 24.416 düşünme belirteci kayda geçti |
| Soru / model çağrısı | 16 soru; 32 çağrı (31 bağdaştırıcı + 1 doğrudan erişim denemesi); 3 çağrı CLI'nin iki iç çağrısı nedeniyle reddedildi; yeniden deneme 1 (o19 başarılı, g31 yine reddedildi) |
| Önbelleksiz girdi | 130.256 belirteç (sınır 250.000) |
| Önbellek yazma / okuma | 130.182 / 820.608 |
| Çıktı | 28.992 |
| Veri | Yalnızca sentetik veri; kayıtlar ve yanıtlar depoya eklenmedi |

## ICE-3 kapıları

Doğrulama tarihi: 30.11.2026 · Temel: `main` @ `33fe2cc` (PR #127 birleşmiş) · Tarihsel ölçüm ortamı: Linux kapsayıcı, Node 22.23.5, 4 çekirdek, Chromium
(Playwright), bellek içi SQL Server ikizi ve sentetik veri. Seçilmiş kayıtlar: [`docs/kayitlar/ice3-nitelendirme-2026-11-30/`](kayitlar/ice3-nitelendirme-2026-11-30/README.md).
Durum terimleri: **KARŞILANDI** (gerçek kanıtla), **KISMEN DOĞRULANDI** (depo içi kanıt var, dış kabul açık), **ENGELLİ** (dış ortam yok),
**BEKLİYOR** (sonraki adım).

| Kapı | Durum | Kanıt |
| --- | --- | --- |
| A — Bağımsız üyelik doğrulaması | KARŞILANDI | Bağımsız kâhin (`test/helpers/evidenceOracle.mjs`) üretim kodunu kullanmadan ham sentetik satırlardan hesaplar. Kayıt düzeyi (`test/ai-evidence-population-oracle.test.mjs`, 87 sınama): 3 profil × 28 araç/süzgeç çeşidi, 62 başarılı araç koşusunda **1.175 kayıtlı küme** büyüklük, önizleme üyeliği ve satır izdüşümüyle birebir doğrulandı; aynı adlı iki kişinin kümelerinin yer değiştirmesi ve aynı büyüklükte başka nüfusun satırları yakalanır. Kapsam dışı (ayrıca sayılır): saat bütçesi kümeleri, gecikme yaşlandırma kovaları, termin grupları. ICE-2'deki "birleşik iddiaların üyeliği bağımsız ölçülmedi" açığı kayıt düzeyinde kapandı. |
| B — Soru nitelendirmesi (Aşama A, model yok) | KARŞILANDI | `test/ai-evidence-ice3-qualification.test.mjs`, 01.12.2026, Node 24.22.3. **71/71 geçti**, 73 tur, 0 başarısız, 0 atlanan senaryo. 459 kart, 574 çapa, bağımsız kâhinle doğrulanan 3.987 kart satırı. Görev sayısı bağları 79 kimlikle, 118 biçimle doğrulandı. 19 gerekçeli bağsız iddia, 0 gerekçesiz bağsız iddia, 0 yanlış bağ. Bitişler 62 `stop`, 3 `unsupported`, 5 `clarification`, 1 `unavailable`. [Üretilen özet](kayitlar/ice3-nitelendirme-2026-11-30/soru-kumesi-ozeti.json). |
| C — Kök neden düzeltmeleri | KARŞILANDI | (1) Yalın değer yanıtları ("Kaç açık görevim var?") kartsızdı: doğrulanmış anlatımda ayrıntı bloğu yeniden çizim + bayt eşitliğiyle bağlanır (mimari §15). (2) Odakla/dokunuşla açılan kart kendi kaydırmasıyla kapanıyor, sonraki Esc paneli kapatıyordu: kart tetikleyiciye bağlı kalır (mimari §18). (3) Kâhin, portföy toplam kümesinin tanımını ölçerek ICE-2 belgesindeki eksik ifadeyi düzeltti (mimari §10). ICE-2'nin 165 senaryoluk kapsam koşusu değişiklik öncesi ve sonrası: kart 1.560 → 1.561, görev sayısı 735 bağlı / 0 eksik / 0 yanlış (değişmedi). |
| D — Canlı model nitelendirmesi | TARİHSEL ÖLÇÜM | 30.11.2026 Haiku 5.5 (`claude-haiku-5-5`, çaba `low`, her çağrıda CLI kaydından doğrulandı). Aşama B 12 soru: 11 geçti; Aşama C 7 hedefli soru (biri i02'nin yeniden sınaması): 7 geçti. 19 koşuda yanlış bağ 0, gerekçesiz eksik bağ 0. i02'nin ilk koşusunda model planı görev adını istemedi; yanıt "Görev **4** gündür gecikmiş." oldu ve sayım iddiası olmadığından kart da beklenmedi (planlayıcı niteliği, ICE dışı); yeniden sınamada geçti. Düzen: 9 düzen çağrısının 7’si `end_turn` ile tamamlandı (B: 4/5, C: 3/4). Kabul edilen düzen 6 senaryo koşusuna ait (B: 4, C: 2); i17 iki kabul edilen tur içeriyor; en uzun iki yanıtta (i09, i16) CLI'nin iç çoklu çağrısı bağdaştırıcıca reddedildi ve üretim sunucu düzenine döndü (model düzeni başarısı sayılmadı). Yalnızca tek model ve tek çaba nitelendirildi; diğer modeller canlı sınanmadı. |
| E — Kart deneyimi ve görsel kalite | KARŞILANDI | 30.11.2026 tarihli önce/sonra incelemesinde 10 yapılandırmada 124 kart: 1920 × 1080, 1440 × 900, 1280 × 720 (klavye, yerleşik panel), %125 yazı ölçeği, 720 × 450 (%200 eşdeğeri), tablet, mobil dikey, 667 × 300 yatay, açık ve koyu tema, dokunma ve hareket azaltma. Kırpılma, taşma ve açılmama 0. İnceleme sırasında bulunup düzeltilen kusurlar: sorumlu yongalarının satır ortasından kırpılması, tek görevli/tek durumlu nüfusta anlamsız bileşim şeridi, "7 gün" sütun başlığının bölünmesi, yön simgesinin değer yargısı taşıyan rengi, CSS büyük harf dönüşümü (Türkçe i/İ) ve klavye/dokunma kapanma kusuru. 01.12.2026 tarihli betikli Chromium koşusunda klavyeyle açma, kaydırmada kutu oluşturmayan ata, Escape ve odak dönüşü ile 390 px görünümde dokunma ve uzun ölçü etiketinin satıra sığması doğrulandı. |
| F — Erişilebilirlik (WCAG 2.2 AA hedefi) | KISMEN DOĞRULANDI | Otomatik kontrast ölçümü (yeni bağımlılık yok; renkler tuvalde sRGB'ye çevrilir): her temada açılan kartlardaki 1.540 metin öğesi, **yetersiz 0** (en düşük koyu 5,37:1, açık 4,83:1; düzeltme öncesi koyu 153, açık 278 öğe yetersizdi). Bütün kartlar adlı `dialog`; düğme hedefleri ≥ 24 px (görev satırları 44 px). Klavye: odakla açılma, Enter ile sabitleme ve odağın karta geçmesi, Tab, Esc ve odak dönüşü gerçek tarayıcıda doğrulandı. Grafikler `aria-hidden`, her değer metin olarak yazılır; renk tek başına anlam taşımaz. Gerçek ekran okuyucuyla sınama YAPILMADI (ENGELLİ: ortamda ekran okuyucu yok). Uygulama genelindeki avatar baş harflerinin bazı renklerde 4,5:1'in altında kalması ICE dışıdır; kartlarda süsleme olarak işaretlendi. |
| G — Güvenlik ve yetki | SINAMALAR GEÇTİ | Yeni grafik alanları katı doğrulanır; tutarsız bileşim, biçimi uymayan ölçü sayısı, tabanı aşan parça, bilinmeyen ton, prototip anahtarı ve yön denetimli etiket bütün tanımlayıcıyı düşürür. Grafik alanları ve yalın değer kartları kalıcı iletiye, kalıcı kanıta ve günlüğe girmez; tanımlayıcı Sicil, kanıt kimliği, alan yolu ya da erişim düzeyi taşımaz (`test/ai-evidence-cards-ice3.test.mjs`). Güvenilmeyen başlıklar: HTML benzeri başlık metin olarak çizilir; yön denetimleri yanıt metninde boşluğa çevrilir, kartta temizlenir (soru kümesi q60). Kısmi görünürlükte (A profili) kartlar yalnızca görünür görevleri taşır. ICE-1/ICE-2 yetki, teslim ve yaşam döngüsü sınamaları aynen geçer. SQL doğrulaması bellek içi ikizle yapıldı. |
| H — Başarım ve ölçeklenebilirlik | KISMEN DOĞRULANDI | `scripts/evidence-card-benchmark.mjs` (25 ılık koşu, medyan/p95, iki ardışık koşu aralığı). Kayıt kurulumu (68 küme): 100 görev ~0,9/1,0–1,4 ms; 1.000 görev 5,0–5,8/6,4–6,7 ms; 5.000 görev 20,4–21,9/30–34 ms; 20.000 görev 106–118/128–145 ms (taban 112–113/136–155 ms). Kart kurucusu 63 kart / 96 çapa: 8,1–10,0/9,1–15,3 ms (taban 7,8–8,9/10,2–12,3 ms); tarayıcı doğrulaması ~1,3–1,5 ms. Bu Node 22 ölçümleri keşif amaçlıdır. 1.000 görevlik kayıt kurulumu ve 31 kartlık kurucunun son koşularında medyanlar tabanın üzerindedir. Bu ölçümler Node 24 için gerileme hükmü vermez. Uçtan uca (bellek içi SQL): yalın değer sorusunda kart 0 → 1 ve araç SQL deyimi 4 → 5 (kimlikle sınırlı tek isteğe bağlı önizleme okuması), medyan 39,3 → 40,7 ms; diğer senaryolarda kart ve SQL sayısı değişmedi. Tarayıcı: 40 çapalı yanıtta 60 açılış, tıklamadan çizilen kareye medyan 16,6 ms, p95 19,5 ms; etkileşimde 0 ağ isteği; 120 açma/kapamada JS yığını 8,62 → 8,91 MB. Gerçek SQL Server ölçümü ENGELLİ (aşağıda). |
| I — Model bağımsızlığı ve sınırlar | KARŞILANDI | İş yükü payı doğrulanmış ekip kadrosundan sunucuda hesaplanır. Mevcut model çağrısı, araç ve yönerge sözleşmeleri kullanılır. Yeni HTTP ucu, tablo, geçiş, bağımlılık, arka plan işi, kalıcı kart ya da küresel değişken durum yok. 15 dakika / 6 yanıt yaşam döngüsü ve geri yüklenen yanıtta kartsızlık korunur. Yönetici raporu modüllerine dokunulmadı. |
| J — Gerileme | KARŞILANDI | `npm test` taban 7.211/7.211 (Node 22.23.5). Ara koşuda 7.388 sınamanın 7.387'si geçti; tek başarısızlık (Bilgin stillerinde `text-transform: uppercase` yasağı, yeni tür etiketi) kök nedeninde giderildi. **30.11.2026 tarihli tam koşu 7.388/7.388 geçti** (177 yeni sınama). 01.12.2026 tarihli Node 24 koşusunda ilgili kanıt ve istek sözleşmesi sınamaları 651/651 geçti. `npm run lint` uyarısız; `next build` başarılı (ana sayfa ilk yükü 90 kB, taban ile aynı). `git diff --check` temiz. GitHub CI ayrıca izlenir. |

### Node 24 doğrulaması

Güncel Aşama A kaydı `ICE3_QUALIFICATION_OUT=rapor.json node --test test/ai-evidence-ice3-qualification.test.mjs` ile üretilir. Canlı model, görsel inceleme ve başarım satırlarındaki ölçümler ilk koşulara aittir. CI çalışma zamanı Node 24.14.0’dır. Düzeltilen sentetik ölçüm 25 ılık koşuda saat
değerlerinin var/yok kümelerini de kapsadı (1.000–20.000 görevde 101 küme). Kurucu gerçekte 8, 32 ve 64 kart, sırasıyla 12, 48 ve 96
çapa üretti. Düzeltilen veri ve yük biçimi farklı olduğu için Node 22 sonuçları doğrudan kıyas tabanı değildir. Canlı model ve dış
kabul kayıtları ilk koşulara aittir.

### Canlı model kullanımı (ICE-3)

| Ölçü | Değer |
| --- | --- |
| Gözlenen model / çaba | `claude-haiku-5-5` / `low` (her çağrıda CLI kullanım kaydından) |
| Düşünme | Uyarlamalı düşünme **kapatılamadı** (ICE-1/ICE-2 bulgusuyla aynı); açık izinle (`PLANNER_CLAUDE_THINKING=allow`) kabul edildi, bağdaştırıcının varsayılanı değişmedi |
| Soru koşusu | 19 (12 temsilî + 7 hedefli; 18 ayrı soru ve 1 yeniden sınama); tavan 20 |
| Model çağrısı | 30 bağdaştırıcı çağrısı (Aşama B 18, Aşama C 12) + aşağıdaki 1 kazara çağrı = 31; tavan 40 |
| Önbelleksiz girdi | 129.934 (68 girdi + 129.866 önbellek yazma); kazara çağrının kullanımı kaydedilmedi (en kötü tahmin ~46.000, toplam ≤ ~176.000); tavan 180.000 |
| Önbellek yazma / okuma | 129.866 / 868.566; okuma tavanı 1.100.000 |
| Çıktı ve düşünme (birlikte) | 23.978 (bunun 19.877'si düşünme); tavan 70.000 |
| Veri | Yalnızca sentetik veri; üretim ya da kişisel veri dış sağlayıcıya gönderilmedi |

**Kazara çağrı (açıklama).** Canlı betiğin sözdizimi denetimi sırasında betiğin içe aktarılması `node:test` vakalarını başlattı ve ICE-2
vakası o01 için bağdaştırıcının varsayılan modeliyle (`claude-haiku-4-5-20251001`) kullanım kaydı tutulmadan **tek** bir CLI çağrısı yapıldı.
Bu çağrı Haiku 5.5 nitelendirmesine dahil edilmedi; yalnızca bütçeye sayıldı. Önbellek okuma tavanı çağrı başına ~30.000–44.000 belirteçlik
önbellek okuması nedeniyle bağlayıcı sınırdı; canlı nitelendirme bu nedenle 31 çağrıda durduruldu.

### Gerçek SQL Server ve dış kabul

- **Gerçek SQL Server ölçümü: ENGELLİ.** Kapsayıcıda yetkili bir SQL Server test ortamı yok; bellek içi SQL ikizi gerçek SQL Server kabulü
  değildir. Açık: kimlikle sınırlı önizleme okumasının ve portföy olgu okumasının gerçek sorgu planı ve maliyeti, temsilî veri hacimlerinde.
- **Ekran okuyucu: ENGELLİ.** NVDA/JAWS/VoiceOver ile sınama yapılmadı.
- **Kurum tarayıcısı ve üretim kabulü: BEKLİYOR.** Chromium dışındaki kurum tarayıcıları ve üretim ortamı kabulü yapılmadı.

### Gözlenen ICE dışı sınırlar

- Büyük liste istekleri (ör. "Ekibimin gecikmiş görevlerini listele", 38 görev) istek sözleşmesinin "liste nüfusun bütün satırlarını
  kapsar" kuralı nedeniyle kapalı reddedilir ("doğrulanamadı"); aynı adlı görevin ayrıntısı ve eşit değerli artan sıralama da kapalı
  reddedilir. ICE kart üretmez ve yanlış kart göstermez; planlama ve sunum davranışı Aşama 4'ün konusudur.
- Aynı adlı iki kişi kart listelerinde ayrı satırlardır (sunucu Sicil ile ayırır) ama tarayıcıya Sicil gitmediği için görsel ayırt edici
  yoktur.

## Açık sınırlamalar (ICE-1)

1. ~~Kart yalnızca görev araması kanıtına bağlanır~~ — ICE-2'de giderildi (görev özeti, iş yükü, portföy, bulgular).
2. ~~Ayrı kişi kartı yoktur~~ — ICE-2'de giderildi (kişi, proje, birim kartları ve koleksiyonları).
3. Model düzeni kapalıyken sunucu düzeni ICE-2'de bağ kurar; yalnızca sunucu düzeni gerekmeyen yalın doğrulanmış anlatım
   (`verdict` yolu) ICE-1 kuralıyla kartsızdır.
4. Görev açma mevcut `openTask` sözleşmesini kullanır; görev artık görüntülenemiyorsa çekmece açılmaz (mevcut davranış),
   kartta ayrıca bildirim gösterilmez.
5. Tarayıcıdaki 15 dakikalık yaşam süresi gözlemlenemeyen sunucu yetki iptalini algılamaz; yalnızca açıklama penceresini
   sınırlar. Gözlenen oturum hatasında kartlar hemen silinir.
6. Kısmi önizlemenin "Tümünü gör" eylemi yoktur: aynı nüfusu birebir gösteren güvenli bir mevcut görünüm bulunmadığı için
   ICE-2'de de eklenmedi; kartlar kesin toplamı ve gösterilen satır sayısını açıkça yazar.
7. Haiku 5.5'in düşünmesi kapatılamadı (yukarıda). Canlı sınama, model kalitesi kıyası değil, kart davranışının temsilî
   doğrulamasıdır.

## Açık sınırlamalar (ICE-2)

ICE-3 durumunun değiştiği maddelerde güncel durum belirtilmiştir.

1. **Hareket (denetim) kaydı sayıları** ("**N** görev üzerinde **M** hareket", silinen/yeniden açılan görev) bağsızdır: katkıda
   bulunan kayıtlar silinmiş görevleri de içerir ve bugünkü yetkili görev satırı olarak gösterilemez; yeni tarihsel kayıt okuması
   açılmadı.
2. Eşitlikte birden çok nüfusu temsil eden tek sayı, alt sınır ("en az"), sabit eşik ("en az **3** açık görevi olanlar") ve sıfır
   nüfus bağsızdır. Atama toplamı paydalı paylar (bir görev birden çok kişide sayılır) tek yük alanına karşılık gelmediği için hesap
   kartı almaz.
3. Kapsam öznesi adları (süzgeçle seçilen proje/kişi; satır kanıtı yok) ve görev satırının bağlam proje adı varlık kartına bağlanmaz.
4. Tablo hücreleri vurgusuzdur ve bağlanmaz; aynı sayılar genellikle tablonun yanındaki cümlelerde bağlıdır.
5. Model düzeni kapalı ve sunucu düzeni gerekmeyen yalın doğrulanmış anlatım (`verdict` yolu) ICE-1 kuralıyla kartsızdır. ICE-3: model
   düzeni AÇIKKEN seçim olmadığı için sunucu anlatımına düşen yalın yanıtlar artık bağlanır (mimari §15); yapılandırmayla kapalıyken sınır sürer.
6. Ek SQL okumaları (kimlikle sınırlı önizleme sorumlu okuması; portföyde olgu okuması) gerçek SQL Server'da ölçülmedi. ICE-3: bellek
   içi ölçüm tamamlandı; gerçek SQL Server ölçümü ortam olmadığı için ENGELLİ.
7. Bağ bütçesi 96'dır; daha uzun yanıtta sondaki değerler sade metin kalır (kıyas kümesinde en çok 65 bağ gözlendi).
8. Haiku 5.5'in uyarlamalı düşünmesi kapatılamadı; en uzun model düzeninde CLI'nin iki iç çağrısı bağdaştırıcı tarafından
   reddedildi (üretim sunucu düzenine döner).
