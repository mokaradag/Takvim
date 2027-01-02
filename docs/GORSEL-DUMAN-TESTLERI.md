# MERGEN Rota Elle Görsel Duman Testleri

Bu belge tekrarlanabilir **elle** görsel denetim listesidir. Otomatik tarayıcı/uçtan uca test paketi değildir ve öyle raporlanmamalıdır.

Sunum, kalıcılık durumu, kimlik doğrulama/yükleme/hata yüzeyleri veya genel katmanlama değiştiğinde listeyi üretim derlemesinde uygulayın.

## Test matrisi

Yüksek riskli denetimleri hem **Koyu Tema** hem **Açık Tema** ile şu boyutlarda tekrarlayın:

- Geniş masaüstü: yaklaşık 1440 px veya daha geniş.
- Orta/dar masaüstü: yaklaşık 1280 px ve 1080 px.
- Dar/mobil görünüm: uygulamanın yerleşimi desteklediği yaklaşık 760 px ve altı.

Sonuçla birlikte tarayıcıyı, işletim sistemini, derleme commit'ini ve görünüm boyutlarını kaydedin.

## Açılış ve karşılama

- İlk açılışta veri kaynağı seçimi, alttaki uygulama kabuğu görünmeden gelir; seçim dört adımlı karşılamaya geçer.
- Karşılamada **Atla**, Escape, **Geri** ve **Devam** çalışır; tema, renk, yazı ve yoğunluk seçimi anında uygulanır.
- Kurum logosu her açılış ekranında sağ üsttedir; **Atla** ve **Bir daha gösterme** ana düğmenin yanındadır.
- Yedigenin yalnızca bir çeyreği görünür. Adım değişince yeni hat çizilir, şekil yer değiştirmez.
- Son adımda yazılan başlık yeni görev penceresine taşınır; vazgeçmek kayıt oluşturmaz.
- İkinci açılışta karşılama gelmez. Bakılacak iş varsa **Günün özeti** günde bir kez açılır; satırlar kaydını açar.
- Hatırlatma bağlantısıyla (`?gorunum=gorevler&gorev=…`) açılışta özet araya girmez, görev açılır.
- Eski sürümde Temel Kip kullanan tarayıcıda plan ayrıntıları kapalı, tarih ve ilerleme sütunları gizli başlar.

## Kabuk, çalışma alanı ve üst çubuk

- Kenar çubuğu doğru kayar; altlığı kullanılabilir kalır.
- Portföy/proje çalışma alanı değişimi görünür bağlamı günceller.
- Üst çubuk sayfa başlığı/alt başlığı okunabilir kalır.
- Seçili proje kimliği gerçek üst çubukta görsel olarak ortalanır.
- Proje kodu ve adı görsel olarak ayrılır.
- Sağ üstte dönen yedigen, kabul edilen görünür kesiti ve dönüş davranışını korur.
- **Marka amblemi** tercihi hem kenar hem üst çubuk amblemini gizler.
- Dekoratif amblem işaretçi olaylarını engellemez.
- `Dışa aktar`, üst çubuğun altında kesilmeden açılır ve klavyeyle erişilebilir kalır.
- Zilden açılan tarih talebi ve atama koordinasyonu pencerelerinde Özet tarih/bölüm şeridi, proje sekmeleri, Raporlar sekmeleri ve tarih şeridi ile kenar çubuğu arka perdenin altında tekdüze bulanıklaşır; pencere başlığı ve kapatma düğmesi şeritlerin altında kalmaz. Pencere kapanınca odak zile döner ve şeritler yapışkan kalır.
- Tema düğmesi ve çıkış kenar çubuğu altlığındadır; üst çubukta yinelenmez.
- Klavyeyle erişilen denetimlerde odak göstergeleri görünürdür.

## Özet

- KPI kartları taşmadan hizalanır.
- Eğilim/durum satırı kabul edilen geniş yerleşimi izler.
- 1280 px genişlikte Tamamlama trendi ve Durum dağılımı amaçlandığı gibi tam satıra geçer.
- Durum dağılımı halka grafiği kabul edilen boyutu, açıklama genişliğini ve aralıkları korur.
- **Her dilim tek kesintisiz yaydır.** Hiçbir dilim halkanın iki yerinde görünmez; dilimler arası boşluk eşittir. Üzerine gelmek veya seçmek dilimi halkadan ayırmadan içeri doğru kalınlaştırır.
- Dört KPI kartı halka grafiğiyle uyuşur: `Tamamlanan + Devam eden + Yapılacak + Geciken`, `Toplam görev` değerine eşittir; gecikmiş devam eden görev yalnızca `Geciken` altında sayılır.
- Açıklama satırları tıklanabilir kalır; üzerine gelme/ayrıntı davranışı çalışır.
- **Tamamlanma eğilimi eksen etiketleri her kart genişliğinde olağan metin boyutundadır**; kartla büyümemelidir.
- `Gecikme yaşlandırması` ve `Plan bütünlüğü` kartları çizilir; dilim veya denetimin üzerine gelmek ilgili görevleri listeler, göreve tıklamak çekmecesini açar.
- Dar yerleşim yatay kesilmeden alt alta dizilir.
- Izgaradaki bileşenlerin üst ve alt kenarları hizalıdır.

