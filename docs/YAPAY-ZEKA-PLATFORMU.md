# Yapay Zekâ Altyapısı ve Rota AI

Bu belge MERGEN Rota'nın **Bilgin** adlı yardımcısının ortak altyapısını,
anahtar yönetimini, model kaydını, akışlı konuşmayı ve dağıtım sınırlarını
anlatır. Kod ve yapılandırma adı **Rota AI** / `MERGEN_ROTA_AI_*` olarak kalır.

## Güncel ürün ve belge sınırı

Bilgin, `MERGEN_ROTA_AI_ENABLED` ile açılır (varsayılan `false`). Gerçek Sistem
kipinde sunucu üzerinden kurum içi OpenAI uyumlu uca bağlanır; Demo gerçek
istek göndermez. Standart/Derin düşünme, Durdur, yeniden deneme ve Sicil'e ait
kalıcı konuşmalar ortak altyapıyı kullanır.

`MERGEN_ROTA_AI_TOOLS_ENABLED` ayrıca açık ve veri hizmeti hazırsa yardımcı,
20 salt okunur alan aracıyla kullanıcının yetkili Rota verisini kanıta dayalı
yanıtlar. Plan veri okumadan doğrulanır; anlamsal adaylar yetki veya kanıt
sayılmaz. Genel sohbet veri okumaz. Model görev, atama veya iş akışı kararı
yazamaz. Olağan görev ve anlık görüntü akışı AI sağlayıcısını beklemez.

