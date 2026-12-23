# Sistem Yönetimi ve Üretim Gözlemlenebilirliği

MERGEN Rota'nın **Sistem Yönetimi** sayfası bir yapılandırma dökümü değil, bir
**işletim kokpitidir**. Amaç tektir: sistem yöneticisi tek sayfada, saniyeler
içinde şu soruları yanıtlayabilmelidir.

- MERGEN Rota sağlıklı mı? Sağlıklı değilse ne bozuk?
- Son zamanlarda ne değişti? Başarım kötüleşiyor mu?
- SQL, CN43N, SMTP, kimlik doğrulama ve arka plan çalışanları çalışıyor mu?
- Outlook ya da hatırlatma kuyrukları birikiyor mu? Kim/ne etkileniyor?
- Yönetici hangi güvenli eylemi alabilir? Sistem zaman içinde kararlı mıydı?

**Ürün ilkesi:** sağlıklı sistem sessizdir. Sorun ortaya çıktığında hemen
görünür, tanılanabilir ve eyleme dönüşebilir olmalıdır. Yönetici, neyin bozuk
olduğunu anlamak için kaynak koda bakmak zorunda kalmamalıdır.

---

## 1. Erişim ve yetki

Sayfa kenar çubuğunda **yalnızca `SYSTEM_ADMIN` rolüne sahip kullanıcılara**
gösterilir (`ADMIN_NAV_IDS`). Gizleme tek başına güvenlik DEĞİLDİR:

- Her yönetim ucu (`/api/mergen-rota/admin/system/*`) oturumdan türetilen
  yetkiyi **her istekte** yeniden denetler ve yetkisiz kullanıcıya `FORBIDDEN`
  (`403`) döner (`server/observability/adminRequestContext.js` →
  `assertSystemAdmin`).
- Yönetim sayfası gezinmede yalnızca bu yetkiye sahip kullanıcıya görünür;
  gizleme güvenlik sınırı değildir.
- Kullanıcı sayfa açıkken rolünü kaybederse kabuk kullanıcıyı **Ana sayfa**'ya
  güvenle geri alır.
- Sayfa **projeye değil sisteme** aittir. Bu yüzden üst çubukta seçili proje
  künyesi ve dışa aktarma denetimi gösterilmez (`GLOBAL_NAV_IDS`).

Rol tanımı ve yetki katmanının bütünü için bkz. `docs/YETKILENDIRME-MODELI.md`.

---

## 2. Sekmeler

Hiyerarşi **tek düzeydir**; her sekme kendi içinde bölümlere ayrılır.

| Sekme | Yanıtladığı soru |
| --- | --- |
| **Genel Durum** | Sistem sağlıklı mı, ne bozuk, ne yapmalıyım? |
| **Performans** | Başarım kötüleşiyor mu? Hangi işlem yavaş? |
| **Kuyruklar ve İşler** | Arka plan işleri akıyor mu, tıkanma var mı? |
| **Hatalar ve Olaylar** | Ne oldu, kaç kez oldu, hâlâ sürüyor mu? |
| **Entegrasyonlar** | Bağımlılıklara ulaşabiliyor muyuz? |
| **Aktif Kullanıcılar** | Şu anda kimler uygulamayı kullanıyor? |
| **Hatırlatma E-postaları** | Yaklaşan ve geciken görev ilkeleri, SMTP doğrulaması, şablonlar ve gönderim geçmişi |

Hatırlatma E-postaları sekmesindeki benzetim, geçerli alıcıları ve işlenmiş aralıkları gönderim yapmadan sayar. SMTP testi kurumsal uçla el sıkışmayı, kendime test e-postası ise yalnız yöneticinin dizinden çözülen adresine sentetik gönderimi doğrular. Gerçek gönderim ayrı onay gerektirir ve kayıtlı ayarları kullanır. Geçmiş SMTP kabulünü, görev sayısını ve tetikleyiciyi ayrı gösterir. [Görev hatırlatmaları](GOREV-HATIRLATMALARI.md).


Sekmeler erişilebilir sekme anlamlarını kullanır (`role="tablist"/"tab"/
"tabpanel"`, dolaşan `tabindex`, ok tuşları + `Home`/`End`). Etkin sekme
yenilemeler arasında korunur.

Sağlık şeridi ve sekmeler sayfanın üstünde sabit kalır. Yedi sekmenin tamamında dikey kaydırma yalnızca alt içerik paneline uygulanır; panel ile sekmeler arasında 14 piksel boşluk vardır. Sekme değiştiğinde yeni panel baştan açılır. Panel klavyeyle odaklanıp kaydırılabilir; uzun tablolardaki mevcut iç kaydırma alanları ve yapışkan tablo başlıkları korunur.

Hatırlatma yönetimi **taşınmıştır, çatallanmamıştır**: var olan
`ReminderSettingsView` olduğu gibi yedinci sekmeye gömülür. Yetki, şablon
doğrulama, zamanlayıcı ve SMTP davranışı değişmemiştir
(`docs/GOREV-HATIRLATMALARI.md`).

---

## 3. Sağlık modeli

Durum anlamları **tek kaynakta** tanımlıdır
(`domain/observability/healthModel.js`) ve sunucu ile istemci aynı modülü
kullanır.

| Durum | Anlamı |
| --- | --- |
| **Sağlıklı** | Ölçüldü ve beklendiği gibi çalışıyor. |
| **Dikkat** | Ölçüldü, çalışıyor ama eşiğe yaklaştı ya da kısmi hata var. |
| **Kritik** | Ölçüldü ve çalışmıyor; kullanıcı etkisi vardır. |
| **Bilinmiyor** | ÖLÇÜLEMEDİ. Sağlıklı sayılmaz. |
| **Yapılandırılmamış** | Bileşen bilinçli olarak kapalı; toplam sağlığı düşürmez. |

**Bayat (stale)** ayrı bir bayraktır: değer ölçülmüştü ama üzerinden beklenenden
uzun süre geçti. Bayat bir bileşenin son bilinen değeri gösterilir, "şu anda
sağlıklı" DENMEZ.

Genel durum bileşenlerden **türetilir** (kodlanmış değildir):

```
Kritik > Dikkat > Bilinmiyor > Sağlıklı
```

Ölçülebilir hiçbir bileşen yoksa sonuç **Bilinmiyor**'dur; boş liste asla
"sağlıklı" değildir. Açık uyarıların ağırlığı da genel duruma katılır.

### Yönetici ne yapmalı?

| Genel durum | İlk adım |
| --- | --- |
| **Kritik** | Genel Durum → *Dikkat Gerektirenler*'in en üstündeki kaydı açın; önerilen eylemi uygulayın. |
| **Dikkat** | Aynı listeyi inceleyin; çoğu koşul kuyruk yaşı ya da eşik aşımıdır. |
| **Bilinmiyor** | Ölçülemeyen bileşeni Entegrasyonlar sekmesinden **Bağlantıyı Test Et** ile deneyin. |
| **Bayat** | Sağlık şeridindeki yenileme düğmesini kullanın; sürüyorsa sunucu/ağ erişimini denetleyin. |

---

## 4. Kalıcı sağlık şeridi

Hangi sekme açık olursa olsun sayfanın üstünde tek satır olarak durur ve şunları söyler:
genel durum ve kısa açıklaması (dikkat isteyen bileşen ve açık uyarı sayısı),
çekirdek bileşenlerin (SQL · CN43N · SMTP · Outlook · Kimlik) tek tek durumu, son
başarılı yenileme anı ve bilginin bayatlayıp bayatlamadığı. Bir bileşene tıklamak
ilgili sekmeye götürür.

Sayfada **tek yenileme düğmesi** vardır; hem şeridi hem açık sekmeyi tazeler
(`AdminRefreshContext`). Sekmelerin kendi yenileme düğmesi yoktur; bayat veri
uyarısı ise sekmenin içinde yazılır.

---

## 5. Genel Durum sekmesi

Sağlık özeti üstteki şerittedir; burada yinelenmez.

1. **Dikkat Gerektirenler** — açık uyarılar ve henüz uyarıya dönüşmemiş
   sağlıksız bileşenler; ağırlığa ve tazeliğe göre sıralı. Her kayıt ne
   olduğunu, ağırlığını, bileşenini, ilk/son görülme anını, hâlâ sürüp
   sürmediğini ve **önerilen eylemi** söyler.
2. **Bileşen sağlığı** — uygulama, ana SQL Server, CN43N/kurumsal WBS, kurumsal
   personel/proje kaynağı, kimlik doğrulama, SMTP, Outlook teslimatı, hatırlatma
   hizmeti, yapay zekâ hizmeti ve süreç kaynakları. Her biri bir satırdır; tıklanınca
   güvenli teknik künye açılır.
3. **İşletim göstergeleri** — API P95, hata oranı, bekleyen/hatalı Outlook
   teslimatı, en eski bekleyen kayıt, son CN43N eşitlemesi, son hatırlatma turu,
   süreç belleği, çalışma süresi. Gecikme, hata oranı, bellek ve kuyruk
   derinliğinin küçük eğilimi değerin yanındadır.
4. **Son işletim olayları** — bu sunucunun belleğindeki en yeni satırlar.

Genel Durum isteği bilinçli olarak **hafiftir**: birkaç küçük yoklama sorgusu,
dizinli bir uyarı okuması ve süreç belleğindeki toplamlar. 30 günlük geçmiş bu
uçta okunmaz.

---

## 6. Performans sekmesi

Zaman aralığı **sunucuda sınırlanır**; yalnızca tanımlı dört pencere geçerlidir:
`Son 1 saat`, `24 saat`, `7 gün`, `30 gün`. Tanınmayan değer varsayılana düşer.

- **Özet** — istek sayısı, hata oranı, ortalama, P50/P95/P99, en yavaş gözlem ve
  güncel pencere.
- **Grafikler** — yüzdelik dağılımı, hata oranı, istek hacmi, süreç belleği,
  Outlook kuyruk derinliği ve **yapay zekâ yükü** (etkin ve sıradaki yapay zekâ
  istekleri; telemetri turunda dakikada bir, son turdan bu yana kapasite
  değişimleriyle biriken zaman ağırlıklı ortalama olarak yazılır — tur arasında
  başlayıp biten yük de görünür, boştayken sıfırdır — ve **süreç başına
  ortalama** gösterilir; birden çok uygulama örneği ölçüm yazdıysa örnek sayısı
  yalnızca bilgi olarak belirtilir, toplam yük diye çarpılmaz). Ölçüm
  bulunmayan kovada çizgi **kesilir**;
  eksik veri sıfır gibi çizilmez.
- **Yavaş İşlemler** — işlem adı, sayı, P50/P95/P99, hata oranı ve son görülme;
  başlıktan sıralanır. Listeye giren işlemler **ortalama gecikmeye** göre
  seçilir: toplam süre ölçüt olsaydı yoğun ama hızlı bir uç, düşük hacimli ama
  çok yavaş bir ucu listeden düşürürdü.
- **Kaynaklar** — çalışma zamanı sürümü, platform, RSS, yığın, yığın oranı,
  süreç CPU kullanımı, olay döngüsü gecikmesi, sunucu yükü ve belleği.

**Temel karşılaştırması** yalnızca yeterli örnek varken yapılır (varsayılan 20):
`Snapshot P95: 820 ms · 7 günlük baz: 610 ms · +34%`. Eşik **iki pencere için de**
geçerlidir: az örnekli bir güncel pencereden çıkarılan yüzde de gösterilmez.
Taban penceresi seçilen aralığın **başladığı anda biter**; aksi halde `7g`
seçiminde güncel pencere ile taban aynı kayıtları içerir ve karşılaştırma hep
düz çıkardı. Normal istatistiksel dalgalanma hata olarak etiketlenmez. Taban
sıfırken (ör. geçen hafta hiç hata yokken) oran tanımsızdır; değişim gizlenmez,
"yeni oluştu" olarak bildirilir.