## Görevler ve DateInput

- Proje/kişi aranabilir seçicileri kullanılabilir kalır.
- Kaydırmada görev tablosu başlıkları yapışkan kalır.
- Sütun süzgeçleri tablo üstünde kesilmeden açılır; ekranın altına yakınken yukarı yönelir ve tamamen görünüm içinde kalır.
- DateInput, `gg/aa/yyyy` gösterimini ve düzenlemesini doğru yapar.
- Takvim düğmesi, geçersiz durum kenarlığı ve dar genişlikte DateInput kullanılabilir kalır.
- Bir sütunda süzgeç uygulamak diğer sütun seçeneklerini hâlâ görünür değerlere daraltır; sütunun kendi menüsü diğer değerlerini sunmaya devam eder, seçili değer kendi menüsünden kaybolmaz.
- Tablo yatay kayarken en sağ eylem sütunu sabit kalır: posta/silme düğmelerine her genişlikte erişilir. **%125 yazı ölçeğinde** satır numarası sütunu kalkar, başlık etiketleri satır kaydırmaz.

## Görev Ayrıntısı

- Çekmece sağdan açılır; üst çubuk veya açılır pencerelerin arkasında kalmaz.
- Arka perde amaçlanan sayfa alanını kaplar.
- Proje/WBS, tarih ve ilişki alanları masaüstünde sığar; dar genişlikte alt alta dizilir.
- Düğmeler gerçek düğme olarak klavyeyle erişilebilir ve odaklanabilir kalır.
- Her bölümün kendi simgesi ve vurgu rengi vardır; başlıklar cümle düzenindedir, tamamı büyük harf değildir.
- **Öncelik** bölümü görev önceliğini ayarlar; seçim Görevler ve Kanban listelerine yansır.
- **Tekrar**: `Haftalık` seçiminde her hafta günü, plan başlangıcının kendi günü dahil, *seçilebilir ve seçimden çıkarılabilir*. Özet seride kaç oluşum ve kaç yeni görev olacağını söyler; oluşum takvimi şablon gününü işaretleyerek en fazla sekiz tarih listeler.
- *Güncel plan* içindeki **Kilometre taşı** anahtarı açılınca planlanan bitiş gizlenir, başlangıç alanı yeniden adlandırılır, sıfır süre açıklanır ve görev iki Gantt görünümünde elmas çizilir. Tek tıklama bir kez değiştirir.
- Görevi oluşturmayan sorumlu plan/gerçekleşen tarihleri düzenler; **Hedef bitiş** düzenleyemez. `Yeni tarih öner` yalnızca hedef bitişi sorar.
- **İlişkiler ve bağımlılıklar**, `Öncüller` ve `Ardıllar` sekmelerini içerir. Ardıl eklemek diğer görevi günceller; döngü oluşturacak seçim listede sunulmaz.
- **%125 yazı ölçeğinde** (Ayarlar → Yazı tipi boyutu → Çok büyük) `Sil` ve `Kaydet` tamamen ekranda kalır; `+ Öncül görev seçin` listesi hiçbir parçası dışarı çıkmadan yukarı açılır.

## Takvim

- **Termin**, **Plan** ve **Renkli** düzenleri iki temada da çizilir; ay ekrana sığar, hafta satırları eşit boydadır.
- Plan düzeninde çok günlük iş hafta sonunda kopmaz; sonraki haftada devam ettiği uçlarından anlaşılır.
- Gün numarası ve "+n" günün bütün işlerini açar; pencere ve **Tarihe git** paneli doğru katmanlanır.
- Hafta sonu, bugün ve tatil adı okunur; telefonda işler çizgiye iner, dokununca günün listesi açılır.

## Projeler

- Üç düzen (**Çizelge**, **Cetvel**, **Odak**) aynı projeleri gösterir; arama, tür ve sütun süzgeçleri birlikte uygulanır.
- Liste kayarken başlık ve o anki tür başlığı üstte kalır; plan çizgileri aynı zaman ölçeğindedir.
- Projeyi açınca **Özet**, **Ekip**, **Tanım** sekmeleri gelir; ok tuşlarıyla gezilir.
- **Yeni proje** pencereyi açar; proje oluşturmak pencereyi kapatır, uygulama kabuğunu kurulu tutar. Karşılama ekranı veya yeniden başlamış görünümü oluşmaz.
- Tanım'da **Kaydet** sayfayı korur ve sonucu düğmelerin yanında yazar; kurumsal projede kod, ad ve sorumlu kilitlidir.

## Yapı

