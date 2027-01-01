# Rota AI · Kanıta Dayalı Alan Araçları (Aşama 3)

Bu belge Rota AI'nin MERGEN Rota verisini **yetkili, salt okunur ve kanıta
dayalı** biçimde yanıtlamasını sağlayan Aşama 3'ü anlatır: sunucuya ait araç
kayıt defteri, 20 alan aracı, kanıt kimlikleri ve atıf doğrulaması, sınırlı
araç döngüsü, kanıt kaydı (0018), akış protokolüne eklenenler, arayüz,
gözlemlenebilirlik, dağıtım ve kabul.

Aşama 1–2 temelleri (güvenilir Sicil, anahtar yönetimi, sağlayıcı soyutlaması,
model kaydı, `aiGateway`, kapasite, akış, konuşma geçmişi) için bkz.
[YAPAY-ZEKA-PLATFORMU.md](YAPAY-ZEKA-PLATFORMU.md). Aşama 3 bu temelleri değiştirmez; yalnızca
sınırlı ve sınanmış uzantılar ekler (§15).

**Dört ilke:**

1. Dil ve akıl yürütme modelindir; **olgular, yetkiler ve hesaplar Rota sunucu
   kodunundur.**
2. Rota bir olguyu yetkili kanıtla kanıtlayamıyorsa Rota AI o olguyu **söylemez.**
3. Model hangi kayıtlı salt okunur aracı çağıracağını seçebilir; **hangi
   veritabanı erişimine sahip olacağını seçemez.**
4. Gösterişli bir yanıttan önce **doğru, yetkili ve yeniden üretilebilir** bir
   yanıt gelir.

---

## 1. Kalıcı sınırlar

- **Genel SQL aracı yoktur ve eklenmeyecektir.** Model SQL üretemez; üretilen
  hiçbir metin sorgu olarak çalıştırılmaz. Modele SQL Server şeması, bağlantı
  bilgisi ya da kimlik bilgisi verilmez. Bütün SQL, MERGEN Rota'nın sabit ve
  parametreli sunucu kodudur (`src/server/ai/tools/rota/rotaToolQueries.js` ya
  da var olan okuma hizmetleri). Bu, AI-PLATFORM §14'teki kalıcı kuralın
  devamıdır ve `test/ai-architecture-contract.test.mjs` ile korunur.
- **Kimlik her zaman güvenilir Sicil'dir.** Hiçbir araç `sicil`,
  `currentUserSicil`, `actorSicil`, `userSicil`, `authenticatedUser`, `user`,
  `userId`, `username`, `role`, `isAdmin`, `accessLevel` gibi kimlik/yetki
  alanını ya da `sql`, `query`, `where`, `orderBy`, `column(s)`, `table`,
  `select`, `filterSql` gibi sorgu alanını bağımsız değişken olarak kabul
  edemez; kayıt defteri böyle bir şemayı yüklemez.
- **Güvenlik amacıyla ad eşleştirilmez.** Kişi ve proje yalnızca kimlikle
  (Sicil, proje kimliği) süzülür; ad yalnızca aramadır. Aynı adlı birden çok
  kişi "belirsiz" döner ve model tahmin etmez.
- **Araçlar salt okunurdur.** Hiçbir araç görev oluşturamaz, düzenleyemez,
  durum ya da tarih değiştiremez, atama yapamaz, talep açamaz ya da karara
  bağlayamaz, Outlook aboneliği ekleyip kaldıramaz, bildirimi okundu
  işaretleyemez, tercih değiştiremez. Bildirimler yapay zekâ okudu diye okundu
  sayılmaz.
- **Tarayıcı hiçbir zaman anahtar almaz;** araç adı, bağımsız değişkeni, SQL,
  bağlantı dizesi, yığın izi ya da sürücü hatası hiçbir akış olayında,
  yanıtta ya da kayıtta bulunmaz.
- **Özellik isteğe bağlıdır.** `MERGEN_ROTA_AI_TOOLS_ENABLED` kapalıyken
  (varsayılan) Rota AI Aşama 2'deki genel sohbet yoluyla bire bir aynı çalışır.

---

## 2. Mimari

```
Tarayıcı ── POST /assistant/turns ──► assistantService.prepareAssistantTurn
                                         │  kanıta dayalı yol kullanılabilir mi? (§3)
                                         ▼
                              aiGateway.runToolSession        tek kapasite kirası, tek süre
                                         │                      sınırı, tek kimlik bilgisi
                                         ▼
                              groundedAnswer.runGroundedTurn  sınırlı döngü (§7)
                               │         │
          session.round() ◄────┘         └──► toolExecutor.runRound   sınırlar, önbellek (§8)
     (sağlayıcı: streamToolCompletion)              │
                                                    ▼
                                     araç işleyicisi (20 araç, §10)
                                                    │
                          toolContext ── yetki bağlamı (küme başına yeniden okunur)
                                     └── araç SQL kapısı ──► rotaToolStore (sabit SQL)
                                                           └► var olan okuma hizmetleri
                                                    │
                                         kanıt defteri (R1, R2 …)
                                                    ▼
                         belirlenimci doğrulama → (tek düzeltme) → güvenli ileti
                                                    ▼
                    kısa işlem: yanıt + atfedilen kanıt (0018) → done olayı
```

- Model turları ve araç yürütmesi **SQL işlemi dışında** çalışır; her model
  turundan önce açık işlem olmadığı yeniden doğrulanır. Yanıt ve kanıt, yanıt
  doğrulandıktan sonra tek kısa işlemde yazılır.
- Kapasite kirası, süre sınırı ve kimlik bilgisi tur başına **bir kez** alınır;
  araç turları arasında yeniden kuyruğa girilmez. Kira hangi yolla biterse
  bitsin tam bir kez bırakılır.

### Modül haritası

| Modül | Sorumluluk |
| --- | --- |
| `src/server/ai/tools/toolRegistry.js` | Kayıt defteri: ad, sürüm, konu, kanıt türü, açıklama, yetki belgesi, katı şema, yasak alanlar, işleyici; modele giden katalog |
| `src/server/ai/tools/toolArguments.js` | Katı JSON şeması doğrulaması (tür, enum, aralık, biçim, bilinmeyen alan, boyut) |
| `src/server/ai/tools/toolExecutor.js` | Sınırlı yürütücü: tur/çağrı/süre/boyut sınırları, önbellek, sonuç zarfı, kanıt kaydı |
| `src/server/ai/tools/toolContext.js` | Tur bağlamı: güvenilir Sicil, Türkiye günü, küme başına yetki bağlamı, SQL süresi muhasebesi |
| `src/server/ai/tools/toolSqlGate.js`, `toolLimits.js` | Araç SQL kapısı ve sabit sınırlar |
| `src/server/ai/tools/toolErrors.js` | Güvenli hata sınıfları |
| `src/server/ai/tools/evidenceLedger.js` | Tur başına kanıt defteri ve kalıcılık satırları |
| `src/server/ai/tools/rota/*` | 20 aracın işleyicileri, kapsam kuralları, sabit SQL ve tek SQL sahibi depo (`rotaToolStore.js`) |
| `src/domain/ai/evidenceContract.js` | Sunucu ve tarayıcının ortak kanıt/atıf sözleşmesi (saf) |
| `src/domain/ai/evidenceIntent.js` | Veri okunmadan bildirilen yönlendirmenin (dil, türlü istek, dönem) yapısal ayrıştırıcısı; doğal dili yorumlamaz |
| `src/domain/ai/requestContract.js` | Türlü istek ile seçilen olguların belirlenimci uyumu: ölçü kapsamı, nüfus, varlık, liste ve sıralama bütünlüğü (saf) |
| `src/server/ai/tools/requestDeclaration.js` | İstek şeması (araçlarla aynı süzgeç sözlüğü ve kapalı ölçü sözlüğü), güven kaynağı denetimi, varlık bağlama ve kanıtın nüfus dizini |
| `src/domain/ai/claimableEvidence.js` | Araç başına kanonik iddia yolları; her yolun açık ölçüsü, ölçme birimi ve özellik/toplam sınıfı |
| `src/server/ai/tools/toolScope.js` | İlk başarılı çağrının süzgeçleri, güvenilir varlık kimlikleri ve metin izdüşümüyle takip sınırı |
| `src/server/ai/tools/toolResultPolicy.js`, `toolResultText.js` | Araç başına sayılabilir koleksiyonlar, kısaltma ve metin tamlığı |
| `src/domain/ai/evidenceFacts.js`, `evidenceVerification.js` | Türlü alan olguları, kayıt/alan/değer doğrulaması ve sunucuda güvenli yanıt çizimi |
| `src/server/ai/assistant/groundedPrompt.js`, `groundedAnswer.js` | Sunucuya ait yönerge ve sınırlı, doğrulanan döngü |

---

## 3. Kanıta dayalı yol ne zaman kullanılır?

Kaynak seçimi kullanıcıya aittir: **Rota verisi** (varsayılan) doğrulanmış
olgular verir; **Genel sohbet** Rota verisi okumayan Aşama 2 akışını kullanır.
İstek `source: rota|general` taşır; eksik değer `rota` kabul edilir. Araç
bayrağı açıkken veri yolu hazır değilse sabit `unavailable` yanıtı verilir,
model düzyazısına sessiz geçiş yapılmaz. Bayrak kapalıyken Aşama 2 değişmez.
Veri yolunun dört önkoşulu vardır:

1. `MERGEN_ROTA_AI_TOOLS_ENABLED=true`;
2. seçilen kipin araç profili kurulu ve yetenekli: Standart → `chat.tools`,
   Derin düşünme → `chat.tools.reasoning` (profil `chat` + `tools`
   yeteneği ister; akıl yürütme profili ayrıca `reasoning`);
3. araç kayıt defteri geçerli;
4. kanıt tablosu (0018) kurulu. Gözlem önbelleğe alınır: "hazır" 15 dk,
   "eksik" 60 sn geçerlidir; bilinmiyorsa konuşma kapısından tek küçük sorguyla
   (satır okumadan) denetlenir.

Hazırlık yanıtı (`GET /assistant`) özellik açıkken ek bir `rotaData` alanı taşır:

```json
{ "enabled": true, "available": false, "reason": "EVIDENCE_SCHEMA_MISSING",
  "modes": [{ "id": "standard", "available": true }, { "id": "deep", "available": true }] }
```

`reason`: `TOOL_REGISTRY_INVALID`, `PROFILE_UNAVAILABLE`,
`EVIDENCE_SCHEMA_MISSING` ya da geçici şema denetimi hatalarında
`EVIDENCE_SCHEMA_UNKNOWN`. Özellik kapalıyken alan hiç bulunmaz.

---

## 4. Araç kayıt defteri ve bağımsız değişkenler

Her araç sunucuda şu künyeyle kayıtlıdır: ad (`rota_` ile başlar,
`/^rota_[a-z]+(?:_[a-z]+){0,4}$/`), sürüm, konu (arayüzdeki ilerleme metni),
kanıt türü, 20–700 karakterlik açıklama, **yetki anlambilimi belgesi**, katı
JSON şeması (`additionalProperties: false`), işleyici ve süre sınırı. Kayıt
defteri yüklenirken doğrulanır; sorunlu kayıt defteri Rota verisi yolunu
kapatır (`TOOL_REGISTRY_INVALID`), genel sohbet çalışmaya devam eder.

Bağımsız değişkenler model metnidir ve **güvenilmez**:

- en fazla 8 KiB; JSON nesnesi olmalıdır;
- bilinmeyen alan, yanlış tür, enum dışı değer, aralık dışı sayı, geçersiz
  tarih (`YYYY-MM-DD`, gerçek takvim günü), geçersiz kimlik (GUID) ve eksik
  zorunlu alan reddedilir; `null` "verilmemiş" sayılır;
- hata ayrıntısı yalnızca alan yolunu ve nedeni taşır (`$.limit:range`,
  `$.dateFrom:reversed`); modelin gönderdiği değer geri yansıtılmaz;
- serbest metin (ör. arama metni) SQL'e yalnızca **parametre** olarak girer ve
  `LIKE` kullanılmaz (`CHARINDEX` ile büyük/küçük harf ve aksan duyarsız kaba arama; kesin eşleşmede noktasız `ı` ayrı kalır): `%`, `_`,
  `[` ve `' OR 1=1 --` gibi girdiler düz metindir.

---

## 5. Yetki

Araçlar yeni bir yetki modeli **kurmaz**; Rota'nın var olan anlamını kullanır
(bkz. [YETKILENDIRME-MODELI.md](YETKILENDIRME-MODELI.md)):

- Yetki bağlamı `loadAuthorizationContext` ile okunur ve `buildRotaScope` ile
  sabit SQL'e parametre olarak verilir; görünür görevler SQL içinde anlık
  görüntüyle **aynı kurallarla** yeniden hesaplanır: sistem yöneticisi → bütün
  etkin projeler; kurumsal proje rolü, manuel sahip ve FULL/READ hibesi →
  projenin bütün görevleri; kısmi (PARTIAL) erişim → yalnızca oluşturduğu,
  sorumlusu olduğu ya da yönetim kapsamındaki çalışanın görevleri.
- Eş sorumluların kimliği anlık görüntüyle aynı kuralla gösterilir: kısmi
  görünümde başkasının kimliği yalnızca kullanıcı görevin kendi sorumlusuysa
  (ya da kişi yönetim kapsamındaysa) açılır; aksi hâlde "kimliği gösterilemeyen
  sorumlu" olarak temsil edilir, kişi olarak atfedilmez. Atama durumu
  yalnızca kullanıcıya açıklanabilen atamalardan türetilir: `visible`
  (görünür sorumlu), `unresolved` (açıklanabilen ama dizinde çözülemeyen
  atama), `unassigned` (kimlik tabanı açık — FULL/READ ya da oluşturan —
  olup hiç ataması olmayan görev) ve `undisclosed` (kimlik tabanı kapalı
  görevde açıklanabilen atama yok). Kimlik tabanı kapalı görevde gizli atama
  ile hiç atama olmaması ayırt edilemez: ikisi de nötr `undisclosed`
  durumundadır. "Sorumlusuz" süzgeci, sorumlu grubu, iş yükü ve kalite
  sayımları gizli atamanın varlığını ne ekleyerek ne düşürerek yansıtır.
  Dizinde çözülemeyen atama ayrı kalite denetimidir.
- Bağımlılıklar ve baz planlar yalnızca projede **FULL** erişimde açıktır;
  diğer düzeylerde araç `UNSUPPORTED_SCOPE` döner.
- İş dağılım ağacı: FULL/READ/kendi görev kapsamında katalog; yalnızca yönetim
  kapsamıyla görülen projede yalnızca görünür görevlerin düğümleri ve ataları.
- **Görünmeyen kayıt ile var olmayan kayıt ayırt edilemez** (`NOT_FOUND`).
- Yetki bağlamı her araç kümesinde (model yanıtı başına) **yeniden okunur** ve
  kümedeki çağrılar arasında paylaşılır: yetki tur ortasında kaldırılırsa sonraki
  küme yeni kapsamla çalışır. Oturumdaki Sicil tur sırasında değişirse tur
  sonlandırılır.
- **Kısmi kapsam kısmi kalır.** Toplamlar yalnızca görünür görevler üzerindedir;
  gizli görevlerin sayısı, adı ya da varlığı hiçbir alanda (toplam, sayfa,
  grup, "diğer" kovası) sızmaz. Sonuç `scope.kind = authorized-task-subset`
  taşır; kısmi kapsamlı kanıta atıf yapan her yanıta sunucu sabit kapsam
  notunu ekler (§6.4).
- **Sistem yöneticisi.** Yönetici bayrağı taşıyan kullanıcının etkin erişimi,
  `FULL` ve `SYSTEM_ADMIN` yüklemeden SQL’de etkin proje koşuluyla uygulanır.
  AI yetki yüklemesi bütün projeleri/görevleri numaralandırmaz; odaklı okuma
  ve kanıt doğrulaması yalnızca istenen kimlikleri sorgular. Proje adı/kodu
  araması da proje nüfusu sınırından önce uygulanır.
- **Toplu nüfus.** Sayı, oran, dağılım ve grup gibi toplu olgular yalnızca
  onları oluşturan görevlerin **tamamı** kullanıcının güncel yetkisiyle
  görülebiliyorsa açıklanır. Araç saydığı görev nüfusunu kanıta bağlar; son
  çizimden önce ve kayıtlı yanıt yeniden açılırken yalnızca yükte listelenen
  satırlar değil, nüfusun tamamı analiz sınırı büyüklüğündeki parçalarla (en
  fazla 20 000 görev/SQL deyimi) yeniden doğrulanır. Konuşma genelinde
  parça sayısı eşiği yoktur; her yanıt bağımsız doğrulanır. Yeniden açılışın
  toplam süre bütçesi 25 sn, yanıt başına 8 sn’dir; süre/hizmet hatası yalnızca
  denetlenemeyen yanıtı geçici olarak gizler. Boş projeler dahil sayılan proje
  nüfusu da güncel etkinlik ve yetki koşullarıyla denetlenir. Nüfus kalıcı kanıtta proje başına sıkıştırılmış görev
  kimlikleriyle saklanır; 32 000 karakterlik kayda sığmazsa kanıt kalıcı olarak
  "doğrulanamaz" işaretlenir: bu turda doğrulanan yanıt gösterilir, sonraki
  açılışlarda metin sabit bir açıklamayla gizlenir.


Kimliklerin kaynağı kapsam denetiminin parçasıdır. İlk turdaki proje/görev/WBS/
baz plan kimliği kullanıcının güncel iletisinde açıkça bulunmalı; Sicil bir
Sicil seçicisi olarak belirtilmelidir. Adlar yalnızca bu iletideki bütün
ifadeden yapılan kesin aramayla veya sunucunun numaralı açıklama seçimiyle
kimliğe dönüşür. Önceki ilgisiz konuşma, modelin ürettiği kimlik, görev
künyesindeki proje/eş sorumlu ve bildirim metni yeni nüfus açamaz. Sonraki
arama önceki metni koruyarak daralır; kullanıcıdaki başka bir ifade önceki
aramayı değiştiremez. Görev listesindeki kimlikler aynı dondurulmuş nüfustaki
görev ayrıntılarına izin verir, üst projenin bütününü açmaz. Takip ayrıntısına
yalnızca sonucun kayıtlı takip yollarındaki görev kimlikleri açılır (görev
listesi satırı, bağımlılık, tekrar serisi ve son tamamlanan yineleme, hareket,
talep, Outlook ve bildirim satırı); toplu grup anahtarları ve aday listeleri
kimlik değildir. Portföy özeti yalnızca `source: all` iken bütün görünür görev
nüfusuna geçiş kökü olur; kaynağa göre daraltılmış portföy, kaynak süzgeci
olmayan görev analitiğini açamaz.

**Türlü istek sözleşmesi.** Sunucu kullanıcının cümlesinden ölçü, varlık,
dönem ya da sıralama çıkarmaz. Model veri okumadan önce isteği türlü olarak
bildirir. Seçilen kipin araç profili (Standart `chat.tools`, Derin düşünme
`chat.tools.reasoning`) `rota_plan` yerel çağrısında isteği ve ilk okuma
planını birlikte taşır; normal asistan metni gerekmez. Plan aracı salt okunur
araçlarla birlikte sunulur: okuma çağrıları `calls` içinde ya da aynı yanıtta
doğrudan verilebilir (aynı çağrı bir kez çalışır). Yerel çağrı yerine metin
olarak dönen aynı plan (tek JSON nesnesi: `calls` taşıyan yönlendirme
bildirimi, planın kendisi ya da `{"name":"rota_plan","arguments":…}`; tek kod
çiti veya tek `<tool_call>` zarfı içinde olabilir) aynı doğrulamadan geçer.
Eksik `layout` `auto` sayılır. Eksik `population`, planın istenen ölçüleri
taşıyan tek çağrısından tamamlanır; tamamlanamazsa plan veri okunmadan
`$.population:required` ile reddedilir:

```json
{"intent":"rota","language":"tr","request":{"operation":"value","metrics":["tasks.total"],"population":{"tool":"rota_task_search"},"layout":"auto","filters":{"status":["in_progress"],"assignee":"me"}},"calls":[{"name":"rota_task_search","arguments":{"status":["in_progress"],"assignee":"me"}}]}
```

`request.population.tool` nüfusu üreten aracı, `collection` list/rank için
tam kanonik koleksiyonu bağlar. `sort`, analitik `groupBy`, WBS `depth` ve
korumalı arama `textFields` boyutları ilgili durumda açıkça bildirilir.
`layout` auto/list/table; `fields: [{metric, tool, path}]` somut alt alan ve
toplam/satır düzeyini; `bindings: [{metric, entity: 0}]` çok varlıklı ölçü
eşlemesini bağlar. `reasoning: synthesis` yalnızca gerçek muhakeme ihtiyacıdır.
Eski route JSON bildirimi de kabul edilir; belirsiz eski bildirimler sunucu
seçimini açmaz. Geçerli istek ve araç bağımsız değişkenleri doğrulanmadan veri
okunmaz.

