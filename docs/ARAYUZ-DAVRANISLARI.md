# Arayüz Davranışları

Bu belge, MERGEN Rota kabuğunun ve sayfalarının kullanıcıya görünen davranış sözleşmelerini açıklar. Dönüşümün
kapsamı ve sırası [Birleşik Deneyim Yol Haritası](BIRLESIK-DENEYIM-YOL-HARITASI.md) belgesindedir.

## Tek arayüz

Kullanım kipi yoktur. Herkes aynı gezinmeyi, aynı sayfaları ve aynı görev düzenleyicisini kullanır; planlama
ayrıntısı ihtiyaç duyulduğunda yerinde açılır. Erişim yetkisi sunucuda belirlenir, görünüm tercihi yetki vermez.

### Eski kip tercihinin geçişi

Tarayıcıda `appMode: 'simple'` saklanmış kullanıcı güncellemeden sonra da az alanlı bir düzenle başlar.
`carryOverRetiredMode` (`src/lib/tweaks-defaults.js`) bu tercihi şuna çevirir:

| Tercih | Değer |
| --- | --- |
| Açılış sayfası (`landingView`) | Ana sayfa |
| Görev penceresi görünümü (`planDetails`) | Sade |
| Gizli liste sütunları (`hiddenTaskColumns`) | Başlangıç, Bitiş, İlerleme |

Çeviri yalnızca `planDetails` hiç yazılmamışsa uygulanır; kullanıcının sonraki seçimini geri almaz. Kapsamlı Kip
kullanıcısının düzeni değişmez. Görev, proje ve etiket kayıtlarına dokunulmaz.

### Gezinme

Kenar çubuğunda iki küme vardır: Ana sayfa, Plan ve Talepler; Raporlar, Yönetici Raporu, Ekip ve Projeler. Kullanım
Rehberi, Ayarlar ve (yalnız sistem yöneticisinde) Sistem Yönetimi alttaki hesap menüsündedir. **Yönetici Raporu** yalnızca Stüdyo açıkken ve
yönetici ya da sistem yöneticisi oturumunda görünür (`navigationAccess`). Gizleme bir sunum kuralıdır: asıl yetki
sınırı Stüdyo uçlarındadır ve değişmemiştir. **Plan**, aynı görev kümesinin beş görünümünü taşır: Liste,
Gantt, Kanban, Takvim ve Yapı. Plan öğesi son kullanılan görünümü açar; görünümler sayfanın üstündeki sekmelerden
değişir. Komut arama (Ctrl+K) her görünümü adıyla bulur. Görünüm kimlikleri (`veri`, `gantt`, `kanban`, `takvim`,
`yapi`) ve hatırlatma bağlantıları değişmemiştir.

### Arama ve Bilgin

Proje seçicisinin altında iki düğme yan yanadır; daralmış çubukta alt alta iki simge olur.

- **Ara** (Ctrl+K): sayfaları, komutları ve tarayıcıya yüklenmiş yetkili görevleri arar. İstek göndermez,
  yapay zekâ çağırmaz. Sonuç yoksa bunu söyler; soruyu kendiliğinden Bilgin'e iletmez.
- **Bilgin**: Bilgin'i açar. Gerçek Sistem’de aramanın sonundaki **Bilgin'e sor** satırı (arama açıkken Ctrl+Enter) da aynı işi yapar. Aramada yazılan metin yazma
  alanına konur ve gönderilmez. Satır her zaman ayrıdır ve Enter'ın varsayılan sonucu değildir; arama boş kaldığında da
  kullanıcı onu kendisi seçer.
- Düğmenin işareti Bilgin çalışırken yedi noktaya iner. Yanıt Bilgin kapalıyken biterse düğmede **Yanıt hazır** yazar.

## Yeni görev penceresi

Üst çubuktaki **Yeni görev** düğmesi ve komut paletindeki (Ctrl/Cmd+K) aynı adlı komut kısa pencereyi
(`TaskComposer`) açar: başlık, proje, termin, sorumlular, öncelik, etiket ve not. Yeni görevin bütün alanları bu
pencerededir; başka bir pencereye geçilmez. Kayıt `saveTaskDraft` yolundan geçer.

- Başlıkta `@` kişi, `#` proje, `!` öncelik önerir. Yalnızca var olan ve seçilebilen değerler önerilir; seçim ilgili
  alana yazılır ve metinden çıkar. Kısayol boşluktan sonra başlar, bu yüzden `ayse@kurum.com` ve `C#` metin kalır.
- **Etiket** proje kataloğundan seçilen açılır listedir. Katalogda bulunmayan kayıtlı etiket silinmez, "Katalogda yok"
  notuyla görünür. Yeni etiket yalnızca açıkça eklenir.
- **Sade** ve **Ayrıntılı** aynı pencerenin iki görünümüdür; ayrı düzenleyici, kayıt ya da doğrulama yolu yoktur.
  Ayrıntılı, kayıtlı görev penceresindeki bütün alanları açar: durum, planlanan ve gerçekleşen tarihler, iş paketi,
  ilerleme, kilometre taşı, tekrar, ilişkiler ve başka birimden sorumlu talebi. Bölümler iki pencerede de
  `taskPlanSections.jsx` bileşenleridir; yetkisi olmayana sunulmayan alan burada da sunulmaz. Geniş ekranda sık alanlar
  solda, plan sağdadır; 1060 pikselin altında alt alta dizilir. Sade görünüm planın taşıdığı değerleri tek satırda
  özetler; gizlenen alanın değeri değiştirilmez ve kaydedilir. Bekleyen atama talebi Sade görünümde de okunur.
- Ayrıntılı görünümün düzeni Ayarlar · Görev ve takvim'den seçilir (`composerLayout`): **Geniş pencere** (varsayılan; özellikler
  solda, not ve plan sağda), **İki bölüm**, **Açılır bölümler**. Üçünde de alanlar, doğrulama ve kayıt aynıdır; dar ekranda hepsi
  tek sütuna iner.
- Projede iş paketleri varken görev kök düzeyde açılacaksa kayıttan önce sorulur: **İDA Seç** Ayrıntılı görünümde iş paketi
  alanına götürür, **Bu Şekilde Kaydet** görevi kökte açar. İletide yeni iş paketinin Proje Sorumlusundan isteneceği, kurumsal
  projede önce SAP'ye eklenip sonraki eşitlemede geleceği yazar.
- **Not** düz metindir. Madde ve numara düğmeleri satır başına yalnız karakter yazar; Enter listeyi sürdürür, boş maddede bitirir.
- Tarih şeridinde çubuk sürüklenir ya da ok tuşlarıyla taşınır. Sürüklerken Esc eski tarihe döner, pencereyi kapatmaz.
- Pencerede proje oluşturma yoktur; projeler Projeler sayfasında tanımlanır.
- Görev oluşup atama talebi gönderilemezse görev ikinci kez oluşturulmaz: kayıtlı görev, seçilen kişiler ve hatayla
  birlikte görev penceresinde açılır.
- Penceredeki geçiş yalnızca o taslağı etkiler; **Oluştur ve yenisine geç** görünümü korur. Açık görünüm tercihten
  farklıysa **Varsayılan yap** çıkar ve tercihi yazar.
- Yeni görev taslağında proje değişince hedef projeye atanamayan sorumlular taslaktan çıkar; kalan sorumlular
  pencerede görünür. Kayıtlı görevin sorumluları proje değişikliğiyle değişmez.

Proje listesi `useTaskAssignableProjects()` üzerinden gelir. Tam yetkili projelere ek olarak, kişinin yetkili
sorumlusu olduğu görev bulunan proje yalnızca kendi görevini oluşturmak için seçilebilir; bu durumda sorumlu seçici
sunulmaz. Kural ve sunucu sınırı: [Yetkilendirme Modeli](YETKILENDIRME-MODELI.md) · *Görev atama kapsamı*.

Görünüm tercihi (`planDetails`) üç yerden yazılır: karşılamanın son adımı, Ayarlar · Görev ve takvim ve penceredeki
**Varsayılan yap**. Hiç seçim yapılmamışsa pencere Ayrıntılı açılır; kayıtlı seçimler korunur. Aynı tercih, görev
penceresindeki planlama bölümlerinin açık ya da kapalı başlamasını belirler. Kayıtlı görevde bölümü açıp kapamak
yalnızca o oturumu etkiler, tercihi değiştirmez. Tercih yalnızca görünümdür: tarih, görev ve yetki kuralları, Ana sayfa
bileşenleri ve raporlar ondan etkilenmez.

## Ana sayfa

Ana sayfa bir durum cümlesi ve bileşen panosudur. Varsayılan düzen durum sayıları, zaman şeridi ve yaklaşan
teslimlerle başlar; sıradaki bileşenler odağa göre değişir.

**Bileşen kataloğu** (`src/features/dashboard/homeLayout.js`) altı grupta 28 bileşen taşır. Her odağın üç hazır düzeni
vardır: Sade, Varsayılan ve Ayrıntılı. **Düzenle** ile bileşen eklenir, kaldırılır, sürüklenir, boyu
değiştirilir; tutamak ok tuşlarıyla da çalışır. Düzen odak başına, yalnızca bu tarayıcıdaki görünüm tercihlerinde
saklanır ve okunurken katalogla doğrulanır. Bileşen eklemek yeni veri istemez.

**Bileşen biçimi** Levha (varsayılan), Karo veya Sayfa'dır; düzenleme panelinden ve Ayarlar → Düzen'den seçilir.
Her grafiğin tablo karşılığı vardır; bütün tablo başlıkları sıralama ve süzgeç taşır.

**Odak** (`homeFocus`) üç seçeneklidir: İşlerim, Ekibim, Projeler. Seçim yapılmamışsa kurum kaydındaki yönetici
bilgisine göre önerilir. Odak, kullanıcının zaten yetkili olduğu görevleri daraltır; hiçbir görev eklemez.

**Zaman şeridi** (`Horizon`) geçen haftanın pazartesisinden başlayarak beş haftayı çizer. İşlerim'de termine göre
gruplanmış görevleri, Ekibim'de kişi başına günlük yükü, Projeler'de proje sürelerini gösterir. Görev satırı
görevi açar; kişi ve proje satırı yerinde genişleyip görevlerini listeler.

**KPI kartları** (Toplam görev, Tamamlanan, Devam eden, Yapılacak, Geciken) seçili odaktan, tarih aralığından ve
kurumsal süzgeçten beslenir. Üzerine gelince ilk görevler, **Tüm görevleri gör** ile sütunları süzülebilen geniş
pencere açılır. Pencerenin sütunları: Görev, Proje, Etiket, Sorumlu, Durum, Öncelik, Başlangıç, Bitiş, Termin. İlk
sıralama terminin eskiden yeniye sırasıdır; termini olmayan görev sonda kalır.

**Tarih aralığı** varsayılan olarak termin gününü okur; kullanıcı bunu tüm görev tarihlerine
çevirebilir. Hangi tarihin okunduğu denetimin içinde yazar.

**Plan bütünlüğü** kartı sorumlu, termin, planlanan tarih ve dağılım düğümü eksiklerini denetler. Görev penceresi
görünümü (`planDetails`) kartı ve öteki plan bileşenlerini etkilemez.

### Termin temelli gecikme

Durum tek kaynaktan, `getStatus` üzerinden `statusDistribution.js` kovalarıyla hesaplanır:

| Koşul | Kova |
| --- | --- |
| Durum **Tamamlandı** | Tamamlanan (termini geçmiş olsa bile) |
| Tamamlanmamış ve termini bugünden önce | Geciken (durumu Yapılacak veya Devam eden olsa bile) |
| Termini bugün veya sonra, ya da termini yok | Kendi durum kovası |

## Günün özeti

Kullanıcı günün ilk açılışında tam ekran bir özet görür: günü anlatan tek cümle, **Önce bunlar** başlığında en çok beş
satır (en uzun süredir geciken, bugün teslim edilecek, kararı beklenen talep) ve pazartesi–pazar teslim şeridi.
Yönetici, şerit yerine ekibinde dikkat isteyen kişileri görür. Her satır kaydını açar.

- Bakılacak bir şey yoksa ve hatırlatma bağlantısıyla gelindiyse açılmaz.
- **Güne başla**, Enter ve Escape kapatır. **Bir daha gösterme** ve Ayarlar'daki anahtar özelliği kapatır.
- Yalnızca o anda yüklü ve yetkili veriden hesaplanır. Tarayıcıda yalnız gösterildiği gün saklanır
  (`mergen_rota_brief_day_v1`).

## Plan · Liste

- **Hızlı süzgeçler** (Bana atanan, Devam eden, Geciken, Bu hafta, Yüksek öncelik) sütun süzgeçlerinin kısayoludur;
  ayrı bir süzgeç durumu tutmaz. Sayı, öteki süzgeçler uygulandığında kalacak görev sayısıdır.
- **Sütunlar** menüsü gizlenecek sütunları seçer (`hiddenTaskColumns`). Görev sütunu gizlenemez; süzgeci etkin olan
  gizli sütun, neyin süzüldüğü görülebilsin diye görünür kalır. Aynı menü sütunların sırasını da değiştirir (*Sütun sırası*).
- Görev seçilince **toplu işlem** çubuğu başlık satırının yerinde açılır; Ayarlar'dan süzgeç satırına ya da alta alınır
  (`bulkActions`). İşlemler, yetki ve onaylar üç yerde de aynıdır.
- Satır içi ve toplu işlemler, sütun süzgeçleri, sıralama, sayfalama ve kurumsal süzgeç aynı tablodadır.

## Açılış perdesi

