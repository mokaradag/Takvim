# Karar Destek

Karar Destek, kullanıcının zaten görebildiği görevlerden üç soruya yanıt verir: işler nereye gidiyor, bir varsayım
değişirse ne olur, iş daha iyi dağıtılabilir mi? Bu belge yöntemleri, veri gereklerini, sınırları ve sayfanın kurallarını
anlatır. Aşamanın durumu [Birleşik Deneyim Yol Haritası](BIRLESIK-DENEYIM-YOL-HARITASI.md) §6'dadır.

## Değişmezler

- Yeni API ucu, tablo, geçiş, arka plan işi, bağımlılık, özellik bayrağı ve saklama yeri yoktur. Hesap, tarayıcıda yüklü yetkili
  görevlerle tarayıcıda; Bilgin için aynı işlevle ve kullanıcının yetkisiyle sunucuda yapılır.
- Hiçbir hesap kayıt değiştirmez. Tek yazma eylemi, kullanıcının bastığı **Devret** düğmesidir; var olan görev güncelleme
  işleminden ve onun yetki, sürüm ve çakışma denetimlerinden geçer.
- Aynı girdi aynı sonucu verir. Benzetimlerin tohumu yöntem sürümüdür (`akis-1`); hiçbir hesap `Math.random` ya da saat okumaz.
- Bilinmeyen sayı sıfır yazılmaz: "—" ya da nedeniyle birlikte boş durum gösterilir.
- İş adı, etiket ya da not okunup anlam çıkarılmaz. Benzerlik yalnız tarihlerden ve yinelenen iş olup olmadığından kurulur.

---

## 1. Tek hesap kaynağı

`src/scheduling/flow/outlook.js · flowOutlook` bütün yüzeylerin ortak girişidir: Karar Destek, Ana sayfa, Ekip, Projeler, Raporlar ve
Bilgin'in `rota_work_forecast` aracı. Tarayıcıda aynı görev kümesi, gün, takvim ve süre için bir kez hesaplanır
(`features/decision/sharedOutlook.js`).

| Dosya | Sorumluluk |
| --- | --- |
| `history.js` | Görevden akışa: geliş, bitiş, termin; haftalık gelen, biten ve açık iş; kayıt kusurlarının sayımı |
| `forecast.js` | Açık iş öngörüsü ve geriye dönük sınaması |
| `deadlines.js` | Terminini kaçırma olasılığı, teslim sayısının dağılımı ve doğrulaması |
| `survival.js`, `aging.js` | Bitmemiş işleri de sayan süre çözümlemesi ve olağandan yaşlı işler |
| `control.js`, `pressure.js` | Olağandışı hafta; işin biriktiği kol |
| `scenario.js` | Varsayımlar, hedefe inme, duyarlılık |
| `allocation.js` | İş dağıtımının verimli seçenekleri ve bağımsız denetimi |

## 2. Veri ve anlamı

| Kavram | Kaynak | Kural |
| --- | --- | --- |
| Geliş | Oluşturma günü | Yinelenen işin her tekrarı kendi günü geldiğinde gelmiş sayılır. İş, bittiği günden sonra gelmiş sayılmaz |
| Bitiş | Gerçekleşen bitiş | Yazılmamışsa iş haftaya yerleştirilemez ve "bitiş günü yazılı değil" diye sayılır |
| Termin | Planlanan bitiş | Termini olmayan işin gecikme riski söylenmez |
| Hafta | Bugün biten yedi gün | Kayıtların başladığı haftadan öncesi "sıfır iş" değil "kayıt yok" demektir, hesaba girmez. Başlangıç, hâlâ açık olan en eski işin gelişi de olabilir. Gösterilen haftalarda biten işlerden birinin bile geliş günü bilinmiyorsa gelen iş sayısı, birikme ya da erime söylenmez |
| Süre | Kurum takviminin iş günü | Kalan ve geçen süre iş günüyle ölçülür |

Kayıtların anlatamadıkları: silinen görev yüklemede yoktur; yeniden açılan görevin eski bitişi ve değiştirilen terminin ilk hâli
tutulmaz; bir işin kaç saat istediği kayıtlı değildir. Bu yüzden **birim iş sayısıdır**; hiçbir yerde saat ya da doluluk yüzdesi yazmaz.

### Yeterlilik

| Koşul | Sonuç |
| --- | --- |
| 12 haftadan kısa kayıt, bitiş günü bilinen 20'den az iş, öngörünün okuduğu son 26 haftada günü bilinen gelen ya da biten iş olmaması ya da bu haftalarda biten işlerden birinin geldiği günün yazılı olmaması | Öngörü, senaryo ve duyarlılık çizilmez; **Yetersiz veri** ve neyin eksik olduğu yazar |
| 26 haftadan kısa kayıt; geçmiş haftalarla sınanamayan öngörü; geçmişte tabandan iyi çıkmayan öngörü; geçmişte %65'in altında tutan aralık; tarihsiz işlerin %10'u aşması; kısmi erişimli proje | Öngörü verilir, **Sınırlı güven** ve nedeni yazar |
| Hiçbiri | **Yeterli veri** |

