# Bilgin — Etkileşimli Sohbet Kanıt Zekâsı (ICE) Yol Haritası

> **Bilgin açıklar. Sunucu kanıtlar. Rota görselleştirir. Kullanıcı inceler.**

Bu belge, Bilgin sohbet yanıtlarındaki sayısal ve adlandırılmış olguların arkasındaki yetkili kayıtların
etkileşimli kanıt kartlarıyla incelenebilmesini sağlayan **Interactive Chat Evidence Intelligence (ICE)**
girişiminin tek yol haritasıdır. Konuşma geçmişine bağımlı olmadan sonraki geliştirme oturumlarının işi
sürdürebilmesi için yazılmıştır. Mimari ayrıntılar [ICE mimarisi](BILGIN-ETKILESIMLI-KANIT-MIMARISI.md),
kabul ölçütleri ve kanıtları [ICE kabul matrisi](BILGIN-ETKILESIMLI-KANIT-KABUL-MATRISI.md) belgesindedir.

## Ürün ilkesi

Bilgin bir yanıtta **kaç** kayıt olduğunu söylediğinde, bu belirlenimci olarak doğrulanabiliyor ve yetkiliyse
kullanıcı **hangileri** olduğunu da görebilmelidir. Eksik kart kabul edilebilir; **yanlış kart kabul edilemez.** ICE-2'den
itibaren gereksiz yere eksik kart da yeterli sayılmaz: katkıda bulunan yetkili nüfusu güvenle kurulabilen her doğrulanmış
görev sayısı bağlanır; kurulamıyorsa gerekçesi kabul matrisinde yazılıdır.

## Durum terimleri

| Durum | Anlamı |
| --- | --- |
| PLANLANDI | Kapsamı tanımlı, uygulama başlamadı. |
| SÜRÜYOR | Uygulama ya da doğrulama devam ediyor. |
| ENGELLİ | Dış bir engel nedeniyle ilerleyemiyor; engel kayıtlıdır. |
| KISMEN DOĞRULANDI | Kabul kapılarının bir kısmı kanıtlandı; açık ölçümler kabul matrisinde izlenir. |
| DOĞRULANDI | Kabul matrisindeki zorunlu kapılar gerçek kanıtla karşılandı; birleştirme bekliyor. |
| TAMAMLANDI | Doğrulanmış artım ana dala birleştirildi. |

## Kalıcı sınırlar (bütün artımlar)

- Kartlar yalnızca **bu oturumda yeni üretilmiş, başarıyla tamamlanmış** sohbet yanıtlarında bulunur. Geri
  yüklenen (yenileme, konuşma değişimi, yeniden açma) yanıtlarda kart yoktur.
- Kart içeriği ve bağları **geçicidir**: veritabanına, konuşma kaydına, kalıcı kanıt JSON'una, tarayıcı
  deposuna, URL'ye, günlüğe/telemetriye ve model bağlamına girmez. Veritabanı geçişi yoktur.
- **Ek model iş yükü yoktur**: kart için model çağrısı, model belirteci, model aracı ya da modelin ürettiği
  işaretleme yoktur. Modele giden yönergeler ve görünümler değişmez.
- Yeni HTTP ucu, arka plan işi, zamanlanmış iş, süreç çapı önbellek ya da küresel değişken durum yoktur.
- Yetki ve gizlilik kuralları (FULL/READ/PARTIAL, kimlik görünürlüğü, not rızası, örgüt ve kullanıcı yalıtımı)
  aynen geçerlidir; kart yanıttan daha geniş bilgi açamaz.
- ICE, yönetici raporu girişiminden (Aşama 4I) **tamamen yalıtılmıştır**: yönetici raporu yönergelerine,
  kanıt sözleşmelerine, yazıcılarına, şablonlarına ve Executive Report Studio'ya dokunmaz; o girişime bağımlılık
  eklemez ve ondan bağımlılık almaz.
- Güvenlik ve doğruluk gereksinimleri ICE-1'den itibaren tam geçerlidir; ICE-3'e ertelenmez.

## ICE-1 — Temel Mimari ve Etkileşimli Görev Kartları

**Durum: DOĞRULANDI** (27.11.2026; bütün zorunlu kapılar kabul matrisinde kanıtlı. Birleştirme sonrası TAMAMLANDI olur.)

Kapsam:

- Belirlenimci olgu → kanıt bağlama (önerme parçası düzeyinde, metin araması olmadan).
- Sunucunun ürettiği, sürümlü, sınırlı ve geçici kart tanımlayıcıları (`done` olayıyla).
- Görev koleksiyonu kartları: görev araması (`rota_task_search`) kanıtına dayanan sayım önermeleri
  (toplam, açık, tamamlanan, devam eden, yapılacak, gecikmiş, yaklaşan termin, sorumlusuz ve diğer süzgeçler).