İlk veri yüklemesi ve yükleme hatası perdesi (`AppDataBoundary`) uygulama kabuğunun `.app` ızgarasını **kullanmaz**. O ızgaranın ilk sütunu 240 piksellik kenar çubuğuna ayrılmıştır; perde tek çocuk olarak yerleştirildiğinde o dar sütuna düşüyor ve kart ekranın solunda kırpılmış görünüyordu.

Perde (`BootScreen`) karşılama ve günün özetiyle aynı sahneyi kullanır. Arka planda yedigen eş yükselti çizgilerinden
oluşan bir arazi, üzerinde ilerleyen rota ve sahne sonunda kuzeyi bulan pusula tek bir tuvalde çizilir
(`bootTerrain.js`).

Açılış tek bir perdedir. Perdenin sahibi oturum denetimi ile veri sınırının üstündedir (`BootCurtain`); ikisi yalnızca başlık
ve ileti bildirir (`BootScreen`). Aşama değişince ekran sökülüp yeniden kurulmaz, yalnız yazı değişir. Arazi, oturum doğrulanıp
veri yüklenirken bir kez çizilir: kurumsal oturum açmaya giderken çizilmez, dönüşte baştan başlamaz. Paket inerken görünen
çerçeve ile kurumsal oturumdan dönüş sayfası aynı zemini ve markayı taşır; ekran boşalmaz. Kapanışta önce perdenin yazısı
çekilir, sonra altındaki ekran görünür.

Süs yüklemeyi bekletmez: veri hazır olduğu anda uygulama perdenin altında kurulur, perde kısa bir geçişle ayrılır ve
bu sırada tıklamaları engellemez. Hareketi azalt tercihinde tek durağan kare çizilir; durum ve hata iletileri
aynen görünür. Stil sahibi `src/app/styles/stage.css` dosyasıdır.

## Sorumlu seçimi ve büyük kullanıcı listeleri

Sorumlu seçiminin görsel kart tasarımı korunur; ancak tüm kullanıcılar aynı anda gösterilmez. Kullanıcı:

- ad veya personel numarasıyla arama yapabilir;
- en fazla ilk sekiz eşleşmeyi hızlı seçim kartları olarak görür;
- seçtiği kişileri ayrı bir **Seçilenler** bölümünde görmeye devam eder.

Bu yaklaşım, kişi sayısı büyüdüğünde yüzlerce kartın aynı anda çizilmesini önler. Mevcut uygulama kişi listesini istemci tarafında filtreler. Gerçek veritabanı/API entegrasyonunda aynı arayüz korunarak arama sunucu tarafına taşınabilir; bu durumda arama metni sorgu parametresi olarak gönderilmeli, sonuçlar sayfalı veya sınırlı biçimde dönmelidir.

## Üst çubuk proje bağlamı

Proje çalışma alanında proje bağlamı üst çubuğun gerçek yatay ve dikey merkezinde gösterilir:

- proje kodu varsa daha geri planda, gri tonlu ve monospace tipografiyle;
- proje adı vurgu rengi ile ana metin arasında belirgin bir tonla ve daha güçlü ağırlıkta;
- açık ve koyu temalarda `--text-muted` ve `--text` tema değişkenleriyle yeterli ayrım sağlanacak biçimde.

Üst sağ köşedeki dönen MERGEN yedigeni yalnızca `.topbar-emblem-clip` dekoratif katmanı tarafından kırpılır; topbarın kendisi dışa taşan menü ve popoverlar için `overflow: visible` kalır. Bu sözleşmenin sahibi `src/app/styles/shell.css` dosyasıdır.

## Ana sayfa ızgarası

Pano 12 sütunludur; bileşen yalnızca katalogda izin verilen sütun × satır boylarını alır. Dar ekranda bileşenler alt
alta dizilir. Yerleşimin sahibi `src/app/styles/dashboard.css`, bileşenlerin sahibi `src/app/styles/widgets.css`
dosyasıdır.

### Durum dağılımı kovaları birbirini dışlar

Halka grafiği yalnızca birbirini dışlayan kovalarla doğru çizilir. Kovalar
`src/features/dashboard/statusDistribution.js` içinde, uygulamanın her yerinde
kullanılan `getStatus` üzerinden türetilir: bir görev **tam olarak bir** kovaya
girer ve dilimlerin toplamı her zaman görev sayısına eşittir.

Önceki hesap "Yapılacak" ve "Devam eden" kovalarını durum alanından, "Geciken"
kovasını hedef tarihinden türetiyordu. Geciken bir görev aynı anda iki kovaya
birden düştüğü için dilimlerin toplamı görev sayısını aşıyor (44 görev için 54
birim), halka 360 dereceyi geçip kendi üzerine biniyordu.

Üst rozetler (KPI kartları) **aynı kovaları** okur. Daha önce kartlar durum
alanını doğrudan okuyordu ve iki okuma bilinçli olarak farklıydı; sonuç, aynı
ekranda çelişen iki sayı oldu: kart "6 devam eden" derken halka aynı anda "3"
gösteriyordu. Kartlar artık `selectStatusDistribution` kovalarından beslenir,
dolayısıyla dört kartın toplamı her zaman toplam görev sayısına eşittir. Hedefi
geçmiş bir "devam eden" görev yalnızca **Geciken** kartında sayılır ve kartın
ipucu bunu açıkça söyler.

Dilim seçimi sıra numarasıyla değil **kova kimliğiyle** saklanır: görev listesi
kısaldığında saklanan sıra numarası boşa düşüyor ve merkez etiket
`undefined.color` okumasıyla çöküyordu.

### Halka dilimleri kapalı yol olarak çizilir

Dilimler `stroke-dasharray` yerine kapalı yay YOLU olarak çizilir
(`src/components/charts/donutGeometry.js`). Kesik desen çevre boyunca
tekrarlandığı için yuvarlama artığı deseni başa sardırıyor, aynı dilim halkanın
iki ayrı yerinde parça parça görünüyordu; seçili dilimi dışarı öteleyen
"patlatma" da dilimi halkadan kopararak aynı bölünmüş izlenimi veriyordu. Vurgu
artık yalnızca iç yarıçapı değiştirir. Ayrıntı için bkz.
`docs/ARAYUZ-BICIMLENDIRME-MIMARISI.md` § 10.

### Plan sağlığı kartları

Risk grubunun iki bileşeni `src/features/dashboard/planHealth.js` üzerinden beslenir; Raporlar yaşlandırmayı yeniden
kullanır:

- **Gecikme yaşlandırması** — geciken görevleri hedef tarihinin üzerinden geçen
  güne göre 1–7 / 8–30 / 31–90 / 90+ kovalarına ayırır. Tek bir "9 geciken"
  sayısı, dün gecikmiş bir işle aylardır bekleyen bir işi aynı kefeye koyar.
  Boş kovaya sütun çizilmez; geciken iş hiç yoksa grafik yerine bu yazılır.
- **Plan bütünlüğü** — açık görevlerde eksik kalan planlama alanlarını
  (sorumlu, termin, planlanan tarih, dağılım düğümü) sayar. Eksik alanı olan bir
  görev iş yükü, gecikme ve kritik yol hesaplarının hiçbirine girmez.

### Grafik eksen etiketleri

Eksen etiketleri SVG'nin **dışında**, gerçek HTML metni olarak çizilir. SVG kart
genişliğine göre ölçeklendiği için içine yazılan `font-size` de ölçekleniyordu ve
geniş kartlarda etiketler neredeyse iki katı boyutta görünüyordu.

## Görünüm tercihleri

Ayarlar tek yüzeydir: solda altı bölüm (Görünüm, Düzen, Başlangıç, Görev ve takvim, Yapay zekâ, Veri kaynağı), sağda
yalnızca seçili bölüm. Bölümler ok tuşları, Home ve End ile gezilir; bölüm değiştirmek yarım kalan bir girişi silmez.
Bölüm listesi yerinde durur, yalnız sağdaki içerik kayar; yeni bölüm başından açılır. Dar ekranda liste üstte yatay bir
şerit olur. **Varsayılanlara dön** önce onay ister. Tercihler tarayıcıda korunur.

**Ana sayfa odağı** için **Varsayılan**, yönetim kapsamı olan kişide ekibini, diğerlerinde kendi işlerini gösterir.

**Düzen** bölümü yerleşimleri küçük önizlemelerle seçtirir. Aynı bilgi farklı yerleşimle gösterilir; yetki, alan ve
kayıt davranışı değişmez.

| Yüzey | Varsayılan | Öteki seçenekler |
| --- | --- | --- |
| Sayfa bileşenleri (Ana sayfa, Raporlar, Karar Destek) | Levha | Karo, Sayfa |
| Karar Destek | Ufuk | Soru defteri, Pano |
| Görev penceresi | Yan sayfa | Ortada pencere, Bölünmüş (Plan sayfalarında, geniş ekranda) |
| Gantt ve Proje Yapısı | Çizelge | Cetvel, Odak |
| Kanban | Pano | Akış, Renkli |
| Takvim | Termin | Plan, Renkli |
| Proje listesi | Çizelge | Cetvel, Odak |
| Ekip | Yük haritası | Kişi masası, Zengin tablo |
| Talepler | Gelen kutusu | Karar tablosu |
| Görev Hareketleri | Akış | Defter |
| Toplu işlem çubuğu | Başlık satırında | Süzgeç satırında, Altta |
| Sütun sırası | Başlık ve menü | Yalnız başlık, Yalnız menü |
| Tam ekran | Tarayıcı tam ekranı | Odak görünümü, İkisi birlikte |
| Kullanım Rehberi · sayfa yazısı | Kendi sayfasında | Sayfanın yanında |
| Yönetici Raporu | Belge | Atölye |
| Rapor hazırlanırken | Yanda zaman çizgisi | Üstte ince şerit, Sade kapak |
| Bölüm onayı | Metin ve kanıt yan yana | Belge üzerinde, Tek bölüm |

Yönetici Raporu satırları yalnız Stüdyo'yu açabilen kullanıcıya görünür. Tanınmayan bir değer varsayılana döner.

**Açılış sayfası**, oturum açılışında ve tarayıcı yenilendiğinde uygulanır. `src/components/shell/navigation.js` içindeki `initialLandingView`, saklanan değer gezinmede yoksa veya role bağlı yönetim sayfasıysa Ana sayfa'ya döner.

**Yüksek karşıtlık**, sınırları ve ikincil metni belirginleştirerek açık temada ve parlak ortamda okunabilirliği artırır. Tercihlerin ilk boyamadan önce uygulanması [Biçimlendirme Mimarisi](ARAYUZ-BICIMLENDIRME-MIMARISI.md) belgesinde tanımlıdır.

## Tam ekran

Hesap menüsündeki ve komut aramasındaki **Tam ekran** komutu `fullscreenView` tercihini açar: tarayıcının tam ekranı,
yalnızca sayfayı ve ince bir şeridi bırakan odak görünümü ya da ikisi birlikte. Sayfa, süzgeç ve açık taslak yerinde kalır.

- Çıkış düğmesi etkin olduğu sürece görünür. Tarayıcının tam ekranında `Esc` tarayıcınındır; odak görünümünde açık
  pencere, menü ve yazı alanı `Esc`'i önce kullanır.
- Durum tarayıcının olayından okunur; `F11` ya da `Esc` ile çıkılınca düğmeler doğru kalır.
- Tarayıcı izin vermezse sayfa değişmez, odak görünümü önerilir. Desteklemeyen tarayıcıda odak görünümü açılır.
- **Açılışta tam ekran** kabuk hazır olunca hemen istenir. Tarayıcı bunu yalnızca girişteki tıklama hâlâ geçerliyse ya da
  siteye izin verilmişse kabul eder; reddederse ilk tıklama ya da tuş beklenir. Her sayfa yüklemesinde bir kez açılır.
  Hiç tıklamadan açılması için kurum, Edge ve Chrome'da `AutomaticFullscreenAllowedForUrls` ilkesine sitenin adresini ekler.
- Yalnız odak görünümü seçiliyse veya tam ekran desteklenmiyorsa kabuk hazır olduğunda odak görünümü açılır.

## Kullanım Rehberi ve rehberli turlar

Uygulamayı öğreten tek yer **Kullanım Rehberi**'dir; hesap menüsünden açılır. Turlar, yardım düğmesi ve karşılama ona bağlanır,
ayrı bir yardım düzeni yoktur. Tur eklemek ve değiştirmek için [Rehberli Turlar](REHBERLI-TURLAR.md) belgesine bakın.

**Rehber.** Solda dizin, sağda seçilenin ayrıntısı durur. Dar ekranda ikisi sırayla görünür.

- **Sizin rotanız** kişiye önerilen turları sırasıyla verir. Sıra, uygulamanın var olan düzey kaydından (`managementLevels`) gelir:
  Çalışan, Takım Lideri, Müdür, Direktör, Sektör Başkanı. Projede sorumlu olan kişiye Proje Sorumlusu turları **eklenir**.
- Kalan turlar **İş akışları** ve **Sayfalar** altındadır. Oturumun açamadığı sayfadan geçen tur ve o sayfanın yazısı listelenmez.
- Tur baştan, kaldığı adımdan ya da seçilen bölümden başlar. Yarım kalan, tamamlanan ve içeriği yenilenen tur işaretlidir.
- Yazılı anlatımlar (`guideTopics.js`) ilgili turun altındadır. Arama turları ve soruları birlikte getirir.
- Ayarlar · Düzen'deki `guideLayout` yalnız sayfa yazısının yerini seçer: kendi sayfasında ya da çalışılan sayfanın yanında.
  Dar ekranda her zaman rehberde açılır. Kaldırılan "Soru listesi" seçimi kayıtlıysa yazı kendi sayfasında açılır.