## 3. Öngörü (7A)

**Açık iş.** Bir haftada biten iş, ekibin alışılmış temposuna ve elindeki işe bağlıdır. İkisinin payı son 26 haftadan en küçük
karelerle okunur (0: tempo yükten etkilenmiyor, 1: açık işin hep aynı payı bitiyor). Sonraki haftalar gözlenen haftaların yeniden
örneklenmesiyle 2.000 kez yaşatılır. Aralığa üç belirsizlik girer: haftadan haftaya oynama, ortalamanın bilinmemesi (çekilen hafta
torbaya geri eklenir) ve payın kendi tahmin hatası. Görülmüş en hızlı haftanın üstünde tempo varsayılmaz; günü belli tekrarlar
tahmin edilmez, günü gelince eklenir. Sonuç ortanca, %50 ve %80 aralıktır.

**Geriye dönük sınama.** Geçmişteki her haftada model yalnız o haftaya kadar bilinenlerle kurulur, sonraki dört haftayı söyler ve
gerçekleşenle karşılaştırılır. Taban model "bugünkü düzey sürer" der. İki sonuç ekranda yazar: tabana göre kazanç ve %80 aralığın
gerçekleşeni tutma payı. Kazanç, ortanca öngörünün ortalama mutlak hatasının sabit açık iş sayısına göre azalmasıdır.
Taban hatası sıfırsa göreli kazanç tanımsızdır. Geliş günü bilinmeyen işler geçmiş sınamaya alınmaz. Geçmiş atamalar saklanmadığından kişi kapsamı bugünkü atamalara dayanır.

**Termin riski.** "Terminine şu kadar iş günü kala hâlâ açık olan benzer işlerin kaçı gecikti?" sorusunun yanıtıdır. Benzer iş, aynı
türden (tek seferlik ya da yinelenen) ve tanınan süresi iki katı içinde kalan iştir. Kalan iş günü
eşitse termine kadarki tatil günleri de karşılaştırılır; iş günü kalmayan iş, yalnız termini tatile düşen işlerle karşılaştırılır. Az örnekte genel pay dört gözlem ağırlığıyla
eklenir. Benzer iş yoksa olasılık hesaplanmaz. Toplam gecikme aralığı yalnızca ölçülebilen teslimleri kapsar.
Düzeltilmiş pay için Wilson %80 aralığı kullanılır. Termini açıkken geçmiş iş gecikmiş sayılır, dışarıda bırakılmaz. Ekranda olasılığın yanında
kaç benzer işin kaçının geciktiği durur ve o işler açılabilir. Önümüzdeki 14 günün toplamı, eşit olmayan olasılıkların dağılımından
(Poisson-binom) okunur. Yöntem son 26 haftada, her işe aynı genel payı söyleyen tabanla Brier puanı üzerinden karşılaştırılır.

**İş yaşı.** Açık işler Kaplan–Meier ile hesaba katılır: yalnız bitenlerin ortalaması en uzun sürenleri dışarıda bırakırdı. Bir iş, benzer
işlerin en çok onda birinin ulaştığı yaştaysa olağandan uzun sürüyordur; en az 10 benzer iş gerekir. Eğri, o yaşta hâlâ gözlenen
iş sayısının bu sınırın altına düştüğü yerde biter; daha yaşlı iş için karşılaştırma yapılmaz.

**Olağandışı hafta.** Süreç denetim çizgesi (XmR), haftalık değişimin ortancasıyla kurulur. Sınır dışı tek hafta ya da ortanın aynı
yanında sekiz hafta işaretlenir. Haftalarının yarısı boş geçen seride olağan aralık söylenmez.

**Birikme.** Bir kolun (müdürlük, birim ya da proje) son 12 haftadaki net akışının %80 güven aralığı sıfırın üstündeyse "birikiyor", altındaysa
"eriyor", ikisi de değilse "dengede" yazar. Açık iş, kolun kendi temposuyla haftaya çevrilir.

## 4. Senaryolar (7B)

Varsayımlar: gelen iş ve tempo (yüzde), tek seferlik ek iş ve haftası, bir ya da birden çok kişinin birkaç hafta yokluğu. Kişinin
etkisi, son 12 haftada bitirilen işlerdeki payıdır. Atanmayan iş de paydaya girer. Gizli ortakların payı görünür kişilere aktarılmaz.