- Tekil görev kartları: uç önermelerinde (ör. "en uzun süredir geciken görev **X**") adı geçen görev.
- Kart içinde kanıt satırlarının **farklı yetkili sorumluları** (görev sayılarıyla), sorumlusuz ve sorumlu
  bilgisi gösterilemeyen görev sayıları.
- Kısmi önizlemenin açıkça bildirilmesi ("47 görevden 20'si gösteriliyor").
- Kaydırılabilir, klavye/dokunmatik erişilebilir kartlar; mevcut `HoverListCard` ve Özet görev satırı biçimi.
- Mevcut görev açma altyapısı (`useTaskActions().openTask`) ile görev ayrıntısının açılması.
- Sohbet içi yaşam döngüsü: süre sınırı, en son yanıtlarla sınırlı bellek, oturum hatasında temizleme.
- Güvenlik, gerileme, başarım ve görsel kabul.

ICE-1 dışı (bilinçli olarak):

- **"N farklı kullanıcı" cümlesine bağlı ayrı kişi kartı.** Mevcut belirlenimci önermelerde farklı sorumlu
  sayısını söyleyen bir cümle yoktur; böyle bir önerme eklemek modele giden önerme görünümünü değiştirir
  (ek model belirteci). Kişi listesi bu nedenle ICE-1'de görev kartının içinde sunulur; bağlı kişi kartı ICE-2'dedir.
- Satırsız toplu kanıtlar (ör. `rota_task_analytics` sayımları): katkıda bulunan satırlar kanıtta olmadığı için
  kart üretilmez; yeni SQL sorgusu açılmaz.
- Tablo hücrelerindeki görev adları (satırlar zaten tabloda görünür).
- Model düzeni yapılandırmayla kapalıyken (`MERGEN_ROTA_AI_ANSWER_COMPOSITION=false`) gösterilen doğrulanmış anlatım: bu
  yolda bağ kurulmaz, yanıt kartsız gösterilir. Düzen açıkken model seçimi olmayan yanıtta yalnızca grubun kendi sayım
  cümlesi bağlanır (bkz. mimari §2.1).

## ICE-2 — Gelişmiş Analitik ve Zamansal Kanıt Zekâsı