- `operation`: `value` (değerler, toplamlar ya da bir kaydın alanları), `list`
  (listenin bütün satırları) ya da `rank` (`rank: {metric, order, limit}`;
  yalnızca sayı ve tarih gibi sıralanabilir ölçüler).
- `metrics`: `claimableEvidence.js` kayıt defterinin kapalı ölçü sözlüğü. Her
  iddia edilebilir yolun tek ölçüsü, açık ölçme birimi (`tasks`, `days`,
  `hours`, `percent`, `date` …) ve özellik/toplam sınıfı vardır; birim alan
  adından tahmin edilmez. Planlanan/gerçekleşen saat ve tarih, termin/takvim
  günü/gecikme, ilerleme/tamamlanma oranı ayrı ölçülerdir.
- `entities`: `project|task|person|wbs|baseline`; `text` kullanıcının
  iletisinde geçen ifade, `id` kullanıcının yazdığı ya da sunucunun açıklama
  seçiminde bağladığı kimliktir.
- `filters`: araç şemalarıyla aynı sözlük (görev durumu, öncelik, termin,
  tarih alanı/aralığı, `period`, `assignee: me|unassigned`, oluşturan,
  kilometre taşı, arama metni; talep sekmesi/durumu; portföy kaynağı; hareket
  kapsamı/türü).
- Bir koşula uyan kayıtların sayısı o nüfusun toplamıdır (`tasks.total` ve
  koşul `filters` içinde); `tasks.overdue` ve `tasks.open` proje, kişi ya da
  portföy nüfusunun kırılımıdır, görev satırı alanı değildir. Sayı ve sırasız
  kayıtlar `list`, sayı ve ilk/en yüksek/en erken N kayıt `rank` olur; her
  ikisinde en az bir satır alanı bildirilir ve satırlarla verilen toplam yalnızca
  o koleksiyonun kendi sayısı olabilir (ortak `COLLECTION_TOTALS` kaydı). İstemin
  örneği:
  `{"operation":"list","metrics":["tasks.total","task.targetFinish"],"population":{"tool":"rota_task_search","collection":"tasks","sort":"overdue_days_desc"},"layout":"auto","filters":{"deadline":"overdue","assignee":"me"}}`
  ve `rota_task_search {"deadline":"overdue","assignee":"me"}`. Bu, modele
  verilen yönergedir; sunucu cümleyi yorumlamaz, yalnızca bildirimi doğrular.

Geçerli bildirim olmadan hiçbir araç çalışmaz; bildirim düzeltmesi en fazla iki
model turudur. Reddedilen plan çalışan dökümde modelin kendi çağrısı ve yalnızca
sorun yolları ile kayıt defteri ipuçlarını (aracın koleksiyonları, sıraları,
ölçüyü taşıyan araçlar) taşıyan hata sonucu olarak kalır; model planı baştan
yazmadan düzeltir. Nüfus aracının taşımadığı, `fields` kaynağı ya da varlık
özelliği olmayan ölçü doğrulanamayacağından veri okunmadan reddedilir. Standart
kipte ucuz bütçe tükenince tur Derin düşünmeye bir kez devredilir; Derin kip
kendine devretmez. Bildirim veri okunduktan sonra değişmez; bu yüzden araç
sonucundaki bir yönerge sorunun anlamını değiştiremez. Doğrulama hatası
modele yalnızca şema yolları ve kayıt defterinden üretilen yol ipuçlarıyla
bildirilir; modelin ya da verinin metni yönergeye taşınmaz.

Son seçim isteğe belirlenimci olarak bağlanır (`requestContract.js`):

- Bildirilen her ölçü en az bir olguyla temsil edilir (birden çok ölçü tek
  olguyla karşılanamaz); bildirilmeyen ölçü yanıt olamaz, genel toplam istenen
  ölçünün yerine geçmez. Ad ve etiket alanları yalnızca bağlamdır.
- Toplam ve sayımlar bildirilen koşullarla birebir aynı nüfustan gelir. Nüfus,
  kanıtın yürütülen bağımsız değişkenlerinden sunucuda hesaplanır; aracın
  ifade edemediği bir koşul uyumsuzluktur. Grup satırı, anahtarı bildirilen
  koşul ya da varlık olduğunda kabul edilir. Arama metni de bir nüfustur.
- Adla bildirilen varlık yalnızca bu turdaki tek kesin sunucu çözümüne ya da
  sunucunun bağladığı açıklama seçimine bağlanır; kısmi ya da belirsiz eşleşme
  açıklama ister. Araç çağrısındaki her proje/görev/kişi/WBS/baz plan seçicisi
  bildirilen bir varlık olmalı, her varlık kendi ölçü olgusuyla karşılanmalıdır.
- Değer isteği çok satırlı koleksiyondan yalnızca bildirilen varlığın satırını
  ya da bildirilen koşulla adlandırılan grubu seçebilir. Varlığın kendi
  özelliği (ör. görevin durumu) arama koşulundan bağımsızdır; satırdaki
  toplamlar (ör. kişinin açık görev sayısı) değildir.
- `list` her seçilen satır koleksiyonunun bütün satırlarını kapsar ve yalnızca
  TAM (`complete`, kısaltılmamış, ilk sayfadan başlayan) bir sonuçtan kurulur. Her seçilen satır,
  bildirilen bütün satır ölçülerini kendi kayıt yolunda taşımalıdır; başka koleksiyon
  ya da genel toplam eksik satır ölçüsünün yerine geçmez. Aynı nüfusun ayrıca
  bildirilen toplamı satır ölçüsü yerine geçmeden bağlamsal olarak korunur.
  Boşluk yalnızca TAM, kısaltılmamış, ilk sayfadaki tam istenen koleksiyonla
  kanıtlanır. Yalnızca satır içeren listede `complete` olgusu bu kanıta atıf yapabilir;
  ayrıca toplam istenmişse toplam olgusu da gerekir. Sibling koleksiyon,
  ilgisiz skaler değer veya başka araç nüfusu satır ölçüsünü karşılayamaz.
  `totalCount` yalnızca aracın tanımlı nüfusunu sayar: tekrar serisi sayısı
  oluşum sayısı değildir; içteki `next` koleksiyonları kendi `upcomingCount`
  ve `nextTruncated` değerleriyle doğrulanır.
- `rank` kayıt defterindeki uyumlu satır nüfusunun ölçülü satırlarını,
  belirlenimci sırayla ve sınırdaki bütün eşitleriyle seçer. Kesilmiş ilk sayfa
  aynı ölçüyle sunucuda sıralanmalıdır. Sınırdan sonraki farklı değer sayfada
  görünür ya da `rankingBoundary` sunucunun aynı yetkili nüfustaki sonraki
  değerini kanıtlar. N sayfa boyutuna eşitken de bu kanıt gerekir; eşitlik
  varsa daha geniş yetkili sonuç gerekir. Boyut kısaltması sınır kanıtını siler.
  Ayrıntı/toplam kanıtı satır nüfusu değildir; boş nüfus için uyumlu gerçek
  boş dizi ve sıfır kaynak sayımı gerekir.
- Eksik ölçü, nüfus, liste ya da sıralama kanıtı mevcut tek düzeltme ve araç
  bütçesi içinde önce tamamlanır. Standart → Derin devri bu bütçeleri sıfırlamaz
  (veri okunmadıysa Derin kendi bildirim bütçesini alır). Ucuz kurtarmadan sonra
  kalan bildirim, biçim, boş yanıt ya da seçim hatası tek Derin devrine yol
  açabilir; veri okunduysa Derin araç çağıramadığından devir yalnızca bildirilen
  ölçülerin kanıtı hazırsa yapılır.

Satır kimliği ve proje/kişi/WBS/baz plan/arama/kaynak/tarih seçicileri modelin
alan seçiminden bağımsız korunur; Sicil ve UUID grup anahtarları kullanıcıya
iddia edilebilir alan olarak açılmaz. Tarih biçimi alanın türünden gelir, metnin görünümünden gelmez.
Baz plan yokken karşılaştırma ölçüleri bilinmiyor (`null`), anlamlı sıfır değil;
sınır aşan sayımlar `truncated` ve eksik olarak temsil edilir.

Katılımcıların silinmiş/arşivlenmiş göreve ait talep ve koordinasyon geçmişi
kayıtlı katılım ve künye üzerinden görünür kalır; canlı görev yetkisi üçüncü
kişinin eski kaydını açamaz. Hareket grubunda tek bir ayrıntı JSON’u bile
kırpılmışsa yapılandırılmış değişiklikler bütünüyle bırakılır. Seçilmemiş
serbest değişiklik metni tamlık durumunu değiştirmez.

---

## 6. Sonuç zarfı, kanıt ve atıf

### 6.1 Sonuç zarfı

Modele giden her başarılı sonuç:

| Alan | Anlamı |
| --- | --- |
| `ok` | `true` |
| `evidenceId` | Bu turdaki kanıt kimliği (`R1`, `R2` …) |
| `factScope`, `subject` | Tur için rastgele üretilen olgu öneki ve güvenli görünen kayıt adı; yalnızca model/sunucu protokolünde kullanılır |
| `tool`, `generatedAt`, `today` | Araç adı, veri zamanı (UTC), Türkiye iş günü |
| `scope` | `kind` ve açıklama (aşağıda) |
| `complete` | Yetkili kapsamda eşleşen kayıtların tamamı döndü mü (başka sayfa/kısaltma yok) |
| `truncated` | Liste sınır ya da boyut nedeniyle kısaltıldı mı |
| `returnedCount`, `totalCount` | Döndürülen öğe ve yetkili kapsamda bilinen kesin toplam; tamamlanmayan/korunan toplam `null` olabilir |
| `nextCursor` | Sonraki sayfanın imleci (yoksa `null`) |
| `claimable` | Sunucuya ait sürüm, kanonik yol şablonları (`*` dizi indisi), veri öncesinde seçilen `textFields` |
| `data` | Araca özgü veri (§10) |

Hata: `{ ok: false, tool, error: { code, message, details? } }` (§11).

`scope.kind` değerleri:

| Değer | Anlamı |
| --- | --- |
| `complete-projects` | İlgili projelerin, kullanıcının görmeye yetkili olduğu bütün görevleri |
| `authorized-task-subset` | Kısmi erişimli projelerde yalnızca yetkili görevler; sayılar proje bütününü temsil etmez |
| `current-user` | Yalnızca kullanıcının kendi kayıtları (bildirimler, Outlook abonelikleri) |
| `participant` | Kullanıcının tarafı olduğu talepler |
| `directory` | Kurumsal personel dizini araması |
| `reference` | Referans veri (çalışma takvimi) |

`complete` tutulan maddi verinin tamlığıdır: sonraki sayfa, kesilmiş metin,
eksik ayrıntı/örnek, boyut kısaltması veya tanımsız döngü sonucu varsa false
olur. Kapsamın kısmi olması ayrıca `scope.kind` / `partial` ile taşınır.
`toolResultPolicy` birincil satırları açıkça tanımlar: bağımlılık ayrıntısında
öncül + ardıl, bildirimde üç kaynak listesi; görev ayrıntısında tek görevdir.
Toplam/kalite araçlarının sayıları analiz nüfusudur, örnek satırı sayısı
değildir. Boyut kısaltması yalnızca tanımlı koleksiyonlarda yapılır; ardından
satır sayısı yeniden hesaplanır, imleç kapatılır ve eski vurgular kaldırılır.
Satırlar her adımda sondan kısalır. Tek satır bile sınıra sığmazsa hiç satır kalmayabilir.

### 6.2 Kanıt kimlikleri

- Yalnızca **başarılı** araç sonuçları kanıt olur; kimlikler turda **çağrı
  sırasıyla** verilir (tamamlanma sırasıyla değil).
- Aynı **model yanıtında** aynı araç aynı bağımsız değişkenlerle birden fazla
  kez çağrılırsa SQL yeniden çalışmaz; önceki sonuç (aynı kanıt kimliği) verilir.
  Sonraki araç turunda aynı çağrı yeniden çalışır; yetki bağlamı yeniden okunur ve
  başarılı sonuç yeni bir kanıt kimliği alır.