- Bütün senaryolar temel öngörüyle **aynı rastgele haftaları** yaşar; aradaki fark şans değil varsayımdır.
- **Hedef**: verilen açık iş sayısına dönem sonunda inme (açık iş zaten o düzeydeyse orada kalma) olasılığı ve bunun %80 olması için gereken tempo değişimi. Yük ile tempo birbirini etkilediğinden −%100 ile +%100 arasındaki her tam yüzde aynı benzetim yollarında sınanır.
- **Duyarlılık**: her varsayım tek başına denenir. Gelen iş ve tempo, geçmişte görülen dört haftalık ortalamaların %10–%90 aralığına
  çekilir; ek iş tek haftada görülen en büyük fazlalık, yokluk ise varsayımsal dört haftadır.
- En çok üç senaryo yan yana durur. Senaryolar yalnız açık sayfada, bellekte yaşar; saklanmaz ve kayda yazılmaz. Ekranda varsayım altın
  rengi ve "Senaryo" yazısıyla temel öngörüden ayrılır.

## 5. Dengeleme (7C)

Her kişi kendi gözlenen temposuyla ve termini en yakın işten başlar. Bir işin gecikmesi, sırasının geldiği hafta ile termin haftası
arasındaki farktır. Aranan, toplam gecikmeyi en az taşımayla en çok azaltan dağılımdır; en küçük maliyetli akış olarak çözülür.
Son çözümde önce gecikme, eşitlikte devir sayısı, ardından deneyimsiz atama sayısı en aza indirilir.
Taşıma bedeli büyükten küçüğe indikçe seçenekler çıkar: az taşımadan çoğa, her biri kendi taşıma sayısı için en iyisi. Kuyruk 26 hafta sayılır; daha
uzunu son haftada toplanır, gecikmesi alt sınır olduğu için `+` ile yazılır ve kaç kişide böyle olduğu söylenir.

### Kurallar

- Yalnız termini sekiz hafta içinde, tek sorumlulu, başlamamış ve kullanıcının yeniden atayabildiği iş taşınır. Alıcılar, görev penceresindeki
  sorumlu seçicinin sunduğu kişilerdir. Ortak iş her sorumlusunun kuyruğunda yer tutar, taşınmaz.
- Kişinin yükü ve temposu görünen **bütün** işlerinden çıkar; kapsam tek projeye daraltılınca kişi boş görünmez.
- Tempo, son 12 haftanın bitişlerinden okunur. Kişinin kaydı daha yeniyse ilk işinin geldiği haftadan sayılır; başlamış açık
  işler de bu başlangıcı belirler. Başlamamış iş belirlemez, çünkü devredilince kimsenin temposu değişmemelidir. Daha eski kayıtların
  yüklenmesi de tempoyu değiştirmez.
- Yalnız adla kayıtlı eski iş, ad rehberde tekse sorumlusunun yükünde sayılır; kimliği eksik olduğu için taşınmaz.
- Son 12 haftada bitirdiği iş olmayan kişinin temposu bilinmez; kullanıcı eklemedikçe iş almaz. Kullanıcı istediği kişiyi dışarıda bırakır.
- Tempo müsaitlik demek değildir: izin, uzmanlık ve öncelik kayıtta yoktur. Sayfa bunu söyler.

**Doğrulama.** Çözüm, düğüm gizilleriyle en iyi olduğu kanıtlandıysa ve kısıtlarla gecikme kişi kişi, çözücünün iç durumu kullanılmadan
yeniden hesaplanıp tutuyorsa gösterilir. Kanıtlanamayan seçenek gösterilmez. Devirler tek tek onaylandığı için, her adımı gecikmeyi
azaltan bir sırayla tamamlanamayan seçenek de gösterilmez. "En iyi" sözü yalnız bu modelin içindedir. Büyük ekipte hesap kısa dilimlere
bölünür; yenisi hazır olana dek önceki öneri ekranda kalır ve devir kapalıdır. Kapsamdan bir kişi ya da iş çıktıysa önceki öneri de kalkar.

**Devret**, tek başına gecikmeyi azaltan ve kalan önerilerin sırasını bozmayan bir işi listede onay isteyerek devreder. Diğer öneriler kuyruk değişince yeniden değerlendirilir;
başlanan planın kalan devirleri, daha azıyla daha iyisi yoksa öneri olarak sürer. Toplu uygulama ve kendiliğinden atama yoktur.

## 6. Sayfa

Kenar çubuğunda **İzle** grubundadır. Üç düzen Ayarlar › Düzen'den seçilir; sorular, sayılar ve yetki üçünde de aynıdır.

| Düzen | Biçimi |
| --- | --- |
| **Ufuk** (varsayılan) | Geçmiş, bugün ve gelecek tek çizimde. Katmanlar açılıp kapanır; Senaryo ve Dengeleme aynı çizimi değiştirir |
| **Soru defteri** | Yanıtı yazılı sorular; açılan sorunun altında kanıtı ve ayrıntısı |
| **Pano** | Öngörü, Senaryolar ve Dengeleme sekmeleri; Ana sayfadaki bileşen düzeneği |

