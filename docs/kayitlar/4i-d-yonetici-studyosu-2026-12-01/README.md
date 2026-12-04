# Bilgin 4I-D — Yönetici Rapor Stüdyosu kabul kaydı (01.12.2026)

> Bütün veri **sentetiktir** (`test/helpers/executiveStudioSeed.mjs`, `UI_SEED=studio`; koşu gününe göre tarihlenir).
> Gerçek kurum, kişi, proje, logo, yazı tipi ya da kimlik bilgisi kullanılmadı. Bu kayıt kurum içi model
> nitelendirmesi DEĞİLDİR.

| Alan | Değer |
| --- | --- |
| Ortam | Linux kapsayıcı, Node.js 22.23.5, Next.js 14.2.35 üretim derlemesi (`next start`) |
| Veri katmanı | Deponun bellek içi SQL Server ikizi (`scripts/ui-acceptance/loader.mjs` + `fakeDriver.mjs`) |
| Kimlik | Geliştirme kimliği, yönetici Sicil 940001 (sentetik) |
| Yazar | Belirlenimci yerel uç `scripts/ui-acceptance/yoneticiStudyoBetikliUc.mjs` (OpenAI uyumlu; model çağrısı yok) ve geliştirmeye özel kayıt `scripts/ui-acceptance/yonetici-studyo-kayit.json` |
| Tarayıcı | Playwright 1.63.0, Chromium 158.0.8127.36 (kapsayıcıya önceden kurulu) |
| Belge çizimi | LibreOffice 24.2.7.2 (DOCX → PDF → sayfa görüntüleri) |
| Commit | Bu kaydı taşıyan commit |

## Görsel kabul kapsamı

Gerçek uygulama (Raporlar → Yönetici Raporu) uçtan uca sürüldü: yapılandırma, gelişmiş seçenekler, üretim (gerçek
evreler), düzenleyici, Bul/Değiştir, Bilgin ile düzelt (iletişim, bekleme, karşılaştırma, uygulama), kanıt ve geçmiş
paneli, odak kipi, inceleme, model taslağıyla fark, onaya hazır, onay, Word belgesi indirme, sayfa yenilemede taslağın
yeniden açılması.

| Görünüm | Tema | Not |
| --- | --- | --- |
| 1920×1080 | açık, koyu | yapılandırma, düzenleyici, inceleme, indirme |
| 1440×900 | açık, koyu | tam akış (16 ekran) |
| 1280×800 | açık | yapılandırma, düzenleyici, panel çekmecesi, inceleme, onay, indirme |
| 390×844 (2×) | açık | tam akış; kenar çubuğu uygulamanın kendi sabitlenmemiş ray tercihiyle |
| %125 eşdeğeri (1152×720, 1,25×) | açık | yapılandırma, düzenleyici, inceleme, indirme |
| %200 eşdeğeri (640×400, 2×) | koyu | yapılandırma, düzenleyici, inceleme, onay |

Durum ekranları: iptal sonrası, sağlayıcıya ulaşılamıyor, nitelendirilmiş model yok, özellik bayrağı kapalı, seyrek
bireysel kapsam (Ece Tunalı, haftalık), yoğun kapsamlı rapor (notlar dahil, veri zengin sunum, Ekler), uzun adlı çoklu
proje seçimi.

### Bulunan kusurlar ve düzeltmeler (bu dalda giderildi)

1. Ekip kapsamının "Tüm ekibim" seçimi önizlemede ve Word kapağında ham kimlik (`tum_ekip`) olarak görünüyordu → kapak
   ve önizleme okunur kurumsal etiket kullanır ("Yönetim kapsamındaki tüm ekip"); kanıt sözleşmesi değişmedi.
2. Görsel olarak gizli metin öğeleri kaydırma kabının dışına taşıp belgeyi kaydırılabilir yapıyordu → Stüdyo kökü
   kapsayıcı blok oldu.
3. Aşama değişince başlık ve adım göstergesi görünüm dışında kalıyordu → yalnızca Stüdyo'nun kaydırma kabı başa alınır
   (taşması gizli uygulama kabuğu kaydırılmaz).
4. İndirme özetinde düzeltme çağrısı sayısı kabul edilen öneriden sonra güncellenmiyordu; düzenlenen bölümün yazar
   beyanları istemcide kalıyordu → durum yanıtı çağrı sayacını taşır, beyanlar sunucu kuralıyla süzülür.
5. 1440 px'de bölüm kartı ile "Son onay" arasında boşluk → inceleme gezinmesi iki satırı kaplar.
6. Bul/Değiştir çubuğu kaydırılmış belgede görünüm dışında açılıyordu → araç çubuğuyla aynı yapışkan başlıkta; Ctrl+F
   odağı belirlenimci.
7. 1280 px'de araç çubuğu iki satıra sarılıyor, hazır ayar kartlarında uzun başlık taşıyordu → bağlamsal panel 1400 px
   altında erişilebilir çekmece (odak yönetimi, Esc, kapalıyken klavye sırası dışında); kartlar kapsayıcı sorgusuyla 2×2.
8. 390 px'de "Paragraf"/"Alt başlık" düğmeleri boş görünüyor, "Bilgin ile düzelt"in erişilebilir adı kayboluyordu;
   adım göstergesinde geçerli aşama okunmuyordu; üretim yedigeni kartı aşıyordu → etiketler görünür, geçerli aşama tek
   satırda, yedigen 220 px ile sınırlı.
9. %125'te adım açıklamaları "İncele ve …" biçiminde kısalıyordu; %200'de yapışkan öğeler okuma alanını tüketiyordu →
   1240 px altında açıklamalar gizlenir; ≤ 560 px yükseklikte yapışkanlık kalkar.
