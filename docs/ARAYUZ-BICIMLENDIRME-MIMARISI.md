# MERGEN Rota Arayüz Biçimlendirme Mimarisi

Bu belge, MERGEN Rota sunum kodunun sorumluluk modelini tanımlar. Amaç, mevcut görsel sözleşmenin anlaşılması için onu oluşturan çekme isteği geçmişinin yeniden kurulmasına gerek bırakmamaktır.

## 1. Biçim sorumluluğu modeli

Biçimler zamana göre değil, sorumluluğa göre düzenlenir. Kural, görsel sözleşmesini tanımladığı bileşen veya özellikle birlikte bulunmalıdır. Kök yerleşim, anlamlı sorumluluklara sahip küçük ve kararlı bir biçim sırası yükler; hiçbir biçim dosyası yalnızca en son yüklenip önceki yamayı geçersiz kılmak için bulunmaz.

Mevcut kök yükleme sırası:

1. `src/app/globals.css` — genel tasarım değişkenleri, sıfırlama/temel kurallar ve yerleşik ortak temel bileşenler.
2. `src/app/styles/components.css` — ortak görsel bileşen çerçeveleri, formlar/girdiler, tablo davranışı ve ortak süzgeç açılır pencereleri.
3. `src/app/styles/shell.css` — uygulama kabuğu, kenar çubuğu, üst çubuk, proje kimliği ve dışa aktarma menüsü.
4. `src/app/styles/dashboard.css` ve `widgets.css` — ana sayfa ızgarası, zaman şeridi ve ortak bileşen dili.
5. `src/app/styles/features.css` — görev ayrıntısı bölümleri, tekrarlama, hatırlatma, Outlook eylemi, tarih aralığı süzgeci ve yapışkan çalışma alanı şeritleri.
6. `src/app/styles/plan.css` — Gantt ve Yapı: araç çubuğu, satır çizelgesi, zaman zemini, görev işaretleri, düzenler (Çizelge, Cetvel, Odak) ve planlama ipucu.
7. `src/app/styles/project.css` — Projeler listesi ve tek projenin sayfası (Özet, Ekip, Tanım).
8. `src/app/styles/kanban.css` — Kanban panosu, kartı ve düzenleri (Pano, Akış, Renkli).
9. `src/app/styles/calendar.css` — Takvim ızgarası, gezinme, gün penceresi ve düzenleri (Termin, Plan, Renkli).
10. `src/app/styles/reports.css` — Raporlar: sekme ve süzgeç şeridi, Görev Hareketleri'nin Akış ve Defter düzenleri, görev geçmişi paneli. Çözümleme bileşenleri `widgets.css` dilini kullanır.
11. `src/app/styles/system-admin.css` — Sistem Yönetimi konsolu: sağlık şeridi, sekmeler, tek yüzeyde ince çizgiyle ayrılan bölümler, göstergeler, grafikler ve ayrıntı çekmecesi.
12. `src/app/styles/task-editor.css` ve `task-window.css` — yeni görev penceresi ile görev penceresi.
13. `src/app/styles/team.css` ve `requests.css` — Ekip ve Talepler.
14. `src/app/styles/settings.css` — Ayarlar yüzeyi, bölüm listesi ve ayar satırları.
15. `src/app/styles/stage.css` — tam ekran sahne: açılış perdesi, karşılama, veri kaynağı seçimi ve günün özeti.
16. `src/app/styles/experience.css` — veri kipi anahtarı ve yapay zekâ erişimi.

`src/app/styles/assistant.css` Rota AI bileşeniyle (kullanıcıya “Bilgin” olarak gösterilir) birlikte yüklenir: tam sayfa ve dok, karşılama, konuşma geçmişi, yazma alanı, güvenli Markdown yanıt sunumu, grafikler ve kaynak kartları. Kenar çubuğundaki düğmenin biçimi `shell.css`, işaretin biçimi `components.css` içindedir; Bilgin modülü yüklenmeden de çizilirler. Sesle yazmanın penceresi, çizimleri ve mikrofon düğmesi `src/app/styles/voice-input.css` içindedir ve aynı modülle yüklenir.

Kullanım Rehberi ve rehberli tur iki dosyayla gelir, ikisi de kök yerleşime girmez. `src/app/styles/learning-center.css` rehberin sayfasını, yandaki yazı panelini ve yardım menüsünü taşır; bu üçünden biri ilk açıldığında yüklenir. `src/app/styles/guided-tour.css` turun sahnesini ve karşılamadaki taşın çizimini taşır. Yardım düğmesi ile yüklenemeyen parçanın hatası `shell.css` içindedir, çünkü bu dosyalar inmeden de çizilirler.

Stüdyo tarafından tembel yüklenen `src/app/styles/executive-report.css` dosyası şunları kapsar. Aşama çizgisi, belge ve panel yerleşimi, büyüyen belge geçişi, zengin metin düzenleyici, korumalı sunucu blokları, inceleme/onay ve indirme. Kök yerleşime girmez; Stüdyo bileşeniyle birlikte tembel yüklenir. Bütün sınıflar `.ers-` önekini taşır, renkler `.ers-root` belirteçleridir; kipli düzeltme penceresi `--z-modal`, dar görünüm çekmeceleri `--z-drawer` katmanını kullanır ve odak tuzağı önceliği bu katmana eşittir (`test/notification-modal-layering.test.mjs`).

## 2. Sorumluluk haritası

| Alan | Yetkili biçim kaynağı |
| --- | --- |
| Genel tasarım değişkenleri/temel/sıfırlama | `src/app/globals.css` |
| Uygulama kabuğu/üst çubuk/kenar çubuğu/dışa aktarma | `src/app/styles/shell.css` |
| Açılış/veri yükleme perdesi (`.app-boot*`) | `src/app/styles/stage.css` |
| Ana sayfa ızgarası | `src/app/styles/dashboard.css` |
| Bileşen dili (Levha, Karo, Sayfa) ve `.widget-*` | `src/app/styles/widgets.css` |
| Formlar/girdiler/DateInput | `src/app/styles/components.css` |
| Tablolar/ortak süzgeç açılır pencereleri | `src/app/styles/components.css` |
| Liste araç çubuğu ve kurumsal süzgeç taşması | `src/app/styles/components.css` |
| Gantt ve Yapı (`.plan-*`, `.gantt-*`, `.wbs-*`) | `src/app/styles/plan.css` |
| Planlama araç çubuğu, basamaklı ayar (`.plan-stepper`) ve satır menüsü düğmesi (`.plan-more`) | `src/app/styles/plan.css` |
| Projeler listesi ve proje sayfası (`.project-*`) | `src/app/styles/project.css` |
| Kanban (`.kanban*`, `.k-*`) | `src/app/styles/kanban.css` |
| Takvim (`.cal*`) | `src/app/styles/calendar.css` |
| Ekip görünümleri (`.team-*`) | `src/app/styles/team.css` |
| Talepler görünümleri (`.request-*`) | `src/app/styles/requests.css` |
| Görev penceresi | `src/app/styles/task-window.css` |
| Ayarlar (`.settings*`, `.set-row*`, `.layout-options`) | `src/app/styles/settings.css` |
| Sistem Yönetimi konsolu (`.sysadmin-*`) | `src/app/styles/system-admin.css` |
| Yapışkan çalışma alanı şeritleri (`.workspace-sticky`, `.page-top`) | `src/app/styles/features.css` |
| Yeni görev penceresi (`.task-composer`, `.composer-*`) | `src/app/styles/task-editor.css` |
| Karşılama, veri kaynağı seçimi, günün özeti (`.stage*`, `.brief-*`) | `src/app/styles/stage.css` |
| Ortak bileşen çerçeveleri | `src/app/styles/components.css` |
| Yapay zekâ erişim kartı (`.ai-*`) | `src/app/styles/experience.css` |
| Rehberli tur (`.tour-*`, tur sürerken `body[data-touring]`) | `src/app/styles/guided-tour.css` |
| Kullanım Rehberi (`.learning-*`, `.page-sketches`), sayfanın yanındaki yazı (`.guide-*`) ve yardım menüsü (`.help-menu*`) | `src/app/styles/learning-center.css` |
| Karşılamanın sayfa listesi, taşı ve tur önerisi (`.welcome-*`) | `src/app/styles/stage.css` |
| Yükleme göstergeleri (`.app-spinner`) | `src/app/styles/components.css` |
| Tek seçim (`.seg`), aç/kapa anahtarı (`.switch-track`, `.toggle-field`) ve seçili süzgeç düğmeleri | `src/app/styles/components.css` |
| Kenar çubuğunun fare/klavye ile genişlemesi, sabitleme | `src/app/styles/shell.css` |
| Bilgin'in sayfası ve doku, karşılaması, geçmişi, konuşması, yazma alanı, yanıt Markdown'ı ve grafikleri (`.rota-assistant*`, `.rota-week*`, `.assistant-md*`, `.assistant-chart*`) | `src/app/styles/assistant.css` |
| Sesle yazma (`.voice-*`): mikrofon düğmesi, üç pencere ve üç ses çizimi | `src/app/styles/voice-input.css` |
| Bilgin işareti (`.assistant-mark*`) | `src/app/styles/components.css` |
| Kenar çubuğundaki **Ara** ve **Bilgin** ikilisi (`.sidebar-ask*`, `.assistant-launcher*`) | `src/app/styles/shell.css` |
| Yönetici Rapor Stüdyosu (`.ers-*`): yapılandırma, üretim, belge tuvali, düzenleyici, inceleme/onay, indirme | `src/app/styles/executive-report.css` |