- **Yapı görünümü her projede istemci istisnası olmadan açılır.**
- Satırı tutamacından sürüklemek sırasını değiştirir; başka dala bırakmak yeni kodu gösteren paneli açar ve **Taşı** denene kadar hiçbir şey kaydedilmez.
- Geçersiz bırakmada satır kırmızıya döner ve nedeni yazılır; tutamacı başka yerde bırakmak satırı yeniden seçilebilir bırakır.
- Aynı işler klavyeyle yapılır: Insert, F2, Delete ve Alt+Shift+ok tuşları.
- Başlık satırlarla hizalıdır ve satırlar kayarken görünür kalır; araç çubuğu kaybolmaz.
- Büyük ağaç düzey 2'de açılır; **Düzey** basamağı ve başlıktaki ok dalları açar, kapatır.
- **Görevlerini taşı** düğümün görevlerini listeler; vazgeçince hiçbir görev taşınmaz.
- Kurumsal projede (Gerçek Sistem) araç çubuğunda `CN43N kaynağından` yazar, tutamak ve düzenleme satırları yoktur; görev taşıma yine çalışır.

## Gantt

- Üç düzen (**Çizelge**, **Cetvel**, **Odak**) iki temada da çizilir; Gantt sayfayı değil kendi alanını kaydırır.
- Sol bölüm, başlık ve zaman alanı hizalı kalır; boş alanı basılı tutup sürüklemek iki yönde kaydırır.
- Sütun ekleyin: genişlik ayarlanır, süzgeç penceresi kesilmeden açılır, iki sütunun süzgeci birlikte uygulanır.
- Görünüm bugün süren işte açılır; bugün ince turuncu kesikli, termin ince noktalı çizgidir (gecikende kırmızı).
- Kilometre taşı çubuk yerine elmas çizilir; çubuk ve termin etiketlerinin kendi zemini yoktur.
- Seçili çubuğu veya ucunu sürükleyin: panel yeni tarihleri ve etkisini yazar, **Kaydet** denene kadar kayıt oluşmaz, Esc vazgeçer.
- Termini yazamayan kişinin menüsünde **Termin değişikliği iste** görünür ve mevcut talep penceresini açar.
- Yıl ve Ay dahil her ölçekte başlıklar okunur; ekran dışındaki çubuğun kenar tarihi çubuğa götürür.
- Binlerce görevli projede kaydırma akıcıdır, boş satır görünmez.

## Açılış perdesi (ilk veri yüklemesi)

- Eş yükselti çizgileri, rota ve pusula ekranı doldurur; metin %100 dışı yazı ölçeklerinde de okunur ve kırpılmaz.
- Oturum denetiminden veri yüklemeye geçerken çizim baştan başlamaz. Kurumsal oturum açıp dönerken zemin ve marka
  kaybolmaz, arazi yalnız bir kez çizilir.
- Veri gelince uygulama hemen kullanılabilir; ayrılan perde tıklamayı engellemez.
- Hareketi azalt tercihinde (uygulama veya işletim sistemi) durağan kare görünür; ilerleme iletisi okunur.
- Yükleme hatası `Yeniden Dene` ve Demo kipi dışında Demo'ya geçiş düğmesi gösterir.

## Ekip

- Kişi listesi kayarken süzgeçler ve tablo başlığı görünür kalır.
- Direktörlük seçicisi adlandırılmış direktörlüklerin yanında `Direktörlük tanımsız` sunar.
- Yük haritası, Kişi masası ve Zengin tablo arasında geçince süzgeçler korunur.
- Üst seçicide direktörlük seçmek `Direktörlük` sütun başlığını hemen süzülmüş işaretler; tersi de geçerlidir. Aynı kural `Müdürlük`, `Birim` için geçerlidir.
- Her kurum düzeyinde tek değer etkin olabilir; farklı direktörlük seçmek öncekini değiştirir, artık geçersiz müdürlük/birimi temizler.
- Zengin tabloda her sütun başlığı sıralama ve süzgeç taşır.
- Temizleme eylemi **Filtreleri temizle** yazar (`Süzgeçleri temizle` değil); arama, seçiciler ve başlık süzgeçlerini birlikte sıfırlar.
- Personel satırları kurumsal fotoğrafı, yoksa baş harfleri gösterir; tablo dar masaüstünde okunabilir kalır.
- Kişi adına tıklamak kimlik, iş yükü ölçüleri, öncelik dağılımı ve tam `Yakın görevler` listesini içeren ayrıntı penceresini açar. `Esc` ve arka perde kapatır; göreve tıklamak pencereyi kapatıp görev çekmecesini açar.
- Pencere her yazı ölçeğinde görünüme sığar; görev listesi uzunsa içeriden kayar.

## Kimlik doğrulama ve kenar çubuğu kimliği