10. Koyu temada lacivert gösterge kartı vurguları seçilmiyordu → önizlemede açılır (Word belgesi değişmez); bölüm
    anahtarları ile sonraki alan arasında aralık.
11. Turuncu küçük başlık metni beyaz kâğıtta 3,17:1 karşıtlıktaydı (axe `color-contrast`) → küçük metinde `#b8400f`
    (5,56:1), koyu temada `#ff8a5c` (7,24:1).

Gözlenen ve Stüdyo dışında kalan: kenar çubuğu amblemi uygulama kabuğundan taşar; Playwright tıklamaları taşması gizli
kabuğu kaydırabildiğinden betik ekran görüntüsünden önce kabuğu başa alır (mevcut kabuk davranışı, bu dalda
değiştirilmedi). Şirket logosu yapılandırılmadığı için `/api/mergen-rota/company-logo` 404 döner (beklenen).

## Erişilebilirlik

axe-core (etiketler `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`) Stüdyo kökünde: yapılandırma, gelişmiş seçenekler,
üretim, düzenleyici, düzeltme iletişimi, inceleme ve indirme ekranlarında düzeltmeden sonra **0 ihlal**. Klavye: "Rapor
oluştur" Enter ile; düzenleyicide Shift+ok ile seçim ve Ctrl+B kalın; Ctrl+F arama alanına odak; düzeltme iletişiminde
odak tuzağı ve Esc ile kapanış; inceleme düğmeleri, beyan onay kutusu (Boşluk) ve "Raporu onayla" (Enter) klavyeyle
tamamlandı. Ekran okuyucu (NVDA/JAWS/VoiceOver) sınaması **yapılmadı** (kapsayıcıda yok).

## Word belgesi görsel kabulü (LibreOffice)

Stüdyo hizmetiyle üretilip onaylanan 4 belge, 12 sayfa sayfa sayfa incelendi: kısa/koyu kapak/düzyazı ağırlıklı
(2 sayfa), standart/açık kapak/zengin metin — alt başlık, numaralı ve madde imli liste, kalın/italik/altı çizili
(3 sayfa), kapsamlı/notlar/veri zengin/Ekler (4 sayfa), uygulamadan indirilen standart belge (3 sayfa). Kapak
künyesi, okunur kapsam etiketi, Şekil 1, Tablo 1, Kaynak ve Yöntem Notu'ndaki onay ve düzenleme cümleleri doğru.
Gözlem: kapsamlı belgede sayfa 2 dolduğu için Kaynak ve Yöntem Notu tek başına 3. sayfaya düştü, Ekler 4. sayfada başlar
(şablonun sayfa sonu kuralı; Word sayfalaması ayrıca doğrulanmalıdır). **Microsoft Word kabulü yapılmadı.**

## Canlı model sınaması (Haiku 5.5)

| Ölçü | Değer | Tavan |
| --- | --- | --- |
| Model / çaba | `claude-haiku-5-5` / `low` (CLI kullanım kaydından doğrulandı) | yalnızca bu model |
| Köprü çağrısı | 1 (seyrek bireysel kısa rapor) | 8 |
| Sağlayıcı API isteği | 4 (CLI'nin iç devamı; bağdaştırıcı `PLANNER_CALL_COUNT_UNEXPECTED` ile reddetti) | 8 |
| Önbelleksiz girdi | 34.085 (8 + 34.077 önbellek yazma) | 100.000 |
| Önbellek okuma | 19.935 | 250.000 |
| Çıktı (düşünme dahil) | 46.650 (43.935 düşünme) | 60.000 |
| Yükseltme girişimi | 0 | 0 |

Düşünme kapatılamadı (önceki Haiku 5.5 kayıtlarıyla aynı bulgu; açık izinle kaydedildi) ve çağrı başına 12.000 çıktı
tavanı CLI'nin iç devamları nedeniyle çağrı toplamını sınırlamadı. Stüdyo bu yanıtta taslak oluşturmadı, kullanıcıya
"Yapay zekâ hizmetine şu anda ulaşılamıyor" durumunu yeniden deneme eylemiyle gösterdi. Kalan 13.350 çıktı payı, sınırı
güvenilir biçimde uygulanamayan bir sonraki çağrıyı karşılamadığı için canlı sınama **kural gereği durduruldu**; kalan
üretim ve iki düzeltme denemesi yapılmadı. Sayılar `canli-model-kullanimi.json` dosyasındadır. Model kalitesi hakkında
sonuç çıkarılmaz.

## Başarım (üretim derlemesi)

| Parça | Bayt | gzip |
| --- | --- | --- |
| Uygulama ana parçası (Stüdyo'suz yüklenir) | 983.571 (tabandan +987) | — |
| Stüdyo (tembel) | 105.057 | 30.601 |
| Çalışma alanı (tembel) | 39.529 | 12.246 |
| Düzenleyici (ProseMirror, tembel) | 115.302 + 98.362 | 35.010 + 31.809 |
| Stüdyo CSS (tembel) | 51.282 | 9.766 |

Stüdyo, düzenleyici ve biçimleri yalnızca Yönetici Raporu sekmesi açıldığında yüklenir; diğer rapor sekmelerinin ve
uygulamanın ilk yüküne girmez.

## Dosyalar

| Dosya | İçerik |
| --- | --- |
| `gorseller/*.png` | Seçilmiş ekran görüntüleri (palet sıkıştırmalı) ve bir belge sayfa görünümü |
| `canli-model-kullanimi.json` | Canlı çağrının içeriksiz kullanım kaydı ve bütçe tavanları |