Kovalar arası yüzdelikler **ağırlıklı ortalamadır** ve öyle sunulur: birden çok
kovadan türeyen değerler arayüzde **`≈`** ile işaretlenir. Kesin yüzdelik
yalnızca ham örneklerin durduğu güncel pencerede hesaplanır.

### Ölçülen işlemler

Ölçüm sarmalayıcısı imzayı ve yanıtı değiştirmez, yalnızca süreyi, sonucu ve
ilişkilendirme kimliğini kaydeder. Üretimde kapsanan yüksek değerli yollar:

| İşlem | Karşılığı |
| --- | --- |
| `api.snapshot` | Anlık görüntü + oturum yüklemesi |
| `api.commit` | Değişiklik kümesi kalıcılaştırması |
| `api.session` | Oturum bağlamı |
| `api.reminders.run` / `api.reminders.status` | Hatırlatma turu ve gönderim durumu |
| `api.outlook.state` / `api.outlook.bulk-add` | Outlook durumu ve toplu ekleme |
| `api.admin.reminder-settings[.save]` | Hatırlatma yapılandırması |
| `api.admin.system.*` | Yönetim konsolu uçları |
| `background.outlook.outbox` | Otomatik Outlook turu |
| `background.reminders.run` | Otomatik hatırlatma turu |
| `admin.outlook.run` / `admin.wbs.sync` | Yönetici eylemleri |

Mekanizma genişletilebilir: yeni bir yol `withRouteObservability(...)` ya da
`observeOperation(...)` ile kapsama alınır. HTTP `4xx` istemci kararıdır ve hata
oranına yazılmaz; yalnızca `5xx` sunucu hatası sayılır.

### Anlık görüntü ve kayıt aşaması tanısı

`api.snapshot` ve `api.commit` toplam süreleri korunur; bunlara ek olarak sabit
adlı `phase.snapshot.*` ve `phase.commit.*` ölçümleri toplanır. Faz adları
`api.` ile başlamadığı için Genel Durum API yüzdeliklerini ve hata oranını
şişirmez. Ölçümler yalnız süre ve başarı/hata kodu taşır; görev, proje, Sicil,
ad, e-posta veya açıklama içermez.

Anlık görüntü tarafında katalog çağrısı, SERIALIZABLE okuma işlemi, yetkilendirme,
ana anlık görüntü sorgusu, varsayılan takvim, tarih değişikliği kutusu, oturum ve
yanıt hazırlama ayrı görülebilir. Sorumlu projeksiyonu artık ana SQL paketinin
beşinci sonuç kümesinde döner; `phase.snapshot.assignees` için yeni örnek
üretilmez. Bu iş ve JavaScript projeksiyonu `phase.snapshot.main-query`
süresine dahildir. Eski sorumlu fazının sıfırlanması bir hızlanma ölçümü değildir;
geçmiş örnekler saklama süresi boyunca ekranda kalabilir.

#### Ana sorgunun alt ölçümleri

`phase.snapshot.main-query` **adı ve kapsamı değişmedi**; altına iki iç ölçüm
eklendi:

| Ölçüm | Ne ölçer |
| --- | --- |
| `phase.snapshot.main-query.sql` | Tek SQL paketinin gönderilmesi, çalışması ve bütün sonuç kümelerinin okunması |
| `phase.snapshot.main-query.projection` | Sonuç kümelerinin JavaScript anlık görüntü yüküne dönüştürülmesi |

Bu ikisi `phase.snapshot.main-query` içinde ARDIŞIKtır ve toplamları ana
ölçüme yaklaşır. İç içe fazlarla (`api.snapshot` → `phase.snapshot.transaction`
→ `phase.snapshot.main-query`) **toplanmazlar**; iç içe süreler birbirini
kapsar, yan yana toplanmaları toplam gecikmeyi iki kez saydırır.

SQL süresi ayrıca paketin KENDİ içinde dört ardışık aşamaya ayrılır. Aşama
saatleri toplu işin içindedir; ölçüm için ek gidiş-dönüş yapılmaz, toplu iş
bölünmez. Değerler son (on üçüncü) sonuç kümesinde tek satır olarak döner ve
yalnızca milisaniye taşır:

| Ölçüm | Ne ölçer |
| --- | --- |
| `phase.snapshot.main-query.sql.scope` | Yönetim kapsamı, kişisel görev kapsamı ve görünür proje kümesi |
| `phase.snapshot.main-query.sql.task-scope` | Görünür görev kümesi, sorumlu sayımı ve kısmi WBS ata zinciri |
| `phase.snapshot.main-query.sql.directory` | Rehber Sicil kümesi ve kişi rehberi maddileştirmesi |
| `phase.snapshot.main-query.sql.result-sets` | On iki sonuç kümesinin üretilmesi ve istemciye akıtılması |

Bu dört aşama **birbirini kapsamaz**, ardışıktır: toplamları
`phase.snapshot.main-query.sql` süresine yaklaşır (aradaki fark ağ ve sürücü
payıdır). Hangi aşamanın baskın olduğunu okumak, sonraki iyileştirmenin nereye
yapılacağını söyler; örneğin `directory` baskınsa darboğaz kurumsal HR02
rehber görünümüdür, `result-sets` baskınsa sıralama ve satır aktarımıdır.

Tanı satırı Sicil, ad, e-posta, proje, görev, açıklama ya da yetki ayrıntısı
İÇERMEZ; yalnızca dört tam sayı taşır. Aşama ölçülemezse (değer boş dönerse)
örnek üretilmez: eksik örnek, uydurma bir "0 ms" örneğinden dürüsttür.

`observePhase()` fırlatılan her hatayı başarısız faz sayar; API hata oranı ise
yalnız HTTP 5xx yanıtlarını sayar. Bu yüzden faz ve API hata oranlarının eşit
olması beklenmez. Bu anlamlar değiştirilmemiştir.

Kayıt tarafında istek doğrulama, SERIALIZABLE işlem, niyet doğrulama,
bağımlılık uzlaştırması, bütünlük planlama, yetkilendirme, görev yazması,
hedefli yetkili yanıt ve yanıt hazırlama ayrıştırılır. Normal görev kaydında
bütünlük planlamasının doğruladığı `dependencyMutation=false` bağımlılıkları
artık silinip yeniden eklenmez; aynı projedeki kaynak/hedef kapsam denetimi bir
kez kullanılır. Sorumlu listesi gerçekten değiştiğinde personel doğrulaması da
Sicil başına sorgu yerine tek, set tabanlı sorgudur.

Bu değişiklikler yalıtım düzeyini, SQL zaman aşımını, havuz boyutunu veya
veritabanı ayarlarını değiştirmez ve yeni dizin/göç eklemez. Üretim doğrulaması
önce `api.snapshot` / `api.commit` P50-P95-P99 değerlerini, sonra aynı
penceredeki `phase.*` kırılımını karşılaştırmalıdır. SERIALIZABLE işlem süresi
iç fazların belirgin biçimde üstünde kalıyorsa sorgu süresinden çok
kilit/işlem beklemesi ayrıca incelenmelidir; üretimde ölçülmemiş milisaniye
kazancı varsayılmaz.

---

## 7. Kuyruklar ve İşler sekmesi

**Kritik kural: dolu kuyruk kendiliğinden sorun değildir; YAŞLANAN ya da tıkanan
kuyruk sorundur.** Bu yüzden sayımların yanında yaş, deneme sayısı ve çalışan
nabzı da öne çıkarılır.

### Outlook takvim teslimatı

Çalışan durumu ve tur aralığı, kuyruk sayıları (bekleyen · hazır · işleniyor ·
hatalı · deneme eşiğini aşan), **en eski bekleyen kayıt** (hiç denenmemiş
kayıtlar için gerçek bekleme süresi), en yüksek deneme sayısı ve son başarılı
teslimat. Bekleyen kayıtların güvenli künyesi tablo hâlinde listelenir: kayıt
numarası, görev referansının kısaltması, işlem (DAVET/İPTAL), deneme sayısı, son
durum değişikliği, sonraki deneme ve son hata kodu. **Alıcı adresi, takvim
kimliği ve ileti içeriği hiçbir koşulda gösterilmez.**

### Hatırlatma turları

Kuyruklar ve İşler otomatik gönderim ilkelerinin durumunu gösterir. 0021 geçişinden sonra teslimat geçmişi için **Hatırlatma E-postaları → Gönderim geçmişi** bölümünü açın. Zamanı, tetikleyiciyi, SMTP kabulünü ve görev sayılarını buradan izleyebilirsiniz.

### Atama bildirimi postaları

Görev panelindeki **Sorumlulara e-posta bildirimi gönder** kutusunun dayanıklı
kuyruğu. Çalışan durumu ve tur aralığı, bekleyen · başarısız · gönderilen
sayıları, sıradaki deneme ve son gönderim gösterilir. **Başarısız** sayısı ayrı
ve vurgulu tutulur: deneme eşiği dolan kayıt kendiliğinden yeniden denenmez, bu
yüzden sayının görünür kalması tek uyarı yoludur. Bölüm yalnızca sayı ve zaman
taşır; **alıcı adresi, görev başlığı ve ileti gövdesi hiçbir koşulda
gösterilmez.** `0015` göçü uygulanmamışsa bölüm sayı uydurmaz, "şema eksik" der. Kuyruk başka bir nedenle okunamazsa (ör. yeni tabloya izin verilmemiş) yalnızca bu bölüm `QUEUE_READ_FAILED` kodunu gösterir; Outlook, hatırlatma ve CN43N bölümleri etkilenmez.
Kuyruk Outlook'tan bağımsızdır: kutu işaretlenmeden kaydedilen bir görev buraya
hiç iş bırakmaz.

### CN43N / kurumsal WBS eşitlemesi

Son eşitleme anı, eşitlenen proje ve düğüm sayısı, tazelik penceresi ve
pencerenin açık olup olmadığı.

### Güvenli yönetici eylemleri

| Eylem | Ne yapar | Koruma |
| --- | --- | --- |
| **Şimdi Çalıştır** (Outlook) | Bekleyen teslimatları hemen işler | Çalışanla aynı kiralı sahiplenme yolu; ikinci davet üretmez |
| **Başarısızları Yeniden Dene** | Deneme sayacını ve sonraki deneme anını sıfırlar | `QueueSeq` ve `SEQUENCE` DEĞİŞMEZ; kiralı (süren) teslimata dokunulmaz |
| **Şimdi Eşitle** (CN43N) | Kurumsal ağacı tazeler | Kaynak yapılandırılmamışsa eylem sunulmaz |
| **Gerçek Gönderimi Başlat** (hatırlatma) | Yönetici onayıyla kayıtlı ilkeleri çalıştırır | Yalnızca görev hatırlatma e-postaları gönderilir |

Etkisi olan eylemler **iki adımlıdır**: düğme önce onay ister, sonra çalışır.
Outlook ve CN43N kuyruk eylemleri ile entegrasyon testleri SQL Server `sp_getapplock` ile bütün uygulama örnekleri arasında korunur. Aynı eylemin ikinci isteği `409 CONFLICT` alır. Gerçek hatırlatma gönderimi, ayar sürümünü doğrular ve görev–alıcı aralıklarını SQL işleminde sahiplenir.

Bilinçli olarak **"Kuyruğu Temizle" ya da yıkıcı bir sıfırlama eylemi yoktur**:
mevcut mimaride böyle bir işletim gereksinimi kanıtlanmamıştır ve kuyruk
semantiği zaten kendi kendini toparlar.

---

## 8. Hatalar ve Olaylar sekmesi

Ham günlük dökümü **değildir**. Her kayıt kararlı bir **olay kodu**, bileşen,
ağırlık, okunur özet, güvenli tanı ayrıntısı, ilişkilendirme kimliği, ilk/son
görülme anı ve **yineleme sayacı** taşır.