**Durum: KISMEN DOĞRULANDI** (28.11.2026; PR #127 ile 29.11.2026'da ana dala birleşti. Açık kapılar — bağımsız üyelik doğrulaması, canlı model
nitelendirmesi ve gerçek SQL Server ölçümü — ICE-3'e devredildi; güncel durumları ICE-3 kabul kapılarındadır.)

Birinci zorunlu hedef — **kapsamlı görev sayısı kanıtı.** ICE-1'den sonra karmaşık analitik yanıtlardaki görev sayılarının
çoğu bağsızdı (sahibinin kıyas kümesinde kalın görev sayılarının ~%9'u). Kök nedenler ve giderimleri mimari §9'dadır: bağ
yalnızca görev araması önermelerinde kuruluyordu; görev özeti, iş yükü ve portföy sayılarının satırları kanıtta yoktu; analitik
ve dönemsel bulgular, dağılım/çoğunluk/döküm önermeleri, ayrıntı ve liste satırları, sentez girişi ve öncelik sonucu işaretsiz
çiziliyordu; model düzeni kapalı yapılandırmada sunucu düzeni bağ kurmuyordu; uzun yanıtlarda 16 bağ / 8 kart sınırı doluyordu.

Kapsam (uygulandı):

- Toplu araçların **canlı nüfus kaydı**: görev özeti (toplamlar, gruplar, dizi kovaları, teslim ufku, tarihi kayıtsız
  tamamlananlar), iş yükü (kişi satırları ve toplamlar) ve portföy (SQL toplamlarıyla birebir doğrulanan proje kümeleri).
- Önerme, bulgu ve ayrıntı düzeyinde **anlamsal bağ** (kanıt + yük alanı yolu); metin araması yoktur.
- Kart türleri: görev koleksiyonu ve tekil görev (ICE-1) + **kişi, proje, örgüt birimi**, bunların **koleksiyonları**,
  doğrulanmış **hesap** (yüzde/oran işlemi) ve **karşılaştırma** (iki dönem ya da iki özne; fark ve değişim oranı).
- Dönemsel olgular: dönemde tamamlanan/oluşturulan, dönem karşılaştırması, eğilim kovaları, teslim ufku birikimleri;
  tarihsel anlam korunur (gerçekleşen bitiş ve oluşturulma tarihine göre nüfus; bugünkü durum dönem durumu yerine konmaz).
- Risk göstergeleri: gecikmiş, yaklaşan termin, sorumlusuz, kilometre taşı ve iş yükü yoğunlaşması sayılarının dayanakları;
  puan, tahmin ya da yeni sınıflandırma kuralı yoktur.
- Büyük koleksiyonlar: kesin toplam, gösterilen ve dışarıda kalan satır her kartta açıkça yazılır; satır bütçesi kartlar arasında
  adil bölünür. Sınırsız "Tümünü gör" yoktur (aynı nüfusu birebir gösteren güvenli mevcut görünüm bulunmadığı için).

Geri yüklenen tarihsel konuşmalarda etkileşimli kartlar ICE-2'de de **kapsam dışıdır**.

## ICE-3 — Endüstriyel Nitelendirme ve Üretim Kabulü

**Durum: KISMEN DOĞRULANDI** (30.11.2026; depo içinde yapılabilen bütün kapılar kabul matrisinde kanıtlı. Gerçek SQL Server ölçümü,
gerçek ekran okuyucu ve kurum tarayıcısı kabulü dış ortam gerektirdiği için açıktır. Bunlar karşılanıp artım ana dala birleştirildiğinde
DOĞRULANDI/TAMAMLANDI olur.)

ICE-3, ICE-1 ve ICE-2'nin yeteneklerini yeni özellik eklemeden olgunlaştırır: bağımsız doğrulama, kapsamlı soru nitelendirmesi, kök
neden düzeltmeleri, kart deneyimi ve grafikler, erişilebilirlik, güvenlik ve başarım ölçümü. Ayrıntılar
[mimari §15–§19](BILGIN-ETKILESIMLI-KANIT-MIMARISI.md) ve [kabul matrisi](BILGIN-ETKILESIMLI-KANIT-KABUL-MATRISI.md) belgelerindedir.

Uygulanan kapsam:

- **Bağımsız kâhin** (yalnızca sınama): üretim kodunu kullanmadan ham sentetik veriden kayıt kümelerini ve teslim edilen her kart
  satırını doğrular; aynı büyüklükte farklı nüfusları ayırır. ICE-2 matrisindeki "birleşik iddiaların üyeliği bağımsız ölçülmedi"
  açığı kayıt düzeyinde kapatıldı.
- **ICE-3 soru kümesi:** 71 Türkçe senaryo (temel, iş yükü, proje ve örgüt, dönemsel, analitik, yönetici, doğal Türkçe çeşitlilik, takip
  soruları, sınır durumları) ve aynı adlı kişiler, uzun adlar, 64 görevlik proje, tekil proje, sorumlusuz görev ve güvenilmeyen metin
  içeren nitelendirme tohumu.
- **Kök neden düzeltmeleri:** yalın değer yanıtlarında (ör. "Kaç açık görevim var?") kartsızlık giderildi (mimari §15); odak ya da
  dokunuşla açılan kartın kendi kaydırmasıyla kapanması giderildi (mimari §18).
- **Kart deneyimi:** tür etiketi, ana sayı, kaynak ve zaman şeridi; durum bileşimi, bileşen çubukları, satır içi çubuk, pay/payda ve
  karşılaştırma grafikleri yalnızca doğrulanmış tam sayılardan (mimari §16–§17); WCAG 2.2 AA kontrastı iki temada ölçüldü.
- **Canlı nitelendirme:** Haiku 5.5, en düşük çaba (`low`), bütçe sınırları içinde (kabul matrisi).

ICE-3 dışı (bilinçli olarak): yeni kart türü, kalıcı ya da geri yüklenen kart, ek model çağrısı, yeni uç, geçiş, bağımlılık, arka plan işi.
Model düzeni yapılandırmayla kapalıyken yalın anlatım kartsız kalır.

## Karar kaydı

| Tarih | Karar | Gerekçe |
| --- | --- | --- |
| 27.11.2026 | Bağ, önerme parçası (`{ value, strong, bind }`) düzeyinde kurulur; metin içinde sayı/ad araması yapılmaz. | Aynı sayının farklı anlamlarını ayırmanın tek belirlenimci yolu olgunun kendi üretim noktasıdır. |
| 27.11.2026 | Konum, sunucunun yalnızca kendi düzen yolunda eklediği denetim karakteri işaretleriyle (U+001E/U+001F) bulunur ve kalın düğüm sırasına çevrilir; işaretler yanıt metninden önce sökülür. | Veri metni (`escapedFactText`) ve kalıcı ileti normalleştirmesi denetim karakterlerini zaten temizler: işaret veriden taklit edilemez, kalıcı metne sızamaz. Metin ofseti kullanılmaz. |
| 27.11.2026 | Kart içeriği, son yetki yeniden doğrulamasından geçmiş kanıt yükünün dar izdüşümüdür; açıklama/not, Sicil, erişim ve gizli eş sorumlu adları taşınmaz. | Kart yanıttan geniş bilgi açamaz; not rızası ve kimlik görünürlüğü korunur. |
| 27.11.2026 | Kartlar `done` olayında ayrı alan (`evidenceCards`) olarak taşınır; `assistantMessage` ve kalıcı kayıt değişmez. | Kalıcı yanıt ile geçici zenginleştirme ayrı kalır; yeniden oynatma ve uzlaştırma kart taşımaz. |
| 27.11.2026 | İstemci yaşam süresi 15 dakika ve en son 6 yanıtla sınırlıdır; oturum hatasında bütün kartlar silinir. | Gözlemlenemeyen sunucu yetki iptalinin etkisini sınırlar; uzun konuşmada bellek sınırsız büyümez. |
| 27.11.2026 | Kişi listesi ICE-1'de görev kartı içinde sunulur. | Ayrı kişi önermesi model görünümünü değiştirirdi (bkz. ICE-1 dışı). |
| 28.11.2026 | ICE-2 bağları kanıt kimliği + yük alanı yoluyla kurulur; kart kurucusu yükteki sayı, bağın sayısı ve canlı kayıt büyüklüğünü karşılaştırır. | Aynı sayının farklı nüfusları farklı alan yollarıdır; üçlü eşitlik yanlış nüfusu kapalı reddeder. |
| 28.11.2026 | Toplu araçlar katkıda bulunan görevleri sayının hesaplandığı döngüde kaydeder (canlı, geçici); portföy için tek ve sınırlı bir olgu okuması SQL toplamlarıyla birebir karşılaştırılır. | Satırsız toplu sayıların kartı yeni uç ya da genel sorgu açmadan kurulur; uyuşmazlık kartı düşürür. |
| 28.11.2026 | Kişi ve proje kartları ayrı önerme eklemeden mevcut bulgu ve ayrıntı cümlelerindeki adlara bağlanır. | Modele giden önerme görünümü ve yönergeler değişmez (ek model belirteci yok). |
| 28.11.2026 | Sınırlar 64 kart, 96 bağ, 360 satır ve 200.000 karakter oldu; satır bütçesi kartlar arasında adil bölünür. | Kıyas kümesinde en uzun yanıt 65 bağ ve 52 kart taşıdı; eski sınırlar uygun bağların düşmesinin kök nedenlerinden biriydi. |
| 28.11.2026 | Model düzeni kapalı yapılandırmada sunucu düzeni de bağ kurar. | İşaretler belirlenimcidir ve modele gitmez; bu yolu dışarıda bırakmak gereksiz eksik karttı. |

| 30.11.2026 | Yalın doğrulanmış anlatımda düzen sayfasının ayrıntı bloğu işaretli biçimiyle yeniden çizilir; blok anlatımda tek kez geçiyor ve işaretsiz biçim bayt bayt aynıysa bağlanır. | En temel değer soruları kartsızdı. Yeniden çizim + bayt eşitliği ICE-2 ayrıntı bağının güvenlik kalıbıdır; metin araması yoktur. |
| 30.11.2026 | Grafik alanları (`breakdown`, `metrics[].n`, `share`) sürüm 2'ye isteğe bağlı eklendi; sürüm yükseltilmedi. | Eski istemci alanları yok sayar, yeni istemci yokluklarında grafik çizmez; her alan katı doğrulanır ve tutarsızlık bütün tanımlayıcıyı düşürür. |
| 30.11.2026 | Durum bileşimi yalnızca bütün nüfus gösterildiğinde; bileşen çubukları yalnızca aracın alt küme tanımıyla; çubuklar sıfır tabanlı. | Kısmi önizlemenin bileşimi nüfusun bileşimi değildir; grafik doğrulanmamış orantı ya da yeni sayı ima edemez. |
| 30.11.2026 | Kart tetikleyiciye bağlı kalır: tetikleyici görünürken yeniden konumlanır, görünür alandan çıkınca kapanır. | Odak ve dokunuşun kendi kaydırması kartı kapatıyordu; kopmuş kart da kalmamalıdır. |
| 30.11.2026 | Karşılaştırmanın yön simgesi değer yargısı taşıyan renk kullanmaz. | Azalışın iyi ya da kötü olduğu ölçüye bağlıdır (ör. gecikmenin azalması iyidir). |
| 30.11.2026 | Bağımsız kâhin yanıt metnini okumaz; yapısal süzgeç, alan yolu ve satır kimliğiyle çalışır. | Doğal dil yorumlayan sınama kâhini kırılgandır; kayıt ve teslim düzeyinde yapısal doğrulama aynı büyüklükteki farklı nüfusları ayırır. |

## Bilinen sınırlamalar

Güncel sınırlamalar kabul matrisinin "Açık sınırlamalar" bölümünde tutulur.