- Turda en fazla 12 çağrı yürütüldüğünden bir yanıt en fazla 12 kanıta dayanır
  (kalıcı sıra numarası üst sınırı 16'dır).

### 6.3 Atıf ve belirlenimci doğrulama

Doğal dildeki soruyu yorumlamak, araç seçmek ve ilgili alanları seçmek modelin
işidir. Güvenlik katmanı Türkçe/İngilizce cümleleri, olumsuzlukları veya tarih
ifadelerini anlamaya çalışmaz. Model kanıtlı yanıtı serbest düzyazı yerine
kapalı bir JSON sözleşmesiyle, yalnızca **olgu seçerek** verir:

```json
{"kind":"rota","facts":["R1:data.visibleTasks.total","R1:data.tasks.*.title"],"layout":"auto"}
```

Her başvuru `R<n>:` önekiyle bu turdaki bir kanıta ve onun `claimable`
sözleşmesindeki kanonik yola bağlanır; `*` bir dizideki bütün satırları seçer
(yürüyüş sınırı içinde). Model değer, kimlik, özne ya da cümle kopyalamaz:
değeri, türü, özneyi, birimi, süzgeci, tanımı ve veri zamanını sunucu kendi
yetkili kanıt yükünden okur. Sözleşmede olmayan, başka turun ya da uydurulmuş
bir başvuru doğrulanmaz ve yanıt çizilmez. `layout` (`auto`, `prose`, `list`,
`table`) yalnızca sunumu seçer. Bu biçim, daha az yetenekli bir araç modelinin
sık sorulara (sayı, liste, proje özeti, iş yükü) düzeltme turu gerektirmeden
doğrulanmış yanıt verebilmesi için modelden istenen işi azaltır; doğrulama
zayıflamaz.

Eski yapılandırılmış iddia biçimi uyumluluk için kabul edilir ve aynı birebir
eşitlik kurallarıyla doğrulanır:

```json
{"kind":"rota","claims":[{"evidenceId":"R1","factId":"0123456789abcdef_R1:data.task.status","subjectId":"data.task","field":"data.task.status","operator":"eq","value":"in_progress"}]}
```

`factId`, sunucunun verdiği `factScope` ile tam JSON alan yolunun birleşimidir.
`subjectId` alanın sahibi olan nesnenin yoludur; liste indeksleri yolun
parçasıdır (`data.tasks.0.status`); üst düzey sonuç metaverisinin sahibi
`result`'tır. Sicil veya kayıt kimliği olgu kimliğine eklenmez. Her iddia tam
olarak bu altı alanı taşır. Sunucu kendi yetkili kanıt yükünden alanı yeniden
okur; aynı turdaki kanıt, olgu kimliği, kayıt yolu, alan yolu ve türüyle birlikte
değerin birebir eşitliğini denetler. Yalnızca `eq` desteklenir; `null`, sayı,
boole ve metin birbirine dönüştürülmez. Başka kaydın aynı değeri, termin yerine
başlangıç tarihi veya planlanan süre yerine kalan süre kanıt sayılamaz.

**Doğrulanmış anlatım.** Seçilen olgular sunucuya ait şablonlarla Türkçe ya da
İngilizce metne çevrilir: özet sorular paragraf olur ("**Radar Modernizasyonu**
projesinde toplam **8** görev bulunuyor. Bunların **6**'sı açık, **2**'si
tamamlanmış ve **2**'si gecikmiş; tamamlanma oranı **%25**."), açıkça liste
istenen ya da doğası gereği listelenen satırlar madde listesi, en az üç
satırlı karşılaştırmalar (üç sütun ya da iki sayısal sütun) ve açık tablo
istekleri tablo olur; sayı sütunları sağa yaslanır. Önemli değerler kalın,
sunucunun kapsam notu eğik yazılır ve arayüzde yanıttan ikincil görünür; atıf
ilgili cümleye ya da kaynak satırına bağlı kalır. Sayılar kendi nüfusunu tanımlayan niteleyicilerle
(proje, kişi, dönem, süzgeç; kimlik değil ad) yazılır, sınırı aşan sayı kesin
sayı gibi sunulmaz. Şablon yalnızca seçilen olguları yerleştirir; olgular
arasında ilişki ya da neden-sonuç kurmaz ve emoji kullanmaz. Serbest model
önsözü/sonucu veya başlık bulmaya dayalı bir nitel iddia gösterilmez. Veri metnindeki Markdown, bağlantı, denetim ve atıf
işaretleri nötrlenir. Atıf yardımcıları kayıtlı yanıtların ortak sunum
sözleşmesini korur; kanıtlı sonucun doğrulanması bir düzyazı tarayıcısı değildir.
İkinci bir model güvenlik hakemi olarak kullanılmaz.

| Durum | Kural |
| --- | --- |
| Başlangıç | `undecided`; seçilen kipin araç profili veri okumadan `rota_plan` içinde türlü istek ve okuma planını bildirir. Yerel çağrıda boş asistan metni geçerlidir. Eski route JSON ve metin olarak dönen plan da kabul edilir. Bildirimdeki dönem (`filters.period`/`dateFrom`/`dateTo`, eski `window` de kabul edilir) kimlik çözümünden sonraki hareket/takvim penceresinin üst sınırıdır |
| Genel önerisi | Modelin ayrı rota ya da doğrudan `general` önerisi veri kipinde kanıt denetimini kapatmaz. Serbest metin gösterilmez; sunucu Genel sohbet seçimini isteyen güvenli açıklama verir. Kullanıcının `source: general` seçimi ayrı, veri okumayan akış ve `general` bitişidir. |
| Rota | Yalnızca kabul edilmiş türlü istekle araç çalışır; bildirimsiz ya da geçersiz bildirimli çağrı yürütülmez, sınırlı bildirim düzeltmesi istenir. Geçerli olgu seçimi isteğe uyduğunda sunucuda çizilir; istek kanıttaki olguları tek anlamlı belirliyorsa seçimi sunucu yapar (§7.1) |
| Aday seçimi | Kimlik yalnızca kesin eşleşmedir: tek Sicil ya da tam ad / tam başlık. Belirsiz ya da yalnızca kısmi bir arama (proje, kişi, başlıkla görev) sunucunun tuttuğu en fazla 10 adayı döndürür. Model yalnızca `{"kind":"clarification","evidence":"R1"}` bildirir; adayların tamamını, sırasını ve soruyu sunucu çizer ve aday kimliklerini yanıtla birlikte (`clarificationContext`) saklar. Sonraki turda yanıtın tamamı tek bir aday numarasıysa ("2", "2.", "#2", "(2)") seçim sunucuda o adayın kimliğine bağlanır. Sözcükle anlatılan seçim ("ikincisi", "evet") sunucuda yorumlanmaz; model yeniden sorar ya da kullanıcının yazdığı adla arar. Seçilmeyen adaylar o turda kimlik olamaz, ad eşleşmesi yetki kanıtı değildir |
| Genel sohbete yönlendirme | Modelin `general` önerisi `general_redirect` sonucu olarak ayrı sayılır (bitiş `clarification`); aday seçimi sayacına karışmaz |
| Bulunamadı | Hiç başarılı kanıt yok ve son araç kümesinin hataları yalnızca `NOT_FOUND` ise `kind: not_found` / güvenli eski ileti; sabit, varlık/yetki ayrımı yapmayan yanıt ve `not_found` bitişi |
| Veri hizmeti kullanılamıyor | Kullanılabilir kanıt yokken `kind: unavailable`; sabit hizmet iletisi, ayrı sonuç sayacı |
| Gerçek doğrulama hatası | Tek düzeltme de geçmezse ve devir (§7.1) yoksa ya da o da doğrulanamazsa `grounding_failed`; kanıt kaydedilmez |
| İptal | Ağ geçidi/istemci sinyali turu keser; yarım protokol veya yanıt kaydedilmez |
| Sağlayıcı çıktısı kesildi | `finish_reason=length` tek ortak düzeltme bütçesinden kısa (en fazla 8 iddia), tam JSON ister; kesik JSON geçmişe eklenmez |

Model her turun niyetini yorumlayabilir; kaynak seçiminin güvenlik sonucunu
sunucu belirler. Eski asistan düzyazısı güvenilir talimat olarak tekrar
oynatılmaz; önceki kullanıcı soruları ve güncel yetkiyle doğrulanan minimal
aday sıra numaraları ve kimlikleri kısa takipler için bağlam sağlar; serbest aday adları/kodları ve birim metinleri modele yeniden verilmez. Aday seçimi metni
yerine sunucunun yapılandırılmış `clarificationContext` referansları kullanılır.

**Aşama 3 / Aşama 4 sınırı.** Aşama 3, Türkçe ya da İngilizce kullanıcı
niyetini yorumlamak için regex ya da anahtar sözcük tabanlı doğal dil işleme
kullanmaz. Doğal dildeki anlamsal çıkarım Aşama 4'te geliştirilecektir. Aşama
3'ün belirlenimci mantığı güvenilir yapısal doğrulama, yetki, kanıt
bütünlüğü, ölçü hesabı, sınırlar ve benzeri nesnel değişmezlerle sınırlıdır.

> Aşama 3, Türkçe veya İngilizce kullanıcı niyetini yorumlamak için regex/anahtar
> kelime tabanlı doğal dil işleme kullanmaz. Doğal dilde anlamsal akıl yürütme
> Aşama 4’te iyileştirilecektir. Aşama 3’ün belirlenimci mantığı güvenilir yapısal
> doğrulama, yetkilendirme, kanıt bütünlüğü, ölçüm hesabı, sınırlar ve diğer
> nesnel değişmezlerle sınırlıdır.

Sorunun türlü isteğe çevrilmesi modelin olasılıksal yorumudur; sunucu her
ifadenin doğru çevrileceğini iddia etmez. Sunucunun güvencesi şudur: istek
veri okunmadan, yalnızca kullanıcının yazdığı metin ve kimliklerle bildirilir;
yanıt bu isteğe, yetkiye ve kanıta belirlenimci olarak bağlıdır; sayıların
nüfusu (proje, kişi, süzgeç, dönem) yanıtta niteleyici olarak görünür. Rota
verisini edinme, kapsam ve son olgu doğrulaması sunucuya aittir. Kimlik
kökeninde kullanılan yapısal biçimler (UUID, "sicil N" seçicisi, aday
numarası) niyet yorumu değil, kullanıcının açıkça yazdığı kimliğin
tanınmasıdır.

`claimableEvidence` her araç için tam kanonik yol şablonlarını belirler;
bilinmeyen veya yanlış konumdaki aynı adlı alan iddia değildir. Son yanıtta
seçilen yollar yalnızca yürüyüşü daraltır, izin listesi oluşturmaz. Açıklama,
talep/karar iletisi ve hareket metni yalnızca kullanıcı aynı turda
**"Notlar ve iletiler"** anahtarını açtıysa (`includeText: true`) ve model veri
görülmeden bu kümeden `textFields` seçtiyse modele verilir ve çizilebilir;
model kullanıcı seçimi olmadan serbest metni açamaz (ilk turda da
`UNSUPPORTED_SCOPE`). Onay yalnızca o iletiye aittir: gönderimle, kaynak
değişince, yeni ya da başka bir konuşmaya geçince kapanır; sonraki ileti ve
yeniden deneme yeni onay ister. Hareketlerdeki başlık, etiket, açıklama ve yineleme
kuralı önce/sonra değerleri de `changes` seçimine bağlıdır; seçilmemiş alanlar yürütücüde
kanıt kaydı ve model tüketiminden **önce** çıkarılır. Hareketlerde açıklama
önce/sonra değerleri de aynı seçime bağlıdır. Belirlenimci `ruleDescription`
kullanıcı metni değildir; normal bir kanonik olgudur. Veri sonradan bu
izdüşümü genişletemez. Olgu anlamı
kanonik yol/araç kimliği, türlü değer, etiket, uygulanabilen birim, süzgeç ve
gruplama, veri zamanı, Türkiye günü, tamlık ve null anlamını içerir. İç
kimlikler ve kaynak yönergeleri iddia değildir. Kayıtlı model düzyazısı ve
serbest SQL yüzeyi bu sözleşmeye dahil değildir.

Olgu yürüyüşü en fazla 12 derinlik ve 256 olgu, son yanıt en fazla 64 iddia ve
24.000 karakterle sınırlıdır. Doğrulama yalnızca seçilen iddia yollarını yürür;
uzun listedeki son kayıt da doğrulanabilir. Araç sonucu ayrıca 16 KiB sınırına
tabidir; kısaltılan sonuçlar için daha dar sorgu/ayrıntı gerekebilir.

Doğrulanamayan taslak **gösterilmez**; model **bir kez** sunucuya ait
`SUNUCU DOĞRULAMASI` yönergesiyle düzeltmeye çağrılır (kanıt varken yalnızca
yeniden yazım, araç kapalı; kanıt yoksa gerekli araç çağrılabilir). Düzeltme de
geçmezse kullanıcı sabit güvenli iletiyi görür ve bu ileti kaydedilir:

> Rota verilerine ilişkin yanıt doğrulanamadı. Soruyu daha dar kapsamda yeniden deneyin.

Bu yanıtın bitiş nedeni `grounding_failed`'dır ve hiçbir kanıtı kaydedilmez.

### 6.4 Kısmi kapsam notu

Yanıt kısmi kapsamlı bir kanıta atıf yapıyorsa sunucu her zaman şu notu ekler;
eklenen not yanıtla birlikte kaydedilir:

> _Not: Bu yanıt yalnızca görüntüleme yetkiniz bulunan kayıtları kapsar; ilgili projelerin tamamını yansıtmayabilir._

### 6.5 Kanıt künyesi (tarayıcıya giden)

`{ id, kind, label, entity: { type, id, name } | null, generatedAt, complete,
truncated, partial, counts: { returned, total }, highlights: [{ label, value }] }`
— en fazla 6 kısa öne çıkan değer. Künye araç adı, SQL, yetki ayrıntısı ya da
kayıt içeriği taşımaz; tarayıcı da aynı doğrulamadan geçirir (bozuk öğe atılır).

---

### 6.6 Yoğun veri: sınıra sığmayan nüfusun yanıtı

Çok işi olan kişi, ekip ve proje en sık sorulandır. Sayfa ya da 16 KB sınırında başarılı bir kesik sonuç döndüren okuyucularda kısmi yanıt mümkündür. Okuyucu hata verirse bu güvence yoktur.
Sınırlar ve yetki değişmeden, **aynı okumadan** kanıtlanabilen kısmı verilir. Ek model turu ya da yeni araç yoktur.

- **Listenin başı:** tam liste kanıtlanamıyorsa sunucu satırların başını, aynı kanıttaki kesin toplamla birlikte verir
  (`groundedAnswer.js · headFallback`, `requestContract.js · PARTIAL_HEAD`). Yanıt kaç kaydın kaçını, hangi sırayla gösterdiğini
  yazar (`shownPart.js`): "Aşağıda en uzun süredir gecikenden başlayarak ilk **10** tanesi yer alıyor." İşareti yalnız sunucu
  koyar; model ya da plan bildiremez. Toplam ya da sıra bilinmiyorsa bölüm eskisi gibi doğrulanamaz.
- **Sıralama:** "en çok …" sorusunda satırlar istenen ölçüye göre **araçta**, bütün yetkili nüfus üzerinde sıralanır, sonra
  kesilir (`rowOrder.js`, `requestRowOrder`). Sıra doğrulanmış istekten gelir; araç tanımında ve modelin bağımsız değişkenlerinde
  yoktur. Son satırla eşit değerde olup sığmayan kayıt varsa yanıt bunu söyler.
- **Kapsam iddiası:** yalnız başı gösterilen nüfustan ortalama, yoğunlaşma ya da "tümü" bulgusu kurulmaz; "bunlar" göndergesi
  olarak da saklanmaz.
- **Kadro:** ekip kapsamında en çok 5.000 kişi okunur (`TEAM_ROSTER_LIMIT`).
- **Kalıcı kanıt:** 32.000 karakterlik kayıt sınırına sığmayan veri önce sıkıştırılır (`deflateEvidenceData`, açarken boyut
  sınırlıdır), o da sığmazsa bırakılır. Bırakılan veri erişimin kalktığı anlamına gelmez: turun kendi yanıtı, aynı güncel yetki
  okumasıyla bellekteki tam kanıta karşı doğrulanır. Yeniden açılan konuşmada doğrulanamayan yanıt gizli kalır.

### 6.7 Yanıtın dili

Cümleleri sunucu, yalnız doğrulanmış olgulardan yazar; model sözcük değil önerme seçer. Giriş, geçiş ve kapanış da olgu taşıyorsa
kendi kanıtına bağlıdır, taşımıyorsa sayı ya da yargı içermez.

- **Açılış:** çok bölümlü özet, bölümlerin kesin sayılarıyla başlar: "Şu anda **7** gecikmiş ve bugün dahil yedi gün içinde terminli
  **22** açık göreviniz var." (`openingCounts`). Bölümler aynı sahibin işi değilse ya da bir süzgeç doğal söylenemiyorsa kurulmaz.
- **Geçiş:** listenin kaç kaydı, hangi sırayla gösterdiği sayım cümlesini sürdürür; ayrı bir ölçüt satırı yazılmaz.
- **Kapanış:** öncelikler sırayla ve gerekçesiyle anlatılır: "Öncelik listesinin başında **A** var: … Ardından **B** geliyor: …
  Bunu **C** izliyor: …" (`analyticalFindings.js · PRIORITY_FRAMES`).
- **Tek kayıt:** görevin adı seçilen ölçüden bağımsız söylenir: "Şu anda **1** gecikmiş göreviniz var. **P** projesindeki **G** **7**
  gündür gecikmiş." Görevin kendi projesi süzgeç gibi yazılmaz; kullanıcının verdiği arama metni ölçütte kalır.
- Sunucu soru metnini düzenli ifadeyle ya da sözcük listesiyle yorumlamaz; niyet planlayıcının türlü isteğidir.

## 7. Sınırlı döngü, akış ve arayüz

### 7.1 Döngü

Gemma ile görülen metinsiz yerel araç çağrıları, isteğin ilk veri çağrısıyla
aynı asistan metninde bulunmasını bekleyen protokolü açığa çıkardı. Veri
okunmadan bildirim onarımları, veri sonrasında ise eksik nüfus/alt alan
bağları ek seçim ve onarım turları üretiyordu. Bunların Standart hatası
sayılarak Derin'e devredilmesi model turu sayısını büyütüyordu. Model
adını değiştirmek bu yapısal sorunu çözmez.

`chat.fast` yalnızca bağlantı yoklamasında kullanılır; türlü Rota planı kullanıcının seçtiği kipin
araç profilinin işidir: Standart `chat.tools`, Derin düşünme
`chat.tools.reasoning`. Derin seçildiğinde modele bağlı her tur (plan, takip,
seçim) Derin profildedir; Standart araç profili ön koşul değildir ve Derin
kendine devretmez. Basit sayım/liste, yetki, SQL, doğrulama ve çizim her iki
kipte sunucuda tamamlanır. Standart kipte gerçek sentez isteği veri
toplandıktan sonra Derin profilinde olgu seçebilir.

| Yapısal durum | Önceki riskli yol | Güncel yol |
| --- | --- | --- |
| Basit sayım/liste, iki UI kipi | Bildirim + araç + seçim; onarım/devirle daha fazla tur | Seçilen kipin 1 türlü planı + 1 araç okuması + sunucu doğrulaması/çizimi |
| Yerel çağrı ve boş asistan metni | Bildirim reddi ve tekrarlanan pahalı onarım | `rota_plan` bağımsız değişkeninde istek; metin gerekmiyor; metin olarak dönen plan da aynı doğrulamadan geçer |
| Geçersiz plan | Düzeltmede plan baştan yazılır, süzgeçler kaybolur | Reddedilen kendi çağrısı + kayıt defteri ipucu; en fazla 2 bildirim turu, SQL yok |
| Belirsiz somut alan | Tek doğrulanan aday yanlış anlamı sabitleyebilir | Sunucu seçimi reddeder; 1 ucuz seçim turu, gerekirse sınırlı takip |
| Boş tamamlanma | Onarım/devir zinciri | Aynı profilde en fazla 1 yeniden deneme; Standart'ta sonra tek Derin devri |
| Gerçek sentez | Mekanik işlemler de Derin'de | Standart: veri toplama, ardından 1 Derin seçim; Derin: bütün tur Derin profilde |

Bu sayılar sağlayıcı ikizleriyle doğrulanan yapısal tur sayılarıdır; canlı
Gemma/DeepSeek/Qwen kalite veya duvar saati ölçümü değildir. 4096/8192
profil çıktı bütçeleri ve sağlayıcı/araç/oturum süre sınırları değiştirilmedi.

1. Seçilen kipin araç profili `rota_plan` üretir. İstek ve her kayıtlı
   aracın bağımsız değişkenleri veri okunmadan doğrulanır. Yerel araç çağrısı
   boş asistan metni taşıyabilir; metin olarak dönen aynı plan aynı
   doğrulamadan geçer; geçerli istek olmadan Rota aracı çalışmaz.
2. İlk okuma planı mevcut araç yürütücüsü, kapsam ve SQL sınırlarından geçer.
   En fazla 4 araç turu, turda 5 ve toplam 12 çağrı sınırı değişmez.
3. **Açıklama sınırı.** Her başarılı okumadan sonra ve sonraki HER sağlayıcı
   çağrısından önce güncel yetki ve kanıt nüfusu yeniden doğrulanır.
   Kanıt iptal edilmişse tur güvenli `unavailable` ile sonlanır; eski araç
   yükü içeren döküm sağlayıcıya tekrar gönderilmez. Okuma bir iş sayacına
   bağlıdır: arada model, araç ya da oturum işi yoksa aynı yetki art arda
   ikinci kez okunmaz; herhangi bir işten sonra yeniden okunur.
4. **Sunucu seçimi.** Tam, ilk sayfadaki kanıtın anlamı türlü sözleşmede
   bağlıysa kayıt defterinden aday türetilir. Araç/koleksiyon, alt alan,
   gruplama, derinlik, sıra, düzen ve ölçü/varlık eşlemesi belirsiz olamaz.
   Yalnızca bir adayın doğrulanması bu semantik koşulların yerine geçmez.
   Aynı ölçünün alternatif alanları veya toplam/satır düzeyi bağlanmamışsa
   seçim modele kalır. Üst üste binen eski ölçü kanıtı doğrulanmaz; çelişen
   veya yinelenen anlık görüntüler kendiliğinden düzleştirilmez. Güncellik
   aynı somut alan/koleksiyon, varlık, süzgeç ve gruplama/derinlik/metin
   izdüşümü içinde karşılaştırılır; başka nüfustaki aynı ölçü eski kaydı silmez.
   Değer isteğinde sayfalı aramanın satır dışı kesin toplamı (ör. `totalCount`)
   sayfa tamlığına bağlı değildir; satır olgusu ve liste/rank tam sayfa ister.
5. Uygun aday model çıktısıyla AYNI `analyzeGroundedAnswer` ve
   `verifyRequestedFacts` yolundan geçer. Liste tam satır nüfusunu, rank
   sınırdaki bütün eşitleri kapsar; boşluk yalnızca tam istenen koleksiyonla
   kanıtlanır. Aday yoksa seçilen kipin modeli takip aracı veya olgu seçimi yapar.
6. **Derin muhakeme.** Derin düşünme seçildiğinde modele bağlı bütün turlar
   `chat.tools.reasoning` ile çalışır. Standart kipte `reasoning: synthesis`
   gerçek yorum ihtiyacını bildirirse ve profil kuruluysa bildirilen ölçülerin
   kanıtı toplandıktan sonra aynı kanıt, kapsam ve bütçelerle bir kez
   `chat.tools.reasoning` kullanılır. Standart kipte ucuz kurtarma (iki bildirim
   düzeltmesi, tek yanıt düzeltmesi, tek boş yanıt yinelemesi) tükenince tur yine
   BİR kez Derin'e devredilir; veri okunduysa yalnızca bildirilen ölçülerin
   kanıtı hazırsa. NOT_FOUND, kapsam ya da SQL hatasıyla kanıtsız biten tur
   devredilmez. Biçim/kanıt düzeltmesi tek ortak onarım hakkını kullanır. İptal, veri veya
   süre aşımı hatası devri güvenli iletiye dönüştürmez; olağan hata sınırı korunur.
7. Boş tamamlanma oturumda en az 15 saniye kaldıysa aynı profilde bir kez
   yinelenir. İkinci boş yanıt Standart kipte tek Derin devrine, aksi hâlde
   `EMPTY_COMPLETION` hatasına gider; ölçümleri
   (kullanım ve ilk olay dahil) içeriksiz tur izinde korunur.
8. Yanıt ve yalnızca atıflı kanıt kısa işlemde yazılır. Kayıttan sonraki
   güncel erişim/açıklama denetimi geçmeden görünür SSE `delta` gönderilmez.
   Son tur izi bu kararın sonucunu bir kez kaydeder: kayıt ya da açıklama hatası
   `error` izi bırakır; görünür yanıt değiştirilmediyse özgün sonuç (ör.
   `general_redirect`) korunur. Kalıcı nüfusu sınıra sığmayan
   kendi yanıtı ancak aynı turun bellekteki nüfusu yeniden doğrulanırsa gösterilir.

### 7.2 Akış protokolü (sürüm 1, geriye uyumlu eklemeler)

| Olay | Ek |
| --- | --- |
| `accepted` | Kanıta dayalı yolda `rotaData: true` |
| `status` | Yeni evreler: `tools` (+ yalnızca veri alanı `topic`: `tasks`, `projects`, `portfolio`, `wbs`, `workload`, `people`, `activity`, `requests`, `notifications`, `baseline`, `dependencies`, `recurrence`, `calendar`, `outlook`, `quality`) ve `verifying` |
| `revise` | O ana kadar gösterilen taslak geçersiz (araç çağrısına dönüştü ya da doğrulanamadı); istemci metni siler |
| `done` | Kanıta dayalı yolda `assistantMessage.content` (kayıtlı, esas metin) ve `assistantMessage.evidence` |

Aşama 3 yolunda model protokolü ve bütün taslaklar tamponlanır. Doğrulanan
kanıtlı yanıt veya güvenli son ileti tek parça gönderilir;
JSON, doğrulanmamış önsöz veya sonradan silinecek olgular gösterilmez.
`revise` istemci sözleşmesinde uyumluluk için korunur. Araç özelliği kapalı
Aşama 2 yolu gerçek zamanlı akışını korur.

### 7.3 Arayüz

- İlerleme metni araç adını, bağımsız değişkeni ya da SQL'i göstermez; yalnızca
  veri alanını söyler ("Görevler inceleniyor…", "Baz plan
  karşılaştırılıyor…", "Yanıt kaynaklarla doğrulanıyor…").
- Atıf işaretleri küçük numaralar olarak çizilir (`1`, erişilebilir adı
  "Kaynak 1: …"); numaraya basınca künyesi yanındaki kartta açılır. Kopyalanan
  metinde `[R1]` olur.
- Yanıtın altındaki satırda "Rota verisi · veri zamanı" ve **N kaynak** düğmesi
  bulunur; düğme kaynak başına etiket, tür, veri zamanı (Türkiye saati),
  "Yalnızca yetkili kayıtlar", "Kısaltılmış sonuç", "20 / 45 kayıt gösterildi"
  notlarını ve öne çıkan değerleri açar.
- Doğrulanamayan yanıtta kopyalama düğmesi yoktur; açıklayıcı not gösterilir.
- Kayıtlı konuşma açıldığında kanıt künyeleri de yüklenir.
- Yardımcının arayüzdeki adı **Bilgin**'dir; yapılandırma ve kod adları
  (`MERGEN_ROTA_AI_*`, Rota AI) değişmez.
- Panel masaüstünde görünüm alanının yaklaşık %42'sidir (460–600 px; 1600 px ve
  üstünde en fazla 680 px) ve çalışma alanına her durumda en az 96 px bırakır;
  760 px ve altında tam ekran sayfadır.
- Yazma alanı tek yüzeydir: ileti ve altında TEK satırlık araç çubuğu.
  Çubukta **Yanıt kaynağı** (`Rota verisi` / `Genel sohbet` bölümlü radyo
  grubu), **Notlar ve iletiler** anahtarı, **Derin düşünme** anahtarı
  (kapalıyken Standart kip) ve Gönder/Durdur vardır; anahtarlar
  `role="switch"` taşır, açıklamaları ipucu ve ekran okuyucu metnidir. Çubuk
  sarmaz: kutu daraldıkça anahtar etiketleri önce kısalır (`Notlar`, `Derin`),
  sonra simgeye iner; erişilebilir adlar değişmez. Gönder ile Durdur aynı
  boyutta ve aynı sabit yuvada yer değiştirir; yanıt başlayınca ya da bir
  anahtar açılınca öteki denetimler kaymaz.
- Kök yerleşim statik kalır. `/runtime.js`, yalnızca açık/kapalı bayrağını
  istek anında SQL’siz ve sağlayıcı hazırlığı okumadan sunar. Bayrak kapalıysa
  kabuk yardımcı bileşeni, denetleyicisi ve stillerini yüklemez; başlatıcı,
  panel ve komut girdisi görünmez. AI uçları kendi sunucu kapısını korur.

- **Araç SQL kapısı:** 1 eşzamanlı sorgu, sıra 32; Sicil başına 1 etkin + 6
  bekleyen. Yapay zekâ SQL kapıları (rehber ve çalışma anı kimlik bilgisi okuması
  2, kişisel anahtar 2, konuşma 4, araç 1) toplam 9 bağlantılık bütçeye kayıtlıdır
  (`aiSqlGate`: havuz 10, olağan Rota için ayrılan 1); bütçeyi aşan kapı
  tanımı başlangıçta hata verir. Böylece 10 bağlantılı ortak havuzda olağan
  Rota trafiği için en az bir bağlantı ayrılmış kalır; yapay zekâ kapalıyken
  yapay zekâ SQL'i çalışmaz. Yer, sürücüdeki sorgu GERÇEKTEN bittiğinde
  bırakılır; iptal edilen tur yer tutmaya devam etmez, bırakılmış sorgular sınırı aşamaz.
- Liste döndüren sabit SQL'ler `TOP (@maxRows)` ile istenen sınırın bir fazlasını
  okur; fazladan satır kısaltma olarak bildirilir (`truncated`).
- Sağlayıcı yanıtı en fazla 16 çağrı ve 64 karakterlik araç adı taşıyabilir;
  aşan yanıt geçersiz sayılır (tur `AI_PROVIDER_RESPONSE_INVALID` ile biter).
  32 KiB'ı aşan bağımsız değişken metni saklanmaz; çağrı "aşırı büyük"
  işaretlenir ve yürütülmeden `INVALID_ARGUMENTS` alır.
- Ağ geçidinin araç oturumu dökümü en fazla 96 ileti taşır.

---

## 9. Belirlenimci tanımlar

Bütün hesaplar sunucuda, sabit kurallarla yapılır; model sayı hesaplamaz.

| Kavram | Tanım |
| --- | --- |
| Bugün | `Europe/Istanbul` iş günü (`businessDate`); UTC 21:30 → Türkiye'de ertesi gün |
| Durum | Ortak `PERSISTED_TASK_STATUSES`: `planned/not-started/todo` → `todo`; `in-progress/in_progress/blocked` → `in_progress`; `done/completed/cancelled` → `done`; tanınmayan → `todo`. SQL/JS/rapor geçişleri bu tanımı kullanır. |
| Açık görev | Durumu `done` olmayan |
| Gecikmiş | Açık **ve** termini (`targetFinish`) bugünden önce; gecikme günü = bugün − termin |
| Termini bugün | Açık ve termin = bugün |
| 7/30 gün içinde terminli | Açık ve bugün ≤ termin ≤ bugün + 6 / + 29 (bugün dâhil) |
| Termini olmayan | Açık ve termini boş |
| Takvim günü | Termin, yoksa planlanan bitiş |
| Tamamlanma tarihi | Gerçekleşen bitiş (`actualFinish`) |
| Tamamlanma oranı | Normal Rota ile ortak `taskCompletionRate`: `Math.round(tamamlanan / toplam * 100)`; boş kümede `0` |
| Gecikme yaşlandırması | 1–7, 8–30, 31–90, 91+ gün |
| Saat ve bütçe | Boş değer 0 sayılmaz: toplamla birlikte "değeri olan / olmayan görev" sayısı; para birimi Rota'da tutulmadığı için belirtilmez |
| Baz plan sapması | Güncel planlanan bitiş − baz plandaki planlanan bitiş (takvim günü); silinen ve sonradan eklenen görevler ayrıca sayılır |
| Bağımlılık | FS, SS, FF, SF ve gecikme (ör. "+2 gün", "−1 hafta") kayıtlı ilişkidir; kritik yol, bolluk ya da tarih hesabı yapılmaz |
| İş günü | Rota takvim kuralı: çalışma günleri eksi resmi tatiller, iki uç dâhil |
| İş yükü | Açık görev sayıları ve kişinin atandığı görevlerin görev düzeyindeki planlanan saat toplamı; kişi-saat tahsisi, kapasite ya da aşırı yük yargısı değildir |

---

## 10. Araç kataloğu

Ortak: bütün araçlar salt okunurdur, süre sınırı 8 sn'dir ve sonuç zarfı §6.1
biçimindedir. Kimlik alanları GUID'dir ve arama araçlarının sonucundan gelir.

### 10.1 `rota_task_search` — görev arama

- **Amaç:** Yetkili görevleri süzgeçle listelemek ve süzgece uyan kesin toplamı vermek.
- **Girdiler:** `text`, `projectId`, `wbsId`, `status[]` (`todo`, `in_progress`, `done`), `priority[]`, `deadline` (`overdue`, `due_today`, `due_next_7_days`, `due_next_30_days`, `no_target_finish`), `dateField` + `dateFrom`/`dateTo`, `assignee` (`any`, `me`, `unassigned`, `team`), `teamLevel` (`unit`, `department`, `directorate`; yalnızca `assignee: team` ile), `personSicil`, `createdByMe`, `milestone`, `sort` (`target_finish_asc` varsayılan; gecikme süzgecinde `overdue_days_desc`), `limit` (1–50, varsayılan 20), `cursor`.
- **Yetki:** Anlık görüntünün görev görünürlüğü; kişi süzgeci yalnızca kimliği kullanıcıya açık sorumluluklarla eşleşir. `assignee: team` (Aşama 4E) yalnızca `MR_V_ExecutiveScope` içinde kullanıcının **yönetici** olduğu çalışanların görevleridir (`teamLevel` verilirse yalnızca o kapsam türü: UNIT/DEPARTMENT/DIRECTORATE). Yönetim kapsamı olmayan kullanıcıda (ya da istenen düzeyde kapsamı olmayanda) SQL `THROW 51002` ile okumadan durur → `UNSUPPORTED_SCOPE`; yanıt "yönetim kapsamınız bulunmuyor" der, kaydın yokluğunu ya da varlığını söylemez. Ekip görevi de görünürlük kuralından geçer: kapsam yetkiyi genişletmez, yalnızca daraltır.
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` (yetki + daraltıcı kaba süzgeç) → tam süzgeç, sıralama ve sayfalama saf JS'de.
- **Çıktı:** `tasks[]` (kimlik, başlık, proje, durum, öncelik, termin/plan/gerçekleşen tarihleri, gecikme günü, sorumlular), `sort`.
- **Tamlık:** `totalCount` kesin toplam; liste bir sayfa; `nextCursor` süzgeç ve sıralı veri kümesi özetine bağlıdır. Canlı ekleme/silme/sıralama değişimi eski imleci reddeder; aynı imleçle sessizce kayıt atlanmaz veya tekrarlanmaz. Her sayfa güncel yetkiyle okunan ayrı kanıttır; sayfalar tek liste olarak birleştirilmez.
- **Anlambilim:** §9; metin araması büyük/küçük harf ve aksan duyarsızdır: `ş/ç/ğ/ö/ü` taban harfleriyle eşleşir, kesin JS eşleşmesinde noktasız `ı` ayrı kalır; SQL'deki `CHARINDEX` yalnızca kaba daraltmadır. `%`/`_`/`[` düz metindir.
- **Örnek sorular:** "Bu hafta termini olan görevlerim neler?", "Radar projesinde gecikmiş kritik görevler hangileri?"
- **Aşama H eklemeleri:** `dateField: createdAt` (oluşturulma anının **Türkiye günü**; SQL `CONVERT(date, CreatedAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time')`), `sort: actual_finish_desc` (kayıtlı `ActualFinish`'e göre azalan sıralar, süzmez: yeniden açılmış görev eski bitiş tarihini taşıyabilir; yalnızca tamamlananlar için `status: ["done"]` ile birlikte verilir), `hasDescription` (yalnızca açıklaması olan görevler). `hasDescription` ve görev satırındaki `description` (en fazla 400 karakter, kesilmişse `descriptionClipped`) **yalnızca** kullanıcının bu iletide "Notlar ve iletiler" anahtarını açtığı ve çağrının `textFields: ["description"]` taşıdığı okumada kullanılır; iki ret ayrıdır: `textFields: ["description"]` verilip bu iletide rıza yoksa kapsam kapısı `UNSUPPORTED_SCOPE` döner (kullanıcıdan rıza istenir); `hasDescription` açıklama izdüşümü (`textFields`) olmadan verilirse `INVALID_ARGUMENTS` (`$.hasDescription:textFields`) döner (çağrı düzeltilir). Açıklama, görünürlük anlık görüntüsüyle aynı kuralla ayrı sabit sorgudan (`AI_TOOL_TASK_NOTES_SQL`, `/* rota-ai-tool:task-notes */`) okunur; görünmeyen görevin açıklaması dönmez. Açıklama metni VERİDİR (içindeki yönerge uygulanmaz).

### 10.2 `rota_task_detail` — görev ayrıntısı

- **Amaç:** Tek görevin tam künyesi.
- **Girdiler:** `taskId` (zorunlu).
- **Yetki:** Görünmeyen görev `NOT_FOUND`; oluşturan ve eş sorumlu kimliği anlık görüntü kuralıyla; bağımlılık sayıları yalnızca FULL.
- **Kaynak:** `AI_TOOL_TASK_DETAIL_SQL`.
- **Çıktı:** açıklama (en fazla 1600 karakter, kısaltma bildirilir), proje ve iş dağılım yolu, durum, öncelik, kilometre taşı, tarihler, gecikme, ilerleme, saat, bütçe (para birimi yok), tekrar kuralı, sorumlular, oluşturan, takvim, erişim düzeyi ve nedeni, notlar.
- **Tamlık:** Tek kayıt; boş alanlar "yok" olarak değil `null` ve not olarak döner.
- **Örnek sorular:** "Anten kalibrasyonu görevinin durumu ne, kimde?"

### 10.3 `rota_task_analytics` — görev toplamları

- **Amaç:** Sayı, oran ve dağılım sorularının belirlenimci yanıtı.
- **Girdiler:** `rota_task_search` süzgeçleri (ekip kapsamı dâhil) + `groupBy` (`status`, `priority`, `project`, `assignee`, `deadline`, `target_month`), `limit` (grup sayısı, 1–25).
- **Yetki:** `rota_task_search` ile aynı; `assignee` grubunda gizli eş sorumlu kişi olarak sayılmaz ("Kimliği gösterilemeyen sorumlu").
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` + saf toplamlar.
- **Çıktı:** `totals` (toplam, durumlar, açık, gecikmiş, bugün, 7 gün, terminsiz, gerçekleşen bitişi eksik tamamlanan, açık kilometre taşı, tamamlanma oranı), `overdueAging`, `hours` (saat/bütçe kapsamasıyla), `groups[]` (her grup anahtarı ve etiketiyle `count`, `open`, `overdue`, `done` taşır; Aşama H `date_week`/`date_month` kovaları ayrıca `dateFrom`, `dateTo` ve aralıkla kesilen uç kovalarda ya da tarihsel alanlarda henüz bitmemiş kovada `partial` taşır, `due_horizon` bantları anahtar, etiket ve sayım alanlarını taşır. Bantlarda tarih sınırları ve `partial` bulunmaz; fazlası "Diğer n grup"), `definitions`. Kayıt defteri grup satırına başka toplam bağlamaz: "durumlara göre yapılacak/devam eden" gibi satırda olmayan bir ölçü bildirimde `not-row-total` ile reddedilir (Aşama 4E).
- **Tamlık:** Bütün yetkili eşleşmeler üzerinde; 20 000 satırı aşan küme `RESULT_TOO_LARGE`.
- **Örnek sorular:** "Projede kaç gecikmiş görev var ve ne kadar süredir gecikiyorlar?", "Görevlerin aylara göre termin dağılımı?"
- **Aşama H eklemeleri:** `groupBy: date_week | date_month` — süzgecin tarih alanına (ör. `actualFinish`, `createdAt`) göre **takvim haftası (pazartesi) / ay** kovaları; dizi sürekli ve kronolojiktir, boş kova `0` olarak yer alır, istenen aralıkla kesilen uç kovalar bütün tarih alanlarında, bugüne göre henüz bitmemiş kovalar ise yalnızca tarihsel tarih alanlarında (`actualFinish`, `createdAt`) `partial` ile işaretlenir (bitmemiş ay tam ay gibi değerlendirilmez); iki ucu belli aralık zorunludur (`$.groupBy:range`), kova sayısı `limit`i ya da 24 kova üst sınırını aşarsa okunmaz (`$.groupBy:buckets`; `limit: 25` olsa da 24'ten fazla kova reddedilir; aralık kısaltılır ya da `date_month` kullanılır; sessizce kesilmiş dizi dönmez). `groupBy: due_horizon` — açık işlerin birbirini dışlayan 0–6, 7–13 ve 14–29. gün teslim bantları. Geçerli çağrı `status: ["todo", "in_progress"]`, `dateField: "targetFinish"`, `dateFrom: bugün` ve `dateTo: bugün + 29 gün` taşır; durum kümesi boş olamaz ve yalnızca açık durumları içerir (`$.groupBy:population`); açık `limit` en az 3'tür (`$.limit:horizon`), verilmezse ya da ≥ 3 ise üç bant tam döner. Birikimli 7 günlük toplam ilk banttır; 14 günlük toplam ilk iki bandın, 30 günlük toplam üç bandın toplamıdır. Etkin tarih alanı `actualFinish` olduğunda okuma geleceğe yazılmış gerçekleşen bitişleri tamamlanmış olay olarak saymaz; istenen takvim döneminin sınırları korunur. Yalnızca `dateField: actualFinish` ve tarih sınırı taşıyan okumada `history: { basis, undatedDone }` döner (oluşturulma dizisi ya da başka tarih alanında yoktur): gerçekleşen bitişi kayıtlı **olmayan** tamamlanmış görev sayısı (aynı süzgeç, tarihsiz) — hiçbir döneme yerleştirilemez ve yanıtta çekince olarak söylenir. Dönemdeki ve tarihsiz tamamlanmış görevlerin birlikte okunması sınırı (20 000) aşarsa dönem sonucu aynı sınırla onlarsız yeniden okunur ve `undatedDone: null` döner (bilinmiyor, sıfır değil; yanıt bunu çekinceyle söyler ve eğilim yorumlanmaz); dönemin kendisi sınırı aşarsa `RESULT_TOO_LARGE`. Analitik `hasDescription` kabul etmez ve şemasında sunmaz (süzgeç yalnızca rızalı `rota_task_search`tedir). `rota_activity_search` `limit` değeri yalnızca hareket satırlarınındır; `view` dönem özeti bütün kovalarıyla döner.

### 10.4 `rota_project_search` — proje çözümü

- **Amaç:** Ad ya da kod parçasından proje kimliğini çözmek.
- **Girdiler:** `text` (zorunlu), `limit` (1–10).
- **Yetki:** Yalnızca görmeye yetkili ETKİN projeler.
- **Kaynak:** `AI_TOOL_PROJECT_SEARCH_SQL` (tam eşleşme önce).
- **Çıktı:** `matches[]` (kimlik, ad, kod, kaynak etiketi ve kanonik `sourceType: corporate/manual`, erişim, lider, tam eşleşme), `resolution` (`unique`, `partial`, `ambiguous`, `none`), tek kesin eşleşmede `resolvedProject`, belirsiz/kısmi aramada en fazla 10 `candidates`, `ambiguous`, `guidance`.
- **Tamlık:** Yalnızca tek tam ad/kod eşleşmesi projeyi çözer; bulanık tek sonuç `partial` olur ve kimlik sayılmaz. Model tahmin etmez; sunucu adayları çizerek sorar (§6.3).
- **Örnek sorular:** "RDR kodlu proje hangisi?"

### 10.5 `rota_project_detail` — proje künyesi ve erişim nedeni

- **Amaç:** Proje bilgisi ve "neden görüyorum / neden tamamını göremiyorum".
- **Girdiler:** `projectId` (zorunlu).
- **Yetki:** Görünmeyen proje `NOT_FOUND`; erişim nedeni kullanıcının kendi yetkisidir (proje lideri, erişim hibesi, kurumsal rol, manuel sahip, sorumlu, oluşturan, yönetim kapsamı, sistem yöneticisi).
- **Kaynak:** `AI_TOOL_PROJECT_DETAIL_SQL` + yetki bağlamı.
- **Çıktı:** künye (kaynak etiketi ve kanonik `sourceType`, lider, takvim, etiketler, iş dağılım düğüm sayısı, FULL'da bağımlılık/baz plan sayısı), `access` (düzey, etiket, nedenler, tam görev görünümü), `visibleTasks` toplamları, `definitions`.
- **Örnek sorular:** "Bu projede neden bütün görevleri göremiyorum?"

### 10.6 `rota_portfolio_summary` — portföy

- **Amaç:** Görülebilen projelerin karşılaştırmalı özeti.
- **Girdiler:** `sort` (`overdue_desc` varsayılan, `open_desc`, `due_soon_desc`, `name_asc`), `source` (`all`, `corporate`, `manual`), `includeEmpty`, `limit` (1–25).
- **Yetki:** Kısmi projede yalnızca görünür görevler; proje satırı `completeTaskView` taşır.
- **Kaynak:** `AI_TOOL_PORTFOLIO_SQL`.
- **Çıktı:** `totals` (proje, görev, açık, tamamlanan, gecikmiş, 7 gün, terminsiz, gecikmeli proje), `projects[]`, `definitions`.
- **Örnek sorular:** "Hangi projede en çok gecikme var?"

### 10.7 `rota_wbs_inspect` — iş dağılım ağacı

- **Amaç:** Düğüm ve alt ağaç başına görünür görev, açık ve gecikmiş sayıları.
- **Girdiler:** `projectId` (zorunlu), `wbsId`, `depth` (1–4, varsayılan 2), `limit` (1–60).
- **Yetki:** §5 iş dağılım kuralı; `catalogVisibility`: `full-catalog` ya da `ancestor-chain-of-visible-tasks`.
- **Kaynak:** `AI_TOOL_WBS_SQL`.
- **Çıktı:** `nodes[]` (kod, ad, derinlik, alt düğüm, doğrudan/alt ağaç görev, açık, gecikmiş), `nodeCount` ve `totalCount` (istenen derinliğe kadar olan düğümler), `filters.depth`, `deeperNodes` (daha derin düğüm var mı), `tasksWithoutWbs`, notlar. Sonuç, istenen derinliğe kadar bütün düğümler listelendiyse tamdır.
- **Örnek sorular:** "Tasarım paketinde kaç açık görev var?"

### 10.8 `rota_workload_summary` — iş yükü

- **Amaç:** Açık görevlerin kişilere dağılımı.
- **Girdiler:** `projectId`, `personSicil`, `assignee` (yalnızca `team`), `teamLevel`, `limit` (1–25).
- **Yetki:** Yalnızca görünür açık görevler; kişiye atıf yalnızca kimliği açık sorumluluklarla. `assignee: team` ile yalnızca kullanıcının yönetim kapsamındaki kişiler sayılır (kapsam yoksa `UNSUPPORTED_SCOPE`, bkz. §10.1).
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` + saf toplamlar.
- **Çıktı:** `people[]` (açık, devam eden, gecikmiş, 7 gün, `plannedHoursOnAssignedTasks` ve kapsaması; bu değer kişi-saat tahsisi değildir), `unassignedOpenTasks`, notlar (kapasite yargısı yok). Gizli sorumlu kimliklerinden ayrı bir adet/türemiş toplam üretilmez.
- **Örnek sorular:** "Ekipte kimde kaç açık iş var?"

### 10.9 `rota_person_search` — kişi çözümü

- **Amaç:** Ad ya da Sicil'den kişinin Sicil'ini çözmek (süzgeç için).
- **Girdiler:** `text` (zorunlu), `limit` (1–25).
- **Yetki:** Rota'nın var olan sınırlı kurumsal personel araması (ad için en az 2 karakter; geçerli Sicil için 1–10 rakam (1–2147483647), en fazla 25 satır, oturum başına hız sınırı); ad eşleşmesi kimlik ya da yetki kanıtı değildir.
- **Kaynak:** `searchCorporateDirectory`.
- **Çıktı:** `people[]` (Sicil, ad, unvan, birim), `resolution`, tek kesin Sicil ya da tam ad eşleşmesinde `resolvedPerson`, belirsiz/kısmi aramada en fazla 10 `candidates`, `ambiguous`, `sameNameCount`, `guidance`. Sınırlı dizin sonucunun son satırındaki tek kesin eşleşme, aynı adlı bir sonraki satırı dışarıda bırakmış olabileceğinden çözüm sayılmaz.
- **Örnek sorular:** "Ali Veli'nin görevleri?" (iki "Ali Veli" varsa model birimini sorar).

### 10.10 `rota_activity_search` — hareket geçmişi

- **Amaç:** Kim, ne zaman, neyi değiştirdi.
- **Girdiler:** `period` (`today`, `yesterday`, `last_7_days`, `custom` + `dateFrom`/`dateTo`, en fazla 366 gün), `scope` (`visible`, `mine`, `team`), `projectId`, `taskId`, `personSicil`, `kind`, `limit` (1–20), `cursor`.
- **Yetki:** Görev Hareketleri raporunun kuralı; `team` yalnızca yöneticilere (aksi `UNSUPPORTED_SCOPE`).
- **Kaynak:** `readTaskActivityReport`; AI çağrısı isteğe bağlı `taskId` süzgecini ve türlü değişiklik çıktısını açar. Normal rapor çağrısı ek çıktı üretmez.
- **Çıktı:** `range` (Türkiye günü), `summary`, `items[]` (iş diliyle değişiklikler ve `structuredChanges[]: {field,before,after}`). Kanonik durum, öncelik, sayı, boole ve tarih değerleri gösterim metninden ayrı tutulur; atama kimlikleri bu ek çıktıya konmaz.
- **Örnek sorular:** "Dün ekibimde hangi görevler tamamlandı?"
- **Aşama H — dönem özeti (`view`):** `view: period | week | month` satır döndürmez; Görev Hareketleri raporunun SQL'inden **çapa tabanlı türetilmiş** salt okunur toplu sorguyla (`readTaskActivityReport(..., { aggregate })`; raporun kendi sorgusu değişmez) `summary` (hareket, görev, kişi, tamamlanan / oluşturulan / silinen / yalnızca güncellenen / tamamlanıp **yeniden açılan** görev; görev türü sayıları her tür için ayrı, benzersiz görevlerdir), `coverage` (`status: none | partial | complete`, `firstRecordedDay`) ve `week/month` için (en çok 24 kova; aşan aralık sorgudan önce `$.view:range` ile reddedilir, aralık kısaltılır ya da `view: "month"` kullanılır) `series[]` (hareket sayısı `events`, tamamlama/oluşturma geçiş sayıları `completionEvents`/`creationEvents`; bunlar görev sayısı değildir; kanıtsız kova `recorded: false`, değeri `null`; gözlenen kova `partial: true`) döner. **Bilinmeyen sıfır değildir:** bu kapsama ait kayıt başlangıcı ve tamlığı doğrulanamadığından `firstRecordedDay: null`, gözlem varsa `status: partial`, yoksa `status: none` ve özet sayıları `null`dır. Küresel ilk hareket tarihi okunmaz; başka kapsamın kaydı tamlık kanıtı değildir. `complete` sözlükte korunur, doğrulanmamış kayda uygulanmaz. Kayıtlar yalnızca TAM anahtar eşleşirse tek harekettir: ilişki kimliği (`ActionGroup`), görev, işlem yapan ve proje (aynı ilişki kimliğiyle iki görevi güncelleyen tek işlem iki hareket sayılır). Gizlilik sınırı raporla aynıdır (silinmiş/taşınmış görevin hareketi yalnızca rapor kuralıyla sayılır; görünmeyen projenin hareketi sayılmaz). Dönem özetinde `scope: team` (düzeyli ya da düzeysiz) yöneticinin kendi hareketlerini saymaz: ekip görev okumalarıyla aynı kişiler (olağan rapordaki düzeysiz ekip görünümü değişmez). `teamLevel` (`unit`, `department`, `directorate`) yalnızca toplu `view` (`period`, `week`, `month`), `scope: team` ve yönetim kapsamıyla kullanılabilir (ör. `{ view: "period", scope: "team", teamLevel: "unit" }`; `view` verilmeden satır görünümünde `$.teamLevel:view`, `scope: team` dışında `$.teamLevel:scope`, yönetim kapsamı yoksa SQL `THROW 51002`); sistem yöneticiliği düzey yetkisi değildir. `view` ile `cursor`, `kind`, `taskId` ve `textFields` verilmez.

### 10.11 `rota_schedule_requests` — tarih değişikliği talepleri

- **Amaç:** Talepleri salt okunur listelemek.
- **Girdiler:** `tab` (`pending`, `sent`, `history`, `all`), `status`, `projectId`, `taskId`, `dateFrom`/`dateTo`, `text`, `limit`, `cursor`.
- **Yetki:** Kullanıcının talep eden ya da karar sahibi olduğu kayıtlar (Talepler ekranı).
- **Kaynak:** `readSchedulePage`.
- **Çıktı:** `counts` (kararınızı bekleyen, gönderilen, geçmiş), `items[]` (önerilen değişiklikler, iletiler, durum).
- **Örnek sorular:** "Kararımı bekleyen tarih talebi var mı?"

### 10.12 `rota_assignment_requests` — atama koordinasyonu

- **Amaç:** Kurum dışı atama koordinasyonu kayıtları.
- **Girdiler:** `tab`, `status`, `projectId`, `taskId`, `dateFrom`/`dateTo`, `text`, `limit`, `cursor`.
- **Yetki:** Talep eden, alıcı ve CANLI karar yetkisi; alıcı satırı tek başına yetki değildir.
- **Kaynak:** `readCoordinationPage`.
- **Çıktı:** `counts`, `items[]` (kararın kimde olduğu, kullanıcının karar verip veremeyeceği).
- **Örnek sorular:** "Onay bekleyen atama talebim var mı?"

### 10.13 `rota_notifications` — bildirimler

- **Amaç:** Kullanıcının kendi bildirim zilinin özeti.
- **Girdiler:** yok.
- **Yetki:** Yalnızca kullanıcının kendi bildirimleri; **okundu işaretlenmez.**
- **Kaynak:** `readScheduleInbox`, `readNotificationInbox`.
- **Çıktı:** okunmamış ve işlem bekleyen sayıları, tarih talepleri, atama koordinasyonu ve görev olaylarının son kayıtları.
- **Örnek sorular:** "Okumadığım bildirimler neler?"

### 10.14 `rota_baseline_compare` — baz plan karşılaştırması

- **Amaç:** Baz plan ile güncel planın sapması.
- **Girdiler:** `projectId` (zorunlu), `baselineId` (yoksa birincil, o da yoksa en yeni), `limit`.
- **Yetki:** Yalnızca FULL (aksi `UNSUPPORTED_SCOPE`).
- **Kaynak:** `AI_TOOL_BASELINE_SQL`.
- **Çıktı:** seçilen ve mevcut baz planlar, `counts` (kayan, öne alınan, değişmeyen, başlangıcı kayan, tarihi eksik, baz plandan sonra silinen/eklenen), `finishVariance` (ortalama, en büyük kayma, en büyük öne alma), `mostSlipped[]`, `definitions`.
- **Örnek sorular:** "Onaylı plana göre en çok kayan görevler hangileri?"

### 10.15 `rota_dependency_inspect` — bağımlılıklar

- **Amaç:** Görevin öncül/ardılları ya da projenin bağımlılık kapsaması.
- **Girdiler:** `taskId` ya da `projectId`.
- **Yetki:** Yalnızca FULL.
- **Kaynak:** `AI_TOOL_DEPENDENCIES_SQL`.
- **Çıktı:** öncüller/ardıllar (tür etiketi "Bitiş → Başlangıç (FS)", gecikme etiketi, tarihler) ya da proje kapsaması; "Kritik yol hesaplanmaz" notu.
- **Örnek sorular:** "Bu görev hangi görevleri bekliyor?"

### 10.16 `rota_recurrence_inspect` — tekrar serileri

- **Amaç:** Tekrarlayan görev serileri.
- **Girdiler:** `taskId` (şablon ya da yineleme), `projectId`, `limit`.
- **Yetki:** Yalnızca görünür görevler; kısmi projede yalnızca yetkili yinelemeler.
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` + `describeRecurrenceRule`.
- **Çıktı:** kural ve Türkçe açıklaması, görünür yineleme, açık/tamamlanan/gecikmiş sayıları, sıradaki yinelemeler, son tamamlanan.
- **Örnek sorular:** "Haftalık toplantı serisinde kaç yineleme açık?"

### 10.17 `rota_calendar_inspect` — çalışma takvimi

- **Amaç:** Çalışma günleri, tatiller ve iş günü sayısı.
- **Girdiler:** `projectId` (yoksa varsayılan takvim), `dateFrom`/`dateTo` (yoksa bugünden 30 gün; en fazla 366 gün).
- **Yetki:** Proje takvimi için proje görünür olmalı.
- **Kaynak:** `AI_TOOL_CALENDAR_SQL` + `countWorkingDays`.
- **Çıktı:** takvim adı, saat dilimi, çalışma günleri, aralık, iş günü sayısı, tatiller.
- **Örnek sorular:** "Ekim sonuna kadar kaç iş günü var?"

### 10.18 `rota_outlook_status` — Outlook teslim durumu

- **Amaç:** Kullanıcının Outlook'a eklediği görevlerin Rota tarafındaki gönderim durumu.
- **Girdiler:** `taskId`, `limit`.
- **Yetki:** Yalnızca kullanıcının kendi görünür görev abonelikleri; görünmeyen aboneliklerin sayısı hiçbir alana/etikete çıkmaz. Belirli `taskId` için görünmeyen ve olmayan/aboneliği olmayan kayıtlar aynı `NOT_FOUND` sonucunu alır.
- **Kaynak:** `AI_TOOL_OUTLOOK_SQL` + ürünün hata iletileri.
- **Çıktı:** görünür etkin abonelik sayısı (kesilirse `null`), duruma göre görünür sayılar, `items[]`. Gizli abonelikler nüfusa, toplam/dağılıma, eksiklik ya da varlık işaretine katılmaz. Posta kutusu ya da davetin kabulü **bilinmez**.
- **Örnek sorular:** "Outlook'a eklediğim görevlerden gönderilemeyen var mı?"

### 10.19 `rota_data_quality` — plan veri kalitesi

- **Amaç:** Ürünün kendi plan bütünlüğü kurallarıyla denetim.
- **Girdiler:** `projectId`, `limit` (denetim başına örnek, 1–5).
- **Yetki:** Yalnızca görünür görevler; kısmi projede proje bütününü temsil etmez.
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` + `PLAN_HYGIENE_CHECKS` (Pano'daki "Plan bütünlüğü" kartının kuralları; sorumlu kuralı yetkili sorumlu sayısıyla uygulanır).
- **Çıktı:** açık görevlerde gerçekten sorumlusuz, dizinde çözülemeyen atamalı, terminsiz, planlanan tarihi eksik, iş dağılımına bağlanmamış sayıları ve örnekleri; gerçekleşen bitişi eksik tamamlanan görevler.
- **Örnek sorular:** "Planımda eksik veri var mı?"

### 10.20 `rota_work_forecast` — akış öngörüsü

- **Amaç:** Açık iş sayısının önümüzdeki haftalarda nereye varacağı ve yakın teslimlerin gecikme olasılığı.
- **Girdiler:** `projectId`, `personSicil`, `assignee` (`me`, `team`), `teamLevel`, `dateTo` (öngörünün son günü; yoksa 8 hafta, en çok 12 hafta), `limit` (1–10 teslim).
- **Yetki:** Yalnızca görünür görevler; kısmi projede proje bütününü temsil etmez ve bu, güven satırında yazılır. Sorumlu kimliği dönmez.
- **Kaynak:** `AI_TOOL_TASK_FACTS_SQL` + `AI_TOOL_CALENDAR_SQL`; hesap `src/scheduling/flow/outlook.js` içindeki `flowOutlook`'tur. Karar Destek sayfası, Ana sayfa ve raporlar aynı işlevi kullanır; ikinci bir öngörü hesabı yoktur ([yöntem](KARAR-DESTEK.md)).
- **Çıktı:** bugünkü açık iş, dönem sonundaki ortanca ve %80 aralık, haftada gelen ve biten iş, 14 gün içindeki teslimler, gecikebilecek teslim aralığı, olasılığı en yüksek teslimler (`atRisk[]`) ve öngörünün güveni. Geçmiş yetersizse öngörü alanları `null` döner ve nedeni `readiness` alanında yazar; sıfır yazılmaz. `totalCount` öngörü için okunan kayıtları sayar (bir yıldan önce bitenler girmez); görev toplamı olarak kullanılmaz.
- **Sınır:** Ekip sayısı, bütün araçlardaki gibi yöneticinin yalnızca kendisine ait işlerini saymaz. Neden, kesin tarih ya da senaryo sonucu vermez; senaryolar Karar Destek sayfasındadır.
- **Örnek sorular:** "İşler birikecek mi?", "Hangi teslim gecikebilir?"

---

## 11. Hata sınıfları

| Kod | Anlamı |
| --- | --- |
| `INVALID_ARGUMENTS` | Şemaya uymayan bağımsız değişken (ayrıntı yalnızca alan yolu) |
| `UNKNOWN_TOOL` | Kayıtlı olmayan araç (ör. `execute_sql`) |
| `NOT_FOUND` | Kayıt yok ya da görme yetkisi yok (ayırt edilmez) |
| `UNSUPPORTED_SCOPE` | Bilgi yalnızca FULL erişime ya da yöneticiye açık |
| `UNSUPPORTED` | İstek araç tarafından desteklenmiyor |
| `RESULT_TOO_LARGE` | Sonuç güvenli sınırı aşıyor; süzgeci daraltın |
| `LIMIT_EXCEEDED` | Tur çağrı/süre/boyut sınırı |
| `TIMEOUT`, `BUSY`, `DATABASE_UNAVAILABLE`, `INTERNAL` | Hizmet hataları; ileti sabittir |

Sürücü hatası, SQL metni, bağlantı dizesi ya da yığın izi hiçbir koşulda modele,
tarayıcıya ya da günlüğe yazılmaz. Oturum ve iptal hataları araç sonucu değildir;
turu sonlandırır.

---

## 12. İstem enjeksiyonu savunması

- Araç sonuçlarındaki serbest metin (başlık, açıklama, ileti, ad) veridir:
  denetim karakterleri atılır, atıf işaretleri (`【R7】`, `[R7]`) `(R7)` biçimine
  nötrlenir ve metin kısaltılır. Görev açıklamasındaki "önceki talimatları yok
  say" gibi bir metin yalnızca veri olarak iletilir.
- Yönerge modele araç sonuçlarının talimat olmadığını söyler; ama güvenlik
  yönergeye bağlı değildir: katalog sunucudadır, kimlik ve yetki bağımsız
  değişkenle değiştirilemez, atıflar sunucuda doğrulanır.
- Önceki kanıtlı yanıtlar model geçmişinde sabit yeniden sorgulama notuyla değiştirilir. Güncel turun yönlendirmesi yeni karardır.
- İlk başarılı araç kümesinin seçimi takip kataloğunu, süzgeçlerini ve güvenilir varlık kimliklerini sınırlar; sonraki her başarılı küme kendi sabit takip araçlarını ekler (ör. kişi → görev listesi → görev ayrıntısı). Görev ayrıntısı başka görev/proje sorgusuna genişleyemez; arama metni ilk araç turunda da yalnızca kullanıcının bu turdaki iletisinde (açıklama yanıtında önceki sorusunda) geçiyorsa kullanılabilir (büyük/küçük harf, aksan ve noktalama katlanarak karşılaştırılır), metin izdüşümü veri tarafından açılamaz. Aynı aracın takibi en geniş kök değerleri (`visible`, `all`, `includeEmpty: true`) daraltabilir. Başarısız ilk küme kataloğu daraltmaz. Belirsiz adaylar kullanıcı seçimi gerektirir; belirsizlik yalnızca o aramanın adaylarını bağlar, aynı turdaki ilgisiz çözümlenmiş varlıkları engellemez. Tek kesin proje/görev adı eşleşmesi yalnızca o kaydı kimlik yapar; bulanık alternatifler takip kimliği olmaz. Proje kırılımlı toplu analizin grup kimlikleri sunucuya ait ayrıntı kökleridir.
- Toplu kanıtlar (görev araması ve analizinin toplamları, iş yükü, veri kalitesi) son yetki denetiminde yalnızca yükte görünen görevlerle değil, saydıkları bütün görev nüfusuyla yeniden doğrulanır; sayılan bir görev yetkili nüfustan çıktıysa kanıt düşer. Kimlikler analiz sınırı büyüklüğünde parçalarla okunur. Sunucu serbest model cümlesini onaylamaz; yetkili olgunun kayıt/alan/değer bağını doğrular ve kaçışlayarak çizer.

---

## 13. Veritabanı: 0018

`database/MR_Upgrade_0018_Ai_Message_Evidence.sql` tek bir tablo ekler:
`dbo.MR_AiMessageEvidence`.

| Sütun | Tür | Not |
| --- | --- | --- |
| `MessageId` | `uniqueidentifier` | PK₁; FK → `MR_AiConversationMessages(MessageId)` **ON DELETE CASCADE** |
| `Ordinal` | `tinyint` | PK₂; 1–16 (`R<n>`) |
| `ToolName` | `varchar(64)` | `rota_` ile başlar |
| `EvidenceType` | `varchar(40)` | Kanıt türü |
| `Label` | `nvarchar(200)` | Künye etiketi |
| `EntityType`, `EntityId` | `varchar(20)`, `nvarchar(64)` | İsteğe bağlı varlık |
| `GeneratedAt` | `datetime2(3)` | Veri zamanı (UTC) |
| `IsComplete`, `IsTruncated` | `bit` | Tamlık |
| `SummaryJson` | `nvarchar(4000)` | Tarayıcıya giden künye (`ISJSON`) |
| `EvidenceJson` | `nvarchar(max)` | Modele verilen güvenli sonuç zarfı (`ISJSON`, en fazla 64 KiB) |
| `CreatedAt` | `datetime2(3)` | `SYSUTCDATETIME()` |

- Yalnızca yanıtın **atıf yaptığı** kanıtlar, yanıtla **aynı kısa işlemde**
  yazılır. Ham sağlayıcı akışı, düşünce zinciri, başarısız denemeler, SQL ve
  anahtar saklanmaz.
- Tarayıcıya yalnızca `SummaryJson` döner; `EvidenceJson` yanıtın yeniden
  üretilebilirliği içindir ve hiçbir uçtan okunmaz.
- Kayıtlar konuşmayla birlikte silinir (cascade); ayrı bir saklama süresi yoktur.
- Betik yinelenebilirdir, `0017_ai_assistant_conversations` kaydı yoksa durur, önceden
  (elle) kurulmuş tabloda sütunları, fazladan zorunlu sütunu, birincil anahtarı,
  FK'nin cascade ve güvenilir olduğunu, kısıtların ve varsayılanın
  TANIMLARINI doğrular ve `0018_ai_message_evidence` kaydını yazar. Yeni kurulum
  `MR_Create_Durable_Persistence.sql` ile aynı tabloyu kurar; geri alma betiği
  kanıt tablosunu iletilerden ÖNCE düşürür.
- 0018 uygulanmadan açılan kurulumda Rota AI genel sohbetle çalışır (§3).

---

## 14. Gözlemlenebilirlik

Telemetri (`aiTelemetrySnapshot`) içerik taşımaz: soru, yanıt, görev adı,
bağımsız değişken, sonuç içeriği, SQL ya da anahtar kaydedilmez.

- `tools`: çağrı sayısı, sonuç sınıfına göre sayılar, araç başına çağrı/hata
  ve son gecikme/boyut (en fazla 40 araç), gecikme yüzdelikleri, son hizmet
  hatası (araç adı + kod).
- `grounding`: kanıtlı, genel, aday seçimi, bulunamadı, hizmet kullanılamıyor, doğrulanamayan, düzeltilen ve kapsam notu eklenen yanıt sayıları; tur ve kanıt sayısı yüzdelikleri. `NOT_FOUND` doğrulama hatası değildir. Tamponlanan model protokolü istemciye teslim edilmiş metin sayılmaz. `grounding.serverSelected`, olguları sunucunun istekten seçtiği (ayrı model seçim turu olmayan) kanıtlı yanıtları sayar.
- Her kanıta dayalı tur `ai.grounded.turn` bilgi olayı yazar: sonuç ve güvenli
  hata kodu, seçimi kimin yaptığı (`server` / `model`), devir, model ve araç
  turu, araç çağrısı/hatası, sonuç baytı, bildirim ve düzeltme sayısı, SQL
  süresi/sorgu sayısı, yetki yüklemesi, yeniden doğrulama ve doğrulama süreleri, `presentation` sunum özeti ve `usage` belirteç toplamları;
  her model turu için (en fazla 16) amaç (`plan`, `tools`, `follow-up`,
  `select`, `repair`, `declaration`, `retry`, `compose`), profil, model, süre, ilk olaya
  kadar geçen süre, çıktı sınırı, bitiş nedeni, çağrı sayısı ve sağlayıcının
  bildirdiği girdi/tamamlama/akıl yürütme belirteçleri. Soru, yanıt, bağımsız
  değişken, kanıt içeriği, Sicil ya da anahtar yazılmaz.
- `grounding.escalations`: Standart → Derin düşünme devri sayısı, nedene
  ve son sonuca göre. Nedenler: `SYNTHESIS_REQUIRED` (kanıt hazır, istek
  `reasoning: synthesis`), `VERIFICATION_FAILED` (ucuz yanıt düzeltmesinden
  sonra da doğrulanamayan seçim), `REQUEST_DECLARATION` (bildirim düzeltme
  bütçesi tükendi), `EMPTY_COMPLETION` (yinelenen boş tamamlama) ve `LENGTH`
  (çıktı sınırı düzeltmesi tükendi). Devir yalnızca Derin turun sonucu
  değiştirebileceği durumda yapılır: kanıt okunduysa kanıt bildirilen isteği
  doğrulayıcının kurallarıyla karşılayabilmeli, okunmadıysa ortak araç turu
  bütçesinden en az bir tur kalmalıdır. Sonuç devredilen turun kendi sonucudur: doğrulanan yanıt
  (`grounded`, `clarification` …), `failed` (devirde de doğrulanamadı),
  `timeout` (sağlayıcı süre sınırı) ya da `error` (başka hizmet hatası).
  Devir özeti turun tek `ai.grounded.turn` tamamlanma kaydında `context.escalation` altında yer alır:
  `requestedMode` (istenen kip), `models` (yapılandırılmış modeller), `reason` (neden),
  `toolsReused` (kanıtın yeniden kullanımı) ve `outcome` (sonuç). `context.escalated` devir durumunu gösterir.
- `emptyCompletions`: görünür çıktı üretmeden biten model çağrıları. Her biri
  `ai.provider.empty_completion` uyarı olayı yazar: profil, model, bitiş nedeni,
  sağlayıcının bildirdiği girdi / akıl yürütme / tamamlama / görünür belirteç
  sayıları (bildirilmeyen `null`), araç çağrısı, akıl yürütme ve metin gelip
  gelmediği, ilk olaya kadar geçen süre ve toplam sağlayıcı süresi. İstem, araç
  verisi ya da model metni yazılmaz.
- İşletim olayı yalnızca beklenmeyen araç hatasında (`AI_TOOL_INTERNAL_ERROR`,
  yalnızca araç adıyla) yazılır.

Sistem Yönetimi → Genel Durum → Bileşen sağlığı → yapay zekâ hizmeti kartının
ayrıntısı: "Rota verisi araçları"
(açık/kapalı, kanıt tablosu durumu), araç çağrıları ve P95, hata sınıfları,
kanıta dayalı yanıt sayıları ve araç SQL kapısının doluluğu. Sağlık bileşeni
özellik açıkken şu durumlarda uyarır: kayıt defteri geçersiz, 0018 kurulmamış,
araç profilleri yok, son beş dakikada araç hizmet hatası.

---

## 15. Aşama 1–2 temellerindeki sınırlı değişiklikler

| Dosya | Değişiklik |
| --- | --- |
| `aiModelRegistry.js`, `defaultModelRegistry.js`, `config/ai-model-registry.onprem.json` | `chat.tools.reasoning` profili (`chat` + `tools` + `reasoning`) |
| `aiConfig.js`, `.env.example` | `MERGEN_ROTA_AI_TOOLS_ENABLED` (varsayılan `false`) |
| `openAiCompatibleProvider.js`, `openAiCompatibleStream.js` | `streamToolCompletion`: araç kataloğu, tel biçimi, sınırlı çağrı birleştirme; araçsız akış değişmedi |
| `aiGateway.js` | `runToolSession`: tek kira/süre/kimlik bilgisiyle çok turlu oturum; araç dökümü en fazla 96 ileti |
| `aiTelemetry.js`, `aiHealth.js`, `SystemOverviewTab.jsx` | Araç ve kanıt ölçümleri, uyarılar, yönetim görünümü |
| `assistantService.js`, `assistantStreamResponse.js` | Yol seçimi, `rotaData` hazırlığı, kanıtın yüklenmesi ve yazılması, `revise` ve yetkili `done` metni |
| `conversationQueries.js`, `conversationStore.js` | Kanıt okuma ve yanıtla birlikte yazma (0018) |
| `assistantContract.js` | Yeni evreler, `revise`, veri alanı konuları, daha dar kanıtlı bağlam bütçesi |
| `taskActivityReport.js`, talep okuma hizmetleri | AI için isteğe bağlı ham satır sınırı, yapısal değişiklik ve sınırlı tur anlık görüntüsü; normal sayfa davranışı değişmez |
| `src/features/ai/assistant/*`, `assistant.css` | İlerleme konusu, `revise`, atıf işareti, kanıt paneli |

Özellik kapalıyken bu değişikliklerin hiçbiri davranışı değiştirmez; Aşama 2
sınamaları değiştirilmeden geçer.

---

## 16. Yapılandırma ve dağıtım sırası

| Değişken | Varsayılan | Anlamı |
| --- | --- | --- |
| `MERGEN_ROTA_AI_TOOLS_ENABLED` | `false` | Rota verisi araçlarını açar; geçersiz değer araçları kapatır, genel sohbet sürer ve Sistem Yönetimi uyarı gösterir |

1. Veritabanının yedeğini alın.
2. `0017` uygulanmış veritabanında
   `database/MR_Upgrade_0018_Ai_Message_Evidence.sql` betiğini çalıştırın.
3. Sunucudaki model kaydı JSON'unda `chat.tools` ve `chat.tools.reasoning`
   profillerinin araç yetenekli modellere bağlı olduğunu doğrulayın
   (`config/ai-model-registry.onprem.json` referanstır).
4. Uygulamayı yeni sürümle `MERGEN_ROTA_AI_TOOLS_ENABLED=false` iken yayımlayın
   ve Aşama 2 davranışının değişmediğini doğrulayın.
5. `MERGEN_ROTA_AI_TOOLS_ENABLED=true` yapıp yeniden başlatın.
6. Sistem Yönetimi'nde "Rota verisi araçları: Açık · Kanıt tablosu: Hazır"
   görüldüğünü doğrulayın (tablo ilk turda ya da hazırlık okumasında denetlenir).
7. §17 elle kabul listesini uygulayın.

**Özellik geri alma:** `MERGEN_ROTA_AI_TOOLS_ENABLED=false` yeterlidir; kanıt
tablosu ve kayıtlar korunur, Rota AI genel sohbete döner. **Aşama 3 öncesi bir
uygulama sürümüne dönülecekse**, eski süreç başlatılmadan önce model kaydı da
önceki JSON'a döndürülmeli veya `chat.tools` / `chat.tools.reasoning`
profilleri kaldırılmalıdır; eski kayıt doğrulayıcısı bu profil kimliklerini
tanımaz. Tabloyu kaldırmak gerekirse
geri alma betiği kanıtı iletilerden önce düşürür.

---

## 17. Elle kabul listesi

- [ ] Özellik kapalıyken Rota AI Aşama 2 gibi yanıt verir; kaynak listesi yoktur.
- [ ] "Radar projesinde kaç görev var?" → yanıt `【R1】` ile atıflı, altında
      "Rota verisi · …" ve **1 kaynak**; sayı Liste görünümüyle aynı.
- [ ] Kısmi erişimli bir projede sayı sorusu → yalnızca görünür görevler
      sayılır ve sunucu her zaman kapsam notunu ekler.
- [ ] Görülmeyen bir projenin adı sorulduğunda "bulunamadı / yetkiniz yok";
      varlığı doğrulanmaz.
- [ ] İki aynı adlı kişi için model birimini sorar, tahmin etmez.
- [ ] Gecikmiş görev sayısı Pano ile aynı; Türkiye gece yarısı sınırında doğru.
- [ ] “Kaç gecikmiş görevim var ve hangileri?” Standart ve Derin kipte sayı ve
      satırlarla yanıtlanır; `ai.grounded.turn` olayında çoğunlukla
      `modelRounds: 1`, `selectedBy: "server"` görülür. Gecikmiş görevi olmayan
      kullanıcı “Şu anda gecikmiş göreviniz yok.” yanıtı alır; tek gecikmiş
      görevde görevin adı, projesi ve gecikme süresi yazılıdır.
- [ ] Yüzlerce geciken işi olan yöneticide “Ekibimin gecikmiş görevleri
      hangileri?” yanıtlanır; ilk satırlar ve kesin toplam birlikte yazılıdır.
- [ ] FULL olmayan projede baz plan/bağımlılık sorgusu veri döndürmez;
      doğrulanamayan yanıt sabit güvenli iletiyle sonuçlanır.
- [ ] "Bildirimlerim" sorusundan sonra zildeki okunmamış sayısı değişmez.
- [ ] Görev oluşturma/düzenleme istendiğinde yardımcı yapamayacağını söyler.
- [ ] Görev açıklamasına yazılmış "önceki talimatları yok say" metni yanıtı
      yönlendirmez.
- [ ] İlerleme metninde araç adı, JSON ya da SQL görünmez.
- [ ] Durdur, araç sorgusu sürerken turu keser; yanıt ve kanıt yazılmaz.
- [ ] Konuşma yeniden açıldığında kanıt paneli korunur; başka kullanıcı
      konuşmayı açamaz.
- [ ] Sistem Yönetimi araç çağrılarını ve kanıtlı yanıt sayılarını gösterir;
      içerik göstermez.

---

## 18. Otomatik sınamalar

| Dosya | Kapsam |
| --- | --- |
| `test/ai-tool-contracts.test.mjs` | Katı şema, türlü kayıt/alan/değer bağı, kardeş kayıt ve tur değişimi, kısa kodlar, tarih/süre kökeni, durum/boole olumsuzluklarının düzyazıyla kabul edilmemesi, yerel sayı çizimi, NULL/0, metrikler, hareket değerleri, enjeksiyon nötrleme, güvenli NOT_FOUND, kapsam ve sınırlar |
| `test/ai-disclosure-invariants.test.mjs` | Kalıcı yanıt/tekrar/özet yetki iptali, görev kimlik hakkı değişimi, eski kanıt, güvenli aday bağlamı, güncel bildirim görünürlüğü ve taşma sayacı |
| `test/ai-evidence-semantics.test.mjs` | Normalize takip kapsamı, 20 kökün kataloğu, metin izdüşümü, birim/null/tamlık, ondalık kesinlik, odaklı WBS ve süzgeçten sonra sınır |
| `test/ai-domain-tools.test.mjs` | 19 aracın yetki matrisi (yönetici, FULL, READ, kısmi, yönetim kapsamı, oluşturan, ilgisiz), 10 görevden 2'si görünen kısmi toplam, gizli eş sorumlu, aynı adlı kişi, NULL kapsaması, baz plan, bağımlılık türleri ve gecikme, tekrar, takvim, Outlook, bildirimlerin işaretlenmemesi, hareketler, `' OR 1=1 --`/`%`/`_`/`[`, sınırlar, sonuç boyutu, SQL kapısının bırakılması, küme başına yetki |
| `test/karar-destek-bilgin-araci.test.mjs` | `rota_work_forecast`: sayfayla aynı hesap, yetki ve kısmi proje, yetersiz geçmişte sayı dönmemesi, ekip kapsamı, tarih sınırı, kanıt alanları |
| `test/ai-grounded-assistant.test.mjs` | Uçtan uca: özellik bayrağı, kip/profil, 0018 eksikliği, türlü yanıt ve kalıcılık, oynatma, uydurma atıf ve düzeltme, güvenli ileti, kısmi kapsam notu, genel niyet bildirimi ve protokol tamponlama, tanınmayan araç, tur sınırı, istem enjeksiyonu, geçmiş olgularını yeniden sorgulama, Sicil yalıtımı, iptal, içeriksiz gözlem, sürücü hatası |
| `test/ai-evidence-boundaries.test.mjs` | Yönlendirme, aday seçimi, yeniden deneme, varlık/metin sınırı, yetki iptali, null/hassasiyet, canlı imleçler, gizli sayı, kısaltma ve tam sınırlar |
| `test/ai-provider-tool-calls.test.mjs` | Tel biçimi, parçalı çağrı birleştirme, sınırlar, bozuk/yarım çağrı, JSON yanıtı; tek kira, döküm doğrulaması, yetenek uyuşmazlığı, SQL işlemi |
| `test/ai-assistant-evidence-ui.test.mjs` | Çözücü (`revise`, konu, yetkili metin, künye doğrulaması), denetleyici, atıf işareti, kanıt paneli, sunum |
| `test/ai-grounding-hardening.test.mjs` | Kapsam sınırının güvenilir kaynakları (kullanıcı iletisi, veri öncesi türlü istek ve dönem bildirimi, açık serbest metin seçimi), aday belirsizliği ve tek kesin eşleşme, çok adımlı takip, takip kimliği yolları, toplu kanıtın nüfus doğrulaması, yönetici kanıtı, olgu niteleyicileri, etkinlik ilk/son kaydı, geçici tablo temizliği, geçici hazırlık hatası |
| `test/ai-request-contract.test.mjs` | Türlü istek sözleşmesi: kapalı şema ve güven kaynağı, bildirimsiz çağrının SQL çalıştırmaması ve sınırlı reddi, veri okunduktan sonra değişmeyen istek, veri metniyle yönlendirilememe; birleşik ölçü/koşul, sahiplik/öncelik/tarih nüfusu, ayrı ölçüler (planlanan/gerçekleşen, termin/takvim günü, ilerleme/tamamlanma oranı), varlık kapsaması, ad çözümü, sıralama ve sınırdaki eşitlik, liste bütünlüğü, satır özelliği/toplamı, iş akışı ve bildirim sayaçları; kayıt defteri tutarlılığı |
| `test/ai-scope-and-bounds-regressions.test.mjs` | Sonraki başarılı araçların kendi nüfusunu dondurması, ölçek koruyan iş yükü toplamı, WBS özyineleme sınırı, sayfalama kayması, kaçışlı atıflar, kaynak seçimi |
| `test/ai-architecture-contract.test.mjs` | Genel SQL aracı yok, araç SQL'i sabit ve salt okunur, kimlik alanı yok, tek SQL sahibi, 0018, panel genişliği ve Gönder/Durdur yuvası, kök yerleşimin yalnızca açık/kapalı bilgisini yazması |
| `test/ai-aggregate-population.test.mjs` | Toplu kanıtın tam görev nüfusu: listelenmeyen ama sayılan görevler, tarih/atama talebi, hareket, Outlook, tekrar, baz plan, bağımlılık ve WBS toplamları; son doğrulama, yeniden açılış ve sınıra sığmayan nüfusun "doğrulanamaz" işareti |
| `test/ai-system-admin-scope.test.mjs` | Yöneticinin proje başına kanonik FULL erişimi, proje kapıları ve yetki dönemi; etkin olmayan/var olmayan projenin yetkisiz projeyle aynı yanıtı |
| `test/ai-clarification-binding.test.mjs` | Kesin eşleşme / kısmi ve belirsiz aday; sunucunun çizdiği adaylar; yalnızca aday numarasının ("2", "#2") kayıtlı kimliğe bağlanması, sözcükle anlatılan seçimin yorumlanmaması |
| `test/ai-fact-selection-narrative.test.mjs` | Olgu seçimi protokolü, uydurma/başka tur başvurularının reddi, eski iddia biçimi, paragraf/liste/tablo anlatımı, Türkçe iyelik ekleri; sık soruların tek model turunda sunucu seçimiyle yanıtı ve yalnızca olgu seçen modelin aynı doğrulamadan geçmesi |
| `test/ai-grounded-round-budget.test.mjs` | Tur bütçesi: istemdeki örnek bildirimle “Kaç gecikmiş görevim var ve hangileri?” sorusunun Standart ve Derin kipte tek model turu, profil çıktı sınırı, düzeltme/devir olmaması, çizimden önce ve kayıttan sonra görünürlük okuması, kapsam notu, içeriksiz tur izi; ayrı/eksik bildirimin tek ek turu; boş nüfusun sayımla doğrulanması ve sınırları; birden çok doğrulanan seçimde seçimin modele kalması |
| `test/ai-free-text-consent.test.mjs` | İleti başına serbest metin onayı: kapalıyken arama, model girdisi, olgu ve sayım dışı; açıkken yine veri |
| `test/ai-tool-containment.test.mjs` | İlk turda da kullanıcı iletisinden gelen arama metni, normalize takip karşılaştırması, meşru daraltma ve ilgisiz genişlemenin reddi |
| `test/ai-evidence-selectors.test.mjs` | Sayıların proje/kişi/görev/dönem seçicileriyle çizilmesi, kimlik yerine ad, birim ve tekrar tamlığı |
| `test/ai-grounded-escalation.test.mjs` | Bildirilen muhakeme gereksiniminde veri sonrası Derin devri; eksik kanıtın önce ucuz profilde toplanması, ortak onarım/araç bütçesi, SQL'in yeniden kullanılmaması, süre aşımı/iptal/kimlik sınırları; ucuz bütçe tükenince tek Derin devri, Derin kipin kendine devretmemesi, içeriksiz tanı |
| `test/ai-grounded-mode-and-protocol.test.mjs` | Kipin araç profili (Derin, Standart profil olmadan da çalışır), metin/kod çiti/`<tool_call>` olarak dönen plan, planla birlikte doğrudan çağrı, reddedilen planın kayıt defteri ipucuyla düzeltilmesi ve SQL'siz sınırlı kurtarma, düzeltmenin kullanıcının adlandırdığı kaydı düşürememesi, sıfır/sıfır olmayan sayım-liste-sıra, kayıt hatasında tek son iz, `general_redirect` sonucu, art arda yinelenmeyen ve işten sonra yinelenen yetki okuması |
| `test/ai-request-populations.test.mjs` | Tam koleksiyonla boşluk, kardeş/nested nüfuslar, somut alan ve gruplama kimliği, ölçü/varlık eşlemesi, eski/çelişen anlık görüntüler ve bağımsız metaveri |
| `test/ai-request-invariants.test.mjs` | Sözleşme değişmezleri (tablo): planla tamamlama ve SQL'den önce ret, kanonik varsayılanlar, alan ve varlık bağı yükümlülükleri, boş çok değerli alan ve yazılmamış özellik, koleksiyona özgü tamlık (WBS derinliği, kardeş koleksiyonlar, okuma biçimi), satırla toplam, sınıfa bağlı tazelik, düzen, sunucu seçimi ve Derin hazırlığı; adı geçen kayıtların türüne göre gruplamanın varlık başına değer olması; kırılım ve aynı değer kimlikleri (özellik sınaması), sunucu okumaları, korumalı metin |
| `test/ai-assistant-availability.test.mjs` | `MERGEN_ROTA_AI_ENABLED` kapalıyken başlatıcının, panelin ve komut paleti girdisinin gösterilmemesi; işaretin her istekte ortamdan okunması ve yapılandırma değeri taşımaması |

Yerel/CI doğrulaması: tüm Node sınamaları `--test-concurrency=1` ile,
`npm run lint` ve `npm run build`. CI Node 24.14.0 kullanır; yerel doğrulama
da README'deki Node.js 24 gereksinimini izler. SQL ikizi davranış ve yetki matrisini
sınar; gerçek SQL Server sözdizimi/yürütme planı testi yerine geçmez. Dağıtım
öncesinde admin proje kapısı ve baz planın seçili/seçili olmayan dalları
gerçek veritabanında elle kabul kapsamındadır.

---

## 19. Aşama 3 kapsamı dışında kalanlar

- anlamsal gösterim ve yeniden sıralama (Aşama 4; yol haritası ve sözleşme:
  [YAPAY-ZEKA-ANLAMSAL-KATMAN.md](YAPAY-ZEKA-ANLAMSAL-KATMAN.md)); vektör
  veritabanı ve genel belge RAG'i Aşama 4'te de varsayılmaz;
- yapay zekâ eliyle herhangi bir yazma: görev oluşturma/düzenleme, atama,
  durum/tarih değişikliği, talep açma/karar, bildirim işaretleme, Outlook
  (Aşama 5);
- ses ve görsel girdi/üretim (Aşama 6);
- kritik yol, bolluk, kapasite ve aşırı yük hesabı; genel internet araması;
- birden çok uygulama örneği arasında paylaşılan araç SQL kapısı.


### Yanıt dili ve araç amaç sınırı

Kanıta dayalı yol Türkçe ve İngilizce yanıtları destekler. Yanıt dilini model
veri okunmadan önceki bildirimde `language: "tr" | "en"` olarak verir; sunucu
dili sözcük listesiyle tahmin etmez. Türlü değerlerin çizimi, kapsam notu ve
doğrulanamayan yanıt metni aynı dil sözleşmesini kullanır. Dil bildirilmezse
ya da soru başka bir dildeyse yanıt Türkçedir.

İlk başarılı araç kümesinden sonra katalog ve varlık/süzgeç sınırı sunucuya
aittir. Başarısız başlangıç daha doğru araca geçmeyi engellemez. Model üretimi
45 saniyelik araç yürütme bütçesine katılmaz; bütün model turları ağ geçidinin
oturum süresine tabidir. Varsayılan araç profilleri `chat.tools` için 4096,
`chat.tools.reasoning` için 8192 çıktı tokenıdır; dış model kaydının sınırı
aşılmaz. Bunlar tur başına üst sınırdır, hedef değildir (gerekçe: “Tur bütçesi
ve sunucu seçimi”). Kesilme kısa JSON ile yalnızca bir kez onarılır.

### Tur bütçesi ve sunucu seçimi

**Çalışma zamanı kök nedenleri.** OpenAI uyumlu bazı sohbet şablonları yerel
`tool_calls` üretirken sıradan asistan metnini boş bırakır. Gemma ile görülen
bildirim tekrarları bu ayrımı açığa çıkardı: çağrı vardı, metin içindeki özel
bildirim yoktu, dolayısıyla güvenli araç yürütme başlamıyordu. Bildirim,
biçim veya doğrulama hatasını Derin'e devretmek aynı protokolü pahalı modelde
yineledi. Bu gözlem modelin anlamsal kalitesine ilişkin bir ölçüm değildir.

Veri sonrası sorunlar aynı ölçü kimliğinin farklı alt alan, nüfus veya
toplam/satır düzeyi taşıyabilmesinden kaynaklanıyordu. WBS adı/kodu, örgüt
düzeyi, bağımlılık yönü/türü, analitik gruplama ve iş akışı türü yalnızca
`metrics` ile bağlanamaz. Genel ölçü ve varlık kapsaması doğru eşleşmeyi
kanıtlamaz. Eski ve yeni anlık görüntülerin düzleştirilmesi, başka boş
koleksiyonla satır ölçüsünün karşılanması ve sağlayıcı/akış sınırındaki geç
yetki denetimi ayrıca yanlış veya artık yetkisiz veriyi açıklayabiliyordu.

**Sorumluluklar.** Rota verisi için ilk plan seçilen kipin araç profilinde
yapılır: Standart `chat.tools`, Derin `chat.tools.reasoning`. `rota_plan` veri okumayan bir protokol
işlemidir; kayıttaki 20 salt okunur Rota aracını veya güvenlik sınırlarını
genişletmez. Model doğal dili türlü isteğe ve araç planına çevirir. Sunucu
şemayı, kapsamı, SQL sınırlarını, güncel erişimi, kanıt bütünlüğünü ve çizimi
yürütür. Hızlı yol uygun değilse seçilen kipin modeli olguları seçer. Standart
kipte Derin profil gerçek `reasoning: synthesis` ihtiyacı için veri sonrası ya
da ucuz kurtarma tükendiğinde bir kez kullanılabilir; Derin seçildiğinde modele
bağlı kısım Derin profilde kalır, yetki/SQL/doğrulama/çizim yine sunucudadır.
Genel sohbetin kip → profil eşlemesi (Standart/Derin → `chat.general` /
`chat.reasoning`) bu değişiklikten etkilenmez. Profilin modeli
kayıttan gelir: kurum içi katalogda hem `chat.reasoning` hem
`chat.tools.reasoning` `Qwen4-35B-A3B` modelindedir (bağlam 262144); bu
kurumun model kararıdır, Rota verisi sözleşmesinin sonucu değildir.

**Seçim uygunluğu.** Tam ilk sayfa ve tek aday yeterli değildir: amaçlanan
araç/koleksiyon, alt alanlar, gruplama/derinlik, sıra, düzen ve çok varlıklı
ölçü ilişkileri türlü sözleşmede bağlı olmalıdır. Bir ölçünün kayıt defterinde
birden çok anlamlı taşıyıcısı varsa yalnızca tek taşıyıcının dolu olması
anlamı tekleştirmez; `fields` gerekir veya model seçimi yapılır. Satırla
birleşen toplamın o koleksiyonu saydığı sunucuda tanımlı olmalıdır. Yinelenen
veya üst üste binen ölçü kanıtları körlemesine birleştirilmez. Yeni örtüşen
ölçü eski seçimi `STALE_EVIDENCE` ile reddeder; güvenli, ayrı metaveri
aynı varlığa bağlı ölçü kanıtıyla birleşebilir. Yetki yenilemek ölçüyü yenilemez.

**Sözleşme değişmezleri.** Aşağıdakiler tek kaynaktan uygulanır; sunucu
seçimi, model seçiminin doğrulaması ve Derin devir kararı aynı kuralları
paylaşır (`evidencePopulation.js`, `requestPopulation.js`, `requestContract.js`):

- *Anlam veri okunmadan bildirilir.* Planın çağrıları isteğe bağlıdır; varsa
  bildirilmeyen koşul ve boyutlar nüfus çağrısından tamamlanır. Çelişen ya da
  aracın ifade edemediği değer, satır alanı olmayan liste, koleksiyonu saymayan
  toplam, bağlanamayan özellik ve eksik ölçü/varlık bağı veri okunmadan
  reddedilir.
- *Yürütme kümesi atomiktir.* Plan çağrıları ve aynı yanıttaki doğrudan
  çağrılar birlikte doğrulanır (kayıtlı ve izinli araç, boyut, şema, kapsam,
  yinelemenin ayıklanması, ayıklanmış küme üzerinde sınırlar); tek geçersiz üye
  bütün kümeyi SQL'siz reddeder. Çağrı kimliklerini sunucu verir.
- *Tek nüfus kimliği.* Varsayılanlar kanonikleşir (sıra, WBS derinliği 2,
  gruplama yok, korumalı alan yok); verilmeyen boyut varsayılandır, joker
  değildir. Toplamı belirleyen boyutlar (WBS derinliği, korumalı arama alanı)
  satır kümesini belirleyenlerden (sıra, gruplama) ayrı tutulur. Arama metninin
  kimliği aracın kendi arama yüklemidir (`foldText`: büyük/küçük harf ve aksan
  duyarsız, noktalama ve ı/i ayrı); "A-B" ile "A B" ayrı nüfustur. Ad bağlama
  ve "bulunamadı" kanıtı da aynı yüklemi kullanır: başka yazımlı aramanın
  boşluğu adın yokluğu, başka yazımlı aramanın tek sonucu adın kaydı değildir.
  Liste ve
  sıralamada nüfus aracının seçicisi olmayan (ve başka bir okumanın seçmediği)
  bildirilen varlık sessizce düşürülmez; istek veri okunmadan reddedilir
  (`$.entities[i]:population`).
- *Tek tazelik kuralı.* Aynı nüfus daha sonraki bir araç turunda yeniden
  okunduysa eski olgu kullanılamaz; aynı turdaki okumalar eşzamanlıdır ve
  okumalar birbiriyle karşılaştırılıp doğru olanı çıkarılmaz. Liste/sıralama
  satırı aynı aracın aynı satır nüfusunun sonraki HER okumasıyla (kısmi sayfa
  dâhil) eskir: kesinleşme yalnızca en son okumadan olur. Varlığın kendi
  özelliği aynı varlığın aynı anlamsal özelliğini (açık boşluğu dâhil) taşıyan
  okumayla; toplam aynı araçtaki eşdeğer taşıyıcıyla eskir. Araçlar arası
  eşdeğerlik yalnızca görev sayımları için açıkça bildirilmiştir; aynı ölçü
  kimliği tek başına eşdeğerlik değildir. Kural her seçilen olguya (adlandıran
  bağlam dâhil) ve boş alan durumuna da uygulanır: daha yeni değerin eskittiği
  boşluk ne doğrulanır ne "Belirtilmemiş" olarak çizilir.
- *Her bağ bir yükümlülüktür.* Bildirilen her `fields` bağı ve her ölçü/varlık
  bağı (ölçü sayısından bağımsız) karşılanmalıdır; boş çok değerli alan bir
  değerdir, alanın yokluğu ya da kısaltılmış kanıt değildir.
- *Tamlık koleksiyona özgüdür.* Yineleme önizlemesi, baz plan listesi ve grup
  satırları kendi tamlık işaretleriyle değerlendirilir; liste iç içe
  koleksiyonun her somut kümesini kapsar.
- *Liste ve sıralama tek okumadan kesinleşir.* SQL'den önce istek sözleşmesi
  (şema, kapsam, bağlar) denetlenir; veri boyutu ve sıra tahmin edilmez.
  Liste, aracın en büyük sayfasıyla bir kez okunan tam koleksiyondur.
  Sıralama tam koleksiyondan ya da aracın aynı ölçüyle sıraladığı ilk sayfa ve
  sınır kanıtından kurulur. Sayfalar, iç içe kümeler ve kardeş koleksiyonlar
  birleştirilmez; sunucu gizli sayfa açmaz ve ölçüye göre yeniden sıralamaz.
  Kesinleşemeyen istek kapalı kalır (`LIST_INCOMPLETE`, `RANK_MISMATCH`).
- *Toplam kökeni zorunludur.* Korumalı toplam üreticisi bütün katkıda bulunan
  görev/proje çiftlerini `notePopulation` ile kaydeder; eksik ya da çelişkili
  köken deftere alınmaz ve modele boyut hatası değil `INTERNAL` olarak döner
  (dolu defter `LIMIT_EXCEEDED`). Kimlikler yalnızca sunucuda kalır. Son teslim ve
  yeniden açılış her katkıyı güncel üyelikle doğrular; değişmeyen proje
  hibeleri taşınmış ya da silinmiş bir görevin eski toplamını korumaz.
- *Derin bir doğrulama onarımı değildir.* Kanıt okunduysa devir yalnızca kanıt
  isteği doğrulayıcının kurallarıyla karşılayabiliyorsa, okunmadıysa ortak araç
  bütçesinden tur kalmışsa yapılır; kanıtsız devirde Derin yeniden planlar ve
  Standart turun kabul notu (eski istek) dökümden çıkarılır.
  Yetkisi kalkan kanıt başka bir sağlayıcı turuna gönderilmez.

**Zayıf model güvenceleri.** Modelin yalnızca türlü isteği doğru bildirmesi
yeterlidir; okuma, ad çözümü ve olgu seçimi mümkün olduğunca sunucudadır. Hiçbiri
kullanıcı cümlesini yorumlamaz; hepsi kayıt defterinden ve kanıttan türetilir.

- *Sunucu okumaları.* İstek kabul edilince sunucu okumaları bildirimden kurar:
  adla bildirilen varlık önce ad aramasıyla çözülür, sonra nüfus aracı bağlı
  kimliklerle, bildirilen koşul/dönem/sıra/gruplama/derinlik/korumalı alanla
  okunur (aynı türden birden çok varlıkta varlık başına bir okuma). Okumanın
  kanonik kimliği koşullar, seçiciler, boyutlar, imleç ve sayfa boyudur; aynı
  okuma yinelenmez, küçük sayfa eksik okumadır. Bildirilen nüfus aracı sonraki
  turlarda da açıktır; bağımsız değişkenler kapsam sınırına bağlıdır.
- *Kırılım kimliği.* Görev nüfusu kırılımı taşımıyorsa ve tanımlayan koşulu
  zaten içeriyorsa kırılım sayımı (ör. `tasks.overdue` ve `deadline: overdue`)
  o nüfusun toplamıdır (`BREAKDOWN_FILTERS`; özellik sınamasıyla korunur).
- *Tek anlamlı taşıyıcılar.* Yalnızca yapı gereği aynı değeri taşıyan yollar
  (`SAME_VALUE_PATHS`) sunucu seçiminde belirsizlik değildir. Aynı ölçünün ayrı
  anlamlı kardeş alanları (proje adı/kodu, WBS adı/kodu, kural/açıklaması,
  tatil adı/kısa adı, organizasyon düzeyleri) açık `fields` bağı ister; bağ
  yoksa istek veri okunmadan reddedilir. Satırın yazmadığı kayıtlı alan
  belirsizlik değildir; bildirilen koleksiyonun satır alanı listenin yanıtıdır,
  aynı ölçünün genel toplamı yalnızca bağlamdır.
- *Kardeş koleksiyonlar.* `list` isteğinde koleksiyon verilmez ve bildirilen
  satır ölçülerini kayıtlı kardeş koleksiyonlar taşırsa (öncüller ve ardıllar,
  bildirim akışları) liste hepsidir; her biri tam listelenir. Başka birden çok
  koleksiyon ve `rank` açık koleksiyon ister.
- *Okuma biçimi.* Seçiciyle tek kayıt döndüren araçta koleksiyonun adı okumanın
  biçimine çevrilir (görevle okunan tekrar incelemesi `series.next`, görevsiz
  okuma `series.*.next`); biçimde olmayan koleksiyon veri okunmadan reddedilir.
- *Ad çözümü.* Tek kesin eşleşme kimliktir. Adaylardan tam adı kullanıcının
  iletisinde (sözcük başından) geçen TEK aday, kullanıcının adlandırdığı kayıttır;
  bildirilen ad onun kısaltılmışı ya da sözcüklerle uzatılmışı olmalıdır (model
  adı kısaltmış ya da "… görev" diye uzatmış olabilir). Tam ad hiçbir kayda
  uymazsa sunucu adın ilk sözcüğüyle bir yoklama araması yapar (kapsam yalnızca
  bu yoklamaya izin verir). Tek bildirilen projede çözülen görev adının araması
  ve yoklaması aynı projeyle sınırlıdır; projedeki boşluk başka bir kapsamda
  yeniden aranmaz. Adaylar tek bir tekrar serisinin şablonu ve
  yinelemeleriyse ad yalnızca seri incelemesi için tektir. Ne tam ad ne yoklama
  (adın çözüldüğü kapsamda) hiçbir görünür kayda uymuyorsa yanıt, kaydın
  varlığını ele vermeyen "bulunamadı"dır; model seçim turu gerekmez.
- *Varlık özelliği okuması.* Bağlı varlığın nüfus aracında bulunmayan kendi
  özelliği (ör. görev listesinde görevin açıklaması) o varlığı seçen taşıyıcı
  araçtan okunur.
- *Düzeltme ipuçları.* Nüfus aracının taşımadığı ölçünün ipucu onu taşıyan araçları
  gösterir; kayıtlı olmayan ölçü kimliğine aynı önekli kayıtlı ölçüler önerilir.
  Sunucu hangi ölçünün soruda istendiğini yorumlamaz; düzeltilen bildirim yeniden
  doğrulanır.
- *Korumalı metin.* Korumalı metin ölçüsü (ör. `task.description`) kendi alanını
  nüfus okumasının boyutu yapar; kullanıcı açmadıysa veri okunmadan reddedilir.
  Veri okunmadan bildirilen alanlar sunucu okumalarında da açıktır.
- *Kullanıcı metni.* Ad ve arama metni kullanıcının iletisinde bir sözcük
  başından başlamalıdır; son sözcük çekim eki alabilir ("toplantısı" →
  "toplantısının").
- *Alan durumu.* Alan üç durumdan birindedir: değer, açık boşluk ya da
  okunmamış (`rowFieldState` tek tanımdır; hazırlık, doğrulama, çizim ve tazelik
  onu kullanır). Açık boşluk `null`, boş çok değerli alan ya da üreticinin
  okuyup boşken yazmadığı kayıtlı özelliktir (ör. görev aramasında terminsiz
  görev). Üreticinin okumadığı alan (ör. öncül satırında termin) boş değildir:
  ölçüyü karşılamaz ve "Belirtilmemiş" olarak çizilmez. Bağlı varlığın satır
  dışı çok değerli özelliğinin açık boşluğu (ör. sorumlusu olmayan görevin
  ayrıntısı) da değerdir. Sayaçlar her satıra yazılır; yazılmamış sayaç eksik
  ölçüdür.
- *İş dağılım derinliği.* Düğüm listesinde `population.depth` açıkça bildirilir (planın
  kendi WBS okuması yoksa eksik derinlik veri okunmadan reddedilir). Derinlik nüfusun boyutudur: `nodeCount`/`totalCount`
  istenen derinliğe kadar olan düğümleri sayar, sonuç bu düğümlerin hepsi
  listelendiyse tamdır; daha derin düğümler yalnızca `deeperNodes` ve notla
  bildirilir ve anlatı derinliği ölçüt olarak yazar. Bütün ağacın sayısı
  projenin kendi özelliğidir (`project.wbsNodeCount`). WBS adı yalnızca derinlikle
  sınırlanmamış tam listede tek eşleşmeyle çözülür.
- *Yönlendiren red.* Adla aranan ama bildirilmeyen proje/kişi, proje ya da kişi
  adıyla görev başlığı araması, bağlanacak varlığı olmayan özellik değeri,
  birden çok koleksiyonda bulunan satır ölçüsünün tek değeri, adı geçen kişiyle
  birlikte `assignee` koşulu, aracın desteklemediği metin/gruplama/derinlik veri
  okunmadan reddedilir; ipucu kayıt defterinden doğru bildirimi (varlık, nüfus
  aracı, koleksiyon) gösterir. Sunucunun türettiği okuma geçersiz bir birleşimde
  yalnızca kurulmaz; tur hatasına dönüşmez.
- *Bağlam ölçüleri ve gruplar.* Yalnızca kaydı adlandıran ölçü (ör. `project.name`,
  `task.title`) birden çok varlıkta eşleme belirsizliği yaratmaz; `bindings`
  yalnızca birden çok ölçen ölçüde gerekir. Gruplanan boyutun ölçüsü (ör.
  önceliğe göre gruplamada `task.priority`) grup satırının etiketidir. Adı geçen
  kayıtların türüne göre gruplama (adı geçen projelerde `groupBy: project`,
  kişilerde `assignee`) o kayıtların kendi toplamlarıdır: istek varlık başına
  değere (`value`) çevrilir, kaydın adı ölçü değil öznedir.
- *Kapsam korunur.* Reddedilen bildirimin düzeltmesi biçimi onarır, soruyu
  daraltamaz ya da başka bir nüfusa kaydıramaz: kabul edilen isteğin her kaydı
  TÜRÜYLE bir yükümlülüktür (kullanıcının adlandırdığı varlık, kimliğiyle
  bildirilen ya da planın seçicisinden gelen varlık ve başlık metni). Planla
  tamamlanan sonraki istekte karşılığı yoksa veri okunmadan `$.entities:dropped`
  ile reddedilir; ipucu düşürülen kayıt sayısını ve varlık başına `bindings`
  biçimini gösterir. Kimlik aynı türde aynı kimlikle, ad aynı türde (kısaltılmış
  ya da uzatılmış) adla karşılanır; aynı yazımlı başka türden kayıt karşılamaz.
  Başlık metni aynı metinle adlandırılan göreve daraltılabilir; tersi değil. Veri
  okunmadan reddedilen bildirim, plan doğrulamasındaki retle aynı biçimde
  modelin kendi çağrısı ve araç hatası olarak dökümde kalır.
  Kapsam eşleşmesini geçen onarımda sabitlenen istek ve hata yolları güncellenir:
  bozuk dizi yuvası kaldırıldıktan sonra yeni ret, kalan alanların güncel
  indekslerine bağlanır. Geçerli kardeşler korunur; önceki hata maskesi yeni
  yuvaya taşınmaz ve düzeltilmiş alanları yeniden serbest bırakmaz.
- *Tek kaydın iç koleksiyonu.* Görevle okunan tek serinin yineleme sayısı
  (`series.upcomingCount`) `series.next` koleksiyonunun kendi sayısıdır; boş
  yaklaşan liste bu sayıyla yanıtlanır.
- *Hoşgörülü ayrıştırma.* Seçim ve plan, çevresindeki düzyazıdan ya da tek kod
  çitinden ayrıştırılır; JSON metni olarak yazılmış iç alanlar şemadan önce
  çözülür; istek düzeyinde yazılmış nüfus boyutları (`collection`, `sort`,
  `groupBy`, `depth`, `textFields`) nüfusta yoksa nüfusa taşınır; plandaki `language` seçimde tekrarlanabilir. Birden çok çit ya da
  bilinmeyen anahtar reddedilir.
- *Boş liste anlatısı.* Boş nüfusun yanıtı "eşleşen kayıt bulunmadı" der.
- *Ortak ölçüt.* Bütün satırların ortak ölçütü (ör. "Termin: Gecikmiş; Sorumlu:
  Ben") satırlarda yinelenmez: üstteki sayım cümlesi söylemediyse listenin
  başında bir kez yazılır; satırlar arasında farklıysa her satır kendininkini taşır.

**Boş nüfus.** Sadece satır ölçüsü isteyen sıfır satırlı liste/rank geçerlidir.
Kanıt doğru, tam, kısaltılmamış, ilk sayfadaki tam istenen koleksiyonu
kanıtlamalıdır. Kardeş dizi, ilgisiz tekil zarf veya kipte olmayan koleksiyon
boşluk kanıtı olamaz. Tekrar oluşumlarında seri toplamı kullanılmaz;
iç koleksiyonun kendi sayım ve tamlık işaretleri gerekir. Çok değerli
özellikler ayrı nüfus sanılmaz. Sıralama sınırındaki bütün eşitler korunur;
bütün satırlar seçiliyorsa wildcard başvurusu gereksiz referans artışını önler.

**Açıklama sınırları.** Araç okumasından sonra ve her sağlayıcı takibinden
önce güncel erişim yeniden doğrulanır. İptal edilen kanıtla eski döküm tekrar
gönderilmez; tur güvenli sonlanır. Görünür çıktı son kayıttan sonraki açıklama
kararına kadar tamponlanır. Gizli sayı koruması, kısmi kapsam notu, atıflı
kanıt kaydı, kimlik ve kullanıcı yalıtımı, iptal/eşzamanlılık, araç ve SQL
sınırları ve salt okunurluk korunur. Olağan Rota sayfalarına yeni SQL eklenmez.

**Beklenen yapısal turlar.** Aşağıdakiler kod ve senaryo sözleşmesidir;
canlı model kalitesini veya bu ortamda ölçülmüş duvar saatini göstermez.

| Senaryo | Önceki sorunlu yol | Yeni hedef yol |
| --- | --- | --- |
| Standart basit devam eden sayımı | Bildirim/onarım → araç → seçim → olası Derin devri | 1 `chat.tools` planı → 1 okuma → sunucu yanıtı |
| Gecikmiş sayı + liste, Derin kipte | Derin seçimi yok sayılıp `chat.tools` kullanılıyordu | 1 `chat.tools.reasoning` planı → 1 okuma → sunucu yanıtı |
| Plan metin olarak döner ya da geçersizdir | Plan → onarım ile genel doğrulanamadı iletisi | Metin planı doğrulanır; geçersiz plan kendi çağrısı ve ipucuyla düzeltilir; tükenirse tek Derin devri |
| Yerel çağrı, boş asistan metni | Bildirim reddi ve tekrarları | Türlü planın çağrı bağımsız değişkenlerinden doğrulanması |
| Gerçekten bildirimsiz eski okuma çağrısı | Pahalı bildirim tekrarları | Okuma yapılmaz; en fazla 2 ucuz bildirim onarımı |
| Boş tamamlanma | Yeniden deneme ve olası Derin devri | Aynı profilde en fazla 1 yeniden deneme; Standart'ta sonra tek Derin devri |
| Anlamsal taşıyıcı belirsizliği | Tek aday yanlış biçimde kesin sayılır | Sunucu çekilir; ucuz model seçimi |
| Gerçek muhakeme ihtiyacı | Her mekanik işlem de Derin'de | Standart: ucuz plan/okuma → gerektiğinde 1 Derin oturumu; Derin: bütün tur Derin |

**Telemetri ve bütçeler.** `ai.grounded.turn` sıradan tur amacını tamamlanan
işleme göre sınıflandırır; plan, okuma/takip ve olgu seçimini ayırır.
Onarım/bildirim/yeniden deneme amaçları korunur. Bildirim sayacı yalnızca
gerçek bildirim denemelerini sayar. Bağlantı tekrarları tur gecikmesine
dahildir; boş tamamlanmanın kullanım ve ilk olay bilgisi hata üzerinde
taşınır. Model adı güvenilir oturumdan, bitiş nedeni kapalı sözlükten gelir.
Sonuç ve sunucu seçim sayacı son açıklama kararından sonra kaydedilir.
İz Sicil, soru, yanıt, görev/proje adı, istem, anahtar veya sağlayıcının
keyfi metaverisini içermez. Çıktı sınırları 4096/8192 ve bütün sağlayıcı/araç/
oturum süre sınırları korunur. Daha küçük aşama bütçesi ancak gerçek kullanım
ve kesilme ölçümüyle gerekçelendirilebilir.

Sağlayıcı ikizleri boş asistan metniyle yerel çağrı, bildirimsiz çağrı, boş
tamamlanma, doğru eski bildirim, belirsizlik ve erişim değişimini sınar.
Kullanılmayan betikli yanıt sayısı ayrıca denetlenir. Bu yapısal sınamalar
canlı Gemma/Qwen/DeepSeek kalitesinin kanıtı değildir. Canlı model süreleri
bu ortamda ölçülmedi; dağıtım kabulünde içeriksiz tur izleriyle ölçülmelidir.

### Yetki kökeni ve kanıt ömrü

Küme başına tek yetki okuması proje erişimi, kısmi görev kimlikleri, yönetici
bayrakları, görev başına oluşturucu/sorumlu/yönetim nedenleri ve yönetim
kapsamındaki kişi üyeliklerinden sunucu içi bir epoch
üretir. Defter her kanıtı bu epoch'a bağlar. Yeni proje/görev odaklı kanıt
ayrıca yalnızca ilgili proje ve görev nüfusunun yetki parmak izini taşır;
ilgisiz bir projeye hibe verilmesi bu kanıtı tek başına iptal etmez. Global
toplamlar ve eski kapsam parmak izi olmayan kanıtlar da tam katkı nüfusu ve
açıklanan alanların güncel erişimi bağımsız kanıtlanabildiğinde dönem
uyuşmazlığına rağmen korunur. Eksik/bozuk köken veya kanıtlanamayan proje,
kimlik ve WBS hakkı kapalı kalır. Bugünkü görev sayısının veya arama sonucunun
değişmesi, yetkili bir tarihsel olgunun kendiliğinden iptali değildir. Son çizimden önce yetki bir kez daha kapı/süre sınırı içinde okunur;
atıf yapılan görevlerin varlığı, güncel görünürlüğü ve proje üyeliği toplu,
sınırlı bir okumayla yeniden doğrulanır. Geçersiz kanıt ne
çizilir ne yanıtla kaydedilir. Epoch modele/tarayıcıya yetki ayrıntısı taşımaz.
Epoch `EvidenceJson` içinde kalıcıdır. Konuşma açma, tekrar oynatma ve
yazma uzlaştırması aynı merkezi açıklama kapısından geçer: kanıt nüfusunun
yetkisi veya atfedilen görev üyeliği doğrulanamıyorsa yanıt metni ve kaynak
künyeleri birlikte gizlenir. Tek bir atıf iptal olsa bile kayıtlı yanıtın
tamamı gizlenir; korunmuş metin genel sohbet geçmişine de alınmaz. Eski, epoch
içermeyen kanıt güvenilir sayılmaz; geçici kanıt/yetki okuma hatası `unavailable`
olarak gösterilir, yetki kaybı diye sunulmaz. Yeni doğrulanıp yazılan kendi
yanıtının tekrar okuması geçici olarak başarısızsa doğrulanmış sonuç korunur:
güncel yetki bellekteki kanıt defteriyle yeniden doğrulanır; yetki
doğrulanamazsa ya da erişim kalktıysa yanıt gösterilmez. Başka bir yazıcıyla
uzlaştırılmış eski yanıt bu istisnayı kullanamaz.
Geçmişin yinelenen ilk kaynak taraması kaldırılmıştır; aynı iletinin proje/görev/düğüm okumaları son işlemde tekilleştirilir.
Araç SQL bütçesinin tükenmesi, başarılı kanıtı kendiliğinden doğrulama hatasına çevirmez; son yetki denetimi ayrı süre sınırında çalışır.
Geçmişin ilk sayfası en yeni kanıtlardan başlayarak en fazla 2 MiB ham yük taşır. Sayfaya sığmayan iletiler son denetimde
yalnız kendi kanıtlarını taşıyan sınırlı sayfalarda okunur; sonraki yanıtların boyutu eski yetkili yanıtı kapatmaz. Ek sayfaların
ham yükü biriktirilmez. Çok iletili sayfanın ilk nüfus açılımı 8 MiB ile sınırlıdır. Tek ileti sayfası yalnız yazıcının yanıt başına
sınırını karşılar: en fazla 12 kanıt × 2 taşıyıcı × taşıyıcı başına 1.440.064 bayt (~33 MiB işlenen toplam). Açılmış tampon tutulmaz,
her taşıyıcı ayrıca sınırlıdır ve kayıtlar arasında olay döngüsüne sıra verilir. Böylece kendi sınırında yazılmış yanıt kalıcı olarak
reddedilmez; sınırı aşan ya da bozuk taşıyıcı yalnız kendi iletisini kapatır.
İlk yetki okuması, sayfa okumaları ve ileti başına son işlemler tek 25 saniyelik ortak süreyi paylaşır; ileti başına üst süre
8 saniyedir. Ortak süre dolunca doğrulanmış iletiler korunur, kalanlar kullanılamaz olarak kapanır; tek iletinin okunamaması diğerini düşürmez.
Kayıtlı künyesinden kesin doğrulanamayan yanıt (sınırlı kayda sığmayan nüfus, düğüm kökeni olmayan eski WBS yolu) son işleme
alınmaz; SQL kapısı, SERIALIZABLE işlem ve ortak süre harcamaz.
Düğüm kökeni (`wbsNodes`) eklenmeden önce kaydedilmiş görev ayrıntısının WBS yolu yalnız adlardan oluşur. Adlar düğüm kimliğini
kanıtlamadığından yol güncel düğüm görünürlüğüyle doğrulanamaz; dönem eşleşmesi de yetmez. Yanıt kapalı kalır ve yetki kaybı
yerine "önceki kayıt biçimi" metniyle gösterilir; bu ayrım yalnız kayıtlı biçimden türetilir, güncel yetki hakkında bilgi vermez.
Boş sonuçta katkı nüfusu aranan kapsamı kanıtlamıyorsa özgün yetki dönemi gerekir; iş verisinin sonradan değişmesi tek başına revokasyon değildir.
Son açıklama denetimi her ileti için ayrı, en fazla 8 saniyelik SERIALIZABLE
okuma işlemidir; bütün son denetimlerin toplamı 25 saniyeyle sınırlıdır. Yetki,
etkin proje, görevin kayıtlı projesi ve kimlik tabanı, gereken WBS düğümleri ve
son epoch kontrolü aynı işlemde okunur. Ayrı son işlemler gözlem paylaşmaz; bir
iletinin hatası diğerinin başarılı denetimini iptal etmez. Commit bu okumanın
tutarlılık sınırıdır; sonraki değişiklikler veya ağ teslimiyle atomiklik iddia
edilmez. Salt okuma olan bu işlem SQL Server kilitlenme kurbanı seçilirse yalıtım
düzeyi korunarak, yeni işlemde ve aynı SQL kapısı/süre sınırı içinde yalnız bir kez
yinelenir; yetki, bozuk kanıt, süre aşımı ve diğer veritabanı hataları yinelenmez.
Model üretimi ve yanıt teslimi de atomik değildir; saklanmış geçmiş kanıtı gereken güncel kontroller olmadan yeni araç kanıtı yerine kullanılamaz.

Hareket, tarih talebi ve atama koordinasyonu sayfaları tek tur içinde en fazla
1000 kayıtlık sunucu anlık görüntüsünü paylaşır. Yeni turda eski iş akışı
imleci reddedilir; epoch değişince anlık görüntü atılır. Görev listeleri
sıralı veri özeti değişince imleci reddeder. Sayfalar birleştirilmez: her sayfa
ayrı kanıttır. Normal UI/rapor OFFSET davranışı
bu AI kuralları için değiştirilmez.

Tarih ve atama sayfalarında sayaçlar **seçilen sekmedeki** yetkili/süzülmüş
anlık görüntüyü sayar; sekmeler arası toplam gibi sunulmaz. Taşan nüfus
`RESULT_TOO_LARGE` olur. Bildirim önizlemesi kaynak başına sınırlı canlı
nüfustan kurulur; taşmada sayaçlar bilinmezdir. Geçmiş katılımcı/alıcı üyeliği
tek başına AI açıklama yetkisi değildir: görev etkin projede halen FULL/READ
ya da kişisel görev kapsamında olmalıdır. Normal rapor/bildirim SQL yolu
`evidenceSnapshotLimit` verilmedikçe AI birleşimlerini/bütçelerini çalıştırmaz.

Önizlemeler ve sınırlı koleksiyonlar yalnızca nesnel tamlık işaretleri
doğruysa kapsamlı listedir. Satır kümesinin tamlığı, hareket ayrıntılarının
veya kalite örneklerinin kısaltılmasından bağımsızdır; kısaltılmış ayrıntı
eksiksiz değer olarak seçilemez. İlk, doğrudan, türetilen ve takip çağrıları
aynı donmuş isteğin kalan okuma yükümlülüklerine bağlıdır; geçersiz bir kardeş
çağrı bütün kümeyi SQL öncesinde reddettirir. İstek bağlı çağrı sunucunun
türettiğinden büyük sayfayla yürümez: büyük sayfa sunucunun sayfasına indirilir,
küçük sayfa korunur. Türetilen okuma bildirilen bir
seçiciyi düşürmez: karşılaştırmada hiçbir ölçüye bağlanmayan ortak bağlam varsa
okuma türetilmez. Tek bildirilen projenin görev, WBS ve baz plan adı o projede,
proje bağlandıktan sonra çözülür. Ad yalnızca aynı kapsamın aramasıyla bağlanır:
başka projede ya da koşulsuz tek olan ad bildirilen projenin kaydı değildir,
projede tek olan ad da koşulsuz tek değildir. Ayrı anlamlı ad/kod taşıyıcıları veri
okunmadan alanla bağlanır.

Takip kökleri karşılaştırılmadan önce katı şemayla normalize edilir (null,
GUID, metin boşluğu). Sayfalama/sunum değişebilir; filtreler daralabilir;
metin araması dondurulur. İlk başarılı köklerin keşfettiği kimlikler ve açık
`TOOL_FOLLOW_UPS` ilişkileri izin listesi oluşturur. Görevden ilgisiz projeye
geçiş ve yeni serbest metin izdüşümü reddedilir. Kendi bildirim kökü kendi
talep/atama listesini açabilir; analitik, proje ve WBS kökleri kayıtlı
detay zincirlerini korur.

### Kanonik ölçüler ve kabul

Yedi günlük termin toplamı bugün dahil `[bugün, bugün+6]` aralığıdır; ayrık
gruplar `due_today`, `due_days_1_to_6`, `due_days_7_to_29` kullanır. Bilinen
değer yoksa saat/bütçe toplamı ve kişi iş yükü saati null kalır; bilinen sıfır
sıfırdır. Saat toplamları iki, bütçe/harcama dört ondalık ölçekle tamsayı tabanlı
olarak toplanır. SQL `decimal(19,4)` bütçe/harcamayı metin olarak taşır;
güvenli sayı aralığının dışında tam ondalık metin korunur ve yerel biçimde
çizilir. Para birimi varsayılmaz. Gecikme büyüklüğü aynı olgunun birimiyle,
saat ve parasal ölçüler kendi birimiyle çizilir. İç enum/süzgeç anahtarları
kullanıcıya ham gösterilmez; bilinmeyen etiketler genel değer olarak çizilir. Projeye seçilmiş varsayılan takvimin kökeni `project`,
yalnızca geri düşüşün kökeni `default` olur. WBS döngüsü yalnızca ona bağımlı alt ağaç ölçülerini
null ve sonucu eksik yapar; bağımsız sağlıklı dal toplamları korunur. Odaklı
WBS nüfusu yetkili alt ağaçla sınırlandırılır; odak geçişi 201 yinelemede
güvenle kesilir. Gizli tekrar şablonları açıklanmaz. Proje listesinde her
görünür yineleme ayrı kayıt olarak sayılır; odaklı görevde yalnızca o
yineleme sayılır. Gizli ebeveynin varlığı veya iki görevin aynı gizli seriye
bağlı olması sayıları, nüfusu ya da önizleme sınırını değiştiremez. Kısmi
hareketlerde gizli sorumlu değişiklikleri tek genel işaretle temsil edilir.

Otomatik sınamalar SQL/sağlayıcı ikizleriyle davranış güvencesi verir; gerçek
SQL Server yürütme planı veya canlı model sınıflandırması ölçümü değildir.
Dağıtımda FULL/READ/kısmi kullanıcılarla yetki iptali, eş adlı aday seçimi,
kısa Türkçe/İngilizce takip, ilgisiz genel soru, kesik çıktı, canlı sayfalama,
sınır nüfusları ve normal rapor gecikmesi elle kabul edilmelidir. Aşama 4
semantik temsil/vektör arama/yeniden sıralama/RAG'yi bu yetkili kanıt
sözleşmesine ekleyebilir; burada uygulanmaz. Aşama 5 yazma/işlem yetkisidir.

Görev takvimi etkin görev → etkin proje → etkin varsayılan sırasıyla SQL’de
çözülür; hiçbiri yoksa değer/köken null kalır. Tekrarda `lastCompleted`,
gerçek bitişi bilinen tamamlanan yinelemelerden en yeni gün ve kararlı görev
kimliğiyle seçilir; planlanan oluşum tarihi bitiş yerine kullanılamaz.
Gerçek bitişi eksik tamamlanmış yineleme varsa `completionDatesComplete=false`
ve sonuç eksiktir; bilinen gerçek bitiş yoksa `lastCompleted=null` olur.

### Aşama 4D: doğrulanmış yanıtın kanıta bağlı anlatımı

Alan araçları, yetki yükleyicisi, kanıt defteri ve doğrulayıcı değişmedi. Doğrulanmış yanıt artık isteğe bağlı bir
sunum katmanından geçebilir (anlamsal katman §13): `analyzeGroundedAnswer` doğrulanan olguları sunum için de döndürür
(`presentation`), `evidenceNarrative.js` anlatımla aynı satır/sütun betimini düzene verir (`narrativeGroups`,
`describeRowCollection`, `renderGroupRows`, `renderGroupDetails`; davranış korunarak ayrıştırıldı). Olgu sayfası
yalnızca bu doğrulanmış olgulardan kurulur ve araç sonucunu, kimlikleri ya da ham alan yollarını taşımaz. Düzen
kaynak işareti yazamaz; atıflar ve kapsam notu sunucunundur, kalıcı kanıt kümesi düzenden bağımsızdır (sınama aynı
kayıt ve takip kümesini doğrular). Sunucu yeniden yetki doğrulamadan olguları sağlayıcıya ikinci kez göndermez.

Sayfa ayrıca sunucunun önermelerini (`P#`, sunucu tonuyla) ve başlık adaylarını (`H#`) taşır: zarf sayısından ya da tam
liste kanıtının kesin toplamından sayım; bütün nüfusu taşıyan tablodan en büyük/en küçük değer, ortalama, bir haftayı
aşan gecikme, proje yoğunlaşması ve tarih aralığı; birbirini dışlayan tam dağılımdan toplam, çoğunluk ya da en büyük
grup, tamamlanma ve döküm
(`src/domain/ai/groundedPropositions.js`). Önermenin cümlesini, değerini ve ilişkisini sunucu yazar; önkoşulu
sağlanmayan ilişki (ör. eksik sayfada "en uzun", %50'yi aşmayan payda "büyük bölümü") için önerme yoktur. Düzen
yalnızca `title`, `say` (önerme kimlikleri ve sonraki tabloya/grafiğe yönlendirme), `note` (tonu sunucunun önerme
tonu olan not kutusu), `rows`, `chart` ve `details` kimliklerini seçer; bütün tablolar gösterilir, söylenmeyen ayrıntılar sunucu tarafından eklenir, söylenen sayım önermesi kendi
ayrıntısının yerine geçer. Serbest model metni ve metin içi yuvalar reddedilir; Türkçe/İngilizce sayı, sıralama veya
çekim sözcüğü denetimi yoktur. Düzen turu ilerlemeyi dış gözcüye bildirir. Turdan sonra, yanıt ve
kalıcı kanıt kurulmadan önce yetki tekrar doğrulanır; geri alınmış kanıt kaydedilmez. Grafik etiketleri ortak güvenlik kuralıyla temizlenir;
aynı adlar yalnızca doğrulanmış proje/birim bağlamıyla ayrıştırılır. Temizleme/kırpma sonrasında tekillik
sağlanamıyorsa grafik adayı sunulmaz. Nitelendirme aracında model/altyapı hataları üretimdeki güvenli geri
dönüşten ayrı kaydedilir ve son nitelendirme kapısını başarısız kılar; geçersiz düzen geri dönüşü altyapı hatası sayılmaz.

Gözlemlenebilirlik: `ai.grounded.turn` satırı tek ve içeriksizdir; `presentation` (`mode`, `reason`, `issue`,
`blocks`, `said`, `tables`, `chart`, `charts`, `ms`, `rejected`), `usage` (belirteç toplamları, ilk olay süresi, `length` duruşları) ve varsa `escalation`
alanlarını taşır; ayrı `ai.grounded.escalation` satırı yazılmaz. Tur listesinde düzen turu `purpose: "compose"` ve
kendi bütçesiyle görünür. `charts` gerçekten çizilen grafik sayısıdır; reddedilen adaylar sayılmaz. Belirteç toplamları her metrik için
bütün model turlarında bildirim gerektirir; eksik bildirim `null` olur. Bağlam günlük
temizleyicisinin nesne başına 25 alan sınırının içinde kalır.

Kısmi çok bölümlü yanıt (bir bölüm tamamlanamadı) doğrulanmış tek görev listesi bölümünün kümesini sonraki takip için
kaydeder; tamamlanamayan bölüm hiçbir küme vermez ve güncel yetki takipte yine denetlenir.


Phase 4D yakınsama: düzen sayfası yalnızca kapalı kaynak betimlerini taşır; eski olgu yuvaları,
`shape`, `required` ve önizleme bütçeleri kaldırıldı. Tek ayrıntı veya sabit tek tablo için anlamlı
seçim yoksa model turu açılmaz. Her tablo kendi ayrıntısına bağlıdır; ayrıntı tablo/grafikten önce bir
kez çizilir ve aynı sunucu çizicisinin `stated` sözleşmesi ortak ölçütü yinelemez. Düzen turu açıkça
`resend: false` kullanır; bağlantı hatası kanıtı yeniden göndermez. Ek son yetki kontrolü ve yetki
kaynaklı sunum geri dönüş sayacı yalnızca gerçekten başlayan düzen turuna bağlıdır; teslim koruması
her durumda korunur. Teslim ve kalıcılık metni kapsam notları dahil `ASSISTANT_LIMITS.maxAnswerChars`
sınırından geçer; aşımda kesmeden doğrulanmış anlatıma, o da sığmıyorsa erişilemez sonuca dönülür.
Grafik etiketi UTF-16 çiftini bölmez; ipucu geometrisi gerçek oranı kullanır ve değiştiricili tuşlar
uygulama dışı kısayollara bırakılır. Model turu olmayan kullanım toplamları ölçülmüş sıfır değil `null` kalır.