**Ağırlık modeli:** `Bilgi · Uyarı · Hata · Kritik`.

**Yinelenen sorun tek satırda toplanır.** Sekiz yüz özdeş SMTP hatası sekiz yüz
uyarı değil, sayacı sekiz yüz olan tek bir kayıt üretir.

**Süzgeçler:** ağırlık, bileşen, olay kodu, zaman aralığı, uyarı durumu (açık /
çözülenler dâhil) ve metin araması. Liste sayfalanır.

Arama metni **harfi harfine** aranır: `_`, `%` ve `[` gibi karakterler joker
sayılmaz, atılmaz da. `HTTP_500` ya da `TELEMETRY_DATA_DROPPED` araması tam
olarak o kaydı bulur.

**Uyarı yaşam döngüsü:** `Açık → Onaylandı → Çözüldü`.

- **Onay**, uyarının sorumluluğunun alındığını gösterir; koşulu ÇÖZMEZ. Sorun
  sürüyorsa sayaç ilerlemeye devam eder.
- **Çözme** kararını yalnızca sağlık değerlendirmesi verir. Uyarı, "geçerli
  yenilemede görünmediği için" kapanmaz; koşulun gerçekten düzeldiği art arda
  temiz gözlemlerle doğrulanır.

Bir kayda tıklamak, güvenli teknik bağlamı taşıyan bir **ayrıntı çekmecesi**
açar (kod, bileşen, ilişkilendirme kimliği, zamanlar, yineleme, temizlenmiş
bağlam, önerilen eylem).

### Otomatik uyarılar

| Olay kodu | Koşul |
| --- | --- |
| `DATABASE_UNAVAILABLE` | Ana veritabanı yoklaması başarısız |
| `DATABASE_SLOW` | Yoklama yanıtı yavaş |
| `AUTHENTICATION_MISCONFIGURED` | Kurumsal oturum açma yapılandırması eksik |
| `CORPORATE_WBS_STALE` | Son başarılı eşitleme eşikten eski |
| `CORPORATE_WBS_STATUS_UNAVAILABLE` | Eşitleme durumu ÖLÇÜLEMİYOR (okunamadı ya da hiç eşitleme yok) |
| `CORPORATE_WBS_SYNC_FAILED` | Eşitleme başarısız (kayıtlı kod; ölçüm yokluğu bu kodu üretmez) |
| `SMTP_CONFIG_INVALID` | SMTP yapılandırması geçersiz |
| `OUTLOOK_WORKER_STALE` | Çalışan başlamamış ya da nabzı eskimiş |
| `OUTLOOK_QUEUE_AGING` | En eski bekleyen kayıt eşiği aştı |
| `OUTLOOK_DELIVERY_FAILED` | Hatalı / deneme eşiğini aşan teslimat |
| `REMINDER_RUN_FAILED` | Son otomatik hatırlatma turu başarısız |
| `API_ERROR_RATE_HIGH` | Hata oranı eşiği aştı |
| `API_LATENCY_HIGH` | P95 eşiği aştı |
| `MEMORY_PRESSURE` | Süreç yığını sürekli yüksek |
| `TELEMETRY_DATA_DROPPED` | Sınır aşımı nedeniyle telemetrinin bir bölümü kaydedilemedi |

**Ölçülemeyen kural temiz gözlem sayılmaz.** Bir koşulun bu turda görünmemesi
iki ayrı şey olabilir: koşul düzelmiştir ya da hiç ölçülememiştir. Örneği
yetersiz bir pencere ya da okunamayan bir bileşen, açık bir uyarıyı "düzeldi"
diye kapatmaz; çözülme yalnızca iyileşmeyi KANITLAYAN ölçümlerle olur.

**Süreç yeniden başladığında** çırpınma izleyicisi boşalır; bu yüzden kalıcı
olarak açık duran uyarı anahtarları izleyiciye yeniden tohumlanır. Aksi halde
koşulu yeniden başlatma sırasında düzelen bir uyarı sonsuza dek açık kalırdı.

**Çırpınma koruması:** bir koşul, uyarı açılmadan önce üst üste iki
değerlendirme turunda görülmelidir; çözülme de aynı sayıda temiz tur ister.
Eşik uyarıları ayrıca en az 20 örnek olmadan hiç üretilmez — birkaç isteklik bir
pencereden eğilim çıkarılmaz.

Bu kapsamda **e-posta uyarısı ya da dış çağrı sistemi yoktur**; uyarılar
uygulama içindedir.

---

## 8b. Aktif Kullanıcılar sekmesi

Sekme **yalnızca SYSTEM_ADMIN** içindir. Yetki, öteki yönetim uçlarıyla aynı kapıdan (`assertSystemAdmin`) sunucuda bağımsız olarak denetlenir; gezinmeyi gizlemek sınır değildir.

### Tanım

Bu liste "oturum açmış kullanıcılar" DEĞİLDİR. Tanım açıktır:

> **Aktif = son 3 dakika içinde kimliği doğrulanmış bir nabız (heartbeat) görülmüş kullanıcı.**

Nabız aralığı **90 saniyedir** — pencerenin yarısından kısadır, böylece tek bir kayıp nabız kişiyi listeden düşürmez. Nabız yalnızca uygulama açık, sekme görünür ve kullanıcı Gerçek Sistem kipindeyken gönderilir. **Olağan API istekleri varlık yazmaz** ve istek düzeyinde telemetri satırı üretilmez.

### Sekmeler arası davranış

Aynı tarayıcıdaki sekmeler paylaşılan bir kilit üzerinden **tek önder** seçer; yalnızca önder nabız gönderir. Önder gizlendiğinde, kapandığında ya da uygulamadan çıkıldığında kilidini **bırakır**; görünür izleyici kilidi 15 saniyede bir yoklar ve boşalan önderliği hemen devralır, görünür olan sekme de beklemeden bir nabız gönderir. Önderin sekmesi donarsa kilit bir nabız aralığı + 30 saniye sonra bayatlar ve başka bir sekme devralır; en kötü durumda iki nabız arasındaki boşluk (2 dk 15 sn) aktiflik penceresinin içinde kalır. Paylaşılan depo kullanılamıyorsa (özel kip, engellenmiş site verisi) her sekme kendi nabzını gönderir; Sicil başına tek satır yazıldığı için maliyet yine sınırlıdır.

Tarayıcı kapanışı, ağ kesintisi ve oturum düşmesi ayrıca ele alınmaz: nabız durur ve kullanıcı pencere dolunca listeden kendiliğinden çıkar. Birden çok uygulama örneği aynı satırı günceller; satır sayısı örnek sayısıyla büyümez.

### Ekran

Üstte dört gösterge durur: **Şu anda aktif**, **Son 15 dakikada aktif**, **Aktif direktörlük**, **Aktif müdürlük**. Kurumsal sayaçlar aktif kümenin **tamamı** üzerinden veritabanında çözülür; satır sınırı yalnızca tabloya uygulanır, böylece sınırın ötesinde kalan bir direktörlük ya da müdürlük doğru toplamın yanında eksik sayılmaz. Altındaki tablo Ad Soyad, Sicil, Direktörlük, Müdürlük, Birim, aktif olduğu süre ve son görülme sütunlarını taşır; yalnızca sistem yöneticisinin zaten görmeye yetkili olduğu künye gösterilir. Tablo kabı klavyeyle odaklanabilir: içinde etkileşimli öğe yoktur, uzun liste yalnızca böyle kaydırılabilir. Satırdaki aktiflik noktası ve aktif süre, tarayıcı saatiyle değil yanıtın **sunucu** başvuru anıyla (`generatedAt`, SQL Server saati) hesaplanır: saati sapmış bir yönetici bilgisayarında liste, sunucuda hesaplanan göstergelerle çelişmez.

Demo Kipinde varlık sorgusu **hiç çalışmaz**; sekme sıfır aktif kullanıcı bildirmek yerine verinin okunmadığını açıkça söyler.

Yerleşim kalan yüksekliği doldurur: göstergeler üstte sabit kalır, tablo alanı kalan alanı kaplar, altta kullanılmayan boşluk bırakılmaz, yalnızca tablo gövdesi kaydırılır ve tablo başlığı satırlar kayarken görünür kalır. Davranış var olan sabit sağlık şeridi / sekme yerleşimiyle uyumludur.

### Başarım

Veri **yalnızca bu sekme etkinken** 30 saniyede bir yoklanır; sekme gizliyken yoklama durur (`useAdminResource`). Varlık verisi ana uygulama anlık görüntüsüne hiçbir zaman girmez. Sorgu `IX_MR_UserPresence_LastSeenAt` dizinini kullanır, son 15 dakikayla sınırlıdır ve en fazla 200 satır döndürür.

---

## 9. Entegrasyonlar sekmesi

Kartlar tek soruyu yanıtlar: **MERGEN Rota bağımlılıklarına ulaşabiliyor mu?**

| Entegrasyon | Tür |
| --- | --- |
| MERGEN Rota SQL Server | Ana veritabanı |
| CN43N / kurumsal WBS kaynağı | İkincil SQL Server |
| Kurumsal personel kaynağı (HR02) | Kurumsal görünüm |
| Kurumsal proje kaynağı | Kurumsal görünüm |
| Kurumsal proje sorumluluk kaynağı | Kurumsal görünüm |
| Kimlik doğrulama (Keycloak) | Kurumsal oturum açma |
| SMTP posta sunucusu | Kurumsal posta |
| **Outlook takvim teslimatı** | **SMTP + iCalendar** |
| Yapay zekâ sağlayıcısı | OpenAI uyumlu kurum içi uç |

> Outlook tümleştirmesi Microsoft Graph ya da EWS **değildir**; davetler kurum
> içi SMTP üzerinden iCalendar (`METHOD:REQUEST`/`CANCEL`) olarak gönderilir.

Her satır durumu, yapılandırma bilgisini (**Yapılandırılmış** /
**Yapılandırılmamış**), son başarılı etkileşimi, son hatayı ve gecikmeyi
gösterir.

**Yapılandırmanın eksiksizliği erişilebilirlik değildir.** Yoklamayla
denetlenemeyen bağımlılıklar (Kimlik, SMTP, Outlook) yalnızca yakın zamanda **başarılı
bir yoklama** varsa *Sağlıklı* olur; hiç denenmemişse ya da son başarı
bayatlamışsa durum *Bilinmiyor*, son deneme başarısızsa *Dikkat* olur. Aksi
halde bağımlılık erişilemez hale geldikten sonra da satır sağlıklı kalırdı.

**Bağlantıyı Test Et** eylemi **yıkıcı değildir**:

- veritabanı ve kurumsal görünüm testleri `SELECT 1` / `TOP (1)` düzeyindedir,
- **SMTP testi ileti GÖNDERMEZ**: yalnızca bağlantı ve `EHLO` el sıkışması
  denenir, `QUIT` ile kapanır. Kimlik doğrulama da denenmez — art arda başarısız
  denemeler kurumsal hesabı kilitleyebilir.
- **Kimlik testi oturum açmaz**: yalnızca ortak anahtar kümesi (JWKS) adresi
  okunur; kimlik bilgisi gönderilmez, hesap kilitlenmez.
