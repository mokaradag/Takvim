# Birleşik Deneyim Yol Haritası

Bu belge, MERGEN Rota arayüzünün tek ve kademeli bir ürüne dönüştürülmesinin **yetkili yol haritasıdır**:
kapsam, sıra, karar kapıları, korunacak yetenekler ve ilerleme kaydı buradadır. Başka belgelerin
sözleşmelerini yinelemez. Çelişkide güvenlik ve yetki için [Yetkilendirme Modeli](YETKILENDIRME-MODELI.md),
biçimlendirme için [Biçimlendirme Mimarisi](ARAYUZ-BICIMLENDIRME-MIMARISI.md), bugünkü kip davranışı için
[Temel Kip ve Arayüz](TEMEL-KIP-VE-ARAYUZ.md) geçerlidir.

**Güncel durum:** Aşama 0 tamam, tasarım yönü seçimi bekleniyor. Uygulama kodu henüz değişmedi.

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
| Ürün yönetimi yetenekleri | ERTELE | Aşama 7, Karar 9 |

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
- Kart başlığı şeridi yoktur. Ayrım önce boşluk, sonra ince çizgiyle kurulur; kutu yalnız taşınabilir nesneler içindir.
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

**Geçiş.** Saklanan `appMode` bir kez okunur: `simple` → liste görünümü, dar sütun kümesi, kapalı plan ayrıntıları;
`advanced` → kullanıcının bugünkü sütunları ve açık plan ayrıntıları. Ardından anahtar yazılmaz olur. Mevcut
`landingView`, tema, yoğunluk ve vurgu tercihleri korunur. Görev verisine dokunan bir göç yoktur.

**Sınır.** Kipin tamamen kaldırılması, birleşik görev düzenleyicisi gerektirir. Aşama 1'de kip *seçimi* kalkar ve
kabuk tekleşir; `SimpleTaskDrawer` ile `SimpleTasksView`, Aşama 2'de yerleri dolunca silinir. Arada kalan süre
§8'deki defterde izlenir.

---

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

**Öneri: A.** Rota'nın ayırt edici bilgisi tarih ve bağımlılıktır; ana sayfayı bunun üzerine kurar. B'nin bileşen
kataloğu ve C'nin `j`/`k` ile gezinmesi A'ya sonradan eklenebilir, tersi daha pahalıdır.

**Karşılama hareketi.** Üçü de kurumsal konturu kullanır, 1–2 saniyede biter ve durur. *1 Çizim*: hatlar içten dışa
çizilir. *2 Açılım*: konturlar merkezden açılır. *3 Adımla*: hareket ilerlemenin kendisidir, her adımda yeni
katmanlar belirginleşir. **Öneri: 3.** Hareketi azaltma isteyen işletim sisteminde üçü de duruk görünür.

---

## 6. Aşamalar

### Aşama 0 — Keşif ve tasarım yönü · KARAR BEKLİYOR

Denetim, taban ölçümleri, prototip ve bu belge tamam. Kapı: Karar 1, 2 ve 6.

### Aşama 1 — Birleşik deneyim temeli · PLANLANDI

- **Amaç:** Tek kabuk, tek tasarım dili ve uçtan uca bir dikey dilim.
- **Kapsam:** Tema belirteçleri (açık ve koyu); düğme, alan, seçim, sekme, kadran, termin ve kişi ilkelleri; kabuk ve
  gezinme; Plan çatısı ve görünüm geçişi; karşılama; kip seçiminin kaldırılması ve tercih geçişi; dikey dilim olarak
  role göre ana sayfa (sabit düzen), Plan · Liste ve yeni görev yazım kutusu.
- **Dışında:** Pano düzenleme, Gantt/WBS/Kanban iç tasarımı, raporlar, Bilgin, Ayarlar ve Sistem Yönetimi iç
  tasarımı. Bu sayfalar yeni kabukta, yeni belirteçlerle ve bugünkü davranışlarıyla çalışır.
- **Mimari:** `AppShell` sorumlulukları gezinme, tercih, derin bağlantı ve katman birimlerine ayrılır. Yeni kalıcılık
  yoktur. Kart başlığı şeridi kuralları kaynağından silinir.