Bir özellik ortak tasarım değişkenlerini ve temel bileşenleri kullanabilir; yapısal yerleşiminden yine özelliğin biçim dosyasındaki bölüm sorumludur.

### 2.1 Yazı boyutu ölçeğinde görünüm yüksekliği

Yazı boyutu tercihi `document.body.style.zoom` olarak uygulanır. Yakınlaştırma gövdenin ve tüm `position: fixed` alt öğelerinin koordinat sistemini çarpar; ancak `vh` birimleri tarayıcılar arasında tutarlı biçimde yeniden **ölçeklenmez**. Bu nedenle `height: 100vh` gibi bir kural, kullanıcı yazıyı büyüttüğünde ekrandan uzun çizilir ve öğenin altına bağlı her şey (örneğin Görev Ayrıntısı çekmecesindeki Sil/Kaydet çubuğu) görünür alanın dışına itilir.

`useApplyTweaks`, düzeltilmiş yüksekliği özel özellik olarak yayımlar:

```css
--app-viewport-h: calc(100vh / <scale>);
```

**Tam görünüm yüksekliklerinde yalın `vh` yerine `var(--app-viewport-h, 100vh)` kullanılmalıdır.** Bu, `globals.css`, `features.css`, `shell.css` ve `experience.css` içindeki `height`, `max-height` ve görünümle orantılı iç boşluklar için geçerlidir. Kural bir regresyon testiyle (`test/plan-health-and-overlay-bounds.test.mjs`) kapsanır.

Tam yükseklikteki flex kapsayıcılarda kaydırılan alt öğe ayrıca `min-height: 0`, sabit başlık/altlık ise `flex: 0 0 auto` gerektirir; aksi durumda gövde içerik yüksekliğine büyür ve kapsayıcı yüksekliğinden bağımsız olarak altlığı ekran dışına iter.

Ölçek, tema, yüksek karşıtlık ve hareket azaltma tercihleri `src/lib/tweaksBootstrap.js` ile **ilk boyamadan önce** gövdeye uygulanır. `AppShell` kurulmadan gösterilen veri kipi ve oturum ekranları da aynı tercihleri kullanır; uygulama açılınca ölçek veya tema değişiminden kaynaklanan yerleşim sıçraması oluşmaz.

### 2.2 Üst katman yerleşimi saf işlevdir

Açılır pencereler, seçim panelleri ve sütun süzgeci kutuları `document.body` üzerine portal ile taşınır; böylece kenar çubuğunun `overflow: hidden` kuralı ve yığılma bağlamları bunları kesemez. Kesilmeden kurtulmak yetmez: üst katman **görünüm alanıyla sınırlanmalı** ve yakınlaştırılmış koordinat sisteminden dönüşüm yapmalıdır.

Bu hesabı iki saf modül üstlenir; React'ten bağımsız birim testleri vardır:

| Modül | Sorumluluğu |
| --- | --- |
| `src/components/searchableSelectPlacement.js` | `SearchableSelect` panelinin yönü, genişliği, `panelMaxHeight` ve `listMaxHeight` |
| `src/components/overlayPlacement.js` | Sütun süzgeci kutuları: sınırlanmış `left`/`top`, yön değiştirme ve `maxHeight` |

İkisi de tetikleyicinin dikdörtgenini, üst katman ve görünüm boyutlarını alır; sonucun sığmasını güvence altına alır. Kullanılabilir alan **gerçek ölçüsüyle** değerlendirilir: üst katmana var olan alandan büyük asgari yükseklik verilmez; liste yüksekliği ayrılmadan önce panel çerçevesi (arama satırı, altlık) çıkarılır. Çağıranlar, ölçülen dikdörtgenleri ve `window.inner*` değerlerini iletmeden önce `appZoom()` ile böler.

### 2.3 Yapışkan başlıklı tam yükseklikli sayfalar

Tablonun ana öğe olduğu sayfalar olağan yükseklikte `.content` öğesini doldurur ve kaydırmayı tablo kabuğuna devreder. Görevler, Ekip, İş Dağılım Ağacı, Görev Hareketleri, Gantt, Kanban ve Takvim ortak `--workspace-scroll-min` değerini kullanır. Üst çubuk ve sayfa denetimleri büyüdüğünde bu değer başlıkla birlikte içerik için yer bırakır ve `.content` gerektiğinde dikey kaydırmaya açılır.

```text
.content (sabit yükseklik, overflow auto)
└── <feature>-page          height: 100%; min-height: 0; display: flex/column
    ├── başlık kartı/araç çubuğu  flex: 0 0 auto
    └── <feature>-table-card flex: 1 1 0; min-height: var(--workspace-scroll-min); overflow: hidden
        └── <feature>-table-scroll  flex: 1 1 0; min-height: 0; overflow: auto
```

`position: sticky`, en yakın kaydırma kapsayıcısına göre çözümlenir; bu nedenle başlık satırı gerçekten kaydırılan öğenin içinde olmalıdır. Yükseklik kısıtı olmayan `overflow-x: auto` sarmalayıcısı yapışkan başlıkları sessizce bozar. Yapışkan başlık hücrelerinin opak arka plana da ihtiyacı vardır; aksi durumda yatay kaydırmada alttaki satırlar görünür.

**Tek dikey kaydırma.** Her sayfada ana içerik tek bir yüzeyde dikey kayar. Rehber konu listesi, makaleden bağımsız gezilebilir. İki yüzey kardeştir ve belgenin kendisi kaymaz. Kaydıran yüzey `position: relative` taşır: taşımazsa içindeki mutlak öğeler (ekran okuyucu metni, gizli girdi) yüzeyin dışından konum alır, kırpılmaz ve belgeyi uzatarak ikinci bir kaydırma çubuğu doğurur. Çözüm sayfaya `overflow: hidden` vermek değildir. Kural bütün sayfa ve yerleşimlerde `node scripts/kurumsal-arayuz-kabul.mjs <çıktı> kaydirma` ile ölçülür.

Raporlar ve Talepler ortak `.workspace-sticky` arka perdesini kullanır. Üst ve yan kapsama, `.content` öğesinin `--workspace-padding-top` ve `--workspace-padding-inline` değişkenlerini izler. Hesaplanan üst sınır bilinçli olarak 1px örtüştürülür; böylece tarayıcı yakınlaştırması/alt piksel yuvarlaması üst çubuğun altında ince bir çizgi açmaz. Alt kenar ayrıca 10px kaplar. Şeridin üstünde yalnızca 10px kapatmak, kaydırırken 24px içerik boşluğunun bir kısmını açık bırakır. Raporlar'ın sekmeleri ile süzgeçleri tek yapışkan şerittedir (`.report-bar`); dar ekranda şerit sarılır ve çalışma alanında okumaya yetecek yer bırakmıyorsa normal akışa döner.