- **Yapay zekâ testi model çalıştırmaz**: `GET /models` isteğidir; kurumsal
  anahtar tanımlıysa o kullanılır, hata yanıtının yalnızca HTTP durumu okunur ve
  başarılı yanıtın boş olmayan bir model listesi olduğu doğrulanır. Testin
  tamamı (sağlayıcı çağrıları, model kaydı ve şema doğrulaması) **tek bir 6 sn
  süre sınırı** altındadır; bildirilen süre kurulum doğrulamasını da kapsar.
  Yönetici sekmeden ayrılırsa (ya da Demo Kipine geçerse) tarayıcıdaki test
  isteği kesilir, sunucu da testi iptal eder ve sonuç olarak yazılmaz.
  Reddedilen kurumsal anahtar, 404/3xx ya da geçersiz istek sağlık hatası
  sayılır; kart önceki başarıya rağmen *Dikkat* gösterir. Kurumsal anahtarla
  alınan liste ancak uç rastgele bir denetim anahtarını 401/403 ile
  reddediyorsa anahtarın kanıtıdır; değilse test başarısız olur
  (`DEFAULT_KEY_UNVERIFIED`) ve kart, ondan sonra başarılı bir test olmadan 15
  dakika boyunca sağlıklı görünmez. Kurumsal anahtar tanımlı değilken
  anahtarsız isteğe dönen 403 başarı sayılmaz (`ACCESS_FORBIDDEN`). Kartın
  gecikme alanı son testin süresidir. Uca ulaşıldıktan sonra kalan yapılandırma
  sorunları, model kaydı, `chat.fast` profili ve modelinin uçta bulunması ile —
  kişisel anahtar saklama açıksa, kurumsal anahtar tanımlı olsa da — kişisel
  anahtar tablosu (0016) doğrulanır. Şema doğrulaması SQL havuzunu kısa süre
  kullanabilir; ancak sağlayıcı beklenirken yönetim kilidinin SQL işlemi
  tutulmaz ve aynı süreçte tek test kuralı korunur. Bütün bağlantı testleri
  yalnızca aynı kaynaktan başlatılabilir.
- Yapay zekâ bileşeninin sağlığı ağ beklemez; yapılandırma, model kaydı
  (`chat.fast` dâhil), kişisel anahtar tablosu (son 15 dakikadaki gözlem),
  süreç belleğindeki kapasite, kira öncesi rehber denetiminin kapısı, kurumsal
  anahtarın son reddi (yaşlanarak kalkmaz), sağlayıcıya ulaşmadan düşen son
  hizmet hatası ve son sağlayıcı sonuçlarından türetilir. Kapasite için
  yalnızca paylaşılan kapasitenin dolması (kullanıcı sınırı değil) uyarı
  sayılır; bileşen hiçbir zaman *Kritik* olmaz ve boştayken
  *Bilinmiyor* durumu genel başlığı düşürmez (bkz. `docs/YAPAY-ZEKA-PLATFORMU.md`).
- Yapay zekâ hizmeti ayrıntısı Rota AI akışlarını da özetler: *İlk metin P95*
  (isteğin ağ geçidine girişinden ilk görünür metne kadar geçen süre) ve *Akış
  sonuçları* (tamamlanan, durdurulan, yarıda kalan, süre aşımı, başlamadan
  başarısız); *Profil dağılımı* profil başına istek sayısını (ör.
  `chat.general`, `chat.reasoning`) gösterir. İşlem ölçümleri `ai.provider.stream`, `ai.stream.first_token`,
  `ai.stream.provider_start` ve `ai.api.assistant.*` adlarıyla yazılır; olağan
  API gecikme özetine karışmaz. Hiçbiri soru, yanıt ya da başlık taşımaz.
- `MERGEN_ROTA_AI_TOOLS_ENABLED=true` iken aynı ayrıntı **Rota verisi
  araçlarını** da gösterir: özelliğin ve kanıt tablosunun (0018) durumu, araç
  çağrı sayısı ve P95 gecikmesi, araç hata sınıfları (ör. `NOT_FOUND 2 ·
  TIMEOUT 1`), kanıtlı / genel / aday seçimi / bulunamadı / hizmet kullanılamıyor / doğrulanamayan / düzeltilen yanıt sayıları,
  *Standart → Derin düşünme devri* (devir sayısı, nedene ve sonuca göre),
  *Görünür çıktısız model yanıtı* sayısı ve araç SQL kapısının doluluğu. Devir
  ve boş yanıt ayrıntıları (istenen kip, kullanılan modeller, neden, kanıtın
  yeniden kullanımı, sonuç; bitiş nedeni, belirteç sayıları ve süreler)
  sırasıyla `ai.grounded.turn` tamamlanma kaydının `context.escalation` alanında ve
  `ai.provider.empty_completion` işletim olayında
  içeriksiz olarak yazılır. `BUSY` de araç hizmeti sağlık uyarısına katılır. Bileşen şu durumlarda uyarır: araç kayıt defteri
  geçersiz, 0018 kurulmamış (veri kaynağı unavailable verir), araç yetenekli
  profiller (`chat.tools`, `chat.tools.reasoning`) kullanılamıyor ya da son
  beş dakikada bir araç hizmet hatası (`TIMEOUT`, `DATABASE_UNAVAILABLE`,
  `INTERNAL`) oluştu. Araç ölçümleri `ai.tool.call` adıyla yazılır; yalnızca
  araç adı, sonuç sınıfı, süre ve sonuç boyutu taşır — bağımsız değişken,
  sonuç içeriği, soru, yanıt ya da SQL yazılmaz. Ayrıntı: `docs/YAPAY-ZEKA-ALAN-ARACLARI.md`.

**Aşama 2 gerçek TEST kabulü (29.09.2026):** Rota AI'nin gerçek `/bilge`
yolu üzerinden akış, durdurma/yeniden deneme, profil dağılımı, konuşma
kalıcılığı, iki Sicil yalıtımı, kişisel/kurumsal anahtar seçimi ve yavaş
sağlayıcı sırasında olağan Rota işlemlerinin yalıtımı kullanıcı kabulünde
başarıyla doğrulandı. Uzun üretimde bağlantı sürdü; gizli değerler ve konuşma
metni yönetim telemetrisinde görünmedi. Aşama 3'e geçişte bu davranışlar
gerileme sözleşmesi olarak korunmalıdır.

Aynı anda **tek test** çalışır: ikinci bir test başlatılabilseydi ilkinin bitişi
bütün düğmeleri erken açar ve yinelenen yoklamalar gönderilebilirdi.

---

## 10. Gerçek zamana yakın davranış

Yönetim konsolu **yoklama** ile tazelenir; WebSocket/SSE eklenmez.

- Sağlık şeridi ve Genel Durum: varsayılan **10 saniye**
  (`MERGEN_ROTA_ADMIN_REFRESH_INTERVAL_MS`).
- Kuyruklar 15 sn, olaylar ve entegrasyonlar 30 sn, Performans 60 sn.
- Aynı kaynak için **iki istek aynı anda gitmez**.
- Sekme gizliyken yoklama **durur**; dönüşte veri bayatsa hemen tazelenir.
- Sökülen bileşenin isteği iptal edilir; geç gelen yanıt uygulanmaz.
- **Geçici hata son geçerli veriyi silmez**: ekranda son bilinen değer kalır,
  üzerine "son yenileme başarısız" bilgisi eklenir ve tazelik damgası
  ilerletilmez.

Bu döngü uygulamanın olağan görev verisi yenilemesinden **bağımsızdır**: yönetim
konsolu anlık görüntü istemez ve kullanıcı durumuna dokunmaz.

---

## 11. Telemetri mimarisi ve saklama

Gözlemlenebilirlik, gözlediği uygulamayı **düşüremez**. Bütün telemetri yazma ve
okuma yolları hata yutar; şema yoksa uçlar çalışmaya devam eder ve durumu açıkça
bildirir.

```
istek / arka plan turu
  └─ observeOperation / withRouteObservability      (ölçüm + ilişkilendirme)
       └─ telemetryRegistry                         (BELLEK: 5 dk kovaları, sınırlı)
            └─ telemetryWorker (60 sn)              (kapanmış kovaları kalıcılaştırır)
                 ├─ MR_TelemetryOperationSamples
                 ├─ MR_TelemetryGaugeSamples
                 ├─ MR_OperationalEvents            (yinelenenler toplanmış)
                 └─ MR_OperationalAlerts            (aç / güncelle / çöz)
```

**Neden bellekte toplanıyor?** Her istek için SQL satırı yazmak, telemetriyi
üretimde yeni bir yük kaynağına dönüştürürdü. Yüksek sıklıklı gözlemler bellekte
beş dakikalık kovalarda toplanır; yalnızca **kapanmış** kovanın özeti yazılır.
Güncel kova açık bırakılır, aynı satır dakikada bir yeniden yazılmaz.

**Bütün sınırlar açıktır:** kova başına işlem adı (120), işlem başına süre
örneği (400, rezervuar örneklemesi), bellekteki kova sayısı (36), bekleyen olay
kuyruğu (200) ve işletim akışı halkası (60). Sınır aşıldığında sayaçlar
çalışmaya devam eder; yalnızca örnek ayrıntısı seyrelir.

**Saklama** varsayılan **30 gündür** (`MERGEN_ROTA_TELEMETRY_RETENTION_DAYS`).
Telemetri turu saatte bir, her turda sınırlı sayıda satır silerek eski kayıtları
temizler; uzun tablo kilidi alınmaz. Çözülmüş uyarılar da aynı pencereye tabidir.

Veritabanı erişilemezken tur bellek ölçümlerini toplamaya devam eder;
kalıcılaştırma bir sonraki tura ertelenir.

---

## 12. Yapılandırılmış günlükler ve ilişkilendirme

Sunucu günlükleri tek bir kapıdan yazılır ve hep aynı alanları taşır:

```json
{"timestamp":"…","level":"ERROR","component":"SMTP","operation":"background.reminders.run",
 "code":"SMTP_SEND_FAILED","correlationId":"…","durationMs":1235,"message":"…","context":{…}}
```

Her istek bir **ilişkilendirme kimliği** üretir ve bunu yanıtın
`x-mergen-rota-correlation-id` başlığında döndürür. Kimlik, o isteğin ürettiği
işletim olaylarında da görünür: yönetici "Commit başarısız" satırından tek bir
kimliğe, oradan da isteğin izine ulaşabilir. İstemciden gelen üst kimlik
yalnızca güvenli biçimdeyse kabul edilir.

---

## 13. Güvenlik ve gizlilik

Telemetri **yeni bir sızıntı yolu değildir**. Tek kanonik temizleyici
(`domain/observability/redaction.js`) hem günlüklerde hem kalıcı olay bağlamında
hem de uç yanıtlarında çalışır:

- **Adı** duyarlı olan alanlar (parola, gizli değer, belirteç, `authorization`, çerez,
  bağlantı dizesi, oturum kimliği…) değerine bakılmadan `[gizlendi]` olur.
- **Değeri** duyarlı desene uyan metinler (bağlantı dizesi, `Bearer …`, JWT,
  `password=…`) anahtarı masum olsa da gizlenir.
- E-posta adresleri maskelenir (`k***@kurum.local`).
- Hata özetleri **yığın izi taşımaz**; yalnızca tür, kararlı kod ve temizlenmiş
  ileti kalır.
- Bağlam derinliği, anahtar sayısı ve metin uzunluğu sınırlıdır.

Yönetim yanıtlarında **hiçbir koşulda** yer almayanlar: parolalar, jetonlar,
çerezler, bağlantı dizeleri, SMTP kimlik bilgileri, iCalendar gövdesi, e-posta
içeriği ve gereksiz alıcı adresleri. Yapılandırma yalnızca "Yapılandırılmış /
Yapılandırılmamış" olarak bildirilir; kimlik doğrulama kartı yalnızca **eksik
ayarların adlarını** gösterir, değerlerini değil.

---

## 14. Veritabanı değişiklikleri

Yeni kurulumda `database/MR_Create_Durable_Persistence.sql` yeterlidir. Mevcut
kurulumda, `0011` uygulandıktan **sonra** sıradaki betik çalıştırılır:

```
database/MR_Upgrade_0012_System_Observability.sql
```

Betik yinelenebilir (idempotent): var olan nesneler yeniden oluşturulmaz.
Sıra denetlenir: `0011_outlook_completion_lifecycle` kaydı yoksa betik hata
verir. Göç tablosunun yalnızca VAR OLMASI sıranın doğruluğunu kanıtlamaz —
`0010`'da duran bir veritabanında betik `0012` nesnelerini kurup kaydı yazar ve
`0011` sessizce eksik kalırdı.