- Gerçek Sistem'de oturum yoksa açılış ekranı kısmen yüklenmiş veri yerine **Kurumsal oturum aç** gösterir; Demo kipi bilinçli ayrı seçimdir.
- Girişten sonra kenar çubuğu sabit örnek kullanıcı/rol yerine doğrulanmış kullanıcının fotoğrafını, tam adını ve Keycloak bölümünü gösterir.
- Uzun bölüm adı küçük yazıyla birden çok satıra bölünür; kenar çubuğundan taşmaz.
- Uzun tam ad `MEHMET O…` diye kesilmek yerine ikinci satıra geçer.
- Altlıkta `Kullanım rehberi` kısayolu yoktur; Kullanım Rehberi hesap menüsünden açılır.
- Altlık tek denetim satırında tema düğmesini ve çıkışı sıralar; üst çubukta yinelenmez.
- Kenar çubuğu sabitlenmiş ve açık başlar. Sabitlemeyi kaldırmak ana içeriği 72 px şeride göre boyutlandırır. Üzerine gelme ve klavye gezinmesi genişletir. Sayfaya tıklayıp görüntülenen kenar çubuğunun dışına çıkın: tıklanan düğme odaklı kalsa da kapanır. Tab gezinmesi çalışır; sabitleme ve yeniden yükleme tercihi korur.
- Altlık sürüm satırı yalnızca `MERGEN Rota · Sürüm 1.0` yazar.
- Sol altta dönen yedigen altlık denetimleriyle yarışmadan gözle görülür daha büyük çeyrek alan gösterir.
- Tema düğmesi çalışır; Gerçek Sistem'de kompakt çıkış düğmesi bulunur. Çıkış doğrulanmamış duruma döndürür.
- Avatarlar Görevler, Takvim, Kanban, Ekip, görev çekmeceleri, Özet, Gantt, raporlar, proje çalışma alanı ve zaman şeridinde fotoğraf, yedek olarak baş harf gösterir.
- Doğrudan sorumlu, açık **Görevi tanımlayan** etiketi altında oluşturucunun avatarını, tam adını, oluşturma tarih/saatini görür; oluşturucu aynı görevi açtığında aynı kimliği görür.
- **Projeler** sayfasındaki **Yeni proje**, görevsiz proje oluşturur ve onu seçili çalışma alanı yapar.

## Plan ve yeni görev

- Plan öğesi son kullanılan görünümü açar; Liste, Gantt, Kanban, Takvim ve Yapı sekmeleri seçili projeyi korur.
- Hızlı süzgeçler sütun süzgeçleriyle birlikte çalışır; sayı, uygulandığında kalacak görev sayısıdır.
- **Sütunlar** menüsünde kapatılan sütun yenilemeden sonra da kapalıdır; süzgeci etkin sütun görünür kalır.
- **Yeni görev** düğmesi ve komut paletindeki aynı komut kısa pencereyi açar; başlıkta `@`, `#` ve `!` öneri listesi klavyeyle kullanılır.
- Etiket proje kataloğundan seçilir. Katalogda olmayan kayıtlı etiket görünür kalır.
- **Ayrıntılı** görünüm bütün alanları aynı pencerede açar: durum, tarihler, iş paketi, ilerleme, kilometre taşı, tekrar ve ilişkiler. **Sade** planı tek satırda özetler; geçişte yazılanlar korunur. Kapatmak kayıt oluşturmaz; yalnızca **Oluştur** görevi saklar.

## Görev hatırlatma

- Görev satırlarında Sil yanında ve görev paneli altlığında, bilgi kutusu ve aria-label içeren kompakt zarf düğmesi bulunur.
- Basmak bekleme, sonra alıcı sayılı başarı iletisi veya açık hata gösterir; kabul edilmiş gönderim olmadan başarı bildirmez.
- Gönderim sürerken düğme kapalıdır; çift tıklama iki ileti üretemez.
- Gönderim görevi değiştirmez veya silmez; sonrasında satır değerleri aynıdır.
- Otomatik hatırlatmalar kapalıyken düğme çalışır.
- **Hatırlatma** sayfası kenar çubuğunda yalnızca yöneticiye görünür; yönetici olmayan doğrudan giderse düzenleyici yerine ret görür.
- Şablon düzenleyici araç çubuğu (kalın/eğik/liste/bağlantı) biçim uygular, yer tutucu listesi belirteç ekler, önizleme gerçek görev değerlerini çizer.
- Otomatik ilkeyi kaydetmek okunabilir zamanlama özeti gösterir (“termine 7 gün kala başlar ve 2 günde bir yinelenir”).

## Kanban, Raporlar, Ayarlar ve kalıcılık durumu

- Kanban **Pano**, **Akış** ve **Renkli** düzenlerinde çizilir; sütunlar kendi içinde kayar, kartı geldiği sütuna bırakmak kayıt isteği üretmez.
- Gerçekleşen tarihi olan görevi Yapılacak'a bırakınca onay istenir; onaydan sonra ilerleme %0 olur ve gerçekleşen tarihler boşalır.
- Raporlar · Çözümleme'nin dört sayfası iki temada çizilir; eksen etiketleri ve açıklamalar üst üste binmez, **Gecikme yaşı** Ana sayfa toplamlarıyla uyuşur. Verisi olmayan dönemde oranlar `—` yazar, `%0` yazmaz.
- Bir rapor sayfasında bileşen ekleyin, taşıyın, boyutlandırın ve kaldırın; sayfayı yenileyince düzen korunur, öteki sayfaların düzeni değişmez.
- Ayarlar'ın altı bölümünü iki temada, 1440 ve 390 piksel genişlikte ve %140 yazıda açın: yalnız seçili bölüm görünür, hiçbir satır yatay taşmaz, ok tuşları bölümler arasında gezer.
- Vurgu rengi kataloğu `Kehribar` yazar (`Amber` değil).
- **Tarih biçimi**, **düzenlenebilir tarih alanları dahil**, ekrandaki bütün tarihleri yeniden yüklemeden `gg/aa/yyyy` ve `18 Ağu 2026` arasında değiştirir. Görev çekmecesi ve yeni görev penceresinin kutuları seçili biçimi gösterir; yer tutucu ve doğrulama iletisi ona uyar. `18 Ağu 2026` ve `18/08/2026` girmek doğru kaydedilir.
- **Yüksek karşıtlık**, iki temada kenarlıkları ve ikincil metni belirgin koyulaştırır.
- Görünüm/amblem/kip ayarları beklendiği gibi görünür uygulanır.
- %90–%140 bütün yazı ölçeklerinde, hiçbir sayfada düğme, açılır liste, bilgi kutusu veya pencere görünür alan dışında çizilmez.
- Gerçek Sistem / Demo anahtarı Ayarlar **Veri kaynağı** bölümünde vardır, kenar çubuğunda yoktur.
- Mevcut test/geliştirme mekanizmalarıyla kayıt/hata/kaydedildi durumu benzetildiğinde kalıcılık göstergesi olağan içeriğin üstünde görünür.

