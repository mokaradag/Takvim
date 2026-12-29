# Görev hatırlatma e-postaları

Hatırlatmalar Gerçek Sistem verisi üzerinden çalışır. Demo kipinde gönderim eylemleri sunulmaz. Sistem Yönetimi → **Hatırlatma E-postaları** sekmesinde zamanlama, şablonlar, gönderim işlemleri ve geçmiş yönetilir.

## Gönderim yolları

| İşlem | Kapsam | İleti |
| --- | --- | --- |
| Görev satırındaki veya görev panelindeki zarf | Açıkça seçilen bir görev | Kayıtlı tek görev şablonu |
| Plan → Liste → görevleri seçin → Hatırlat | En fazla 25 açıkça seçilmiş görev | Her alıcıya sorumlu olduğu seçili görevler |
| Otomatik zamanlayıcı | Kayıtlı yaklaşan ve geciken görev ilkeleri | Her alıcıya uygun görevleri bir arada |
| Yönetici tarafından başlatılan gönderim | Kayıtlı ilkeler ve otomatik turla aynı seçim | Her alıcıya uygun görevleri bir arada |

Elle gönderim otomatik ilkelerden bağımsızdır. Görevi görebilen kullanıcı, kendi görevi veya yetkili olduğu görev için hatırlatma gönderebilir. Etkin FULL ve READ proje yetkileri aynı proje içindeki görevleri kapsar. PARTIAL kapsamda görevi oluşturma, doğrudan atama veya yöneticinin ast kapsamı uygulanır. Seçili görevlerin tümü istek geldiğinde yetkilendirilir. Gönderimden hemen önce görev ve alıcı bilgileri tekrar denetlenir. Aynı kullanıcının aynı görevdeki tekli ve toplu hatırlatmaları beş dakikalık aralığı paylaşır. Bu süre içinde toplu bir seçim yinelendiğinde kesin olarak başarısız veya denenmemiş görev–alıcı eşleşmeleri yeniden değerlendirilebilir. SMTP’nin kabul ettiği, işlenmekte olan veya sonucu belirsiz eşleşmeler süreyi doldurana kadar korunur.

Alıcılar `MR_TaskAssignees.Sicil` → `MR_V_PeopleDirectory.Username` → `DC01_userr.Name` → `EmailAddress` zincirinden çözülür. İstemci yalnızca görev kimliklerini gönderir. Birleştirilmiş gönderimde gruplama Sicil ile yapılır. Bir posta adresi birden çok kurumsal kimliğe bağlıysa birleştirilmiş gönderim o adrese yapılmaz ve sorun benzetimde sayılır. Tek görev gönderiminin aynı adresi bir kez kullanma davranışı korunur. Eksik ve geçersiz adresler kimlik bilgisi içermeyen nedenlerle bildirilir.

## Otomatik ilkeler

### Termini yaklaşan görevler

Varsayılan pencere 7 gün, yineleme 2 gündür. Pencere en çok 365 gün veya 8.760 saattir. Sıklık saat veya gün cinsinden ayarlanır ve pencereden daha uzun olabilir. Bu durumda pencere içinde bir gönderim ve ayrıca termin günü gönderimi yapılabilir. Örneğin 20 Ağustos terminli bir görev, 7 günlük pencere ve 2 günlük sıklıkla 13, 15, 17, 19 ve 20 Ağustos’ta uygun hale gelir. Kayıtlı pencere ve sıklık, mevcut aralık anahtarlarıyla çalışmaya devam eder.

### Geciken görevler

İlke bağımsız açılır ve mevcut kurulumlarda yükseltmeden sonra kapalıdır. Sıklık 1–365 gün arasında seçilir. İlk dönem termin tarihini izleyen gün başlar. Türkiye saatiyle 09.00 ve sonrasındaki ilk uygun zamanlayıcı çalıştırması gönderimi yapabilir. Örneğin üç günlük sıklıkta termin 1 Aralık ise ilk dönem 2–4 Aralık, sonraki dönem 5–7 Aralık’tır. Kaçırılan dönemler için birikmiş e-posta gönderilmez.

Termin günü gecikmiş sayılmaz. Tamamlanan, iptal edilen, silinen ve etkin olmayan projeye taşınan görevler otomatik gönderimden çıkar. Termin değişikliği yeni tarih üzerinden değerlendirilir. Yeniden atamada önceki sorumlunun bekleyen içeriği güncel atamayla eşleşmiyorsa gönderim durur. Görev veya çalışma alanı değiştiğinde sonraki tur güncel kaydı değerlendirir.

## Şablonlar ve önizleme