Eklenen tablolar:

| Tablo | İçerik | Anahtar / dizin |
| --- | --- | --- |
| `MR_TelemetryOperationSamples` | İşlem başına 5 dakikalık süre/hata toplamı | PK `(BucketStart, Operation, InstanceId)`, `IX_…_Bucket` |
| `MR_TelemetryGaugeSamples` | Bellek, kuyruk derinliği gibi anlık ölçümler | PK `(BucketStart, MetricKey, InstanceId)`, `IX_…_Metric` |
| `MR_OperationalEvents` | Kalıcı işletim olayları (yinelenenler toplanmış) | `IX_…_OccurredAt`, `IX_…_Component`, `IX_…_Aggregate` |
| `MR_OperationalAlerts` | Açık/onaylı/çözülmüş otomatik uyarılar | **Benzersiz** `UX_…_ActiveKey` (`State <> 'RESOLVED'`), `IX_…_LastSeen` |

`InstanceId` anahtarın parçasıdır: birden çok uygulama süreci aynı kovaya
yazdığında satırlar birbirinin yüzdeliklerini ezmez. Saklama süreç bazındadır;
okuma sorguları süreçleri örnek sayısıyla ağırlıklandırarak ortak serilerde
birleştirir ve `InstanceCount` ile katkı veren süreç sayısını bildirir. `LastFlushId`, işlenmiş bir boşaltmanın belirsiz hata sonrası
yeniden gönderilmesinde sayıların ikinci kez toplanmasını engeller.

Etkin uyarı anahtarı benzersizdir: aynı koşul ikinci bir satır açamaz, yalnızca
sayacı ilerletir. Çözülmüş uyarı geçmişte kalır ve koşul yeniden görülürse yeni
bir kayıt açılır — kesintinin ilk ve son anı ayrı ayrı durur.

Olay tarafında `AggregationKey` aynı işi görür: bellekteki birleştirme yalnızca
tek bir boşaltma turunu kapsadığı için, tur sınırında bölünen aynı sorun kalıcı
tarafta da sınırlı bir pencere içinde tek satıra toplanır. Pencere dışındaki
yineleme yeni satır açar; iki gün arayla yaşanan iki kesinti geçmişte ayrı
durmalıdır.

Geri alma betiği (`MR_Rollback_Durable_Persistence.sql`) bu tabloları da düşürür.

### 0015 · Atama koordinasyonu, bildirimler, posta kuyruğu ve varlık

`0014` uygulandıktan **sonra** çalıştırılır:

```
database/MR_Upgrade_0015_Assignment_Coordination_And_Presence.sql
```

| Tablo | İçerik | Anahtar / dizin |
| --- | --- | --- |
| `MR_TaskAssignmentCoordinations` | Kurum dışı atama talebi/bildirimi ve kararı | PK `CoordinationId`; **benzersiz** açık kayıt `(TaskId, RequestedAssigneeSicil)`; görev ve talep eden dizinleri |
| `MR_AssignmentCoordinationRecipients` | Alıcı kümesi ve okundu/temizlendi sürümü | PK `(CoordinationId, Sicil)`; `IX_…_Sicil` |
| `MR_TaskNotifications` | Zil olayları (atandı / kaldırıldı) | PK `NotificationId`; **benzersiz** `(RecipientSicil, EventKey)`; `IX_…_RecipientOccurred` |
| `MR_TaskMailOutbox` | Dayanıklı e-posta niyeti ve teslimat durumu | PK `MailId`; **benzersiz** `DedupeKey`; `IX_…_Due` |
| `MR_UserPresence` | Sicil başına TEK nabız satırı | PK `Sicil`; `IX_…_LastSeenAt` |

Betik yinelenebilir ve veriye dokunmaz. Göç uygulanmadan açılan kurulumda zil, var olan tarih talebi akışıyla çalışmayı sürdürür; posta kuyruğu ve varlık sessizce kapalı davranır ve görev yazması etkilenmez. Geri alma betiği bu tabloları da düşürür.

Posta kuyruğu `SMTP_HOST`/`SMTP_FROM` tanımlı olmadığında hiç çalışmaz ve niyetler kuyrukta bekler. `MERGEN_ROTA_TASK_MAIL_POLL_MS` tur aralığını belirler: değişken tanımsız, boş ya da geçersizse varsayılan 30000 ms uygulanır, geçerli bir değer 5000–300000 aralığına kırpılır. Altı denemeden sonra kayıt `FAILED` olur; başarısızlık kodu satırda saklanır ve gizli bilgi taşımaz. Teslimatı belirsiz kalan (gövde aktarıldı, kabul yanıtı okunamadı) satır `MAIL_DELIVERY_UNCERTAIN` koduyla doğrudan `FAILED` olur ve kendiliğinden yeniden denenmez: alıcı aynı iletiyi ikinci kez almaz. Her teslimat uçtan uca bir bütçeyle (SMTP zaman aşımının iki katı) kesilir ve kira bu bütçe üzerinden ölçülür. Satıra özgü bir hata turu düşürmez: satır deneme olarak kaydedilir, öteki satırlar gönderilir. Tam olarak bir kez teslimat garanti edilmez: SMTP kabulü ile `SENT` yazımı arasında çalışan durursa satır kira dolunca yeniden gönderilebilir.


### 0016 · Kişisel yapay zekâ anahtarları

`0015` uygulandıktan **sonra** çalıştırılır:

```
database/MR_Upgrade_0016_Ai_User_Credentials.sql
```

| Tablo | İçerik | Anahtar / dizin |
| --- | --- | --- |
| `MR_AiUserCredentials` | Sicil başına şifreli kişisel yapay zekâ API anahtarı (AES-256-GCM zarfı, son dört karakter, son doğrulama sonucu) | PK `Sicil`; rowversion |

Betik yinelenebilir ve veriye dokunmaz; `MR_AiUserCredentials` tablosunda açık
anahtar, konuşma geçmişi, istem ve yanıt saklanmaz. İleti metinlerinin kalıcılığı
aşağıdaki **0017 · Rota AI konuşma geçmişi** bölümünde açıklanır. Göç uygulanmadan açılan kurulumda kişisel anahtar
kaydı açıkça reddedilir, kurumsal varsayılan anahtar çalışmaya devam eder. Geri
alma betiği tabloyu da düşürür. Yapay zekâ ortam değişkenleri ve dağıtım sırası:
`docs/YAPAY-ZEKA-PLATFORMU.md`.

### 0017 · Rota AI konuşma geçmişi

`0016` uygulandıktan **sonra** çalıştırılır:

```
database/MR_Upgrade_0017_Ai_Assistant_Conversations.sql
```

| Tablo | İçerik | Anahtar / dizin |
| --- | --- | --- |
| `MR_AiConversations` | Sicil'e ait Rota AI konuşması (başlık, ilk tur, ileti sayısı, son etkinlik) | PK `ConversationId`; **benzersiz** `(OwnerSicil, OriginTurnId)`; `IX_…_OwnerRecent` |
| `MR_AiConversationMessages` | Konuşmanın sıralı kullanıcı/asistan iletileri; yalnızca görünen metin | PK `MessageId`; **benzersiz** `(ConversationId, Sequence)`; süzgeçli benzersiz tur ve yanıt dizinleri; konuşmayla birlikte silinir |

Betik yinelenebilir ve veriye dokunmaz; akıl yürütme, ham akış ve istek
nesnesi saklanmaz. Göç uygulanmadan açılan kurulumda yalnızca Rota AI uçları
anlaşılır bir yapılandırma hatası döner; uygulamanın geri kalanı etkilenmez.
Yönetici konsolunda konuşma içeriği gösterilmez ve yöneticinin kullanıcı
konuşmalarına erişen bir ucu yoktur. Geri alma betiği iki tabloyu da düşürür.
Ayrıntı: `docs/YAPAY-ZEKA-PLATFORMU.md` §18.

### 0018 · Rota AI kanıt kaydı

`0017` uygulandıktan **sonra** çalıştırılır:

```
database/MR_Upgrade_0018_Ai_Message_Evidence.sql
```

| Tablo | İçerik | Anahtar / dizin |
| --- | --- | --- |
| `MR_AiMessageEvidence` | Kanıta dayalı yanıtın atıf yaptığı kanıtlar (`R1`, `R2` …): tarayıcıya giden güvenli künye ve modele verilen güvenli sonuç zarfı | PK `(MessageId, Ordinal)`; iletiye FK **ON DELETE CASCADE**; sıra 1–16; `ISJSON` kısıtları |

Betik yinelenebilir ve veriye dokunmaz; SQL, anahtar, ham sağlayıcı akışı ya da
düşünce zinciri saklanmaz. Kayıtlar yanıt iletisi ve konuşmayla birlikte silinir.
Yönetici konsolu kanıt içeriği göstermez. Göç uygulanmadan
`MERGEN_ROTA_AI_TOOLS_ENABLED=true` açılırsa veri kaynağı `unavailable` verir; kullanıcı Genel sohbet seçebilir ve
yapay zekâ bileşeni 0018'in eksik olduğunu uyarır. Geri alma betiği tabloyu
konuşma tablolarından önce düşürür. Ayrıntı: `docs/YAPAY-ZEKA-ALAN-ARACLARI.md` §13.

Aşama 3 işletiminde `not_found`, aday seçimi, genel sohbete yönlendirme
(`general_redirect`) ve hizmet kullanılamıyor sonucu gerçek `grounding_failed`
hatasından ayrı ölçülür. Rota verisi seçiliyken hazırlık eksikse istek
`unavailable` yanıtını alır; genel sohbete yalnızca kullanıcı açıkça geçer.
Hazırlık yoklamasının geçici hatası (kapı dolu, SQL zaman aşımı) tur
kaydedilmeden yinelenebilir hata olarak döner. Çalışma zamanı anahtar
okumaları da kendi sınırlı SQL kapısından (en fazla iki eşzamanlı sorgu)
geçer. Tamponlanan model JSON'u
istemciye verilmiş metin değildir; kesilme sağlıkta yarım teslim sayılmaz.
Kapıda sorgu başlamadan dolan süre `BUSY`, çalışan sorgunun süresi `TIMEOUT`
olur. Varsayılan `chat.tools` / `chat.tools.reasoning` çıktı sınırları
4096 / 8192 jeton; dağıtılan dış kayıt dosyası da güncellenmelidir. Her Rota
verisi turunun model/araç turu sayısı, seçimi kimin yaptığı, tur başına süre,
çıktı sınırı ve bitiş nedeni içeriksiz `ai.grounded.turn` olayında izlenir.

Derin UI kipinde modele bağlı bütün Rota turları `chat.tools.reasoning`
kullanır ve tur izinde bu profil görünür; Derin kip için `chat.tools` kurulu
olması gerekmez. Standart kipte gerçek muhakeme ya da ucuz kurtarmadan sonra
kalan bildirim/biçim/boş yanıt hatası `chat.tools.reasoning` profiline bir kez
devredilir (`ai.grounded.turn` kaydında `context.escalation`). Sıradan asistan metni boş olan yerel
`rota_plan` çağrısı ve metin olarak dönen aynı plan geçerlidir. Tur izi güvenilir model adını ve kapalı
bitiş nedenini kaydeder; son sonucu görünür çıktıdan önceki kayıttan sonraki
güncel erişim denetimi belirler.