**Yardım düğmesi.** Üst çubuktaki soru işareti bulunulan sayfanın turunu, bölümlerini, yazısını ve bütün turları sunar. Turu olan
her sayfada vardır; Kullanım Rehberi'nde ve Sistem Yönetimi'nde yoktur.

**Tur.** Sayfa kararır, anlatılan bölge aydınlık kalır, Bilgin'in taşından çıkan noktalar yerleri adlandırır. Anlatım hep altta durur.

- **Sonraki**, **Geri** ve bölüm adları adımlar arasında gezdirir. `Esc` ve **Kapat** turu bırakır, kalınan adım saklanır.
- Tur gerçek menüyü, süzgeci ya da pencereyi kendisi açar ve adımdan çıkınca kapatır. Kaydeden, silen, gönderen, atayan ya da
  mikrofonu açan düğmeye basmaz; saklanan görünüm tercihini değiştirmez ve talebi okunmuş yapmaz. Tur sürerken sayfa tıklanamaz.
- **Küçült ve dene** sayfayı kişiye bırakır, Bilgin altta ince bir şeritte bekler. **Sürdür** aynı adıma döner; başka sayfaya
  geçilmişse tur kendi sayfasına geri gider.
- Sayfada bulunmayan denetimin adımı atlanır. Hiçbir şey yoksa tur nedeni yazar; örneğin Bilgin, sesle yazma, Görev
  Hareketleri ve Yönetici Raporu turları Demo verisinde böyle biter.
- Sonraki bir bölümden başlatılan tur tamamlanmış sayılmaz; **Baştan izle** önerilir.
- Kapanınca odak yardım düğmesine döner. Hareketi azaltma tercihi olan kişide taş yürümez, geçişler anında biter.

**İlerleme** kişi ve tur sürümü başına, tarayıcıdaki görünüm tercihlerinin içinde (`tourProgress`) saklanır. Aynı tarayıcıyı kullanan iki
kişinin kaydı karışmaz. **Varsayılanlara dön** ilerlemeyi silmez. Sunucuya yazılmaz, başka tarayıcıya taşınmaz.

**İçerik önizlemesi.** Sistem yöneticisi rehberde altı kitleden birini seçip o kitlenin sırasını ve adımlarını okuyabilir, turu oynatabilir.
Yalnız içerik değişir: kimlik, yetki ve sayfalardaki veriler yöneticinin kendisininkidir, ilerleme yazılmaz. Yöneticiye özel tur ve
Sistem Yönetimi turu yoktur.

Turlar yapay zekâ kullanmaz ve ağ isteği yapmaz; Bilgin kapalıyken yalnız onun kendi turları listeden düşer. Rehber, menü ve tur
ilk kullanımda yüklenir.

## Tarih biçimi düzenlenebilir alanlarda da geçerlidir

Ayarlar sayfasındaki **Tarih biçimi** seçeneği (`gg/aa/yyyy` ↔ `18 Ağu 2026`) yalnızca pasif etiketleri değiştiriyordu: `18 Ağu 2026` seçen kullanıcı görev panelinde `18/08/2026` bekleyen bir kutu görüyordu.

`DateInput` artık tercihe uyar. Kurallar React'ten bağımsız `src/components/dateInputFormat.js` modülündedir:

- **Yazma** tercihe uyar (`formatEditableDate`).
- **Okuma** bilerek daha geniştir (`parseDisplayDate`): `18/08/2026`, `18 Ağu 2026`, `18 Ağustos 2026` ve ISO biçimi kabul edilir; ay adı Türkçe küçültme kurallarıyla eşleştirilir. Biçim değiştiğinde yarım kalmış bir giriş ya da kopyalanmış eski bir metin reddedilmemelidir. Takvimde olmayan gün (`31 Şub 2026`, `2026-02-31`) **her biçimde** reddedilir — ISO metni rakam maskesini atladığı için gerçek takvim doğrulaması ayrıca uygulanır, aksi hâlde imkânsız tarih mart ayına yuvarlanıyordu.
- **Rakam maskesi** yalnızca rakam ve eğik çizgi içeren girişe uygulanır (`maskDateDraft`); aksi hâlde `18 Ağu 2026` yazılırken rakamlar ayıklanıp `18/20/26` üretiliyordu.
- **Yer tutucu ve hata iletisi** tercihten türetilir; koda gömülü `gg/aa/yyyy` metni kalmadı.

Taslak durumu değerin yanı sıra biçim tercihine de bağlıdır: aksi hâlde değer aynı kalırken tercih değiştiğinde kutu eski biçimde donuyordu.

## Karşılama

İlk açılışta veri kaynağı seçilir, ardından dört kısa adım gelir: selamlama, ana sayfa odağı, görünüm (tema, renk,
yazı boyutu, yoğunluk) ve ilk görev. Akış her adımda atlanabilir; seçimler anında tercihlere yazılır ve yarıda
bırakılsa da korunur. İlk görev burada kaydedilmez, başlığı yeni görev penceresine taşınır.

İlk adımda yedigen çizilir, Bilgin'in taşına dönüşür ve kişinin düzeyine göre öne çıkan üç sayfayı gösterir
(`welcomeAreas.js`); açamadığı sayfa gösterilmez. Son adım, isteğe bağlı bir dakikalık tanışma turunu önerir ve yardım
düğmesinin yerini söyler. Görev başlığı yazıldıysa tur önerilmez, çünkü görev penceresi açılacaktır. İlk karşılama yarıda kalırsa
sayfa yenilendiğinde aynı adımdan sürer.

Bütün açılış ekranlarında kurum logosu, uygulamanın üst çubuğundaki gibi sağ üst köşededir. **Atla** ve **Bir daha
gösterme** o köşede değil, ana düğmenin yanındadır.

Selamlama kişiyi adıyla ve o günkü iş durumuyla karşılar; sürüm haberi veya tarih içermez, bu yüzden zamanla
eskimez. Kip birleşmesi notu yalnızca tarayıcısında eski kip kaydı bulunan kişiye, bir kez görünür. Akış bitince
`mergen_rota_welcome_v3` yazılır, eski kip kayıtları silinir. Tarayıcı depolaması kapalıysa akış açılmaz.

Sağ alttaki yedigenin yalnızca bir çeyreği görünür ve yeri değişmez. Her adım bir hat daha çizer; hareketi azaltma
tercihinde hatlar çizilmiş hâlde gelir.

## Kenar çubuğu görünüm kontrolleri

Ayarlar, Kullanım Rehberi, Sistem Yönetimi (yetkilide), tema ve oturum kapatma, kenar çubuğunun altındaki kullanıcı adına basınca açılan **hesap
menüsündedir** (`SidebarUserPanel`); üst çubuk bunları yinelemez. Raptiye menünün dışında, adın yanındadır.

Menünün altında verilerin son başarılı güncellenme zamanı okunur ("Son güncelleme 12:14", önceki günde gün ile birlikte).
Üst çubukta yenileme düğmesi yoktur: veriler açık sekmede dakikada bir kendiliğinden yenilenir.

Kenar çubuğu ilk kullanımda **sabitlenmiş ve açık** başlar. Gereksiz çalışma
alanı başlıkları ve daraltma oku yoktur; proje seçicisi markanın hemen altında
yer alır. Alt raptiye sabitlemeyi kaldırınca ana sütun 72 piksele iner.
Fare üzerine geldiğinde veya klavyeyle gezinirken geçici olarak açılır.
Fare görünen çubuğun dışına çıktığında gezinme düğmesinde kalan odak çubuğu
açık tutmaz. Klavye odağı içerideyken açık kalır; dışarı çıktığında kapanır.
Yeniden sabitleme açık durumu korur. Tercih `mergen_rota_sidebar_v1` anahtarıyla
saklanır; azaltılmış hareket tercihinde geçiş animasyonları kapatılır.

Görev penceresindeki **Görevi tanımlayan** satırı fotoğrafı, adı ve oluşturma
tarihini yerel saat/dakika ile gösterir. Yeni görevde taslağın zamanı, kayıttan
sonra kalıcı `createdAt` kullanılır. Dar ekranlarda tarih ayrı satıra geçer.
Her iki görev düzenleyicisinde Kaydet düğmesi kayıt simgesi taşır; işlem
sürerken simgenin yerini mevcut bekleme göstergesi alır.

## Kanban

Pano, Liste ile aynı `TaskOrganizationFilterControls` ve `useTaskOrganizationFilter` bileşenlerini kullanır. Arama,
kurumsal seçim ve sorumlu süzgeci birlikte uygulanır; yalnızca görünür görevler sütunlara ve sayılara girer. Kurumsal
seçim Liste ile paylaşılır, arama sayfaya özeldir. **Filtreleri temizle** hepsini sıfırlar ve ek sunucu isteği başlatmaz.
Sorumlu seçenekleri o anda süzülmüş görevlerden türetilir ve **Sicil** ile eşleşir.

| Düzen | Ne gösterir |
| --- | --- |
| Pano (varsayılan) | Kayıttaki üç durum: Yapılacak, Devam ediyor, Tamamlandı. |
| Akış | Planlandı, Öncül bekliyor, Hazır, Devam ediyor, Son aşama, Tamamlandı. Kulvar, kişi başına devam eden iş sınırı ve açık sütunlar araç çubuğundaki **Görünüm** düğmesinden seçilir. |
| Renkli | Pano düzeninin sütunu ve kartı durum rengiyle ayrılmış hâli. |

Akış'ta Hazır, bugünkü çalışma durumunu gösterir. FS için öncülün tamamlanması, SS için başlaması ve ilgili gerçekleşen tarihten itibaren gecikme koşulunun sağlanması gerekir. Negatif gecikme CPM planında örtüşmeye izin verse de gerçekleşmemiş bir olayı doğrulamaz. Görünmeyen başlangıç öncülü veya bilinmeyen gerçekleşme tarihi bekleme nedenidir. FF ve SF bitişi sınırlar.

Akış'ın ek sütunları kayda yazılmaz. `kanbanStages.js` bunları planlanan başlangıç, öncül görevler ve ilerlemeden okur;
saklanan durum yine `todo`, `in_progress` veya `done` olur. Sütuna bırakılan görev o sütunun `status` değerini alır.
Yapılacak grubundaki sütunlar arasında taşıma yapılmaz: işin hangisinde duracağını tarihi ve öncülü belirler.

- Tamamlandı'ya veya Yapılacak'a taşıma, görev penceresiyle aynı kayıt yolunu ve aynı kuralları kullanır (bkz. *Görev
  yaşam döngüsü ve kaydırma*). Kayıt reddedilirse kart gerçek sütununa döner ve sunucunun iletisi gösterilir.
- Sürüklemenin klavye ve dokunma karşılığı kartın menüsüdür. Yetki yoksa sürükleme başlamaz ve nedeni yazılır; menüdeki satırlar da aynı nedenle kapalıdır.
- Sütun başlığındaki düğme termine göre sıralar; yön sütun başınadır. Tarihi olmayan görev her iki yönde en alttadır.
  Tamamlandı sütunu en son bitenden başlar.
- Sütunlar otuz kartla açılır, kaydırdıkça uzar; başlıktaki sayı her zaman bütün görevleri sayar.
- Bekleyen sürükleme sırasında kart süzgeçle gizlenirse durum değişmez.

## Kayıt göstergeleri

Görev tanımı ve düzenlemesi veritabanına yazılırken birkaç saniye sürebilir.
`src/components/Loader.jsx` göstergeleri tek yerde toplar ve hepsi aynı
hareket dilini kullanır; `reduce-motion` tercihinde animasyonlar CSS tarafında
yavaşlar:

- `Spinner` — düğme ve durum satırlarındaki dönen halka,
- `ButtonSpinner` — kayıt sürerken düğmenin simgesinin yerini alır.

Kullanıldığı yerler: yeni görev penceresi ve görev çekmecesinin kayıt düğmeleri, dışa aktarma menüsü ve sağ alttaki
kalıcılaştırma şeridi (`Kaydediliyor…` + ilerleme süpürmesi).

## Görev tablosu · çapraz sütun süzgeçleri

**Liste** tablosunda bir sütuna süzgeç uygulandığında öteki sütunların
seçenek listesi de daralır: menüde yalnızca o an görünen satırlarda
bulunan değerler kalır (`src/features/tasks/taskTableFacets.js`). Seçenekler
süzülmemiş kümeden üretildiğinde kullanıcı, sonucu kesinlikle boş olan bir
değeri seçebiliyordu — örneğin bir proje süzülüyken başka projenin sorumlusunu.

Bir sütunun **kendi** süzgeci, kendi seçenekleri hesaplanırken yok sayılır;
aksi hâlde seçili değerin dışındaki her seçenek listeden düşer ve ikinci bir
değer eklenemezdi. Seçili değerler ayrıca listede tutulur: otomatik yenileme ya
da kurumsal seçim satırları kaldırdığında kullanıcı o değeri işaretten
çıkarabilmelidir. Satır süzmesi ile faset hesabı **aynı yüklemi** kullanır
(`taskTableMatches`), böylece iki kopya arasında kural farkı oluşmaz.

## Görev tablosu · büyük yazı tipinde yerleşim

Yazı ölçeği gövdeye `zoom` uygular; görünüm alanı CSS pikseli cinsinden küçülür
ve 12 sütunlu tablo yatay kaydırmaya girer. Önceden en sağdaki **posta** ve
**silme** düğmeleri görüş dışında kalıyor, tarih ve sorumlu sütunları ise
gereğinden geniş duruyordu. Üç kural bunu düzeltir:

1. Sütun alt sınırları içeriğe göre daraltıldı (tarihler 130 → 96 piksel,
   sorumlu 150 → 96, öncelik 100 → 86); tablonun doğal genişliği ~1540
   pikselden ~1230 piksele indi.
2. Eylem sütunu **sağa yapışıktır** (`position: sticky; right: 0`); tablo
   kaydırılsa da posta ve silme düğmeleri her zaman erişilebilir kalır.
3. Kapsayıcı daraldığında sıra numarası sütunu düşer ve hücre boşluğu azalır.
   Ölçüt **kapsayıcı sorgusudur** (`@container`), ortam sorgusu değil: `zoom`
   pencere boyutunu değiştirmediği için `@media` bu daralmayı göremez.

Başlıklar sarmalanmaz; uzun metin yalnızca gövde hücrelerinde sarılır.

## Gantt

Üç düzeni vardır; seçim Yapı ile ortaktır. **Çizelge** görev adı ile zaman alanını, **Cetvel** her satırda tarih ve
sorumlu bilgisini, **Odak** seçili işin ayrıntısını altta gösterir.

- Araç çubuğunda arama, Tümü/Açık/Kritik, düzen, Bugün ve ölçek (Yıl, Ay, Dar, Orta, Geniş) durur. Gruplama, açık
  düzey, çizgi katmanları, sütunlar, görüntü aralığı ve işaretlerin anlamı **Görünüm** panelindedir.
- Açılışta yalnız görev adı sütunu vardır. İsteyen kullanıcı on altı sütundan ekler; seçim tarayıcıda korunur. Her sütun
  Liste ile aynı süzgeç ve sıralama bileşenini kullanır, birden çok sütun ve koşul birlikte uygulanır.
- Boş alanı basılı tutup sürüklemek çizelgeyi iki yönde kaydırır. Çubuğu görünmeyen satırın kenarındaki tarih çubuğa
  götürür.
- İlk tıklama görevi seçer, seçili göreve tıklamak veya Enter görev penceresini açar. Sağ tık ve satır düğmesi aynı
  menüyü açar.

**Bugün** ince turuncu kesikli, **termin** ince noktalı çizgidir; geciken görevin gecikmesi kırmızı çizgiyle uzar.
Kilometre taşı her yerde aynı boyda elmastır. İpucu planı, termini, bolluğu, öncül ve ardıl sayısını ve sorumluları
fotoğraflarıyla gösterir. Yalnızca kısmen görülebilen projede kritik yol hesaplanmaz ve bunun nedeni yazılır.

### Tarihi sürükleyerek değiştirme

Tutamak yalnız seçili görevde ve kişi o tarihi yazabiliyorsa görünür. Sürüklemek kayıt yapmaz: yeni tarihler ve etkisi
küçük bir panelde yazılır, **Kaydet** görev penceresiyle aynı doğrulanmış yazma yolunu kullanır, Esc vazgeçer. Aynı
panele menüdeki **Tarihleri değiştir** ile klavyeden ulaşılır. Termin bu panelden değişmez; yazamayan kişi için menüde
**Termin değişikliği iste** vardır ve mevcut talep penceresini açar. Ardıl görevler kendiliğinden kaydırılmaz.

### Kritik yol ve bolluk

Hesap ortak zamanlama motorundadır; Gantt yalnızca sonucu gösterir. Kritik sayısı açık görevleri sayar;
**Kritik** süzgeci tamamlanan kritik görevleri de gösterir. Çözülemeyen döngü, eksik tarih veya yetki dışı bağımlılık varsa araç çubuğundaki **not** düğmesi hangi görevlerin
neden hesaba girmediğini yazar.

### Büyük projeler