Ana sayfa, Raporlar'ın Çözümleme sekmesi ve Karar Destek üst alanlarını `StickyTop` (`src/components/StickyTop.jsx`) ile sabitler. Bileşen yeni bir kaydırma alanı açmaz; sayfanın tek kaydırıcısı `.content` olarak kalır. Ölçülen yükseklik `.content` öğesine `--page-top-height` olarak yazılır: `scroll-padding-top` ile klavye odağı, yandaki bileşen paneli ise yapışma sınırı olarak bu değeri kullanır. Alan sayfanın yarısından fazlasını kaplıyorsa `data-fits="false"` olur ve sayfayla birlikte kayar.

Sistem Yönetimi her sekmede dikey kaydırmayı `.sysadmin-panel` öğesine devreder. Sağlık şeridi ve sekme listesi bu kaydırma alanının dışında, küçülmeyen kardeş öğeler olarak kalır. Panel odaklanabilir ve sekme değişiminde yeniden kurulur; önceki sekmenin kaydırma konumu yeni sekmenin başlığını gizlemez.

Görev hatırlatma geri bildirimi, içinde bulunduğu eylem hücresini bitişik gövde hücrelerinin üstüne, tablo başlıklarının altına yükseltir. Yalnızca geri bildirim balonunu yükseltmek, yapışkan hücrenin yığılma bağlamından çıkamaz.

### 2.4 Kurumsal renk katmanları ve vurgu türevleri

Renkler üç katmandadır ve birbirinin yerine kullanılmaz:

1. **A · Sabit kurumsal renkler** (`--brand-blue` #003087, `--brand-orange` #FF5620, `--brand-teal` #077780, `--brand-orange-support` #FF8022, `--brand-grey` #EBEBEE): üst çubuk (`--topbar-bg`, iki temada da kurumsal mavi), kenar çubuğu, seçim belirteçleri ve yedigen konturları. Kullanıcı vurgusundan türetilmez; vurgu değişince kabuk aynı kalır. Turuncu maviye bağlıdır: yalnız küçük ayrıntıda (ürün adının ikinci sözcüğü, simgelerin küçük öğesi, yedigenin dış hatları) kullanılır.
2. **B · Kullanıcı vurgusu**: Ayarlar'da altı aile vardır: Turuncu (varsayılan), Mavi, Petrol Mavisi, Kehribar, Mor, Gül. Eski Zümrüt ve Camgöbeği değerleri `LEGACY_ACCENT_FAMILIES` ile tanınmaya devam eder. `lib/tweaksBootstrap.js · applyAccent` kökte yalnız temel rengi (`--accent-base`) ve iki temanın tonlarını (`--accent-{light,dark}-{fill,fg,ink}`) yazar; hangi tonun kullanılacağına CSS karar verir (`.theme-light` / `.theme-dark` ve mavi adalar `--accent`, `--accent-fill`, `--accent-fg`, `--accent-ink`, `--accent-soft`, `--accent-indicator` türevlerini kendi yüzeyine göre seçer). Tema değişince yeniden hesap gerekmez. Katalog dışı özel renkler WCAG karşıtlığına ulaşana kadar koyulaştırılarak/açılarak türetilir. Metin rengi için ham `--accent-base` kullanılmaz.
3. **C · Anlamsal ve veri görselleştirme renkleri** (`--status-*`, grafik serileri, proje ve öncelik renkleri): değişmez. Veri renginden metin yazılacaksa `lib/colors.js · dataInk()` kullanılır: renk temanın metin rengine doğru karıştırılır, ton tanınır kalır ve AA metin karşıtlığı sağlanır; nokta, çubuk gibi grafik işaretleri ham rengi kullanır.

**Seçim belirteçleri** (`--selection-fill`, `--selection-fg`, `--selection-line`, `--selection-ink`) seçili düğme, etkin süzgeç, seçili satır ve Bilgin'in vurgularında kullanılır: açık temada kurumsal mavi, koyu temada aynı mavinin okunur açık tonları. Kullanıcı vurgusu seçim rengini değiştirmez; böylece "seçili" her sayfada aynı görünür.

Yüksek karşıtlık tercihi metin ve yüzey sınırlarının yanında ortak girdi ve seçici sınırlarını (`--control-border`, `--control-border-hover`) da koyulaştırır (açık temada koyulaşır, koyu temada açılır); mavi adalar kendi belirteçlerini korur.

Mavi yüzeyler (üst çubuk, kenar çubuğu) kendi belirteç adasını tanımlar (`--text`, `--border`, `--focus-ring` …). Bu yüzeylerin içinde çizilen açılır pencereler `.chrome-popover` sınıfıyla temanın olağan belirteçlerine döner. `test/tema-ve-vurgu-uyumu.test.mjs` kontrast oranlarını gerçek belirteçlerden hesaplar; görsel kabul `scripts/kurumsal-arayuz-kabul.mjs` ile depo dışında her tur için yeni açılan bir dizine yazılır. JSON raporu görüntüleri onları üreten senaryolarla eşler. Kabul sunucusu depo ortam dosyalarından yalıtılır ve üretim derlemesinin açık dağıtım önekini kullanır. `yakinlastirma` kümesi bütün sayfaları %125/%150/%200 tarayıcı yakınlaştırmasında (1920×1080 ekranın CSS karşılığı ve piksel yoğunluğu), 320–2560 px çözünürlüklerde ve 1,4 yazı ölçeğinde açar. `planlama` ve `raporlama` kümeleri kontrastı belirteçten değil boyanan renkten, iki temada ve bütün vurgu renklerinde ölçer. Üzerine gelme ve seçili durumlar da ölçülür; kapalı denetimler ölçüme girmez.

### 2.5 Başlıklar ve süzgeç dili

Kart, grafik ve Kanban sütunu başlıkları (`.card-head-wrap`, `.band-head` `components.css`; `.kanban-col-head` `kanban.css`) bulundukları yüzeydedir: dolgu, çizgi ve süsleme taşımaz, ayrımı yazı ağırlığı ve boşluk kurar. Tablo, takvim ve Gantt başlıkları kaydırılan satırları örttüğü için opaktır: `--table-head-bg` zemini, `--table-head-fg` metni ve tek ince alt çizgi. KPI kartında durum rengini yalnız simge taşır (`--stat-color`); sayı yalnız dikkat isteyen kartta renklenir (`.is-alert`). Kurumsal mavi dolgu üst çubuğa aittir. Zengin ipucu (`.rich-tip`) tek yüzeydir; ton yalnız simge ve çubuklarda görünür.

Sayfa üstü süzgeç satırları (tarih aralığı, kapsam seçicileri, Talepler süzgeçleri) kutu içine alınmaz ve aynı denetim dilini paylaşır: yükseltilmiş yüzey (`--bg-elev`), ince kenar, seçili durumda seçim belirteçleri (`.is-selected` + `aria-pressed`). Yerel `select` denetimlerinde ok, dolu üçgen değil, iki ince çapraz çizgiden oluşan çizgi oktur (doğrusal geçişler, `currentColor`); ek görsel dosyası yoktur. Zorunlu renk kipinde tarayıcı bu geçiş görüntülerini kaldırdığı için denetim yerel çizime (`appearance: auto`) döner; ok kaybolmaz.

Başlıktaki metinler, rozetler ve durum çipleri ham veri rengi (`--status-overdue`, `--c-amber` …) değil `*-ink` belirteçlerini kullanır. Seçili dolgu üzerindeki sayaç rozetleri beyaz değil koyu yarı saydam zemin kullanır; seçili süzgeç basılıyken de seçim dolgusunu (biraz koyulaşmış) korur. Veri mürekkebi (`colors.js · dataInk`, öncelik vb.) karışım oranını `--data-ink-mix` belirtecinden alır (varsayılan %60, açık yüksek karşıtlıkta %48); oran, üzerine gelinen satır zemini dâhil 4.5:1 verecek biçimde ölçülür. Projenin, kişinin veya etiketin kendi rengini taşıyan simgeler de aynı karışımdan geçer; ham veri rengi yalnız dolgu yüzeyinde kalır.

**Planlama yüzeylerinin işaret dili.** Gantt, Yapı, Projeler ve görev ipucu tek dili kullanır: ince çerçeveli açık çubuk plandır, içindeki dolu kısım ilerlemedir; küçük içi boş elmas termin, dolu elmas kilometre taşıdır; altındaki gri çizgi baz plandır. Kırmızı yalnız gecikmeyi, turuncu yalnız bugünü anlatır. Kritik yol renkle değil, çubuğun altında metin renginde bir çizgi ve aynı renkte bağımlılık okuyla ayrılır; bu yüzden gecikmeyle karışmaz. Çubuk yanındaki tarih ve adların kendi zemini yoktur; altından bağımlılık çizgisi geçen sağ kenar tarihi, çizgi yalnız orada kesilsin diye çizelge zeminini alır.

**Simge tonları.** `.tone-blue`, `.tone-teal`, `.tone-amber`, `.tone-violet` ve `.tone-today` (`components.css`) simgeye uygulamanın paletinden renk verir. Simge, bulunduğu satırın ne yaptığını anlatıyorsa kullanılır; aynı satırda ikinci bir süs simgesi eklenmez. Açık/Kapalı anahtarlarının içindeki işaret aynı kurala bağlıdır. `.tone-today` yalnız bugünü, kırmızı yalnız gecikme ve silmeyi gösterir.

### 2.6 Kurumsal yedigen kullanımı

Yedigen kurum logosunun çerçevesidir. Kontur olarak yalnız `ui.jsx · HEPT_PATHS` hatları (içte camgöbeği, dışta turuncu) `HeptagonContour` ile, bir kenardan girip öbür kenardan çıkan kırpılmış kesit olarak kullanılır: üst çubuk (`masthead`), kenar çubuğu amblemi (`sidebar`) ve karşılama ekranları. Hatlar dönmez, nabız atmaz; `body.no-emblem` hepsini gizler. Yedigenin dolu biçimi yalnız Bilgin'indir (§2.7) ve §2.7’deki açılış hareketi dışında arkasına ya da çevresine kontur çizilmez.

### 2.7 Bilgin görsel dili

Bilgin (`assistant.css`, `features/ai/assistant/`) uygulamanın bir sayfasıdır: aynı yüzey, aynı yazı, aynı seçim rengi. Parıltı, gradyan zemin, bulanık cam, kart içinde kart ve yapay zekâya özel renk yoktur. Ağır biçimli kart yerine çizgi, boşluk ve yazı ağırlığı kullanılır.

- **İşaret** (`components/AssistantMark.jsx`, `assistantStone.js`): kurumsal yedigenin geometrisinden kesilmiş yedi yüzlü taş. Altı yüz mavinin tonlarındadır, bir yüz marka turuncusudur; zemininden en az 3:1 ayrılır. Turuncu metinde kullanılmaz.
- **Hareket:** yalnız Bilgin gerçekten çalışırken sürer. Yüzler yedi noktaya iner ve noktalar adım adım döner; yanıt bitince süren adım tamamlanır, noktalar kaldıkları yönde yeniden taşa açılır. Boştayken hiçbir öğe hareket etmez ve zamanlayıcı kurulmaz. Yalnız CSS kullanılır. Hareketi azaltma tercihinde çalışma durumu durağan yedi noktadır.
- **Açılış:** kurumsal yedigenin beş çizgisi (`HEPT_PATHS`) çizilir, taşın dış kenarına büyürken döner ve yüzler dış kenardan içeri dolar; sayılar en son gelir. Her karşılamada bir kez oynar (`useOpening`), bitince sınıfı, çizgileri ve maskeleri kaldırılır; yeniden çizim, tema ve kaynak değişimi onu başlatmaz.
- **Kenar çubuğu:** **Ara** ve **Bilgin** yan yanadır; ayrı gezinme satırı yoktur. Daralmış çubukta alt alta iki simge olur. Yanıt sayfa kapalıyken biterse düğme "Yanıt hazır" der.
- **Karşılama** (`AssistantWelcome.jsx`): selam, bir cümle ve yedi yüzü yedi dönemi taşıyan taş (`.rota-week`). Turuncu yüz bugün ya da bu haftadır; mavi yüzlerin tonu sayıyla koyulaşır, sayı ayrıca yüzde yazılıdır. Altında yazma alanı ve üç soru durur.
- **Geçmiş:** sayfada konuşmanın solunda 272 px sütundur, gün gruplarına ayrılır. Bilgin'e kalan genişlik 880 pikselin altındaysa ya da sütun kapatıldıysa aynı liste konuşmanın adından açılır.
- **Görünüm tercihleri** (`assistantAppearance.js`): seçenekler, adları ve varsayılanları tek yerdedir. Kök düğüm `data-layout`, `data-messages` ve `data-navigation` taşır; biçim yalnız bu özniteliklere bakar, ayrı bileşen ağacı yoktur. Bekleme görünümleri aynı `progress` verisini çizer (`AnswerProgress.jsx`).
- **Gezinme** (`ConversationGuide.jsx`): üç görünümün listesi, klavyesi ve okunan yer hesabı ortaktır; yalnız açan denetim değişir. Okunan yer değişince konuşma yeniden çizilmez. Katmanlar `z-index` ile değil DOM sırasıyla dizilir.
- **Kişi fotoğrafı** (`yanitKisileri.jsx`): ortak `Avatar` ve kişi rehberi kullanılır; kişi yalnız kesinse çözülür. Ad yanında yazdığı için fotoğraf yardımcı teknolojiden gizlidir.
- **Konuşma:** okuma sütunu 760 pikseldir. Soru zeminiyle, yanıt belge gibi dizilir; yanıt kartı yoktur. Künye (dayanak, veri zamanı, kaynaklar, kopyalama) yanıtın altında tek satırdır.
- **Yazma alanı:** tek kutu. Bilgi kaynağı, serbest metin onayı ve derin düşünme tek etiketin menüsündedir; menüde yalnız kullanılabilen seçenekler bulunur. Gönder ve Durdur aynı 34 px yuvayı paylaşır.
- **Sesle yazma** (`assistant/voice/`): kipli bir katmandır (`--z-modal`, odak tuzağı). Varsayılan pencere yeni bir kutu açmaz, yazma alanının yerini ve genişliğini alır; konumu her karede doğrudan stile yazılır, React yeniden çizmez. Çizimler mikrofonun gerçek düzeyinden gelir ve doğrudan DOM'a yazılır: kayıt yokken hiçbir şey kıpırdamaz. Çeviri sürerken konuşma izi ince bir çizgiye iner ve üzerinden ışık geçer; taş, Bilgin'in yedi noktasına döner. Turuncu yalnız kaydın sürdüğünü gösteren noktadadır ve yanında yazısı vardır. Hareketi azaltma tercihinde geçişler ve çalışma hareketi durur; ses çizimi, mikrofonun duyduğunu gösterdiği için sürer.
- **Tablo sayfası** (`AnswerSheet.jsx`, `yanitTablosu.js`): ölçüt ve görünüm seçimi üstte, tablo her zaman altta, kaynak en sondadır. Hücre anlamıyla çizilir: durum ve öncelik simgesi, kişi, gecikme süresi, oran çubuğu. Sütunlar sunucunun yazdığı başlıklarla **tam eşitlikle** tanınır (`domain/ai/answerLabels.js`); soru ya da yanıt metninde sözcük aranmaz. Tanınmayan sütun düz metindir.
- **Kart başlığı** (`CardTitle.jsx`): simge, üst satırdaki tür adıyla aynı hizada 15 pikseldir; başlığın önüne geçmez.
- **Grafikler** (`AnswerChart.jsx`, `grafik/`, `grafikGeometrisi.js`): değer işaretin yanında, seri adı çizginin ucunda yazar; aynı sayı ikinci kez yazılmaz. Turuncu kesik çizgi yalnız bugünü gösterir. Kırmızı tonu yalnız gecikme taşır. Eksik değer sıfır gibi çizilmez.
- **Kap sorgusu:** yerleşim pencereye değil `.rota-assistant-main` kabının genişliğine bakar. Yazma alanı da bu sütundadır. Her tuşta yeniden hesaplamayı önlemek için okuma payı yüzdeyle tanımlanır.
- **Dok payı** (`useDockClearance.js`): dar pencerede dok içeriğin üstünde durur. Klavye odağı dokun altındaki bir denetime gelince dok çekilir, odak dışarı çıkınca ya da Bilgin'e dönünce yerine gelir.
- **Baskı:** PDF, yalnız yazdırma sırasında var olan `.conversation-print` kopyasından ve `konusma` adlı `@page` kuralından çıkar. Kopya her temada `theme-light` taşır, ekranda görünmez ve `inert`tir; yazdırma bitince kaldırılır. Sayfa sonu kuralları da oradadır: soru yanıtından, kısa tablo (8 satıra kadar; grafiksizse 12) onu tanıtan paragraftan ayrılmaz. Daha uzun tabloda bu bağ kurulmaz, yoksa neredeyse boş sayfa kalırdı. Word'de aynı işi `keepNext` yapar.
- Zorlanmış renk kipinde işaret, taş ve grafikler sistem renklerine iner; yorum kutusu kenarlık alır. Yüksek karşıtlıkta kenarlar `--border-strong` olur.

## 3. Biçim ekleme kuralları

Önce sorumluluğu belirleyin: davranışın sahibi bileşeni veya özelliği bulun, sonra o kaynağı düzenleyin. Seçici özgüllüğünü artırmak yerine mevcut anlamsal sınıfı tercih edin. CSS aksi durumda DOM konumu, satır içi biçim metni veya ilgisiz alt öğelerden anlam çıkarmak zorundaysa yeni anlamsal sınıf ekleyin.

**YEREL BİLEŞEN SORUNU İÇİN YENİ BİR GENEL “DÜZELTMELER” BİÇİM DOSYASI OLUŞTURMAYIN.** İlgili bileşen veya özelliğin yetkili biçimini düzeltin.

Kaçınılmaz bir acil geçici yamanın, adı belirlenmiş bir sonraki birleştirme planı olmalıdır; kalıcı mimariye dönüşmemelidir.

## 4. Satır içi biçim ilkesi

Proje renkleri, hesaplanan ilerleme genişlikleri, seçili renkler ve görsel temel bileşenlerin hesapladığı koordinatlar gibi çalışma zamanı değerlerinde satır içi biçimler uygundur.

Statik yapı normalde anlamsal CSS sınıfları kullanmalıdır. `display`, ızgara izleri, sabit aralıklar, hizalama, taşma ve ekrana uyumlu davranış buna örnektir. Statik yerleşim önce satır içinde yinelenip sonra genel CSS ile bastırılmamalıdır.

## 5. Dinamik ve statik biçimler

Şu karar kuralını kullanın:

- Dinamik sunum değeri → satır içi biçim uygun olabilir.
- Statik bileşen yapısı → anlamsal sınıf tercih edilir.

Örneğin Özet durum açıklamaları, çalışma zamanında seçilen arka plan/kenarlığı satır içinde tutar; ızgarası, aralıkları, imleci ve geçişi `dashboard.css` sorumluluğundadır.

## 6. Seçici özgüllüğü ilkesi

Sorumluluğu açıkça ifade eden en düşük özgüllüğü kullanın. `nth-child()`, serileştirilmiş `[style*=...]` eşleştirmesi veya derin konumsal zincir yerine anlamsal sınıf tercih edin. `:has()` yasak değildir; ancak uygulama yapısındaki eksik anlamsal sınıfın yerine geçmemelidir.

`.topbar`, `.topbar-emblem-clip` ve `.topbar-project-name` gibi ana kabuk sözleşmelerinin tek olağan yetkili biçim kaynağı olmalıdır.

## 7. `!important` ilkesi

`!important` bir katmanlama mekanizması değildir. Sonraki biçim dosyasının öncekini bastırmasını sağlamak için kullanılmamalıdır.

Kalan kullanımlar yapısal gerekçeye dayanmalıdır: açık hareket azaltma geçersiz kılması veya alt öğe imleç kurallarını bastırması gereken etkileşim durumu gibi. Sorumluluğu veya anlamsal işaretlemeyi düzenlemek ihtiyacı kaldırabiliyorsa bu çözümü tercih edin.

## 8. Ekrana uyum kırılma noktalarının sorumluluğu

Bileşenin ekrana uyum kuralları, temel kurallarının yanında aynı kaynakta bulunur. Dolayısıyla Özet'in 1280, 1080 ve 760 piksel davranışı `dashboard.css`, yeni görev penceresinin uyumu `task-editor.css`, Gantt ve Yapı davranışı `plan.css`, Projeler `project.css`, Kanban `kanban.css`, Takvim `calendar.css` içindedir.

Ortak Görevler araç çubuğu olağan masaüstü genişliklerinde tek satırdır: arama, üç kurumsal seçici, bilgi/temizleme denetimleri, sayaç ve **Yeni Görev** aynı flex satırını paylaşır. Görünüm genişliği 1280 px ve altındayken üç doğrudan seçicinin yerini kompakt **Kurumsal filtre** açılır denetimi alır; araç çubuğu yalnızca gerçekten dar genişliklerde satır kaydırabilir. İki kipin Görevler görünümü de aynı `TaskOrganizationFilterControls` işaretlemesini kullanır; ekrana uyumdan `components.css` sorumludur.

Aynı bileşen için ilgisiz dosyalarda birbiriyle yarışan kırılma noktalarını yinelemeyin. Kapsayıcı veya ortam sorgusu, daralttığı temel kuraldan sonra gelir; önce yazılırsa eşit özgüllükte temel kural kazanır ve daralma sessizce çalışmaz.

### 8.1 Yakınlaştırmanın daralttığı alanlar için kapsayıcı sorguları

Yazı boyutu tercihi `body { zoom }` olarak uygulanır. Ortam sorguları görünüm alanına göre değerlendirilir; yakınlaştırma bunu **değiştirmez**. Bu nedenle `@media (max-width: …)`, kullanıcı yazıyı büyüttüğünde tablonun gerçekte kaybettiği alanı göremez. Görevler tablosu bu yüzden `.tasks-table-card` üzerinde `container-type: inline-size` tanımlar ve `@container gorevler-tablosu (…)` ile daralır: sıra sütunu kaldırılır ve hücre iç boşluğu küçülür. Proje listesi, proje sayfası, Kanban sütunu ve kartı ile Yapı bölmesi de kendi genişliğine göre daralır; Bilgin paneli açıldığında veya kenar çubuğu sabitlendiğinde pencere genişliği değişmese de yerleşim uyar. Kapsayıcı sorgusu desteklemeyen tarayıcılar geniş yerleşimi korur; yapışkan eylem sütunu satır eylemlerinin erişilebilirliğini zaten güvence altına aldığından bu kural doğruluk bağımlılığı değil, aşamalı iyileştirmedir.

Görevler eylem sütunu opak arka plan ve fareyle üzerine gelme kuralıyla (`tr:hover .tasks-actions-cell`) `position: sticky; right: 0` kullanır. Yapışkan hücre kaydırılan satırın üstüne çizilir; aksi durumda satır vurgusunun içinden sayfa görünürdü.

## 9. z-index/katmanlama sözleşmesi

Genel katman değişkenleri `globals.css` içindedir:

- `--z-base`: olağan içerik.
- `--z-sticky`: yapışkan tablo/başlık içeriği.
- `--z-chrome`: uygulama çerçevesi ve kalıcı yüzen çerçeve öğeleri.
- `--z-assistant`: içeriğin üstünde duran Bilgin doku (1240 pikselden dar çalışma alanı).
- `--z-status`: kaydetme ve yenileme bildirimi; Bilgin dokunun üstünde, açılır panellerin altında.
- `--z-popover`: açılır seçimler, süzgeçler ve modal olmayan açılır pencereler.
- `--z-drawer-backdrop`: çekmece arka perdesi.
- `--z-drawer`: Görev Ayrıntısı çekmecesi.
- `--z-command`: komut paleti katmanı.
- `--z-modal`: etkileşimi engelleyen modal/ilk kullanım yüzeyleri.
- `--z-tour`: rehberli tur; gösterdiği pencerenin ve seçim panelinin üstünde, bilgi kutusunun altında.
- `--z-tooltip`: en üstteki etkileşimsiz bilgi kutusu katmanı.

`document.body` üzerine taşınan modal olmayan paneller (ör. Takvim'in "Tarihe git" paneli) `--z-popover` katmanını açıkça alır: yapışkan araç çubuğunun üstünde, kendi tarih seçicisinin (`--z-select-popover`) ve kipli pencerelerin altında kalır. Dar görünümdeki yenileme durum balonu yalnız görünürken ve yalnız ≤ 760 px'de üst çubuğu `--z-popover` düzeyine yükseltir; geniş görünümde durum bölgesi görsel olarak gizli olduğundan üst çubuk Bilgin'i örtmez.

Yalıtılmış bileşende iç çizim sırası için küçük yerel z-index değerleri kabul edilir. Yığılma sorununu `10020` veya `10050` gibi açıklanmayan büyük değerlerle çözmeyin.

Üst çubuk `overflow: visible` kalır; yalnızca `.topbar-emblem-clip`, ürün kimliğinin yanındaki statik yedigen kontur kanadını keser. Üst çubuk içinde çizilen açılır pencereler (`.chrome-popover`) temanın olağan yüzey belirteçlerine döner; mavi üst çubuk adasının beyaz metin belirteçlerini devralmaz. Süzgeç açılır pencereleri ortak açılır pencere katmanını kullanır; Görev Ayrıntısı çekmecesi bunların üstündedir.

Bilgin sayfası mutlak konumlanarak içeriği örter. Geniş ekranda dok içerik akışındadır. 1240 pikselden dar çalışma alanında içeriğin üstünde duran dok anlamsal bir katmandır (`--z-assistant: 150`): olağan içerik, yapışkan çalışma alanı şeritleri (`--z-chrome`) ve kenar çubuğunun üstündedir. Bütün açılır pencerelerin, Görev Ayrıntısı çekmecesinin, komut paletinin ve modal pencerelerin altındadır; bunlardan biri açıldığında öne geçer. Üst çubuk açılır pencereleri üst çubuğun yığılma bağlamında bulunur; dışa aktarma menüsü gibi, açık bildirim penceresi de üst çubuğu `--z-popover` düzeyine yükseltir (`.topbar:has(.schedule-request-popover)`), böylece dok onu örtemez. Bildirimden açılan kipli pencereler (tarih değişikliği talebi, atama koordinasyonu) ise üst çubuğun yığılma bağlamında KALMAZ: `document.body` üzerine portal ile taşınır ve `--z-modal` kök bağlamda geçerli olur. Bağlam içinde kalsalardı yapışkan çalışma alanı şeritleri ve kenar çubuğu arka perdenin üstüne boyanır, bulanıklaşmaz ve tıklanabilir kalırdı (`test/notification-modal-layering.test.mjs`). Odak tuzağı önceliği (`useModalFocusTrap` `priority`) yüzeyin görsel katmanına eşittir (kipli pencere 500, komut paleti 400, görev çekmecesi ve Sistem Yönetimi ayrıntı çekmecesi 310, bildirim paneli 200); her tuzak çağıranının bu değeri kendi CSS katmanıyla aynı olmalıdır ve test bunu bütün çağıranlar için denetler. Tab/Esc sahibi açılış sırasına göre değil görsel olarak en üstte boyanan tuzağa göre belirlenir: önce öncelik, eşit katmanda tarayıcının boyama kuralı gereği DOM'da sonra gelen yüzey; sıra bilinemezse en son açılan. Üstte açık bir pencere varken etkinleşen alt katman odağı çalmaz; pencere kapanınca odak, gerçekten odak alabilen ilk adaya verilir ve açık kalan en üst tuzağın dışında bırakılmaz. Komut paleti engeli (`blocksCommandPalette`, varsayılanı öncelik ≥ 500) katmandan ayrı bir sözleşmedir: bildirim paneli ve Sistem Yönetimi ayrıntı çekmecesi kendi katmanlarında çizilse de kısayolu engeller; Bilgin engellemez. Geçici kayıt durumu Bilgin dokunun üstünde kalır. Dokun üst uzaklığı ölçülen üst çubuk yüksekliğidir (`--topbar-actual-h`); çalışma alanına en az 96 piksel bırakır. 760 piksel ve altında (`ASSISTANT_PAGE_ONLY_QUERY`) Bilgin her zaman sayfadır; hiçbir ekranda kipli değildir ve odak tuzağı kurmaz. `test/ai-architecture-contract.test.mjs`, katman sırasını, eşiğin yalnız kabukta bulunduğunu ve `assistant.css` içinde sayısal z-index bulunmadığını korur.

## 10. Ortak görsel temel bileşenlerin sorumluluğu

Yeniden kullanılabilir temel bileşenler `src/components/ui.jsx`, `src/components/ui-extras.jsx` ve ilgili ortak bileşenlerde bulunur. Tek bir özelliğin yerleşim sorununu çözmek için genel davranışları değiştirilmemelidir.

**Simge yolları yeniden çizimde korunur.** `icons.jsx · Icon` yol verisini `dangerouslySetInnerHTML` ile `<g>` içine yazar. Uygulamanın kullandığı React sürümü bu niteliği nesne kimliğiyle karşılaştırır; her çizimde yeni `{ __html }` nesnesi verilirse bütün simgelerin yolları baştan yazılır. Odak kenar çubuğundan ayrılırken olduğu gibi fare basılıyken bir yeniden çizim olursa işaretçinin altındaki yol silinir ve tarayıcı tıklamayı göndermez (yalnız simgeden oluşan üst çubuk düğmelerinde görülür). Bu nedenle nesne her yol dizgisi için bir kez üretilip dondurulur (`iconHtml`); anahtarlar derleme zamanındaki sabit katalogdur, önbellek büyümez.

**Gövdeye taşınan açılır paneller klavye sırasını korur.** Takvim'in "Tarihe git" paneli konumlandırma için `document.body` portalında çizilir. Sekme sınırları araç çubuğunun mantıksal sırasına bağlanır: ilk denetimden geri sekme tetikleyiciye, son denetimden ileri sekme tetikleyiciden sonraki denetime ("Bugün") gider; her iki durumda, odak başka bir yolla ayrıldığında veya tetikleyici görünür alandan çıktığında panel kapanır. İç tarih seçicisinden geri sekme kendi tetikleyicisine, ileri sekme dış paneldeki İptal düğmesine döner. Panel araç çubuğuyla çakıştığı bölgede de üsttedir; kabul sınaması tarih girişine gerçek işaretçiyle tıklar ve katman kaldırıldığında bunun yakalandığını olumsuz denetimle doğrular.

**Ayar satırları dar kartta sarar.** `.set-row` etiket ve denetimi tek satırda tutar; yer kalmadığında denetim etiketin altına geçer ve bölümlü denetimler kendi içinde sarar. Tek sütunlu ızgara `minmax(0, 1fr)` kullanır; bir denetimin asgari genişliği kartı ve ızgarayı genişletip yatay kaydırma doğurmaz (355 px kabul senaryosu).

**Bilgin künyesi dayanağı yalnız tamamlanmış yanıtta yazar.** Sunucunun kabul olayındaki `rotaData` bayrağı yalnız yönlendirmeyi bildirir; künye "Rota verisi" veya "Genel sohbet" dayanağını tamamlanmış ve metni olan yanıtta gösterir. Rota künyesi ayrıca yanıta eşlik eden kanıt gerektirir. Bekleyen, akan veya metinsiz düşen tur kaynak iddia etmez. Karşılama ekranındaki kapsam satırı ve örnek sorular da yazma alanıyla aynı etkin kaynaktan (`effectiveAssistantSource`) okunur: veri yolu hazır olsa da Genel sohbet seçiliyse karşılama Rota verisi demez ve Rota'ya geçişin yazma alanındaki kaynak seçiminden yapıldığını söyler. Rota seçiliyken veri yolu kullanılamazsa kapsam bu durumu açıkça belirtir.

**Kabul ölçümleri.** `denetimKarsitligi` ölçmeden önce süren CSS geçişlerinin bitmesini bekler (hareket azaltma geçişleri kapatmaz); denetimin ve atalarının opaklığını çizim sırasıyla hesaba katar; alt çizgi kuralında metin rengini değil içe dönük gölgenin kendi rengini ölçer. Saydam, zeminle aynı renkli ve hiç olmayan alt çizgi için olumsuz denetimler vardır. Kabuk ölçümü belge taşmasının yanında çalışma alanının (`.main .content`) kendi yatay taşmasını da raporlar; `.app` ve `.main` taşmayı kestiği için belge taşması 0 iken çalışma alanı kayabilir. Gantt ve tablo gibi amaçlanan iç kaydırıcılar bu ölçüte katılmaz; `yatay-tasma-olcumu` senaryosu taşan sentetik içeriği yakaladığını ve yalnız iç kaydırıcısı taşan içeriği saymadığını doğrular. Kabul betiği doğrudan çalıştırıldığını `import.meta.main` olmayan Node sürümlerinde de giriş dosyasının gerçek yolundan saptar; içe aktarma yan etkisizdir.

Durum dağılımı bileşeni halkayı ve açıklamasını `widgets.css` içinde yerleştirir; geometri aşağıdaki ortak modüldedir.

**Halka dilimleri kesik çizgiler değil, kapalı yollardır.** Önceki uygulama her dilimi `stroke-dasharray` ve negatif `stroke-dashoffset` ile tam çember olarak çiziyordu. Kesik çizgi deseni çevre boyunca **tekrarlandığından**, toplamı az farkla `2πr` üzerine çıkaran yuvarlama artığı deseni başa sarıyor ve bir dilimi halkanın farklı yerlerinde iki parça gibi gösteriyordu. Seçili dilimi öteleme ile dışarı taşımak da halkadan ayırarak aynı “bölünmüş” algısını üretiyordu.

Geometri artık saf `src/components/charts/donutGeometry.js` modülündedir:

- `donutSegments()` değerleri normalleştirir (sonlu olmayan ve negatif → 0), toplam tam 360° olsun diye kalan açıyı son dilime verir ve küçük bir dilimi hiçbir zaman tüketmeyen, eşit ve bilinçli bir aralık uygular.
- `donutSlicePath()` kapalı dış yay → iç yay yolu üretir; böylece dilim geometrik olarak halkanın dışına çıkamaz. Tek yay kendi üzerine kapanamadığı için tam tur iki yarım turla ifade edilir.

Vurgu (fareyle üzerine gelme/seçim) yalnızca **iç** yarıçapı değiştirir; dış çap sabittir. Böylece dilim kesilmez ve komşusuyla örtüşmez.

**Eylem ve seçenek ikonla tanınır, adıyla okunur.** Metinli düğme, sekme ve tek seçimli dilim, ne yaptığını anlatan bir ikon taşır; ikon `aria-hidden` olur ve metnin yerine geçmez. Aynı eylem her yerde aynı ikonu kullanır (Vazgeç `Close`, Geri al `Undo`, Yeniden dene `Refresh`, Uygula `Check`). Renk tonu yalnız anlam ayırıyorsa verilir: uyarı `tone-amber`, başarı `tone-teal`. Veri değerleri, tablo başlıkları, numaralı bölümler, tarih kısayolları ve kendi çizimi olan seçenekler ikonsuz kalır. Stüdyo seçeneklerinin eşlemesi `studioIcons.js` içindedir; `test/studyo-secenek-ikonlari.test.mjs` sözlükteki her seçeneğin ikonu olduğunu denetler. Dilimdeki ikon küçülmez (`.seg svg`): yer yetmezse metin sarar.

### 10.1 Grafik eksen etiketleri

Eksen etiketleri SVG `<text>` değil, HTML'dir. Grafik SVG'leri kart genişliğine ölçeklenir (`width: 100%`; CFD ayrıca `preserveAspectRatio="none"` kullanır); bu nedenle SVG içindeki `font-size` da kartla ölçeklenir: geniş Özet ekranında etiketler amaçlanan boyutun yaklaşık iki katına çıkıyor, `none` altında yatay da uzuyordu. `.chart-axis-labels`, gerçek metni çizim alanının üzerine yüzdelik uzaklıklarla yerleştirir ve SVG dönüşümünden etkilenmez. Etiket kapsayıcısı **yalnızca** çizimi sarmalıdır; aksi durumda etiketler altta çizilen açıklamaların üzerine gelir.

### 10.2 Yanıt grafikleri

Rota AI yanıtındaki grafik (`AnswerChart.jsx`, biçimi `assistant.css`) halka geometrisini ortak `donutGeometry.js`
modülünden, ipucunu ortak `Tooltip` temel bileşeninden alır; yeni bir grafik kitaplığı yoktur. Renkler yalnızca tema
belirteçleridir (`--accent`, `--c-purple`, … sıra sınıflarıyla `--series`); tanım renk taşımaz. Genişlik kapsayıcı
sorgusuyla (`container: assistant-chart`) uyarlanır: dar kartta çubuk etiketi üste, halka açıklaması alta geçer.
Üstbilgi sarılır, başlık ve kaynak alanı daralabilir; kesintisiz geçerli başlıklar `overflow-wrap: anywhere` ile
bölünür. Küçük sıfır dışı değerler üç anlamlı basamakla, çok küçükleri bilimsel gösterimle yazılır; diğer değerlerde
iki ondalık korunur. Etiket, ipucu, erişilebilir ad ve kopyalama aynı sayı biçimini kullanır. Dilim grubunun temel
durumu görünürdür; işletim sistemi ve `body.reduce-motion` yalnızca animasyonu kapatır.
Yanıt Markdown'unun liste girintisi grafik listelerine taşınmaz: grafik listeleri `.assistant-chart :is(...)` ile
yanıt listelerinden daha özgül seçicilerle sıfırlanır. `Tooltip`'in `asChild` kipi çocuğun kendi olay işleyicilerini
(klavye gezintisi, odak) korur ve ipucununkilerle birlikte çağırır. Fare/kalem odağı kalıcı ipucu sahipliği vermez; klavye ve programatik/erişilebilirlik odağı verir. Dokunuş mevcut odaklanabilir kontrolü etkinleştirir; dış dokunuş, odak kaybı veya Esc sahipliği bırakır. Sarmalanmış kontrolde açıklama bağı gerçek odak hedefindedir; önceki `aria-describedby` kimlikleri korunur. Dekoratif sarmalayıcı yeni sekme durağı olmaz.
Halka açıklamasında fareyle gösterilen öğenin ipucu ve dilim vurgusu birlikte değişir; fare ayrılınca
odaklı öğeye döner. Klavye odağı değiştiğinde yeni öğe etkinleşir; aynı anda tek ipucu gösterilir.

## 11. Özelliğe özgü biçim sorumluluğu

Özellik yerleşimi, özellik adından bulunabilmelidir. Özet yerleşimi `dashboard.css`, Gantt ve Yapı `plan.css`, Projeler `project.css`, Kanban `kanban.css`, Takvim `calendar.css`, yeni görev penceresi `task-editor.css` içindedir. Yerleşimde anlamlı bölgeler varsa özellik JSX'i anlamsal sınıflar sunmalıdır.

## 12. CSS yamalarının birikmesini önleme

`final-fixes.css`, `latest-overrides.css`, `followup-fixes.css`, `polish.css` veya benzeri zamana dayalı katmanlar eklemeyin. Git geçmişi denemelerin sırasını zaten kaydeder. Kaynak ağacı mevcut sistemi anlatmalıdır.

Eski kuralın yerine yenisi geçerken ikisini de etkin bırakmak yerine geçersiz kalan kuralı kaldırın. Regresyon testi, bir yama dosyasının diğerinden sonra yüklenmesini değil, görünür veya anlamsal sözleşmeyi korumalıdır.

## 13. Görsel regresyonları düzeltme

1. Etkilenen bileşendeki sorunu yeniden üretin ve yetkili biçim kaynağını bulun.
2. Amaçlanan görsel sözleşmeyi ve ekrana uyum durumlarını doğrulayın.
3. Kaynağı düzeltin veya seçici yapısal olarak kırılgansa anlamsal işaretleme ekleyin.
4. Yalnızca artık düzeltilmiş kuralı geri almak için bulunan kuralları kaldırın.
5. Davranış/anlamsal sözleşme için regresyon testi ekleyin veya güncelleyin.
6. Otomatik kalite paketini ve `docs/GORSEL-DUMAN-TESTLERI.md` içindeki ilgili denetimleri çalıştırın.

Üst çubuk amblem konumu ve Özet durum kartı boyutları gibi kabul edilmiş görsel regresyon sözleşmesini bilinçli olarak tanımlayan kesin CSS değerleri test edilebilir.

## 14. Tipografi sözleşmesi

Başlıklar ve etiketler **cümle düzeninde büyük/küçük harfle** yazılır; uygulama biçim dosyalarında ve satır içi biçimlerde hiçbir yerde `text-transform: uppercase` kullanılmaz. Tamamı büyük harfli küçük etiketleri okunabilir kılan geniş harf aralığı aynı anda `0.02em` değerine düşürüldü; en küçük üst etiketler büyütüldü. Çünkü 9.5px küçük harfin 0.13em aralıkla okunması, yerine geçtiği büyük harften daha zordur.

Sayfa başlıkları düz `var(--text)` dolgusu ve altında kısa vurgu çizgisi kullanır. Geçişli metin dolgusu (`background-clip: text` + `-webkit-text-fill-color: transparent`) kaldırıldı: küçük boyutlarda karşıtlığı düşürüyor, açık temada soluyor ve seçim vurgusunu bozuyordu.

İki sözleşme de `test/module-binding-and-recurrence-editing.test.mjs` ile kapsanır.


Gerçek Sistem'de son başarılı yüklemenin zamanı hesap menüsündedir. On beş dakika dolunca
durum bölgesi verinin eskidiğini nazikçe duyurur. Bekleyen veya atlanan denemede hata gösterilmez.
Yenileme başarısızlığı ayrı bir ileti ve yeniden deneme sunar. Başarı yaş uyarısını kaldırır.

## Açılış ekranı ve kurum logosu

Uygulama amblemi (`components/shell/AppLogo.jsx`) kutusuz bir pusuladır: gövde çemberi, kuzeyi (yukarıyı) gösteren iğne ve merkez noktası. İğnenin kuzey yarısı turuncudur. Amblem ürün adından ince bir dikey ayraçla ayrılır (imza düzeni; ayraç ürün adının yazı renginden türer). Renkler zemine göredir: tema yüzeyinde `--selection-ink`, mavi adalarda (kenar çubuğu, açılış perdesi) beyaz. Açılışta iğne bir kez gerçek bir pusula gibi sönümlü salınımla kuzeye oturur (~1,8 sn) ve sonra durağan kalır; kabukta sürekli dekoratif hareket yoktur.

Canlandırma yalnız `prefers-reduced-motion: no-preference` ve `body:not(.reduce-motion)` altında tanımlanır, bu nedenle `!important` gerektirmez.

Sekme simgesi `src/lib/appFavicon.js` içinde aynı pusulanın sadeleştirilmiş biçimidir: gövde çemberi, kuzeyi gösteren iki renkli iğne ve merkez korunur; 16 ve 32 pikselde okunaklı olması için derece çizgileri ve gölge kullanılmaz. Sekme çubuğunun rengi bilinmediğinden kendi kurumsal mavi zemini vardır. `src/app/layout.js`, SVG simgesini ve PNG `alternate icon` / `apple-touch-icon` yedeğini veri URI'si olarak gömer; ek ağ isteği, ayrı simge dosyası veya derleme adımı gerekmez.

Açılış ekranı koyu lacivert zeminde yedigen eş yükselti çizgilerinden bir arazi çizer; rota kamp kamp ilerler, pusula kuzeyi bulur. Çizim tek tuvaldedir ve harici kaynak kullanmaz. İşletim sistemi veya uygulamanın hareket azaltma tercihinde durağan tek kare çizilir.

Kurum logosu `/api/mergen-rota/company-logo` üzerinden alınır. `MERGEN_ROTA_COMPANY_LOGO_PATH` sunucunun erişebildiği UNC, Windows veya mutlak SVG yoludur. Node hizmet hesabının paylaşım ve dosya okuma yetkisi bulunmalıdır; Linux kurulumunda paylaşım bağlanıp yerel bağlama yolu kullanılmalıdır. Eski `NEXT_PUBLIC_MERGEN_ROTA_COMPANY_LOGO_URL` ayarı HTTPS adresi veya UNC SVG yolu içeriyorsa da çalışır. Yeni dosya yolu ayarı sunucuda okunur ve tarayıcıya gönderilmez. Ayar değişince hizmet yeniden başlatılır; değişen görsel beş dakikaya kadar önbellekte kalabilir. Logo 220 × 64 piksel alanda `object-fit: contain` ile gösterilir. Ayar boş veya dosya okunamıyorsa logo gizlenir; açılış engellenmez.

Daralan kenar çubuğunda kullanıcı metni ve kip etiketlerinin gizli satırları yükseklik tüketmez. Menü kalan yüksekliği alır; fotoğraf ve araçlar altta kalır. Genişlik/padding geçişleri aynı 420 ms yumuşak hız eğrisini kullanır; hareket azaltma tercihi tüm geçişleri kapatır.


## Talepler ve KPI ayrıntı listesi

Talepler görünümleri `requests.css`, liste tabloları `features.css` içindedir; renkler mevcut tasarım değişkenlerini kullanır. Durumlar `StatusIcon`, öncelik `PriorityLabel` ile çizilir: renk simgededir, yazıyı yalnızca Geciken, Riskli ve Reddedildi renklendirir. KPI penceresi ölçekli görünüm ölçülerini izler ve kendi tablosunu kaydırır. Görev paneli açılınca alttaki KPI penceresi gizlenir ve odak tuzağı askıya alınır; kapanınca durumu korunarak geri gelir. Gerçekleşen tarih işareti nötr `--text-muted` rengindedir. Tarih açıklaması ve gezinme `.task-table-footer` içinde tek esnek satırdır; dar ekranda sarılır.


## Stüdyo yerleşimi

Stüdyo pencereye değil, kenar çubuğu ve yazı ölçeğinden sonra kalan yere göre yerleşir. `useStudioRoom` kökün genişliğini ölçer ve `data-ers-alan` niteliğine belirteç yazar: `anahat-ustte` (≤ 1100), `panel-cekmece` (≤ 940), `dar` ve `tek-sutun` (≤ 800), `telefon` (≤ 660), `kisa` (yükseklik ≤ 620). `executive-report.css` bölmeleri `:where([data-ers-alan~="…"])` seçicileriyle dizer; yeni yerleşim kuralı genişlik `@media` sorgusuyla değil bu belirteçlerle yazılır.

Aşama geçişleri `transform` ve `opacity` ile çalışır; `data-animations="off"` ve işletim sisteminin hareketi azalt tercihi süreyi sıfırlar.

Raporlar iki küçük sekmeyle aynı modül içinde kalır. Hareket filtreleri ortak SearchableSelect/DateInput ve kurumsal yol denetimlerini, tablo mevcut tema değişkenlerini kullanır. Paylaşılan modal odak kancası yalnızca en üst pencerenin Escape olayını işler; tarih/seçim portalları ait oldukları pencerenin odak kapsamını taşır.

## Sütun taşıma ve Stüdyo düzenleri

- **Sütun taşıma** tek yerdedir (`ColumnOrder.jsx`, `columnDrag.js`): sürükleme, `Alt` + ok ve süzgeç kutusundaki düğmeler aynı işlevi
  çağırır. Sürüklerken yalnız `.column-ghost` ve `.column-drop-line` çizilir (`components.css`); tablo bırakılınca bir kez dizilir.
- **Rapor hazırlanırken** ve **Bölüm onayı** düzenleri aynı veriyi başka yerleşimle çizer (`executive-report.css`, `.ers-generating*`,
  `.ers-genstrip`, `.ers-gencover`, `.ers-review*`). Göstergeler kabın genişliğine göre dizilir; dört gösterge sığmazsa ikişerli olur.

## Kabuk görünümleri ve Rehber

- **Odak görünümü** `.app.is-focus-view` sınıfıyla kurulur (`shell.css`). Üst çubuk aynı öğedir; mavi adanın belirteçleri bu
  sınıfta uygulanmaz, tema yüzeyi kullanılır. Kenar çubuğu sökülmez, gizlenir; çıkışta açılış hareketi yinelenmez.
- **Rehber** Ayarlar gibi tek yüzeydir: solda yerinde duran dizin, sağda kayan yazı (`learning-center.css`).
- **Rehberli tur** gövdeye çizilir ve iki temada da koyu, kendi belirteç adasını taşır (`.tour`): yazı, çizgi, odak ve düğme renkleri bu
  adadan gelir, sayfanın vurgusundan etkilenmez. Aydınlık bölge örtünün `clip-path` deliğidir; gösterilen öğeye stil eklenmez.
- Tur sürerken `body[data-touring]` ve `--tour-band`, sayfayı ve açık pencereyi anlatım bandı kadar kısaltır. Açılan paneller
  sığacakları alanı `overlayViewport` ile sorar, bandın arkasına açılmaz. Tur küçülünce ya da kapanınca ikisi de kalkar.
- Hareketler yalnız tur açıkken sürer; bitince döngüde kalan bir hareket yoktur.