Elle kabul, FULL/READ/kısmi kullanıcılarla veri sonrası yetki iptalini,
konuşma yeniden açma/tekrar ve oluşturucu hakkı iptalini, gizli tekrar/kişi
sayılarının değişmezliğini, aday seçimini ve kısa aday takibini, kullanıcının
Genel sohbet seçimini, kesik çıktının kısa JSON ile onarılmasını ve canlı
sayfalamayı kapsamalıdır. Görev/baz plan 20 000, sorumluluk ilişkisi 200 000,
süzülmüş ham hareket 20 000, iş akışı/bildirim anlık görüntüsü 1000 kayıtla
sınırlıdır. Hareket başına en yeni 2 ayrıntı, JSON başına 8192 karakter ve
isteğe bağlı kişi çözümünde 2000 Sicil okunur; AI yetki kümeleri 200 000
satırla sınırlıdır. Taşan bildirim geçmişinde sayaç null kalır; tam
sınır kabul edilir. SQL ikizi sınamaları gerçek SQL Server sorgu planı
kabulünün yerine geçmez. Bayrak kapalı normal Rota yollarında bu anlık
görüntü/epoch/iddia maliyetleri çalışmaz.

---

## 15. Yapılandırma

Ortam değişkeni sayısı bilinçli olarak azdır; hepsinin makul bir varsayılanı
vardır, hepsi sınırlanır ve **hiçbiri `NEXT_PUBLIC_` ön eki taşımaz**. Yönetim
konsolu bu değerleri yalnızca yetkili uçtan öğrenir.

| Değişken | Varsayılan | Sınır | Anlamı |
| --- | --- | --- | --- |
| `MERGEN_ROTA_TELEMETRY_ENABLED` | `true` | — | Telemetri toplama ve kalıcılaştırma |
| `MERGEN_ROTA_LOG_FORMAT` | terminalde `summary`, yönlendirilmiş çıktıda `json` | `json`, `summary`, `both` | Konsol günlük biçimi (aşağıya bakın) |
| `MERGEN_ROTA_TELEMETRY_RETENTION_DAYS` | `30` | 1–365 | Eğilim/olay saklama süresi |
| `MERGEN_ROTA_ADMIN_REFRESH_INTERVAL_MS` | `10000` | 5000–120000 | Konsol yoklama aralığı |
| `MERGEN_ROTA_ALERT_P95_MS` | `1500` | 100–60000 | P95 gecikme uyarı eşiği |
| `MERGEN_ROTA_ALERT_ERROR_RATE` | `0.05` | 0.001–1 | Hata oranı uyarı eşiği |
| `MERGEN_ROTA_ALERT_QUEUE_AGE_MINUTES` | `15` | 1–1440 | Outlook kuyruk yaşı eşiği |
| `MERGEN_ROTA_ALERT_WBS_STALE_HOURS` | `24` | 1–720 | CN43N eşitlemesinin bayatlama süresi |
| `MERGEN_ROTA_INSTANCE_ID` | makine adı + süreç numarası | 64 karakter | Telemetri satırlarının süreç kimliği |
| `MERGEN_ROTA_TRUST_CORRELATION_HEADER` | `false` | — | Gelen ilişkilendirme başlığına güvenilsin mi |

Geçersiz değer varsayılana düşer; sınır dışı POZİTİF değer sınıra çekilir.
Sıfır ve negatif değer geçerli bir ayar değildir ve alt sınıra çekilmez:
varsayılan kullanılır — `MERGEN_ROTA_TELEMETRY_RETENTION_DAYS=-1` ayarı bir
günlük saklamaya değil, belgelenen 30 güne düşer.

`MERGEN_ROTA_TRUST_CORRELATION_HEADER` varsayılan olarak **kapalıdır**:
ilişkilendirme kimliği sunucuda üretilir. Uygulama doğrudan erişilebildiğinde
istemci kendi kimliğini dayatıp başkasının iziyle aynı gruba düşebilir ya da
kendi isteklerini gizleyebilirdi. Başlık yalnızca onu HER istekte yeniden yazan
güvenilir bir ters vekil sunucunun arkasında açılmalıdır.

---


### 15.1 Konsol günlük biçimi