**Tek Görev Hatırlatması** kayıtlı konu ve zengin metin gövdesini korur. Yer tutucular `task_name`, `project_name`, `project_code`, `description`, `keyword`, `assignees`, `due_date`, `remaining_days`, `remaining_duration`, `priority`, `status`, `app_name` ve `today` değerlerini destekler.

**Birleştirilmiş Görev Hatırlatması** için konu ve giriş metni değiştirilebilir. Yer tutucular `recipient_name`, `task_count`, `overdue_count`, `today_count`, `upcoming_count` ve `summary` değerlerini destekler. Uygulama, görev tablosunu ve kategori özetini her iletide üretir. Geciken görevler gecikme süresi, öncelik ve görev sırasına göre gösterilir.

Yer tutucular `{{task_count}}` biçiminde kullanılır. Tanınmayan yer tutucular önizlemede belirtilir ve metin olarak kalır. Şablonlar kayıtta ve üretimde arındırılır. Tablo, bağlantı ve temel metin biçimlendirme desteklenir. Adresler, dinamik alanlar ve HTML öznitelikleri kendi bağlamlarında doğrulanır. Taslağı varsayılana döndürmek kayıtlı şablonu değiştirmez. Eşzamanlı kayıtta güncel SQL satır sürümü doğrulanır.

Önizleme, aynı oluşturucuyla üretilen tam HTML’i ve konuyu sentetik verilerle gösterir. Tek görev şablonunda yaklaşan, bugün terminli ve geciken görevler seçilebilir. Birleştirilmiş şablonda tek, yaklaşan, geciken ve karma örnekler bulunur. SMTP iletileri UTF-8 kodlu HTML ve düz metin alternatifleri içerir. Üretim görev ve uygulama bağlantıları için HTTPS `MERGEN_ROTA_PUBLIC_ORIGIN` ve mevcut yol öneki kullanılır. Görev bağlantısı yalnızca oturum sahibinin yetkili görev görünümünde bulunan bir kayıt açabilir.

## Yönetim işlemleri

| İşlem | Etki |
| --- | --- |
| **Gönderimi simüle et** | Kayıtlı ayarlarla adayları, uygun görevleri, alıcıları, işlenmiş aralıkları ve atlama nedenlerini sayar. SMTP’ye erişmez ve teslimat kaydı açmaz. |
| **SMTP bağlantısını test et** | Yapılandırılmış sunucuya süre sınırlı bağlantı ve gerekiyorsa STARTTLS el sıkışması yapar. Kimlik doğrulama veya ileti gönderimi yapmadan bağlantı sonucunu günceller. |
| **Kendime test e-postası gönder** | Yöneticinin dizinden çözülen, kişiye özgü kurumsal adresine sentetik ileti gönderir. Hesap başına beş dakikada bir denenebilir. Hatırlatma geçmişine ve gerçek aralık kayıtlarına girmez. |
| **Gerçek gönderimi başlat** | Yönetici onayından sonra kayıtlı ayarlarla gerçek görev hatırlatmaları gönderir. Outlook veya görev atama kuyruklarını tetiklemez. |

Gönderim geçmişi e-posta ve görev sayılarını, alıcı sayısını, tetikleyiciyi, görev kategorilerini, zamanı ve sonucu ayrı gösterir. Tetikleyiciyle filtreleme ve sayfa başına 20 kayıtla son 50 sayfaya erişim vardır. Ekran görünürken yaklaşık 15 saniyede yenilenir. Kaydedilmemiş şablon ve ayarlar korunur. Günlük sayaçlar Türkiye takvim gününü esas alır ve test e-postalarını dışarıda bırakır. Görev sayısında bir görev bir gün içinde bir kez sayılır. SMTP kabulü yalnızca posta sunucusunun iletiyi kabul ettiğini bildirir. Başarılı ve hatalı zamanlayıcı dönemleri mevcut işletim ölçümlerinin beş dakikalık kovalarından gelir.

## Sahiplik, sınırlar ve kurtarma