## Dışa aktarma çıktısı

- **Excel çalışma kitabı**, Excel'de **dosya biçimi ve uzantısı uyuşmuyor uyarısı olmadan** açılır; Özet, Görevler, İş Dağılım Ağacı (portföy aktarımında ayrıca Projeler) içerir.
- Her sayfanın başlık satırı sabittir, otomatik süzgeç okları taşır; tarihler tarih olarak sıralanır, İlerleme yüzde gösterilir.
- **CSV paketi**, içeriği Türkçe karakterleri koruyarak açılan ZIP indirir; **Görev listesi** tek düz CSV indirmeyi sürdürür.
- Aktarım üretilirken menü düğmesi dönen gösterge sunar.

## Sonuç kaydı

Şu tür kısa kayıt kullanın:

```text
Commit:
Tarayıcı / İşletim sistemi:
Tema:
Görünüm boyutları:
Denetlenen alanlar:
Başarılı / Başarısız:
Notlar / ekran görüntüleri:
```

Elle duman testi otomatik testleri tamamlar; yerine geçmez. Görsel regresyon, yeni genel geçersiz kılma katmanı eklemek yerine `ARAYUZ-BICIMLENDIRME-MIMARISI.md` içinde belgelenen yetkili biçim kaynağında düzeltilmelidir.

## Görev arayüzü doğrulaması

- Yeni ve mevcut görev pencerelerinde künye çerçevesizdir; ad ile oluşturma
  tarihi/saat okunur. Kaydet simgesi ve kayıt sırasında bekleme göstergesi
  görünür. Dar ekranda uzun ad ve tarih taşmaz.
- Kenar çubuğunda fazladan ok, Aktif çalışma alanı ve Çalışma alanı başlıkları
  bulunmaz; proje seçicisi marka bloğunun hemen altındadır.
- Kanban aramasını bir proje kodu ve Türkçe sorumlu adıyla deneyin. Direktörlük,
  müdürlük ve birim seçimlerini birlikte uygulayın; kolon sayıları, boş sonuç,
  temizleme ve filtreli sürükleme doğru çalışır. Görevler sayfasına geçince
  kurumsal seçim korunur; dar ekran ortak kurumsal filtre menüsünü kullanır.
- Gantt görev ve kilometre taşı ipuçlarında tüm sorumluların fotoğraf/ad
  çiftleri görünür. Aynı davranışı WBS görünümünde doğrulayın. Sorumluya göre
  gruplamada avatarlar doğru Sicile aittir; aynı adlı kişiler birleşmez.
  Fotoğraf bulunmayan kişi baş harflerle gösterilir.


## Talepler, KPI detayları ve tablo davranışı

Açık/koyu tema, normal/büyütülmüş yazı ve dar ekran için kontrol edin:

- Talepler düz menü öğesidir; dört sekme ok tuşlarıyla ve Home/End ile değişir. Arama/süzgeç sonrası sayfa başa döner.
- Zilde en fazla sekiz kart vardır; karar gerekenler belirgindir. Okundu/temizle geçmişi silmez; açık karar ve dikkat noktası kalır. Yeni karar yeniden okunmamış görünür.
- Özetin beş KPI kartında zengin liste ve Tüm görevleri gör çalışır; pencere doğru küme/sayı ile açılır. Sorumlular Sicil ile ayrılır. Görev paneli kapanınca liste durumu, liste kapanınca Özet bağlamı korunur.
- Ctrl/Cmd+K ve arama düğmesi çalışır; Plan görünümleri kendi adlarıyla bulunur.
- Başlık ve Notlar içinde Home/ok tuşlarıyla ortaya gidip Türkçe karakter yazın, seçim yapıp değiştirin, yapıştırın ve silin; imleç sona atlamamalıdır. Kaydet öncesinde kalıcı görev değişmez.
- Geciken todo/in_progress yalnızca Geciken durumunda görünür. Başlangıç/Bitişte gerçekleşen tarih varsa ✓ ile gösterilir; tarih süzgeci ve sıralama aynı değeri izler.
- Tarih açıklaması ve İlk/Önceki/Sonraki/Son tek alt satırı paylaşır. İlk/son sayfa düğmeleri doğru kilitlenir.
- Zil, komut paleti, KPI penceresi ve görev/talep panellerinde Tab/Shift+Tab odağı içeride tutar; Escape ve kapatma odağı uygun denetime döndürür. Kayıt sürerken kapanış kilidi korunur.