| Ayrıntının sahibi | Kapsam |
| --- | --- |
| Bu belge §1–§17 | Anahtarlar, sağlayıcı/ağ geçidi, model profilleri, kapasite, süre sınırı, sağlık ve altyapı kabulü (Aşama 1) |
| [§18](#18-rota-ai-akışlı-sohbet-aşama-2) | Akış, konuşma kalıcılığı, iptal/yeniden deneme, sunum ve tek süreçli dağıtım (Aşama 2) |
| [AI Alan Araçları](YAPAY-ZEKA-ALAN-ARACLARI.md) | Yetkili veri, 20 araç, korunan metin seçimi, kanıt ve atıf; bu belgedeki [§19](#19-rota-ai-kanıta-dayalı-alan-araçları-aşama-3) özet niteliğindedir |
| [AI Anlamsal Katmanı](YAPAY-ZEKA-ANLAMSAL-KATMAN.md) | Gömme/yeniden sıralama, doğrulanmış planlama, açıklama ve takip, onarım, değerlendirme ve gerçek model nitelendirme kapıları; [§20](#20-rota-ai-anlamsal-katman-aşama-4) özettir |
| [Bilgin Yönetim Analizi Yol Haritası](BILGIN-YONETIM-ANALIZI-YOL-HARITASI.md) | Aşama 5'ten önce yürütülen harfli analitik ve raporlama programı (Aşama F–K): kapsam, kabul kapıları, oturum devri; 40 soruluk kabul matrisi [ayrı belgededir](BILGIN-ANALIZ-KABUL-MATRISI.md) |

Aşağıdaki aşama etiketleri teknik sözleşmelerin gelişimini ve tarihli kabul
kayıtlarını ayırır. Uygulanmış kod veya belirlenimci test başarısı, gerçek
modelin kurum içi kabul kapısını geçtiği anlamına gelmez; güncel nitelendirme
koşulları anlamsal katman belgesinde tutulur.

---

## 1. Mimari sınır

```
Tarayıcı ──► /api/mergen-rota/ai/*  (Node çalışma zamanı, önbelleksiz)
               │
               ▼
          aiGateway  ── güvenilir Sicil → rehber üyeliği → yapılandırma → profil
               │         → kapasite kirası → kimlik bilgisi → sağlayıcı
               ▼
   OpenAI uyumlu kurum içi yapay zekâ ağ geçidi
```

- Tarayıcı **yalnızca** MERGEN Rota sunucusuyla konuşur. Sağlayıcının adresi,
  model dizisi ve hiçbir anahtar tarayıcıya ulaşmaz; `NEXT_PUBLIC_` ile açılan
  bir yapay zekâ ayarı yoktur.
- Alt sistemin tek yürütme yolu `src/server/ai/aiGateway.js`'tir. İş kodu somut
  modeli değil **profili** ister (§5).
- **Olağan Rota akışı yapay zekâya bağımlı değildir.** Anlık görüntü, kayıt,
  görev düzenleme, gezinme ve raporlar `src/server/ai` modüllerini içe
  aktarmaz; alt sisteme yalnızca Ayarlar kartı, uygulama kabuğundaki Rota AI
  paneli (yalnızca `RotaAssistant.jsx` bileşen sınırından), Sistem Yönetimi'nin
  sağlık ve entegrasyon gözlemi ile telemetri turunun yük örneklemesi bağlanır.
  Bu sınır `test/ai-architecture-contract.test.mjs` ile korunur.
- **Kira öncesi iş de sınırlıdır.** Rehber üyeliği kapasite kirasından önce,
  kendi 5 sn süre sınırıyla ve süreç başına en fazla iki eşzamanlı SQL
  sorgusuyla denetlenir (sıra 64; dolunca istek beklemeden `AI_BUSY` alır,
  `details.saturation: directory`). Kapı Sicil başına adildir: tek bir Sicil
  aynı anda bir sorgu çalıştırır ve sırada en fazla sekiz isteği bekler
  (aşarsa `AI_BUSY`, `saturation: user`); sırayı tek başına doldurup öteki
  kullanıcıları geri çevirtemez. Havuz bağlantısı kapıya girmeden (yer
  tutmadan) alınır: takılı bir bağlantı kurulumu kapıyı kilitleyemez. Yer,
  çağıranın vazgeçtiği anda değil sürücüdeki sorgu GERÇEKTEN bittiğinde
  bırakılır: süre aşımları, bırakılmış sorgular sürerken yenilerini başlatarak
  sınırı aşamaz. Süre dolarsa istek `DATABASE_UNAVAILABLE`
  (`DIRECTORY_PREFLIGHT_TIMEOUT`) ile döner. Anahtar durumu, kaydı ve
  kaldırması (Ayarlar kartı) da ortak havuzu aynı kurallarla işleyen ayrı bir
  kapıdan kullanır (iki sorgu, sıra 32, Sicil başına bir etkin + dört
  bekleyen). Böylece bir yapay zekâ isteği ya da ayar trafiği yığını ortak SQL
  havuzunu tüketemez. Dosya kaydının okunması da istemcinin iptalini izler.
- **Üretim beklenirken veritabanı tutulmaz.** Ağ geçidi açık bir SQL işlemi
  içinde çağrılırsa reddeder (`SQL_TRANSACTION_ACTIVE`). Kimlik bilgisi tek,
  kısa ve süre sınırlı bir SQL isteğiyle okunur; bağlantı havuza döner ve
  sağlayıcı çağrısı ondan SONRA başlar.
- **Küresel kilit yoktur.** Farklı kullanıcıların istekleri kapasite dolana
  kadar birlikte yürür (§6).
- Süreç düzeyindeki tekiller (kapasite denetimi, sağlayıcı bağdaştırıcısı, ağ
  geçidi, model kaydı, telemetri) `globalThis` üzerinde bir kez kurulur;
  geliştirmede modül yeniden yüklemesi ikinci bir kapasite havuzu açmaz.

### Modül haritası

| Modül | Sorumluluk |
| --- | --- |
| `src/domain/ai/aiErrorCatalog.js` | Kararlı hata kodları, HTTP durumu, yinelenebilirlik, Türkçe ileti |
| `src/domain/ai/aiModelRegistry.js` | Yetenekler, profiller, kayıt doğrulama ve profil → model çözümü (saf) |
| `src/domain/ai/aiCredentialPolicy.js` | Anahtar kaynağı kuralı, anahtar biçimi denetimi, gösterim ipucu (saf) |
| `src/server/ai/aiConfig.js` | Ortam değişkenlerinin kapalı kalacak biçimde doğrulanması |
| `src/server/ai/credentialVault.js` | AES-256-GCM şifreleme, HKDF anahtar türetme, Sicil'e bağlama |
| `src/server/ai/aiCredentialQueries.js`, `aiCredentialStore.js` | Sabit, Sicil ile sınırlı SQL ve kalıcılık |
| `src/server/ai/aiCredentialService.js` | Kişisel anahtar kaydı/kaldırma ve çalışma zamanı kimlik bilgisi çözümü |
| `src/server/ai/admissionController.js` | Sınırlı eşzamanlılık, sıra ve geri basınç |
| `src/server/ai/aiDeadline.js` | Tek sinyalde süre sınırı + iptal, iptal edilebilir bekleme |
| `src/server/ai/providers/openAiCompatibleProvider.js` | OpenAI uyumlu HTTP bağdaştırıcısı (sohbet, model listesi, `/embeddings`, Cohere/Jina uyumlu `/rerank`, `/audio/transcriptions`) ve durum → hata eşlemesi |
| `src/server/ai/aiGateway.js` | Sohbet tamamlama, kişisel anahtar doğrulaması, gömme, yeniden sıralama ve yazıya çevirme (`embedTexts`, `rerankTexts`, `transcribeAudio`) |
| `src/server/ai/modelRegistryLoader.js`, `defaultModelRegistry.js` | Model kaydının yüklenmesi ve varsayılan eşleme (veri) |
| `src/server/ai/aiTelemetry.js`, `aiHealth.js` | Telemetri, sağlık bileşeni ve entegrasyon kartı |
| `src/server/ai/aiDiagnosticProbe.js`, `aiProbeProfile.js` | Sabit istemli Aşama 1 bağlantı sınaması; sınama profilinin kullanılabilirliği ve sunucu süre bütçesi |
| `src/server/ai/aiRouteSupport.js`, `aiRuntime.js`, `aiErrors.js` | Uç yardımcıları (aynı kaynak denetimi dâhil), süreç tekilleri, `AiError` |
| `src/features/ai/*` | Ayarlar kartı, istemci sarmalayıcısı ve saf sunum kuralları |
| `src/server/ai/providers/openAiCompatibleStream.js` | Sağlayıcı akışının (SSE) sınırlı çözümü, `<think>` ve akıl yürütme alanlarının ayıklanması (Aşama 2) |
| `src/domain/ai/eventStreamParser.js`, `assistantContract.js` | Sunucu ve tarayıcının ortak olay akışı çözücüsü; Rota AI protokol sabitleri, sınırlar, ileti normalleştirme ve başlık (saf) |
| `src/server/ai/assistant/*` | Rota AI hizmeti, konuşma deposu (0017), sunucuya ait yönerge ve bağlam, tek üretim kaydı, akış yanıtı |
| `src/features/ai/assistant/*` | Rota AI paneli, istemci ve akış çözücüsü, durum makinesi, güvenli Markdown, sunum ve etkileşim kuralları |
| `src/domain/ai/speechInput.js`, `src/server/ai/assistant/speechTranscription.js`, `src/features/ai/assistant/voice/*` | Sesle yazma: ortak ses sözleşmesi ve sınırları, sunucu akışı, tarayıcıda kayıt ve pencere (§18.18) |
| `src/server/ai/tools/*` | Aşama 3: araç kayıt defteri, katı bağımsız değişken doğrulaması, sınırlı yürütücü, araç SQL kapısı, kanıt defteri ve 20 salt okunur alan aracı (tek SQL sahibi `rota/rotaToolStore.js`) |
| `src/domain/ai/evidenceContract.js`, `src/server/ai/assistant/grounded*.js` | Aşama 3: ortak kanıt/atıf sözleşmesi; sunucuya ait yönerge ve doğrulanan, sınırlı araç döngüsü |
| `src/domain/ai/semanticContract.js`, `semanticEvaluation.js` | Aşama 4A: anlamsal sözleşme (model çıktısı doğrulaması, katalog, parmak izi, sıralama) ve değerlendirme (kıyas kümesi, ölçüler, sınırlı koşucu) |
| `src/server/ai/semanticRetrieval.js` | Aşama 4B: sunucuya ait araç kataloğunda gerçek gömme ile aday keşfi ve yeniden sıralama; süreç içi dizin; danışman sonuç |
| `src/server/ai/assistant/semanticPlanning.js`, `src/domain/ai/plannerOutcome.js` | Aşama 4C: adayların doğrulanıp planlayıcıya danışman not olarak bağlanması; açıklama/çekimserlik kararları ve sunucuya ait metinleri |

---

## 2. Anahtarın sahibi: güvenilir Sicil

- Kişisel anahtarın sahibi **her zaman** oturumdaki Sicil'dir
  (`getTrustedCurrentSicil()`: Keycloak HttpOnly oturumu ya da yalnızca yerel
  geliştirmede açılan geliştirme kimliği).
- Hiçbir uç Sicil'i, kullanıcı adını ya da görünen adı istek gövdesinden, sorgu
  dizesinden ya da başlıktan almaz; kimlik yalnızca sunucunun doğruladığı
  oturumdan türetilir. Kullanıcı adla eşleştirilmez.
- Kimlik her denetimden **önce** doğrulanır: oturumu olmayan çağıran,
  yapay zekânın açık olup olmadığını ya da yapılandırma durumunu öğrenemez.
- Oturumdaki Sicil'in kurumsal personel kaynağında (`MR_V_PeopleDirectory`)
  bulunduğu da yapılandırma, profil, gövde, anahtar biçimi ve anahtar tablosu
  kararlarından **önce** denetlenir. Bu denetim anahtar tablosuna dokunmayan
  ayrı bir sorguyla yapılır ve anahtar tablosu ancak ondan sonra okunur: 0016
  uygulanmamış kurulumda da rehberde olmayan Sicil kurumsal anahtarı
  kullanamaz ve tablonun durumunu (yetki, şema) öğrenemez. Kaydetme ucu gövdeyi ancak bu iki denetimden
  sonra okur: oturumu olmayan ya da rehberde bulunmayan çağıran bozuk gövde,
  içerik türü ya da boyut kararlarını (`MALFORMED_JSON`, `CONTENT_TYPE`,
  `BODY_TOO_LARGE`) yoklayamaz, `UNAUTHORIZED` alır.
- Her SQL deyimi yalnızca `@sicil` satırına dokunur (`WHERE Sicil = @sicil`).
  Başka bir Sicil'in satırını okuyan, değiştiren ya da silen bir yol yoktur;
  A kullanıcısının anahtarı B kullanıcısına hiçbir koşulda ulaşmaz (ayrıca
  şifre, Sicil'e bağlıdır — §4).
- Kurumsal personel kaynağında bulunmayan Sicil `UNAUTHORIZED` alır.
- Durum değiştiren uçlar (`PUT`/`DELETE /credential`, `POST /credential/validation`,
  `POST /probe`) ve Sistem Yönetimi'nin bağlantı testi yalnızca **aynı
  kaynaktan** gelen isteği kabul eder (`Origin` ve `Sec-Fetch-Site` denetimi;
  oturum kapatma ucuyla aynı kural). Kaynak **şema + ana bilgisayar** olarak
  karşılaştırılır: vekil istemciye dönük şemayı `X-Forwarded-Proto` ile açıkça
  bildiriyorsa şema bire bir eşleşmelidir (`http` bildirilen hedefe `https`
  kaynağı da reddedilir). Başlık yoksa şema isteğin kendi adresinden bilinir:
  `https` hedefe `http` kaynağından gelen istek reddedilir; TLS'i sonlandırıp
  başlığı iletmeyen vekilin arkasında tarayıcının `https` kaynağı kabul edilir.
  Vekil zincirinde virgülle eklenen
  `X-Forwarded-Host`/`X-Forwarded-Proto` değerlerinin yalnızca ilki kullanılır.
  Oturum çerezi `SameSite=Lax` olduğundan, aynı sitedeki kardeş bir kaynağın
  basit bir formu gövdesiz `POST` uçlarına kullanıcının anahtarıyla istek
  gönderip kapasite tüketebilirdi. Aykırı istek `FORBIDDEN` (403) alır.

---

## 3. Anahtar kaynağı kuralı

Çözüm tek kurala dayanır ve yalnızca **varlığa** bakar:

1. Sicil'in kayıtlı bir kişisel anahtarı **varsa** yalnızca o kullanılır
   (`credentialSource: personal`).
2. Kişisel anahtar **yoksa** ve kurumsal anahtar tanımlıysa kurumsal anahtar
   kullanılır (`default`).
3. İkisi de yoksa istek `AI_KEY_MISSING` (409) ile döner (`missing`).

**Kişisel anahtarın başarısızlığı kurumsal anahtara geçiş nedeni DEĞİLDİR:**

| Kişisel anahtarla alınan sonuç | Dönen kod | Kurumsal anahtara geçilir mi? |
| --- | --- | --- |
| HTTP 401 | `AI_KEY_INVALID` (422) | Hayır |
| HTTP 403 | `AI_UNAUTHORIZED` (403) | Hayır |
| HTTP 429 | `AI_RATE_LIMITED` (429) | Hayır |
| Süre aşımı | `AI_TIMEOUT` (504) | Hayır |
| Sağlayıcı / ağ hatası | `AI_PROVIDER_UNAVAILABLE` (502) | Hayır |
| Kayıt çözülemedi (ana anahtar değişti, satır bozuk) | `AI_KEY_INVALID` (`CREDENTIAL_UNREADABLE`) | Hayır |

Anahtar kaynaklı hatalar yanıtta `details.credentialSource` taşır; kullanıcı
hangi anahtarın reddedildiğini görür. Kurumsal anahtar reddedilirse ileti
kullanıcıyı sistem yöneticisine yönlendirir. Kaydedilen kişisel anahtar
kurumsal anahtarla **karşılaştırılmaz**: bir ret yanıtı, kurumsal anahtarın
tahmin edilip doğrulanabildiği bir kâhine dönüşürdü.

Kişisel anahtarı olmayan kullanıcı için kurumsal anahtar, ayrıca bir işlem
gerekmeden kullanılır. Kullanıcı kişisel anahtarını kaldırdığında sonraki
istekler — kurumsal anahtar tanımlıysa — kurumsal anahtarla yapılır.

Ana anahtar (`MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY`) boş bırakılarak kişisel
anahtar kullanımı **yapılandırmayla kapatıldıysa** daha önce kaydedilmiş satırlar
yok sayılır ve istekler kurumsal anahtarla yapılır; eski satır kullanıcıyı
yapay zekâdan mahrum bırakmaz. Bu kipte istekler isteğe bağlı anahtar tablosuna
hiç gitmez: tablodaki bir yetki ya da şema sorunu kurumsal anahtarla çalışan
kurulumu durduramaz (rehber üyeliği yine denetlenir). Ayarlar kartı durumu
açıkça yazar, kaydı okunamaz gösterir (eski doğrulama sonucu gösterilmez) ve
kayıt yine kaldırılabilir.

Kaldırma yalnızca **okunan** anahtarı siler (anahtar kimliği koşulu, §13): okuma
ile silme arasında başka bir oturumda yeni anahtar kaydedildiyse yeni anahtar
silinmez ve istek `CONFLICT` (409) alır; kart güncel durumu yeniden okur. Araya
giren bir doğrulama sonucu yazımı (yalnız künye) kaldırmayı engellemez.

---

## 4. Kişisel anahtarın güvenliği

### Şifreleme

- **AES-256-GCM** (kimlik doğrulamalı şifreleme), yalnızca Node'un yerleşik
  `node:crypto` modülüyle. Ek bağımlılık yoktur.
- Şifreleme anahtarı ana anahtardan **HKDF-SHA256** ile türetilir
  (tuz `mergen-rota/ai-credential/v1`, amaç `encryption`).
- Her şifrelemede yeni rastgele 96 bitlik nonce; 128 bitlik doğrulama etiketi.
- Sahibin Sicil'i **ek doğrulanmış veri (AAD)** olarak şifreye bağlanır:
  veritabanında A'nın satırı B'nin satırına kopyalansa bile çözme başarısız
  olur.
- Satır, ana anahtarın gizli olmayan kimliğini (`MasterKeyId`, HKDF amaç
  `key-id`, 16 onaltılık karakter) taşır; ana anahtar değiştiğinde "anahtar
  uyuşmazlığı" ile "bozulma" ayırt edilir.

### Saklanan ve gösterilen

Tabloda (`MR_AiUserCredentials`, §13) yalnızca şifreleme sürümü, ana anahtar
kimliği, nonce, şifreli metin, doğrulama etiketi, gösterim için **son dört
karakter**, zaman damgaları ve son doğrulama sonucu durur. Anahtarın kendisi
hiçbir biçimde saklanmaz.

Tarayıcıya dönen durum yalnızca şunları içerir: tanımlı mı, son dört karakter,
kayıt/güncelleme zamanı, son doğrulama sonucu ve okunabilirlik (okunamıyorsa
nedeni: `PERSONAL_KEYS_DISABLED`, `MASTER_KEY_CHANGED`, `RECORD_INVALID` ya da
özellik kapalıyken `AI_DISABLED`). Kayıt ancak şifreli hâli sunucuda doğrulama
etiketinden (AES-GCM) GEÇİYORSA okunabilir sayılır: bozulmuş bir kayıt eski
`VALID` sonucuyla okunabilir gösterilmez (`RECORD_INVALID`; çözülen değer
tutulmaz). Özellik yalnızca kapatıldığında okunabilirlik sınanmaz; künye ve
son doğrulama sonucu olduğu gibi gösterilir. Şifreli alanlar, nonce, ana
anahtar kimliği ve satır sürümü tarayıcıya **gitmez**.

Ham anahtar yalnızca şu yerlerde bulunur: kaydetme isteğinin gövdesinde bir kez
(HTTPS), istek süresince sunucu belleğinde ve sağlayıcıya giden
`Authorization` başlığında. SQL günlüklerinde, uygulama günlüklerinde,
telemetride, hata iletilerinde, tarayıcı deposunda (`localStorage`,
`sessionStorage`), adreslerde ve uç yanıtlarında **bulunmaz**. Sağlayıcının hata
gövdesi hiç okunmaz: gövde anahtarı ya da istek içeriğini yankılayabilir; karar
yalnızca HTTP durumuna dayanır. Sağlayıcı yönlendirmeleri izlenmez; anahtar
başka bir adrese taşınamaz.

Anahtar biçimi: 16–512 yazdırılabilir ASCII karakter, içinde boşluk ya da
görünmeyen karakter yok. Baştaki/sondaki boşluk (kopyalama artığı) kırpılır.

### Ana anahtar (`MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY`)

- Tam **32 rastgele baytın** base64/base64url yazımıdır; parola kabul edilmez.
  Üretmek için:

  ```bash
  node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
  ```

- Yalnızca sunucu ortamında (`.env.local` ya da hizmet ortamı) durur; depoya
  girmez. Güvenli biçimde yedeklenmelidir.
- **Değiştirilirse** kayıtlı kişisel anahtarlar çözülemez. Durum okuması
  satırdaki ana anahtar kimliğini sunucuda geçerli anahtarla karşılaştırır:
  Ayarlar kartı anahtarı *okunamıyor* (`MASTER_KEY_CHANGED`) olarak gösterir,
  eski doğrulama sonucunu göstermez, doğrulama ve bağlantı denemesini kapatır. İstekler
  "Kayıtlı kişisel anahtarınız okunamadı. Anahtarı yeniden kaydedin."
  iletisiyle döner; bu sırada istekler kurumsal anahtara **geçmez**. Ana
  anahtar kimliği tarayıcıya gitmez. Aşama 1'de toplu yeniden şifreleme aracı
  yoktur.
- Boşsa kişisel anahtar saklama ve kullanımı kapalıdır; yalnızca kurumsal
  anahtar kullanılabilir (kayıtlı eski satırlar yok sayılır ve
  `PERSONAL_KEYS_DISABLED` nedeniyle okunamaz gösterilir, §3). Yalnızca
  kurumsal anahtarla çalışan kurulumda boş bırakılmalıdır: yer tutucu ya da
  geçersiz değer bütün yapılandırmayı kullanılamaz kılar.

### Açık doğrulama

**Doğrula** düğmesi yalnızca **kişisel** anahtarı, model üretmeyen hafif bir
çağrıyla (`GET /models`) sınar; kurumsal anahtara hiç dokunmaz.

| Sağlayıcı yanıtı | Kaydedilen sonuç |
| --- | --- |
| 2xx, gövde boş olmayan geçerli bir model listesi **ve** aynı istek rastgele bir denetim anahtarıyla 401/403 alıyor | `VALID` |
| 401 | `REJECTED` |
| 403 | `FORBIDDEN` |
| 2xx ama denetim anahtarı da geçerli listeyi alıyor (uç yalnızca başlığın varlığına bakıyor ya da liste herkese açık) | Sonuç yazılmaz; `AI_CONFIGURATION_ERROR` (`MODELS_ENDPOINT_UNAUTHENTICATED`) |
| 2xx ama denetim anahtarına 401/403 dışı bir yanıt (408, 429, 5xx, yönlendirme, liste olmayan gövde…) | Sonuç yazılmaz (belirsiz); sınıflandırılmış hata döner |
| 2xx ama gövde model listesi değil (ör. HTML) ya da liste boş | Sonuç yazılmaz; `AI_PROVIDER_RESPONSE_INVALID` |
| 400/413/422 (sunucunun ürettiği sabit istek reddedildi) | Sonuç yazılmaz; `AI_CONFIGURATION_ERROR` (`PROVIDER_REJECTED_FIXED_REQUEST`) |
| Diğer, süre aşımı, erişilemeyen uç | Sonuç yazılmaz; hata kodu döner (429'da `Retry-After` iletilir) |

`VALID` yalnızca uç GÖNDERİLEN anahtarı gerçekten denetliyorsa verilir: denetim
isteği başlıksız değil, hiçbir hesaba ait olamayacak rastgele bir anahtarla
gider ve yalnızca kimlik doğrulamaya özgü ret (401/403) denetimin kanıtıdır.
Yanlış adrese yönelmiş bir ters vekilin 200 dönen sayfası, model listesini
herkese açan ya da boş olmayan her anahtarı kabul eden bir ağ geçidi rastgele
bir anahtarı "kabul edildi" gösteremez. Sağlayıcının reddettiği her HTTP
işlemi (kişisel anahtarın 401/403'ü ve denetim anahtarının beklenen reddi
dâhil) işlem ölçümünde başarısız sayılır; paylaşılan sağlığı yine de düşürmez.
Sağlayıcı çağrısı sohbet yolundaki dar yineleme kuralına tabidir (§7).

Sonuç yalnızca doğrulanan anahtar hâlâ kayıtlıysa yazılır (anahtar kimliği
denetimi, §13): doğrulama sürerken anahtar değiştirildiyse eski sonuç yeni
anahtara yapışmaz; yanıt `{ status: null, stale: true }` döner ve kart güncel
durumu yeniden okur. Künye yazımı anahtar kimliğini değiştirmediği için
eşzamanlı iki doğrulama birbirini bayat göstermez. Dönen künye, sonucun
yazıldığı satırdan AYNI deyimle (`OUTPUT`) gelir: yazımdan hemen sonra başka
bir oturumda kaydedilen anahtar doğrulanmış gibi gösterilemez. Sonucun yazımı
da doğrulamanın süre sınırı ve iptal kapsamındadır; süre dolduktan sonra
yazılan bir sonuç başarılı yanıt olarak bildirilmez. Yeni anahtar
kaydedildiğinde önceki doğrulama sonucu silinir.

---

## 5. Model ve yetenek kaydı

İş kodu somut modeli değil **profili** ister. Profil → model eşlemesi ve
modellerin yetenekleri **veridir**: kurum içi model dizisi değiştiğinde iş kodu
değişmez. Bugünkü model listesi kalıcı sayılmaz; tasarım en büyük modele ya da
en uzun bağlama göre yapılmamıştır. Bağlam sınırı dağıtımdaki sunum ayarına
bağlıdır ve bilinmedikçe boş bırakılır.

| Profil | Etiket | Gerekli yetenekler |
| --- | --- | --- |
| `chat.fast` | Hızlı sohbet | `chat` |
| `chat.general` | Genel sohbet | `chat` |
| `chat.reasoning` | Akıl yürütme | `chat`, `reasoning` |
| `chat.tools` | Araç kullanımı | `chat`, `tools` |
| `chat.tools.reasoning` | Araç kullanımı (akıl yürütme) | `chat`, `tools`, `reasoning` |
| `vision` | Görsel anlama | `chat`, `vision` |
| `embedding` | Anlamsal gösterim | `embedding` |
| `rerank` | Yeniden sıralama | `rerank` |
| `speech.stt` | Konuşmadan metne | `speech.stt` |
| `speech.tts.fast` | Metinden konuşmaya (hızlı) | `speech.tts` |
| `speech.tts.quality` | Metinden konuşmaya (yüksek kalite) | `speech.tts` |
| `image.generation` | Görsel üretimi | `image.generation` |
| `report.writer` | Yönetici raporu yazarı (güçlü) | `chat` |
| `report.writer.balanced` | Yönetici raporu yazarı (dengeli) | `chat` |
| `report.writer.fast` | Yönetici raporu yazarı (hızlı) | `chat` |

Aşama 1'de yalnızca `chat.fast` kullanılır (bağlantı sınaması). Aşama 4B'de
`embedding` ve `rerank` anlamsal aday keşfinde kullanılır. Aşama 2'de
`chat.general` Standart, `chat.reasoning` Derin düşünme kipini çalıştırır.
Aşama 3'te Rota verisi araçları açıkken Standart kip `chat.tools`, Derin
düşünme `chat.tools.reasoning` ile çalışır; kipin araç profili yoksa o kip
Rota verisi seçiliyken `unavailable` verir; kullanıcı Genel sohbet seçerse
genel sohbet profilini kullanır. `speech.stt` sesle yazmada kullanılır (§18.18). Diğer profiller sonraki aşamaların sözleşmesidir.

Rapor oluşturma ve düzeltme üç profille çalışır; yönetici Stüdyoda Hızlı, Dengeli (varsayılan) ya da Güçlü seçer.
Güçlü, `report.writer` ile `DeepSeek-V4.1-Flash-1214` modelini çağırır. **Hızlı ve Dengeli için kayda satır eklemek
gerekmez:** `report.writer` eşlenmişse `report.writer.fast` `chat.tools` profilinin, `report.writer.balanced`
`chat.tools.reasoning` profilinin modelini izler. Süre sınırını `report.writer`dan alırlar; çıktı sınırı onunkini ve
modelin bağlam penceresinin üçte birini aşmaz. Kayda açıkça yazılan eşleme izlemenin yerine geçer, `enabled: false`
seçeneği kapatır. `report.writer` eşlenmemişse üçü de kapalıdır. Çıktı üst sınırı düşünme payıyla birlikte 65.536 belirteç, toplam süre sınırı 900.000 ms'dir (15 dakika).
Yazım sunucu içinde akışla okunur ve belge tamamlanmadan istemciye verilmez. İlk parça ya da iki parça arası
240 saniyeyi aşarsa çağrı `AI_TIMEOUT` / `PROVIDER_STALLED` ile kesilir; toplam süre bu denetimi uzatmaz.
Yalnızca bu üç profil 900.000 ms'ye kadar değer alır, ötekilerin üst sınırı 600.000 ms'dir.
**Dağıtımda harici kayıt kullanılıyorsa** o dosyadaki `report.writer.timeoutMs`
değeri geçerlidir. Önce eski dosyayı saklayın ve tüm süreçleri eski dosyayla yükseltin. Sonra
`MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` ile 900000 değerli kopyaya geçip süreçleri yeniden başlatın.
Geri dönüşte **önce** eski dosyaya dönün, sonra eski uygulamayı başlatın. Yeni sürüm iki dosyayı da okur.
Eski sürüm 240000 değerini okur, 900000 değerinde tüm kaydı reddeder. Karma sürümlerde eski dosyayı kullanın.
Sohbetin ilerleme ayarları yazarın dört dakika sınırını uzatmaz. SSE canlı tutma satırları süreyi yenilemez.
JSON yanıtında boşluk dışı veri taşıyan parçalar ilerlemedir. Kurum içi nitelendirme de aynı gözcüyü kullanır.
Ürün sahibi 19.12.2026 tarihinde üretimde kullanımı onayladı. Canlı erişim ve kurumsal kabul bekliyor.
Eski harici kayıtlardaki `report.writer.quality` doğrulanır ve devre dışı bırakılır. Bu satırı kaldırın.
Dış kayıtta bir profil eksikse ağ geçidi `AI_CONFIGURATION_ERROR` ve `PROFILE_NOT_CONFIGURED` döndürür.
Yönlendirme kararı, [4I kıyas ve kabul ölçümlerinin](BILGIN-4I-KIYAS-VE-KABUL-CERCEVESI.md) yerini tutmaz.

Aşama 4I-C (29.11.2026) kurumsal DOCX belgesini **model çağırmadan**, belirlenimci olarak üretir; rapor başına model
çağrısı yalnızca yazımdır (1). İlk planda öngörülen `report.review` profili ile bağımsız denetçi ve kanıt yeniden
sıralama rolleri eski 4I-C (otomatik doğrulama ve onarım) ile birlikte iptal edildi; eklenmeyecektir. Gömme ve yeniden
sıralama çağrıları rapor üretimine girmez (bkz. [4I Yol Haritası](BILGIN-4I-UYGULAMA-YOL-HARITASI.md)).

Varsayılan eşleme `src/server/ai/defaultModelRegistry.js` dosyasındadır. Depoda
ayrıca **mevcut kurum içi sunucu kataloğunun operasyonel anlık görüntüsü**
`config/ai-model-registry.onprem.json` olarak tutulur. Üretimde bu dosyanın
dağıtılmış kopyası mutlak bir yolda tutulur ve
`MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` o dosyayı gösterir. Böylece model adı,
yetenek, bağlam boyutu ya da profil tercihi değiştiğinde uygulama iş kodu
değişmez; JSON güncellenir ve Rota yeniden başlatılır.

### 18.12.2026 kurum içi model kataloğu

| Kullanım | Profiller | Model | Bağlam (belirteç) |
| --- | --- | --- | ---: |
| Standart Bilgin, Hızlı rapor | `chat.fast`, `chat.general`, `chat.tools`, `report.writer.fast` | `Nemotron-3.5-Super-VL-120B-A12B-NVFP4` | 114688 |
| Derin düşünme, Dengeli rapor | `chat.reasoning`, `chat.tools.reasoning`, `report.writer.balanced` | `Qwen4-35B-A3B` | 262144 |
| Güçlü rapor | `report.writer` | `DeepSeek-V4.1-Flash-1214` | 524288 |

Katalog ekranındaki 112K ve 256K değerleri 1024 tabanıyla çevrildi. DeepSeek için ekrandaki 524K
önceki kayıtla aynı 524288 belirteç olarak yorumlandı. Üç modelde araç ve görsel girdi simgeleri var.
Yalnızca Qwen4 ve DeepSeek için düşünme simgesi görünüyor. Qwen3-Next ve Gemma katalogda kalır.
Önceki görüntülerde de görünmeyen `Qwen3.8-27B` ve `Qwen3.6-35B-A3B` rapor adayı değildir.

Üretime almadan önce bu üç kimliği kurum içi `GET /models` yanıtıyla karşılaştırın. Dış kayıt kullanılıyorsa
dağıtılan JSON kopyasını da güncelleyin ve Rota’yı yeniden başlatın. Stüdyo açıkken önceden yüklenmiş
sekmeleri yenileyin. Proje kodu başka bir proje adıyla çakıştığında eski sekmede ilgili grafik dönüşümü
yenileme yapılana kadar kapalıdır. [Rapor mimarisi §9](BILGIN-4I-YONETICI-RAPORU-MIMARISI.md) kıyas durumunu açıklar.

`vision` için `Qwen3-VL-8B-Instruct`, `embedding` için `intfloat/multilingual-e5-large`, `speech.stt` için
`whisper-large-v3`, `speech.tts.fast` ve `speech.tts.quality` için sırasıyla `tts-1` ve `tts-1-hd` kullanılır.

`image.generation` profili `FLUX.2-dev` modeline bağlıdır. Platformun görsel
düzenleme desteği bu kayda yeni bir yetenek veya profil eklemez. `rerank`
profili 32K (32768 belirteç) bağlamlı `Qwen3-Reranker-8B` modelini kullanır;
8K (8192 belirteç) bağlamlı `bge-reranker-v2-m3` de seçilebilir model olarak
katalogda kalır. Güncel platform kataloğunda bulunmayan veya kaldırılacağı
bildirilen modeller etkin kayda ve profil eşlemelerine alınmaz.

Kısaltılmış örnek:

```json
{
  "version": 1,
  "models": [
    { "id": "Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "provider": "onprem", "capabilities": ["chat", "tools", "vision"], "contextTokens": 114688, "enabled": true },
    { "id": "Qwen4-35B-A3B", "provider": "onprem", "capabilities": ["chat", "tools", "reasoning", "vision"], "contextTokens": 262144, "enabled": true },
    { "id": "Qwen3-VL-8B-Instruct", "provider": "onprem", "capabilities": ["chat", "vision"], "contextTokens": 32768, "enabled": true }
  ],
  "profiles": {
    "chat.fast": { "model": "Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "maxOutputTokens": 512 },
    "chat.reasoning": { "model": "Qwen4-35B-A3B", "maxOutputTokens": 2048, "timeoutMs": 180000 },
    "vision": { "model": "Qwen3-VL-8B-Instruct", "maxOutputTokens": 1024 }
  }
}
```

Depodaki JSON bir **referans ve dağıtım kaynağıdır**; çalışma zamanı yine yalnız
`MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` ile verilen mutlak yolu okur. Gerçek
sunucu kataloğu değiştiğinde önce bu dosya ve varsayılan kayıt birlikte
güncellenmelidir; böylece sonraki geliştirme oturumları hangi modellerin kurum
içinde mevcut olduğunu ve hangi profillerin seçildiğini doğrudan depodan
görebilir.

Doğrulama kuralları:

- Belge, model ve profil nesnelerinde yalnızca tanınan alanlar bulunabilir
  (belge: `version`, `models`, `profiles`; model: `id`, `provider`,
  `capabilities`, `contextTokens`, `maxConcurrency`, `enabled`,
  `preprocessing`, `reportedModels`; profil: `model`, `enabled`, `maxOutputTokens`, `timeoutMs`). `maxConcurreny` gibi bir yazım
  hatası sessizce yok sayılmaz; kayıt reddedilir, çünkü aksi hâlde güvenlik
  sınırı fark edilmeden kalkardı.
- `version` yalnızca `1`; en fazla 200 model; model kimlikleri benzersiz.
- `provider` yalnızca `onprem` (varsayılan). `capabilities` bilinen
  yeteneklerden en az biri.
- `contextTokens` boş ya da pozitif tam sayı; `maxConcurrency` boş ya da
  1–1000 (model başına eşzamanlı istek üst sınırı, §6); `enabled` boolean.
- `preprocessing` yalnızca `embedding` yeteneği taşıyan modelde bulunabilir:
  `{ "id": "e5-query-passage", "queryPrefix": "query: ", "documentPrefix": "passage: ", "truncateTokens": 512 }`
  (kapalı alan kümesi; `id` küçük harf/rakam/`.:-` belirteci; önekler en çok
  200 karakter ve kırpılmaz; önek varsa `id` `none` olamaz, önek yoksa `none`
  olmalıdır; `truncateTokens` pozitif tam sayı ve modelin `contextTokens`
  değerini aşamaz). Alan **yoksa** ön işleme yoktur; yazılmış `null` ya da
  geçersiz değer kayıt hatasıdır. Önek ağ geçidinde, gömmenin amacına
  (sorgu/belge) göre eklenir ve belirteç gömme uzayının kimliğine girer.
  `truncateTokens` varsa uç, önekli girdiyi özel belirteçleri koruyarak N
  belirtece sınırlar (yalnızca `truncate_prompt_tokens`; `truncation_side`
  gönderilmez, E5 belirteçleyicisinin varsayılan sağ yönü kullanılır; vLLM
  0.31.0); yoksa aşan girdiyi uç reddeder (bkz. YAPAY-ZEKA-ANLAMSAL-KATMAN.md
  §7.2). Kurum içi kayıtta `intfloat/multilingual-e5-large` E5'in belgelenmiş
  öneklerini ve 512 belirteçlik pencereyi taşır.
- `reportedModels` (isteğe bağlı) yalnızca gömme, yeniden sıralama ya da konuşma
  modelinde: uçun yanıtta bildirebileceği öteki adlar (vLLM her zaman ilk
  `--served-model-name` değerini bildirir). 1–8 tekil ad, joker yok; modelin
  kendi kimliği ya da kayıttaki başka bir modelin kimliği/adı olamaz.
  Bildirilen model ne kimlik ne bu adlardan biriyse yanıt `MODEL_MISMATCH` ile
  reddedilir.
- Profil kayıttaki **etkin** bir modele bağlanmalı ve profilin gerektirdiği
  yetenekleri taşımalıdır. `maxOutputTokens` 1–131072 ve bağlıysa modelin
  `contextTokens` değerinden büyük olamaz (etkin profil için); `timeoutMs`
  1000–600000 (profilin istek süre sınırı; yoksa genel sınır).
- Aynı nesnede yinelenen alan adı reddedilir: `JSON.parse` yalnızca son değeri
  tuttuğu için bir birleştirme hatası önceki bir sınırı ya da profil eşlemesini
  sessizce değiştirebilirdi.
- Sorunlar birlikte, belge yoluyla bildirilir; değerler yansıtılmaz.

Yükleme: dosya mutlak bir yol olmalı ve `.json` ile bitmelidir (UNC ve Windows
yolları desteklenir), en fazla 256 KiB olabilir (sınır **okunan baytlara**
uygulanır; denetim ile okuma arasında büyüyen dosya da reddedilir), UTF-8 BOM
kabul edilir, **5 sn süre sınırıyla** ve tek uçuş olarak okunur, süreç başına
bir kez yüklenir (değişiklik yeniden başlatmayla geçerli olur). Süre dolduğunda
çağıran serbest kalır ama iptal edilemeyen açma/okuma sistem çağrısı gerçekten
bitene kadar yeni okuma başlatılmaz: erişilemeyen bir paylaşımda takılı
işlemler iş parçacığı havuzunda birikmez. Bozuk ya da okunamayan dosya
sessizce varsayılana DÜŞMEZ: istekler `AI_CONFIGURATION_ERROR`
(`MODEL_REGISTRY_INVALID`) alır, Sistem Yönetimi sorunları gösterir ve dosya
30 sn sonra yeniden denenir.

---

## 6. Eşzamanlılık ve geri basınç

Kapasite denetimi (`admissionController.js`) dört sınırı birlikte uygular:

| Sınır | Ortam değişkeni | Varsayılan | Aralık |
| --- | --- | --- | --- |
| Küresel etkin istek | `MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS` | 8 | 1–256 |
| Küresel sıra | `MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS` | 32 | 0–1024 |
| Kullanıcı başına etkin | `MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER` | 2 | 1–32 |
| Kullanıcı başına sıra | `MERGEN_ROTA_AI_MAX_QUEUED_PER_USER` | 2 | 0–64 |
| Sırada bekleme süresi | `MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS` | 20000 | 100–120000 |

Model başına üst sınır isteğe bağlıdır ve model kaydındaki `maxConcurrency`
alanıyla verilir. Kullanıcı sınırları küresel sınırı aşamaz.

Davranış:

- Kapasite varsa istek hemen başlar. Yoksa **sınırlı** FIFO sıraya girer.
- Kullanıcının sırası ya da küresel sıra doluysa istek bekletilmez:
  `AI_BUSY` (503, `Retry-After: 2`) hemen döner.
- Sırada süre dolarsa `AI_QUEUE_TIMEOUT` (503, `Retry-After: 2`).
- Kendi sınırına takılmış bir kullanıcının ya da modelin bekleyeni, arkasındaki
  uygun bekleyenleri engellemez; her serbest bırakma sırayı yeniden tarar.
- İstemci bağlantıyı keserse sıradaki istek sıradan çıkar.
- Kapasite kirası başarı, hata, süre aşımı ve iptal dâhil **her yolda** bir kez
  bırakılır.
- Kişisel anahtar doğrulaması aynı kullanıcı ve küresel sınırlara tabidir ama
  model sayacına **girmez**: kayıttaki hiçbir model kimliği (ör. adı
  `provider:models` olan sınırlı bir model) doğrulama işiyle aynı sayacı
  paylaşamaz.
- Reddedilen ya da sırada süresi dolan istek neyin dolduğunu `details.saturation`
  ile bildirir: `global`, `model` ya da `directory` (kira öncesi rehber
  denetiminin sırası, §1) paylaşılan kapasitedir, `user` yalnızca o
  kullanıcının kendi etkin sınırıdır. Sistem Yönetimi yalnızca paylaşılan
  kapasitenin dolmasını uyarı sayar; kullanıcının kendi sınırı hizmet hatası
  olarak da sayılmaz (§9). Kişisel anahtar doğrulamasının kapasite reddi ve
  sıra beklemesi sohbet isteğiyle aynı biçimde izlenir.

Sınırlar **süreç başınadır**; birden çok uygulama örneğinde toplam kapasite örnek
sayısıyla çarpılır. Sınırı değiştirmek yeniden başlatma gerektirir: süren
isteklerin kiraları unutulup kapasite aşılamaz.

---

## 7. Süre sınırları, iptal ve yeniden deneme

- Her sağlayıcı çağrısı tek bir `AbortSignal` ile yürür; sinyal hem süre
  dolmasını hem istemcinin iptalini taşır ve hangisinin **önce** olduğu korunur
  (`AI_TIMEOUT` ile `AI_CANCELLED` ayrı kodlardır).
- İstek süre sınırı `MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS` (varsayılan 90000,
  1000–600000) ya da profilin `timeoutMs` değeridir. Sıra beklemesi bu süreye
  dâhil değildir; kendi sınırı vardır (§6).
- Süre sınırının altında her sağlayıcı çağrısı bir **ilerleme** sınırıyla
  yürür: ilk anlamlı akış olayı `MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS`
  (60000), sonraki olaylar arası `MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS`
  (45000) içinde gelmelidir (100–600000). SSE yorum satırları ilerleme değildir;
  hiç ilerlemeyen akış `AI_TIMEOUT` (`PROVIDER_STALLED`) ile kesilir (§18.3).
- İstemci bağlantıyı keserse (`request.signal`) sağlayıcıya giden istek de
  kesilir, kapasite hemen bırakılır ve yanıt `AI_CANCELLED` (499) olur.
- Süre dolduktan ya da iptalden sonra gelen yanıt **uygulanmaz**.
- Zamanlayıcılar ve dinleyiciler her yolda temizlenir.
- Tarayıcıdaki süre sınırı sunucunun GERÇEK bütçesinden uzundur: sonucu her
  zaman sunucu belirler. Bütçeler sunucudan gelir ve kira öncesi rehber
  denetimini (5 sn) de kapsar: bağlantı sınaması için rehber denetimi + dosya
  kaydının okunması + sıra + `chat.fast` profilinin (yoksa genel) süre sınırı
  (`probe.budgetMs`); doğrulama için rehber denetimi + sıra + doğrulama süresi
  (`timeouts.validationBudgetMs`).
- Anahtar durumunu okuma, kaydetme ve kaldırma sunucuda tek bir 15 sn süre
  sınırı altında çalışır (SQL, gövde okuması ve model kaydı dâhil) ve
  istemcinin iptalini izler; tarayıcı 20 sn bekler. Gövdeyi yavaşça gönderen
  istemci okumayı süre sınırının ötesinde tutamaz. İptal ve süre dolması
  yalnızca kalıcı değişikliğin başlangıcına (commit ya da silme deyimi) kadar
  etkilidir: ondan önce vazgeçilen kayıt geri alınır (bırakılmış bir istek
  sonradan gelen yeniden denemeyi ezemez), ondan sonra ise değişikliğin GERÇEK
  sonucu beklenir ve bildirilir; uygulanmış bir kayıt hata olarak bildirilmez.
  Değişiklikten sonra G/Ç yapılmaz (sınama bilgisi önceden hazırlanır). Silme,
  silmeden sonraki güncel satırı aynı gidiş-dönüşte okur: araya giren yeni
  anahtar `CONFLICT` olarak bildirilir, "anahtar yok" yanıtıyla gizlenmez.
  Sonuç belirsiz kalırsa (tarayıcı süre aşımı, ağ kesintisi, beklenen biçimi
  taşımayan 2xx yanıtı ya da sunucunun `CREDENTIAL_OPERATION_TIMEOUT` süre
  aşımı) kayıt/kaldırma sonucu tahmin edilmez; güncel durum yeniden okunur ve
  belirsizlik gerçek nedeniyle söylenir. O okuma da başarısızsa kart durumu
  çözülmemiş (yeniden denenebilir hata) gösterir.
- Uç, gövde gönderilirken bağlantısı kesilen isteği iç hata değil
  `AI_REQUEST_INVALID` (`BODY_INTERRUPTED`) olarak bildirir.
- Sağlayıcının belirteçleyicisi bilinmediği için istem uzunluğu **tahmin
  edilmez** ve kabul/ret ya da bağlam ayırma kararı tahminle verilmez
  (karakter/belirteç oranı dile ve içeriğe göre her iki yönde de sapar).
  Bağlama sığmayan istemi sağlayıcı kendi belirteçleyicisiyle reddeder
  (`AI_REQUEST_INVALID`); iletiler sayı ve uzunlukla sınırlıdır (§10).
- Çıktı sınırı yalnızca KESİN değerlerle daraltılır: çağıranın değeri, profil
  sınırı, modelin `contextTokens` değeri ve genel üst sınır (131072). Çağıran
  da profil de sınır vermediyse 1024 kullanılır: istek hiçbir zaman sınırsız
  gitmez ve sağlayıcının (bağlamın tamamına varabilen) varsayılanı genel üst
  sınırı aşamaz.

**Yeniden deneme bilinçli olarak dardır.** Yalnızca isteğin sağlayıcıya HİÇ
ulaşmadığı bağlantı hataları (`ECONNREFUSED`, `UND_ERR_CONNECT_TIMEOUT`,
`EAI_AGAIN`, `ENOTFOUND`, `ENETUNREACH`, `EHOSTUNREACH`, `ENETDOWN`,
`EHOSTDOWN`, `EADDRNOTAVAIL`) bir kez, 200–600 ms titreşimli beklemeden sonra
ve kalan süre bekleme + 1 sn'yi karşılıyorsa yinelenir. Bağlantı kurulduktan
sonra da oluşabilen belirsiz hatalar (`ECONNRESET`, `ETIMEDOUT`) yinelenmez. Geçersiz anahtar, yetki, oran sınırı,
istek doğrulama hatası, süre aşımı ve iptal **yinelenmez**. Kural sohbet
tamamlamada da kişisel anahtar doğrulamasındaki `GET /models` çağrısında da
aynıdır. Yineleme, ikinci deneme gerçekten başlarken kaydedilir ve sayılır
(sohbet ve doğrulama için aynı sayaç): bekleme sırasında iptal edilen istek
yinelenmiş sayılmaz.

---

## 8. Hata sınıflandırması

Sağlayıcının ham hatası arayüze taşınmaz; her sonuç kararlı bir koda indirgenir.
Hata gövdesi var olan sözleşmeyi izler: `{ error: { code, message, details } }`.
"Hizmet hatası" sütunu sonucun hizmet sağlığını mı yoksa kullanıcı/istemci
kararını mı anlattığını söyler; `ai.request` ve `ai.credential.validate`
işlemlerinin hata oranı yalnızca hizmet hatalarını sayar. Katalog varsayılanı
kaynağa göre düzeltilir: **kişisel** anahtarın oran sınırı (`AI_RATE_LIMITED`)
ve kullanıcının kendi etkin/sıra sınırına takılan `AI_BUSY`/`AI_QUEUE_TIMEOUT`
hizmet hatası sayılmaz; reddedilen **kurumsal** anahtar (`AI_KEY_INVALID`,
`AI_UNAUTHORIZED`) ise kişisel anahtarı olmayan herkesi etkilediği için hizmet
hatasıdır. `ai.provider.*` işlemleri ise sağlayıcının reddettiği
her çağrıyı (kişisel anahtarın 401'i dâhil) başarısız sayar; paylaşılan sağlık
izi bundan ayrıdır.

| Kod | HTTP | Yinelenebilir | Hizmet hatası | Anlamı |
| --- | --- | --- | --- | --- |
| `AI_DISABLED` | 503 | Hayır | Hayır | Özellik bu kurulumda kapalı |
| `AI_KEY_MISSING` | 409 | Hayır | Hayır | Kullanılabilir anahtar yok |
| `AI_KEY_INVALID` | 422 | Hayır | Hayır | Anahtar reddedildi (401) ya da kayıt okunamadı |
| `AI_UNAUTHORIZED` | 403 | Hayır | Hayır | Anahtarın bu yeteneğe yetkisi yok (403) |
| `AI_RATE_LIMITED` | 429 | Evet | Evet | Sağlayıcının oran sınırı; `Retry-After` iletilir |
| `AI_BUSY` | 503 | Evet | Evet | Kapasite ve sıra dolu |
| `AI_QUEUE_TIMEOUT` | 503 | Evet | Evet | Sırada beklerken süre doldu |
| `AI_TIMEOUT` | 504 | Evet | Evet | Sağlayıcı süre sınırında yanıt vermedi (408/504 dâhil) |
| `AI_CANCELLED` | 499 | Hayır | Hayır | İstemci iptal etti |
| `AI_PROVIDER_UNAVAILABLE` | 502 | Evet | Evet | Uca ulaşılamadı ya da 5xx |
| `AI_PROVIDER_RESPONSE_INVALID` | 502 | Hayır | Evet | Bozuk, eksik ya da 1 MiB'ı aşan yanıt |
| `AI_REQUEST_INVALID` | 400 | Hayır | Hayır | Geçersiz istek ya da gövde |
| `AI_CONFIGURATION_ERROR` | 503 | Hayır | Evet | Yapılandırma, model kaydı, 404 ya da yönlendirme; sabit deneme isteğinin sağlayıcıca reddi (400/413/422, `PROVIDER_REJECTED_FIXED_REQUEST`) |
| `AI_INTERNAL_ERROR` | 500 | Hayır | Evet | Beklenmeyen hata |

---

## 9. Gözlemlenebilirlik ve sağlık

Alt sistem ayrı bir günlük evreni açmaz; var olan telemetri kaydedicisini,
yapılandırılmış günlüğü ve kanonik temizleyiciyi kullanır.

- **İşlem adları:** `ai.api.credential.status`, `ai.api.credential.save`,
  `ai.api.credential.delete`, `ai.api.credential.validate`, `ai.api.probe`
  (uçlar); `ai.request` (sıra dâhil uçtan uca), `ai.queue.wait`,
  `ai.provider.chat`, `ai.provider.models`, `ai.provider.embeddings`,
  `ai.provider.rerank`, `ai.provider.transcription`, `ai.credential.validate`, `ai.semantic.retrieve`
  (anlamsal aday keşfi; içeriksiz). Adlar
  `api.` ile başlamaz: yavaş model yanıtları olağan uç gecikmesi uyarılarını
  (API P95) kirletmez.
- **Anlık ölçümler:** etkin ve sıradaki yapay zekâ isteği (`ai.active_requests`,
  `ai.queued_requests`) telemetri turunun ritminde (dakikada bir) yazılır:
  değer, son turdan bu yana her kapasite değişimiyle (kabul, bırakma, sıraya
  girme) biriken **zaman ağırlıklı ortalamadır**. Hiçbir istek yokken sıfır
  yazılır, yapay zekâ kapalıyken yazılmaz. Yalnızca olay anlarında örneklenseydi
  boşta geçen kovalar veri boşluğu bırakır ve ortalama olay anlarına göre
  çarpılırdı; yalnızca tur anındaki değer yazılsaydı iki tur arasında başlayıp
  biten yük hiç görünmezdi. Performans sekmesinde **Yapay zekâ yükü** grafiğinde
  **süreç başına ortalama** olarak gösterilir (kapasite sınırları da süreç
  başınadır); birden çok uygulama örneği ölçüm yazdıysa örnek sayısı yalnızca
  bilgi olarak yazılır: süreçler aralığın tamamında birlikte çalışmamış
  olabileceği için "örnek sayısı × ortalama" toplam yük diye sunulmaz.
- `ai.*` işlemleri kalıcı telemetriye yazılır ve **Performans** sekmesinin işlem
  dökümüne (ortalama gecikmeye göre ilk 25 işlem) girebilir; API P95 ve hata
  oranı uyarılarına katılmaz. Aşama 1'de yapay zekâya özgü otomatik uyarı yoktur.
- **Süreç özeti:** istek/başarı sayıları, sonuç kodları, anahtar kaynağına
  (`personal`/`default`/`missing`) ve profile göre dağılım, sağlayıcı gecikmesi
  ve sıra beklemesi yüzdelikleri, yineleme sayısı, son başarı/başarısızlık.
  Anahtar çözülemeden düşen istek (`AI_KEY_MISSING`, okunamayan kişisel anahtar)
  da kaynağıyla sayılır. Sağlayıcı gecikmesi tamamlanan **her** çağrıyı
  (süre aşımına uğrayan dâhil) kapsar; sıra beklemesi sırada süresi dolan
  istekleri de kapsar (`ai.queue.wait` bu istekler için başarısızdır).
- **Sağlayıcı sağlığı:** HTTP yanıtı alınan çağrı erişim sayılır; bağlantı,
  süre aşımı, bozuk yanıt, 5xx ve sağlayıcının bulunamayan uç/model ya da
  yönlendirme yanıtı (404/3xx, sohbet yolunda da) hatadır. Kaynak bilindiğinde
  sınıf açıkça belirlenir: **kurumsal** anahtarın 401/403 reddi ve oran sınırı
  herkesi etkilediği için hatadır; **kişisel** anahtarın 401/403/429 sonucu
  yalnızca o anahtarı anlatır, paylaşılan sağlığı düşürmez. İşlem ölçümü ise
  her HTTP çağrısının GERÇEK sonucunu anlatır: sağlayıcının reddettiği çağrı
  (kişisel anahtarın ya da doğrulamanın denetim anahtarının 401/403'ü,
  kurumsal anahtar yokken bağlantı testine dönen 401 dâhil) başarısız sayılır.
  Kurumsal anahtarın son reddi ayrıca tutulur: kişisel anahtarla yapılan
  başarılı bir çağrı onu gizlemez ve ret (401/403) yaşlanarak kalkmaz;
  yalnızca kurumsal anahtarın kabul edildiği bir çağrı temizler. Metin beklenen deneme isteğine
  metinsiz (`content: null`) yanıt ve `assistant` rolünde olmayan ileti (ör.
  isteği yankılayan bir vekil) geçersiz sağlayıcı yanıtıdır. Son sonuç milisaniye
  damgalarıyla değil tekdüze bir sıra sayacıyla belirlenir; hata da başarı gibi
  yalnızca 15 dakika taze sayılır.
- **Yapılandırılmış günlük:** hizmet hataları ve kurumsal anahtarın reddi
  (401/403) `component: AI` ile yazılır; kurumsal anahtarla yapılmış olsa da
  geçersiz istek (400/413/422) yazılmaz; bağlamda profil, model kimliği, anahtar
  kaynağı (`keySource`), deneme sayısı, sağlayıcı HTTP durumu ve ağ kodu
  bulunur. Yoğunluk, sıra süresi ve iptal tek tek yazılmaz, sayaçlarda izlenir.
  Kullanıcının kendi anahtarı ya da isteği kaynaklı sonuçlar hizmet sorunu
  sayılmaz.
- **Kaydedilmeyenler:** anahtarlar, `Authorization` başlığı, istemler, model
  yanıtları, görev/kullanıcı içeriği ve Sicil.
- Her telemetri kaydı kendi hatasını yutar: telemetri ne yapay zekâ isteğini ne
  olağan Rota akışını bozabilir.

### Sistem Yönetimi

- **Genel Durum** yeni bir **Yapay zekâ hizmeti** bileşeni gösterir. Sağlık
  hesabı **hiçbir ağ ya da dosya işlemi beklemez**: yapılandırma, kapasite ve son
  sağlayıcı temasları süreç belleğinden okunur; yanıt vermeyen bir uç sayfayı
  askıda bırakamaz. Durumlar: bilinçli olarak kapalıysa *Yapılandırılmamış*;
  etkinleştirme değeri geçersizse (ör. `tru`), yapılandırma ya da model kaydı
  hatalıysa, kişisel anahtar saklama açıkken kişisel anahtar tablosu (0016)
  kurulmamışsa (kurumsal anahtar istekleri yürütebilse de: kullanıcılar anahtar
  ekleyemez), son 5 dakikada kira öncesi rehber denetiminin (SQL) sınırlı kapısı
  dolduysa (yapay zekâ kapasite sayaçlarından ayrı bildirilir), son 5 dakikada
  **paylaşılan** kapasite nedeniyle istek geri çevrildiyse ya da sırada süresi
  dolduysa, sıra %80 dolduysa ("henüz geri çevrilen istek yok"), kurumsal anahtar
  reddedildiyse ve o zamandan beri kabul edilmediyse (oran sınırı yalnızca 15
  dakika taze sayılır), son 15 dakikadaki son sağlayıcı sonucu başarısızsa
  (bayat hata uyarı olarak kalmaz), son 15 dakikada sağlayıcıya ulaşmadan düşen
  bir hizmet hatası (rehber sorgusu, anahtar tablosu, iç hata) olduysa ve ondan
  sonra başarılı istek gelmediyse ya da `chat.fast` profili çıkarılmış/kapatılmışsa
  (Aşama 1'in tek yürütme yolu çalışmaz) *Dikkat*; yapılandırılmış dosya kaydı
  henüz okunmadıysa ya da kişisel anahtar saklama açıkken tablo son 15 dakikada
  doğrulanmadıysa (eski bir olumlu gözlem kanıt sayılmaz) *Bilinmiyor*; son 15
  dakikada başarılı temas varsa *Sağlıklı*; aksi hâlde *Bilinmiyor*. Tek
  kullanıcının kendi sınırına takılması uyarı değildir; telemetride ayrıca
  izlenir. Yapay zekâ isteğe bağlı bir yetenek olduğundan hiçbir zaman *Kritik*
  bildirilmez ve boştayken *Bilinmiyor* durumu genel başlığı düşürmez (bileşen
  listede görünür kalır; uyarısı genel duruma yansır).
  Ayrıntı çekmecesi etkin/sıradaki istekleri, sınırları, geri çevrilen ve süresi
  dolan istekleri, sağlayıcı P95 gecikmesini ve anahtar kaynağı dağılımını
  gösterir. Bileşenin "son başarılı işlem" anı uçtan uca başarılı yapay zekâ
  isteğinin anıdır; sağlayıcıya erişim anı (reddedilen çağrı dâhil) ayrıntıda
  ayrıca durur.
- **Entegrasyonlar** yeni bir **Yapay zekâ sağlayıcısı** kartı gösterir.
  **Bağlantıyı Test Et** yıkıcı değildir: model üretmeyen `GET /models`
  çağrısıdır; kurumsal anahtar tanımlıysa o kullanılır, hata yanıtının HTTP
  durumu dışında hiçbir şeyi okunmaz ve 2xx gövdesinin boş olmayan bir model
  listesi olduğu doğrulanır. Testin **tamamı** (sağlayıcı çağrıları, kayıt
  okuması, şema denetimi) tek bir 6 sn süre sınırı altındadır ve bildirilen
  süre kurulum doğrulamasını da kapsar. Yönetici sayfadan ayrılırsa test iptal
  edilir; iptal sonuç olarak yazılmaz ve süreç içi kilit hemen bırakılır. İstek
  yalnızca aynı kaynaktan kabul edilir (§2).
  Test PAYLAŞILAN yolu sınadığından reddedilen kurumsal anahtar, 404/3xx ya da
  geçersiz istek sağlık hatası olarak kaydedilir; kart önceki başarıya rağmen
  *Dikkat* gösterir. Kurumsal anahtarla alınan liste, ancak uç rastgele bir
  denetim anahtarını 401/403 ile reddediyorsa anahtarın kanıtıdır; denetim
  anahtarı da listeyi alıyorsa ya da denetim isteğine başka bir yanıt dönüyorsa
  test `DEFAULT_KEY_UNVERIFIED` ile başarısız olur ve sağlıklı temas yazılmaz.
  Denetim isteği kendi gecikmesi ve HTTP sonucuyla ayrıca ölçülür. Kurumsal
  anahtar tanımlı değilse anahtarsız isteğe dönen 401 ucun erişilebilir olduğunu
  gösterir (`AUTHENTICATION_REQUIRED`); 403 ise bir erişim ya da ağ politikası
  reddi olabileceği için başarı sayılmaz (`ACCESS_FORBIDDEN`). Kurumsal anahtar
  kabul edilip `chat.fast` modeli uçta bulunmazsa anahtarın eski reddi temizlenir
  ve sağlık izi asıl sorunu (yapılandırma) gösterir. Son bağlantı testi, ondan
  sonra başarılı bir test olmadan başarısız olduysa kart 15 dakika boyunca
  sağlıklı ya da bilinmiyor görünmez; kartın gecikme alanı son testin süresidir.
  Uca
  ulaşıldıktan sonra kalan yapılandırma sorunları (`CONFIGURATION_INVALID`),
  model kaydı, `chat.fast` profilinin kullanılabilirliği
  (`PROBE_PROFILE_UNAVAILABLE`), profilin modelinin uçtaki listede bulunması
  (`PROBE_MODEL_MISSING`, sağlık hatasıdır) ve kişisel anahtar saklama açıksa
  anahtar tablosunun kurulu olduğu doğrulanır. Tanımlı ama biçimi geçersiz
  kurumsal anahtar "anahtar yok" sayılıp anahtarsız sınanmaz; test
  `DEFAULT_KEY_INVALID` ile başarısız olur. Sağlayıcı beklenirken yönetim
  eyleminin SQL kilidi ve işlemi **tutulmaz** (süreç içi tekillik yeterlidir).
- Yanıtlar adres, yol ya da anahtar taşımaz; yapılandırma yalnızca
  "Yapılandırılmış / Yapılandırılmamış" ve eksik ayarların **adlarıyla**
  bildirilir.

---

## 10. Uçlar

Hepsi Node çalışma zamanında, önbelleksiz çalışır (oturum, yetki ve veritabanı
hataları dâhil her yanıt `Cache-Control: no-store` taşır) ve kimliği yalnızca
güvenilir oturumdan alır. Durum değiştiren istekler yalnızca aynı kaynaktan
kabul edilir (§2).

| Uç | Yöntem | İşlev |
| --- | --- | --- |
| `/api/mergen-rota/ai/credential` | `GET` | Kullanıcının yapay zekâ erişim durumu |
| `/api/mergen-rota/ai/credential` | `PUT` | Kişisel anahtarı kaydeder/değiştirir (`{ "apiKey": "…" }`, en fazla 8 KiB) |
| `/api/mergen-rota/ai/credential` | `DELETE` | Kişisel anahtarı kaldırır |
| `/api/mergen-rota/ai/credential/validation` | `POST` | Kişisel anahtarın açık doğrulaması |
| `/api/mergen-rota/ai/probe` | `POST` | Aşama 1 bağlantı sınaması |
| `/api/mergen-rota/ai/assistant…` | — | Rota AI uçları (Aşama 2): bkz. [§18.2](#182-uçlar) |

**Bağlantı sınaması** alt sistemin bütün zincirini (güvenilir Sicil → kimlik
bilgisi → profil → kapasite → süre sınırı → sağlayıcı → telemetri) tek, küçük
bir istekle kanıtlar. İstem **sabittir**, kullanıcı içeriği modele gönderilmez;
uç bir sohbet ucuna dönüşemez. `chat.fast` profili ve en fazla 64 çıktı
belirteci kullanılır; yanıtta kısaltılmış metin, profil, yanıtı **gerçekten
üreten** model (`model`: yalnızca sağlayıcının yanıtta bildirdiği model;
bildirmediyse `null` kalır, yapılandırılan model onun yerine yazılmaz),
yapılandırılan model (`configuredModel`, her zaman), anahtar kaynağı, süre ve
sıra beklemesi döner. Ayarlar kartı yanıtlayan model bilinmiyorsa "Sağlayıcı
bildirmedi" yazar; bilinmiyorsa ya da yapılandırılandan farklıysa
yapılandırılan modeli ayrıca gösterir. Metinsiz yanıt geçersiz sağlayıcı
yanıtıdır.

Durum yanıtı (`GET /credential`) sınamanın kullanılabilirliğini ve sunucu
bütçesini de taşır (`probe: { available, reason, timeoutMs, budgetMs }`):
`chat.fast` yapılandırılmamış, kapalı ya da sohbet yeteneği taşımıyorsa veya
kayıt okunamıyorsa deneme düğmesi kapalıdır ve neden yazılır. Sağlık görünümü
ve bağlantı testi aynı kuralı kullanır. Sabit istemin modelin bağlamına sığıp
sığmadığı tahmin edilmez (belirteç sayısı modelin belirteçleyicisine ve sohbet
şablonuna bağlıdır): çıktı sınırı bağlam penceresine göre daraltılır, sığmayan
sabit istemi sağlayıcı reddeder ve bu ret yapılandırma hatası olarak bildirilir.

---

## 11. Ayarlar ekranı

**Ayarlar → Yapay zekâ** bölümündeki **Yapay zekâ erişimi**:

- Başlıktaki çip hangi anahtarın kullanılacağını söyler: *Kişisel anahtar*,
  *Kurumsal anahtar*, *Anahtar gerekli*, *Yapılandırılmadı* ya da *Kapalı*.
- Kayıtlı anahtar yalnızca `••••` + son dört karakterle, kayıt tarihiyle ve son
  doğrulama sonucuyla gösterilir. **Doğrula**, **Değiştir** ve **Kaldır**
  eylemleri vardır; kaldırma satır içi onay ister ve sonucunu (kurumsal anahtara
  dönüş ya da yapay zekânın kullanılamaması) açıkça yazar. İsteklerin kurumsal
  anahtarla çalışacağı yalnızca yapılandırma kullanılabilir, kurumsal anahtar
  tanımlı ve model kaydı/sınama profili kullanılabilirse vaat edilir; kayıt
  kullanılamıyorsa yalnızca kurumsal anahtarın seçileceği ve yapılandırmanın
  şu anda kullanılamadığı yazılır. Düzenleme sürerken kaldırma sunulmaz; yeni anahtar kaydedilince
  açık kalan kaldırma onayı kapanır (eski onay yeni anahtarı silemez).
- Kayıtlı anahtar okunamıyorsa (ana anahtar değişti) ya da kişisel anahtar
  kullanımı yapılandırmayla kapatıldıysa bu durum nedeniyle birlikte açıkça
  yazılır; doğrulama sunulmaz. Saklama yapılandırılmış ama tablo (0016)
  kurulmamışsa bu, bilinçli kapatma gibi değil eksik veritabanı göçü olarak
  anlatılır (`personalKeysConfigured` + `schemaReady: false`). Özellik kapalıyken kaldırma onayı anahtar
  eklemeyi bir çıkış yolu olarak göstermez.
- **Doğrula** yalnızca KAYITLI anahtarı sınar; yeni anahtar taslağı yazılırken
  sunulmaz. Güncel anahtarın yeni doğrulama sonucu, önceki (tamamlanmış) deneme
  sonucunun yerini alır.
- Satır içi denetimler (anahtar formu, kaldırma onayı) kapanınca ya da işlem
  bitince odak onları açan düğmeye (yoksa karta) döner.
- Kaldırma başka oturumda değiştirilen anahtar nedeniyle çakışırsa (`CONFLICT`)
  güncel durum okunur ve önceki anahtarın deneme sonucu kaldırılır.
- Anahtar alanı parola türündedir; otomatik doldurma kapatılır ve parola
  yöneticilerine alanı yok sayma işareti verilir. Taslak yalnızca bileşen
  belleğinde durur; kayıttan sonra silinir ve anahtar bir daha gösterilmez.
  Biçim hatası istek atılmadan gösterilir. Kayıt sürerken **Esc** formu
  kapatmaz; hata aynı formda, yazılan anahtar korunarak gösterilir.
- **Bağlantı denemesi** geçen süreyi sayar ve **İptal** ile kesilebilir;
  sonuç anahtar kaynağını, profili, yanıtı üreten modeli (yapılandırılandan
  farklıysa ikisini de) ve süreyi gösterir. Yerine yenisi başlatılan ya da
  iptal edilen denemenin geç gelen sonucu uygulanmaz; anahtar kaydedilince ya
  da kaldırılınca süren deneme de kesilir ve sonucu uygulanmaz; kart kapanınca
  süren deneme iptal edilir. `chat.fast` profili çözülemiyorsa deneme kapalıdır
  ve neden yazılır. Ekran okuyucu yalnızca sabit "Yanıt bekleniyor" metnini
  duyurur; her saniye değişen sayaç canlı bölgenin dışındadır.
- Hata iletilerinde istemci tarafı sonuçlar (süre aşımı, iptal, ağ) kendi
  Türkçe karşılığıyla, sunucunun özgül iletisi olduğu gibi, gövdesiz hata ise
  katalogdaki karşılığıyla gösterilir. Beklenen biçimi taşımayan 2xx yanıtı
  (ör. bir vekilin 200 dönen HTML sayfası) başarı sayılmaz: kart çökmez,
  yeniden denenebilir bir hata gösterir. Eylemleri yöneten alanlar (etkin
  kaynak, deneme durumu, anahtar künyesi, doğrulama sonucu, deneme sonucunun
  kaynağı/modeli/süresi/metni) eksik ya da tanınmayan değerdeyse yanıt reddedilir
  ve ilgili eylem kapalı kalır.
- Durum metinleri (başarı, hata, uyarı) açık ve koyu temada, yüksek karşıtlık
  dâhil, en az 4.5:1 karşıtlık veren kendi belirteçlerini kullanır.
- **Demo Kipinde** hiçbir istek atılmaz ve anahtar kaydedilmez. Kart açıkken
  Demo Kipine geçilirse kart sıfırlanır; süren durum okumaları, kayıt,
  kaldırma, doğrulama ve deneme istekleri kesilir (sunucu commit'ten önce iptal
  edilen kaydı geri alır) ve önceki kipte başlamış isteklerin geç gelen
  sonuçları uygulanmaz. Kart kapanınca (sayfadan ayrılma) da aynı istekler
  kesilir: terk edilmiş bir sayfanın kaydı sonradan uygulanmaz.
- Sonucu bilinmeyen kayıt/kaldırmadan sonra güncel durum okunur; bu okuma
  bitene kadar eylemler kapalı kalır ve okuma yalnızca kendisinden sonra yeni
  bir işlem başlamadıysa uygulanır. Doğrulama sırasında değişen anahtar ya da
  kaldırma çakışması durumu kartı yükleme ekranına düşürmeden yeniler;
  bildirim görünür kalır.

---

## 12. Yapılandırma

Bütün değişkenler **yalnızca sunucu tarafıdır**; hiçbiri `NEXT_PUBLIC_` ön eki
taşımaz. Geçersiz değer sessizce varsayılana çevrilmez: sorunlu ayarın adı
bildirilir ve yapay zekâ kullanılamaz sayılır (kapalı kalacak biçimde başarısız
olur). Değerler hiçbir tanı çıktısına taşınmaz.

| Değişken | Varsayılan | Anlamı |
| --- | --- | --- |
| `MERGEN_ROTA_AI_ENABLED` | `false` | Özelliği açar. Geçersiz değer (ör. `tru`) kapalı sayılır ama bilinçli kapatmadan ayrılır: Sistem Yönetimi yapılandırma hatası gösterir, istekler `AI_CONFIGURATION_ERROR` alır. Açık değilken (boş, `false` ya da geçersiz) üst çubuktaki Rota AI düğmesi, yardımcı paneli ve komut paletindeki "Rota AI’ye sor" girdisi gösterilmez; değer SQL’siz `/runtime.js` isteğinde sunucu ortamından okunur; kök sayfa statik, yardımcı kodu ve stilleri koşullu yüklenir (`next start` ile çalışan sunucuda `.env.local` değişikliği yeniden başlatmayla geçerli olur) |
| `MERGEN_ROTA_AI_BASE_URL` | — | OpenAI uyumlu ağ geçidinin taban adresi (genellikle `/v1` ile biter). HTTPS zorunlu; düz HTTP yalnız geri döngü adresinde ya da açık onayla. Adreste kullanıcı bilgisi, sorgu ya da parça bulunamaz |
| `MERGEN_ROTA_AI_ALLOW_INSECURE_HTTP` | `false` | Düz HTTP'ye açık onay; üretimde kapalı kalmalıdır |
| `MERGEN_ROTA_AI_DEFAULT_API_KEY` | boş | Kurumsal anahtar; yalnızca kişisel anahtarı olmayanlar için. Kişisel anahtarla aynı biçim kuralından geçer; yalnızca bütünüyle `<…>` yer tutucu olan değer reddedilir |
| `MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY` | boş | Kişisel anahtarları şifreleyen 32 baytlık ana anahtar (§4); yalnızca kurumsal anahtarla çalışan kurulumda boş kalır |
| `MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` | boş | İsteğe bağlı model kaydı JSON dosyası (§5) |
| `MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS` … `_QUEUE_TIMEOUT_MS` | bkz. §6 | Kapasite sınırları |
| `MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS` | `90000` | Sağlayıcı yanıtı süre sınırı (§7) |
| `MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS` | `60000` | İstekten ilk anlamlı akış olayına kadar izin verilen en uzun süre (§7); canlı tutma ilerleme sayılmaz |
| `MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS` | `45000` | İki anlamlı akış olayı arasındaki en uzun süre (§7) |
| `MERGEN_ROTA_AI_TOOLS_ENABLED` | `false` | Aşama 3 Rota verisi araçlarını açar (§19); 0018 ve araç profilleri de gerekir |

Özellik açıkken en az bir anahtar kaynağı (kurumsal anahtar ya da ana anahtar)
tanımlı olmalıdır. Kurumsal kök sertifika gerekiyorsa Node'a
`NODE_EXTRA_CA_CERTS` ile tanıtılır. Gerçek değerler yalnızca git tarafından yok
sayılan `.env.local` dosyasında ya da hizmet ortamında bulunur.

---

## 13. Veritabanı: 0016

> Rota AI konuşma geçmişi (0017) için bkz. [§18.7](#187-konuşma-geçmişi-ve-sicil-sahipliği) ve [§18.14](#1814-dağıtım); kanıt kaydı (0018) için bkz. [YAPAY-ZEKA-ALAN-ARACLARI.md §13](YAPAY-ZEKA-ALAN-ARACLARI.md#13-veritabanı-0018).

`database/MR_Upgrade_0016_Ai_User_Credentials.sql` tek bir tablo ekler:

| Sütun | Tür | Not |
| --- | --- | --- |
| `Sicil` | `int` | PK — Sicil başına en fazla bir kişisel anahtar |
| `EncryptionVersion` | `tinyint` | Şimdilik yalnızca `1` |
| `MasterKeyId` | `char(16)` | Ana anahtarın gizli olmayan kimliği |
| `Nonce` | `varbinary(12)` | 12 bayt; her kayıtta yenilenir ve **anahtar kimliğidir** (koşullu silme ve doğrulama yazımı) |
| `Ciphertext` | `varbinary(1024)` | 16–1024 bayt |
| `AuthTag` | `varbinary(16)` | 16 bayt |
| `KeyHint` | `varchar(4)` | Gösterim için son dört karakter |
| `CreatedAt`, `UpdatedAt` | `datetime2(7)` | UTC |
| `LastValidatedAt`, `LastValidationStatus` | `datetime2(7)`, `varchar(20)` | `VALID` / `REJECTED` / `FORBIDDEN` |
| `RowVersion` | `rowversion` | Satır sürümü; künye yazımıyla da ilerlediği için anahtar kimliği olarak kullanılmaz |

`MR_AiUserCredentials` tablosunda konuşma geçmişi, istem ya da yanıt **saklanmaz**.
0017 ile ileti metinlerinin saklanması için §18.7’ye bakın. Betik yinelenebilirdir,
veriye dokunmaz, `0015_assignment_coordination_and_presence` kaydı yoksa hata
verir ve `0016_ai_user_credentials` kaydını yazar. Tablo önceden (ör. elle)
oluşturulmuşsa sütunları (tür, uzunluk, boş olabilirlik; `IDENTITY` ya da
hesaplanan sütun olmamalı), uygulamanın dolduramayacağı fazladan zorunlu sütun
bulunmadığı, yalnızca `Sicil` üzerindeki ETKİN birincil anahtarı, beş doğrulama
kısıtının ve tarih varsayılanlarının yalnızca adları değil TANIMLARI (aynı
ifadelerle kurulan geçici bir tablonun sunucu normalleştirmesiyle
karşılaştırılarak) doğrulanır; uyumsuz tablo göç olarak işaretlenmez, betik
açıklayıcı bir hatayla durur. Uygulamanın şema denetimi (Sistem Yönetimi,
bağlantı testi) de yalnızca adı değil göç kaydını ve kullandığı sütunların
yapısını denetler: yarım ya da elle kurulmuş bir tablo "hazır" görünmez. Yeni kurulum aynı tabloyu
`MR_Create_Durable_Persistence.sql` ile kurar; geri alma betiği tabloyu düşürür.

**Göç uygulanmadan** açılan kurulumda uygulama çalışmaya devam eder: Ayarlar
kartı kişisel anahtar saklamanın kullanılamadığını söyler, kişisel anahtar
kaydı açıkça reddedilir (`SCHEMA_MISSING`) ve kurumsal anahtar çalışır.

### Dağıtım sırası

1. Veritabanının yedeğini alın.
2. `0015` uygulanmış bir veritabanında
   `database/MR_Upgrade_0016_Ai_User_Credentials.sql` betiğini çalıştırın.
3. Ana anahtarı üretin ve güvenli biçimde yedekleyin (§4).
4. `config/ai-model-registry.onprem.json` dosyasını sunucuda kalıcı bir mutlak
   yola kopyalayın ve `MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` değerini bu yola
   verin. Sunucu kataloğu değiştiğinde depodaki referans JSON'u da güncelleyin.
5. `.env.local` ya da hizmet ortamında §12'deki diğer değişkenleri ayarlayın;
   `MERGEN_ROTA_AI_ENABLED=true` en son açılır.
6. Uygulamayı yeniden başlatın (`npm run build` ve olağan başlatma).
7. **Sistem Yönetimi → Entegrasyonlar → Yapay zekâ sağlayıcısı → Bağlantıyı
   Test Et** ile uca ulaşıldığını doğrulayın.
8. §15'teki elle kabul listesini uygulayın.

Özelliği kapatmak için `MERGEN_ROTA_AI_ENABLED=false` yeterlidir; tablo ve
kayıtlı anahtarlar korunur.

---

## 14. Kalıcı kural: yapay zekâ ve veritabanı

Yapay zekâ sağlayıcısı **hiçbir zaman** SQL Server kimlik bilgisi almaz ve
serbest SQL çalıştırmaz. "SQL çalıştır" ya da "yapay zekânın ürettiği sorguyu
çalıştır" türünden genel bir yetenek yoktur ve eklenmeyecektir. Aşama 3'ün alan
araçları bu kurala uyar: model yalnızca kayıtlı salt okunur bir aracı ve şemaya
uyan bağımsız değişkenleri seçer; bütün SQL sabit, parametreli ve yetki
denetimlidir (`src/server/ai/tools/rota/rotaToolQueries.js`) ya da var olan yetki
denetimli okuma hizmetleridir (bkz. [YAPAY-ZEKA-ALAN-ARACLARI.md](YAPAY-ZEKA-ALAN-ARACLARI.md)). Kişisel anahtar tablosuna yalnızca depo modülü,
derleme anında sabit ve Sicil ile sınırlı sorgularla erişir.

---

## 15. Aşama 1 elle kabul listesi

Otomatik sınamalar gerçek bir modele bağlı değildir. Elle kabul için gerçek kurum
içi uç ya da depodaki yerel sahte ağ geçidi kullanılabilir:

```bash
# Normal yanıt veren sahte uç (düz HTTP yalnız geri döngü adresinde kabul edilir).
# Anahtarsız isteği reddeder, boş olmayan her anahtarı kabul eder: sohbet ve
# bağlantı sınaması bu uçla sınanabilir; anahtarı yalnızca başlığın varlığına
# bakarak kabul ettiği için doğrulama MODELS_ENDPOINT_UNAUTHENTICATED döner.
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099
# 20 sn geciken sahte uç (yavaş/takılı yapay zekâ senaryoları için)
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099 --delay-ms 20000
# Yalnızca belirtilen anahtarları kabul eden sahte uç: kişisel anahtar
# doğrulaması (VALID) ve geçersiz anahtar senaryosu için
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099 --valid-key <KURUMSAL_TEST_ANAHTARI> --valid-key <KISISEL_TEST_ANAHTARI>
# Model listesini herkese açan uç (doğrulamanın MODELS_ENDPOINT_UNAUTHENTICATED ve
# bağlantı testinin DEFAULT_KEY_UNVERIFIED senaryosu için)
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099 --public-models
```

Ardından `MERGEN_ROTA_AI_BASE_URL=http://127.0.0.1:8099/v1` kullanılır. Kapasite
senaryosu için sınırları küçültün (ör. `MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS=1`,
`MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS=0`, `MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER=1`,
`MERGEN_ROTA_AI_MAX_QUEUED_PER_USER=0`) ve uygulamayı yeniden başlatın.

1. **Gerçek Sistem** kipinde **Ayarlar → Yapay zekâ erişimi** kartını açın.
2. Kişisel anahtarın **tanımlı olmadığını** ve çipin kurumsal anahtar tanımlıysa
   *Kurumsal anahtar*, değilse *Anahtar gerekli* gösterdiğini görün.
3. **Anahtar ekle** ile kişisel anahtarı kaydedin.
4. Anahtarın bir daha gösterilmediğini, yalnızca `••••` + son dört karakterin
   göründüğünü doğrulayın; sayfayı yenileyip yeniden bakın.
5. **Doğrula** ile anahtarı sınayın; sonuç kalıcı olarak kartta görünür
   (sahte uçta `VALID` için anahtarı `--valid-key` ile tanıtın; boş olmayan her
   anahtarı kabul eden uç doğrulamada `MODELS_ENDPOINT_UNAUTHENTICATED` döner).
6. **Deneme isteği gönder** ile sınama yapın; sonuçta *Anahtar: Kişisel anahtar*
   yazdığını doğrulayın.
7. **Kaldır → Anahtarı kaldır** ile kişisel anahtarı silin.
8. Yeniden deneme isteği gönderin; kurumsal anahtar tanımlıysa sonuç
   *Kurumsal anahtar* yazar, değilse deneme düğmesi kapalıdır.
9. Uç tarafından reddedilecek bir kişisel anahtar kaydedin (sahte uçta
   `--valid-key` ile yalnızca kurumsal test anahtarını kabul ettirin). Deneme
   isteğinin *API anahtarı yapay zekâ hizmeti tarafından reddedildi* iletisiyle
   başarısız olduğunu ve kurumsal anahtara **geçilmediğini** doğrulayın:
   **Sistem Yönetimi → Genel Durum → Yapay zekâ hizmeti** ayrıntısında yalnızca
   *Kişisel* sayacı artar, *Kurumsal* sayacı değişmez.
10. Başka bir Sicil ile oturum açın: kartın o kullanıcının kendi durumunu
    gösterdiğini, ilk kullanıcının anahtarını ya da ipucunu göstermediğini
    doğrulayın.
11. Gerçek kurum içi metin modeline karşı bir deneme isteği gönderin; profil
    *Hızlı sohbet* ve yanıt metni görünür.
12. Geciken sahte uçla bir deneme başlatın ve **İptal**'e basın: *İstek iptal
    edildi.* görünür ve Yapay zekâ hizmeti ayrıntısındaki etkin istek sayısı
    hemen düşer.
13. İki ya da daha fazla sekmeden/kullanıcıdan aynı anda deneme isteği gönderin;
    istekler kullanıcı başına sınırlar içinde birbirini beklemeden yürür.
14. Küçültülmüş sınırlarla kapasiteyi aşın: fazla istekler bekletilmeden *Yapay
    zekâ hizmeti şu anda yoğun* iletisiyle döner.
15. **Sistem Yönetimi → Genel Durum → Yapay zekâ hizmeti** ayrıntısında geri
    çevrilen istekleri, sırada süresi dolanları, sonuç kodlarını (ör.
    `AI_TIMEOUT`) ve anahtar kaynaklarını görün; sunucu günlüğünde hizmet
    hataları `component: AI` satırlarıyla yer alır. Hiçbir yerde anahtar yoktur.
16. Geciken sahte uçla bir deneme sürerken görevleri görüntüleyin, düzenleyip
    kaydedin, sayfalar arasında gezinin ve verileri yenileyin.
17. Bu işlemlerin deneme isteğini beklemeden, olağan hızda tamamlandığını
    doğrulayın.
18. Uygulama günlüklerinde, Sistem Yönetimi yanıtlarında, tarayıcının ağ
    yanıtlarında ve tarayıcı deposunda (`localStorage`, `sessionStorage`)
    anahtarın geçmediğini doğrulayın.

### 28 Eylül 2026 gerçek ortam kabul sonucu

Aşama 1, TEST dağıtımında gerçek Windows/SQL Server/Keycloak/kurum içi yapay
zekâ zinciriyle kabul edildi. TEST örneği dışarıdan `/bilge`, içeride 8009
üzerinden çalıştırıldı; üretim `/rota`/8008 tanı sırasında değiştirilmedi.

Kabul sırasında önemli bir ters vekil bulgusu doğrulandı: `GET
/api/mergen-rota/ai/credential` başarılıyken durum değiştiren `PUT
/credential` ve `POST /probe` istekleri `403 FORBIDDEN` /
*Yapay zekâ isteği aynı kaynaktan gelmelidir.* dönüyordu. Tarayıcıdaki
`Origin` ve `Host` doğruydu. Aynı istek doğrudan MERGEN Bilge'ye ayrılmış 8009 portuna özgün
`Host`, `Origin`, `X-Forwarded-Host` ve `X-Forwarded-Proto` başlıklarıyla
gönderildiğinde aynı-kaynak denetimini geçip oturum olmadığı için
`401 SESSION_REQUIRED` döndü. Böylece uygulama denetiminin doğru, eksikliğin
ters vekilin özgün ana makine/şema bilgisini iletmemesi olduğu ayrıştırıldı.

Nginx'e aşağıdaki başlıklar eklendikten sonra tarayıcıdan kurumsal anahtarlı
`chat.fast` sınaması gerçek kurum içi modelle başarıyla tamamlandı:

```nginx
proxy_set_header Host $http_host;
proxy_set_header X-Forwarded-Host $http_host;
proxy_set_header X-Forwarded-Proto $scheme;
```

Kalan kabul maddeleri de gerçek ortamda tamamlandı: kişisel anahtar kaydı ve
yalnız son dört karakterin gösterimi; `MR_AiUserCredentials` içinde düz metin
yerine nonce/şifreli metin/doğrulama etiketiyle saklama; geçerli ve reddedilen
anahtar doğrulaması; reddedilen kişisel anahtarın kurumsal anahtara
**düşmemesi**; kaldırma sonrası kurumsal anahtara dönüş; birden çok Sicil ile
kullanıcı yalıtımı; dağıtılmış model kaydının doğrulanması; tarayıcı,
günlükler ve Sistem Yönetimi'nde anahtar sızıntısı olmaması. Ayrıca 20 saniye
geciktirilen sahte sağlayıcı isteği sürerken `snapshot`, görev işlemleri ve
`commit` çağrıları olağan biçimde tamamlandı; yapay zekâ gecikmesinin Rota
çalışma yolunu bloklamadığı doğrulandı.

**Sonuç:** Aşama 1 gerçek ortam kabulü tamamlanmıştır ve temel sözleşme
dondurulmuştur. Bundan sonraki Aşama 1 değişiklikleri genel yeniden inceleme
döngüsü için değil, yalnızca somut ve yeniden üretilebilir bir kusur bulunduğunda
cerrahi düzeltme olarak yapılmalıdır. Ters vekil başlıkları yeni bir dağıtım
önkoşuludur; güvenlik denetimi gevşetilmemelidir.

### Otomatik sınamalar

| Dosya | Kapsam |
| --- | --- |
| `test/ai-credential-security.test.mjs` | Şifreleme, Sicil yalıtımı, kurumsal anahtara geçişin olmaması, sızıntı denetimleri |
| `test/ai-model-registry.test.mjs` | Kayıt doğrulama, profil çözümü, dosyadan yükleme |
| `test/ai-concurrency-and-cancellation.test.mjs` | Kapasite, sıra, süre sınırı, iptal, yeniden deneme |
| `test/ai-provider-adapter.test.mjs` | Gerçek soketlerle bağdaştırıcı ve uçtan uca akış |
| `test/ai-runtime-isolation.test.mjs` | Takılı yapay zekâ isteği sürerken anlık görüntü ve görev kaydı; telemetri ve sağlık |
| `test/ai-settings-ui.test.mjs` | Ayarlar kartı |
| `test/ai-architecture-contract.test.mjs` | Katman sınırları, SQL yüzeyi, 0016 göçü, ortam örneği |

Belirlenimci sahte sağlayıcı `test/helpers/fakeAiProvider.mjs`, gerçek soketli
sahte ağ geçidi `test/helpers/fakeOpenAiCompatibleServer.mjs` dosyasındadır.

---

## 16. Aşama 1 kapsamı dışında kalanlar

Bilinçli olarak **yapılmayanlar**:

- sohbet arayüzü, konuşma geçmişi ve istem/yanıt saklama (Aşama 2'de
  eklendi, bkz. §18);
- alan araçları, görev/proje verisine erişen yapay zekâ eylemleri (Aşama 3);
- kritik yol (CPM) yorumlama ve planlama önerileri;
- ses (konuşmadan metne, metinden konuşmaya), görsel anlama ve görsel üretimi;
- RAG, anlamsal gösterim ve yeniden sıralama yürütmesi;
- akış (streaming) yanıtlar (Aşama 2'de eklendi, bkz. §18);
- ana anahtar için toplu yeniden şifreleme aracı;
- birden çok uygulama örneği arasında paylaşılan kapasite.

---

## 17. İşletim notları

- **Ad çözümlemesi:** Node yeni bağlantılar için ad çözümlemesini libuv iş
  parçacığı havuzunda yapar; SQL sürücüsü de aynı havuzu kullanır (varsayılan
  dört iş parçacığı). Bağlantılar kaynağa göre yeniden kullanıldığından ad
  çözümlemesi seyrektir. Ad çözümlemesinin yavaşlayabileceği ortamlarda
  yapay zekâ ucunun adı güvenilir biçimde çözülmeli ve gerekirse hizmet
  ortamında `UV_THREADPOOL_SIZE` artırılmalıdır.
- **Aşama 2 dağıtım şartı:** aynı konuşma veritabanına hizmet veren Rota AI uçları
  tek bir Node.js sürecine yönlendirilmelidir; ayrıntılar §18.14. Kapasite ve sağlık özeti süreç başınadır.
- **Ana anahtar yedeği:** kaybedilirse kişisel anahtarlar kurtarılamaz;
  kullanıcılar anahtarlarını yeniden kaydeder.

---

## 18. Rota AI: akışlı sohbet (Aşama 2)

Rota AI, uygulama kabuğundaki genel yardımcıdır; arayüzdeki adı **Bilgin**'dir
(yapılandırma ve kod adları `MERGEN_ROTA_AI_*` ve Rota AI olarak kalır). Üst
çubuktaki **Bilgin** düğmesiyle (ya da Ctrl K → *Bilgin’e sor*) açılır, kullanıcıyı çalıştığı
sayfadan ayırmaz. Yanıt, sağlayıcı ürettikçe tarayıcıya akar. Bu aşamada Rota
verisine (görev, proje, kişi, takvim) **erişmez**; genel sorularda, yazım,
özetleme ve açıklama işlerinde yardımcı olur.

### 18.1 Mimari ve akış yolu

```
Tarayıcı (RotaAssistant.jsx → assistantController.js → assistantClient.js)
   │  POST /api/mergen-rota/ai/assistant/turns   { conversationId, turnId, message, mode }
   ▼
turns/route.js ── aynı kaynak denetimi (Aşama 1 kuralı, gevşetilmez)
   ▼
assistantService.prepareAssistantTurn
   güvenilir Sicil → rehber üyeliği → sınırlı gövde → yapılandırma ve kip
   → konuşmada tek üretim hakkı → KISA SQL işlemi (kullanıcı iletisi)
   → sunucuda kurulan sınırlı bağlam            (işlem ve bağlantı bırakılır)
   ▼
assistantStreamResponse ── accepted olayı; canlı tutma
   ▼
generateAssistantAnswer → aiGateway.streamChat
   güvenilir Sicil → rehber → yapılandırma → profil → KAPASİTE KİRASI (akış
   boyunca) → süre sınırı → anahtar (Aşama 1 çözümü) → sağlayıcı
   ▼
openAiCompatibleProvider.streamChatCompletion (stream: true)
   → openAiCompatibleStream.readChatCompletionStream (sınırlı SSE çözümü)
   → görünür metin parçaları → delta olayları → tarayıcı
   ▼
tamamlanınca KISA SQL işlemi (yanıt) → done olayı
```

- Tarayıcı yalnızca Rota sunucusuyla ve yalnızca Rota akış protokolüyle
  konuşur; sağlayıcının tel biçimini, adresini, model adını ya da anahtarını
  hiç görmez.
- Sahte akış yoktur: tamamlanmış yanıt tarayıcıda harf harf "oynatılmaz".
  Tarayıcı parçaları en fazla 40 ms aralıkla birleştirerek çizer (ilk parça
  beklemeden görünür); bu yalnızca yeniden çizim sayısını sınırlar.
- Model üretimi süresince hiçbir SQL işlemi ya da bağlantısı tutulmaz; ağ
  geçidi açık işlem içinde çağrılırsa yine reddeder (`SQL_TRANSACTION_ACTIVE`).

### 18.2 Uçlar

Hepsi Node çalışma zamanında, önbelleksiz çalışır (`ai.api.assistant.*`
işlem adlarıyla ölçülür) ve kimliği yalnızca güvenilir oturumdan alır.
Sicil hiçbir zaman istek gövdesinden, sorgu dizesinden, özel başlıktan ya da
arayüzün gönderdiği konuşma bilgisinden alınmaz.

| Uç | Yöntem | İşlev |
| --- | --- | --- |
| `/api/mergen-rota/ai/assistant` | `GET` | Hazırlık durumu: kullanılabilirlik, neden, kipler, sınırlar (adres, anahtar, model adı yok) |
| `/api/mergen-rota/ai/assistant/conversations` | `GET` | Son konuşmalar (ilk sayfa, 30 kayıt) |
| `/api/mergen-rota/ai/assistant/conversations/before/{imleç}` | `GET` | Sonraki sayfa (anahtar kümesi imleci; sorgu dizesi kullanılmaz) |
| `/api/mergen-rota/ai/assistant/conversations/{id}` | `GET` | Konuşma ve iletileri (en fazla 100 ileti) |
| `/api/mergen-rota/ai/assistant/conversations/{id}` | `DELETE` | Konuşmayı iletileriyle siler (aynı kaynak) |
| `/api/mergen-rota/ai/assistant/transcriptions` | `POST` | Kaydı yazıya çevirir ve metni döner; konuşmaya yazmaz (aynı kaynak, bkz. [§18.18](#1818-sesle-yazma-konuşmadan-metne)) |
| `/api/mergen-rota/ai/assistant/turns` | `POST` | Yeni tur, aynı turun yeniden gönderimi ya da yanıtsız son turun yeniden denenmesi; yanıt akıştır (aynı kaynak) |

Yeni konuşma ayrı bir uçla açılmaz: `conversationId: null` ile gönderilen ilk
tur konuşmayı açar. Tur gövdesi yalnızca `conversationId`, `turnId` (istemcinin
ürettiği UUID), `message` (en fazla 8.000 karakter), `mode` ve son görülen
ileti sırasını bildiren `expectedSequence` taşır; tanınmayan
her alan (`model`, `profile`, `sicil`, `messages`, `system`, `apiKey` …)
`AI_REQUEST_INVALID` (`UNKNOWN_FIELD`) ile reddedilir. Gövde en fazla 64 KiB'tır
ve 10 sn içinde okunmalıdır.

### 18.3 Akış protokolü (sürüm 1)

`POST /turns` yanıtı `text/event-stream; charset=utf-8` biçiminde Server-Sent
Events'tir ve `fetch` ile okunur (POST gövdesi gerektiği için `EventSource`
kullanılmaz). Akış başlamadan önceki hatalar (oturum, yetki, gövde, kip,
konuşma, çakışma) olağan JSON hata yanıtıyla döner. Akış başladıktan sonra
HTTP durumu değişemeyeceği için her akış **tam olarak bir** sonlandırıcı olayla
(`done` ya da `error`) biter.

| Olay | Yük | Anlam |
| --- | --- | --- |
| `accepted` | `{ v: 1, conversation, userMessage, mode, replay, context: { trimmed, omittedMessages } }` | İstek kabul edildi; kullanıcı iletisi kaydedildi (ilk olay) |
| `status` | `{ phase: 'generating' \| 'thinking' \| 'tools' \| 'verifying' \| 'composing' }` | Gerçek evre geçişi (sağlayıcı yanıt vermeye başladı / model düşünüyor / yetkili Rota verisi okunuyor / yanıtın kanıtları doğrulanıyor / doğrulanmış yanıtın düzeni hazırlanıyor) |
| `progress` | `{}` | Görünür olay üretmeyen gerçek üretim ilerlemesi (gizli akıl yürütme, araç bağımsız değişkeni, araç yürütmesi); en fazla 10 sn'de bir |
| `delta` | `{ text }` | Görünür yanıt metninin sıradaki parçası |
| `done` | `{ conversation, assistantMessage (metinsiz, uzunluklu), replayed, evidenceCards? }` | Yanıt tamamlandı VE kaydedildi. İsteğe bağlı `evidenceCards`, yalnızca yeni üretilmiş doğrulanmış yanıtın geçici kanıt kartlarıdır (sözleşme sürüm 2: görev, kişi, proje, birim, koleksiyon, hesap ve karşılaştırma kartları; kalıcı değildir; yeniden oynatma ve uzlaştırma taşımaz; bkz. [ICE mimarisi](BILGIN-ETKILESIMLI-KANIT-MIMARISI.md)) |
| `error` | `{ code, message, reason, retryable, retryAfterMs, credentialSource, partial }` | Sonlandırıcı hata; `partial: true` metin başladıktan sonra kesildiğini söyler |

Yanıt başlıkları: `Cache-Control: no-cache, no-store, no-transform`,
`X-Accel-Buffering: no`, `X-Content-Type-Options: nosniff` ve
`X-Mergen-Rota-Assistant-Protocol: 1`. Tarayıcı bu başlığı taşımayan ya da
başka sürüm bildiren akışı çözmeden reddeder (`PROTOCOL_ERROR`,
`PROTOCOL_VERSION`). Tarayıcı çözücüsü (`createAssistantStreamDecoder`) ilk
olayın `accepted` (ya da doğrudan `error`) olmasını, sonlandırıcının tek
olmasını, yanıt metninin 64.000 karakteri aşmamasını ve olayların bozuk
olmamasını zorunlu tutar; sonlandırıcıdan sonraki her şey okunmadan yok
sayılır. Olayların ilgili istekle eşleşmesi zorunludur: `accepted` isteği açan `turnId`'ye (ve
verildiyse `conversationId`'ye), `done` kabul edilen konuşmaya ve kullanıcı
iletisine (`replyToId`) ait olmalı ve bildirdiği kayıtlı yanıt uzunluğu alınan
metnin (baş/son boşluk atılmış) uzunluğuna eşit olmalıdır; aksi hâlde
`PROTOCOL_ERROR` döner ve tur yeniden denenebilir kalır (yeniden deneme kayıtlı
yanıtı oynatır). Tanınmayan olay ve evre ileriye uyumluluk için yok sayılır.
Sağlayıcının ham olayı, model adı, anahtar, adres ya da akıl yürütme metni
hiçbir olaya girmez.

**Canlı tutma ilerleme değildir.** Yavaş bir model ilk metni üretirken bağlantı
ve ters vekil sessiz kalmasın diye sunucu 15 sn'de bir SSE **yorum** satırı
(`: keepalive`) gönderir. Yorum yalnızca TAŞIMANIN canlı olduğunu söyler; veri
taşımaz ve hiçbir katmanda üretim ilerlemesi sayılmaz. İlerleme katmanlı olarak
sınırlıdır:

1. **Sağlayıcı:** her bağlantı denemesi kendi ilk olay bütçesini alır; toplam
   istek süresi bütün yeniden denemeleri sınırlar. Araç sonucu taşıyan model
   turu bağlantı hatasında yeniden GÖNDERİLMEZ: kanıtın sağlayıcıya her
   açıklanışı turun güncel erişim denetiminden geçer; hata tura döner. İstekten ilk
   anlamlı akış olayına (rol, metin, akıl yürütme, araç parçası, kullanım)
   `MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS` (60 sn), iki anlamlı olay
   arasına `MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS` (45 sn) izin verilir.
   Sağlayıcının SSE yorumları, boş parçalar ve yinelenen rol ya da bitiş parçaları
   süreyi uzatmaz. Sınır dolunca
   sağlayıcı isteği kesilir ve tur `AI_TIMEOUT` (`PROVIDER_STALLED`) ile biter.
2. **Tur:** akış yanıtının ilerleme sınırı 10 sn kurulum + yapılandırılmış sıra
   süresi + sağlayıcının ilk olay/boşta sınırlarının büyüğüdür (varsayılan 90 sn).
   Bu süre boyunca hiçbir gerçek ilerleme (evre, metin,
   `progress`, araç yürütmesi, sağlayıcı oturumunun kurulması) görmezse üretimi `AI_TIMEOUT`
   (`GENERATION_STALLED`) ile keser. Sinyale uymayan iş 25 sn içinde bitmezse
   tur yine tek hata olayıyla sonlandırılır. Gözcü yalnızca üretimi korur: yanıt
   üretildikten sonraki yazım, erişim denetimi ve teslim kendi sınırlarıyla
   yürür (yazım bütçesi, kanıt yeniden doğrulama süresi, teslim beklemesi);
   yavaş kayıt doğrulanmış yanıtı kesmez.
3. **Kaynaklar:** hangi yol olursa olsun kapasite kirası ve konuşmanın üretim
   hakkı tam bir kez bırakılır; araçlı oturum sinyale uymayan bir araç ya da
   sağlayıcı yüzünden kirayı süre sınırının ötesinde tutamaz. Ardından aynı tur
   yeniden denenebilir, aynı konuşmada yeni soru sorulabilir ve başka
   kullanıcıların turları hiçbir aşamada beklemez.
4. **Tarayıcı:** 45 sn boyunca hiç bayt (canlı tutma dâhil) gelmezse bağlantı
   kopmuş (`STREAM_STALLED`, `NO_DATA`); bayt gelse de 780 sn boyunca hiçbir
   protokol olayı gelmezse üretim takılmış sayılır (`STREAM_STALLED`,
   `NO_PROGRESS`). İkisinde de istek kesilir, arayüz "çalışıyor" durumunda
   kalmaz ve tur yeniden denenebilir. Tarayıcı sınırı sunucununkinden uzundur:
   desteklenen en uzun sıra ve sağlayıcı bütçesini, ilerleme seyrekleştirmesini,
   gözcü aralığını, kesme payını ve 10 sn ek payı kapsar; önce sunucunun hata
   olayı gelir. Süre ölçümleri duvar saati yerine monoton saat kullanır.

Akış bitince, iptal edilince ya da istemci okumayı bırakınca zamanlayıcılar
durur (tarayıcının okumadığı kuyruğa yazılmaz).

**Geri basınç:** sunucu kuyruğunda en fazla 32 olay bekler; yavaş istemcide
sonraki metin parçası yer açılana kadar bekletilir. Bekleme 20 sn ile
sınırlıdır: okumayan istemci turu tutamaz, üretim `DELIVERY_STALLED` ile kesilir
ve hak bırakılır. Teslim edilemeyen yanıt metni turun izine teslim edilmiş yanıt
olarak değil hata olarak yazılır. Okunmamış çıktı sunucu belleğinde sınırsız
birikmez.
Üretilmiş metnin teslimini beklerken sağlayıcının boşta ve turun üretim
saatleri durur; teslimin kendi sınırı işlemeye devam eder. Kuyruk doluyken
görünmeyen ilerleme iç saati yeniler ama yeni `progress` olayı kuyruğa eklenmez.

### 18.4 Kipler ve profiller

| Kip (arayüz) | Sunucu profili | Not |
| --- | --- | --- |
| `standard` — *Standart* | `chat.general` | Genel sohbet |
| `deep` — *Derin düşünme* | `chat.reasoning` | Profilin kendi süre sınırı (varsayılan 180 sn) ve çıktı sınırı |

Tarayıcı yalnızca kipi gönderir; kip → profil eşlemesi sunucudadır
(`assistantService.js`), profil → model eşlemesi Aşama 1 model kaydındadır.
İş kodunda ve arayüzde model adı geçmez. Tanınmayan kip `MODE_UNSUPPORTED`,
kurulumda kapalı profil `AI_CONFIGURATION_ERROR` (`MODE_UNAVAILABLE`) alır;
hazırlık durumu kiplerin açık olup olmadığını bildirir ve arayüz kapalı kipi
seçtirmez. `chat.tools` bu aşamada kullanılmaz.

**Akıl yürütme metni gösterilmez ve saklanmaz.** Sağlayıcının
`reasoning_content`/`reasoning` alanları ve yanıtın başındaki
`<think>…</think>` bloğu görünür metne ve rapor belgesine girmez; yalnızca `status: thinking`
evresi bildirilir. Görünür metin üretmeden biten yanıt
`AI_PROVIDER_RESPONSE_INVALID` (`EMPTY_COMPLETION`) olur; yanıt kaydedilmediği
için kullanıcıya yeniden denenebilir olarak bildirilir. Her boş yanıt içeriksiz
bir tanı olayı yazar (`ai.provider.empty_completion`: bitiş nedeni, sağlayıcının
bildirdiği girdi/akıl yürütme/görünür belirteç sayıları, akıl yürütme ve metin
gelip gelmediği, ilk olaya kadar ve toplam süre). Sağlayıcı
`completion_tokens_details.reasoning_tokens` ya da `reasoning_tokens`
bildirirse bu sayı kullanıma (`usage.reasoningTokens`) eklenir; bildirmezse
yoktur.

### 18.5 Sunucuya ait yönerge ve sınırlı bağlam

Sistem yönergesi sunucudadır (`assistantPrompt.js`): Rota AI'nin Rota
verisine erişimi olmadığını, veri uydurmayacağını, işlem yapamayacağını,
internete erişmediğini ve Markdown kullanacağını söyler. Tarayıcı yönerge ya
da geçmiş ileti gönderemez; bağlam, güvenilir Sicil'e ait konuşmanın KAYITLI
iletilerinden sunucuda kurulur. Rota anlık görüntüsü modele verilmez.

Bağlam belirlenimci ve sınırlıdır (belirteç sayısı tahmin edilmez):

| Sınır | Değer |
| --- | --- |
| Veritabanından okunan önceki ileti | en fazla 40 |
| Modele giden önceki ileti | en fazla 20 (10 tamamlanmış soru/yanıt çifti) |
| Önceki iletiler + yeni ileti | en fazla 48.000 karakter |
| Bağlama giren tek önceki ileti | en fazla 12.000 karakter (uzunsa kısaltılır ve işaretlenir) |

Yanıtı olmayan (durdurulan, kesilen, başarısız) turlar bağlama girmez. Eski
iletiler bağlamın dışında kaldıysa `accepted` olayı bunu bildirir
(`context.trimmed`) ve arayüz kullanıcıya küçük bir notla gösterir.

### 18.6 Tek üretim, iptal ve yeniden deneme

- **Konuşmada tek üretim.** Aynı konuşmada BAŞKA bir tur, süren üretim bitmeden
  `CONFLICT` (`GENERATION_IN_PROGRESS`) alır; arayüz yanıt sürerken taslak
  yazdırır ama göndertmez (Durdur ya da tamamlanmayı bekler). Kayıt süreç
  başınadır ve anahtarları Sicil içerir. Bu nedenle §18.14 tek süreç şartı
  zorunludur. Tur başına veritabanı tekilliği farklı turların eşzamanlı
  üretimini engellemez. Farklı konuşmalar ve farklı
  kullanıcılar Aşama 1 kapasite sınırları içinde birlikte yürür.
- **Aynı turun yinelenmesi.** Yeniden gönderim tek başına etkin üretimi
  iptal etmez. İçerik uyuşmazlığı `TURN_ID_REUSED` alır. Geçerli yineleme
  üretim hakkının yazım sonrasında bırakılmasını, istek süre sınırı ve kendi
  iptal sinyali içinde bekler; kayıtlı yanıtı oynatır. İlk tur konuşma kimliği
  olmadan yinelense de aynı konuşmaya bağlanır. Gerçek iptalden sonra yanıtsız
  tur yeniden üretilebilir; tek kullanıcı iletisi ve tek yanıt korunur.
- **Durdur.** Tarayıcı isteği keser → `request.signal` → akış iptali →
  ağ geçidinin süre sınırı sinyali → sağlayıcı bağlantısı kapanır. Kapasite
  kirası ve üretim hakkı tam bir kez bırakılır, yarım yanıt YAZILMAZ; kullanıcı
  iletisi kalır ve tur yeniden denenebilir. Arayüzde kısmi metin "tamamlanmadı"
  notuyla görünür kalır.
- **Uzlaştırma.** Kabul edilmiş ama `done` almadan biten tur (Durdur, kopan
  bağlantı, protokol hatası) belirsizdir: sağlayıcı yanıtı tamamlamış ve sunucu
  onu kaydetmiş olabilir. Arayüz konuşmayı sunucudan okuyana kadar o konuşmada
  yeni tur başlatmaz. Aynı `turnId` ile kimlik koruyan **Yeniden dene** ise
  beklemeden kullanılabilir; yeni deneme süren uzlaştırmayı geçersiz kılar ve
  gerekirse kendi sonucundan sonra yeniden başlatır. Kayıtlı yanıt bulunursa tur
  tamamlanmış gösterilir, bulunmazsa kısmi metin ve **Yeniden dene** kalır.
  Sunucunun turu kendi `error` olayıyla bitirmesi (ör. `PROVIDER_STALLED`) bir
  karardır, belirsiz son değildir: tek başarılı doğrulama okuması yeterlidir;
  gecikmeli yeniden okuma yalnızca okuma başarısızsa sürer. Durdurulan
  sağlayıcıdan sonra yeniden deneme ve yeni konuşma hemen kullanılabilir.
  Uzlaştırılan (başka yazıcının kaydettiği) yanıt gösterilmiş taslağa eklenmez:
  önce `revise`, ardından kayıtlı yanıt gelir.
- **Kabul öncesi hatalar.** Sunucunun iletiyi yazmadan verdiği kesin retler
  (oturum, geçersiz istek, kapalı/yapılandırılmamış hizmet, `CONFLICT`,
  `NOT_FOUND`) yerel turu atar ve metni taslağa geri koyar; yazma alanında yeni
  bir taslak varsa reddedilen ileti "Gönderilemeyen ileti" bildirimiyle geri
  alınabilir kalır. Dolan (`CONVERSATION_FULL`) ya da silinmiş konuşmada yazma
  alanı kapanır ve yeni konuşma önerilir (taslak yeni konuşmaya taşınır).
  İletinin kaydedilip kaydedilmediğini söylemeyen kabul öncesi hata (ör. akış
  kurulamadı, beklenmeyen 5xx) turu atmaz: tur aynı kimlikle yeniden denenir.
- **Bayat sonuç koruması.** Tarayıcı durum makinesi her üretime ve her
  konuşma/liste okumasına belirteç verir: durdurulan ya da yerine yenisi
  başlatılan üretimin geç olayı, sonradan açılan konuşmanın yerine geçen eski
  okuma ve veri kipi değişiminden sonra gelen sonuç uygulanmaz. Başka konuşmaya
  geçilince süren üretim arka planda tamamlanır ve kaydedilir; konuşmaya geri
  dönülünce süren metin yeniden bağlanır.
- **Yeniden deneme.** Yalnızca konuşmanın SON ve yanıtsız turu, AYNI `turnId`
  ile yeniden denenir; ikinci kullanıcı iletisi oluşmaz (ilk turda
  `(OwnerSicil, OriginTurnId)`, sonrakilerde `(ConversationId, ClientTurnId)`
  tekilliği). Aynı tur kimliği farklı içerikle `TURN_ID_REUSED`, son olmayan
  tur `TURN_NOT_LATEST` alır. Yanıtı yazılmış turun yeniden gönderimi modeli
  çağırmaz, kayıtlı yanıtı tek parça olarak oynatır (`replayed: true`).
- **Sağlayıcı yinelemesi** Aşama 1 kuralıyla sınırlıdır: yalnızca isteğin
  sağlayıcıya hiç ulaşmadığı bağlantı hatası, bir kez ve kalan süre yetiyorsa
  yinelenir. İlk metin tarayıcıya gittikten sonraki hiçbir hata otomatik
  yinelenmez (aynı yanıt ikinci kez üretilmez); hata `partial: true` taşır.
- **Tamamlanan yanıt kaybolmaz.** Model yanıtı tamamladıktan sonra istemci
  ayrılsa da yanıtın yazımı (kendi 10 sn süre sınırıyla) sürer.

### 18.7 Konuşma geçmişi ve Sicil sahipliği

`database/MR_Upgrade_0017_Ai_Assistant_Conversations.sql` iki tablo ekler
(ayrıntı: `docs/VERITABANI-SEMASI.md`):

- `MR_AiConversations`: `ConversationId`, `OwnerSicil`, `Title`,
  `OriginTurnId`, `MessageCount`, `CreatedAt`, `UpdatedAt`.
- `MR_AiConversationMessages`: `MessageId`, `ConversationId`, `Sequence`,
  `Role` (`user`/`assistant`), `Content`, `ClientTurnId`,
  `ReplyToMessageId`, `Mode`, `FinishReason`, `CreatedAt`; konuşma silinince
  iletiler de silinir (`ON DELETE CASCADE`).

Kalıcılık anlamı:

- Kullanıcı iletisi üretimden **önce**, kısa bir işlemle yazılır.
- Asistan iletisi yalnızca yanıt **tamamlandığında** yazılır; durdurulan,
  kesilen, süresi dolan ya da başarısız yanıt yazılmaz.
- Yalnızca kullanıcıya görünen metin saklanır: akıl yürütme, sağlayıcı hata
  ayrıntısı, ham akış olayı, istek nesnesi ve anahtar saklanmaz.
- Başlık belirlenimcidir: ilk iletiden biçim işaretleri atılır, 60 karakterde
  kelime sınırında kısaltılır; boş kalırsa *Yeni konuşma*. Başlık için ayrıca
  model çağrılmaz.
- Liste son etkinliğe göre sıralıdır (eşit zamanda `ConversationId`, SQL Server
  `uniqueidentifier` sırasıyla; tarayıcı aynı sırayı uygular) ve 30'arlık
  anahtar kümesi sayfalarıyla gelir; panel açılırken yalnızca ilk sayfa okunur,
  iletiler yalnızca açılan konuşma için yüklenir. *Daha eski konuşmalar*
  seçildiğinde başa taşınan konuşmalar için yeni aralık ve yalnızca zaten
  bilinen satırlardan oluşan sayfalar gerektiği kadar taranır; bu nedenle tek
  tıklamadaki istek sayısı sabit değildir. İstek sayısı, yeni ya da zaten
  bilinen satırların kaç sayfa boyunca geçilmesi gerektiğine bağlıdır; geçmiş
  baştan oynatılmaz. Bir konuşma en fazla 100 ileti taşır; dolunca yeni tur
  `CONFLICT` (`CONVERSATION_FULL`) alır ve arayüz yeni konuşma önerir.

**Sicil sahipliği.** Her sorgu `OwnerSicil = @sicil` ile sınırlıdır ve
sabit metindir (`conversationQueries.js`). Başka Sicil'in konuşmasını okuma,
listeleme, ekleme, yeniden deneme ve silme girişimi var olmayan konuşmayla
**aynı** `404 NOT_FOUND` yanıtını alır; konuşmanın varlığı öğrenilemez. Rehberde
olmayan Sicil hiçbir satıra dokunamaz. Yönetici erişimi yoktur.

**Konuşma SQL işleri sınırlıdır:** ortak havuzu kendi kapısından kullanır
(en fazla 4 eşzamanlı iş, sıra 64; Sicil başına 2 etkin + 4 bekleyen; dolunca
`AI_BUSY`), her iş 10 sn süre sınırlıdır ve yer, sürücüdeki sorgu gerçekten
bitene kadar tutulur. Model üretimi olağan Rota SQL işlerini tüketemez.

### 18.8 Kapasite ve yalıtım

- Kapasite kirası akış **boyunca** tutulur ve tamamlanma, hata, süre aşımı ve
  iptal yollarının her birinde tam bir kez bırakılır (`finally`). Sinyale uymayan
  bir sağlayıcı kirayı tutamaz.
- Süre sınırı akışın ortasında da geçerlidir; yavaş istemcinin geri basıncı da
  bu sınıra bağlıdır.
- Olağan Rota (anlık görüntü, kayıt, görevler, raporlar, gezinme, tarih
  değişikliği, Outlook ve telemetri işçileri, CN43N tazelemesi) Rota AI
  çalışma zamanına bağlı değildir; süren bir akış bunları bekletmez
  (`test/ai-assistant-isolation.test.mjs`).

### 18.9 Hatalar

Arayüz, Aşama 1 kararlı kodlarını kullanıcı diline çevirir
(`assistantPresentation.js`): anahtar yok (*Ayarlar'ı aç*), kişisel anahtar
reddedildi (*Ayarlar'ı aç*), kurumsal anahtar reddedildi, oran sınırı, geçici
yoğunluk (`AI_BUSY`, `AI_QUEUE_TIMEOUT`: çökme değil geçici uyarı), süre aşımı,
hizmete ulaşılamıyor, yarıda kesilen yanıt, kullanıcının durdurması, bağlantı
sorunu, durgun bağlantı, beklenmeyen yanıt ve genel hata. Yeniden deneme
yalnızca işe yarayacağı durumda önerilir. Yığın izi, sağlayıcı gövdesi,
adres, SQL hatası ve anahtar hiçbir metinde yoktur. Kişisel anahtarın hatası
kurumsal anahtara **düşmez** (Aşama 1 kuralı, `aiGateway` uygular).

### 18.10 Telemetri

Mevcut telemetri alt sistemi genişletildi (ikinci bir sistem yoktur):

| Ölçüm | Anlam |
| --- | --- |
| `ai.request` | Sohbet isteğinin tamamı (profil, anahtar kaynağı, süre, sonuç kodu) |
| `ai.provider.stream` | Sağlayıcı akış çağrısı (bağlantıdan akışın sonuna) |
| `ai.assistant.turn` | Yanıt kalıcılığı dâhil Rota AI tur sonucu |
| `ai.stream.first_token` | İsteğin ağ geçidine girişinden ilk GÖRÜNÜR metne kadar |
| `ai.stream.provider_start` | Sağlayıcı çağrısından başarılı HTTP yanıtına kadar |
| `ai.queue.wait` | Kapasite sırasında bekleme |
| `ai.api.assistant.*` | Rota AI uçları |

Yapay zekâ sağlık ayrıntısı ayrıca ilk metin ve akış üretim sürelerinin
P50/P95 özetini (`latency.firstToken`, `latency.streamGeneration`) ve akış
sonuç sayaçlarını (`streams`: tamamlanan, durdurulan, süre aşımı, yarıda kalan,
başlamadan başarısız) taşır; Sistem Yönetimi → Genel Durum → Yapay zekâ
hizmeti ayrıntısında *İlk metin P95*, *Sağlayıcı akış sonuçları* ve profil başına istek
sayısı (*Profil dağılımı*) olarak görünür. *Bilgin tur sonuçları* (`assistantTurns`)
yanıtın kaydedilmesini de kapsar; HTTP 200 sonrasındaki kalıcılık hataları başarısız
tur olarak kaydedilir ve sağlık görünümünde bildirilir. Her tur sonucu sayılır;
ancak yalnızca HİZMET hatası (kurumsal anahtarın reddi, sağlayıcı/kalıcılık
arızası, iç hata) sağlık uyarısı ve işletim günlüğü üretir. Kullanıcıya özgü
sonuçlar (geçersiz ya da oran sınırına ulaşmış kişisel anahtar, reddedilen
istek, silinmiş konuşma) herkese hizmet sorunu gibi görünmez; sınıflandırma
`ai.request` ile aynıdır. Kayıtlı yanıtın yeniden oynatılması yeni tur sayılmaz.
Sağlıklı durum için en az bir sohbet profili (`chat.general` / `chat.reasoning`)
ve son 15 dakika içinde doğrulanmış 0017 konuşma şeması gerekir; geçici SQL
hatası şemayı "eksik" göstermez. Yönetici bağlantı testi bu şemayı da denetler;
uç model listesini verdiyse kullanılabilir TÜM Rota AI kiplerinin modeli
listede olmalıdır (`ASSISTANT_MODEL_MISSING`).
Hiçbir ölçüm ve günlük satırı soru, yanıt, başlık, yönerge ya da anahtar
taşımaz; istek gövdeleri günlüğe yazılmaz.

### 18.11 Ters vekil gereksinimleri

Uygulama akış için gereken başlıkları kendisi gönderir (§18.3). Ters vekilde
(Nginx; ör. `/rota` ya da TEST `/bilge` ön eki) ayrıca:

- yanıt ara belleğe alınmamalıdır: `proxy_buffering off;` (uygulamanın
  `X-Accel-Buffering: no` başlığı Nginx'te bunu yanıt başına zaten sağlar),
  `text/event-stream` sıkıştırılmamalıdır (`gzip_types` içinde olmamalı);
- HTTP/1.1 ile iletilmelidir (`proxy_http_version 1.1;`);
- `proxy_read_timeout` canlı tutma aralığından (15 sn) büyük olmalıdır; en uzun
  meşru üretim için toplam bağlantı ömrü sınırı, yapılandırılmış en büyük profil
  `timeoutMs` değerini (600.000 ms'ye kadar; profil değeri yoksa
  `MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS`), araçlı oturumlarda 45 sn araç evresi
  bütçesini, `MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS` sıra süresini ve hazırlık, yanıt
  yazımı ile ağ payını birlikte aşmalıdır. Sabit 300 sn yeterli değildir; örneğin
  600 sn profil + 45 sn araç evresi + 120 sn sıra için 765 sn'den büyük,
  hazırlık ve yazım payını da içeren bir sınır gerekir;
- özgün ana makine ve şema iletilmelidir: `proxy_set_header Host $http_host;`,
  `proxy_set_header X-Forwarded-Host $http_host;`,
  `proxy_set_header X-Forwarded-Proto $scheme;`.

Durum değiştiren istekler (tur, silme) Aşama 1'in aynı kaynak denetiminden
geçer ve bu denetim vekil için **gevşetilmemiştir**: vekil `Origin`'in ana
makinesini ve şemasını iletmiyorsa istek `403 FORBIDDEN` alır. Çözüm vekil
yapılandırmasıdır (ör. TEST `/bilge` yolunda yukarıdaki başlıklar), uygulamanın
güvenlik denetimi değil. Örnek yapılandırma: `docs/NGINX-ROTA-ON-EKI.md`.

### 18.12 Arayüz

- **Görünürlük:** kök yerleşim statik kalır. SQL çalıştırmayan, önbelleksiz
  `/runtime.js` yalnızca `MERGEN_ROTA_AI_ENABLED` sonucunu taşır. Bayrak
  kapalıyken kabuk Bilgin modülünü, denetleyicisini ve stillerini yüklemez;
  düğme, panel ve komut paleti girdisi gösterilmez. Uçların kendi denetimi
  yerinde kalır.
- **Yerleşim:** tam sayfa ya da çalışılan sayfanın yanında dok; ikisi de
  **kipsizdir** ve odak tuzağı kurmaz. Yeri kullanıcı seçer
  (`assistantPlace` görünüm tercihi), 760 piksel ve altında her zaman
  sayfadır. Dokta Esc kapatır. Odak dok içindeyse Bilgin düğmesine döner, dışarıdaysa çalışma alanında kalır. Ayrıntılı
  davranış `docs/ARAYUZ-DAVRANISLARI.md` · Bilgin, görsel dil
  `docs/ARAYUZ-BICIMLENDIRME-MIMARISI.md` §2.7'dedir. Ekran klavyesi açılınca
  yükseklik görünür alana eşitlenir.
- **Karşılama:** özet ve örnek sorular tarayıcıda zaten yüklü olan yetkili
  kayıtlardan üretilir; açılış istek olarak yalnız hazırlık durumunu ve
  konuşma listesini okur, model çağırmaz. Kullanıcı düzeyi yalnız gösterimdir:
  sunucuya bildirilmez ve hiçbir yetki kararına girmez.
- **Arama ile sınır:** komut araması yereldir ve Bilgin'e kendiliğinden soru
  iletmez. **Bilgin'e sor** seçilince metin yazma alanına konur, gönderilmez.
- **Durum korunur:** panel kapanıp açılınca açık konuşma, taslak ve süren yanıt
  kaybolmaz (denetleyici kabukla birlikte yaşar); sayfa yenilenince konuşmalar
  sunucudan okunur. Tarayıcı deposuna (`localStorage`, `sessionStorage`)
  hiçbir şey yazılmaz.
- **Demo Kipi:** Bilgin açılır ama hiçbir istek gönderilmez, konuşma saklanmaz,
  yapılandırma durumu okunmaz; Bilgin'in Gerçek Sistem'de kullanılabildiği
  açıklanır.
- **Yazma alanı:** çok satırlı; Enter gönderir, Shift+Enter satır ekler, giriş
  yöntemi (IME) birleştirmesi gönderim sayılmaz; boş ileti ve 8.000 karakteri
  aşan ileti gönderilmez; çift gönderim engellenir. Yanıt sürerken gönder
  düğmesinin yerini aynı boyuttaki Durdur aynı sabit yuvada alır; öteki
  denetimler kaymaz. İleti kutusu ile denetimler tek yüzeydir; yanıt kaynağı
  (`Rota verisi` / `Genel sohbet`), yalnızca o ileti için serbest metin onayı
  (`Notlar ve iletiler`) ve **Derin düşünme** tek etiketin menüsündedir. Etiket
  seçimi yazar; menüde yalnız kullanılabilen seçenekler bulunur.
- **Güvenli biçim:** yanıt `assistantMarkdown.js` ile veri ağacına çözülür ve
  yalnızca React öğeleriyle çizilir (`dangerouslySetInnerHTML` yok). Paragraf,
  liste, vurgu, satır içi kod, kod bloğu, tablo ve bağlantı desteklenir; model
  çıktısındaki HTML metin olarak görünür, görsel yüklenmez (açık bir bağlantı
  olur), bağlantı yalnızca mutlak `http`, `https` ve `mailto` adreslerine verilir
  ve yeni sekmede yönlendiren bilgisi olmadan açılır. Çözücü doğrusal
  zamanlıdır ve derinlik/ayırıcı sınırları ile yanıt başına en fazla 2.000 blok
  ve liste maddesi sınırı taşır (sonrası tek düz metin olarak korunur). Olgun bir Markdown
  bağımlılığı (onlarca geçişli paket) yerine bu küçük, HTML üretmeyen çözücü
  seçildi: kurum içi kurulumun bağımlılık yüzeyi büyümez ve güvenlik sınırı
  (yalnızca React metin düğümleri) denetlenebilir kalır.
- **Kopyalama:** yalnızca tamamlanmış yanıtta küçük bir düğme; görünen metni
  (liste işaretleri ve sıra numaralarıyla) kopyalar, metin yalnızca tıklanınca
  çıkarılır (düz HTTP ile açılan kurulumda da çalışır).
- **Bekleme:** sunucunun bildirdiği evre (`status`) ve geçen süre tek satırda
  yazar. Yüzde, tahmini süre ve düşünme metni gösterilmez.
- **Kaydırma:** kullanıcı en alttaysa yeni metin izlenir; yukarı kaydıran
  kullanıcı geri çekilmez, *En yeni* düğmesiyle döner.
- **Erişilebilirlik:** akan metin canlı bölge değildir; tek, nazik canlı bölge
  yalnızca anlamlı durumları duyurur (gönderildi, tamamlandı, durduruldu,
  hata). Bütün denetimler etiketli ve klavyeyle kullanılabilir; seçenek menüsü
  ok tuşlarıyla gezilir; hareketi azalt tercihi, iki tema ve yüksek karşıtlık
  desteklenir.

### 18.13 Güvenlik ve gizlilik

- Tarayıcı kişisel anahtarı (kayıttan sonra), kurumsal anahtarı, ana anahtarı,
  şifreli anahtar alanlarını ve sağlayıcının `Authorization` başlığını hiçbir
  zaman almaz. Tur isteği adres, sorgu dizesi ya da tarayıcı deposu üzerinden
  sır taşımaz.
- Konuşma metni olağan işletim günlüğüne, Sistem Yönetimi telemetrisine ya da
  hata ayrıntısına girmez.
- Sınırlar: tur gövdesi 64 KiB, ileti 8.000 karakter; sağlayıcı akışında tek
  olay/satır 256 K karakter, ham akış 8 MiB, yanıt metni 64.000 karakter;
  tarayıcıda tek olay 1 MiB, yanıt metni 64.000 karakter.

### 18.14 Dağıtım

**Zorunlu topoloji:** aynı konuşma veritabanı için bütün Rota AI uçları
(hazırlık, liste, okuma, tur ve silme) **tek bir Node.js sürecine** gitmelidir.
PM2 cluster, birden çok worker, replica veya aynı veritabanını kullanan ikinci
TEST/üretim örneğine AI trafiği dağıtmak desteklenmez. Yalnız tarayıcı oturumuna
yapışkan yönlendirme yeterli değildir: aynı Sicil başka tarayıcıdan bağlanabilir.
İkinci örnek gerekiyorsa ayrı konuşma veritabanı kullanın veya bütün assistant
uçlarını tek AI sürecine yönlendirin. Yeniden dağıtımda yeni AI sürecine trafik
vermeden önce eski süreçteki üretimleri bitirin/iptal edin ve eski süreci durdurun;
AI trafiğinde rolling overlap veya etkin-etkin failover kullanmayın.
Bu şart, süreç içi üretim hakkı ve silme iptalinin aynı yerde uygulanmasını sağlar;
çok örnekli destek için önce paylaşılan üretim kirası ve iptal koordinasyonu gerekir.

**Yönetici Rapor Stüdyosu (Aşama 4I-D).** `MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED=true` ve etkin bir
`report.writer` eşlemesi gerektirir. Yönetici Hızlı, Dengeli ya da Güçlü yazımı seçer; model adı arayüze gönderilmez.
Uçları `/api/mergen-rota/ai/reports/executive/*` altındadır (seçenekler,
taslak üretimi ve kendi taslak listesi, taslak okuma/kaydetme/silme, düzeltme, onay, belge). Taslaklar kalıcı
saklanmaz: süreç belleğinde kullanıcı başına en çok 3, süreç başına en çok 64 taslak, en çok 60 dakika tutulur ve
süre dolduğunda ya da içlerindeki bir kayıt kullanıcıya kapandığında içerikleriyle silinir; kayıtların değişmesi yalnızca
veri anı notunu ekler. Bu nedenle Stüdyo uçları da yukarıdaki tek süreç kuralına
tabidir. Çok örnekli dağıtımda isteği başka bir süreç karşılarsa taslak bulunamaz. Raporu yeniden oluşturmak önceki düzenlemeleri,
incelemeleri ve onayı geri getirmez (bkz. `docs/BILGIN-4I-YONETICI-RAPORU-MIMARISI.md` §13.5). Rapor bir yazım çağrısıyla üretilir;
yanıt boşsa, JSON olarak okunamıyorsa ya da kesildiyse aynı istem yalnızca bir kez daha yazdırılır. Düzeltme yalnızca yöneticinin
açık isteğiyle, taslak başına en çok 12 kez ve her biri tek çağrıdır; başka otomatik yeniden deneme yoktur.

**Ek kaynaklar (Aşama 4I-E1).** `MERGEN_ROTA_EXECUTIVE_REPORT_SOURCES_ENABLED=true` (varsayılan `false`) ve açık Stüdyo
bayrağıyla, yönetici Yapılandır adımında rapora 8.000 karaktere kadar ek bilgi ve en çok 5 destekleyici belge (DOCX,
metin tabanlı PDF, sınırlı XLSX; dosya başına 10 MiB, toplam 30 MiB) ekleyebilir. Uçlar
`/api/mergen-rota/ai/reports/executive/sources` altındadır. Belgeler harici hizmet olmadan süreç içinde ayrıştırılır;
ham dosya saklanmaz, yalnızca sınırlı çıkarım 60 dakika süreç belleğinde tutulur (kullanıcı başına 2, süreç başına 32
oturum). Bu nedenle kaynak uçları da tek süreç kuralına tabidir. Ek kaynaklar rapor başına tek yazım çağrısına ayrı
güvenilmez iletilerle girer; ek model çağrısı yapılmaz. Yükleme gövdesi vekilde daha yüksek bir sınır ister:
`docs/NGINX-ROTA-ON-EKI.md`. Ayrıntı: `docs/BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md`.

1. 0016 uygulanmış veritabanının yedeğini alın.
2. `database/MR_Upgrade_0017_Ai_Assistant_Conversations.sql` betiğini
   çalıştırın (yinelenebilir; 0016 yoksa durur; var olan tabloların yapısını
   doğrular).
3. Ters vekili §18.11'e göre denetleyin.
4. Uygulamayı yeniden derleyip başlatın.
5. §18.15'teki elle kabul listesini uygulayın.

**0017 uygulanmadan** açılan kurulumda uygulama çalışmaya devam eder; yalnızca
Rota AI uçları anlaşılır bir yapılandırma hatası döner
(`AI_CONFIGURATION_ERROR`, `CONVERSATION_SCHEMA_MISSING`) ve model çağrılmaz.
`MERGEN_ROTA_AI_ENABLED=false` Rota AI'yi de kapatır; konuşmalar korunur.

### 18.15 Aşama 2 elle kabul listesi

Yavaş/kesilen akış senaryoları için yerel sahte ağ geçidi akışı da destekler
(`stream: true` isteklerine parça parça SSE yanıtı döner):

```bash
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099
node test/helpers/fakeOpenAiCompatibleServer.mjs --serve --port 8099 --delay-ms 20000
```

**A. Temel konuşma**

1. Gerçek Sistem kipine geçin.
2. Üst çubuktan **Bilgin**'i açın.
3. Yeni bir konuşma başlatın (başlıktaki *Yeni konuşma*).
4. Basit bir Türkçe soru gönderin.
5. Metnin, yanıtın tamamı bitmeden parça parça göründüğünü doğrulayın.
6. Yanıtın kaydedildiğini doğrulayın (geçmişte konuşma ve yanıt görünür).
7. Rota AI'yi kapatın.
8. Yeniden açın.
9. Konuşmanın yerinde olduğunu doğrulayın.
10. Tarayıcıyı yenileyin.
11. Konuşmanın geçmişte durduğunu ve açılınca iletilerin geldiğini doğrulayın.

**B. Standart ve derin düşünme**

1. Uygun bir soruyu *Standart* kipte sorun.
2. **Sistem Yönetimi → Genel Durum → Yapay zekâ hizmeti** ayrıntısındaki
   *Profil dağılımı* satırında `chat.general` sayacının arttığını doğrulayın
   (sağlayıcı tarafı günlüklerinde de profilin modeli görünür).
3. *Derin düşünme* kipine geçin ve aynı soruyu sorun.
4. Aynı satırda `chat.reasoning` sayacının arttığını doğrulayın.
5. Tarayıcının ağ sekmesinde tur gövdesinin yalnızca `conversationId`,
   `turnId`, `message`, `mode`, `expectedSequence` taşıdığını, model adı gönderilmediğini doğrulayın.
6. Akıl yürütme (düşünce) metninin hiçbir yerde görünmediğini doğrulayın;
   model akıl yürütme bildirdiğinde yalnızca *Derin düşünülüyor…* evresi,
   bildirmediğinde *Yanıt oluşturuluyor…* görünür.

**C. Durdur**

1. Geciken ya da yavaş akan sahte uç kullanın.
2. Bir istek gönderin.
3. Metin akarken **Durdur**'a basın.
4. Metnin durduğunu doğrulayın.
5. Yapay zekâ hizmeti ayrıntısında etkin istek sayısının hemen düştüğünü
   doğrulayın.
6. Turda **Yeniden dene**'nin göründüğünü doğrulayın.
7. Sonraki istekte durdurulan istekten bayat metin gelmediğini doğrulayın.

**D. Kalıcılık**

1. İki konuşma açın.
2. Aralarında geçiş yapın.
3. Sayfayı yenileyin.
4. Başlıkları, sırayı (son etkinlik en üstte) ve iletileri doğrulayın.
5. Birini silin (onay istenir).
6. Yalnızca o konuşmanın kalktığını doğrulayın.

**E. Sicil yalıtımı** (iki TEST kullanıcısı)

1. A kullanıcısı bir konuşma açar.
2. B kullanıcısı geçmişi listeler.
3. A'nın konuşması görünmez.
4. B, A'nın konuşma kimliğiyle doğrudan `GET …/conversations/{id}` dener.
5. Yanıt var olmayan konuşmayla aynıdır (`404`); içerik ya da varlık bilgisi
   sızmaz.
6. B, A'nın konuşmasına tur gönderemez ve silemez (`404`).

**F. Kişisel ve kurumsal anahtar** (Aşama 1 Nginx iletimi düzeltildikten sonra)

1. Kişisel anahtar yokken sohbet kurumsal anahtarı kullanır.
2. Geçerli kişisel anahtar kaydedin.
3. Sohbet kişisel anahtarı kullanır (Yapay zekâ hizmeti ayrıntısında *Kişisel*
   sayacı artar).
4. Kişisel anahtarı reddedilecek biçimde yapılandırın.
5. Sohbetin *Kişisel anahtar kabul edilmedi* ile başarısız olduğunu doğrulayın.
6. Kurumsal anahtara **sessizce geçilmediğini** doğrulayın.
7. Kişisel anahtarı kaldırın.
8. Sonraki sohbetin kurumsal anahtarı kullandığını doğrulayın.

**G. Yavaş sağlayıcı yalıtımı**

Kasıtlı olarak yavaş bir akış sürerken anlık görüntüyü yenileyin, görev
listesini açın, bir görevi düzenleyip kaydedin, sayfalar arasında gezinin,
raporları açın ve varlık nabzının sürdüğünü görün. Olağan Rota'nın bekletilmeden
yanıt verdiğini doğrulayın.

**H. Kapasite** (TEST sınırlarını geçici olarak küçültün)

Kullanıcı başına etkin sınırı, küresel etkin sınırı, sıra sınırını, sıra süre
aşımını ve `AI_BUSY`'yi deneyin. Arayüzün *Bilgin şu anda yoğun* uyarısıyla,
çökmeden davrandığını doğrulayın.

**I. Sağlayıcı hataları**

401, 403, 429, süre aşımı, bağlantı reddi, yarıda kesilen akış ve bozuk akışı
deneyin. Kararlı hata iletilerini ve hiçbir yerde anahtar sızmadığını
doğrulayın.

**J. Tarayıcı ve vekil üzerinden akış** (yönetici yapılandırmasından sonra,
gerçek TEST `/bilge` Nginx yolu üzerinden)

1. Tur ve silme isteklerinin aynı kaynak denetiminden geçtiğini doğrulayın.
2. Akışın yanıt tamamlanmadan başladığını doğrulayın.
3. Nginx'in yanıtın tamamını ara belleğe almadığını doğrulayın (metin parça
   parça gelir).
4. Uzun ama geçerli bir üretimin bağlantıyı koruduğunu doğrulayın (canlı tutma).
5. Durdur'un sağlayıcıya kadar ulaştığını doğrulayın.

**K. Sır ve gizlilik denetimi**

Local Storage, Session Storage, istek adresleri, tarayıcının gördüğü başlıklar,
yanıtlar, sunucu konsolu ve Sistem Yönetimi telemetrisini inceleyin. API
anahtarı, ana anahtar, şifreli anahtar alanları ve `Authorization` başlığı
bulunmadığını, telemetride konuşma metni geçmediğini doğrulayın.

### 18.15.1 Aşama 2 gerçek TEST kabulü — 29.09.2026

PR #92 `main` dalına birleştirildikten sonra §18.15'teki elle kabul kapsamı,
gerçek TEST ortamında kullanıcı tarafından uçtan uca uygulandı ve **tamamı
başarılı** sonuçlandı.

Doğrulanan başlıca davranışlar:

- gerçek `/bilge` Nginx yolu üzerinden yanıtın tamamlanması beklenmeden gerçek
  akış ve ara belleksiz vekil davranışı;
- *Standart* ve *Derin düşünme* kipleri, düşünce içeriğinin kullanıcıya
  gösterilmemesi;
- **Durdur**, **Yeniden dene** ve sonraki turda bayat akış parçası kalmaması;
- konuşma geçmişinin panel kapatma/açma ve tam tarayıcı yenilemesi sonrasında
  korunması, doğru sıralama ve yalnız seçilen konuşmanın silinmesi;
- konuşma değiştirirken gönderilmemiş taslağın korunması;
- iki sekmede bayat konuşma dizisinin sessizce üzerine yazılmaması ve yenileme
  sonrası güvenli devam;
- iki farklı Sicil arasında konuşma listesi, okuma, tur gönderme ve silmede tam
  yalıtım;
- kişisel anahtar, kurumsal anahtar ve reddedilen kişisel anahtarda kurumsal
  anahtara sessiz düşmeme sözleşmesi;
- uzun/yavaş yapay zekâ üretimi sürerken anlık görüntü, görev açma/kaydetme,
  sayfa geçişleri ve raporların olağan hızda çalışması;
- güvenli Markdown, kopyalama, izleyen kaydırma, *En yeni* dönüşü, klavye/odak
  ve kipli pencere etkileşimleri;
- uzun üretimde bağlantının korunması, **Durdur** iptalinin uçtan uca işlemesi;
- tarayıcı depoları, istek/yanıt yüzeyi, sunucu günlüğü ve Sistem Yönetimi
  telemetrisinde API anahtarı, `Authorization`, şifreli anahtar alanı veya
  konuşma metni sızıntısı olmaması;
- Aşama 2 kapsam sınırı: yardımcı Rota iş verisine erişiyormuş gibi davranmaz ve
  görev/proje verisini araç olmadan uydurmaz.

Kullanıcı kabulünde yanıt akışı **hızlı**, arayüz davranışı **temiz ve kararlı**
olarak raporlandı. Bu kabulden sonra **Aşama 1 ve Aşama 2 dondurulmuş temel
sözleşmedir**: yalnız somut, yeniden üretilebilir bir kusur bulunursa cerrahi
olarak değiştirilir. **Aşama 3** alan araçları/işlev çağırma yeteneklerini bu
temeli gevşetmeden eklemelidir.

### 18.16 Otomatik sınamalar

| Dosya | Kapsam |
| --- | --- |
| `test/ai-provider-streaming.test.mjs` | Olay akışı çözücüsü, parça sınırları, UTF-8, `[DONE]`, bozuk olay, erken bitiş, sınırlar, akıl yürütme ayıklama; gerçek soketlerle akış isteği, hata durumları, yarıda kopma ve iptal |
| `test/ai-gateway-streaming.test.mjs` | Profiller, kiranın akış boyunca tutulması ve her yolda bırakılması, süre sınırı, sıra, anahtar çözümü ve geri düşmeme, ilk metinden önce yineleme, telemetri |
| `test/ai-assistant-conversations.test.mjs` | Sicil sahipliği, başka Sicil'in erişememesi, silme, yinelenmeyen yeniden deneme, liste ve sayfalar, başlık, sınırlar, bağlam, SQL'in üretimden bağımsızlığı, 0017 eksikliği |
| `test/ai-assistant-routes.test.mjs` | Kimlik, aynı kaynak (vekil başlıkları dâhil), girdi doğrulaması, kipler, akış başlıkları ve olayları, sonlandırıcı hata, iptal, canlı tutma, geri basınç, sızıntı |
| `test/ai-assistant-client.test.mjs` | Tarayıcı akış çözücüsü ve istek sarmalayıcısı |
| `test/ai-assistant-ui.test.mjs` | Durum makinesi, sunum, yazma alanı, kaydırma, güvenli Markdown, panel, Demo Kipi |
| `test/ai-assistant-isolation.test.mjs` | Süren akış sırasında olağan Rota; iki kullanıcının eşzamanlı ve yalıtılmış üretimi |
| `test/ai-architecture-contract.test.mjs` | Aşama 1 sözleşmeleri + Rota AI sınırları, 0017, katman ve stil sahipliği |

### 18.17 Aşama 2 kapsamı dışında kalanlar

- Rota verisine erişen alan araçları (görev arama, proje özeti, gecikmiş
  görevler, iş yükü, hareket arama, SQL aracı, işlev çağırma) — Aşama 3;
- anlamsal gösterim, vektör arama, yeniden sıralama, RAG — Aşama 4;
- yapay zekâ eliyle görev oluşturma, düzenleme, atama, durum/tarih değiştirme,
  onay ya da kayıt — Aşama 5;
- metinden konuşma (TTS), görsel girdi ve görsel üretimi — Aşama 6 (konuşmadan metne sonradan eklendi, §18.18);
- kritik yol (CPM) yorumlama; genel internet araması;
- konuşmayı yeniden adlandırma, yönetici erişimi, konuşma dışa aktarma;
- birden çok uygulama örneği arasında paylaşılan kapasite ve üretim kaydı.

### 18.18 Sesle yazma (konuşmadan metne)

Kullanıcı konuşur, metin yazma alanına gelir, kullanıcı düzeltir ve kendisi gönderir. **Döküm hiçbir zaman kendiliğinden
gönderilmez** ve hiçbir konuşmaya yazılmaz. Arayüz davranışı [Arayüz Davranışları · Sesle yazma](ARAYUZ-DAVRANISLARI.md#sesle-yazma)
bölümündedir.

**Akış**

1. Tarayıcı `MediaRecorder` ile kaydeder, 16 kHz tek kanal 16 bit PCM WAV'a çevirir, baştaki ve sondaki sessizliği atar.
   Sessiz ya da çok kısa sesli kayıt için istek göndermez; süzgeç ses düzeyine bakar, yüksek arka plan gürültüsünü konuşmadan ayıramaz.
2. WAV gövdesi `POST …/assistant/transcriptions` ucuna gider. Yeni uç gereklidir: tur ucu yalnız JSON kabul eder, 64 KiB ile sınırlıdır ve
   konuşmaya yazar.
3. Sunucu sırayla denetler: aynı kaynak → güvenilir Sicil → rehber üyeliği → yapay zekâ açık mı → kullanıcının tek çeviri hakkı → ortam
   türü ve boyut → WAV başlığı, kodlama ve süre.
4. Ağ geçidi `speech.stt` profilini model kaydından çözer. Kapasite kirası, süre sınırı, iptal, kimlik bilgisi ve telemetri gömme
   çağrısıyla aynı yoldan geçer.
5. Bağdaştırıcı `POST {taban}/audio/transcriptions` çağrısını yapar: `file`, `model`, `language=tr`. Yalnız ortak sözleşmenin alanları
   kullanılır; `prompt`, `temperature` ya da `vad_filter` gönderilmez.
6. Yanıt yalnız `{ "text": "…" }` taşır.

Ayrı bir özellik anahtarı yoktur: profil etkin bir modele bağlıysa hazırlık yanıtındaki `speech.available` açılır, değilse mikrofon
görünmez. Yeni bağımlılık, tablo, geçiş, arka plan işi ya da dış hizmet yoktur.

**Sınırlar** (`src/domain/ai/speechInput.js`; tarayıcı da okur, bağlayıcı olan sunucudur)

| Sınır | Değer |
| --- | --- |
| Ortam türü | Yalnız `audio/wav`; 16 kHz, tek kanal, 16 bit PCM, ek bölümsüz |
| Süre | En çok 120 sn (+2 sn durdurma payı), en az 0,1 sn |
| Gövde | 3.904.044 bayt; bildirilen boyut aşıyorsa hiç okunmaz, bildirilmemişse sınırda kesilir |
| Gövde okuma süresi | 60 sn; dolunca `AI_TIMEOUT` (`BODY_TIMEOUT`), aynı kayıt yeniden gönderilebilir. Yolda kesilen yükleme de (HTTP 408, `BODY_INTERRUPTED`) yeniden gönderilebilir |
| Eşzamanlılık | Kullanıcı başına 1, süreç başına 24 kayıt (okuma ve gönderim kopyalarıyla en çok ~190 MB); dolunca `AI_BUSY`. Sağlayıcı çağrısı ayrıca §6 sınırlarına tabidir |
| Model süresi | `speech.stt` profilinin `timeoutMs` değeri, yoksa `MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS` |
| Döküm | En çok 8.000 karakter; uzunu, modelin kendini yinelemesi sayılır ve reddedilir |

**Güvenlik ve gizlilik**

- Ses yalnız isteğin ömrü boyunca bellektedir: dosyaya, veritabanına, günlüğe yazılmaz. Geçici dosya yoktur; başarı, hata, iptal ve süre
  aşımında başvuru bırakılır. Döküm de günlüğe ve ölçüme yazılmaz. Bu güvence Rota içindir: ses, yapılandırılan konuşma hizmetine
  gönderilir ve oradaki saklama o hizmetin politikasıdır.
- Kimliği doğrulanmamış isteğin gövdesi okunmaz. Tarayıcı bağlantıyı keserse sağlayıcı çağrısı da iptal edilir.
- Konuşmaya yetkisi olmayan kurumsal anahtarın 403 yanıtı ve uzun kaydın 413 yanıtı, anahtarın kendisi reddedilmiş ya da hizmet
  bozulmuş gibi sistem sağlığına yazılmaz; hizmetin yanıt verdiğini de göstermez.
- Ses sunucuda denetlenmiş, öteki alanlar sunucunundur: sağlayıcının 400 ve 422 yanıtı kullanıcı hatası değil
  `AI_CONFIGURATION_ERROR` olur. 413 yalnız o kaydın uç için büyük olduğunu söyler: `AI_REQUEST_INVALID`.
- Hata yanıtları kararlı kod ve Türkçe ileti taşır; adres, model adı ve sağlayıcı gövdesi taşımaz.
- Döküm güvenilmez model çıktısıdır: denetim imleri atılır, düz metin olarak yazma alanına girer.
- Ölçümler: `ai.api.assistant.transcription` (ucun tamamı), `ai.provider.transcription` (sağlayıcı çağrısı), `ai.queue.wait`.

**Kurulumda gerekenler**

1. Taban adresin `POST /audio/transcriptions` yolunu sunduğunu, kayıttaki `whisper-large-v3` adıyla doğrulayın. Konuşma modeli başka bir
   adresteyse kurum içi ağ geçidinde bu yola bağlanmalıdır; Rota ikinci bir adres tanımaz.
2. Rota'yı HTTPS ile yayımlayın ve vekildeki gövde sınırını verin ([Nginx](NGINX-ROTA-ON-EKI.md)).
3. 30 saniyeden uzun bir kaydı deneyin: bazı Whisper sunucuları uzun sesi bölmez ve yalnız ilk 30 saniyeyi yazar.
4. Özel adlar, görev kodları ve gürültülü ortamla kabul denemesi yapın.

Ölçümler, denenenler ve DENENMEDİ sayılanlar
[Birleşik Deneyim Yol Haritası · Aşama 8](BIRLESIK-DENEYIM-YOL-HARITASI.md) bölümündedir.

**Metinden konuşma (TTS) kapsam dışıdır.** Kayıttaki `speech.tts.*` profilleri hiçbir kod tarafından kullanılmaz; uç, ayar, düğme ya da
ses çalma yoktur. Ayrı bir tasarım ve uygulama aşaması gerektirir.

### İnceleme düzeltmeleri — 29.09.2026

- Tur isteği `expectedSequence` alanıyla son görülen ileti sırasını bildirir. Sunucu yeni turu eklemeden önce konuşma kilidi altında bu değeri denetler; bayat görünüm `CONVERSATION_STALE` ile reddedilir. Arayüz taslağı korur ve konuşmayı yenileme eylemi sunar. Eski istemciler için alan isteğe bağlıdır; kimlik ve bağlam yine sunucudan gelir.
- Gecikmiş yazım yarışında aynı kullanıcı turuna önceden kaydedilmiş yanıt başarı olarak döner. `done.reconciled=true` yalnızca bu durumda kanonik `assistantMessage.content` alanını taşır; istemci uzunluk ve tur eşleşmesini doğrulayarak geçici akış metnini kayıtlı yanıtla değiştirir.
- Geçmiş listesi, tarama imlecinin geçtiği satırları yalnızca baş sayfadan düştükleri için silmez. Sonraki sayfada değişmez oluşturma anahtarının üst aralığı da taranır; başka sekmede eklenen kayıtlar baş sayfadan düşseler bile bulunur.
- Kipli proje, personel ve takvim günü pencereleri ortak odak tuzağına katılır. Komut paleti; kipli pencereler, bildirim paneli, Sistem Yönetimi ayrıntı çekmecesi ya da kayıt yapan bir pencere açıkken açılmaz (`blocksCommandPalette`); görev çekmecesi engellemez; görev panelinden yardımcıya geçiş panel kapandıktan sonra yapılır.
- Kaydedilmemiş taslaklar konuşma geçişinde korunur. Anahtar değişikliği diğer sekmelere yalnızca gizli veri içermeyen bir değişim işaretiyle bildirilir.

---

## 19. Rota AI: kanıta dayalı alan araçları (Aşama 3)

Ayrıntılı belge: [YAPAY-ZEKA-ALAN-ARACLARI.md](YAPAY-ZEKA-ALAN-ARACLARI.md). Özet:

Rota verisinde plan, seçilen kipin araç profilinde (Standart `chat.tools`,
Derin düşünme `chat.tools.reasoning`) yalnızca `rota_plan` yerel araç çağrısıyla
doğrulanır; metin olarak dönen JSON plan bildirimi kabul edilmez.
Türlü araç/koleksiyon ve semantik boyutlar bağlıysa sunucu olguları aynı
doğrulayıcıyla seçer; belirsizlikte seçimi seçilen kipin modeli yapar.
Standart kipte gerçek `synthesis` ihtiyacı ya da ucuz kurtarmadan sonra kalan
protokol hatası Derin muhakemeye bir kez devredilir; Derin kip kendine
devretmez. Her sağlayıcı takibinden önce güncel erişim doğrulanır (arada iş
yoksa art arda yinelenmez); iptal edilen araç yükü tekrar gönderilmez. Görünür kanıtlı metin kayıttan sonraki açıklama denetimi geçince
gönderilir ve tur telemetrisi bu son kararı kaydeder.

- **Kapsam:** 20 salt okunur araç — görev arama/ayrıntı/toplamlar, proje
  çözümü/künyesi, portföy, iş dağılım ağacı, iş yükü, kişi çözümü, hareket
  geçmişi, tarih değişikliği talepleri, atama koordinasyonu, bildirimler, baz
  plan, bağımlılıklar, tekrar serileri, çalışma takvimi, Outlook teslim durumu,
  plan veri kalitesi, akış öngörüsü. Genel SQL aracı yoktur; hiçbir araç yazma yapmaz.
- **Kimlik ve yetki:** güvenilir Sicil; yetki bağlamı her araç kümesinde
  yeniden okunur ve sabit SQL görünürlüğü anlık görüntüyle aynı kurallarla
  hesaplar. Kısmi kapsam kısmi kalır; gizli görev sayısı sızmaz. Kanıt görev başına kimlik görünürlüğünü de temsil eden kalıcı yetki epoch’una bağlıdır; sonraki küme ve son çizim öncesi okuma değişen erişimde eski kanıtı geçersiz yapar. Bu uygulama denetimi atomik SQL/model/teslim işlemi değildir.
- **Kanıt:** başarılı sonuçlar `R1`, `R2` … ve tur için rastgele olgu öneki
  taşır. Model doğal dili yorumlar, veri okumadan önce isteği türlü olarak
  bildirir (`rota_plan` bağımsız değişkenleri: `{"intent":"rota","language":"tr","request":{"operation":…,"metrics":[…],"entities":[…],"filters":{…}}}`)
  ve kanıttaki olguları seçer (`{"kind":"rota","facts":["R1:data.…"]}`; eski
  türlü iddia biçimi de kabul edilir). Geçerli istek olmadan araç çalışmaz;
  istek veri okunduktan sonra değişmez. Değer, özne, birim ve süzgeç sunucunun
  kendi yetkili yükünden okunur; seçilen olgular bildirilen isteğin ölçü,
  nüfus, varlık, liste ve sıralama koşullarına belirlenimci olarak bağlanır;
  ilgisiz doğru olgu doğrulamayı geçemez. Aşama 3, Türkçe ya da İngilizce
  kullanıcı niyetini regex ya da anahtar sözcükle yorumlamaz; doğal dildeki
  anlamsal çıkarım Aşama 4'te geliştirilecektir. Aşama 3'ün belirlenimci
  mantığı güvenilir yapısal doğrulama, yetki, kanıt bütünlüğü, ölçü hesabı,
  sınırlar ve benzeri nesnel değişmezlerle sınırlıdır. Olgular sunucuya ait şablonlarla paragraf, liste ya da tabloya
  çevrilir ve `【R1】` atfı eklenir. Düzyazı regexleri veya ikinci bir model
  hakem değildir. Uydurma/değiştirilmiş başvuru bir kez düzeltilir; Standart
  kipte gerçek `synthesis` ihtiyacında ya da düzeltme tükendiğinde kurulu Derin
  düşünme profili aynı kanıtla bir kez kullanılabilir; yine olmazsa sabit güvenli ileti
  kaydedilir (`grounding_failed`). Kimlik yalnızca kesin eşleşmedir; belirsiz
  adayları sunucu çizer ve yanıtın tamamı bir aday numarasıysa seçimi kayıtlı
  kimliğe bağlar; sözcükle anlatılan seçimi yorumlamaz. Modelin `general/rota` önerisi kanıt sınırını kapatamaz. `source: rota` varsayılanında yalnızca doğrulanmış olgular/güvenli son iletiler; kullanıcı `source: general` seçtiğinde veri okumayan genel akış kullanılır. Aday seçimi, `not_found` ve `unavailable` ayrı bitişlerdir. Araç başına kanonik iddia yolları sunucuya aittir; serbest metin izdüşümü veri okunmadan seçilir ve seçilmemiş alanlar model/kanıt kaydından önce çıkarılır. Gecikme/saat/para birimleri ve null/tamlık anlamları sunucuda çizilir.
- **Döngü ve sınırlar:** en fazla 4 araç turu, turda 5 / toplam 12 çağrı,
  çağrı başına 8 sn, toplam araç SQL süresi 25 sn, sonuç 16 KiB; ayrı araç SQL
  kapısı (1 eşzamanlı, Sicil başına 1). Tur tek kapasite kirası ve tek süre
  sınırıyla yürür (`aiGateway.runToolSession`). Görev/baz plan/katalog 20 000, sorumluluk/yetki ilişkisi 200 000, süzülmüş ham hareket 20 000 sınırı max+1 ile korunur. Hareket başına en yeni 2 ayrıntı ve JSON başına 8192 karakter okunur; metin kişi çözümü 2000 Sicil ile sınırlıdır. Bildirim geçmişi kaynak başına 1000+1 yoklar, taşmada kesin sayaç yerine null verir. İş akışları tur başına 1000 kayıtlık anlık görüntü, görev listeleri veri özetine bağlı imleç kullanır. Araç profili çıktı sınırları 4096 / 8192 belirteçtir. Kesik bir plan için tam plan çağrısı, kesik kanıt seçimi için daha kısa bir seçim istenir. İkisi aynı onarım hakkını paylaşır. Çıktı sınırına yalnızca akıl yürütmeyle ulaşıldığında uygun bir devir varsa aynı modelden iddia onarımı istenmez. Devir de böyle biterse yeni bir devir açılmaz. Bildirilen istek kanıttaki olguları tek anlamlı belirliyorsa seçimi sunucu aynı doğrulamayla yapar ve ayrı model seçim turu olmaz; tur yapısı içeriksiz `ai.grounded.turn` olayında izlenir (`docs/YAPAY-ZEKA-ALAN-ARACLARI.md`, “Tur bütçesi ve sunucu seçimi”).
- **Akış:** `accepted.rotaData`, `status` evreleri `tools` (+ veri alanı
  konusu) ve `verifying`, `revise` olayı, `done.assistantMessage.content` ve
  `evidence`. Aşama 3 model protokolü tamponlanır; yalnızca doğrulanmış son
  metin gösterilir. Tamponlanan protokol teslim edilmiş metin sayılmaz; sağlık/partial hata bilgisi bunu korur. Araç bayrağı kapalı Aşama 2 genel akışı değişmez.
- **Kalıcılık:** yalnızca atıf yapılan kanıtlar yanıtla aynı kısa işlemde
  `MR_AiMessageEvidence` (0018) tablosuna yazılır; iletiyle birlikte silinir.
  Açma, tekrar ve uzlaştırmada güncel epoch kontrol edilir; uyuşmayan/eski
  kanıtın metni ve özetleri açıklanmaz. Aday seçimi yalnızca yetkili minimal
  yapılandırılmış referanslarla sonraki tura taşınır.
- **Gözlem:** araç çağrıları, kanıtlı yanıt sonuçları, Standart → Derin düşünme
  devirleri (neden, modeller, kanıtın yeniden kullanımı, sonuç) ve boş yanıt
  tanıları içeriksiz ölçülür; sağlık bileşeni kayıt defteri, 0018, araç
  profilleri ve araç hizmet hatalarında uyarır.
- **Dağıtım:** 0018 → model kaydında `chat.tools` / `chat.tools.reasoning` →
  bayrak kapalıyken yayın → `MERGEN_ROTA_AI_TOOLS_ENABLED=true` → Sistem
  Yönetimi denetimi → elle kabul. Geri alma: yalnız Aşama 3 özelliği geri
  alınacaksa bayrağı kapatmak yeterlidir; Aşama 3 öncesi uygulama sürümüne
  dönülürse model kaydı da önceki JSON'a döndürülmeli veya `chat.tools` /
  `chat.tools.reasoning` profilleri kaldırılmalıdır.

---

## 20. Rota AI: anlamsal katman (Aşama 4)

Ayrıntılı belge: [YAPAY-ZEKA-ANLAMSAL-KATMAN.md](YAPAY-ZEKA-ANLAMSAL-KATMAN.md). Özet:

- **Yol haritası (dondurulmuş):** 4A anlamsal temel ve değerlendirme → 4B gerçek
  anlamsal erişim ve yeniden sıralama → 4C akıllı planlayıcı ve zayıf model
  doğrulaması → 4D insan kalitesinde yanıt ve kurum içi yakınsama. Değişiklik
  yalnızca ölçülmüş gerekçeyle ve belge bilinçli olarak güncellenerek yapılır;
  Aşama 4, 4D ile biter.
- **Güven sınırı:** kimlik, yetki, görünürlük, SQL, hesap ve kanıt Aşama 3'te
  kalır. `embedding` ve `rerank` profilleri yalnızca sunucuya ait katalogdan
  aday önerir; anlamsal benzerlik yetki değildir, model çıktısı kanıt değildir.
- **4A (uygulandı):** `src/domain/ai/semanticContract.js` model çıktısını
  güvenilmez veri olarak doğrular (biçim, sayı, dizin, boyut, sonluluk),
  katalog/uzay/dizin parmak izleriyle bayat gömmeyi reddeder ve belirlenimci,
  sınırlı sıralama yapar; `semanticEvaluation.js` 120 vakalık sentetik Türkçe
  kıyas kümesini, ölçüleri ve sınırlı koşucuyu tanımlar. Gerçek model
  nitelendirmesi CI dışında elle çalıştırılır (`scripts/semantic-evaluation.mjs`,
  `scripts/semantic-model-qualification.py`).
- **4B (uygulandı):** `semanticRetrieval.js` sorguyu kayıttaki `embedding`
  profiliyle ağ geçidinden (`embedTexts`, ön işleme önekleri kayıttan) gömer,
  sunucuya ait 20 araçlık kataloğun süreç içi dizininde (anahtar başına tek
  uçuşlu kurulum, 4A kimliğiyle yeniden kullanım, boyut geçişinde yeniden
  kurulum, kalıcılık/vektör veritabanı yok) en çok 10
  aday bulur ve yalnızca bu adayları `rerank` profiliyle (`rerankTexts`)
  yeniden sıralar. Yeniden sıralama düşerse doğrulanmış ilk aşama, gömme
  düşerse danışmanlık yoktur; çağıranın iptali iptal kalır. Gömme ve yeniden
  sıralama çağrıları sohbetle aynı kimlik, kapasite, süre sınırı, dar yineleme
  ve telemetri kurallarından geçer; sunucuya ait katalog gömmesi kullanıcının
  payını ve anahtarını değil sunucu kapasite anahtarını ve **kurumsal
  anahtarı** kullanır (kurumsal anahtar yoksa dizin kurulmaz). Beklenen
  model/hizmet hataları dışındaki iç hatalar (ör. açık SQL işlemi) yukarı
  taşınır. Üretim yolundan nitelendirme (uygulama dizininden; `.env.local`
  okunur): `node scripts/semantic-evaluation.mjs live --json`.
- **4C (uygulandı; kabul kapısı açık):** `semanticPlanning.js` adayları kayıt
  defterine karşı doğrulayıp planlayıcıya danışman not olarak verir (araç
  kümesi ve sırası değişmez). Planlayıcı veri okumadan türlü karar verir
  (`rota_plan`: rota / clarify / abstain / general, en çok 3 bölüm);
  açıklama, çekimserlik ve Genel sohbete yönlendirme sıfır SQL ile sunucu
  metnidir. Geçerli `general` kararı ek model turu olmadan `general_redirect`
  sonucuyla biter. Bağımlı sıralama bölümleri sınırdaki eşit kayıtları korur;
  ilk üç kayıt sınırı ve eksik kalan kayıt açıklaması bundan sonra uygulanır. Değerlendirici
  `scripts/planner-evaluation.mjs`; tarihsel Haiku 4.5 88/117 ölçümü
  düzeltilmiş kapıdan önceye aittir. Güncel kabul ölçümü bekliyor:
  120/120 + zorunlu ek 19/19; ayrıntı ve bekleyenler anlamsal katman §12.
- **4D (uygulandı; kurum içi kabul açık):** doğrulanmış yanıtın KANITA BAĞLI ANLATIMI. Sunucu neyin doğru olduğunu
  belirler: doğrulanmış olgulardan önermeleri (`P#`: sayım, en büyük/en küçük, ortalama, bir haftayı aşan gecikme, proje
  yoğunlaşması, tarih aralığı, çoğunluk ya da en büyük grup, tamamlanma, toplam, döküm), sunucu tonlarını ve başlık
  adaylarını belirlenimci olarak türetir ve cümlelerini kendisi yazar (`src/domain/ai/groundedPropositions.js`). Model
  doğrulanmış önermelerin nasıl anlatılacağını seçer: kapalı düzende (`{"blocks":[...]}`: `title`, `say`, `note`,
  `rows`, `chart`, `details`) başlığı, analist paragrafında hangi önermelerin hangi sırayla söyleneceğini, tema renkli not
  kutusunu ve hangi tabloya/grafiğe yönlendirileceğini
  (`src/domain/ai/groundedComposition.js`, `src/server/ai/assistant/answerComposition.js`). **Aşama 4E kalite
  yakınsamasında** model önerme sırasını ve paragrafları seçer; olgular tam sunucu yuvalarıdır (`{P#}`).
  Yalnızca kapalı sunucu geçişleri kabul edilir; serbest model sözcükleri doğrulanmış olgu sayılmaz ve güvenli
  geri dönüşe gider — ayrıntı: [YAPAY-ZEKA-ANLAMSAL-KATMAN.md §15](YAPAY-ZEKA-ANLAMSAL-KATMAN.md).
  Doğrulama kimlik, tür, sıra, bölüm sahipliği ve kapalı anlatım sözleşmesidir; dil sezgisi kullanılmaz. Düzen turu araçsızdır.
  Akıl yürütme yeteneği tanımlı olmayan profilde kısa, dengeli ve ayrıntılı düzen sınırları sırasıyla 1200, 1800 ve
  3000 belirteçtir. Akıl yürütme yeteneği tanımlıysa profil bütçesi korunur. Hiçbir tur profil sınırını aşamaz.
  Sağlayıcı yalnızca akıl yürütme döndürürse sunucu doğrulanmış olguları mevcut düzenle sunar. Son yetki ve
  kaynak denetimleri korunur. Boş tamamlama kaydı ve bitiş nedeni tanı için kalır. Diğer yapısal retler,
  boş yanıtlar veya kesik düzenler süre yeterliyse yalnızca önerme sayfasıyla bir kez Derin düşünmeye
  devredilebilir. Doğrulanamayan düzenin yerine doğrulanmış sunucu anlatımı kullanılır. Planlayıcı
  devri temiz yeniden planlamadır: zayıf modelin reddedilen planı, onarım izleri ve kanıtı atılır, Derin kanonik
  başlangıçtan planlar. Akış evresi `composing`
  ("Yanıt yazılıyor…"). Kapalı grafik tanımı (`rota-chart`, çubuk/halka) sunucuda kurulur, istemcide yeniden
  doğrulanır ve yalnızca yanıtın kanıtına bağlıysa çizilir. Bilgin sayfa ile dok
  arasında aynı bileşenle geçer (konuşma, taslak ve süren yanıt korunur). Tur başına tek içeriksiz tamamlanma
  satırı (`ai.grounded.turn`: `presentation`, `usage`, `escalation`). Kullanım toplamı, turdaki model çağrılarının bildirdiği belirteç sayılarının toplamıdır. Tek çağrı maliyeti için `rounds` alanına bakılır. Sunum ve grafik sayaçları yalnızca gerçekten teslim edilen kendi yanıtını sayar; kayıtta/teslimde hata veya son anda yanıt değişimi olursa girişimdeki sunum sayılmaz, model turu ölçümleri korunur. İşletim anahtarı
  `MERGEN_ROTA_AI_ANSWER_COMPOSITION` (varsayılan açık). Haiku 4.5 vekil ölçümü ve kurum içi kabul yolu: anlamsal
  katman §13.

### Bilgin kanıtlarının geri dönüş ve takip sınırları

Kanıt satırı önce özgün biçimiyle yazılır. Sınır aşılırsa mevcut sıkıştırılmış
nüfus ve sonuç biçimleri kullanılır. Eski okuyucu sıkıştırılmış sonuçtan kısmi
proje erişimini doğrulayamazsa yanıtı gizleyebilir. Geri dönüş öncesinde
`MERGEN_ROTA_AI_TOOLS_ENABLED=false` ile yeni araç turlarını durdurun.
Var olan kayıtları dönüştürmeyin. Uyumlu okuyucuyu geri yükledikten sonra
geçmişi güncel yetkilerle yeniden açın. Anahtar eski okuyucuya çözme yeteneği
kazandırmaz. Geçmiş okumalarında ilk pencere 2 MiB ile sınırlıdır. Pencere
dışındaki iletilerin tekil okuması da aynı süre bütçesine tabidir.

Takip kapsamı ve analiz bağlamı ayrı değerlendirilir. Birlikte sığmazlarsa
başka bir atıflı kanıt satırı veya kayıpsız sıkıştırma denenir. Yalnız sonuç
verisini atarak sığan bağlam için yetki doğrulamasında gerekebilecek veri
atılmaz. Böyle bir durumda görevleri veya ölçütleri yeniden belirtmek gerekir.
Kısmi liste tam küme değildir. Tek listeye ait ilk on görünür satırın sıralı
adayları mevcut zarfa sığarsa tek görev güncel erişimle yeniden okunabilir.