- Sıra her yerde aynıdır: soru, tek cümlelik yanıt, kanıt, gidilecek işler. Cümleleri kural kurar (`decisionText.js`), model yazmaz.
- **Kapsam**: İşlerim, Ekibim, Tümü ve kurumsal süzgeç yalnız görünen işleri daraltır. Başka sayfadan gelen kurumsal kapsam yalnız bu
  sayfada geçerlidir, ortak süzgeci değiştirmez.
- Hiçbir kola girmeyen açık işler (sorumlusu yok, görünmüyor ya da o düzeyde bir kola bağlı değil) birikme cümlesinde sayısıyla söylenir.
- Gözlenen çizgi dolu, öngörü kesikli ve aralığı açık zeminli, varsayım altın rengidir. Turuncu yalnız bugünü gösterir. Göstergede yalnız
  çizimde bulunan işaretler yer alır.

| Düzey | İlk kapsam | Ufuk'ta önerilen sorular |
| --- | --- | --- |
| Çalışan | İşlerim | Riskli teslimler, olağandan uzun süren işler |
| Ekip lideri | Ekibim | Riskli teslimler, uzun süren işler, olağandışı haftalar, hedefe inme |
| Müdür | Ekibim | Birimlerde birikme, riskli teslimler, olağandışı haftalar |
| Direktör | Ekibim | Müdürlüklerde birikme, olağandışı haftalar, sonucun bağlı olduğu varsayımlar |
| Sektör başkanı | Tümü | Direktörlüklerde birikme, olağandışı haftalar, sonucun bağlı olduğu varsayımlar |

Düzey yalnız hazır düzeni ve ilk kapsamı seçer (`domain/organization/managementLevel.js`); yetki vermez, veri açmaz. Kullanıcının
kendi düzeni, görevi değişince de korunur.

### Öteki sayfalardan geçiş

| Yüzey | Ne gösterir |
| --- | --- |
| Ana sayfa | **Açık iş öngörüsü** ekip lideri ve üstünün Standart düzenindedir; **Gecikme olasılığı** katalogdadır. Değiştirilmiş düzenlere eklenmez |
| Ekip | **Dağılımı dengele**, Dengeleme bölümünü o sayfadaki birim seçimiyle açar |
| Plan görünümleri | Öngörü düğmesi çalışma alanının öngörüsünü açar; plan süzgeçleri uygulanmaz. Yalnız kendi işlerinizi listeliyorsanız **İşlerim** açılır |
| Projeler · Özet, Raporlar | Temsil edilebilir kapsamla geçiş yapılır. Rapor tarih süzgeci öngörünün gözlem penceresini değiştirmez. |
| Bilgin | `rota_work_forecast` ([Alan Araçları](YAPAY-ZEKA-ALAN-ARACLARI.md) §10.20). Sayfa, soruyu Bilgin'in yazma alanına koyar; gönderen kullanıcıdır |
| Yönetici Raporu | Yapılandırmada geçiş. Kanıt paketi değişmedi: öngörü ve senaryo sayıları rapora girmez |

## 7. Güvenlik ve yetki

- Bütün hesaplar yalnız kullanıcıya gelmiş görevleri görür. Kısmi erişimli projede sonuç "görebildiğiniz işler" için söylenir ve bu yazılır.
- Kişi adları yalnız kullanıcının gördüğü rehberden gelir. Dengeleme, yönetim kapsamındaki kişilerle sınırlıdır.
- Bilgin aracı salt okunurdur; projeleri ve görevleri kullanıcının yetkisiyle okur, sorumlu kimliği döndürmez, sonucu yeniden yetki
  denetiminden geçer. Yapay zekâ kapalıyken sayfanın bütün sayıları ve cümleleri aynıdır.

## 8. Bilinen sınırlar

- Öngörü nedeni açıklamaz: olağandışı haftanın ne olduğunu gösterir, niçin olduğunu söylemez.
- Yeni başlayan proje ya da ekipte 12 hafta dolmadan öngörü yoktur. Yıllık mevsimsellik ölçülmez.
- Bir birim diğerinden iş alıyorsa (transfer) bu, akışta yeni iş olarak görünür.
- Termin riski, terminin sonradan ertelendiğini bilemez; ertelenen iş zamanında bitmiş görünür.
- Dengeleme uzmanlığı, izni ve bağımlılığı bilmez; önerinin uygunluğuna yönetici karar verir.
- Sayfadaki **Ekibim** yöneticinin kendi işlerini de sayar; Bilgin'in "ekibim" yanıtı saymaz ve bunu yazar.