### Raporlar → Görev Hareketleri

Her iki temada Çözümleme/Görev Hareketleri sekmelerini ok tuşları ve Home/End ile değiştirin; Çözümleme aralığının korunduğunu kontrol edin. Bugün/Ekibim, özel aralık, kurumsal yol, kişi/proje/hareket türü ve son sayfa kontrollerini deneyin. Görev adına basıp geçmiş panelini açın, Escape ile kapatın; odak satıra dönmeli. Panelden görevi açıp kapatınca filtrelerin korunduğunu, silinen görevde açma düğmesi olmadığını doğrulayın. Aynı adımları Ayarlar · Düzen'den **Defter** seçiliyken yineleyin; dar ekranda yalnızca tablonun kendi alanı kaymalı.

### Yönetici Raporu

Gerçek Sistem oturumunda, Stüdyo açıkken:

- Yönetici ve sistem yöneticisi menüde Yönetici Raporu'nu görür; öteki kullanıcı görmez ve sayfa kimliğiyle açamaz.
- Beş aşamayı iki temada, **Belge** ve **Atölye** düzeninde, 1920, 1440, 1024 ve 390 piksel genişlikte ve %200 yakınlaştırmada açın: belge okunur, panel ya yanda ya çekmecededir, hiçbir denetim ekran dışında kalmaz.
- Üretimi başlatıp başka sayfaya geçin; menü öğesi sürdüğünü, bitince hazır olduğunu gösterir. Geri dönünce belge kaldığı yerdedir.
- Üretimi iptal edin ve hata üretin: yapılandırma ile kaynaklar korunur, yeniden deneme çalışır.
- **Animasyonlar** kapalıyken ve işletim sistemi hareketi azaltırken bütün geçişler anında tamamlanır.

### Yeni görev görünümü

- Karşılamanın son adımında Sade ve Ayrıntılı seçin; yanındaki pencere örneği anında değişir ve ilk görev seçilen görünümle açılır.
- Yeni görevde başlık ve tarih yazıp görünümü iki kez değiştirin: hiçbir değer kaybolmaz, **Varsayılan yap** basılmadan tercih değişmez.
- Ayarlar · Görev ve takvim bölümündeki seçim yeni pencerede geçerlidir.

### Sabit şeritler ve hatırlatma sonucu

Açık/koyu tema, normal/büyütülmüş yazı ve dar/geniş pencere için:

- Özet'i ve Projeler → bir proje → Tanım sekmesini ortasına ve sonuna kaydırın. Üst çubuk ile sabit şerit arasında grafik/metin görünmemeli; şeridin altındaki 10 piksel boşluk korunmalı. Kurumsal filtre açılır menüleri ve proje sekmeleri tıklanabilmeli.
- Raporlar → Çözümleme'de sekme ve süzgeç şeridi sabit kalmalı; altındaki 10 piksel boşlukta kaydırılan içerik görünmemeli. Özel tarih aralığında şerit yüksekliği değişince sekmeler çakışmamalı. Görev Hareketleri'ne geçip sekme gezinmesini ve tablo kaydırmasını doğrulayın.
- Sistem Yönetimi'nin yedi sekmesinde sağlık şeridi ve sekmeler sabit kalmalı; yalnız alt panel kaymalı. Sekme değişince panel baştan açılmalı; Tab ve PageDown ile panel kaydırılabilmeli. Hatırlatma E-postaları'nın son düğmelerine ulaşılabilmeli. Şeritteki tek yenileme düğmesi açık sekmeyi de tazelemeli; süzgeç seçilmeden **Süzgeçleri temizle** görünmemeli.
- Her iki Görevler kipinde, yetkili bir test görevinin hatırlatma sonucunu orta ve son satırlarda gösterin. Komşu zarf/silme simgeleri metni örtmemeli; yatay kaydırma ve tablo başlığı davranışı korunmalı. Demo Kip gerçek posta göndermemeli.
- Kurumsal test posta kutusunda bir daveti iptal edin: tek takvim iletisi, önceki görev başlığı/tarihi, aynı UID ve yükselen SEQUENCE doğrulanmalı; `not supported calendar message.ics` görülmemeli. SMTP sonrası Outlook görünümü ayrıca kontrol edilmeli.

## Özet süzme ve alan kullanımı

- Beş KPI kartının her birinden **Tüm görevleri gör** açın; ilk sayı/kategoriyi doğrulayın.
- Metin, çoklu seçim, tarih ve kurum süzgeçlerini birleştirin; temizleyince üst özet kapsamı/kategorisinin korunduğunu doğrulayın.
- Modal üstünde sütun/tarih süzgeçlerini açın. Tab açılır pencerede kalır; Escape önce onu, ikinci Escape modalı kapatır.
- Görev açıp dönün: süzgeç, sıra ve sayfa korunur. Açık/koyu tema ve 1440/1280/760 px genişlikte tekrarlayın.
- **Sayfayı düzenle** ile bileşen ekleyin, taşıyın (fare ve ok tuşları), boyunu değiştirin, kaldırın ve hazır düzene dönün; yenilemeden sonra düzen korunmalı.
- Ayarlar → Düzen'de dört seçimi değiştirip her yüzeyi iki temada açın.
- Projeler listesi ve açılmış Yapı ağacı kullanılabilir alt boşluğa ulaşır; kısa pencerelerde denetimler erişilebilir kalır.
- Liste tablosunda uzun Türkçe adları, çok sorumluyu ve eylem düğmelerini denetleyin.