- **Güvenlik:** Yeni uç, bağımlılık ve depolama anahtarı yok. Yönetici gezinmesi bugünkü denetimle çizilir.
- **Kabul:** Bütün test, lint, derleme ve CI kapıları; iki temada görsel matris; klavye ve odak denetimi; hatırlatma
  derin bağlantısı ve kısayollar; tercih geçişi testleri; `/rota` ön ekiyle açılış; §2.1 ölçümlerinde anlamlı gerileme
  olmaması.

### Aşama 2 — Günlük iş ve kişisel ana sayfa · PLANLANDI

- **Kapsam:** Bileşen kataloğu ve düzenleme (sürükleme ve klavye eşdeğeri, genişlik, varsayılana dönüş); birleşik görev
  düzenleyicisi; ayarlanabilir tablo; Ekip; Talepler ve koordinasyon. Temel Kip bileşenlerinin silinmesi.
- **Bağımlılık:** Aşama 1. **Kapı:** Karar 3, 4, 5.
- **Güvenlik:** Sınırlı atama, salt okunur ve yönetici kapsamı için var olan testler korunur, yeni düzenleyiciye bağlanır.
- **Kabul:** Üç tarih kuralının (§4) gerileme testleri; aynı görevin eski ve yeni düzenleyicide aynı kaydı üretmesi;
  §8'de kip satırlarının kapanması.

### Aşama 3 — Profesyonel planlama · PLANLANDI

- **Kapsam:** Gantt, WBS, CPM sunumu, takvim, Kanban, proje ve portföy alanları, iş yükü.
- **Bağımlılık:** Aşama 2 düzenleyicisi. **Dışında:** CPM hesap kuralları.
- **Kabul:** Motor çıktısı değişmez; yoğun projede kaydırma ve açılış ölçümleri; klavyeyle WBS taşıma.

### Aşama 4 — Çözümleme ve raporlama · PLANLANDI

- **Kapsam:** Grafik ve tablo dili, Raporlar, Görev Hareketleri, Yönetici Raporu Stüdyosu akışı.
- **Kapı:** Karar 8. **Dışında:** Kanıt, atıf ve belge ayrıştırma güvenceleri.
- **Kabul:** Rapor bütünlük ve belge güvenliği testleri değişmeden geçer.

### Aşama 5 — Bilgin deneyimi · PLANLANDI

- **Kapsam:** Karşılama, geçmiş, yazım alanı, ileti sunumu, akış, kanıt ve grafikler.
- **Kapı:** Karar 7. **Dışında:** Planlayıcı, araç yetkileri ve model sözleşmesi; ek model çağrısı yok.
- **Kabul:** Bilgin kabul kümeleri ve Markdown güvenlik testleri değişmeden geçer.

### Aşama 6 — Kalan yüzeyler ve bütünlük · PLANLANDI

- **Kapsam:** Ayarlar, rehber, Sistem Yönetimi, bildirimler, kalan pencereler, erişilebilirlik ve başarım geçişi,
  §8'in kapatılması.

### Aşama 7 — Onaylı ürün yönetimi yetenekleri · ERTELENDİ

Karar 9 ve 10'dan önce tasarım veya kod yazılmaz. Adaylar §9'da.

---

## 7. Ürün sahibi karar kapıları

| No | Karar | Seçenekler | Öneri | Aşama | Durum |
| --- | --- | --- | --- | --- | --- |
| 1 | Tasarım yönü ve kabuk | A, B, C | A | 1 | BEKLİYOR |
| 2 | Karşılama akışı | Üç adım · yalnız öncelik seçimi · yok | Üç adım | 1 | BEKLİYOR |
| 3 | Role göre ana sayfa içerikleri | Aşama 2 başında sunulacak | — | 2 | — |
| 4 | Birleşik görev düzenleyicisi | Yan sayfa · iki sütunlu pencere · sabit bölme | Yan sayfa | 2 | — |
| 5 | Pano özelleştirme derinliği | Aşama 2 başında sunulacak | — | 2 | — |
| 6 | Yedigen hareketi | 1 Çizim, 2 Açılım, 3 Adımla | 3 | 1 | BEKLİYOR |
| 7 | Bilgin deneyimi | Aşama 5 başında sunulacak | — | 5 | — |
| 8 | Rapor Stüdyosu akışı | Aşama 4 başında sunulacak | — | 4 | — |
| 9 | Ürün yönetimi yetenekleri | §9 | — | 7 | — |
| 10 | Yeni kalıcılık veya güvenlik sınırı | Yalnız istenirse | Gerekmiyor | — | — |