- Otomatik iletide sahiplik görev, deterministik aralık ve alıcı Sicili üzerinden belirlenir. İleti başlığı ve görev bağlantıları tek SQL işleminde kaydedilir. Birden çok uygulama örneği aynı sahipliği alamaz.
- SQL kalıcı sahipliği ve güncel görev, proje, sorumlu, kurumsal adres ve ayar sürümü doğrulanınca SMTP çağrılır. Kayıtlı ayarlar değişirse kalan iletiler sonraki tura kalır.
- Kabul sonucu ileti ve görev kayıtlarına birlikte yazılır. Kesin ileti reddi o aralığın başarısız kaydıdır. Bağlantı ön kontrolü başarısız olduğunda yeni aralık ayrılmaz. SMTP denemesi gerektirmediği doğrulanan eski alıcı kayıtları doğrudan kapatılabilir. SMTP kimlik doğrulama hatasında hiç gönderim yapılmamış sahiplik bırakılır ve tur durur. Böylece bağlantı döndüğünde henüz ayrılmamış görevler tekrar değerlendirilir.
- SMTP kabulü ile SQL sonuç yazımı ayrı işlemlerdir. Kabul sonucu alınamadığında veya işlem sonuç yazmadan kesildiğinde ileti belirsiz sayılır. Otomatik olarak aynı aralık yeniden postalanmaz. İşlemde kalan kaydın belirsiz sayılma eşiği 30 dakikadır. Eski tek görev ilerleme kayıtlarında daha önce doğrulanmış alıcılar korunur ve yalnızca eski kayda göre denenmemiş alıcılara devam edilebilir.
- Bir turda gönderime hazır 6.000 farklı görev, 24.000 görev–alıcı eşleşmesi, eski teslimat kurtarması dahil 200 posta denemesi ve 90 saniyelik gönderim bütçesi vardır. Tarayıcıdan başlatılan toplu gönderimde ve hatırlatma ekranındaki onaylı gönderimde hazırlık da bu süreye dahildir. Etkin ilkeler ortak süre içinde aday sayfalarını eşzamanlı okur ve kayıt kotasını paylaşır. Önceki denemesi en eski olan ya da hiç denenmemiş eşleşmeler kapasite sınırında önceliklidir. Adaylar sayfalar halinde okunur ve işlenmiş aralıklar gönderim kapasitesini tüketmez. Gönderimde aday taraması 25 saniye, benzetimde 10 saniyeyle sınırlıdır. Tarama yarıda kesilirse sonuç bunu bildirir. Tamamlanan sayfalardaki uygun gönderimler yapılabilir. E-posta başına 150 görev ve gövde boyutu sınırını aşan işler sahiplenilmeden sonraki turlara bırakılır.
- Süre sınırı veya gönderim anındaki değişiklikler turu yarıda bırakırsa kabul edilen iletiler ve kalan işler ayrı gösterilir. Elle toplu gönderimde hız sınırı veya alıcı değişikliği nedeniyle atlanan eşleşmeler kısmi sonuçta gerekçesiyle gösterilir. Seçim 200 alıcıyı aşıyorsa hiçbir iletiye başlanmayıp daha küçük seçimler istenir.
- İleti kayıtları `MR_ReminderMessages`, karşılık gelen görev ve aralık kayıtları `MR_TaskReminderLog` tablosundadır. Geçmiş ham alıcı adreslerini veya SMTP kimlik bilgilerini göstermez.

## SMTP yapılandırması

Sunucu ortamına örnekteki ayarları kuruma göre uygulayın. Kimlik bilgilerini sunucu hizmet hesabının erişebildiği gizli depoda tutun.

```env
SMTP_HOST=smtp.kurum.internal
SMTP_PORT=587
SMTP_USERNAME=<kullanıcı>
SMTP_PASSWORD=<parola>
SMTP_FROM=mergen-rota@kurum.internal
SMTP_FROM_NAME=MERGEN Rota
SMTP_USE_STARTTLS=true
SMTP_TLS_REJECT_UNAUTHORIZED=true
SMTP_TIMEOUT_MS=20000
SMTP_ALLOW_INSECURE_AUTH=false
```

Gerekirse kurumsal sertifika kökünü `NODE_EXTRA_CA_CERTS` ile tanıtın. SMTP yapılandırma yeterliliği, bağlantı testi ve gerçek SMTP kabulü ayrı ölçümlerdir. `SMTP_CONFIG_INVALID` için sunucu yapılandırmasını, `SMTP_TLS_FAILED` için güven zincirini, `SMTP_AUTH_FAILED` için kurumsal kimlik doğrulamasını, `SMTP_CONNECTION_FAILED` için ağ ve güvenlik duvarı kurallarını denetleyin.

Outlook davetleri ve görev atama bildirimleri aynı SMTP taşımasını paylaşan ayrı hizmetlerdir. Outlook ve açıkça istenmiş atama bildirimi işlerini Node hizmetiyle başlayan kendi çalışanları işler. Bunların takibi Sistem Yönetimi → **Kuyruklar ve İşler** sekmesindedir. [Outlook takvimi](OUTLOOK-TAKVIM.md) ve [talepler ve bildirimler](TALEPLER-VE-BILDIRIMLER.md).

## Dağıtım ve Windows kabulü