## Sekme simgesi ve marka

- Uygulamayı açık ve koyu işletim sistemi temasında açın; tarayıcı sekmesindeki
  pusula simgesi her ikisinde de okunaklı olmalı ve gövde çemberi ile ibre
  seçilebilmeli.
- Sekmeyi yer imlerine ekleyin ve 16 piksellik yer imi çubuğunda simgenin
  bulanıklaşmadığını doğrulayın. Uygulama pusula logosu ile aynı biçim dilinde
  olmalı; ilgisiz bir "M" harfi amblemi görünmemeli.
- Ağ sekmesinde simge için ek bir dosya isteği görünmemeli.

## Kurum dışı atama, koordinasyon ve bildirimler

Açık/koyu tema, normal/büyütülmüş yazı ve 1440/1280/760 piksel genişliklerde:

- Görev panelini açın: **Diğer birimlerden personel göster** anahtarı kapalı
  gelmeli ve liste yalnızca kapsam içi personeli göstermeli. Anahtarı açın; iki
  karakterden kısa yazıda istek gitmemeli, sonuçlar sınırlı kalmalı ve her satır
  adın yanında kurumsal yolu göstermeli. Aynı adlı iki kişi ayrı satır olmalı.
- Kapsam dışı bir kişi seçin: panel kaydetmenin **talep** oluşturacağını açıkça
  söylemeli. Kaydedin; görev sorumlusu listesinde o kişinin **görünmediğini**,
  Kanban/Özet/iş yükü sayılarının değişmediğini doğrulayın.
- Yönetici hesabıyla **Talepler → Atama Koordinasyonu** sekmesini açın. Ok
  tuşları ve Home/End ile dört sekme arasında gezinin. Arama, durum, proje,
  talep eden, sorumlu, kurumsal yol ve tarih süzgeçlerini deneyin; süzgeç
  değişince sayfa başa dönmeli.
- Satırı açın: pencerede dört eylem bulunmalı (**Onayla**, **Değişiklik İste**,
  **Reddet**, **Atamanın Kaldırılmasını İste**). Tab/Shift+Tab odağı içeride
  tutmalı, Escape kapatmalı ve odak çağırana dönmeli. Onaylayın; sorumlunun
  göreve gerçekten eklendiğini ve diğer sorumluların korunduğunu doğrulayın.
- Talep edenin zilinde sonucun göründüğünü, en fazla sekiz önizleme kuralının
  korunduğunu ve tarih talepleri ile atama bildirimlerinin **tek** listede
  birleştiğini doğrulayın. İkinci bir zil olmamalı.
- Bir göreve sorumlu ekleyin: eklenen kişinin zilinde bildirim çıkmalı, ekleyen
  kişi kendi işlemi için bildirim almamalı. Yalnızca açıklama/etiket değiştirip
  kaydedin; yeni bildirim çıkmamalı.
- **Sorumlulara e-posta bildirimi gönder** kutusunun kapalı açıldığını, panel
  kapatılıp yeniden açıldığında yine kapalı geldiğini ve işaretli kaydetmenin
  gözle görülür bir bekleme yaratmadığını doğrulayın. Demo Kipte gerçek posta
  gönderilmemeli.

## Sistem Yönetimi → Aktif Kullanıcılar

- Sekmeyi `SYSTEM_ADMIN` olmayan bir kullanıcıda görmemeli, adres satırından
  zorlandığında da veri gelmemelidir.
- Sekme kalan dikey alanı doldurmalı: sayfa gövdesi kaymamalı, yalnızca tablo
  kaymalı ve sütun başlıkları sabit kalmalı. 760 piksel genişlikte de yatay
  taşma olmamalı.
- "Aktif" tanımı (son 3 dakika) ekranda yazmalı. Göstergeler ile tablo satır
  sayısı tutarlı olmalı.
- Aynı kullanıcıyla ikinci bir sekme açın: ağ sekmesinde nabzın yalnızca **bir**
  sekmeden gittiğini ve tabloda kişinin **tek** satır olduğunu doğrulayın.
  Nabız gönderen sekmeyi kapatın; kısa süre sonra diğer sekmenin devraldığını
  görün.
- Sekmeyi arka plana alın: yoklama durmalı, geri dönünce hemen tazelenmelidir.

## Bilgin'de sesle yazma

Gerçek mikrofon, HTTPS adresi ve kurum içi konuşma modeliyle yapın.

- Mikrofona basın, izin verin, konuşun ve **Bitir**'e basın. Metin yazma alanına gelmeli, **gönderilmemeli**; düzeltip gönderin.
- Yarım bir taslağın ortasına imleci koyup konuşun: metin oraya girmeli, taslak değişmemeli. Gönderin yanındaki
  silgiye basın: yazma alanının tümü boşalmalı.