Her günlük olayı aynı yapılandırılmış kaydı (`buildLogRecord`) üretir; `MERGEN_ROTA_LOG_FORMAT` yalnızca konsola
neyin yazıldığını seçer. `json` her olayı tek JSON satırı olarak yazar (makine işleme ve günlük toplayıcı için).
`summary`, kısa insan satırı olan olaylarda (şu an her Bilgin turu `ai.grounded.turn` ve boş model yanıtı
`ai.provider.empty_completion`) JSON yerine bu satırı yazar; özet satırı olmayan bütün olaylar JSON kalır. `both`
ikisini birlikte yazar (tanı). Değer verilmezse etkileşimli terminalde `summary`, dosyaya ya da günlük toplayıcıya
yönlendirilmiş çıktıda `json` kullanılır; terminal denetimi olayın yazıldığı akıştadır (bilgi stdout'a, uyarı ve hata
stderr'e: stdout terminal, stderr toplayıcıya yönlendirilmişse uyarılar JSON kalır); geçersiz değer bu varsayılana döner. Özet satırı içeriksiz bağlamdan
kurulur (soru, yanıt, kayıt adı, Sicil yoktur) ve ilişkilendirme kimliğinin ilk sekiz karakteriyle biter:

```
[mergen-rota] AI OK grounded 6.8s | Qwen3-Next-80B-A3B-Instruct | rounds 2: plan, compose | tools 1 | evidence 1 | 4D composed (say 2, table 1, chart bar, 0.7s) | 1966a370
[mergen-rota] AI OK grounded 18.4s | Qwen3-Next-80B-A3B-Instruct -> gemma-4-31B-it (plan: EMPTY_COMPLETION) | rounds 5: plan, declaration, retry, -> plan, compose | tools 1 | evidence 1 | 4D composed (say 1, table 1, 0.7s) | 46ca01b5
[mergen-rota] AI OK grounded 3.1s | Qwen3-Next-80B-A3B-Instruct -> gemma-4-31B-it (narrate: NARRATION_FAILED) | rounds 3: plan, compose, -> compose | tools 1 | evidence 1 | 4D composed after UNKNOWN_PROPOSITION (say 2, table 1, 0.6s) | 92464430
[mergen-rota] AI FAIL failed 7.1s | Qwen3-Next-80B-A3B-Instruct | rounds 5: plan, declaration, tools, select, repair | tools 1 | evidence 0 | 4D - | 60eda636
```

Satır sırasıyla şunu söyler: sonuç (`OK`/`WARN`/`FAIL` ve tur sonucu), toplam süre, planlayan model zinciri ve
varsa tek devrin biçimi ve nedeni (`plan` temiz yeniden planlama, `select` hazır kanıtla seçim, `narrate` anlatım),
model turlarının amaçları (`->` model değişimi), çalışan araç çağrısı, teslim edilen kanıt ve Aşama 4D anlatımı
(`composed`: söylenen önerme, tablo ve grafik; `fallback narrative`: belirlenimci anlatıma dönüş nedeni; `no choice`:
model turu gerekmedi). Ayrıntılı JSON bağlamı (tur listesi, belirteçler, SQL, yeniden doğrulama süreleri) `json`
ya da `both` biçiminde aynen yazılır.

## 16. Demo Kipi

Sistem Yönetimi üretim gözlemlenebilirliğini gösterir. **Demo Kipinde canlı veri
okunmaz ve üretim uçları hiç çağrılmaz.** Konsolun iskeleti gösterilir, her
sekme "Demo Kipinde kullanılamaz" bilgisiyle açıklanır ve hiçbir değer gerçek
sistem sağlığını temsil ediyormuş gibi sunulmaz. Veri kipleri sessizce
değiştirilmez.

---

## 17. Başarım sözleşmesi

Yönetim konsolu üretimde yeni bir yük kaynağı olmamalıdır:

- On saniyelik yoklama **tam tablo taraması yapmaz**; kurumsal görünüm
  yoklamaları `TOP (1)` varlık denetimidir, sayım yapmaz.
- 30 günlük ham geçmiş her yenilemede yeniden hesaplanmaz; kovalar SQL tarafında
  istenen çözünürlüğe indirgenir ve zaman aralığı sınırlıdır.
- Olay ve kuyruk tabloları sayfalanır; kuyruk ayrıntısı en çok 50 kayıttır.
- Maliyetli veriler yalnızca **etkin sekme** görüntülenirken ve daha seyrek
  yenilenir.
- Bütün yeni telemetri okumaları dizinlidir; N+1 sorgu yoktur.

---

## 18. Sorun giderme

| Belirti | Bakılacak yer |
| --- | --- |
| Grafikler boş, "telemetri tabloları bulunamadı" | `MR_Upgrade_0012_System_Observability.sql` uygulanmamış |
| SQL **Kritik** | Entegrasyonlar → *Bağlantıyı Test Et*; sunucu, kimlik ve ağ erişimi |
| Outlook **Kritik**, çalışan başlamamış | Node sunucusunun başlatma günlüğü; `MERGEN_ROTA_OUTLOOK_CALENDAR_ENABLED` |
| Outlook kuyruğu yaşlanıyor | Kuyruklar → *Şimdi Çalıştır*; hata kodları için Hatalar ve Olaylar |
| Deneme eşiğini aşan teslimatlar | Kuyruklar → *Başarısızları Yeniden Dene* (sonra kök nedeni giderin) |
| CN43N **Dikkat** (bayat) | Kuyruklar → *Şimdi Eşitle*; kaynak veritabanı erişimi |
| SMTP **Yapılandırılmamış** | `.env.local` içindeki `SMTP_HOST` / `SMTP_FROM` |
| Kimlik **Kritik** | Kartın listelediği eksik ayar adları; `docs/KEYCLOAK-SSO.md` |
| Hata oranı yüksek | Performans → *Yavaş İşlemler*; ilgili olay kodları ve ilişkilendirme kimliği |
| Bilgi sürekli **bayat** | Tarayıcı–sunucu erişimi; sunucu günlüğünde `api.admin.system.*` hataları |

---

## 19. İlgili belgeler

- `docs/YETKILENDIRME-MODELI.md` — rol ve yetki katmanı
- `docs/GOREV-HATIRLATMALARI.md` — hatırlatma şablonu, planı ve gönderim geçmişi
- `docs/OUTLOOK-TAKVIM.md` — takvim teslimatı ve kuyruk semantiği
- `docs/VERITABANI-SEMASI.md` — tablo ve dizin künyesi
- `docs/KALICI-VERI-SAKLAMA.md` — kalıcılaştırma sınırları
- `docs/YAPAY-ZEKA-PLATFORMU.md` — yapay zekâ altyapısı, sağlık bileşeni ve bağlantı testi
- `docs/YAPAY-ZEKA-ALAN-ARACLARI.md` — Rota AI alan araçları, kanıt kaydı (0018) ve araç gözlemi

### İnceleme sonrası doğruluk güvenceleri

Olay gezginindeki ağırlık, olay kodu ve metin süzgeçleri uyarılara da uygulanır.
Outlook çalışanının durması ile deneme sınırına ulaşmış teslimatlar ayrı uyarılar
üretir; zamanlayıcı turunda Outlook başarısızsa arka plan ölçümü de başarısızdır.
Bellek baskısı, API hata oranı ve API gecikmesi uyarıları uygulama süreç kimliğiyle ayrılır; bir süreç başka bir
sürecin uyarısını çözmez. Uzun makine adlarında otomatik kimliğin PID son eki korunur.

SMTP ve Outlook bağlantı testlerinde bütün aşamalar için toplam altı saniyelik
süre sınırı vardır. Kimlik yoklaması HTTP başarısına ek olarak JSON gövdesinde boş
olmayan bir `keys` dizisi ister. Tek zaman damgalı ölçümler grafikte nokta olarak
çizilir. Gecikmiş olaylar kendilerinden yeni olaylarla birleştirilmez.

0012 betiği mevcut dört tablonun sütun türlerini, boyutlarını, null ve kimlik
özelliklerini; anahtarları, dizin sütunlarını ve etkin benzersizlik koşulunu;
doğrulama kısıtlarını ve varsayılan değerlerini denetler. Uyumsuz şemada işlem
geri alınır ve göç başarı kaydı yazılmaz. Verileri yedekleyip belirtilen şema
uyumsuzluğunu giderdikten sonra betik yeniden çalıştırılmalıdır.

Yenileme ve saklama ek güvenceleri:

- Kaydedilmiş sekme, ilk çizim tamamlandıktan sonra geri yüklenir. Görünürlük
  dönüşü bekleyen yoklamayı yeniden zamanlar; elle ve eylem sonrası yenileme,
  süren isteği bekleyip tek yeni istek başlatır. Açık çekmece son ölçüme bağlanır;
  listeden kaldırılan kayıt çekmecesi kapanır. İlk istek hatası boş başarı sayılmaz.
- Kuyruk yanıtı etkin `configuration.thresholds.queueAgeMinutes` değerini taşır.
  Başarısız Outlook/CN43N eylemleri `ADMIN_ACTION_FAILED` hata olayı üretir,
  yanıtın `ok` alanı `false` olur ve uç **HTTP 503** döndürür (gövde ile ileti
  değişmez); başarılı eylemler bilgi düzeyinde kalır ve HTTP 200 döner.
- Outlook çalışanının durumu kuyruk sayımından **bağımsız** türetilir: nabzı
  bayatlamış bir çalışan, aynı anda deneme eşiğini aşan teslimatlar olsa da kendi
  `OUTLOOK_WORKER_STALE` uyarısını açar. Tur bütçesi nabız sınırını aşabildiği
  için hiç tamamlanmamış ama sınırdan uzun süredir **süren ilk tur** da bayat
  nabızdır: sınır içinde durum `Bilinmiyor`, sınırdan sonra `Kritik` olur.
- Yönetici sayfası genel bir sayfadır; proje ya da kip değişimi konsolu yeniden
  bağlamaz, açık sekme ile süren istek korunur.
- Telemetri yazma/okuma, yarım uygulanmış bir göçte de uygulamayı düşürmez:
  eksik TABLO gibi eksik SÜTUN hatası da `schemaReady: false` olarak bildirilir.
- Uyarı değerlendirmesinin API özeti, kapanmış kovalar bellekten düşürülmeden
  **önce** alınır; boşaltma penceredeki hataları ve gecikmeleri gizlemez.
- Bağlantı testinin süre aşımı `PROBE_TIMEOUT` koduyla bildirilir; genel hata
  adı (`Error`) karta ve son hata koduna yazılmaz.
- Tanı bağlamında yalnız değerler değil **alan adları** da temizlenir.
- Kuyruk yaşı grafiği dakika birimiyle çizilir; sayım serilerinin ekseni tam
  sayı adım kullanır ve yinelenen etiket üretmez.
- Saklama en çok 20 yığın çifti işler; beş saniye dolduğunda yeni yığın başlatmaz.
  Tamamlanmayan temizlik bir sonraki telemetri turunda sürer. Bir saatlik bekleme
  yalnızca temizliğin tamamlandığı doğrulandıktan sonra başlar. Açık uyarılar silinmez.
- Yinelenen olayın okunması ve güncellenmesi/eklenmesi aynı SQL işlemi içindedir;
  hata halinde geri alınır. Eşzamanlı yazıcılar birleştirme kilitlerini paylaşır.
- Olay döngüsü histogramı zamanlanmış ölçüm kaydedildikten sonra sıfırlanır.
  Aralığın başlangıcıyla kesişen beş dakikalık kova korunur; kova içindeki
  gözlemler ayrı ayrı bölünemediğinden sınırdaki özet yaklaşık kalır.
- Ölçülmemiş günlük süresi `null` kalır; boş eğilim değeri sıfır çizilmez.
  500 karakteri aşan tanı metni desen taramasından önce bütünüyle maskelenir;
  böylece hem tarama işi sınırlanır hem kesilmiş kimlik bilgisi taşınmaz.

SMTP ve kimlik doğrulama sağlığı ortak bağlantı testi geçmişini kullanır: taze
başarı 15 dakika sağlıklı sayılır, son başarısızlık uyarı verir, hiç denenmemiş
veya bayat başarı bilinmiyor gösterilir. Otomatik hatırlatmanın son başarılı
gönderimi, yapılandırılmış yineleme aralığına ek olarak en az 15 dakika veya
aralığın yarısı kadar tolerans içinde olmalıdır. Daha eski kayıt bilinmiyor
gösterilir; gönderilecek görev olmaması da bu duruma yol açabileceğinden
zamanlayıcının kesin olarak durduğu iddia edilmez. Son otomatik kayıt, elle
gönderim geçmişinden bağımsız okunur.

Telemetri yazma hatası, uyarı değerlendirmesini ve zamanı gelen saklama
işlemlerini durdurmaz. Tur başarısız sonucu, aşama bilgileri ve kritik sağlık
durumu birlikte bildirilir. Kayıp sayaçları, kayıp bildirimi kuyruğa kabul
edilene kadar korunur. Performans aralığı değişirken önceki aralığın verisi
gösterilmez; beş dakikalık başlangıç kovası aralıkla kesişiyorsa okumaya katılır.


### 0012 yükseltmesinde Türkçe harmanlama hatası

Eski betik, kısıt ve varsayılan SQL metinlerini veritabanının harmanlamasıyla
küçük harfe dönüştürüyordu. Türkçe harmanlamada `INFO`, `CRITICAL` ve
`SYSUTCDATETIME` içindeki `I` harfi `ı` olur; geçerli bir şema bile 51012
hatasıyla reddedilebilir. Düzeltilmiş betik dizin filtresi, CHECK ve varsayılan
değer metinlerinde `LOWER` işleminden **önce** açık İngilizce harmanlama uygular.
Veritabanının, tabloların ve uygulama verisinin harmanlaması değiştirilmez.

Bu hatada TRY/CATCH, 0012 işlemini geri alır; yükseltme başarı kaydı yazılmaz.
Güncellenmiş `database/MR_Upgrade_0012_System_Observability.sql` dosyasının
**tamamını**, uygulamanın mevcut veritabanında yeniden çalıştırın. Kurulum veya
rollback betiklerini çalıştırmak ve mevcut tabloları silmek gerekmez. Eksik,
devre dışı, güvenilmeyen veya uyumsuz bir CHECK gerçekten varsa işlem yine
reddedilir; hata artık tablonun ve kısıtın adını da gösterir.

Başarıyı aynı veritabanında şu salt okunur sorguyla doğrulayabilirsiniz:

```sql
SELECT MigrationId, AppliedAt
FROM dbo.MR_SchemaMigrations
WHERE MigrationId = N'0012_system_observability';
```

### Anlık görüntü SQL birleştirmesi ve üretim doğrulaması

Üretimde bildirilen yaklaşık başlangıç değerleri: `api.snapshot` P50 3,06 sn,
P95 7,02 sn; işlem fazı P50 5,04 sn / P95 7,37 sn; sorumlu fazı
2,96 / 4,41 sn; ana sorgu 2,41 / 2,97 sn. Fazlar farklı örnek sayılarına ve
pencerelere sahip olabilir; yüzdelikler toplanarak toplam gecikme hesaplanmaz.
Genel API P50/P95/P99 değerleri 144/385/623 ms olduğundan hedef anlık görüntü SQL
tekrarıdır. Bunlar dağıtım sonrası kazanım ölçümleri değildir.

| Önce | Sonra |
| --- | --- |
| Ana sorgu yetkili sorumlu kimliklerini döndürür. | Aynı sonuç kümesi maskelenmiş kimlik, ad ve görev kapsamlı fotoğraf anahtarını döndürür. |
| JavaScript görev kimliklerini CSV yapar; ikinci sorgu STRING_SPLIT ile tekrar açar. | Ana pakette `@VisibleTasks` hem görev hem sorumlu sonuçlarını sınırlar; ikinci gidiş-dönüş yoktur. |
| İkinci sorgu kurumsal erişim, manuel erişim ve proje liderliğini yeniden okur. | Etkin projeler için hesaplanan FULL ve READ kümeleri tekrar kullanılır. |
| Ana pakette yönetici görünümü yedi kez referans edilir. | Kullanıcının çalışan Sicilleri bir kez, DISTINCT ile `@ExecutiveScope` içine alınır; aynı pakette tekrar kullanılır. |

`@ExecutiveScope` ve `@VisibleTasks` sorguya özel tablo değişkenleridir;
istekler veya kullanıcılar arasında önbellek yoktur. Yönetici görünümü aynı
çalışanı farklı ScopeType değerleriyle döndürebildiğinden çalışan kümesi
tekilleştirilir. Görev görünürlüğü koşulu değişmeden bu görev kümesine
aktarılmıştır. `canAssignAllCorporate` görev/proje okuma yetkisine eklenmez.

Etkin projelerde FULL, SYSTEM_ADMIN, kurumsal rol, manuel lider veya FULL
manuel hibe yollarının birleşimidir. READ ayrı tutulur; görev ataması bu
seviyelerden hiçbirini kazandırmaz. Sorumlu kimliği FULL/READ, oluşturan,
kendisi veya yönetici çalışan kümesi ile açılır. Yalnız kendi görevine atanmış
kullanıcıya verilen ek eş-sorumlu adı/fotoğrafı genel rehbere ve `assigneeIds`
alanına eklenmez. Mevcut sözleşmede görev kapsamlı `assigneeAvatarIdentities`
fotoğraf için employeeNo taşır; bu alanın korunması, gizli Sicilin tüm JSON
alanlarından kaldırıldığı anlamına gelmez. Rehber adı bulunmayan gizli eş
sorumluya Sicilden ad veya fotoğraf üretilmez. Kimlikler ad-soyadla eşlenmez.
Oluşturan, WBS, bağımlılık, baz plan, oturum ve RowVersion kuralları korunur.

Mevcut MR_TaskAssignees `(TaskId, Sicil)` birincil anahtarı ve
`IX_MR_TaskAssignees_Sicil_Task`, MR_ProjectAccess `(ProjectId, Sicil)` anahtarı
ve `IX_MR_ProjectAccess_Sicil_Active_Level`, görevlerin proje/WBS dizinleri
incelenmiştir. Yeni kalıcı dizin, şema veya göç eklenmez. SQL Server yürütme
planı ve üretim veritabanı bu ortamda yoktur; kanıt SQL yapısı, sorgu sayısı,
üretilen SQL sözleşmeleri ve sahte SQL sürücüsüyle gerçek API rota testleridir.
Bu testler SQL Server sorgu planını, kilit davranışını veya gerçek süreyi ölçmez.
Tablo değişkenlerinin gerçek veri hacmindeki planı dağıtımda incelenmelidir.

SERIALIZABLE korunur. Yetki okuması, ana paket, varsayılan takvim ve talep
kutusu aynı işlemde kalır; katalog eşitlemesi işlemin dışında kalır. SQL zaman
aşımı, bağlantı havuzu, veritabanı yalıtım ayarları ve kayıt yolu değişmez.

Dağıtım sonrasında aynı sürüm ve temsili trafik penceresinde:

1. `api.snapshot` P50/P95/P99, hata oranı, örnek sayısı ve en büyük gözlemi
   karşılaştırın; soğuk/manuel/otomatik yenilemeleri ayrıca kontrol edin.
2. `phase.snapshot.transaction` ve `phase.snapshot.main-query` için aynı
   değerleri izleyin. Yeni ana sorgu sorumlu işini de içerir; eski ana sorguyla
   tek başına eşdeğer değildir. Eski faz yüzdeliklerini toplamayın.
3. Normal kullanıcı, proje yöneticisi, yönetici ve SYSTEM_ADMIN ile FULL,
   READ, PARTIAL, atama kapsamı ve gizli eş-sorumlulu görevleri doğrulayın.
   Yetkili yük aynı kalmalı; genel rehber veya Sicil görünürlüğü genişlememeli.
4. 38 bin üzeri CN43N satırı varken manuel/otomatik yenilemenin katalog
   eşitlemesini SERIALIZABLE işleme taşımadığını doğrulayın. Hata oranı veya
   maksimum gecikme artarsa gerçek planı ve kilit beklemelerini inceleyin.

Başarı ölçütü aynı yetkili yükle daha düşük SQL/işlem gecikmesidir; üretim
telemetrisi doğrulamadan milisaniye veya yüzde kazanım ilan edilmez.

### Ana sorgu görev kapsamı daraltması ve üretim doğrulaması

Bu bölüm bir önceki birleştirmenin ÜSTÜNE gelir; orada anlatılan kararlar
(sorumlu işinin ana pakete alınması, katalog eşitlemesinin işlem dışında
kalması, SERIALIZABLE'in korunması) geri alınmamıştır.

#### Başlangıç ölçümleri (üretim, dağıtımdan önce)

| Ölçüm | Örnek | P50 | P95 | P99 | Hata |
| --- | --- | --- | --- | --- | --- |
| `api.snapshot` | 36 | ~2,65 sn | ~3,04 sn | ~3,04 sn | %0 |
| `phase.snapshot.transaction` | 36 | ~2,42 sn | ~2,82 sn | ~2,82 sn | %0 |
| `phase.snapshot.main-query` | 36 | ~2,25 sn | ~2,54 sn | ~2,54 sn | %0 |
| `phase.snapshot.response` | — | ~213 ms | ~237 ms | — | — |
| `phase.snapshot.schedule-inbox` | — | ~45 ms | ~188 ms | — | — |
| `phase.snapshot.authorization` | — | ~38 ms | ~182 ms | — | — |

Ana sorgu tek başına isteğin yaklaşık %85'ini tutuyordu. Yetkilendirme,
talep kutusu ve yanıt hazırlama darboğaz DEĞİLDİR. Yüzdelikler farklı örnek
kümelerinden gelir ve toplanmaz.

#### Kök neden (yapısal olarak gösterilen)

1. **Yetki kararı satır başına yeniden türetiliyordu.** `MR_Tasks`, tek pakette
   on kez başvuruluyordu; görünür görev kümesi, ata zinciri, rehber kümesi,
   sorumlu satırları ve görev sonuç kümesi aynı `AccessLevel`, READ hibesi ve
   oluşturan kararını `#VisibleProjects` / `#ReadGrantedProjects` ile yeniden
   birleştirerek çözüyordu.
2. **KISMİ projelerin bütün görevleri pahalı hesaba giriyordu.** `#TaskAssigneeFacts`
   görünür PROJEDEKİ her görev için toplama yapıyordu. Kullanıcının tek görevi
   bulunduğu binlerce görevlik bir kurumsal projede bu, görünür kümeyle değil
   proje büyüklüğüyle ölçeklenen bir maliyetti.
3. **Yönetim kapsamı herkes için okunuyordu.** `MR_V_ExecutiveScope`, HR02
   üzerinde üç taramanın UNION'ıdır ve yönetici olmayan kullanıcıda kanıtlanmış
   biçimde boş döner (`hasTaskAssignmentScope` bu kişiye zaten kapsam vermez).
4. **Tam kapsamlı kullanıcıda rehber kümeleri boşuna hesaplanıyordu.** İki
   Sicil kümesi `@HasFullScope = 0` YÜKLEMİYLE korunuyordu; yüklem, işin
   yapılmamasını garanti etmez.
5. **Kısmi kapsam olmadan da özyinelemeli ata zinciri planlanıyordu.**
6. **JavaScript aynı sorumlu satırlarını iki kez eşliyordu** ve görev/proje
   başına kimlik kanonikleştirmesini birkaç kez yineliyordu.

#### Yapılan iyileştirmeler

| Önce | Sonra |
| --- | --- |
| `#TaskAssigneeFacts` görünür projedeki BÜTÜN görevleri toplar. | Kişisel kapsam (`#ScopedTasks`) dizin aramalarıyla kurulur; sayım yalnızca GÖRÜNÜR görevler için yapılır. |
| Görünür görev kümesi MR_Tasks'i yeniden tarar. | Küme iki ayrık daldan kurulur: FULL/READ projeleri proje düzeyinde, KISMİ projeler hazır kişisel kapsamdan anahtar aramasıyla. |
| `AccessLevel`, READ hibesi, oluşturan ve kimlik görünürlüğü satır başına yeniden türetilir. | Karar bir kez verilir ve `#VisibleTasks` satırında taşınır; `dbo.MR_Tasks` başvurusu 10'dan 6'ya iner. |
| WBS seçimi üç EXISTS çalıştırır. | READ hibesi ve görev kapsamı `#VisibleProjects` satırında sütundur. |
| Yönetim kapsamı her kullanıcıda okunur. | `IF @isExecutive = 1` ile yalnızca yöneticide okunur; bayrak aynı işlemdeki yetki okumasından gelir. |
| Rehber Sicil kümeleri iki tabloda, sorumlu tablosu iki kez taranarak kurulur. | Tek `#DirectorySicils` tablosu, tek geçiş, `IsPublished` ayrımı. |
| Kısmi/yönetici koşulları YÜKLEM ile atlanır. | Koşullar `IF`/`ELSE` dalıdır: iş gerçekten çalıştırılmaz. |
| Atanabilir proje listesi yetenek kapalıyken de kök düğüm arar. | `IF @canAssignAllCorporate = 1 … ELSE SELECT TOP (0) …`; sonuç kümesi ve sırası korunur. |
| JavaScript sorumlu satırlarını iki kez eşler. | Tek eşleme; kimlik kanonikleştirmesi kayıt başına bir kez. |

#### Bilinçli olarak DEĞİŞTİRİLMEYENLER

- SERIALIZABLE yalıtım düzeyi, SQL zaman aşımı ve bağlantı havuzu.
- Katalog/CN43N tazelemesinin anlık görüntü işleminin DIŞINDA kalması.
- `api.commit` yolu ve yetkili mutasyon yanıtı.
- API yükü: alanlar, sıralama anahtarları ve on iki sonuç kümesinin sırası.
- Var olan ölçüm adları.
- Kalıcı şema: yeni dizin, tablo ya da göç eklenmedi (gerekçe aşağıda).
- `SELECT t.*` / `SELECT w.*` alan listeleri: yükün tükettiği alanlar
  doğrulanmış, yalnızca `UpdatedAt`/`UpdatedBySicil` gibi birkaç dar sütun
  kullanılmıyor. Satır genişliği kazancı, sütun listesini elle sürdürme
  riskini karşılamadığı için sözleşme daraltılmadı.
- Bağımlılık/baz plan sonuç kümeleri: FULL projesi yokken `#VisibleProjects`
  tarafı boştur, karma birleştirmenin sonda kalan tarafı okunmaz. Dal
  eklemek ölçülebilir bir iş kaldırmayacağı için eklenmedi.

#### Dizin incelemesi (yeni göç YOK)

Yeni erişim yollarının tamamı var olan dizinlerle karşılanır:

| Yüklem | Kullanılan dizin |
| --- | --- |
| `MR_Tasks.CreatedBySicil = @sicil` | `IX_MR_Tasks_CreatedBySicil (CreatedBySicil) INCLUDE (ProjectId)` — kapsayıcı |
| `MR_TaskAssignees.Sicil = @sicil` / kapsam Sicilleri | `IX_MR_TaskAssignees_Sicil_Task (Sicil, TaskId)` — kapsayıcı |
| `MR_Tasks t ON t.TaskId = ta.TaskId` (yalnız `ProjectId` gerekir) | `UX_MR_Tasks_Id_Project (TaskId, ProjectId)` — anahtar araması gerekmez |
| `MR_ProjectAccess` Sicil/etkin/seviye | `IX_MR_ProjectAccess_Sicil_Active_Level` |
| `MR_WBS` ata zinciri | `PK_MR_WBS (WbsId)` ve `IX_MR_WBS_Project_Parent_Sort` |

Geçici tabloların bütün aşağı akış aramaları birincil anahtar üzerindedir
(`#VisibleProjects.ProjectId`, `#ScopedTasks.TaskId`, `#VisibleTasks.TaskId`,
`#DirectorySicils.Sicil`, `#RequiredPartialWbs.WbsId`); `#Directory` kümesi
`IX_Directory_Sicil` ile kümelenir. Ek geçici dizin, yazma maliyetini
karşılayacak bir arama yolu bulunmadığı için oluşturulmadı. "Dizin işe
yarayabilir" gerekçesiyle göç üretilmez.

#### Üretim doğrulaması (dağıtımdan sonra)

Yukarıdaki kök nedenler SQL yapısıyla GÖSTERİLMİŞTİR; milisaniye kazancı
GÖSTERİLMEMİŞTİR. Bu ortamda SQL Server yürütme planı ve üretim veritabanı
yoktur. Aynı sürüm ve temsili trafik penceresinde şunlar karşılaştırılmalıdır:

1. `api.snapshot` P50/P95/P99, hata oranı, örnek sayısı, en büyük gözlem.
2. `phase.snapshot.transaction` P50/P95/P99.
3. `phase.snapshot.main-query` P50/P95/P99 (ad ve kapsam değişmedi).
4. `phase.snapshot.main-query.sql` P50/P95/P99 (yeni).
5. `phase.snapshot.main-query.projection` P50/P95/P99 (yeni).
6. Dört SQL aşaması: `…sql.scope`, `…sql.task-scope`, `…sql.directory`,
   `…sql.result-sets`.
7. `phase.snapshot.response`, `phase.snapshot.schedule-inbox`,
   `phase.snapshot.authorization`.

**İç içe süreler TOPLANMAZ.** `api.snapshot`, `phase.snapshot.transaction` ve
`phase.snapshot.main-query` birbirini kapsar. `…sql` + `…projection` ana
sorgunun içinde ardışıktır; dört SQL aşaması da kendi aralarında ardışıktır.
Yalnızca aynı düzeydeki ardışık ölçümler toplanabilir.

Karşılaştırma **aynı rol ve iş yükü** için yapılmalıdır. Aşağıdaki profillerin
her biri ayrı ayrı ölçülmelidir; SYSTEM_ADMIN anlık görüntüsünü dar kapsamlı
bir kullanıcınınkiyle karşılaştırmak iyileştirme değildir:

- sıradan kullanıcı (görünür projesi olmayan ya da tek projesi olan),
- oluşturan / kendi ataması ile KISMİ görünürlük kazanan kullanıcı,
- READ hibesi olan kullanıcı,
- FULL projesi olan kullanıcı,
- yönetim kapsamı olan yönetici,
- görev atama kapsamı (`canAssignAllCorporate`) olan yönetici,
- SYSTEM_ADMIN.

Beklenen yapısal etki profile göre değişir: en büyük daralma, büyük bir
kurumsal projede az sayıda görevi bulunan KISMİ kullanıcıdadır; yönetici
olmayan kullanıcıda ek olarak HR02 üzerindeki üç kapsam taraması tamamen
düşer. Tam kapsamlı kullanıcıda görünür görev kümesi zaten yükün tamamıdır;
oradaki kazanç rehber kümelerinin ve yinelenen birleştirmelerin düşmesiyle
sınırlıdır. Bu beklentiler üretim ölçümüyle doğrulanana kadar kazanım olarak
bildirilmez.

Ayrıca doğrulanmalıdır: yetkili yük aynı kalmalı (proje/görev/WBS/sorumlu
sayıları ve `assigneeCount` farkları), genel rehber ve Sicil görünürlüğü
genişlememeli, gizli eş sorumlunun Sicili hiçbir alanda görünmemeli, katalog
eşitlemesi SERIALIZABLE işleme taşınmamalı ve hata oranı artmamalıdır.