**Seçimle birlikte geçerli olacak varsayılanlar** (itiraz edilirse değişir):

- Yeni kullanıcıda vurgu rengi kurumsal mavidir; saklanmış vurgu tercihleri korunur.
- Hareket, işletim sistemi tercihine uyar. Bugünkü `reduceMotion: true` varsayılanı bilinçli seçimden ayırt
  edilemediğinden, kısa geçişler ve karşılama hareketi bir kez herkes için açılır; Ayarlar'dan kapatılabilir.
- Son güncelleme bilgisi hesap menüsüne iner; bayat veya hatalı durumda üst çubukta görünür.

---

## 8. Kaldırma ve birleştirme defteri

Bir satır, yerini alan yetenek doğrulanmadan kapanmaz.

| Kaldırılacak | Yerini alan | Aşama | Durum |
| --- | --- | --- | --- |
| `ModeChooser`, `mergen_rota_mode_selected_v1` | Karşılama adımı ve tercih geçişi | 1 | PLANLANDI |
| `WelcomeScreen` özellik kartları | Üç adımlı karşılama | 1 | PLANLANDI |
| Kart, KPI ve tablo başlığı şerit kuralları | Yeni belirteçler | 1 | PLANLANDI |
| Kalıcı son güncelleme denetimi | Duruma bağlı bildirim | 1 | PLANLANDI |
| `SIMPLE_NAV_IDS`, kip anahtarları (kenar çubuğu, Ayarlar) | Tek gezinme | 1 | PLANLANDI |
| `dashboardVariant.js` profilleri | Bileşen kataloğu | 2 | PLANLANDI |
| `SimpleTasksView`, `simpleTaskColumns`, `simpleTaskFacets` | Ayarlanabilir tablo | 2 | PLANLANDI |
| `SimpleTaskDrawer`, `SimpleModePanel`, `simple-mode.css` | Birleşik düzenleyici ve yazım kutusu | 2 | PLANLANDI |
| `ReadOnlyTaskDrawer` | Düzenleyicinin salt okunur hâli | 2 | PLANLANDI |

---

## 9. Riskler ve ertelenenler

**Gerileme riski yüksek alanlar:** hatırlatma derin bağlantıları ve ilk açılış sırası; sınırlı atama ve yönetici
kapsamında görünen denetimler; üç tarih kuralı; kaydedilmemiş değişiklik koruması; tekrarlayan serilerde düzenleme
kapsamı; ters vekil ön eki; bölmeler arası sabit sütun ve katman sırası.

**Ertelenenler (onaysız başlanmaz):** ürün, sürüm ve hedef kavramları; tahmin ve kapasite planlama; senaryo
karşılaştırma; paylaşılan görünümler; tercihlerin cihazlar arası eşitlenmesi; gerçek zamanlı ortak düzenleme.
Bunların çoğu veri modeli, kalıcılık veya yetki sınırını genişletir.

**Henüz denenmeyenler:** kurumsal kimlik doğrulama ile gerçek SQL Server verisi, Windows'ta Segoe UI ile piksel
denetimi, ekran okuyucuyla elle geçiş, 1.000 görev üzerindeki projelerde Ufuk.

---

## 10. İlerleme kaydı

| Tarih | Aşama | Yapılan | Kanıt |
| --- | --- | --- | --- |
| 2026-12-22 | 0 | Denetim, taban ölçümleri, üç yönlü prototip, yol haritası | §2.1 ve §5 |
