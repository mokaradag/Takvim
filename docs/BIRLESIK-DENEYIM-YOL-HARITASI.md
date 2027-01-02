# Birleşik Deneyim Yol Haritası

Bu belge, MERGEN Rota arayüzünün tek ve kademeli bir ürüne dönüştürülmesinin **yetkili yol haritasıdır**:
kapsam, sıra, karar kapıları, korunacak yetenekler ve ilerleme kaydı buradadır. Başka belgelerin
sözleşmelerini yinelemez. Çelişkide güvenlik ve yetki için [Yetkilendirme Modeli](YETKILENDIRME-MODELI.md),
biçimlendirme için [Biçimlendirme Mimarisi](ARAYUZ-BICIMLENDIRME-MIMARISI.md), bugünkü davranış için
[Arayüz Davranışları](ARAYUZ-DAVRANISLARI.md) geçerlidir.

**Güncel durum:** Aşama 0–7 `main` dalında. Aşama 8 (Bilgin'de sesle yazma) ve onun üstüne kurulan Aşama 9 (rehberli öğrenme) doğrulandı,
ürün sahibinin incelemesinde; denenemeyenler ilgili bölümlerin sonundadır.

**Durum sözlüğü:** PLANLANDI · KARAR BEKLİYOR · SÜRÜYOR · UYGULANDI (kod var, kapılar koşmadı) ·
DOĞRULANDI (kapılar geçti) · ERTELENDİ · DENENMEDİ.

---

## 1. Hedef ve değişmezler

Kullanıcı kip seçmez. Herkes aynı ürünü açar; ayrıntı ihtiyaç duyulduğunda yerinde açılır.

Her aşamada geçerli olan sınırlar:

- Yeni API ucu, tablo, servis, bağımlılık, arka plan işi veya özellik bayrağı eklenmez. Gerekirse ayrıca
  gerekçelendirilir ve ürün sahibinin onayına sunulur.
- Role göre gösterim **yetki değildir**. Her bileşen, kullanıcının zaten yetkili olduğu anlık görüntüden
  hesaplanır; sunucu sınırları değişmez.
- CSP, Markdown temizliği, belge ayrıştırma, oturum ve kimlik bilgisi korumaları zayıflatılmaz.
- Plan verisi sessizce yeniden yazılmaz. Alan gizlemek, alanı silmek veya eşitlemek anlamına gelmez.
- Demo / Gerçek Sistem ayrımı bir **veri kaynağı** seçimidir, kullanım kipi değildir; kaldırılmaz.
- **Alan türleri ve kayıtlı veri değişmez** (ürün sahibi kararı, 2026-12-22). Etiket katalogdan seçilen açılır liste
  kalır; her alan bugünkü denetim türünü, izin verilen değerlerini ve kayıt yolunu korur. Tablo ve çizelgelerdeki
  düzenleme yeteneklerinin kaybı gerileme sayılır.
- Üzerine yazan stil dosyası, eski ve yeni kabuğun kalıcı birlikte yaşaması ve kullanılmayan kod kabul edilmez.

---

## 2. Aşama 0 bulguları

Taban: `main@234097da`. Ölçümler kapsayıcıda, üretim derlemesi ve sentetik demo verisiyle alındı.

### 2.1 Taban ölçümleri

| Ölçüm | Sonuç |
| --- | --- |
| `npm run build` | Geçti, 43,9 sn |
| `npm test` | 9.143 test geçti, kalan veya atlanan yok, 243 sn |
| `npm run lint` | Uyarı ve hata yok |
| Soğuk açılıştan kullanılabilir panoya | 501 ms (480–529) |
| İlk içerikli boyama | 448 ms (436–452) |
| Sayfa geçişi: Görevler / Gantt / Özet | 112 / 120 / 99 ms |
| Görev çekmecesinin açılması | 116 ms (100–155) |
| Açılışta aktarılan JS / CSS | 448 kB / 55 kB, 18 istek |
| Panodaki DOM düğümü | 1.100 |

Süreler yerel sunucuda beş koşunun ortancasıdır; mutlak değer değil, sonraki aşamalar için karşılaştırma
tabanıdır. Kurumsal ağ ve gerçek veri hacmi bu ölçümlerin kapsamında değildir.

### 2.2 Kullanım sorunları

1. **İlk işe kadar üç kapı.** Veri kipi, çalışma kipi ve karşılama ekranı art arda gelir; hiçbiri kullanıcının
   işini göstermez.
2. **Hiyerarşi ters.** Her kart, KPI ve tablo başlığında doygun mavi şerit vardır. Sayfanın en baskın öğesi
   içerik değil çerçevedir.
3. **On iki öğelik düz gezinme.** Aynı görev kümesinin beş görünümü (Görevler, Gantt, Kanban, Takvim, Proje
   Yapısı) ayrı ürünler gibi listelenir; seçim ve süzgeç bağlamı geçişte kaybolur.
4. **Kip, bir kullanıcı sorunu çözmez.** Kullanıcıya "ne kadarını görmek istersiniz" sorusu, yanıtını bilemeyeceği
   anda sorulur. Kipler arasında tarih anlamı, sütunlar ve KPI tanımları da değişir.
5. **Yeni görev ağır, hızlı giriş gizli.** Tam çekmecede yaklaşık 37 denetim vardır; proje ve sorumlu,
   kullanıcı seçmeden doldurulur. Hızlı giriş yalnız Temel Kipte, Takvim'in bir sekmesindedir.
6. **Tablo taranamıyor.** Görevler satırları 60–80 px arasında değişir; 1440 px genişlikte Bitiş sütunu sabit
   işlem sütununun altında kalır. Durum, öncelik ve ilerleme üç ayrı renkli sütundur.
7. **Gantt geç başlar.** İlk çubuğa kadar iki araç şeridi, tekrarlanan aralık metni ve gösterge yaklaşık 300 px yer
   tutar.
8. **Sürekli bakım bilgisi.** Son güncelleme denetimi, sorun yokken de üst çubukta durur.
9. **Hareket tercihi belirsiz.** `reduceMotion` varsayılanı `true` olduğundan hareket herkes için kapalıdır; buna
   karşın sayaçlar (`AnimatedNumber`) bu tercihe bakmadan 700 ms boyunca sayar.
10. **Demo verisinde projeler arası bağımlılık** (`t14 → t11`) vardır; proje kapsamlı CPM bunu desteklemediği için
    Altyapı projesinin çizelgesi Demo'da geçersiz görünür.

### 2.3 Yüzey envanteri

| Yüzey | Karar | Gerekçe ve hedef |
| --- | --- | --- |
| Veri kaynağı seçimi | KORU, sadeleştir | Karşılama akışının içine alınır |
| Kip seçimi (`ModeChooser`) | KALDIR | §4'teki geçişle |
| Karşılama (`WelcomeScreen`) | YENİDEN TASARLA | Üç kısa adım, atlanabilir |
| Üst çubuk, kenar çubuğu | YENİDEN TASARLA | Karar 1 |
| Son güncelleme denetimi | BİRLEŞTİR | Bayat, çevrimdışı, yeniden deneme ve yazma hatası bildirimleri korunur; sağlıklı durum sessizdir |
| Özet | YENİDEN TASARLA | Role göre ana sayfa ve denetimli bileşen kataloğu |
| Görevler, Gantt, Kanban, Takvim | BİRLEŞTİR | Tek "Plan" çatısı, ortak süzgeç ve seçim; görünüm kimlikleri ve derin bağlantılar korunur |
| Proje Yapısı | BÖL | WBS ağacı Plan'ın "Yapı" görünümü olur; proje tanımı ve portföy "Projeler"de kalır |
| `SimpleTasksView`, `SimpleTaskDrawer`, `SimpleModePanel` | BİRLEŞTİR, sonra KALDIR | Kademeli açılan tek düzenleyici |
| `TaskDrawer` | YENİDEN TASARLA | Aynı taslak ve kayıt sözleşmesi, yeni düzen |
| `ReadOnlyTaskDrawer` | BİRLEŞTİR | Aynı düzenleyicinin salt okunur hâli |
| Talepler, bildirimler | YENİDEN TASARLA | Karar akışı ve yetki aynen |
| Raporlar, Görev Hareketleri | YENİDEN TASARLA | Aşama 4 |
| Yönetici Raporu Stüdyosu | YENİDEN TASARLA | Aşama 4, Karar 8 |
| Ekip | YENİDEN TASARLA | Aşama 2 |
| Bilgin | YENİDEN TASARLA | Aşama 5, Karar 7; kanıt, atıf ve yetki motoru aynen |
| Ayarlar, Kullanım Rehberi | YENİDEN TASARLA | Birincil gezinmeden hesap menüsüne iner; kip bölümleri kalkar |
| Sistem Yönetimi | KORU | Yalnız yöneticiye, ayrı bölüm; görsel uyum Aşama 6 |
| Komut paleti, kısayollar, dışa aktarma | KORU | Yeni kabuğa bağlanır |
| Karar Destek (öngörü, senaryo, dengeleme) | EKLE | Aşama 7, Karar 11 |
| Ürün yönetimi yetenekleri | ERTELE | Karar 9 |

### 2.4 Korunacak yetenekler

CPM (FS, SS, FF, SF ve gecikme), kritik yol, bolluk, baz plan karşılaştırması, çalışma takvimleri, WBS
sürükleme kuralları ve toplamları, tekrarlayan görev serileri, plan–hedef–gerçekleşen tarih ayrımı, kilometre
taşları, etiket kataloğu, toplu işlemler, sütun süzgeçleri, sayfalama, organizasyon süzgeci, çalışma alanı ve
portföy bağlamı, bitiş/termin değişiklik talepleri, atama koordinasyonu, hatırlatma derin bağlantıları
(`?gorunum=gorevler&gorev=…`), Outlook, dışa aktarma, sürüm çakışması ve kaydedilmemiş değişiklik koruması,
salt okunur ve sınırlı atama akışları.

### 2.5 Teknik borç

- `AppShell.jsx` (647 satır) gezinme, tercih, derin bağlantı, katman ve kip geçişini birlikte yönetir.
- `TaskDrawer.jsx` 1.682 satırdır; aynı görevin üç ayrı çekmecesi vardır.
- Kip bilgisi beş arayüz dosyasında ve ek profillerde dallanır; 24 test dosyası kipe değinir.
- Yaklaşık 11.500 satır CSS vardır; kart başlığı şeridi ve kip çeşitlemesi bu dosyalara dağılmıştır.

---

## 3. Ürün mimarisi

**Kademeli açılım.** Her yüzeyde üç düzey vardır: *şimdi gereken* (ad, sorumlu, termin, durum), *planlarken
gereken* (plan tarihleri, WBS, bağımlılık, tekrar), *çözümlerken gereken* (bolluk, kritik yol, baz plan). İkinci ve
üçüncü düzey yerinde açılır, tercih kalıcı olur. Gizli ama dolu bir alan özetle belirtilir; örneğin
"Plan ayrıntıları, 14–28 Ara, 2.1 Backend".

**Gezinme.** Günlük iş: Ana sayfa, Plan, Talepler. İzleme: Raporlar, Ekip, Projeler. Ayarlar, rehber ve tema hesap
menüsündedir. Sistem Yönetimi yalnız yöneticide, ayrı bölümde görünür.

**Role göre ana sayfa.** Öneri, istemcinin bugün zaten aldığı bilgiden türetilir: yönetici kapsamı, proje
sorumluluğu, atanan işler. Kullanıcı öneriyi değiştirebilir. Seçim yalnızca ilk açılan düzeni belirler.

**Kişiselleştirme.** Yerleşik katalogdaki bileşenlerin kimliği, sırası ve genişliği var olan tercih nesnesinde
(`mergen_rota_tweaks_v1`) saklanır. Görev, kişi veya proje verisi yazılmaz. Cihazlar arası eşitleme sunucuda
kalıcılık gerektirir ve bu yol haritasının dışındadır (Karar 10).

**Tasarım dili.**

- Kurumsal mavi eylem ve seçimdir. Turuncu yalnızca "bugün" anlamına gelir. Kırmızı yalnızca gecikme ve hatadır,
  her zaman metin veya biçimle birlikte kullanılır. Kritik yol mürekkep rengindedir; gecikme sanılmaz.
- Durum ve ilerleme tek kadranda birleşir: boş halka, dolan dilim, onay işareti, kırmızı halka.
- Kart, grafik ve tablo başlığında dolgulu şerit yoktur; MERGEN Bilge ile ortak olan kurumsal mavi üst çubuktadır.
  Ayrım önce boşluk, sonra ince çizgiyle kurulur; kutu yalnız taşınabilir nesneler içindir.
- Açık ve koyu tema ayrı ayrı seçilir. Metin karşıtlığı en az 4,5:1, işaret karşıtlığı en az 3:1'dir ve çözülmüş
  renkler üzerinde ölçülür.
- Grafik renkleri MERGEN Bilge ile ortaktır: açık `#145ec1 #d9480f #00908a #c08500 #7a41af`, koyu
  `#5f99ed #e77140 #12a7a7 #c3972a #a272d4`. İki küme de renk körlüğü ve karşıtlık denetiminden geçti.
- Yedigen her zaman kırpıktır, sürekli hareket etmez ve yalnız karşılamada canlanır.

---

## 4. Temel / Kapsamlı ayrımının kaldırılması

Kipler yalnızca görünürlüğü değil, bazı **anlamları** da değiştiriyor. Birleştirme bu farkları tek tek kapatır.

| Fark | Risk | Birleşik kural |
| --- | --- | --- |
| Pano tarih aralığı: termin (Temel) / etkinlik (Kapsamlı) | KPI sayıları sessizce değişir | Aralık süzgecinin hangi tarihi okuduğu görünür bir seçimdir; varsayılan termin |
| Hızlı giriş plan başlangıcı, plan bitişi ve termini aynı güne yazar | Plan boş sanılır | Davranış korunur ve açıkça yazılır: "Plan tarihleri terminle aynı gün" |
| Temel düzenleme üç tarihi yalnızca eşitlerse birlikte taşır | Elle kurulmuş plan bozulur | Aynı koşul korunur; plan elle değiştiyse termin planı taşımaz |
| Takvim yalnız termin gününü gösterir | Kapsamlı kullanıcı süreyi kaybeder | Termin varsayılan, plan süresi görünüm seçeneği |
| `syncKeywordCatalog` yalnız Temel kayıtta | Etiket kataloğu ayrışır | Tek kayıt yolu, tek kural; kural testle sabitlenir |
| Sınırlı atama akışında termin zorunlu | Yetkisiz veya eksik kayıt | Aynı doğrulama; sunucu kararı değişmez |
| Plan bütünlüğü denetim kümeleri farklı | Eski Temel kullanıcıya gürültü | Plan ayrıntısı kullanılmayan işlerde plan uyarısı gösterilmez |

**Geçiş (uygulandı).** Saklanan `appMode` bir kez okunur: `simple` → Ana sayfa, kapalı plan ayrıntıları ve gizli
Başlangıç/Bitiş/İlerleme sütunları; `advanced` → bugünkü sütunlar ve açık plan ayrıntıları. Ardından anahtar yazılmaz
olur. Tema, yoğunluk ve vurgu tercihleri korunur. Görev verisine dokunan bir göç yoktur.

**Kapanış.** Birleşik düzenleyici Aşama 1'e alındığı için kip ekranları bu aşamada silindi; eski ve yeni ekran birlikte
yaşamadı. Hızlı giriş formunun, dokunulmamış plan tarihlerini proje veya gün değişiminde yeniden kurması
taşınmadı: yeni görev penceresi, çekmece gibi, taslağın tarihlerini korur ve kapalı bölümde gösterir.

## 5. Tasarım yönleri

Üç yön de aynı demo verisi, tarih kuralları ve CPM motoruyla çalışan etkileşimli bir prototipte kuruldu. Prototip
depoya eklenmedi. Denetim: 55 sahnede, iki temada WCAG 2.2 A/AA kuralları; 15 uçtan uca etkileşim. Açık kalan tek
bildirim, yatay kaydırmayla sabit sütunun altına giren bir çizelge çubuğudur.

| | A · Pusula | B · Güverte | C · Masa |
| --- | --- | --- | --- |
| Düşünce | Zaman merkezde | Göstergeler merkezde | İş listesi merkezde |
| Ana sayfa | Tek cümlelik durum ve role göre değişen zaman şeridi (**Ufuk**); altında düzenlenebilir iki bölüm | Tamamı taşınabilir bileşen panosu | Dikkat isteyenlerden başlayan iş kutusu |
| Gezinme | Gruplu lacivert kenar çubuğu, daralır | Mavi üst çubuk, kenar çubuğu yok | Simge rayı ve bağlam sütunu |
| Yeni görev | Yazım kutusu: `#mobil @ayşe cuma !yüksek`; "Planla" ayrıntıyı açar | İki sütunlu tam form | Sağdaki sabit bölmede |
| İleri özellik | Yerinde açılır; Plan'ın beş görünümü | Formda ve panoda hep görünür | Bölmede; klavye öncelikli |
| Güçlü yanı | Rota'ya özgü; çalışan ve müdür aynı dili okur; Bilge ile kardeş | En tanıdık; Gantt'a en geniş alan | En yoğun, en hızlı art arda işleme |
| Bedeli | Ufuk yeni bir bileşendir, yoğun veride sınır ister | Genel pano görünümüne en yakın; düzen işini kullanıcıya bırakır | Ara sıra giren kullanıcıya soğuk; dar ekranda bölme sığmaz |
| Mimari etki | Kabuk ve ana sayfa yenilenir, içerik görünümleri korunur | Kabuk en az, pano en çok değişir | Bütün görev yüzeyleri bölme düzenine geçer; en yüksek gerileme riski |

**Seçim: A** (ürün sahibi, 2026-12-22). Koşulları:

1. Kurumsal temada üst çubuk MERGEN Bilge ile aynı biçimdedir.
2. Açık iş ve geciken gibi KPI kartları, üzerine gelince ayrıntısıyla varsayılan olarak görünür.
3. Yönetici isterse müdürlüğünü ekip lideri gibi görür (Ekibim odağı).
4. Liste'de hızlı süzgeçler bulunur; sütun süzgeçleri korunur.
5. Gantt, Yapı ve öteki tablo/çizelgelerde bugünkü düzenleme yetenekleri korunur; kurumsal salt okunur ağacın yanında
   kullanıcının kendi dağılım ağacı çalışır.
6. Alan türleri ve kayıtlı veri değişmez (§1).
7. Ekip sayfası daha yetenekli olur (Aşama 2).

Gerekçe: Rota'nın ayırt edici bilgisi tarih ve bağımlılıktır; ana sayfayı bunun üzerine kurar. B'nin bileşen
kataloğu ve C'nin `j`/`k` ile gezinmesi A'ya sonradan eklenebilir, tersi daha pahalıdır.

**Karşılama hareketi.** Üçü de kurumsal konturu kullanır, 1–2 saniyede biter ve durur. *1 Çizim*: hatlar içten dışa
çizilir. *2 Açılım*: konturlar merkezden açılır. *3 Adımla*: hareket ilerlemenin kendisidir, her adımda yeni
katmanlar belirginleşir. **Seçim: 1 ve 3'ün birleşimi.** Her adımda yeni hatlar çizilir; şekil adımdan adıma yer
değiştirmez. Kurumsal temada yalnızca bir çeyreği görünür. Hareketi azaltma isteyen ortamda duruk gelir.

---

## 6. Aşamalar

### Aşama 0 — Keşif ve tasarım yönü · DOĞRULANDI

Denetim, taban ölçümleri, prototip ve bu belge tamam. Karar 1, 2 ve 6 verildi.

### Aşama 1 — Birleşik deneyim temeli · DOĞRULANDI

- **Kabuk:** Bilge ile aynı kurumsal üst çubuk, üç kümeli gezinme, Plan çatısı ve beş görünüm, durum bildiren sessiz
  yenileme denetimi.
- **Karşılama:** Veri kaynağı ve dört adım (selamlama, odak, görünüm, ilk görev). Selamlama güne ve kişiye göre yazılır,
  sürüm haberi taşımaz.
- **Günün özeti:** Geri dönen kullanıcıya günde bir kez; önerildiği biçimde uygulandı.
- **Ana sayfa:** Durum cümlesi, KPI kartları, İşlerim / Ekibim / Projeler odağı ve zaman şeridi; bugünkü grafik ve
  sağlık kartları korunur.
- **Plan · Liste:** Hızlı süzgeçler, sütun seçimi, sıkı satırlar; sütun süzgeçleri, toplu işlemler ve sayfalama aynen.
- **Yeni görev penceresi:** Kısa pencere ve aynı taslağı sürdüren çekmece.
- **Kip ayrımının kaldırılması:** Tercih geçişi ve §8'deki silmeler.
- **Seçim denetimleri:** Bölümlü seçim ve aç/kapa anahtarı bütün uygulamada tek tasarımdır; dolu mavi dilim kalktı.
- **Ortak görsel dil:** Kart, grafik, tablo ve ipucu başlıkları sadeleşti (ürün sahibi isteği, 2026-12-22); bütün
  sayfalar ortak stilden aldığı ölçüde hafifledi. Sayfa sayfa tasarım sonraki aşamalardadır (bkz. yüzey listesi).
- **Değişmeyen:** Sunucu, API, veritabanı, bağımlılıklar, yetki denetimleri ve Gantt/WBS/Kanban iç davranışı.

Doğrulama özeti §10'dadır.

### Aşama 2 — Günlük iş ve kişisel ana sayfa · DOĞRULANDI

- **Kapsam:** Yeni bileşen dili (aşağıda), bileşen kataloğu ve düzenleme (sürükleme ve klavye eşdeğeri, genişlik, varsayılana dönüş); görev
  çekmecesinin yeni düzeni; daha yetenekli Ekip sayfası (kişi yükü, çakışma ve gecikme, doğrudan atama); Talepler ve
  koordinasyon.
- **Bağımlılık:** Aşama 1. **Kapı:** Karar 3, 4, 5.
- **Güvenlik:** Sınırlı atama, salt okunur ve yönetici kapsamı için var olan testler korunur, yeni düzenleyiciye bağlanır.
- **Kabul:** Üç tarih kuralının (§4) gerileme testleri; aynı görevin eski ve yeni düzenleyicide aynı kaydı üretmesi;
  §8'de kip satırlarının kapanması.
- **Aynı değişiklikte öne alınanlar:** açılış ekranı, büyük proje başarımı, Gantt çizgi dili ve ölçekleri, bütün
  tablolarda sütun süzgeçleri, Ayarlar ve Sistem Yönetimi'nin sadeleşmesi.

Seçenek sunulan yüzeylerde önerilen biçim varsayılandır, ötekiler Ayarlar → Düzen'den seçilir (§7, karar 3–5b).
Prototip üzerindeki yorumlardan çıkan ortak kurallar:

- Kilometre taşı her yerde aynı boyda elmastır.
- Durum renkli simgeyle, öncelik çubuk işaretiyle okunur; yazıyı yalnızca Geciken, Riskli ve Reddedildi renklendirir.
- Bugün ince turuncu kesikli, termin ince noktalı çizgidir (gecikende kırmızı); aralıklar sıktır.
- Her tablonun her sütunu süzülür. Sunucuda sayfalanan üç tablonun sınırı
  [Arayüz Davranışları](ARAYUZ-DAVRANISLARI.md#tablo-süzgeçleri) belgesindedir.
- **Yeni görev** üst çubukta sade bir "+", Liste araç çubuğunun sonunda sakin tonlu bir düğmedir.

### Büyük projeler

Üretimde bir proje üç ayda 1.800 göreve ulaştı; uzun projelerde on binlercesi beklenir. İlke dört cümledir:
**yalnız ekrandakini çiz, ucuz ve bir kez hesapla, veriyi sessizce kırpma, bugünkü işle aç.**

- Gantt, Kanban, Liste ve listeli bileşenler yalnız görünen satırları çizer (`useVisibleWindow`). Bağımlılık oku, iki
  ucundan en az biri çizilen banttaysa çizilir. Toplam, süzgeç, dışa aktarma ve kritik yol her zaman bütün veriden gelir.
- Kritik yol, tatilli takvimde uzun projelerde iş sınırına takılıp sonuçsuz kalıyordu (1.800 görev, 10 yıl:
  2.285 ms ve hata). Artık 63 ms'de tamamlanır; eski ve yeni sonuç 62.712 rastgele karşılaştırmada aynıdır.

| Görünüm | 2.000 görev: önce → şimdi | 10.000 görev: önce → şimdi |
| --- | --- | --- |
| Gantt, açılış | 2.544 → 907 ms | 11.309 → 1.739 ms |
| Gantt, sayfadaki öğe | 41.428 → 1.646 | 166.546 → 1.532 |
| Gantt, arama kutusunda bir tuş | 320 → 55 ms | 1.461 → 186 ms |
| Kanban, açılış | 2.632 → 1.035 ms | 12.463 → 1.542 ms |
| Ana sayfa, açılış | 1.011 → 919 ms | 3.566 → 1.531 ms |
| Liste, açılış | 1.139 → 941 ms | 3.535 → 1.639 ms |
| Ekip, açılış | 905 → 930 ms | 3.282 → 1.304 ms |
| Raporlar, açılış | 979 → 871 ms | 3.604 → 1.614 ms |

Ölçüm: üretim derlemesi, yapay veri, aynı makine. 10.000 görevli Gantt'ta 800 piksellik bir kaydırma adımı yaklaşık
40 ms sürer; oklar ekrandakilerle sınırlanmadan önce 543 ms idi.

**Eski görevler istenince yüklenir** (ürün sahibinin onayıyla). İlk yüklemede her 1.000 görev yaklaşık 1 MB taşır.
Bir yıldan önce bitmiş, bağımlılığı ve yinelemesi olmayan görevler en az 500 olduğunda açılış yanıtından ayrılır.
Yeni uç, tablo veya saklama yoktur; yetki kararı değişmez, ayırma ondan sonra yapılır. Davranış:
[Eski tamamlanmış görevler](ARAYUZ-DAVRANISLARI.md#eski-tamamlanmış-görevler). Yerel SQL Server'da, üç yıla yayılan
10.000 yapay görevle yanıt 10,3 MB'tan 6,7 MB'a indi; proje yaşlandıkça fark büyür.

### Aşama 3 — Profesyonel planlama · DOĞRULANDI

Kapılar kapsayıcıda, yapay veri ve yerel SQL Server 2022 ile geçti; kurumsal ortamda henüz denenmedi (§9).

- **Gantt:** Portföy ve proje Gantt'ı tek bileşene indi. Üç düzen, istenince eklenen on altı sütun ve her sütunda
  süzgeç ile sıralama, basılı tutup kaydırma, eylem menüsü, zengin ipucu.
- **Sürükleyerek planlama:** Yalnız seçili görevde ve yalnız plan tarihlerinde. Bırakınca yeni tarihler ve etkisi
  yazılır, **Kaydet** denmeden kayıt oluşmaz. Termini yazamayan kişi mevcut talep akışına gider. Ardıllar
  kendiliğinden kaymaz.
- **CPM sunumu:** Kritik yol, bolluk ve öncül–ardıl ilişkileri ortak motorun çıktısıdır. Hesaba girmeyen görev ve
  nedeni **notlar** panelinde yazar.
- **Yapı:** Ağaç, sürükleme, klavye eşdeğeri, görev taşıma ve geri alma. Üst düğüm değişikliği yeni kodu göstererek
  sorar.
- **Kanban:** Pano, Akış ve Renkli. Akış'ın ek sütunları kayıttan türetilir; saklanan durum üç değer olarak kalır.
- **Takvim:** Termin, Plan ve Renkli. Çok günlük iş haftalar boyunca kesintisiz çizilir.
- **Projeler:** Bütün projelerin tablosu ve üç sekmeli proje sayfası (Özet, Ekip, Tanım). Ekip sekmesi Aşama 2'nin yük
  haritasını kullanır; rakam kapasite değil açık iş sayısıdır.
- **Durum tutarlılığı:** Yapılacak'a dönen görevin ilerlemesi her yolda %0 olur ve gerçekleşen tarihleri boşalır.
  Kural `normalizeTaskLifecycle` içindedir; istemci ve SQL sınırı aynı işlevi kullanır. Bütün yazma yolları sınamayla
  sabitlendi, görev penceresinde geri alınan durumdan sonra girilen ilerlemenin kaybolması düzeltildi. Kayıtlı eski
  satırlar yeniden yazılmaz.
- **Kabuk:** Proje bağlamı üst çubukta tek satıra indi, kapalı kenar çubuğunun simgeleri ortalandı.

**Değişmeyen:** CPM hesap kuralları, sunucu, API, veritabanı şeması, bağımlılıklar, yetki kararları, dışa aktarma ve
raporlar. Yeni saklama anahtarı yoktur; düzen seçimleri var olan tercih nesnesindedir.

**Korunan sözleşmeler:** sürüm denetimli görev kaydı, bitiş ve termin değişiklik talebi, sınırlı atama, salt okunur
kurumsal ağaç, plan–termin–gerçekleşen ayrımı, derin bağlantılar.

**Sunum doğrulaması:** Motor çıktısı 600 rastgele ağda tabanla aynıdır. Düzen, sıralama, süzgeç ve katlama zamanlama
sonucunu değiştirmez (`cpm-sunum-esdegerligi.test.mjs`).

**Başarım:**

| Ölçüm | 2.000 görev: önce → şimdi | 10.000 görev: önce → şimdi |
| --- | --- | --- |
| Gantt'ı açma | 229 → 112 ms (−%51) | 602 → 163 ms (−%73) |
| Gantt açılırken arayüzün beklediği süre | 153 → 39 ms (−%75) | 527 → 92 ms (−%83) |
| Gantt dikey kaydırma, karelerin %95'i | 20,5 → 18,5 ms | 19,0 → 17,9 ms |
| Gantt ölçeğini değiştirme (Yıl) | 33 → 16 ms (−%53) | 55 → 15 ms (−%72) |
| Gantt'ta arama | 91 → 52 ms (−%43) | 247 → 155 ms (−%37) |
| Kanban'ı açma | 151 → 71 ms (−%53) | 272 → 161 ms (−%41) |
| Kanban'dan görev açma | 97 → 72 ms (−%26) | 142 → 101 ms (−%29) |
| Takvim'i açma | 46 → 65 ms (+%42) | 45 → 44 ms (−%2) |
| Projeler'i açma | 31 → 35 ms (+%11) | 29 → 37 ms (+%28) |
| Yapı'yı açma | 46 → 46 ms | 44 → 34 ms (−%22) |
| Soğuk açılış | 894 → 897 ms | 1.590 → 1.581 ms |
| Bellek | 12,2 → 12,5 MB | 22,5 → 22,4 MB |

Üretim derlemesi, **yapay veri**, aynı makine, iki sürüm dönüşümlü, üç koşunun ortancası; üretim verisiyle ölçülmedi.
Takvim ve Projeler'deki artış bir iki ekran karesidir, arayüzü bekleten iş oluşmaz: Takvim çok günlük işleri, Projeler
bütün projelerin toplamlarını artık açılışta yerleştirir. Açılışta aktarılan JS aynıdır (gzip 90,3 kB); bütün
ekranların toplamı JS'de 849 → 876 kB, CSS'te 74 → 79 kB oldu. Açılıştaki istek ve SQL sorgusu sayısı değişmedi.

### Aşama 4 — Çözümleme ve raporlama · DOĞRULANDI

Raporlar, Görev Hareketleri ve Yönetici Raporu Stüdyosu yeniden kuruldu; yeni görev penceresi iki görünüm kazandı.
Güncel davranış [Arayüz Davranışları](ARAYUZ-DAVRANISLARI.md) belgesindedir.

- **Raporlar:** Ana sayfanın bileşen motoru kullanılır: 24 bileşen, dört hazır sayfa (Genel, Teslim, Risk, Projeler), üç
  düzen, yerinde düzenleme, geniş görünüm ve her grafiğin tablosu.
- **Görev Hareketleri:** Gün gün akış varsayılandır, tablo düzeni **Defter** Ayarlar'dadır. Göreve basınca son bir yılın
  kaydı yan panelde açılır. Sayfalama, süzgeç ve yetki sunucudadır; kişi sıralaması yapılmaz.
- **Yönetici Raporu:** İzle grubunda kendi sayfasıdır. Menüyü yöneticiler ile sistem yöneticileri görür; bu yalnızca
  gösterimdir, sunucu yetkisi değişmedi.
- **Stüdyo:** Belge ortada, ayarlar sağda, aşamalar tek ince çizgidedir. Üç bölmeli **Atölye** Ayarlar'dadır. Yerleşim
  pencereye değil Stüdyo'ya kalan yere göre seçilir.
- **Geçişler:** Belge, sunucudan gelen olaylarla bölüm bölüm oluşur. Yüzde ya da tahmini süre yazılmaz. Hata ve iptal
  ayarları ve kaynakları korur; başka sayfaya geçmek üretimi durdurmaz.
- **Yeni görev:** **Sade** ve **Ayrıntılı** aynı pencerenin iki görünümüdür. Ayrıntılı bütün alanları açar; ayrı bir
  pencereye geçilmez. Tercih karşılamada canlı örnekle, Ayarlar'da çizimle seçilir. Seçim yapmayanda Ayrıntılı gelir.
- **Hareket:** Yeni kullanıcıda animasyonlar açık, hareketi azaltma kapalıdır; işletim sistemi tercihi önceliklidir.

**Bilerek değişen anlamlar** (ürün sahibi onayıyla):

| Konu | Önce | Şimdi |
| --- | --- | --- |
| Ortalama çevrim süresi | Planlanan süreden hesaplanıyordu | Yalnız gerçekleşen başlangıç ve bitişten; tarihi olmayan görev sayılmaz ve sayısı yazılır |
| `planDetails` tercihi | Ana sayfadaki plan bileşenlerini de gizliyordu | Yalnız görev penceresini etkiler |
| Hareket yanıtı | Hazır tümce | Aynı yanıtta ek `parts` alanı (alan, önce, sonra); sorgu ve yetki aynı |
| Rapor dönemi | Yalnız kapanmış dönem, varsayılan geçen hafta | İçinde bulunulan hafta da seçilir ve varsayılandır; ölçüler veri anına kadardır, karşılaştırma yapılmaz |
| Hesaplanamayan oran | %0 | “—” |

**Değişmeyen:** yetki kararları, API uçları, veritabanı şeması, bağımlılıklar, rapor hesapları, belge üretimi, kanıt ve
atıf denetimi, belge ayrıştırma güvenliği. Yeni saklama anahtarı yoktur; seçimler var olan tercih nesnesindedir.

**Başarım:**

| Ölçüm | 2.000 görev: önce → şimdi | 10.000 görev: önce → şimdi |
| --- | --- | --- |
| Raporlar'ı açma | 89 → 69 ms (−%22) | 224 → 220 ms |
| Süzgeç: Son 90 gün | 39 → 30 ms (−%23) | 110 → 102 ms (−%7) |
| Süzgeç: Tümü | 50 → 39 ms (−%22) | 195 → 171 ms (−%12) |
| Bellek (Raporlar) | 10,4 → 9,5 MB | 15,4 → 15,6 MB |

| Ölçüm | Önce → şimdi |
| --- | --- |
| Görev Hareketleri'nde 50 satır, 200 ms bekleme süresi dahil | 218 → 230 ms (+%6) |
| Stüdyo'yu açma | 331 → 331 ms |
| Üretimden düzenlemeye geçiş, sabit model yanıtıyla | 443 → 439 ms |
| İncelemeye geçiş | 27 → 17 ms (−%37) |
| Stüdyo belleği (Düzenle) | 11,1 → 12,3 MB (+%11) |

Üretim derlemesi, **yapay veri**, aynı kapsayıcı, iki sürüm dönüşümlü, koşuların ortancası. Hareket
satırı artık kişi fotoğrafını ve her alanın önceki, sonraki değerini de çizer. Raporlar ve Stüdyo açılışındaki istek sayısı değişmedi. Açılışta
aktarılan JS aynıdır (gzip 90,1 kB); bütün ekranların toplamı JS'de 894 → 907 kB, CSS'te 86 → 86 kB oldu.

### Aşama 5 — Bilgin deneyimi · Betikli kabul doğrulandı

Teslimden önce yetki değişikliği ve erişim kaybı SQL ikiziyle sınanır. Betikli kabul, canlı SQL Server üzerinde eşzamanlı yetki iptalini veya son işlem bittikten sonraki değişiklikleri doğrulamaz.

Bilgin yüzen bir panelden uygulamanın kendi sayfasına dönüştü. Güncel davranış
[Arayüz Davranışları · Bilgin](ARAYUZ-DAVRANISLARI.md#bilgin), görsel dil
[Arayüz Biçimlendirme Mimarisi](ARAYUZ-BICIMLENDIRME-MIMARISI.md) §2.7'dedir.

- **Giriş ve arama:** **Ara** ile **Bilgin** kenar çubuğunda yan yanadır. Arama yereldir; boş sonuç Bilgin'e
  kendiliğinden iletilmez. Ayarlar, Rehber, tema ve oturum hesap menüsündedir.
- **Yer:** Tam sayfa ya da çalışılan sayfanın yanında dok. Yer değişince konuşma, taslak ve süren yanıt korunur.
- **İşaret ve hareket:** Yedi yüzlü taş; Bilgin çalışırken yedi noktaya iner. Boştayken sürekli hareket yoktur
  (önce 12, şimdi 0 döngüsel animasyon).
- **Karşılama:** Taşın yüzleri yaklaşan yedi günü ya da haftayı taşır. İçerik beş düzeye göre değişir: çalışan, ekip
  lideri, müdür, direktör, sektör başkanı. Kademe İK kaydındaki yönetici sütunlarından gelir (`MR_V_ExecutiveScope.ScopeType`);
  sektör başkanı unvanın tam eşitliğiyle tanınır. Düzey yetki vermez.
- **Açılış:** Kurumsal yedigen çizilir, döner ve taşa dönüşür; sayfa ömründe bir kez.
- **Geçmiş:** Konuşmanın yanında, gün gruplarıyla; dar yerde konuşmanın adından açılır.
- **Yazma alanı:** Kaynak, serbest metin onayı ve derin düşünme tek etiketin menüsündedir.
- **Yanıt:** Rapor dili; baloncuk ve kart yoktur. Kaynak, numaranın yanındaki kartta açılır.
- **Tablolar ve grafikler:** Değer ve seri adı grafiğin üstünde yazar; 18 türün hepsi aynı dilde. Doğrulanmış tablo, okurun seçtiği
  görünümle de çizilir: çubuk, sütun, çizgi, nokta, ısı, takvim, süre. Görünümü tarayıcı tablonun kendi hücrelerinden kurar.
- **Bekleme:** Sunucunun bildirdiği evre ve geçen süre; yüzde, tahmin ve düşünme metni yoktur. Görünüm yeni yanıtı kendiliğinden izler.
- **Dışa aktarma:** Konuşma Word belgesi ya da PDF olur; belge tarayıcıda, ekrandaki iletilerden kurulur.

**Sunucuda değişen** (ürün sahibinin isteğiyle: yoğun kullanıcı, ekip ve projede yanıt düşmesin, dil insana benzesin):

- Sınırı aşan liste ve sıralama yanıtsız kalmaz: doğrulanmış başı, kesin toplamı ve sırasıyla verilir. Sıralama ölçüsü kesilmeden önce
  bütün yetkili nüfusa uygulanır ([Alan Araçları](YAPAY-ZEKA-ALAN-ARACLARI.md) §6.6).
- Kanıt kaydına sığmadığı için "Kayıt bulunamadı" diye gizlenen doğrulanmış yanıt artık gösterilir. Sığmayan veri var olan
  `EvidenceJson` alanına sıkıştırılarak yazılır; okurken boyutu sınırlıdır ve bozuk kayıt verisiz sayılır.
- Ekip kadrosunun okuma sınırı 50'den 5.000 kişiye çıktı: kalabalık direktörlükte de ekip geneline ilişkin bulgu kurulur. Satır
  sayfası sınırları aynıdır.
- Anlık görüntü, kullanıcının yönettiği kademeleri (`managementLevels`) taşır; yalnız karşılamayı seçer, yetki vermez.
- Açılış, geçiş, kapanış ve tek kayıt cümleleri yeniden yazıldı (§6.7).

**Değişmeyen:** planlayıcı, araç yetkileri, model sözleşmesi, kanıt ve atıf denetimi, konuşma sahipliği, oturum yalıtımı,
Markdown ayıklama, içerik güvenliği ilkesi, girdi sınırları, API uçları, veritabanı, bağımlılıklar. Yeni saklama anahtarı
yoktur: `assistantPlace` var olan tercih nesnesindedir ve konuşma içeriği taşımaz. Karşılama yalnız tarayıcıda
zaten yüklü yetkili kayıtları kullanır; kaynak kartı sunucunun daha önce de gönderdiği güvenli künyeden fazlasını
göstermez.

**Tarayıcı kabulü** (üretim derlemesi, Chromium):

| Konu | Nasıl | Sonuç |
| --- | --- | --- |
| Soru kümesi | Gerçek sunucu akışı ve kanıt denetimi, **betikli model**, yapay SQL verisi; dört kullanıcı, iki tema, masaüstü ve telefon | 130 tur tamamlandı; hata, taşma, ham işaret ve karşıtlık eksiği yok |
| Karşıtlık | Boyanan renkler; yedi vurgu, iki tema, yüksek karşıtlık; üzerine gelme, odak, açık menü, bekleme ve hata durumları | Eksik yok (metin 4,5:1, grafik işareti 3:1) |
| Davranış | Yapay akış: hızlı ve bölünmüş metin, geç gelen yanıt, durdurma, kopan bağlantı, bozuk olay, çift Enter, IME, taslak | Başarılı |
| Yerleşim | 1920×1080'den 390×844'e, yatay telefon, %125, 150 ve 200 yakınlaştırma, %140 yazı, zorlanmış renkler, hareketi azaltma | Taşma ve okunmayan grafik yazısı yok |

**Başarım** (yapay veri, üretim derlemesi, 1440×900, dok; `main` → bu aşama, ortanca):

| Ölçüm | 2.000 görev | 10.000 görev |
| --- | --- | --- |
| Komut aramasında ilk tuş | 131 → 63 ms | 777 → 82 ms |
| Bilgin'i açma | 44 → 59 ms | 33 → 55 ms |
| Geçmişi açma | 31 → 31 ms | 30 → 31 ms |
| 60 iletili konuşmayı seçme | 91 → 120 ms | 102 → 101 ms |
| Uzun konuşmada bir tuş | 6,5 → 4,2 ms | 6,8 → 4,3 ms |
| 60 iletili konuşmanın DOM düğümü | 4.109 → 3.535 | 4.109 → 3.535 |
| Boştayken dönen animasyon | 12 → 0 | 12 → 0 |
| Bellek | 15,0 → 15,0 MB | 23,2 → 22,9 MB |

- Bilgin'i açma 15–22 ms uzadı: karşılama artık yüklü görevlerden özet çıkarıyor ve sayfa düzeni değişiyor. Süre 100
  ms'nin altındadır. Açılışta Ana sayfa öğelerinin yeniden hesaplanması önlendi; ilk sürümde 10.000 görevde 150 ms idi.
- Açılıştaki istek sayısı (2), soru başına istek ve model çağrısı (1), ilk metin (33 ms, yapay akış) ve akıştaki çizim
  sayısı (24) değişmedi. Arama, komut, tema, yer ve kenar çubuğu değişimi istek göndermez.
- "/" ilk yükü 90,1 kB'de kaldı. Bütün JS parçalarının toplamı gzip ile 925 → 935 kB, CSS 87,7 → 88,5 kB.

### Aşama 6 — Deneyim mükemmelliği, Bilgin ve görsel bütünlük · DOĞRULANDI

Ürün sahibi iki tasarım partisinde varsayılanları seçti; öteki bütün seçenekler Ayarlar'dadır. Hepsi tek tercih
nesnesinde (`mergen_rota_tweaks_v1`) durur. Yeni uç, hizmet, tablo, bağımlılık, tarayıcı izni ya da model çağrısı yoktur. Aşama
2026-12-29'da `main` dalına alındı.

| Konu | Varsayılan | Ayarlar'daki öteki seçenekler | Durum |
| --- | --- | --- | --- |
| Bilgin çalışma alanı, soru, gezinme, bekleme | Konuşma masası, zeminli soru, ileti şeridi, adım izi | İkişer seçenek; soruda fotoğraf açılıp kapanır | DOĞRULANDI |
| Yeni görev | Geniş pencere, özellikler solda | İki bölüm, açılır bölümler | DOĞRULANDI |
| Toplu işlem | Başlık satırının yerinde | Süzgeç satırında, altta | DOĞRULANDI |
| Sütun sırası | Başlık ve menü | Yalnız başlık, yalnız menü | DOĞRULANDI |
| Rapor hazırlanırken | Yanda zaman çizgisi | Üstte ince şerit, sade kapak | DOĞRULANDI |
| Bölüm onayı | Metin ve kanıt yan yana | Belge üzerinde, tek bölüm | DOĞRULANDI |
| Tam ekran | Tarayıcı tam ekranı | Odak görünümü, ikisi birlikte; açılışta tam ekran | DOĞRULANDI |
| Kullanım Rehberi | Konu listesi | Sayfanın yanında; soru listesi Aşama 9'da bu düzene katıldı | DOĞRULANDI |

**Numaralı göndermeler.** “Tablo 2’de”, “Şekil 1 ve 3”, “Tablo 1, 2”, “1 ve 3 numaralı tablolar” ve “Tablo 1–3” açık göndermelerdir. Aralıkta kısa çizgi, Unicode kısa çizgi, bölünmez kısa çizgi ve en çizgisi kullanılabilir. Liste virgülünden sonra boşluk bırakın. Bitişik ondalık virgül, tarih ve açık sıra sayısı ekleri listeyi sürdürmez. Noktadan sonraki küçük harf sıra sayısını, büyük harf yeni cümleyi belirtir. Göreli konumlar ve serbest anlatımlı aralıklar son onaydan önce elle denetlenir.

**Düzeltilenler:**

- Yönetici Raporu dört dakikada kesilmez; süreyi modelin sessizliği sınırlar (240 sn) ve toplam sınır 15 dakikadır. Tek bölüm
  değişince yalnız onun onayı düşer. Zaman çizgisi bayat kalmaz; dar ekranda bölüm şeridi açılan bölümü gösterir. Dört göstergeli
  kart sırası dar kâğıtta 3 + 1 yerine ikişerli dizilir.
- Keycloak girişinde açılış bir kez oynar. İç içe kaydırma yüzeyleri ve kurumsal terimler düzeltildi.
- Bilgin'de **Durdur**'dan sonra **Yeniden dene** beklemeden gelir (önce 26 saniyeye kadar gizliydi). Doğrulanamayan yanıtın nedeni bir kez
  yazar; grafiği çizilen sıralama aynı çubukları yinelemez; bütün satırlarda ortak olan ölçüt tablonun başında bir kez yazılır.
- Word ve PDF çıktısında soru yanıtından, tablo giriş cümlesinden ayrılmaz; kısa tablo ve grafik sayfa sonunda bölünmez.
- Tarih şeridinde sürüklerken Esc pencereyi kapatmaz, yalnız sürüklemeyi bırakır. Notta "2026." ile başlayan satır numaralı liste sayılmaz.
- Koyu ve açık temada altı uyarı yazısının karşıtlığı yetersizdi; hepsi durum mürekkebine geçti.

**Kabul** (kapsayıcıda üretim derlemesi, `/rota` öneki, yapay veri):

| Konu | Nasıl | Sonuç |
| --- | --- | --- |
| Arayüz kümeleri | 74 iş: bütün sayfalar ve düzenler; yedi vurgu, iki tema, yüksek karşıtlık; 390×844'ten 1920×1080'e, yatay telefon; %125, 150, 200 yakınlaştırma; %140 yazı | 73'ü ilk koşuda, biri (yükleme yarışı) yinelemede geçti |
| Bilgin, uzun konuşma | Betikli model, gerçek sunucu akışı ve kanıt denetimi: 50 ve 39 soruluk iki konuşma, iki tema | 89 / 89 yanıt; taşma yok; soru başına bir istek; Word ve PDF sayfa sayfa incelendi |
| Bilgin, kesinti | Çift Enter, yavaş ve kopan akış, durdurma ve hemen yeniden deneme, yanıt sürerken konuşma, tema ve yer değiştirme, dışa aktarma | 18 / 18; boştayken istek ve model çağrısı yok |
| Rapor | Betikli yazar: dört hazır rapor, bölüm onayı, iptal, yenileme, hata, kopma | 4 / 4, 8 / 8, 8 / 8; 271 saniye süren üretim taslakla bitti, sessiz model 240 saniyede durdu |
| 50 görevli haftalık senaryo | Kanıt paketinin ana dalla karşılaştırılması | Birebir aynı |
| Canlı model | Kurum içi model **değil**: küçük bir dış model, en düşük ayarında, yapay veriyle, var olan bağdaştırıcıdan | 12 / 12 soru turu; takip sorusu, zamir ve grafik dahil |
| Giriş | Kapsayıcıdaki gerçek Keycloak, temiz tarayıcı oturumları | Açılış bir kez ve kesintisiz |

**Başarım** (yapay veri, aynı kapsayıcı ve vekil arkasında üretim derlemeleri, 1440×900, dönüşümlü yedi tur; `main` → bu aşama, ortanca):

| Ölçüm | 2.000 görev | 10.000 görev |
| --- | --- | --- |
| Açılış (Ana sayfa çizilene kadar) | 772 → 715 ms | 1.446 → 1.341 ms |
| Liste'ye geçiş | 163 → 166 ms | 289 → 284 ms |
| Görev penceresini açma | 95 → 94 ms | 164 → 156 ms |
| Yeni görev penceresini açma | 70 → 80 ms | 112 → 120 ms |
| Listeyi sıralama | 127 → 136 ms | 169 → 162 ms |
| Sütun taşıma (klavye) | — → 67 ms | — → 122 ms |
| Ekip · Raporlar · Projeler | 85 · 90 · 31 → 84 · 70 · 32 ms | 285 · 187 · 44 → 322 · 201 · 44 ms |
| Komut aramasında ilk tuş | 30 → 36 ms | 77 → 76 ms |
| Bilgin'i açma | 99 → 103 ms | 130 → 129 ms |
| Listeyi kaydırırken kare süresi (%95) | 17 → 17 ms | 17 → 17 ms |
| Bellek | 14,2 → 15,0 MB | 22,0 → 22,8 MB |

| Bilgin (gerçek akışla kurulan 60 iletili konuşma) ve Stüdyo | `main` → bu aşama |
| --- | --- |
| Bir sorunun yanıtlanması (betikli model) | 202 → 206 ms |
| Uzun konuşmayı seçme · kısa konuşmayı seçme | 410 · 30 → 415 · 30 ms |
| Uzun konuşmada bir tuş · kaydırırken kare süresi (%95) | 7,4 · 17 → 7,4 · 17 ms |
| Uzun konuşmanın DOM düğümü · bellek | 3.216 · 14,3 MB → 3.495 · 14,8 MB |
| Soru başına istek · model çağrısı | 1 · 1,1 → 1 · 1,1 |
| Boştayken istek, model çağrısı ve dönen animasyon | 0 → 0 |
| Stüdyo'yu açma · rapor üretimi (betikli yazar) | 381 · 1.661 → 383 · 1.663 ms |
| Belgede bir tuş · bölüm inceleme ekranı · bölümü onaylama | 0,8 · 28 · 42 → 0,9 · 29 · 41 ms |
| Rapor başına üretim isteği · model çağrısı | 1 · 1 → 1 · 1 |

- Açılışta bir istek azaldı. "/" ilk yükü 90,1 → 90,4 kB; bütün JS parçalarının toplamı gzip ile 940 → 967 kB, CSS 88,5 → 94,7 kB. Artış yeni
  düzenlerin ve Rehber içeriğinin karşılığıdır.
- 10.000 görevde Ekip'in ilk açılışı 37 ms uzun ölçüldü. İşlemci profili iki sürümde aynı işlevleri ve aynı süreyi (ortanca 322 ve 327 ms)
  gösterdi; yinelenen açılışlarda fark yoktur. Ekip'in yük hesabı bu aşamada değişmedi.
- Yeni görev penceresi 8–10 ms geç açılır: iki sütun ve tarih çizelgesi birlikte kurulur.

**Yüzeylerin sınıflandırılması.** Bütün sayfalar, sekmeler ve başlıca pencereler iki temada açılıp incelendi; iyi çalışan yüzey yeniden çizilmedi.

| Karar | Yüzeyler | Gerekçe ve yapılan |
| --- | --- | --- |
| YENİDEN TASARLA | Bilgin çalışma alanı, Yeni görev, Rapor hazırlanışı, Bölüm onayı, Kullanım Rehberi | Yukarıdaki varsayılanlar |
| SADELEŞTİR | Liste'de toplu işlem | Ayrı kart yerine başlık satırında; satırlar aşağı kaymaz |
| SADELEŞTİR | Bildirim paneli | Saniye kalktı; saat, Talepler gibi kurumun saat dilimiyle yazılır |
| SADELEŞTİR | Yeni proje penceresi, toplu hatırlatma notu | Alan adı, `source` değeri ve geçiş numarası gibi teknik metin kalktı |
| SADELEŞTİR | Ekip · kişi ayrıntısı | Çizelgenin son tarih yazısı sağa taşmaz |
| BİRLEŞTİR | Üst çubuk | Yenile düğmesi kalktı: veri dakikada bir kendiliğinden yenilenir, son başarılı yüklemeden on beş dakika sonra yenileme başarısız olursa nedeni ve yeniden deneme düğmesi kaydetme bildirimlerinin yerinde çıkar; her sayfaya amaç açıklaması geldi |
| KALDIR | Yeni görev'de **+ Yeni proje** | Proje yalnız Projeler sayfasında açılır (ürün sahibi kararı) |
| KORU | Ana sayfa ve geniş görünümler, KPI görev penceresi, Gantt, Kanban, Takvim, Yapı, Projeler (liste, Özet, Ekip, Tanım), Talepler (iki görünüm, karar), Raporlar, Görev Hareketleri, komut araması, proje seçici, sütun süzgeci, dışa aktarma ve hesap menüleri, görev penceresi, Ayarlar, Sistem Yönetimi'nin yedi sekmesi | İki temada tutarlı, taşma ve karşıtlık kusuru yok; ortak sütun sırası ve yazım dışında dokunulmadı |

**Sınırlar ve bekleyenler:**

- DENENMEDİ: kurum içi model ve üretim ortamının Keycloak'u. Betikli denetim modelin yanıt niteliğini kanıtlamaz.
- Kurulu bir model kaydında `report.writer.timeoutMs` 240000 ise yönetici 900000 yapmalıdır; eski değer raporu yine dört dakikada keser.
  Aşama 7'de gelen hızlı ve dengeli yazar seçenekleri de bu süreyi kullanır.
- Raporda işaretli bir ifadeyi koruma kararı bölüme değil sürüme bağlıdır: herhangi bir bölüm değişince o karar yeniden verilir.
- "Tek cümleye indir" gibi uzunluk istekleri Rota verisi yanıtında uygulanmaz: planlayıcı sözleşmesinde uzunluk alanı yoktur.
- KARAR BEKLİYOR: dışa aktarılan dosyalarda sütun sırası (bugün sabittir) ve Yeni proje penceresinde hazır gelen sorumlu (bugün dizindeki ilk kişi).
- İlk kullanım için canlandırmalı tur bu aşamada ertelenmişti; Aşama 9'da yapıldı.

### Aşama 7 — Karar Destek · DOĞRULANDI

Öngörü (7A), senaryo ve duyarlılık (7B) ile iş dengeleme (7C) tek sayfada, tek hesaptan. Yöntemler, sınırlar ve bilgi akışı
[Karar Destek](KARAR-DESTEK.md) belgesindedir. Yeni uç, hizmet, tablo, geçiş, bağımlılık, özellik bayrağı, tarayıcı deposu ya da model
çağrısı yoktur; hesap, kullanıcının zaten yüklenmiş ve yetkili görevlerinden tarayıcıda yapılır. Karar 9'daki ürün yönetimi
yetenekleri bu aşamanın dışındadır ve ertelenmiştir.

| Konu | Varsayılan | Ayarlar'daki öteki seçenekler | Durum |
| --- | --- | --- | --- |
| Sayfa düzeni | Ufuk: geçmiş, öngörü ve senaryo tek çizimde | Soru defteri, Pano | DOĞRULANDI |
| Dengeleme önerisi | **Devret** ile tek tek, var olan atama yolundan | — | DOĞRULANDI |
| Ana sayfa | Ekip lideri ve üstünün standart düzeninde **Açık iş öngörüsü** | **Gecikme olasılığı** katalogdan eklenir; kişinin düzenlediği sayfa değişmez | DOĞRULANDI |
| Geçişler | Ana sayfa, Plan, Ekip, Projeler, Raporlar, Yönetici Raporu ve Bilgin'den, kapsam korunarak | — | DOĞRULANDI |
| Bilgin | İsteğe bağlı; `rota_work_forecast` aynı hesabı okur, soruyu kullanıcı gönderir | Kapalıyken sayılar, cümleler ve çizimler aynıdır | DOĞRULANDI |

**Aynı değişiklikte istenen düzeltmeler (2026-12-29):**

- **Yönetici Raporu'nda uydurma "Seçilen kapsam değişti".** Görev okuması satır sırasını istemiyordu; kanıt özeti ise sıraya bağlıydı. Yerel
  SQL Server 2022'de aynı 12.000 görev, hiçbir kayıt değişmeden 27 okumada 10 ayrı sırayla geldi. Şimdi sorgular sıralı okur, kanıt da
  sıradan bağımsız kurulur: 27 okumada tek sıra, süre farkı ölçüm oynaması içinde (2.246 → 2.257 ms).
- **Kayıtlar gerçekten değişirse taslak artık atılmaz** (ürün sahibinin kararı). Rapor kendi veri anıyla kalır; ekranda ve Word belgesinde altı
  çizili not bunu yazar. Rapordaki bir görev ya da proje kullanıcıya kapanırsa taslak yine silinir. SQL Server 2022'de gerçek kanıtla sınandı;
  11.959 görevlik raporun görünürlük denetimi 1,8 sn sürdü.
- **Yazım modeli** seçimi: Hızlı, Dengeli (varsayılan), Güçlü. Hızlı ve Dengeli, Bilgin'in standart ve Derin düşünme modellerini kendiliğinden izler.
- Modelin belgenin başına koyduğu `<think>` bloğu raporu reddettirmez; atılır ve hiçbir yerde görünmez. Yarıda kopan blok yine reddedilir.
- **Bilgin'in bekleme satırı** adım izinin üstüne geçti; soru ile noktalar arasındaki boşluk 16 pikseldir.

**Başarım.** Üretim derlemesi, kapsayıcıdaki yazılımsal çizim, bütün sektörü gören kullanıcı; ortanca/%95 ms, `main` → bu sürüm. Yüksek hacimli
veri yapaydır.

| Ölçüm | 2.230 görev | 10.141 görev |
| --- | --- | --- |
| Soğuk açılış (açılış ekranı dahil) | 2.466/2.638 → 2.568/3.096 | 3.132/3.359 → 3.198/4.086 |
| Açılışta istek · bellek (MB) | 7 → 7 · 11,2 → 12,2 | 6 → 6 · 17,9 → 19,6 |
| Ana sayfaya dönüş | 42/52 → 47/65 | 80/97 → 87/112 |
| Raporlar · Ekip | 45/53 → 48/62 · 27/33 → 27/33 | 158/178 → 159/200 · 38/44 → 39/44 |
| Karar Destek: ilk açılış · yeniden açılış | 170 · 88/113 | 248 · 200/214 |
| Öngörü süresini değiştirme · sürgüde bir adım | 89/128 · 11/17 | 92/130 · 8/17 |
| Karar Destek'in sunucu isteği | 0 | 0 |

- Bütün öngörü hesabı 2.230 görevde 28 ms, 10.141 görevde 78 ms sürer. Dengeleme çözümü 60 kişi ve 900 işte 126 ms, 120 kişi ve 2.000
  işte 433 ms'dir; küçük sorunlarda 2.500 rastgele örneğin tamamı tek tek denemeyle aynı sonucu verdi.
- 10.141 görevli ölçümde görev yanıtı kayıttan verildi: sınama sürücüsü bu büyüklükte sunucudan çok daha yavaştır.

**Doğruluk (yapay veri).** Terminlerin gecikme olasılığı, herkese aynı payı söyleyen tabandan her büyüklükte daha isabetlidir (Brier kazancı
0,63 / 0,24 / 0,23). Açık iş öngörüsü, "bugünkü düzey sürer" tabanını her kapsamda geçmez (11 kapsamda ortanca kazanç 0,04); geçmediğinde
sayfa **Sınırlı güven** ve nedenini yazar. %80 aralık gerçekleşeni aynı kapsamlarda %78 oranında tuttu. Üretim verisinin doğruluğu
bilinmiyor; sayfa kendi verisinde aynı sınamayı yapar ve sonucunu gösterir.

**Sınırlar ve bekleyenler:**

- DENENMEDİ: kurum içi model, üretim verisi ve üretim ortamının Keycloak'u. Canlı model denemeleri küçük bir modelin düşük ayarıyla ve yapay veriyle yapıldı.
- Demo kayıtlarında oluşturulma günü yoktur; bu yüzden Demo Kipi öngörü yerine **Yetersiz veri** yazar.
- Kayıtlarda emek, izin ve uzmanlık yoktur: iş yükü iş sayısıyla ölçülür, tempo müsaitlik demek değildir. Kapasite planlama yapılmaz.
- Silinen görevler ve değiştirilen terminlerin ilk hâli kayıtta yoktur; öngörü bunları göremez.
- KARAR BEKLİYOR: kurulumun model kaydındaki `report.writer.timeoutMs` (üstteki not) ve model adlarının sunucudaki adlarla eşleşmesi.

### Aşama 8 — Bilgin'de sesle yazma · DOĞRULANDI

Kullanıcı konuşur, metin Bilgin'in yazma alanına gelir, kullanıcı düzeltir ve **kendisi gönderir**. Metin hiçbir zaman kendiliğinden
gönderilmez. Mimari, güvenlik ve sınırlar [Yapay Zekâ Platformu §18.18](YAPAY-ZEKA-PLATFORMU.md#1818-sesle-yazma-konuşmadan-metne),
davranış [Arayüz Davranışları · Sesle yazma](ARAYUZ-DAVRANISLARI.md#sesle-yazma) belgesindedir. Bir yeni uç vardır; yeni tablo, geçiş,
bağımlılık, arka plan işi, dış hizmet ya da özellik bayrağı yoktur.

| Konu | Varsayılan | Ayarlar'daki öteki seçenekler | Durum |
| --- | --- | --- | --- |
| Pencere | Yazma alanında: kayıt, yazma alanının yerinde açılır | Ortada pencere, Sahne | DOĞRULANDI |
| Sesin gösterimi | Konuşma izi: kaydın tamamı tek çizgide | Dinleyen taş, Ses düzeyi | DOĞRULANDI |
| Mikrofonun yeri | Gönderin yanında | Gönderin yerinde, Adıyla | DOĞRULANDI |
| Model | Kayıttaki `speech.stt` profili (`whisper-large-v3`), dil Türkçe | — | Kurum içi uç DENENMEDİ |

**Başarım.** Kapsayıcıda üretim derlemesi, 1440×900, sahte ses aygıtı, gerçek uç. Model yerine hemen yanıt veren betikli sağlayıcı
kullanıldı; **model süresi bu tabloda yoktur**. Ortanca/%95, ms.

| Ölçüm | Sonuç |
| --- | --- |
| Mikrofona basınca kayda başlama (izin verilmişken) | 17 / 17 |
| **Bitir**'den isteğin çıkmasına (sesi hazırlama): 1,5 sn · 3 sn · 20 sn · 120 sn kayıt | 11 / 15 · 20 / 23 · 78 · ≈ 290 |
| İstek (gönderme ve Rota sunucusu, model 0 ms): 1,5 sn · 3 sn · 20 sn · 120 sn kayıt | 8 / 11 · 11 / 13 · 25 · 106 |
| Yanıttan metnin yazma alanına girmesine | 14 / 17 |
| Vazgeçince ya da bitince pencerenin kapanması | 150 / 152 |
| Kayıtta kare aralığı · ana iş parçacığı | 16,7 / 16,8 (239 karede 34 ms'yi aşan yok) · %9,9 |
| `main` → bu sürüm: sayfa yüklenmesi · Bilgin'in ilk açılışı | 59 / 73 → 50 / 60 · 128 → 125 |
| `main` → bu sürüm: tuştan boyamaya · betik ve biçim boyutu | 4,8 / 16,5 → 4,9 / 16,0 · 657 + 82 → 663 + 86 KB |

1,5 saniyelik kayıt 24, 3 saniyelik 8 kez ölçüldü; 20 ve 120 saniyelik değerler tek ölçümdür. `main` ile fark ölçüm oynaması içindedir.
Gönderme süresi yerel ağ içindir; gerçek ağda en uzun kayıt 3,8 MB'tır.

**Gerçek ağırlıklarla deneme.** Açık `whisper-large-v3` ağırlıkları yerel bir sunucuda (4 çekirdek CPU, int8) çalıştırıldı ve kayıtlar
tarayıcıdan başlayarak bütün zincirden geçti. Bu, kurum içi uç **değildir**: doğruluk hakkında fikir verir, hız hakkında vermez.

| Girdi | Kelime hatası | Gözlem |
| --- | --- | --- |
| 10 gerçek insan kaydı (FLEURS Türkçe, 6–17 sn) | 17 / 154 (%11) | Yarıdan çoğu yazım farkıdır ("on yıl" → "10 yıl", "Ortadoğu" → "Orta Doğu"). Yanlış duyma: "ırmak haliçleri" → "Irma Kaliçleri" |
| 8 Rota cümlesi (bilgisayar sesi) | 12 / 85 (%14) | Tarih, sayı ve tutarlar doğru; üç kişi adından biri bozuk ("Karaağaçlı" → "Karaaçlı"). Kod ve İngilizce bozulabiliyor: "MR-2048" → "MERE 2048", "code review" → "joder evi", "SQL" → "sekürle" |
| 70 saniyelik tek kayıt | — | Beş cümlenin hepsi yazıldı, atlanan bölüm yok |
| Yalnız sessizlik | — | İstek gönderilmedi |
| Yalnız gürültü | — | Model söz uydurdu: "Bu dizinin betimlemesi TRT tarafından…" |

CPU'da model süresi kayıt başına 7–14 saniye, 70 saniyelik kayıtta 44 saniyeydi; zincirin kalanı 0,1–0,6 saniye ekledi.

**Sınırlar ve bekleyenler:**

- DENENMEDİ: kurum içi konuşma ucu. Geliştirme ortamından erişilemiyor; taban adresin `/audio/transcriptions` yolunu sunduğu, 30 saniyeden
  uzun sesi böldüğü ve ne kadar sürede yanıtladığı bilinmiyor. Gerçek mikrofonla, ofis gürültüsünde ve gerçek kullanıcılarla da denenmedi.
- Tarayıcı mikrofonu yalnız HTTPS ya da `localhost` adresinde açar. Rota başka bir adresten düz HTTP ile açılıyorsa sesle yazma çalışmaz; pencere nedenini yazar.
- Vekilin varsayılan 1 MB gövde sınırı 32 saniyeden uzun kaydı keser; gereken kural [Nginx belgesindedir](NGINX-ROTA-ON-EKI.md).
- Özel ad, görev kodu, kısaltma ve İngilizce terim yanlış yazılabilir. Model gürültüyü söz sanabilir; metnin önce kullanıcıya gelmesi bunun içindir.
- Söz akarken yazılmaz, metin kayıt bitince gelir. Tarayıcının **geri al** komutu eklenen metni geri almaz.

**Metinden konuşma (TTS) bu aşamada yoktur.** Hiçbir parçası yazılmadı; ayrı bir tasarım ve uygulama aşaması gerektirir.

### Aşama 9 — Rehberli öğrenme · DOĞRULANDI

Bilgin uygulamayı gerçek sayfalarda gösterir: 26 tur, üst çubukta yardım düğmesi, yeniden kurulan Kullanım Rehberi ve karşılamada tanışma
turu. Davranış [Arayüz Davranışları · Kullanım Rehberi ve rehberli turlar](ARAYUZ-DAVRANISLARI.md#kullanım-rehberi-ve-rehberli-turlar), tur
ekleme [Rehberli Turlar](REHBERLI-TURLAR.md) belgesindedir. Yeni uç, tablo, geçiş, bağımlılık, arka plan işi, dış hizmet, özellik bayrağı ya
da model çağrısı yoktur. Öğretim düzenleri gösterilip seçildi; seçilmeyenler koda girmedi.

| Konu | Uygulanan |
| --- | --- |
| Bilgin'in yeri | Sayfa kararır, tek bölge aydınlık kalır. Taşın yüzleri nokta olup yerleri adlandırır; anlatım altta, taşın yanındadır. Açılışta yedigen çizilir |
| Etkileşim | Gerçek menüyü, süzgeci ve pencereyi Bilgin açar, kişi **Sonraki** ile ilerler. **Küçült ve dene** sayfayı kişiye bırakır, **Sürdür** aynı adıma döner |
| Kullanım Rehberi | Dizin: önerilen rota, iş akışları ve sayfalar solda; turun adımları ve yazılar sağda |
| Sayfa yardımı | Üst çubuktaki simge; turu, bölümleri, yazıyı ve bütün turları sunan küçük menü |
| Küçük çizimler | Yalnız sayfada gösterilemeyeni anlatır (kritik yol, sürükleme, sesle yazma gibi), yazının yanında durur |

- **İçerik:** tanışma, 10 iş akışı ve 15 sayfa turu; 188 adımın 63'ü gerçek bir menü ya da pencere açar. Çalışan, Takım Lideri, Müdür,
  Direktör ve Sektör Başkanı için ayrı rota vardır; projede sorumlu olana Proje Sorumlusu turları eklenir.
- **Yönetici sınırı:** yöneticiye özel tur ve Sistem Yönetimi turu yoktur. Sistem yöneticisi altı kitlenin sırasını ve adımlarını
  önizler; kimliği, yetkisi ve sayfalardaki veriler değişmez, ilerleme yazılmaz.
- **Dokunulmayanlar:** tur kaydeden, silen, gönderen, atayan ya da mikrofonu açan düğmeye basmaz, saklanan görünümü değiştirmez, talebi okunmuş
  yapmaz. Turların listesi yetki değildir; erişimi yine sunucu belirler.
- **İlerleme** tarayıcıdaki görünüm tercihlerinin içindedir (`tourProgress`), kişi ve tur sürümü başına tutulur.

**Sınırlar ve bekleyenler:**

- İlerleme başka tarayıcıya ya da cihaza taşınmaz. Tarayıcı verisi silinince turlar yeniden "izlenmedi" görünür.
- Demo Kipi'nde Bilgin, sesle yazma, Görev Hareketleri ve Yönetici Raporu turları adım göstermez, nedenini yazar; bu yüzeyler Gerçek Sistem ister.
  Karar Destek öngörüsü de **Yetersiz veri** dediği için ekip yükü turunun öngörü adımı bölümün sayfada olmadığını söyler.
- Aydınlanan bölgenin boyu değişince sahne yeniden ölçülür. Üstüne sonradan satır eklenip yalnız yeri kayan bölge, adım değişince yerini bulur.
- DENENMEDİ: kurum içi model, üretim ortamının Keycloak'u ve ekran okuyucuyla elle geçiş. Kitleler ve kapalı özellikler yapay oturumla denendi.

### Bileşen dili

Ürün sahibi bugünkü kart, tablo ve grafikleri eskimiş buluyor (2026-12-22). Başlıkların sadeleşmesi yeterli sayılmaz:
**her** kart, tablo, grafik ve gösterge kendi aşamasında yeni bileşen diliyle yeniden tasarlanır, yalnızca boyanmaz.
Dil Aşama 2'de ana sayfa ve Ekip üzerinde seçilir; Aşama 3 ve 4 aynı dili Plan görünümlerine, Projeler'e ve Raporlar'a
taşır. Veri türleri, hesaplar, düzenleme ve süzgeç yetenekleri değişmez.

### Yüzey listesi

Dönüşüm bütün sayfa, sekme, pencere ve ipuçlarını kapsar. Bir satır, iki temada tarayıcıda incelenmeden **TAMAM** olmaz.
**ORTAK STİL**: yeni başlık, tablo ve ipucu dilini aldı, kendi düzeni henüz ele alınmadı.

| Yüzey | Sekmeler, pencereler ve ipuçları | Aşama | Durum |
| --- | --- | --- | --- |
| Kabuk | Üst çubuk, kenar çubuğu, proje seçici, dışa aktarma menüsü, veri yenileme, kalıcılık bildirimi | 1 | TAMAM |
| Açılış | Açılış perdesi, veri kaynağı, karşılama (dört adım), günün özeti | 1–2, 4 | TAMAM |
| Ana sayfa | Odaklar, zaman şeridi, KPI kartları ve ipuçları, KPI görev penceresi | 1 | TAMAM |
| Ana sayfa | 28 bileşenlik katalog, üç biçim, hazır düzenler, yerinde düzenleme, geniş görünüm | 2 | TAMAM |
| Plan · Liste | Hızlı süzgeçler, sütun menüsü ve süzgeçleri, toplu işlemler, sayfalama | 1 | TAMAM |
| Yeni görev | Sade ve Ayrıntılı görünüm; tarih şeridi, tekrar, ilişkiler, başka birimden sorumlu | 1, 4 | TAMAM |
| Görev | Yan sayfa, ortada ve bölünmüş pencere; salt okunur pencere, tarih şeridi, plan ayrıntıları, tekrar, Outlook ve e-posta denetimleri | 2 | TAMAM |
| Ekip | Yük haritası, Kişi masası, Zengin tablo, kişi ayrıntısı penceresi | 2 | TAMAM |
| Talepler | Gelen kutusu ve Karar tablosu; dört sekme, bildirim merkezi, tarih değişikliği ve atama pencereleri | 2 | TAMAM |
| Plan · Gantt | Üç düzen, Görünüm paneli, sütun ve süzgeçler, ipucu, ilişkiler, eylem menüsü, plan tarihi ve düğüm panelleri, notlar | 3 | TAMAM |
| Plan · Kanban | Pano, Akış, Renkli; kart menüsü, Görünüm paneli, onay penceresi | 3 | TAMAM |
| Plan · Takvim | Termin, Plan, Renkli; günün işleri, Tarihe git, büyük takvim | 3 | TAMAM |
| Plan · Yapı | Üç düzen, arama, ad/taşı/sil ve görev taşıma panelleri, düğüm ayrıntısı, ağaç notları | 3 | TAMAM |
| Projeler | Üç düzen; proje sayfası (Özet, Ekip, Tanım), etiket kataloğu, yeni proje penceresi | 3 | TAMAM |
| Raporlar | Dört sayfa, bileşen kataloğu, tablo görünümü, geniş görünüm, grafik ipuçları | 4 | TAMAM |
| Görev Hareketleri | Akış ve Defter, süzgeçler, görev geçmişi paneli | 4 | TAMAM |
| Yönetici Raporu Stüdyosu | Beş aşama; belge ve Atölye düzeni, bileşen, dönüşüm, yapı ve kaynak panelleri, önizleme | 4 | TAMAM |
| Bilgin | Sayfa ve dok, beş düzeyin karşılaması, sohbet, geçmiş, yazma alanı, kaynak ve kanıt kartları, 18 grafik türü | 5 | TAMAM |
| Bilgin · Sesle yazma | Üç pencere, üç ses gösterimi, üç mikrofon yeri; izin, kayıt, çeviri, tamam ve hata durumları | 8 | TAMAM |
| Komut paleti | Arama, sonuç grupları, Bilgin'e sor | 5 | TAMAM |
| Ayarlar | Altı bölüm, yapay zekâ erişimi | 2 | TAMAM |
| Karar Destek | Üç düzen; Öngörü, Senaryolar, Dengeleme; kanıt listeleri, tablo görünümü, varsayım paneli, Ana sayfa bileşenleri | 7 | TAMAM |
| Kullanım Rehberi | Yirmi üç konu, arama, iki düzen; önerilen rota, 26 tur ve yazıları tek listede, yöneticiye içerik önizlemesi | 6, 9 | TAMAM |
| Yardım düğmesi | Üst çubukta; açtığı menüde sayfanın turu, bölümleri ve yazısı | 9 | TAMAM |
| Rehberli tur | Açılış, adımlar, bölüm şeridi, küçülmüş hâl, bitiş; tanışma, 10 iş akışı ve 15 sayfa turu, küçük çizimler | 9 | TAMAM |
| Sistem Yönetimi | Yedi sekme ve ayrıntı çekmecesi | 2 | TAMAM |

---

## 7. Ürün sahibi karar kapıları

| No | Karar | Seçenekler | Öneri | Aşama | Durum |
| --- | --- | --- | --- | --- | --- |
| 1 | Tasarım yönü ve kabuk | A, B, C | A | 1 | SEÇİLDİ: A, koşullarıyla (§5) |
| 2 | Karşılama akışı | Üç adım · yalnız öncelik seçimi · yok | Üç adım | 1 | SEÇİLDİ: üç adım ve görünüm adımı |
| 2b | Geri dönen kullanıcıya günün özeti | Tam ekran günde bir kez · ana sayfada bant · yok | Tam ekran | 1 | UYGULANDI |
| 3 | Role göre ana sayfa içerikleri | Odak başına Sade, Standart, Kapsamlı düzen | Standart | 2 | SEÇİLDİ: geniş katalog, sade varsayılanlar |
| 4 | Birleşik görev düzenleyicisi | Yan sayfa · ortada pencere · bölünmüş | Yan sayfa | 2 | SEÇİLDİ: yan sayfa; ötekiler tercihte |
| 4b | Ekip görünümü | Yük haritası · Kişi masası · Zengin tablo | Yük haritası | 2 | SEÇİLDİ: yük haritası; ötekiler tercihte |
| 4c | Talepler görünümü | Gelen kutusu · Karar tablosu | Gelen kutusu | 2 | SEÇİLDİ: gelen kutusu; öteki tercihte |
| 5 | Pano özelleştirme derinliği | Hazır düzen · yerinde düzenleme · ikisi | İkisi | 2 | SEÇİLDİ: ikisi |
| 5b | Kart, tablo ve grafiklerin yeni bileşen dili | Levha · Karo · Sayfa | Levha | 2–4 | SEÇİLDİ: Levha; ötekiler tercihte |
| 5c | Açılış ekranı | Yıldızlar kalsın · yeniden tasarlansın | Yeniden | 2 | SEÇİLDİ: yeniden tasarlandı |
| 5d | Binlerce görevli projeler | [Büyük projeler](#büyük-projeler) | Yalnız görüneni çiz; eski görevleri istenince yükle | 2 | UYGULANDI |
| 5e | Ayarlar ve Sistem Yönetimi | Kart yığını · tek yüzey | Tek yüzey | 2 | SEÇİLDİ: ürün sahibi isteği |
| 5f | Gantt ve Yapı düzeni | Çizelge · Cetvel · Odak | Çizelge | 3 | SEÇİLDİ: Çizelge; ötekiler araç çubuğunda ve tercihte |
| 5g | Gantt sütunları | Yalnız ad · hazır sütunlar | Yalnız ad | 3 | SEÇİLDİ: yalnız ad; sütun eklemek isteğe bağlı |
| 5h | Gantt'ta sürükleme | Yok · onaylı sürükleme · anında kayıt | Onaylı | 3 | SEÇİLDİ: seçili görevde, **Kaydet** ile |
| 5i | Projeler listesi | Çizelge · Cetvel · Odak | Çizelge | 3 | SEÇİLDİ: Çizelge; ötekiler tercihte |
| 5j | Proje sayfası ve ekip yükü | Özet, Ekip, Tanım sekmeleri | Sekmeler | 3 | SEÇİLDİ: ekip yükü Ekip sekmesinde |
| 5k | Kanban düzeni | Pano · Akış · Renkli | Pano | 3 | SEÇİLDİ: Pano; Akış ve Renkli tercihte |
| 5l | Takvim düzeni | Termin · Plan · Renkli | Termin | 3 | SEÇİLDİ: Termin; ötekiler tercihte |
| 5m | Üst çubukta proje | İki satır · dönüşümlü · bir kez dönen tek satır | Bir kez dönen | 3 | SEÇİLDİ: kod ile ad yer değiştirir, durur |
| 6 | Yedigen hareketi | 1 Çizim, 2 Açılım, 3 Adımla | 3 | 1 | SEÇİLDİ: 1 ve 3 birlikte, tek çeyrek |
| 7 | Bilgin'in yeri | Tam sayfa ve dok · yan panel · birleşik giriş | Tam sayfa ve dok | 5 | SEÇİLDİ: sayfa; dok tercihte |
| 7a | Giriş ve arama | Tek alan · yan yana ikili · üst çubuk | Yan yana ikili | 5 | SEÇİLDİ: **Ara** ve **Bilgin** ikilisi, yeni gezinme satırı yok |
| 7b | İşaret ve hareket | Taş ve noktalar · öteki öneriler | Taş ve noktalar | 5 | SEÇİLDİ: yalnız çalışırken hareket |
| 7c | Karşılama | Yedi gün listesi · taş haftanın kendisi · sade | Yedi gün | 5 | SEÇİLDİ: taşın yüzleri haftayı taşır; beş düzeye göre içerik |
| 7d | Konuşma ve geçmiş | Yanında · açılan liste | Yanında | 5 | SEÇİLDİ: yanında, kapatılabilir; dar yerde açılan liste |
| 7e | Yazma alanı | Tek etiket · açık denetimler | Tek etiket | 5 | SEÇİLDİ: tek etiket |
| 7f | Yanıt ve kaynak | Rapor · öteki öneriler; numaranın yanında kart · yan panel | Rapor, kart | 5 | SEÇİLDİ: rapor ve numaranın yanında kart |
| 7g | Grafikler ve bekleme | Etiketli · eksenli; tek satır · adım listesi | Etiketli, tek satır | 5 | SEÇİLDİ: etiketli grafik, tek satır bekleme |
| 8 | Yönetici Raporu Stüdyosu | Belge · Rehber · Atölye | Belge | 4 | SEÇİLDİ: Belge; Atölye tercihte |
| 8b | Raporlar sayfası | Pano · Sorular · Karne | Pano | 4 | SEÇİLDİ: Pano; dört hazır sayfa |
| 8c | Görev Hareketleri | Akış · Defter · Görev dosyası | Akış | 4 | SEÇİLDİ: Akış; Defter tercihte, görev dosyası yan panelde. Raporlar'da, herkese açık |
| 8d | Stüdyo geçişleri | Rota çizgisi · Taşınan sayfa · Büyüyen belge | Büyüyen belge | 4 | SEÇİLDİ: büyüyen belge, ince aşama çizgisiyle |
| 8e | Grafik dili | Çizgi · Dolgu · Nokta ve aralık | Çizgi | 4 | SEÇİLDİ: Çizgi; dolgu Karo biçiminde |
| 8f | Yeni görev görünümü | Açılan bölüm · İki sütun · Alan ekle | Açılan bölüm | 4 | SEÇİLDİ: Açılan bölüm; Ayrıntılı bütün alanları açar, geniş ekranda plan sağ sütundadır |
| 8g | Yönetici Raporu'nun yeri | Raporlar sekmesi · kendi sayfası | Kendi sayfası | 4 | SEÇİLDİ: İzle grubunda, yalnız yöneticilere |
| 8h | Yönetici Raporu'nun varsayılan dönemi | Geçen hafta · Bu hafta | Bu hafta | 4 | SEÇİLDİ: Bu hafta |
| 8i | Word raporunun kapağı ve iç sayfaları | Üç kapak önerisi ve dört iç sayfa düzeltmesi | Bant | 4 | SEÇİLDİ: Bant; logo yalnız kapakta, sonuçla başlayan ilk bölüm, projeye göre gruplanan ek, dayanak kalıpları yok, "Sektör İçi" |
| 9a | Bilgin çalışma alanı, soru, gezinme, bekleme | Üçer seçenek | Masa, zemin, şerit, iz | 6 | SEÇİLDİ: önerilenler; ötekiler tercihte |
| 9b | Yeni görev, toplu işlem, sütun sırası | Üçer seçenek | — | 6 | SEÇİLDİ: geniş pencere (ters yüz), başlık satırı, başlık ve menü; ötekiler tercihte |
| 9c | Rapor hazırlanışı ve bölüm onayı | Üçer seçenek | — | 6 | SEÇİLDİ: yanda zaman çizgisi, metin ve kanıt yan yana; ötekiler tercihte |
| 9d | Tam ekran ve Rehber | Üçer seçenek | — | 6 | SEÇİLDİ: tarayıcı tam ekranı, konu listesi; ötekiler tercihte. Rehber'in düzeni Aşama 9'da yenilendi (13c) |
| 9 | Ürün yönetimi yetenekleri | §9 | — | — | ERTELENDİ |
| 10 | Yeni kalıcılık veya güvenlik sınırı | Yalnız istenirse | Gerekmiyor | — | Aşama 7'de gerekmedi |
| 11a | Karar Destek düzeni | Ufuk · Soru defteri · Pano | Ufuk | 7 | SEÇİLDİ: Ufuk; ötekiler tercihte |
| 11b | Dengeleme önerisini uygulama | Yalnız göster · tek tek devret | Tek tek | 7 | SEÇİLDİ: iş başına **Devret**; toplu ya da kendiliğinden uygulama yok |
| 11c | Ana sayfada öngörü | Yok · yöneticilere bir bileşen · iki bileşen | Bir bileşen | 7 | SEÇİLDİ: ekip lideri ve üstünün standart düzeninde |
| 11d | Raporu yazan model | Tek model · üç seçenek | Üç seçenek | 7 | SEÇİLDİ: Hızlı, Dengeli, Güçlü; varsayılan Dengeli |
| 12a | Sesle yazma penceresi | Ortada pencere · Yazma alanında · Sahne | — | 8 | SEÇİLDİ: Yazma alanında; ötekiler tercihte |
| 12b | Sesin gösterimi | Konuşma izi · Dinleyen taş · Ses düzeyi | — | 8 | SEÇİLDİ: Konuşma izi; ötekiler tercihte |
| 12c | Mikrofonun yeri | Gönderin yanında · Gönderin yerinde · Adıyla | — | 8 | SEÇİLDİ: Gönderin yanında; ötekiler tercihte |
| 13a | Turda Bilgin'in yeri | Dört öneri | Kararan sayfa | 9 | SEÇİLDİ: kararan sayfa, tek aydınlık bölge, altta anlatım |
| 13b | Tur etkileşimi | Üç öneri | Bilgin gösterir | 9 | SEÇİLDİ: Bilgin gösterir; **Küçült ve dene** ile denenir |
| 13c | Yeni Kullanım Rehberi | Üç düzen | Dizin | 9 | SEÇİLDİ: Dizin |
| 13d | Sayfa yardımının yeri | Üç öneri | Menü | 9 | SEÇİLDİ: üst çubukta simge ve küçük menü |
| 13e | Anlatım çizimleri | Üç öneri | Yazının yanında | 9 | SEÇİLDİ: yazının yanında küçük çizim |

**Seçimle birlikte geçerli olacak varsayılanlar** (itiraz edilirse değişir):

- Yeni kullanıcıda vurgu rengi kurumsal mavidir; saklanmış vurgu tercihleri korunur.
- Hareket, işletim sistemi tercihine uyar. Kayıtlı `animations` tercihi önceliklidir. Yoksa eski
  `reduceMotion` tercihi ters çevrilerek korunur. Tercih yoksa kısa geçişler açıktır.
- Veri güncelken yenileme denetimi yalnız simgedir, zaman ipucundadır; bayat, hatalı veya yeni yenilenmiş durumda üst
  çubukta yazılır.

---

## 8. Kaldırma ve birleştirme defteri

Bir satır, yerini alan yetenek doğrulanmadan kapanmaz.

| Kaldırılan | Yerini alan | Aşama | Durum |
| --- | --- | --- | --- |
| `ModeChooser`, `mergen_rota_mode_selected_v1` | Karşılama ve tercih geçişi | 1 | KALDIRILDI |
| `WelcomeScreen` özellik kartları | Dört adımlı karşılama | 1 | KALDIRILDI |
| Kalıcı son güncelleme etiketi | Duruma bağlı etiket | 1 | KALDIRILDI |
| `SIMPLE_NAV_IDS`, kip anahtarları (kenar çubuğu, Ayarlar) | Tek gezinme | 1 | KALDIRILDI |
| `dashboardVariant.js` profilleri | Tek ana sayfa ve `planDetails` tercihi | 1 | KALDIRILDI |
| `SimpleTasksView`, `simpleTaskColumns`, `simpleTaskFacets` | Liste, hızlı süzgeçler ve sütun seçimi | 1 | KALDIRILDI |
| `SimpleTaskDrawer`, `SimpleModePanel`, `simpleModePolicy`, `simple-mode.css` | Yeni görev penceresi ve çekmece | 1 | KALDIRILDI |
| `SavingOverlay` | Kayıt düğmesindeki bekleme göstergesi | 1 | KALDIRILDI |
| Üst çubuktaki Görevler bilgi düğmesi | Liste araç çubuğundaki bilgi düğmesi | 1 | KALDIRILDI |
| Kart, KPI, tablo, Gantt, Kanban ve takvim başlığındaki mavi şeritler (`--header-band-*`, `--table-subhead-*`) | Kart yüzeyinde sade başlık | 1 | KALDIRILDI |
| Kart başlıklarındaki yedigen köşesi (`card` kesiti) | — | 1 | KALDIRILDI |
| Dört ayrı aç/kapa anahtarı, altı ayrı bölümlü seçim biçimi, "Açık / Kapalı" düğme çiftleri | `.seg` ve `Switch` | 1 | KALDIRILDI |
| Salt okunur çekmecenin ayrı düzeni | Görev penceresinin salt okunur hâli (`ReadOnlyTaskDrawer` aynı kabuğu kullanır) | 2 | KALDIRILDI |
| `taskDraft.js`, `taskTitleDraft.js` ve yalnızca onları sınayan testler | Düzenleyicinin tek taslağı | 2 | KALDIRILDI |
| Ana sayfadaki sabit kartlar: `Donut`, `BarRows`, `SortedSelect`, `Empty`, `useReveal`, `DashboardListControls`, `selectDashboardWorkload`, `PeopleMetricTable` | Bileşen kataloğu ve ortak grafikler | 2 | KALDIRILDI |
| `teamFilterPolicy.js`, `teamDirectoryPolicy.js`, birim kartları | `teamColumns.js`, `teamLoad.js`, ortak kurumsal süzgeç | 2 | KALDIRILDI |
| `.schedule-status`, `.detail-list-filters`, eski çekmece biçimleri, `.topbar-new-task` | `StatusIcon`, sütun süzgeçleri, `task-window.css`, yeni görev düğmesi | 2 | KALDIRILDI |
| Açılıştaki yıldız, bulutsu ve yörünge katmanları | `BootScreen` ve `bootTerrain.js` | 2 | KALDIRILDI |
| Başarım tablosunun kendine özgü sıralaması (`.sysadmin-sort-btn`) | `DataTable` | 2 | KALDIRILDI |
| Ayarlar'daki on kart, `AccentSwatches`, yazı önizlemesi, kısayol listesi (rehberdedir) | Altı bölümlü tek yüzey, `AccentDots`, `SettingsRow` | 2 | KALDIRILDI |
| Sistem Yönetimi'nde şeridi yineleyen durum başlığı, bölüm kartları ve simgeleri, sekme başına yenileme düğmesi | Sağlık satırı, tek yüzey, sayfanın tek yenileme düğmesi | 2 | KALDIRILDI |
| `GanttView`, `WbsGanttView`, `GanttDays`, `GanttZoom`, `GanttOutlineControls`, `ganttOutlineLevels`, `useGanttPanes` | `GanttBoard` ve saf kuralları (`ganttRows`, `ganttTimeline`, `ganttLinks`, `ganttTable`) | 3 | KALDIRILDI |
| `wbsTreeViewPolicy.js`, sayfa üstündeki görev taşıma alanı, satır düğmeleri | `wbsTree.js`, satır menüsü ve yerinde paneller | 3 | KALDIRILDI |
| `calendarTaskBucketing.js`, kutu içi görev rozetleri | `calendarLayout.js` | 3 | KALDIRILDI |
| Proje Yapısı sayfasının iki sütunlu düzeni ve proje kutuları | Projeler listesi ve proje sayfası | 3 | KALDIRILDI |
| `wbs/reparent` ve `wbs/clear-error` eylemleri, `groupProjectsByType` | `wbs/move`; panelde yazan sonuç; proje satırlarının kümelemesi | 3 | KALDIRILDI |
| Tarayıcının `confirm()` penceresiyle proje silme | Uygulamanın kendi onay paneli | 3 | KALDIRILDI |
| `PerformanceReportsView`, `CFDChart`, `VelocityChart`, `AreaChart`, `AnimatedNumber`, `CardHead` | Rapor bileşenleri (`reportCatalog`, `reportMetrics`, `reportViews`) ve ortak grafikler | 4 | KALDIRILDI |
| Ana sayfaya özel `HomeBoard`, `homeLayoutFor` ve yerleşim yardımcıları | İki sayfanın ortak motoru (`WidgetPage`, `widgetCatalog`) | 4 | KALDIRILDI |
| Tek dosyalık `TaskActivitiesView` ve hazır hareket tümcesi | `activities/` altındaki Akış, Defter ve görev geçmişi | 4 | KALDIRILDI |
| Stüdyo'nun kart yığını, `HeroHeader`, `ReportPlanCard`, `HeptagonMotion` | `StudioFrame`, `StudioDocumentPreview`, `StudioDraft` | 4 | KALDIRILDI |
| Yeni görevi çekmeceye taşıyan **Tüm ayrıntılar** düğmesi ve çekmecenin oluşturma dalları | Aynı penceredeki Ayrıntılı görünüm; ortak `taskPlanSections` | 4 | KALDIRILDI |
| Bilgin'in yüzen paneli, odak görünümü ve telefondaki kipli sayfası | Tek bileşenin sayfa ve dok yerleşimi | 5 | KALDIRILDI |
| `AssistantBrand` (iki yıldızlı parıltı, `BilginWordmark` kalem canlandırması), üst çubuktaki Bilgin düğmesi | `AssistantMark` ve kenar çubuğundaki ikili | 5 | KALDIRILDI |
| Konuşma ile geçmiş arasında geçen ayrı görünüm (`setView`) | Konuşmanın yanındaki geçmiş | 5 | KALDIRILDI |
| Yazma alanındaki kaynak, not ve düşünme denetimleri | Tek etiketli seçenek menüsü | 5 | BİRLEŞTİRİLDİ |
| Yanıt altındaki "N Rota kaynağı" paneli ve `R1` çipleri | Kaynak listesi ve numaranın yanındaki kart (`EvidenceSource`) | 5 | BİRLEŞTİRİLDİ |
| Kenar çubuğundaki Rehber, Ayarlar, Sistem Yönetimi satırları ve tema, oturum düğmeleri | Hesap menüsü | 5 | BİRLEŞTİRİLDİ |
| Komut paletinin sonuçsuz ekranı ve düz listesi | Gruplu sonuçlar ve ayrı **Bilgin'e sor** satırı | 5 | YENİDEN TASARLANDI |
| Denetleyici, akış çözücü, Markdown çözücü, kanıt sözleşmesi | — | 5 | KORUNDU |
| Üst çubukta yenileme düğmesi ve `.data-refresh*` stilleri | Kendiliğinden yenileme; bayat ve hatalı durum bildirimi | 6 | KALDIRILDI |
| Tablo üstündeki ayrı toplu işlem satırı | Başlık satırındaki işlem çubuğu | 6 | BİRLEŞTİ |
| Listenin elle sıralanmış başlık ve gövde sütunları | Tek sütun tanımı | 6 | BİRLEŞTİ |
| Görev penceresindeki **Yeni proje** düğmesi | Projeler sayfası | 6 | KALDIRILDI |
| Ayrıntılı görünümde ikinci plan anahtarı | Sade / Ayrıntılı seçimi | 6 | BİRLEŞTİ |
| Stüdyo'da dönen adım işareti ve "tek bir yazım çağrısı" ipucu | Gerçek evrelerin zaman çizgisi | 6 | KALDIRILDI |
| Rehber'in sekme şeridi, `.help-*` stilleri, Liste araç çubuğundaki bilgi düğmesi | Aranabilir konular ve sayfa başlığındaki açıklama | 6 | KALDIRILDI |
| Yönetici Raporu'nun tek `otomatik` model seçeneği | Hızlı, Dengeli ve Güçlü | 7 | KALDIRILDI |
| Karşılamanın kendi düzey hesabı (`assistantLevel`) | Karar Destek ile ortak `managementLevel` | 7 | BİRLEŞTİ |
| Rehber'in "Soru listesi" düzeni (`guideLayout: sorular`) | Turları ve yazıları birlikte arayan dizin; kayıtlı tercih yazıyı kendi sayfasında açar | 9 | BİRLEŞTİ |
| Sayfa başlığındaki bilgi düğmesi ve amaç kartı (`.page-help-card`) | Üst çubuktaki yardım düğmesi ve menüsü | 9 | KALDIRILDI |
| `HelpView.jsx` ve ortak stillerdeki `.guide*` kuralları | `LearningCenter.jsx`, `GuideParts.jsx` ve ilk kullanımda yüklenen `learning-center.css` | 9 | KALDIRILDI |
| Stüdyo'ya özel `StudioLazyPanel` | Rehber ve turla ortak `LazyPanel` | 9 | BİRLEŞTİ |

---

## 9. Riskler ve ertelenenler

**Gerileme riski yüksek alanlar:** hatırlatma derin bağlantıları ve ilk açılış sırası; sınırlı atama ve yönetici
kapsamında görünen denetimler; üç tarih kuralı; kaydedilmemiş değişiklik koruması; tekrarlayan serilerde düzenleme
kapsamı; ters vekil ön eki; bölmeler arası sabit sütun ve katman sırası.

**Ertelenenler (onaysız başlanmaz):** Bilgin'in yanıtı seslendirmesi (metinden konuşma); ürün, sürüm ve hedef kavramları; emek ve kapasite planlama; saklanan ya da paylaşılan senaryolar;
paylaşılan görünümler; tercihlerin cihazlar arası eşitlenmesi; gerçek zamanlı ortak düzenleme. Bunların çoğu veri modeli, kalıcılık
veya yetki sınırını genişletir. Akış öngörüsü ve bellekte yaşayan senaryo karşılaştırması Aşama 7'de, bu sınırlar genişlemeden yapıldı.

**Aşama 3'ün bilinen sınırları:**

- Yatay telefonda (844×390) Gantt Odak ve Kanban Akış düzenleri çalışma alanına yaklaşık 116–138 piksel bırakır;
  Çizelge ve Pano kullanılabilir kalır.
- Üst düğüm değişikliği geri alınamaz: kod yeniden türetilir ve eski kod geri gelmez. Bu yüzden önce sorulur.
- Yalnız kısmen görülebilen projede kritik yol hesaplanmaz; nedeni yazılır.
- Kanban Akış'ın sütunları tarih ve öncülden okunur. Saklanan gerçek ara durumlar istenirse veri modeli kararı gerekir.
- Demo verisindeki projeler arası bağımlılık (§2.2, madde 10) önceden gelen bir durumdur ve değiştirilmedi.

**Aşama 4'ün bilinen sınırları:**

- Stüdyo kabulü gerçek hizmet akışı ve belge üretimiyle, model yanıtı yerine sabit senaryoyla koşar; kurum içi modelin
  yazım niteliği ölçülmedi.
- Görev geçmişi paneli son 365 günü gösterir; daha eskisi hareket süzgeçleriyle aranır.
- Telefonda karşılamanın canlı pencere örneği gösterilmez; seçenekler açıklamalarıyla durur.
- Bir ya da iki günlük planda tarih şeridinin sürüklenen çubuğu 20 piksele iner; WCAG 2.2 hedef boyutu 24 pikseldir.
  Aynı değişikliği hemen altındaki tarih alanları yapar.
- Hareket yanıtına eklenen önceki ve sonraki değerler sınamalarda denendi; gerçek SQL Server'da çalıştırılmadı.

**Aşama 5'in bilinen sınırları:**

- Soru kümesi modelin yerine betikli planla koşar: sunucu, yetki, kanıt ve sunum sınanır. Canlı model yalnız karşılamadaki
  hızlı sorularla, küçük bir modelin en düşük ayarında ve yapay veriyle denendi. Kurum içi modelle ayrıca denenmelidir.
- Sektör başkanı yalnız unvanından tanınır; unvan farklı yazılmışsa kişi yönettiği kademenin karşılamasını görür. Sektör, araçların
  kapsam düzeyi değildir: sektör başkanı bütün yönetim kapsamıyla yanıt alır.
- Rota verisi yanıtı harf harf akmaz: metin ancak doğrulandıktan sonra vardır. Bölüm bölüm yerleşir.
- Yalnız başı gösterilen listenin sonraki sayfası konuşmada birleştirilemez; soru daraltılmalıdır.
- Görevler direktörlüklere göre gruplanamaz: araç sözleşmesinde yalnız müdürlük ve birim kırılımı vardır (önceden de böyleydi).
- Kanıtı kayda sığmayan çok büyük nüfuslu yanıt, konuşma sonradan açıldığında yeniden doğrulanamazsa gizlenir.
- Word belgesinde grafikler değer tablosudur; PDF tarayıcının yazdırma penceresine bağlıdır.
- Geçmişteki arama yalnız yüklenmiş başlıklardadır; ileti içinde arama yoktur.
- Doğrulama bitmeden akan metindeki kaynak işaretleri ham görünür; yanıt tamamlanınca numaraya döner.
- Sesli kullanım bu aşamanın dışındaydı; sesle yazma Aşama 8'de eklendi.

**Henüz denenmeyenler:** kurumsal kimlik doğrulama ile üretim verisi, Windows'ta Segoe UI ile piksel denetimi, ekran
okuyucuyla elle geçiş. Aşama 2 ve 3'ün sunucu işlemleri yerel SQL Server 2022'de, büyük proje ölçümleri yapay veriyle
denendi.

---

## 10. İlerleme kaydı

| Tarih | Aşama | Yapılan | Kanıt |
| --- | --- | --- | --- |
| 2026-12-22 | 0 | Denetim, taban ölçümleri, üç yönlü prototip, yol haritası | §2.1 ve §5 |
| 2026-12-22 | 1 | Tek arayüz, kurumsal kabuk, karşılama, günün özeti, ana sayfa odağı ve zaman şeridi, Liste süzgeçleri ve sütunları, yeni görev penceresi, şeritsiz ortak görsel dil | `npm test`, lint ve üretim derlemesi temiz; 265 tarayıcı senaryosu ve 90 süzgeç senaryosu başarılı; 58 sahnelik WCAG 2.2 A/AA taramasında ihlal yok; `/rota` öneki arkasında bütün sayfalar açıldı; `main` ile aynı makinede dönüşümlü ölçüm: soğuk açılış 525–543 ms → 539–553 ms, JS 448 kB → 448 kB, CSS 55 kB → 54 kB |
| 2026-12-22 | 1 | Açılış ekranlarında kurum logosu sağ üste, geçme seçenekleri ana düğmenin yanına alındı; seçim denetimleri tek tasarıma indi | Karşılama, günün özeti ve tema testleri; tarayıcı kabul kümeleri |
| 2026-12-23 | 2 | Bileşen kataloğu ve yerinde düzenleme; görev penceresi, Ekip ve Talepler'in yeni biçimleri; açılış ekranı; bütün tablolarda sütun süzgeçleri; büyük proje başarımı ve kritik yol sınırı; Ayarlar ve Sistem Yönetimi'nin sadeleşmesi | `npm test` 9.204/9.204; üretim derlemesinde 265/265 tarayıcı senaryosu ve 90/90 sütun süzgeci senaryosu; erişilebilirlik taraması 146 sahnede ihlalsiz (iki tema, masaüstü ve telefon) |
| 2026-12-23 | 3 | Gantt, Yapı, Kanban, Takvim ve Projeler yeniden kuruldu; sürükleyerek planlama, kritik yol sunumu, proje sayfası ve ekip yükü, durum tutarlılığı, düzen seçenekleri | `npm test` 9.360/9.360, lint ve üretim derlemesi temiz; 222 tarayıcı senaryosu (70'i boyanan renklerle karşıtlık) ve 90 sütun süzgeci senaryosu başarılı; axe taraması iki temada 368 sahnede ihlalsiz; CPM motoru 600 rastgele ağda tabanla aynı; CSV ve Excel çıktısı tabanla aynı; yazma, yetki ve çakışma yerel SQL Server 2022'de denendi |
| 2026-12-25 | 4 | Raporlar panosu ve kataloğu, Görev Hareketleri'nin Akış ve Defter'i, kendi sayfasında Yönetici Raporu Stüdyosu ve gerçek evrelere bağlı geçişler, yeni görevde Sade ve Ayrıntılı, Word raporunda bant kapak ve sade iç sayfalar | `npm test` 9.486/9.486, lint ve üretim derlemesi temiz; 410 tarayıcı senaryosu başarılı (boyanan renklerle karşıtlık, %125–200 yakınlaştırma ve Word çıktısı dahil); axe WCAG 2.2 A/AA taraması 152 sahnede, tek bulgu tarih şeridindedir (Aşama 4'ün bilinen sınırları); 50 görevli haftalık senaryonun kanıt paketi ana dalla birebir aynı |
| 2026-12-26 | 5 | Bilgin sayfası ve doku, beş düzeyin karşılaması ve açılışı, yanda geçmiş, tek etiketli yazma alanı, rapor biçiminde yanıt, etiketli grafikler ve seçilebilir tablo görünümleri, yoğun veride yanıt, Word/PDF çıktısı, gruplu komut araması, hesap menüsü | `npm test` 9.727/9.727, lint ve üretim derlemesi temiz; 458 tarayıcı senaryosu ve betikli modelle 130 soru turu başarılı; önce/şimdi ölçümü. Karşılamadaki hızlı sorular, küçük bir modelin en düşük ayarında ve yapay veriyle yanıtlandı. Kurum içi model ve üretim SQL Server denenmedi |
| 2026-12-28 | 6 | Bilgin'in dört düzeni ve kişi fotoğrafları, yeni görev penceresi, sütun sırası ve toplu işlem, rapor hazırlanışı ve bölüm onayı, tam ekran, Kullanım Rehberi, giriş açılışı ve rapor düzeltmeleri | `npm test` 10.050 / 10.050, lint ve üretim derlemesi temiz; 74 tarayıcı işi, 89 soruluk iki uzun Bilgin konuşması, rapor üretim, onay ve kesinti denetimleri, kapsayıcıda gerçek Keycloak ve `main` ile başarım kıyası Aşama 6 bölümündedir. Kurum içi model ve üretim kimlik doğrulaması denenmedi |
| 2027-01-01 | 8 | Bilgin'de sesle yazma: yazma alanında mikrofon, üç pencere, üç ses gösterimi, üç mikrofon yeri, tek yeni uç, Ayarlar ve Kullanım Rehberi | `npm test` 10.656 / 10.656, lint ve üretim derlemesi temiz; 108 Bilgin tarayıcı senaryosu (39'u sesle yazma), kapsayıcıda uçtan uca deneme ve başarım ölçümü, açık `whisper-large-v3` ağırlıklarıyla 19 konuşma kaydı. Kurum içi uç denenmedi |