Yalnızca ekrandaki satırlar çizilir; toplamlar, süzgeçler ve kritik yol her zaman bütün görevlerle hesaplanır. Liste
kısaltılmaz. Karar ve ölçümler: [yol haritası](BIRLESIK-DENEYIM-YOL-HARITASI.md#büyük-projeler).

## Eski tamamlanmış görevler

Bir yıldan önce bitmiş görevler en az 500 olduğunda açılışta yüklenmez. Bağımlılığı veya yinelemesi olan ve bitiş
tarihi bilinmeyen görevler her zaman yüklenir; kritik yol ve seriler eksik veriyle hesaplanmaz.

- Ana sayfa, Plan ve Ekip'te kaç görevin sayılara dahil olmadığı yazılır; **Yükle** hepsini getirir ve oturum
  boyunca yenilemeler de bütün görevlerle sürer.
- Raporlar, Projeler ve Yapı eski görevleri kendiliğinden yükler. Dışa aktarma, onlar gelmeden dosya üretmez.
- Hızlı arama, eski görevlerde de aramayı önerir. Bağlantıdan açılan eski görev önce yüklenir.

İstemci bunu `x-mergen-rota-finished-tasks: recent` başlığıyla ister; başlığı göndermeyen istemci bütün görevleri alır.
Yanıttaki `unloadedTasks`, yetkili projeler için ayrılan görev sayısını taşır.

## Tarih değişikliği talebi ve kilometre taşları

Talep penceresi yalnızca **sorduğu** alanları gönderir; sunucu eksik alanları
kilitli görev satırından tamamlar. Gizli alanlar da taşınsaydı, pencere açıkken
planı başkası değiştirdiğinde öneri panelin eski değerlerini kalıcılaştırır ve
kabul, kullanıcının hiç istemediği bir geri alma yazardı.

**Kilometre taşı**, görev panelindeki *Güncel plan* kartında bir anahtarla
tanımlanır (tam proje yetkisi gerekir). Açıldığında görev sıfır süreli tek bir
güne indirgenir: planlanan bitiş başlangıcı izler, süre sıfırlanır ve alan
"Kilometre taşı tarihi" olarak adlandırılır. Gantt bu görevi çubuk yerine
elmasla çizer.

## Sütun süzgeçlerinde canlı arama

Çoklu (`multi`) ve tekli (`single`) sütun süzgeçleri, seçenek sayısı
`OPTION_SEARCH_THRESHOLD` değerini (7) aştığında listenin üstünde bir arama
alanı gösterir. Görevler sayfasındaki **Proje**, **Sorumlu**, **Etiket**,
**Durum**, **Öncelik**; Ekip sayfasındaki kırılım süzgeçleri ve Gantt
sayfasındaki **Sorumlu** süzgeci aynı bileşeni kullandığı için davranış her
yerde aynıdır.

Eşleştirme kuralı `src/components/columnFilterSearch.js` içinde saf bir işlev
olarak yaşar ve seçeneğin etiketi, değeri, açıklaması ve `keywords` alanı
üzerinde çalışır. Kişi süzgeçleri sicil, kullanıcı adı, unvan ve birimi;
proje süzgeci proje kodu ve türünü anahtar sözcük olarak taşır — binlerce
kayıtlık bir dizinde ad tek başına yeterli bir arama anahtarı değildir.

Karşılaştırma **iki katlamayla** yapılır. Türkçe katlama insan adları için
doğrudur: `toLowerCase()` "İ/ı" ayrımı yüzünden kurumsal adlarda yanlış sonuç
verir. Ancak aynı yardımcı proje kodu, Sicil ve kullanıcı adı gibi ASCII
tanımlayıcıları da arar; `MIR` kodu Türkçe katlamada `mır` olur ve kullanıcı
`mir` yazdığında hiç eşleşmezdi. Bu yüzden her iki katlama da denenir.

Süzgeç **değeri** görünen ad değil, kararlı kimliktir (proje kimliği, Sicil).
Ada göre süzülseydi aynı ada sahip iki proje ya da iki çalışan tek seçenekte
birleşir; kullanıcı benzersiz kodu arayıp birini seçse bile sonuçta ikisi de
listelenirdi.

Tek seçimli süzgeçte **Enter**, arama tek bir seçeneğe indiyse onu uygular.
Genel `apply()` çağrısı aranan değeri değil, önceden seçili radyo değerini
uyguluyordu: kullanıcı arayıp Enter'a bastığında süzgeç eskisi gibi kalıyordu.

**Seçili değerler aramada elense bile listede kalır.** Aksi hâlde kullanıcı
arama yazdığında neyi seçtiğini göremez ve farkında olmadan seçimini
kaldırabilirdi.

## Uzun listeler için aranabilir seçim bileşeni

Proje, personel, iş dağılım düğümü ve öncül görev gibi binlerce kayda ulaşabilen tüm seçim noktaları `SearchableSelect` bileşenini kullanır. Bileşenin sözleşmesi:

- açılır panel **React portalı ile `document.body` altına** taşınır. Panel `position: fixed` ile tetikleyiciye göre konumlanır ve `computePopoverPlacement` (bkz. `src/components/searchableSelectPlacement.js`) tarafından görünüm alanı içinde tutulur; alt kenara sıkışan liste yukarı açılır, yan kenardan taşan liste içeri çekilir;
- panel gövdeye taşındığı için daraltılmış/geçici açılmış kenar çubuğunun boyutu ve `.sidebar > *` yığın bağlamı listeyi etkilemez. Daha önce liste kenar çubuğunun içinde kalıyor, gezinme bağlantıları listenin üzerine boyanıyor ve liste arka planla karışmış görünüyordu;
- panel `--z-select-popover` katmanını kullanır. Bu katman kip pencerelerinin (`--z-modal`) üzerindedir; böylece bileşen bir kip pencere içinde de kullanılabilir;
- liste her zaman opak `--bg-elev` zeminine sahiptir;
- `allowClear` verildiğinde panelin üstünde bir **temizleme satırı** çıkar. Portföy/proje seçimi bu sayede geri alınabilir;
- klavye ile gezinme (`↑ ↓ Home End Enter Esc`) desteklenir ve etkin satır görünür alanda tutulur.

Yeni bir uzun liste eklenirken ham `<select>` kullanılmamalıdır. Ham `<select>` yalnızca sabit ve kısa numaralandırmalar (ilişki türü, gecikme birimi, ay/yıl) için uygundur.

## Proje oluşturma

Yeni proje, Projeler sayfasındaki `ProjectCreateDialog` penceresiyle oluşturulur; düğme oturumun `canCreateProjects`
yetkisi yoksa devre dışıdır. Yalnızca proje ve kök iş dağılım düğümü yazılır, görev üretilmez.

Etiket kataloğuna yazma, görev kaydından **bağımsız ikincil bir işlemdir**. Proje satırı yazılamıyorsa görev yine
oluşturulur ve kullanıcıya uyarı gösterilir; asıl işlem ikincil bir yazma yüzünden engellenmez.

## Geri dönüş yolları

Her seçim yapılabilen yüzeyin geri dönüş yolu bulunmalıdır:

| Yüzey | Geri dönüş |
| --- | --- |
| Kenar çubuğu · Aktif çalışma alanı | Açılır listedeki **Portföye dön (tüm projeler)** satırı ve seçicinin altındaki **Portföye dön** düğmesi |
| Projeler · proje sayfası | Başlıktaki **Projeler** bağlantısı listeye, **Gantt** ve **Yapı** düğmeleri aynı projenin planına götürür |

## Veri kipi anahtarı ve kaydetme bildirimi

Sağ alt köşe yalnızca **kaydetme bildirimine** (`.persistence-status`) aittir. Demo/Gerçek Sistem anahtarı **Ayarlar** sayfasındaki *Veri kaynağı* bölümünde yaşar (`DataModeIndicator variant="settings"`). Kenar çubuğu ve veri sınırı ekranı bu veri kaynağı anahtarını göstermez; kenar çubuğu çalışma alanı, arama, gezinme ve hesap menüsünü taşır.

Ayarlar sayfasına yalnızca uygulama kabuğu üzerinden ulaşıldığı için **ilk** veri yüklemesi başarısız olduğunda hata ekranı ayrıca bir **Demo kipine geç** çıkışı sunar (`DemoModeEscape`). Bu tek düğme olmadan Gerçek Sistem erişilemediğinde uygulama tamamen kilitlenirdi.

## Uygulama kabuğu yeniden yüklemede sökülmez

`AppDataBoundary` yükleme/hata perdesini **yalnızca ilk veri yüklemesinde** gösterir (`dataStatus === 'loading' && !hasLoadedOnce`). Daha önce her yeniden yükleme kabuğu söküyordu: proje oluşturduktan veya değişiklik kaydettikten sonra `AppShell` yeniden monte oluyor, açık sayfa ve karşılama ekranı tercihi sıfırlanıyor ve uygulama ilk kez açılmış gibi davranıyordu.

Veri zaten yüklüyken başarısız olan bir tazeleme kabuğu kapatmaz; kullanıcı son başarılı veriyle çalışmayı sürdürür ve kaydetme bildirimi alanında **Veriler yenilenemedi** uyarısı nedeni, ekrandaki verinin saati ve yeniden deneme düğmesiyle gösterilir.

Kendiliğinden yenilemede geçici bir hata kullanıcıyı bölmez; bir dakika sonra yeniden denenir. Oturum ve yetki kaybı hemen, veri on
beş dakikadır yenilenemiyorsa aynı uyarıyla bildirilir (`DATA_STALE_AFTER_MS`). Yenileme başarılı olunca uyarı kalkar. Dar ekranda
bildirim kenar rayının sağında durur ve açılan menünün altında kalır; hesap düğmesini örtmez.

## Projeler

Liste, projeleri türlerine göre kümeler ve tür başlığı kaydırılırken üstte kalır. Her satırda açık ve geciken iş, ilerleme,
plan aralığı, baz plana göre sapma ve sorumlu vardır; sütunlar süzülür ve sıralanır. **Cetvel** aynı bilgiyi düz tablo,
**Odak** seçili projeyi listenin yanında gösterir. Sayılar yalnızca kişinin görebildiği görevlerden hesaplanır.

Projenin sayfası üç sekmelidir: **Özet** sağlık ve ana dalları, **Ekip** kişi başına haftalık yükü, **Tanım** kimlik
alanlarını ve etiket kataloğunu taşır. Ekip sekmesi Ekip sayfasının yük haritasını kullanır; ayrı bir yük hesabı yoktur ve
rakam kapasite değil açık iş sayısıdır. Tanım'daki yazma yetkisi ve doğrulama değişmemiştir.

## Ekip sayfası · görünümler ve tanımsız direktörlük

Üç görünüm aynı süzgeç kümesini ve aynı yetkili kişileri kullanır. **Yük haritası** kişileri haftalara göre açık iş
yoğunluğuyla gösterir. **Kişi masası** seçilen kişinin işlerini ve sırasını yan yana açar. **Zengin tablo** kişi
başına bütün ölçüleri sıralanır ve süzülür sütunlarda verir. Atama yalnızca kullanıcının atama yetkisi olan görevlerde
ve mevcut kayıt yoluyla yapılır.

Kurumsal rehberde herkesin direktörlüğü tanımlı değildir; bir bölüm çalışanın yalnızca yöneticisi bilinir. Bu kişiler önceki sürümde hiçbir grupta görünmüyordu. Artık "Direktörlük tanımsız" süzgeç seçeneği olarak listelenir; süzgeç mantığı `src/domain/organization/organizationHierarchy.js` içindeki `matchesDirectorateFilter` işlevindedir.

Tablo sütunları Görevler sayfasıyla aynı süzgeç/sıralama bileşenini kullanır ve
kurumsal düzey süzgeçleri üstteki dizin açılır listeleriyle tek durumu paylaşır.
Ayrıntı: `docs/PROJE-PORTFOYU-VE-DIZINI.md`.

## Ekip · personel ayrıntı penceresi

Ekip tablosunda personel adı bir düğmedir; tıklandığında kişinin kurumsal
kimliğini, yük özetini, öncelik kırılımını ve **yakın görevlerinin tam
listesini** gösteren bir pencere açılır (`PersonDetailDialog`). Tablo satırı
yalnızca ilk iki görevi gösterebiliyordu.

Liste yalnızca **açık** görevleri taşır: kapanmış bir iş "yaklaşan" değildir.
Aciliyet tonlaması saf bir ilkedir (`upcomingTaskPolicy.js`) ve ayrıca sınanır;
hedef bitiş yoksa planlanan bitişe düşülür, ikisi de yoksa görev tarihsiz
sayılır — uydurma bir tarihle listeye sokulmaz. Pencere kimlikle açılır, bu
sayede süzgeç değişip satır listeden düştüğünde ekranda eski veri kalmaz.

## Kenar çubuğu kullanıcı bloğu

Kenar çubuğunun altındaki kullanıcı bloğu artık sabit bir örnek kişi değil,
**doğrulanmış oturum kullanıcısıdır** (`session.currentUser`):

- kurumsal fotoğraf, Sicil'den `<TABAN_URL>/<SICIL>.jpg` biçiminde üretilir;
  adres yoksa ya da görsel yüklenemezse baş harflere dönülür;
- ad satırının altında **Keycloak `department` beyanı** gösterilir; uydurma bir
  "rol" metni yoktur. Değer yoksa nötr `Departman bilgisi yok` yazılır;
- departman adları uzun olabildiği için satır tek satıra zorlanmaz: küçük yazı
  tipi, sıkı satır yüksekliği ve çok satıra sarma kullanılır, taşma engellenir.

Eski **Kullanım rehberi** kısayol düğmesi bu satırdan kaldırılmıştır; boşalan
yatay alan kimlik bloğuna verilmiştir. Rehber hesap menüsündedir. Tema ve Gerçek Sistem'de **Oturumu kapat** aynı bloktan açılan hesap
menüsündedir.

Avatar boyutları fotoğrafın okunabilir olması için ölçülü biçimde büyütülmüştür:
satır içi (`sm`) 26 px, tablo/kart (varsayılan) 32 px, kenar çubuğu (`lg`) 40 px.
Boyutlar `src/app/globals.css` içindeki `--avatar-size` değişkeniyle tek yerden
yönetilir.

## Bilgin

Bilgin'in güvenlik, akış ve model sözleşmesi [Yapay zekâ platformu](YAPAY-ZEKA-PLATFORMU.md) §18'dedir; burada yalnız
arayüz davranışı anlatılır.

### Sayfa ve dok

Bilgin tam sayfa ya da çalışılan sayfanın yanında **dok** olarak açılır. Yeri üst köşedeki düğmeden, Ayarlar'dan
(**Bilgin'in açıldığı yer**) değişir ve hatırlanır; varsayılan sayfadır. İkisi aynı bileşendir: yer değişince konuşma,
taslak, kaydırma ve süren yanıt korunur, istek yinelenmez.

- Sayfada çalışılan görünüm kapanmaz, gizlenir. Kenar çubuğundan bir sayfaya geçmek Bilgin'i bırakır ve görünüm kaldığı
  yerden döner; süren yanıt durmaz.
- Dok en az 1240 piksel genişliğindeki çalışma alanında içeriği daraltarak yanında durur (400–560 piksel), daha dar pencerede içeriğin
  üstünde açılır; klavye odağı altındaki bir denetime gelince kenara çekilir. Sayfalar arasında gezinirken açık kalır; Esc kapatır.
- 760 piksel ve altında Bilgin her zaman sayfadır.

### Bilgin görünüm tercihleri

Ayarlar › **Yapay zekâ** yedi görünüm tercihi ve bir anahtar sunar. İlk seçenek varsayılandır. Seçim yalnız sunumu değiştirir:
konuşma, istek, yetki ve doğrulama hepsinde aynıdır; konuşma ve süren yanıt seçim değişince korunur.

| Tercih | Seçenekler |
| --- | --- |
| Tam sayfa düzeni | **Konuşma masası**: geçmiş solda · **Kaynak yanında**: okunan yanıtın kaynakları sağda (Bilgin'e en az 1000 piksel kaldığında) · **Odak**: tek sütun, büyük okuma metni |
| Soru ve yanıt | **Zeminli soru**: okuma sütunu boyunca açık zemin · **Sağda soru** · **Kenarda soru**: soru yanıt okunurken solda durur; 820 pikselden dar yerde zeminli görünür |
| Konuşma içinde gezinme | **İleti şeridi** · **Soru dizini** · **Sabit soru satırı** |
| Yanıt hazırlanırken | **Adım izi** · **Tek satır** · **Dolan taş** |
| Sesle yazma penceresi | **Yazma alanında**: kayıt, yazma alanının yerinde açılır · **Ortada pencere** · **Sahne**: tam ekran |
| Sesin gösterimi | **Konuşma izi**: kaydın tamamı tek çizgide · **Dinleyen taş** · **Ses düzeyi** |
| Mikrofonun yeri | **Gönderin yanında** · **Gönderin yerinde**: alan boşken mikrofon, yazı varken gönder düğmesi · **Adıyla** |
| Sorularda fotoğrafım | Açık: soranın fotoğrafı, yoksa baş harfleri, sorunun solunda durur |

### Bilgin karşılaması

Taşın yedi yüzü yedi dönemi, üstündeki cümle aynı kayıtların özetini taşır. Sayılar tarayıcıda zaten yüklü olan yetkili
görevlerden çıkar: istek gönderilmez, model çağrılmaz. Yüze ya da örnek soruya basmak soruyu yazma alanına koyar ve
göndermez.

| Düzey | Nereden anlaşılır | Taş | Cümle ve sorular |
| --- | --- | --- | --- |
| Çalışan | Yönettiği personel yoktur | Önümüzdeki yedi gün, kendi teslimleri | Teslimleri ve gecikenleri |
| Ekip lideri | `birim_yonetici_sicil` | Yedi gün, ekibinin teslimleri | Geciken işler, kişilere göre dağılım |
| Müdür | `mudurluk_yonetici_sicil` | Yedi gün, müdürlüğünün teslimleri | Birim karşılaştırması, iş yükü |
| Direktör | `direktorluk_yonetici_sicil` | Yedi hafta, kilometre taşları | Geciken projeler ve kilometre taşları |
| Sektör başkanı | Unvanı tam olarak **Genel Müdür Yardımcısı ve Sektör Başkanı** | Yedi hafta, kilometre taşları | Müdürlük karşılaştırması, geciken projeler ve kilometre taşları |

- Kademe, İK kaydındaki yönetici sütunlarından kurulan `MR_V_ExecutiveScope.ScopeType` ile sunucuda belirlenir ve anlık görüntüde
  `managementLevels` olarak gelir. Birden çok kademe yöneten kişi en üstündekini görür. İK kaydında sektörün yönetici sütunu
  yoktur; bu yüzden sektör başkanı, rehberdeki `unvan` alanının **tam eşitliğiyle** tanınır.
- Düzey yalnız hangi özetin gösterileceğini seçer (`assistantWelcome.js · assistantLevel`): yetki vermez, veri açmaz,
  yanıtın kapsamına yine sunucu karar verir. Astı olmayan yönetici çalışan karşılamasını görür.
- Karşılama her açıldığında kurumsal yedigen çizilir, dönerken yüzleri dolar ve taşa dönüşür: Bilgin açılınca, yeni konuşmaya
  geçince. Tema, kaynak, geçmiş ve veri değişimi açılışı yeniden oynatmaz. Hareketi azaltma tercihinde taş yerinde gelir.
- Ana sayfa odağı da dikkate alınır: **İşlerim** her düzeyde kişinin kendi işlerini, **Projeler** proje özetini gösterir.
- Yalnız kısmen görülebilen ya da geçmişi yüklenmemiş proje için hüküm verilmez; cümle "Kayıtları tam olan … proje" der.
- Genel sohbet seçiliyken ya da Rota verisi kullanılamıyorken taş sayı taşımaz ve cümle Rota verisi iddia etmez.

### Geçmiş

Konuşmalar **Bugün**, **Dün**, **Son 7 gün** ve **Daha eski** olarak gruplanır. Sayfada soldaki sütundadır; sütun
kapatılabilir. Bilgin'e 880 pikselden az yer kaldığında aynı liste konuşmanın adından açılır. Başlıklarda arama yalnız
yüklenmiş başlıklarda ve tarayıcıda yapılır. Silme satırın üzerine gelince ya da odakla belirir ve yerinde onay ister.

Satırda yalnız başlık yazar. Aynı adı taşıyan konuşmalar zamanlarıyla ayrılır: zaman başlığın altında, kendi satırındadır ve gün
grubunun söylediğini yinelemez ("14:32", "Çarşamba 14:32", "12 Kasım 14:32").

### Konuşma içinde gezinme

Üç soruyu geçen konuşmada, ekrandaki sorular arasında gezilir. Liste, arama ve klavye üç görünümde aynıdır; istek gitmez, model
çağrılmaz. Sorular sırayla değil kalıcı anahtarlarıyla bilinir.

- **İleti şeridi** sağ kenarda her soruya bir çizgi koyar; okunan sorununki uzundur. Çizgiye basmak o soruya götürür, üzerine gelmek
  ya da Enter listeyi açar. **Soru dizini** başlıkta "Soru 4 / 9" yazar. **Sabit soru satırı** okunan soruyu üstte tutar; soru
  ekrandayken yalnız yerini söyler.
- Listede aranır (Türkçe büyük-küçük harf ayrılmaz), okunan soru işaretlidir. Esc yalnız listeyi kapatır.
- Alt+↑ okunan sorunun başına, oradan bir öncekine; Alt+↓ sonrakine, son sorudan en yeni iletiye gider. Yazılmakta olan metinde
  bu tuşlar metnindir.
- Bir soruya gitmek izlemeyi durdurur: süren yanıt okuru geri çekmez. Sağ alttaki ok en yeni iletiye döndürür.

Tam sayfada geçmiş sütunu en az 880 px, kaynak sütunu en az 1000 px Bilgin alanında açılır.
Dar yerde geçmiş başlıktan, kaynaklar yanıtın içinden açılır. Odak düzeni geçmişi başlıkta tutar.

### Yazma alanı

Enter gönderir, Shift+Enter satır ekler. Bilgi kaynağı (Rota verisi, Genel sohbet), yalnız o ileti için geçerli **Notlar ve iletiler** onayı ve
**Derin düşünme** tek etiketin menüsündedir; etiket seçimi yazar. Menüde yalnız o anda kullanılabilen seçenekler bulunur.
Karakter sayacı sınıra yaklaşınca görünür. Taslak yer, tema ve sayfa değişiminde ve gönderim hatasında korunur.

### Sesle yazma

Yazma alanındaki mikrofon konuşmayı metne çevirir. **Metin hiçbir zaman kendiliğinden gönderilmez**: yazma alanına eklenir, kullanıcı
okur, düzeltir ve gönderir. Mikrofon yalnız model kaydında konuşmayı yazıya çeviren bir model varsa görünür; Demo Kipi'nde görünmez.

| Durum | Kullanıcının gördüğü | Çıkış |
| --- | --- | --- |
| İzin | "Mikrofon izni bekleniyor" | **Vazgeç** |
| Kayıt | "Dinliyorum", geçen süre ve gerçek ses düzeyinin çizimi; son 20 saniyede kalan süre | **Bitir**, **Vazgeç**; 2 dakikada kendiliğinden biter |
| Çeviri | "Yazıya çevriliyor" ve seçili çizimin bekleme hareketi | **Vazgeç** isteği sunucuda da keser |
| Tamam | "Metin eklendi"; pencere kapanır, imleç eklenen metnin sonundadır | — |
| Hata | Ne olduğu ve ne yapılabileceği | **Yeniden dene**, geçici bir gönderim hatasında duran kaydı yeniden gönderir; kayıt alınamadıysa ya da konuşma duyulmadıysa mikrofonu yeniden açar. Yetki ya da boyut sınırı gibi kalıcı hatada düğme yoktur. **Kapat** taslağa döner |

- Metin imlecin olduğu yere girer; yeniden açılan taslakta imleç sondadır. Kayıt sürerken taslak değiştiyse metin sona eklenir. Seçili metin dahil taslaktan hiçbir şey silinmez, gerekirse
  araya boşluk konur; imlecin önündeki yazıya bitişik virgül ya da nokta yeni metne de bitişik kalır. Vazgeçince ve hatada taslak olduğu gibi kalır. Tarayıcının **geri al** komutu eklenen metni geri almaz.
- Sesle yazma açıkken alanda yazı varsa gönderin yanında bir silgi vardır: **Yazıyı temizle**. Yazma alanının tümünü boşaltır; elle
  yazılan da gider. Yanlışlıkla basan kullanıcı tarayıcının geri al komutuyla (Ctrl+Z) yazısını geri getirir. Geri alma yalnız o
  konuşma açık kaldığı sürece geçerlidir: başka konuşmaya geçince, Bilgin'i kapatınca ya da sayfa yenilenince silinen yazı geri gelmez.
- Kayıt sırasında ses gelmiyorsa, kısıksa ya da çok yüksekse pencere bunu yazar: "Sesiniz duyulmuyor", "Sesiniz kısık geliyor".
  Hiç konuşulmadıysa 2,5 saniye, konuştuktan sonra 10 saniye sessizlikte uyarır; tıklama sesi konuşma sayılmaz.
- Esc ve **Vazgeç** kaydı siler. Sayfadan ayrılmak, Bilgin'i kapatmak ve sekmeyi kapatmak mikrofonu hemen bırakır.
- Baştaki ve sondaki sessizlik gönderilmez. Kayıt sessizse ya da yalnız çok kısa bir ses varsa istek gitmez: "Konuşma duyulmadı". Süzgeç
  ses düzeyine bakar, konuşmayı tanımaz: yeterince yüksek bir arka plan gürültüsü gönderilir ve modele uydurma metin yazdırabilir.
- Aynı anda tek kayıt ve tek çeviri vardır. Aynı kullanıcının ikinci sekmesindeki çeviri "yoğun" yanıtı alır; kaydı silinmez, yeniden denenir.
- Tarayıcı mikrofonu yalnız HTTPS ya da `localhost` adresinde açar. Düz HTTP'de pencere bunu söyler; kayıt başlamaz.
- Özel adlar, görev kodları ve kısaltmalar yanlış yazılabilir; bu yüzden metin her zaman önce yazma alanına gelir.

### Yanıt, kaynak ve grafik

- Yanıtın altındaki tek satır dayanağı, veri zamanını, kaynak sayısını ve kopyalamayı taşır. **N kaynak** künye listesini
  açar; metindeki numara aynı künyeyi numaranın yanındaki kartta gösterir. Kart fareyle, klavyeyle ve dokunarak açılır,
  Esc ile yalnız kart kapanır; telefonda alttan açılan sayfadır.
- Kartta sunucunun güvenli künyesi bulunur: tür, veri zamanı, kapsam ve kısaltma notu, öne çıkan değerler. Kayıt içeriği,
  sorgu ve araç adı gösterilmez.
- Yanıt beklenirken sunucunun bildirdiği evre ve uzayan beklemede geçen süre yazar. Yüzde, tahmini süre ve düşünme metni
  gösterilmez. **Adım izi** geride kalan adımları altında biriktirir; yanıt gelince adımlar künyede "3 adım, 12 sn" düğmesine
  toplanır. Birlikte okunan verilerin adımları okuma bitince yazılır. Adımlar kaydedilmez: geçmişten açılan yanıtta görünmez.
- Kişi olduğu doğrulanan tablo, sıralı liste ve grafik satırlarında fotoğraf gösterilebilir. Ad taşıyan kanıt kartları baş harf kullanır. Fotoğraf tarayıcıda yüklü yetkili rehberden bulunur.
  Kişi kesin değilse (adaş, rehberde olmayan, birimi uymayan, rehber dışını da adlandırabilen kaynak) kimsenin yüzü gösterilmez.
- Yeni yanıt gelirken görünüm kendiliğinden sona iner. Okur yukarı yöneldiyse (tekerlek, dokunma, klavye) ya da konuşmadaki bir denetimi kullandıysa
  yerinde kalır; **En yeni iletiye dön** oku, sona dönmek ya da yeni soru izlemeyi sürdürür (`useConversationFollow`).
- Genel sohbet metni harf harf akar. Rota verisi yanıtı doğrulandıktan sonra bütün gelir ve bölüm bölüm yerleşir; doğrulanmamış
  metin gösterilmez.
- Yarım kalan yanıtta yazılan bölüm korunur, altında ne olduğu ve **Yeniden dene** yazar. **Durdur**'dan sonra bu düğme beklemeden
  gelir; sunucuda kayıtlı yanıt varsa arkada okunur ve yerine konur. Kopan bağlantıda düğme, sonuç sunucudan okununca belirir.
- Doğrulanamayan yanıtta neden bir kez, yanıtın kendi metninde yazar; künyede ve belgede yinelenmez.
- Bir konuşma 50 soruda dolar: yazma alanının üstünde bunun nedeni ve **Yeni konuşma** yazar. Dolan konuşma geçmişte kalır.
- Grafiklerin tablosu istenince açılır; değerler grafikte zaten yazılıysa ayrı tablo sunulmaz. Aynı ad ve sayıları gösteren grafik
  çizildiyse sıralı liste ayrıca çubuk çizmez, düz yazı kalır.
- Doğrulanmış tablonun üstündeki seçim, aynı satırları çubuk, sütun, çizgi, nokta, ısı, takvim ya da süre olarak çizer. Görünüm
  tarayıcıda tablonun kendi hücrelerinden kurulur: istek gönderilmez, model çağrılmaz. Yalnız verinin taşıdığı görünümler
  sunulur; en çok 24 satır çizilir ve tablo her zaman altında durur.

### Konuşmayı dışa aktarma

Konuşmanın başlığındaki indirme düğmesi, ekrandaki konuşmayı **Word belgesi** ya da **PDF** olarak verir. Tamamlanmış yanıt yoksa
düğme görünmez.

- Yanıt hazırlanırken de kullanılır: belgeye o ana kadar kesinleşen turlar girer. Süren ya da sonucu sunucudan kontrol edilen son tur
  sorusuyla birlikte dışarıda kalır; bunu hem pencere hem belgenin kendisi yazar. İndirme başladıktan sonra gelen yanıt belgeyi
  değiştirmez.
- Belge yalnız ekranda zaten bulunan iletilerden, tarayıcıda kurulur; veri isteği gitmez, yeni kayıt okunmaz.
- Word'de başlık, tarih, sorular, yanıtlar, tablolar ve kaynak künyeleri biçimlidir. Grafikler Word'de **değer tablosu** olarak
  yazılır.
- PDF, tarayıcının yazdırma penceresiyle alınır; grafikler çizimiyle, açık temada basılır. Tablolar seçilen görünümle değil,
  varsayılan görünümleriyle çıkar. Kâğıtta kişiler baş harfleriyle basılır.
- Sayfa sonunda soru yanıtından, tablo onu tanıtan cümleden, kaynak satırı kaynaklarından ayrılmaz. Kısa tablo ve grafik bölünmez;
  sayfayı dolduran tablo bölünür ki yarım boş sayfa kalmasın.
- Belgenin başında, yanıtların hazırlandıkları andaki görüntüleme yetkisine göre verildiği ve paylaşmadan önce alıcının yetkili
  olduğundan emin olunması gerektiği yazar.

## Yapı · iş dağılım ağacı

Düzen seçimi Gantt ile ortaktır. **Çizelge** her düğümün görev sayısını, gecikmesini, ilerlemesini ve plan aralığını tek
satırda; **Cetvel** bütün sütunları; **Odak** solda ağacı, sağda seçili düğümün görevlerini gösterir. Rakamlar alt
düğümlerin toplamıdır. **Düzey** basamağı ağacı düzey düzey açar, arama yalnız eşleşen dalları bırakır.

### Sürükle-bırak hiyerarşi düzenleme

Düzenlenebilir projelerde satırlar sürüklenebilir. İmlecin satır içindeki dikey
konumu bırakma niyetini belirler: üst/alt kenar şeridi (%28) kardeş sırası,
orta bölge alt düğüm yapar. Kural ihlali olan bir bırakma kırmızı vurgu ve
gerekçe ipucuyla gösterilir, uygulanmaz. Kapalı bir düğümün üzerinde kısa süre
beklemek alt ağacı kendiliğinden açar.

Kural mantığı görünümden ayrıdır (`src/features/wbs/wbsDragPolicy.js`) ve tek başına sınanır. Kendi altına taşıma,
kökü taşıma ve başka projeye bırakma burada reddedilir; sunucu aynı kuralları yeniden denetler.

Üst düğümü değiştiren her taşıma önce sorar: yeni kod, sıra ve birlikte taşınan görev sayısı yazılır. Aynı dal içinde
sıra değiştirmek doğrudan kaydedilir. Kod ve sıra tek işlemde (`wbs/move`) yazılır.

| Tuş | İşlem |
| --- | --- |
| Insert, F2, Delete | Alt düğüm ekle, yeniden adlandır, sil |
| Alt+Shift+↑ / ↓ | Kardeşleri arasında sırasını değiştir |
| Alt+Shift+→ / ← | Bir alt / bir üst dala taşı (sorarak) |
| Boşluk, ← / → | Dalı aç veya kapat |

Görevi veya alt düğümü olan dal silinmez; neden silinemediği yazılır. Dalın görevleri başka bir düğüme menüdeki
**Görevlerini taşı** ile alınır. Ağacın açık düğümleri ve seçimi yalnızca proje değiştiğinde sıfırlanır.

## Vurgu rengi adları

Ayarlar sayfasındaki vurgu rengi kataloğu Türkçedir. `Amber` yerine proje renk kataloğuyla aynı sözcük olan `Kehribar` kullanılır.

## Kurumsal iş dağılım ağacı salt okunurdur

Gerçek Sistem kipinde kurumsal projelerin ağacı düzenleme eylemi göstermez, satırlar sürüklenemez ve araç çubuğunda **CN43N kaynağından** yazar. Sunucu da bu ağaca yazmayı `FORBIDDEN` ile reddeder. Satırlarda kaynaktan gelen seviye, PYP kodu, eleman türü ve durum bilgisi gösterilir. Görevleri bu düğümlere atamak ve düğümler arasında taşımak yine mümkündür; görev-WBS bağı MERGEN Rota verisidir. Demo kipinde kurumsal kaynak bulunmadığı için örnek projelerin ağacı düzenlenebilir kalır.

Kaydetme bildirimi artık sabit "Kaydetme hatası" metni yerine sunucunun gerçek iletisini, hata kodunu ve varsa alan/yol bilgisini gösterir. Sürüm/eşzamanlılık hatalarında (`CONFLICT`, `UPSERT_CREATE_COLLISION`, `UPSERT_TARGET_MISSING`) **Verileri yeniden yükle** eylemi sunulur.

## Windows VM üzerindeki `npm run build` uyarıları

### React Hook bağımlılık uyarısı

Önceki sürümde `AppShell.jsx` içindeki bir `useEffect` bağımlılık listesi bütün `workspace` nesnesini dolaylı olarak kullanıyordu. Bu nedenle ESLint şu uyarıyı üretebiliyordu:

```text
React Hook useEffect has a missing dependency: 'workspace'.
```

Bu bir derleme hatası değildi; üretim build'i tamamlanabiliyordu. Bununla birlikte ileride kapanış (closure) kaynaklı beklenmeyen davranışlara yol açmaması için düzeltilmiştir. Effect artık yalnızca kullandığı `workspaceMode` ve `selectWorkspace` değerlerini açık bağımlılık olarak izler.

### `npm warn Unknown user config "distrurl"`

Bu uyarı uygulama kaynak kodundan değil, komutu çalıştıran Windows kullanıcısının npm kullanıcı yapılandırmasından kaynaklanır. Mevcut npm sürümünde build'i engellemez; ancak npm'in sonraki ana sürümünde bu bilinmeyen ayarın desteklenmeyeceği bildirilmektedir.

Yapılandırmayı görmek için:

```bash
npm config get userconfig
npm config list
```

Yanlış yazılmış ayar gerçekten `distrurl` ise kaldırmak için:

```bash
npm config delete distrurl
```

Kurum içi npm registry/proxy yapılandırması kullanılıyorsa ayarı silmeden önce sistem yöneticisinin beklenen ayar adını doğrulaması gerekir.

### `deprecated` paket bildirimleri

`npm install` sırasında görülen `deprecated` satırları da tek başına build hatası değildir. Bunlar doğrudan veya geçişli bağımlılıkların eski sürümlerine ilişkin bildirimlerdir. Uygulamanın çalışan sürümünü bozma riski nedeniyle, paket güncellemeleri bu arayüz düzeltmesinden ayrı bir bakım çalışmasında `npm test` ve `npm run build` ile doğrulanarak yapılmalıdır.

## Stil sahipliği

Yeni görev penceresi `task-editor.css`, görev penceresi `task-window.css`, karşılama, günün özeti ve açılış perdesi `stage.css`, Ekip `team.css`, Talepler `requests.css` içinde sahiplenilir. Üst çubuk `shell.css`, ana sayfa ızgarası `dashboard.css`, bileşenler `widgets.css`, Gantt ve Yapı `plan.css`, Projeler `project.css`, Kanban `kanban.css`, Takvim `calendar.css` tarafından yönetilir. Yerel bir görsel sorun için yeni bir genel `fixes` veya `polish` katmanı eklenmemelidir; ilgili yetkili stil sahibi düzeltilmelidir. Ayrıntılar için `ARAYUZ-BICIMLENDIRME-MIMARISI.md` dosyasına bakın.

## Proje seçimi ve Takvim

Takvim bir ayı ekrana sığdırır. **Termin** işi termin gününe yazar, **Plan** çok günlük işi günler boyunca kesintisiz
çizgi olarak gösterir, **Renkli** projeyi renkle ayırır. Günün bütün işleri gün numarasına veya "+n" yazısına tıklanınca
açılan pencerededir; hiçbir iş sayıya girmeden gizlenmez. Tatil adı gün kutusunda yazar.

Araç çubuğunda Liste ile aynı **Direktörlük → Müdürlük → Birim** seçicileri bulunur ve seçim Liste, Kanban ve Takvim
arasında korunur. Dar ekranda seçiciler ortak **Kurumsal filtre** menüsünde toplanır; telefonda işler günün altında
çizgiye iner, dokununca günün listesi açılır.

Birim yöneticisi dahil atama yetkisi bulunan görev oluşturucusu, kendi kurumsal görevinde kapsamındaki sorumluları ekleyip çıkarabilir. Görev silme kaynak projede FULL yetki gerektirir; kısmi görüntünün gizlediği bağımlılık veya yineleme ilişkileri için istemciden uzlaştırma kimliği istenmez. Liste, yeni görev penceresi ve çekmece aynı yetki kararını kullanır. Sorumlu değişikliği görevde en az bir kapsam içi sorumlu bırakmalıdır. Etiket, başlık ve tarih düzenlemeleri aynı görev kaydetme akışından geçer; başka bir kullanıcının güncel sürümü eski bir kayıtla ezilmez.

Kenar çubuğundaki aranabilir proje/portföy seçimini bütün Plan görünümleri izler; görünüm değişimi seçimi sıfırlamaz. **Tamamlanan ve kapatılanları göster** tercihi kenar çubuğundan **Ayarlar → Çalışma alanı** kartına taşınmıştır ve diğer görünüm tercihleriyle saklanır. Bu tercih seçicinin proje listesini etkiler; görev veya proje erişimini genişletmez.

Kenar çubuğu genişliği ile etiketlerin görünürlüğü yumuşak geçiş yapar. Hareketi azalt tercihi bu geçişleri kapatır.

## Görev penceresinde açık kayıt

Yeni veya mevcut görevde yapılan değişiklikler **Kaydet** seçilene kadar yerel taslakta kalır. Sorumlu, başlık, kısa açıklama/etiket, not, tarih, durum, öncelik, ilerleme, proje/WBS, bağımlılık ve tekrar alanları yazarken, odak kaybında veya pencere kapatılırken sunucuya gönderilmez. Kapatma ve arka plana tıklama taslağı bırakır. Boş başlık kaydı engeller; pencere yine kapatılabilir.

Kaydet, görev ve değişen ardıl bağlantılarını tek değişiklik kümesinde gönderir. Kayıt sürerken alanlar ve tekrar tıklama kilitlenir. Başarılı sonuçtan sonra pencere kapanır; hata taslağı açık tutar. Yeni yetkili anlık görüntü geldiğinde düzenlenen değerler korunur; eski sürüm güncel kaydı ezemez. Etiket kataloğuna ekleme yetkisi varsa yeni etiket aynı işlemde kataloğa eklenir. Başlık ve not için ayrı istek, kapanışta ek birleştirme gecikmesi ve değişmeyen sorumluların tekrar yazılması yoktur.

Sorumlu seçimi ve yazma `assigneeIds`/Sicil ile yapılır; adlar yalnızca gösterim içindir. Aynı adlı çalışanlar sicilleriyle ayrı ayrı seçilebilir, çıkarılabilir ve yeniden yüklenebilir. Yöneticiye ait manuel projeler ve yeni serbest proje formu da kurumsal atama kapsamıyla sınırlıdır; sistem yöneticisi istisnası korunur.

Tarih talebi ayrıntısındaki **Görevi aç**, görev kimliğini çözer ve gerekirse yetkili veriyi yeniler. Farklı proje çalışma alanındaki göreve geçerken proje bağlamı da güncellenir. Silinmiş veya erişimi kaldırılmış görev için açık bir hata gösterilir.

Yeni görev oluştururken de **Öncüller** ve **Ardıllar** tanımlanabilir. Ardılın türü/gecikmesi ve kaldırılması taslakta tutulur; Kaydet yeni görevle tüm bağlantıları aynı veritabanı işlemi içinde yazar. Kapatma bağlantıları da bırakır; döngü, farklı proje, yetki veya sürüm hatasında hiçbir kısmi kayıt oluşmaz. Proje seçimi değişirse önceki projeye ait bekleyen ardıl bağlantıları temizlenir. Bağımlılık düzenlemesi tam proje yetkisi gerektirir.

Bağımlılık seçeneklerinde görev adı baskındır; küçük ikinci satırda mevcut WBS kodu/adı ve plan başlangıç → bitiş tarihleri gösterilir. Eksik WBS/tarihler boş ayırıcı veya yer tutucu üretmez. Tarihler uygulamanın gösterim tercihini canlı izler; yıl bilgisi de korunur. Mevcut arama görev adı, WBS kodu/adı ve etiketi kapsar. FS/SS/FF/SF seçicisi 76 px genişliğindedir; dar ekranda mevcut dikey yerleşim korunur. Bağımlılık düzenleme yetkisi main ile aynıdır; normal/PARTIAL kullanıcılar yeni bağımlılık yönetimi yetkisi kazanmaz.

Kaydedilmemiş görev taslakları sekme kapatma/yenileme korumasına katılır. Demo/Gerçek Sistem geçişi açık taslak varken durur ve Kaydet veya kapatarak vazgeçme yönlendirmesi gösterir. Yerel taslak varken hatırlatma e-postası gönderilemez; önce Kaydet gerekir. Tekrar hazırlama ve ardıl düzenlemeleri de bu korumaya dahildir.

Taslakta proje değişince alan yetkileri birikmiş düzenlemeye göre yeniden hesaplanır. Kaydet, düzenlenen görevlerin önceki gecikmeli yazmalarını önce tamamlar; eski değerler yeni taslağın üzerine yazılmaz. Başarılı yerel yazmanın sürümü ilerletilir, gerçek dış sürüm çakışmaları reddedilir. FULL erişimi olan yöneticiler de son sorumluyu kaldıramaz; dar sorumlu oluşturma kapsamındaki kişi yalnızca kendisini seçebilir.

## Talepler ve bildirim önizlemesi

**Talepler** iki görünümlüdür. **Gelen kutusu** listeyi solda, seçilen talebin etkisini ve karar düğmelerini sağda gösterir; **Karar tablosu** aynı kayıtları sütunlarda karşılaştırır. Talebin görevde, ardıllarda ve sorumlunun yükünde yapacağı değişiklik karardan önce yazılır.

Gelenler, Gönderdiklerim, Geçmiş ve **Atama Koordinasyonu** sekmeleri iki görünümde de aynıdır; kurum dışı atama için ayrı bir kenar çubuğu sayfası açılmaz. Kalıcı geçmiş sunucuda sayfalanır; zil yalnızca sekiz önizleme ile okunmamış/bekleyen sayaçlarını taşır ve tarih talepleri, atama koordinasyonu ile atama bildirimlerini **tek listede** birleştirir — ikinci bir zil yoktur. Okuma veya görünenleri temizleme iş kaydını silmez; açık kararlar görünür kalır. Ayrıntılar ve dağıtım adımı: [Talepler ve bildirimler](TALEPLER-VE-BILDIRIMLER.md).

## Özet KPI ayrıntı penceresi

Toplam görev, Tamamlanan, Devam eden, Yapılacak ve Geciken kartlarının mevcut zengin açılır listeleri korunur. İçlerindeki **Tüm görevleri gör**, kartın aynı görev kümesiyle geniş bir pencere açar. Özet tarih aralığı ve çalışma alanı kapsamı korunur. Pencere görev/proje/sorumlu araması, proje ve Sicil temelli sorumlu seçimi, 100 kayıtlık sayfalama, başlık ve toplam/eşleşen sayısı içerir. Sütunlar [Ana sayfa](#ana-sayfa) bölümündedir. Görev başlığı mevcut paneli açar; panel kapatılınca liste ve süzgeçler geri gelir. Pencere kapanınca Özet yerinde kalır. Escape, Tab/Shift+Tab odak sınırı ve çağırana odak dönüşü desteklenir. Açık/koyu tema ve yazı ölçeği ortak tasarım değişkenlerini izler.

## Durum, etkin tarihler ve alt gezinme satırı

Durum süzgeci Ana sayfayla aynı `getStatus` sonucunu kullanır: `done` → Tamamlandı; bitmemiş ve hedefi geçmiş → Geciken; gecikmemiş `in_progress` → Devam ediyor; gecikmemiş `todo` → Yapılacak. Çoklu seçim bu ayrık kümelerin birleşimidir. Tarihi bugün olan görev gecikmiş sayılmaz.

Liste tablosunda **Başlangıç** = `actualStart || plannedStart`, **Bitiş** = `actualFinish || plannedFinish`. Sıralama ve tarih süzgeci hücreyle aynı etkin değeri kullanır; ham plan saklanmaya devam eder. Gerçekleşen tarihin yanında nötr renkli küçük ✓ vardır; erişilebilir açıklaması **Gerçekleşen başlangıç** veya **Gerçekleşen bitiş**tir. İşaret bir başarı veya görev tamamlanması iddiası taşımaz.

Tablonun altındaki tek satırda solda **✓ Gerçekleşen tarih · İşaretsiz tarih planlanandır**, sağda **İlk / Önceki / Sayfa n / N / Sonraki / Son** bulunur. İlk sayfada İlk/Önceki, son sayfada Sonraki/Son devre dışıdır. Tek sayfada da konum anlaşılır kalır; dar ekranlarda satır gerektiğinde sarılır.

## Karar Destek

**İzle** grubundadır ve herkese açıktır; Dengeleme yalnız atama yetkisi olan kişiye görünür. Üst şeritteki kapsam (İşlerim, Ekibim,
Tümü), kurumsal süzgeç ve öngörü süresi bütün sayfaya birlikte uygulanır. Üç düzen aynı soruları ve sayıları gösterir; düzen Ayarlar →
Düzen'den, Ufuk'un katmanları sayfanın içinden seçilir. Öteki sayfalardan gelen bağlantılar kapsamı ve soruyu taşır. Senaryolar yalnız
açık sayfada yaşar. **Devret**, tek bir işi var olan görev güncelleme yolundan aktarır. Yöntemler ve sınırlar
[Karar Destek](KARAR-DESTEK.md) belgesindedir.

## Yazarken imleç ve taslak eşitleme

Görev başlığı, Notlar ve diğer alanlar iki kez kopyalanan yerel durum yerine üst görev düzenleyicisinin aynı taslağından doğrudan çizilir. Her tuştan sonra etkiyle eski kontrollü değeri geri yazma yoktur; ortada yazma, seçim değiştirme, silme ve Türkçe karakterler normal alan davranışını izler. Taslak halen yalnızca **Kaydet** ile kalıcılaşır. Dışarıdan gelen görev, dokunulmayan alanları yeniler; yerel yamalar korunur ve başladıkları sürümle kaydedilir. Gerçek dış sürüm çakışması reddedilir.

### Raporlar

Raporlar iki sekmedir: **Çözümleme** ve **Görev Hareketleri**. Sekmelerin süzgeçleri bağımsızdır; sekme değiştirmek
seçimleri silmez. Süzgeçler sekmelerle aynı yapışkan şerittedir; Çözümleme'nin sayfa seçimi, hazır düzenleri ve
**Düzenle** düğmesi de bu sabit alandadır.

**Çözümleme**, Ana sayfa ile aynı bileşen motorunu kullanır (`WidgetPage`, `createWidgetCatalog`). Genel, Teslim, Risk
ve Projeler sayfalarının her biri için Sade, Varsayılan ve Ayrıntılı hazır düzen vardır. 24 bileşenlik katalog
`src/features/reports/reportCatalog.js` içindedir. **Düzenle** ile bileşen eklenir, taşınır, boyutlandırılır ve
kaldırılır. Düzen sayfa başına `reportLayout` tercihinde saklanır ve okunurken katalogla doğrulanır. Bileşen eklemek
yeni veri istemez.

Dönem ve kurumsal süzgeç bütün bileşenlerin önünde bir kez uygulanır; her bileşen aynı görev kümesini anlatır.
Başlıktaki tek cümle dönemin en önemli bulgusudur. Altındaki satır kapsamı ve hesaba girmeyen görevleri yazar.

| Durum | Gösterim |
| --- | --- |
| Değer sıfır | `0` |
| Paydası ya da gerekli tarihi olmayan ölçü | `—` ve nedeni |
| Bir bölümü hesaba girmeyen ölçü | Değer ve dışarıda kalan görev sayısı |
| Seçimde görev yok | Boş durum iletisi; grafik çizilmez |

**Ort. çevrim süresi**, gerçekleşen başlangıçtan gerçekleşen bitişe takvim günüdür (iki gün dahil). İki tarihi de
bilinmeyen ya da bitişi başlangıcından önce olan iş ortalamaya girmez. Yüzdeler `%20` biçiminde yazılır.

**Grafikler** Çizgi dilini kullanır: tek vurgu rengi, ince eksen, seri adları açıklamada. Karo bileşen biçiminde alan
dolgusu eklenir. Üzerine gelince ya da ok tuşlarıyla değer okunur; karttaki tablo düğmesi aynı veriyi süzülebilir
sütunlarla açar. Gösterge ve tablo değeri tıklanınca arkasındaki görevler listelenir.

**Görev Hareketleri** kimin hangi görünür görevde neyi değiştirdiğini gösterir. **Akış** (varsayılan) hareketleri güne
göre okutur; her satırda önceki ve yeni değer yazar. **Defter**, her değişen alana bir satır verir ve Ayarlar · Düzen'den
seçilir. Görev adı, görevin son bir yıldaki geçmişini ve termin
değişimini yandaki panelde açar; panelden görev penceresine geçilir. Süzgeç,
sayfalama ve yetki sunucudadır; Defter'in sütun süzgeçleri üstteki denetimlerle aynı sorguyu yazar.
Okunamayan ya da tarihi eksik bir sorguda hareket sayısı `—` yazılır; sıfır, yalnızca sunucunun yanıtıdır.
[Ayrıntılar](GOREV-HAREKET-RAPORU.md).

**Filtreleri Temizle** yalnızca etkin sekmenin süzgeci varsayılandan saptığında görünür ve o sekmenin dönem, kurumsal ve
alan seçimlerini varsayılana döndürür. Çalışma alanı ve yetki kümesi değişmez. Outlook menüsü etkin abonelik ile
gönderim/bekleme/hata durumlarını ayırır; ayrıntılı tek yönlü bağlantı açıklaması Yardım → Outlook'tadır.

### Yönetici Raporu

Stüdyo beş aşamada tek belge üzerinde çalışır: Yapılandır, Oluştur, Düzenle, İncele ve Onayla, İndir. Belge bütün
aşamalarda ortadadır; üstteki ince çizgi aşamayı, sağdaki panel o aşamanın denetimlerini taşır. **Belge** (varsayılan)
ayarları panel sekmelerinde tutar. **Atölye**, geniş ekranda anahat, kaynaklar ve panelin bölmelerini birlikte açar;
Ayarlar · Düzen'den seçilir.

- **Dönem**: yeni rapor **Bu hafta** ile açılır; Haftalık seçilince de o gelir. Süren haftada ölçüler veri anına kadardır
  ve kaynak notu bunu yazar. Süren hafta karşılaştırılmaz; bugünü içeren başka dönem seçilemez.
- **Oluşturma**: belge, sunucudan gelen gerçek evrelerle büyür. Yüzde ve kalan süre yazılmaz. Hata yapılandırmayı ve
  kaynakları korur.
- **Yazım modeli**: Hızlı, Dengeli (varsayılan) ya da Güçlü; ne kazandırdığı altında yazar, model adı yazmaz. Yalnız kurulumda
  açık olanlar görünür. Taslağın düzeltmeleri de aynı modelle yapılır.
- **Kayıtlar sonradan değişirse** taslak kapanmaz; yazım sürerken değişse de rapor tamamlanır. Belgenin üstünde ve yöntem
  notunun önünde, Word belgesinde de, verilerin hangi ana ait olduğu altı çizili yazar. Düzenleme, onay ve indirme sürer;
  **Yeniden oluştur** güncel verilerle yazar. Taslak yalnızca içindeki bir görev ya da proje kullanıcıya kapandığında, yönetim
  kadrosu değiştiğinde, ek kaynağı kalktığında ya da süresi dolduğunda silinir.
- **Süre**: üretimi modelin sessizliği (240 saniye) ve toplam sınır (`report.writer.timeoutMs`, varsayılan 15 dakika) keser. İptal model
  isteğini de kapatır; önceki taslak yerinde kalır.
- **Bölüm onayı**: metin ve kanıtı yan yana okunur (`studioReview`). Bir bölüm değişince yalnız onun incelemesi ve raporun onayı düşer;
  bağımsız bir bölümün taşınması incelemesini düşürmez. Kendi tablo veya şekil numarası değişen bölüm ile
  başlığında ya da içeriğinde değişen numaraya açıkça gönderme yapan bölüm yeniden incelenir.
  Tablo 2, Şekil 1–3 ve 2 numaralı Tablo gibi numaralı göndermeler belge düzeninden doğrulanır.
  Aralıklar için kısa çizgi kullanın (Tablo 1–3). Bağlaçla sıralanan numaralar ayrı hedeflerdir.
  Serbest metindeki konum tarifleri bir bölüm kimliğine bağlı değildir. Sıra değiştiğinde son onaydan önce
  bu tarifleri gözden geçirin ve mümkünse açık bölüm adlarını kullanın. Yeni üretim incelemeleri taşımaz.
- **Sayfadan ayrılma**: üretim sürerken başka sayfaya geçilebilir. Stüdyo açık kalır, kenar çubuğundaki Yönetici Raporu
  öğesi üretimin sürdüğünü ya da taslağın hazır olduğunu gösterir. Sekmeyi kapatma tarayıcı onayı ister.
- **Bilgin ile düzenle**: her eylem kendi ikonuyla ayrılır; uygun olmayan eylem kapalı görünür ve nedeni yazılır.
- **Bileşen ekle** menüsü düğmenin altında açılır; sağında yer yoksa sola hizalanır, yan panelin altında kalmaz.
- **Hareket kapalıysa** geçişler anında tamamlanır; bilgi ve sıra aynıdır.

Aşama, taslak ve güven sınırının sözleşmesi: [Yönetici Raporu Mimarisi](BILGIN-4I-YONETICI-RAPORU-MIMARISI.md) §13.

## Görev yaşam döngüsü ve kaydırma

Durum, gerçekleşen tarihler ve ilerleme aynı işlemde tutarlı hâle gelir. Devam ediyor seçimi eksik gerçek başlangıcı; Tamamlandı seçimi eksik gerçek bitişi Rota takviminin bugünüyle doldurur. Tamamlanmada ilerleme %100 olur; başlangıç bilinmiyorsa bitiş günü kullanılır. Gerçek başlangıç Yapılacak görevini başlatır; gerçek bitiş tamamlar. Plan tarihleri gerçekleşen tarih olarak kullanılmaz. İlerleme %100 tek başına tamamlamaz; tamamlanmış görevde sürgü kapalıdır. Yeniden açma bitişi temizler, başlangıcı ve ilerlemeyi korur. Yapılacak durumuna dönüş, gerçekleşen tarihleri boşaltır ve ilerlemeyi %0 yapar; silinecek gerçekleşen tarih varsa önce onay istenir. Kural `normalizeTaskLifecycle` (`src/domain/taskLifecycle.js`) içindedir: bütün istemci yazmaları ve SQL yazma sınırı aynı işlevden geçer. Görev penceresinde Yapılacak seçilince ilerleme %0'a iner ve sürgü kapanır. Daha önce farklı kaydedilmiş görevler kendiliğinden yeniden yazılmaz.

Özet'in Genel bakış/tarih/sayı başlığı kaldırılmıştır. Raporlar'ın sekme ve süzgeç şeridi içerik çalışma alanı içinde yapışkandır; ana gezinmenin üstüne çıkmaz. Ana sayfa'nın süzgeçleri ile sayfa seçimi ve Karar Destek'in ölçütleri ile görünüm anahtarı da sayfa kayarken üstte kalır. Sabit alan ikinci bir kaydırma çubuğu açmaz; alçak pencerede içeriğe yer bırakmıyorsa sayfayla birlikte kayar. Görev Hareketleri'nin Defter düzeninde sütun başlıkları sabittir. Talepler'in bütün sekmeleri ve tabloları ile Defter aynı nötr, hafif vurgu renkli açık/koyu tema yüzeylerini kullanır.

## Özet ayrıntı süzgeçleri ve kart sınırları

KPI kartlarındaki **Tüm görevleri gör** penceresinde her sütun Görevler tablosunun ortak süzgeçlerini kullanır: görev metni; çoklu proje, Sicil tabanlı sorumlu ve durum; başlangıç, bitiş ve hedef için hızlı tarih seçenekleri, önce/sonra ve aralık. Başlangıç/bitiş süzme ve sıralaması hücredeki gerçekleşen tarih varsa onu, yoksa planlanan tarihi esas alır. Sütun seçenekleri diğer sütun seçimlerine göre daralır; kendi seçimlerini genişletmek mümkündür.

Direktörlük/Müdürlük/Birim zinciri pencerenin mevcut görev kümesinden üretilir. **Filtreleri Temizle** arama, proje/sorumlu, sütun ve pencereye ait kurumsal seçimleri sıfırlar. Özet'in tarih/kurumsal kapsamı, seçilen KPI kategorisi ve görünürlük yetkileri korunur. Görev panelinden dönüşte pencere seçimleri ve sayfası korunur. Süzgeç/sıralama değişiminde ilk sayfaya dönülür; veri azalırsa geçerli son sayfaya alınır.

Ana sayfadaki liste bileşenleri boyuna sığan satırları çizer ve kalanın sayısını yazar; bu yazı ve büyütme düğmesi
bütün satırları geniş pencerede açar. RAG toplamları tüm süzülmüş portföyü kapsar.

### Tablo süzgeçleri

Satırların tümü tarayıcıda olan tablolarda her sütun sıralanır ve süzülür (`DataTable`, `useTableColumns`). Sunucuda
sayfalanan tablolarda (Olay geçmişi, Görev Hareketleri, hatırlatma **Gönderim geçmişi**) süzgeçler sorguya katılır:
yalnızca görünen sayfayı süzmek eksik sonucu tam gösterirdi. Sayı sütunları `en az-en çok` aralığıyla gider
(`countRange.js`). Görev Hareketlerinde görev adı bütün dönemde ve görevin eski adlarında aranır; yetki kapsamı
değişmez. Süzgeç değişince ilk sayfaya dönülür.

### Sütun sırası

Liste, Ekip, Projeler, Gantt, Talepler, Görev Hareketleri, rapor ve yönetim tablolarında sütunlar taşınır:

- Başlık sürüklenir (dokunmatikte basılı tutulur) ya da başlık odaktayken `Alt` + `←` / `→` basılır. Bırakılacak yer çizgiyle gösterilir;
  tablo bırakılana kadar yeniden dizilmez, Esc vazgeçer.
- Süzgeç kutusunda sola ve sağa taşıma düğmeleri vardır; sıra değiştiyse yanında açılış sırasına döndüren düğme belirir. Ekran
  okuyucuya sütunun yeni yeri söylenir.
- Sıra kişiseldir, tablo başına ayrıdır ve tercih nesnesindeki `columnOrders` alanındadır. Yalnız gösterimdir: kayıtları sıralamaz, süzgeci ve
  yetkiyi değiştirmez, kullanıcıya kapalı ya da kaldırılmış bir sütunu açmaz. Sonradan eklenen sütun açılış sırasındaki yerine girer.
- Dışa aktarılan dosyaların sütun sırası sabittir.

## Atama koordinasyonu arayüzü

Görev panelinin sorumlu bölümünde **Diğer birimlerden personel göster** anahtarı
vardır. Varsayılan **kapalıdır**: liste eskisi gibi yalnızca atama kapsamındaki
personeli gösterir. Açıldığında arama kutusu en az iki karakterden sonra
gecikmeli olarak sunucudaki hafif dizin aramasını çağırır; sonuçlar sınırlıdır ve
her satır adın yanında kurumsal yolu gösterir, böylece aynı adlı iki çalışan
ayırt edilebilir. Seçim her zaman **Sicil** ile yapılır.

Kapsam dışı bir kişi seçildiğinde panel bunu gizlemez: seçim, kaydetmenin
doğrudan atama değil **koordinasyon talebi** oluşturacağını söyleyen kısa bir
satırla birlikte gösterilir ve isteğe bağlı bir açıklama kutusu açılır. Kaydet
düğmesinin dili değişmez; talep, görev kaydı başarılı olduktan sonra aynı akış
içinde gönderilir.

**Talepler → Atama Koordinasyonu** sekmesi kayıtları sunucuda sayfalar. Süzgeçler
arama, durum, proje, talep eden, sorumlu, kurumsal yol ve tarih aralığıdır;
tablo Talepler sayfasının diğer sekmeleriyle aynı nötr yüzeyleri, aynı yapışkan
başlığı ve aynı boş durum dilini kullanır. Satır, kararı veren yönetici için dört
eylem taşıyan sade bir pencere açar: **Onayla**, **Değişiklik İste**, **Reddet**,
**Atamanın Kaldırılmasını İste**. Değişiklik isterken yerine önerilecek kişi
seçilebilir. Pencere mevcut kip sözleşmesini izler: Escape kapatır, odak içeride
tutulur, çağırana geri verilir ve açık/koyu tema ile yazı ölçeği ortak
değişkenlerden gelir.

## Sorumlulara e-posta bildirimi

Her iki görev panelinin alt bölümünde **Sorumlulara e-posta bildirimi gönder**
kutusu bulunur. Varsayılan **kapalıdır** ve saklanan bir tercih değildir:
yalnızca o kaydetme işlemi için geçerlidir, panel yeniden açıldığında yine kapalı
gelir. İşaretlenmediğinde hiçbir posta üretilmez. İşaretlendiğinde kaydetme SMTP'yi
beklemez; posta niyeti aynı işlemde dayanıklı kuyruğa yazılır ve arka planda
gönderilir, böylece posta sunucusundaki bir arıza görev kaydetmeyi düşürmez.