“Toplu hatırlatma bu kurulumda henüz açık değil” iletisini alan kullanıcı sistem yöneticisine başvurmalıdır. Yönetici, alıcı bazlı hatırlatmalar için 0021 yükseltmesinin uygulandığını aşağıdaki sırayla doğrular.

1. Etkin zamanlayıcıyı ve eski Node örneklerini durdurun. Veritabanının yedeğini alın. Yeni kurulumda `MR_Create_Durable_Persistence.sql` çalıştırın. Mevcut kurulumda 0020’den sonra `MR_Upgrade_0021_Recipient_Reminders.sql` betiğini uygulayın. Betik tekrar çalıştırılabilir. Yaklaşan görev ayarları, tek görev şablonları ve denetim kayıtları korunur. Şema yükseltilmeden tek görev gönderimi ve önceki otomatik akış çalışmaya devam eder.
2. Kurumsal SQL Server’a Windows tümleşik kimliğiyle erişen hizmet hesabı ve ODBC Driver 18’i doğrulayın. Hizmet hesabının Rota tabloları üzerindeki mevcut yetkileri ve yeni `MR_ReminderMessages` tablosu için normal okuma ve yazma yetkisi olmalıdır. Veritabanı uyumluluk düzeyi `OPENJSON` için en az 130 olmalıdır. `npm ci`, `npm run build` ve `npm run start:prod` ile hizmeti başlatın. Ortamı ve kurulum önekini [kalıcı kurulum belgesine](KALICI-VERI-SAKLAMA.md) göre doğrulayın.
3. Windows Görev Zamanlayıcı’da kurumun onaylı hizmet hesabıyla saatte bir çalıştırın. Aşağıdaki betiği gizli anahtarı yalnız hizmet sürecine sağlayacak şekilde yapılandırın. Çakışan çalıştırmalar için yeni örnek başlatmama seçeneğini kullanın.
4. Kurumun onaylı test kullanıcıları ve yönlendirilmiş SMTP test kutularıyla önce bağlantı testini yapın. Yönetim ekranında geciken görev ilkesini etkinleştirip kaydedin. Türkiye saatiyle 09.00’dan sonra 8, 6, 5, 4 ve 2 geciken görev bulunan beş kullanıcıyla benzetim yapın. Gerçek test gönderimine onay verin. SMTP tarafından kabul edilen beş ileti ve SQL’de aynı tura bağlı 25 görev–alıcı kaydını karşılaştırın. Turu yineleyip aynı aralıkta yeni iletilerin gelmediğini doğrulayın.
5. Klasik Outlook for Windows’ta %100 ve %125 ölçekle, açık/koyu görünümde bir ve çok görevli iletileri açın. Uzun ve Türkçe başlıkların, tablo başlık ve satırlarının, terminlerin, bağlantıların ve düz metin alternatifinin okunabildiğini doğrulayın. Görev bağlantısını, oturumu kapalı test kullanıcısı ve erişimi olmayan farklı bir kullanıcıyla kontrol edin. Ayrı bir görev atama bildirimi ve Outlook davet/güncelleme/iptal işlemiyle diğer iki akışı doğrulayın.
6. Sürümü geri almak gerekirse önce yeni turları durdurun. Veritabanı yedeği ve önceki uygulama sürümü aynı kesit üzerinden geri yüklenebilir. Yedekten sonra SMTP tarafından kabul edilmiş iletileri geri alma işlemi geri çağırmaz. Zamanlayıcıyı açmadan önce bu aralıkları uzlaştırın. `MR_Rollback_Durable_Persistence.sql` tam kaldırma betiğidir ve tüm Rota kalıcı verisini siler.

```powershell
Invoke-RestMethod -Method Post `
  -Uri 'https://<MERGEN_HOST>/rota/api/mergen-rota/reminders/run' `
  -Headers @{ 'x-mergen-rota-reminder-key' = $env:MERGEN_ROTA_REMINDER_CRON_SECRET } `
  -TimeoutSec 300
```

Eski birleşik uç `reminders` ve `outlook` sonuçlarını ayrı taşır. Bir alt hizmet çalışamazsa HTTP 503 döner. Üst düzey `sent` alanı hatırlatma gönderilen farklı görev sayısını taşır. `emailsSent` ve `tasksSent` alanları ileti ve görev sayılarını ayrıca belirtir. Yönetici oturumuyla başlatılan isteklerde `x-mergen-rota-confirm-delivery` başlığına `1`, `x-mergen-rota-settings-version` başlığına incelenen ayar sürümü yazılır. Ayar kaydı yoksa sürüm değeri `null` olur. Ayarlar onaydan sonra değişmişse uç HTTP 409 döndürür.