- Kayıtta **Vazgeç** ve Esc; çeviri sürerken **Vazgeç**. Tarayıcı sekmesindeki kayıt işareti her durumda sönmeli.
- İzni reddedin, mikrofon takılı değilken başlatın, hiç konuşmadan bitirin: her biri nedenini yazmalı, taslak durmalı.
- Konuştuktan sonra mikrofonu kayıt sürerken çıkarın: o ana kadarki konuşma yazıya çevrilip taslağa eklenmeli.
- 2 dakika konuşun: son 20 saniyede kalan süre yazmalı, kayıt kendiliğinden bitmeli ve metnin sonu da gelmeli.
- Görev kodu, tarih, kişi adı, kısaltma ve İngilizce terim söyleyin; yanlış yazılanları not edin.
- Ayarlar › Yapay zekâ'da üç satırın her seçeneğini iki temada ve telefonda deneyin.

## Kullanım Rehberi, yardım düğmesi ve rehberli turlar

Önce betikli tarayıcı kabulünü koşun: `node scripts/kurumsal-arayuz-kabul.mjs <dizin> kabuk [süzgeç]`. Üretim derlemesi ister, veriler
yapaydır.

| Süzgeç | Ne denetler? |
| --- | --- |
| `kabuk-renk` | Yardım menüsü, rehber, içerik önizlemesi, Liste turunun yedi adımı ve küçülmüş tur: iki temada, yedi vurguda ve yüksek karşıtlıkta boyanan renkler |
| `kabuk-rehber` | Yardım menüsü ve yazı, iki yerleşimde (`konular`, `yanda`) sekiz görünümde sığar; arama seçilen bölümü açar, odak kaybolmaz |
| `kabuk-tur-` | Liste turu yalnız klavyeyle baştan sona: her adımda sahne ölçülür, tur küçülür ve sürer, kapanınca açık menü, seçim ya da süzgeç bırakmaz |
| `kabuk-tur-studyo` | Yönetici Raporu turu gerçek hizmet akışıyla açılan stüdyoda gezilir ve rapor oluşturmaz |

Ardından elle, iki temada, 1440×900, 1280×720 ve 390×844 boyutlarında:

- Her sayfada üst çubuktaki soru işaretini açın: o sayfanın turu, bölümleri ve yazısı gelir. Kullanım Rehberi'nde ve Sistem Yönetimi'nde düğme yoktur.
- Bir turu baştan sona izleyin: aydınlık bölge anlatılan yeri gösterir, adlar birbirine ve alttaki banda binmez, yazı kesilmez.
- Açık bir menüyü anlatan adımda **Küçült ve dene**'ye basın: menü kapanır, sayfa kullanılır, **Sürdür** aynı adıma döner.
- Turu yarıda kapatıp yardım menüsünü açın: **Turu sürdür** kaldığınız bölümü yazar. Bitirince **Turu yeniden izle** olur.
- Tur açıkken ve küçükken tema değiştirin, küçükken başka sayfaya geçip sürdürün: tur kendi sayfasına döner.
- Tur bitince açık pencere, seçili satır, süzgeç ya da değişmiş görünüm tercihi kalmaz. Kayıt, talep ve taslak oluşmaz.
- Çalışan, takım lideri, müdür, direktör, sektör başkanı ve proje sorumlusu hesaplarında **Sizin rotanız** düzeye uyar; açılamayan sayfanın turu görünmez.
- Sistem yöneticisiyle altı kitleyi önizleyin: sıra ve adımlar değişir, sayfalardaki veriler ve ilerleme değişmez.
- Tarayıcı kaydını temizleyip karşılamayı açın: üç sayfa düzeye uyar, yenileyince aynı adımdan sürer, son adımdaki tur önerisi çalışır.
- **Animasyonlar** kapalıyken, işletim sistemi hareketi azaltırken ve zorunlu renklerde turun her adımı okunur ve tamamlanır.

## Kanban sorumlu süzgeci ve hedef sıralaması

- Sorumlu seçicisi Direktörlük/Müdürlük/Birim ile **aynı satırda** olmalı.
  1280 ve 760 pikselde denetimler sıkışarak sarmalanmalı, hiçbiri kesilmemeli.
- Aynı adlı iki çalışanın ayrı seçenek olduğunu doğrulayın. Arama ve kurumsal
  seçimle birlikte çalıştığını, sütun sayaçlarının süzülmüş kümeyi saydığını ve
  **Filtreleri temizle** ile sıfırlandığını kontrol edin.
- Her sütun başlığında sıralama düğmesi sayacın yanında ve aynı satırda
  olmalı. Varsayılan artan olmalı; tıklayınca yön değişmeli ve **yalnızca o
  sütun** etkilenmeli. Hedefi olmayan görev her iki yönde de en altta kalmalı.
  Düğmenin ipucu/erişilebilir adı yönü söylemeli; klavyeyle ulaşılabilmeli.
- `prefers-reduced-motion` açıkken yeni denetimler animasyon üretmemeli.
