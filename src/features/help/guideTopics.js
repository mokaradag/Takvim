import { DECISION_VIEW, EXECUTIVE_REPORT_VIEW } from '../../components/shell/navigation.js';

/**
 * Kullanım Rehberi'ndeki yazıların tek içerik kaynağı; rehberin sayfası ve sayfanın yanındaki panel aynı
 * konulardan çizilir. Turların adımları ayrıdır (bkz. tour/tourCatalogue.js).
 *
 * `view` konunun sayfasıdır; sayfası olmayan konuda bulunmaz. Metinde **kalın** düğme ve alan adını, `tuş` klavye
 * tuşunu gösterir.
 */
export const GUIDE_GROUPS = Object.freeze([
  { id: 'baslarken', label: 'Başlarken' },
  { id: 'gunluk', label: 'Günlük iş' },
  { id: 'planlama', label: 'Planlama' },
  { id: 'izleme', label: 'İzleme ve rapor' },
  { id: 'bilgin', label: 'Bilgin' },
  { id: 'kisisel', label: 'Görünüm ve yönetim' }
]);

export const GUIDE_TOPICS = Object.freeze([
  {
    id: 'baslangic', group: 'baslarken', title: 'İlk adımlar',
    intro: 'Görev yazmak için proje planı bilmeniz gerekmez. Görevi ekleyin; tarihleri, iş paketini ve ilişkileri ihtiyaç duydukça tamamlayın.',
    parts: [
      { title: 'Bir işi baştan sona izleme', question: 'Bir işi baştan sona nasıl izlerim?', steps: [
        'Üst çubuktaki artı simgesiyle görevin adını, projesini ve terminini girin.',
        'Ad veya personel numarasıyla bir ya da daha çok sorumlu seçin.',
        'Gerekirse planlanan tarihleri, iş paketini ve ilişkileri ekleyin.',
        'Aynı kaydı Ana sayfada, Liste, Gantt, Kanban ve Takvim’de izleyin.'
      ], go: { label: 'Yeni görev aç', action: 'task' } },
      { title: 'Daha az alanla çalışma', question: 'Daha sade bir görünümü nasıl kurarım?', steps: [
        'Ayarlar’da **Görev penceresi görünümü**’nü **Sade** yapın; yeni görev yalnızca temel alanlarla açılır.',
        'Listedeki **Sütunlar** düğmesiyle kullanmadığınız sütunları gizleyin.',
        'Ana sayfayı **İşlerim** görünümünde tutun; yalnızca size atanan işler özetlenir.'
      ], go: { label: 'Ayarlar’ı aç', view: 'ayarlar' } },
      { title: 'Karşılama adımlarını yineleme', question: 'Karşılama adımlarına nasıl dönerim?', steps: [
        'Odak ve görünüm seçimlerinizi adım adım yeniden yapmak için karşılamayı açın. Kayıtlı görevleriniz etkilenmez.'
      ], go: { label: 'Karşılama adımlarını aç', action: 'welcome' } }
    ]
  },
  {
    id: 'ozet', view: 'ozet', group: 'baslarken', title: 'Ana sayfa',
    intro: 'Seçili çalışma alanının durumunu ve önünüzdeki haftaları tek bakışta gösterir. Proje seçiliyken yalnızca o proje, portföyde görebildiğiniz bütün projeler hesaba katılır.',
    parts: [
      { title: 'Kimin işini özetleyeceğini seçme', question: 'Ana sayfada kimin işini göreceğimi nasıl seçerim?', steps: [
        '**İşlerim**, **Ekibim** ya da **Projeler** düğmesine basın.',
        'Seçim yalnızca görünümü değiştirir; yetkiniz aynı kalır.'
      ] },
      { title: 'Sayının arkasındaki işleri görme', question: 'Bir sayının hangi işlerden geldiğini nasıl görürüm?', steps: [
        'Açık iş, geciken veya tamamlanan kartının üzerine gelin; görevler listelenir.',
        'Kartın altındaki **Ayrıntılı listeyi aç** ya da görev sayısını gösteren **tamamını aç** düğmesini kullanın.'
      ] },
      { title: 'Zaman şeridini okuma', question: 'Zaman şeridi neyi gösterir?', steps: [
        'Şerit geçen haftadan başlar ve beş hafta sürer. **Ekibim** görünümünde sütunun yüksekliği, kişinin aynı gün taşıdığı iş sayısıdır.',
        'Satırı açınca işler tek tek görünür. Tarihleri Gantt’ta düzenleyin.'
      ], go: { label: 'Gantt’ı aç', view: 'gantt' } },
      { title: 'Bileşenleri düzenleme', question: 'Ana sayfadaki bileşenleri nasıl değiştiririm?', steps: [
        '**Düzenle**’ye basın. Bileşen ekleyin, sürükleyin, boyunu değiştirin ya da kaldırın.',
        'Hazır başlangıç için **Sade**, **Varsayılan** ya da **Ayrıntılı** düzeni seçin.'
      ] }
    ],
    notes: [
      'Tarih süzgecinde **Tüm görev tarihleri** planlanan ve gerçekleşen tarihlere, **Termin** yalnızca termin gününe bakar.',
      'Bir sayı beklenmedik görünüyorsa önce üstteki seçili projeyi denetleyin.'
    ]
  },
  {
    id: 'kisayollar', group: 'baslarken', title: 'Arama ve kısayollar',
    intro: 'Sayfaları, görevleri ve komutları klavyeden bulabilirsiniz.',
    parts: [
      { title: 'Her yerden arama', question: 'Sayfa ya da görevi nasıl hızlı bulurum?', steps: [
        '`Ctrl` `K` tuşlarına ya da kenar çubuğundaki **Ara** düğmesine basın.',
        'Görev adı, sayfa adı ya da komut yazın; `↑` `↓` ile seçip `Enter` ile açın.'
      ] }
    ],
    keys: [
      [['Ctrl', 'K'], 'Sayfa, görev ve komut arama'],
      [['Esc'], 'Açık menüyü, paneli ya da pencereyi kapatma'],
      [['@', '#', '!'], 'Görev adında kişi, proje ve öncelik seçme'],
      [['Alt', '←', '→'], 'Başlıktan taşımaya izin verildiğinde odaktaki sütunu taşıma'],
      [['Alt', '↑', '↓'], 'Bilgin konuşmasında önceki ve sonraki soruya gitme']
    ]
  },
  {
    id: 'gorev', group: 'gunluk', title: 'Görev oluşturma',
    intro: 'Yeni görev penceresi her sayfadan açılır ve yalnızca görev adını ister. Gerisini sonra ekleyebilirsiniz.',
    parts: [
      { title: 'Yeni görev açma', question: 'Nasıl yeni görev açarım?', steps: [
        'Üst çubuktaki artı simgesine ya da listedeki **Yeni görev** düğmesine basın.',
        'Görev adını yazın. Yazarken `@` kişi, `#` proje, `!` öncelik önerir; seçtiğiniz öneri ilgili alana geçer.',
        'Terminini seçip **Oluştur**’a basın.',
        'Projede iş paketleri varsa uygun olanı seçin; seçmediğinizde kayıttan önce sorulur.'
      ], go: { label: 'Yeni görev aç', action: 'task' } },
      { title: 'Arka arkaya görev girme', question: 'Arka arkaya nasıl görev girerim?', steps: [
        '**Oluştur ve yenisine geç**’e basın; proje ve görünüm seçiminiz korunur.'
      ] },
      { title: 'Plan ayrıntısı ekleme', question: 'Göreve plan ayrıntısını nasıl eklerim?', steps: [
        'Pencerenin üstünden **Ayrıntılı**’yı seçin. Yazdıklarınız korunur.',
        'Planlanan tarihleri, iş paketini, ilerlemeyi ve ilişkileri girin.',
        'Pencerenin hep bu görünümle açılması için **Varsayılan yap**’a basın.'
      ] },
      { title: 'Görevi yineleme', question: 'Düzenli yaptığım işi nasıl yinelerim?', steps: [
        'Görevi yalnızca kendinize atayın ve **Ayrıntılı** görünümde **Tekrar** bölümünü açın.',
        'Sıklığı ve bitişi seçin. Oluşumlar üretildikten sonra kural kilitlenir.'
      ] }
    ],
    notes: [
      'Etiket, projenin etiket listesinden seçilir. Yetkiniz varsa listede olmayan bir etiketi aynı yerden ekleyebilirsiniz.',
      'Nota madde ve numara ekleyebilirsiniz; not düz metin olarak saklanır.',
      'Projeler görev penceresinden değil, Projeler sayfasından oluşturulur.'
    ]
  },
  {
    id: 'guncelleme', group: 'gunluk', title: 'Görevi güncelleme',
    intro: 'Herhangi bir sayfada göreve basmak aynı pencereyi açar. Durum ve gerçekleşen tarihler birlikte ilerler.',
    parts: [
      { title: 'Başlatma ve tamamlama', question: 'Bir görevi nasıl başlatır ya da tamamlarım?', steps: [
        'Durumu **Devam ediyor** yapın; boş olan gerçekleşen başlangıç bugünün tarihini alır.',
        'Durumu **Tamamlandı** yapın; boş olan gerçekleşen bitiş bugünün tarihini alır ve ilerleme %100 olur.'
      ] },
      { title: 'Tamamlanan işi yeniden açma', question: 'Tamamlanan işi nasıl yeniden açarım?', steps: [
        'Durumu yeniden **Devam ediyor** yapın. Gerçekleşen bitiş temizlenir, başlangıç ve ilerleme korunur.',
        '**Yapılacak** durumuna dönerken gerçekleşen tarihleri temizlemek için onayınız istenir.'
      ] },
      { title: 'Görevleri bağlama', question: 'İki görevi birbirine nasıl bağlarım?', steps: [
        'Görev penceresinde **İlişkiler** bölümünden öncül ya da ardıl görevi seçin.',
        'FS, SS, FF veya SF türünü ve gerekiyorsa gecikmeyi (lag) ya da öne çekmeyi (lead) gün olarak girin.'
      ] }
    ],
    notes: [
      'İlerlemeyi %100 yapmak görevi kapatmaz; durumu ayrıca değiştirin.',
      'Hafta sonuna ya da tatile denk gelen plan tarihleri görev penceresinde uyarı olarak görünür.'
    ]
  },
  {
    id: 'tarih', group: 'gunluk', title: 'Termin değişikliği isteme',
    intro: 'Termini değiştirme yetkiniz yoksa yeni tarihi gerekçesiyle önerirsiniz. Karar verilene kadar görevin termini değişmez.',
    parts: [
      { title: 'Yeni tarih önerme', question: 'Yeni bir termini nasıl isterim?', steps: [
        'Görev penceresinden ya da Gantt’taki satır menüsünden **Termin değişikliği iste**’yi seçin.',
        'Yeni tarihi seçin ve gerekçesini yazın.',
        'İsteği gönderin; yanıtı Talepler sayfasındaki **Gönderdiklerim** sekmesinden izleyin.'
      ], go: { label: 'Talepler’i aç', view: 'talepler' } }
    ]
  },
  {
    id: 'talepler', view: 'talepler', group: 'gunluk', title: 'Talepler ve bildirimler', page: 'Talepler',
    intro: 'Tarih değişikliği taleplerini, atama bildirimlerini ve sonuçlanan kararların geçmişini bir arada tutar.',
    parts: [
      { title: 'Talebi karara bağlama', question: 'Bana gelen talebi nasıl karara bağlarım?', steps: [
        '**Gelenler** sekmesinden talebi seçin.',
        'Mevcut ve önerilen tarihleri karşılaştırın; kararın görevde ve ardıllarında neyi değiştireceği düğmelerden önce yazar.',
        'İsterseniz yanıt notu yazıp kabul edin ya da reddedin.'
      ] },
      { title: 'Eski kararı bulma', question: 'Geçmişteki bir kararı nasıl bulurum?', steps: [
        '**Geçmiş** sekmesinde görev, proje, kişi ya da not metniyle arayın.',
        'Sonucu talep eden, durum ve tarih süzgeçleriyle daraltın.'
      ] },
      { title: 'Bildirimleri okuma', question: 'Bildirimlerimi nerede görürüm?', steps: [
        'Üst çubuktaki zile basın; son sekiz bildirim listelenir.',
        'Okundu işareti ve temizleme geçmişi silmez; kararınızı bekleyen kayıtlar görünür kalır.'
      ] }
    ]
  },
  {
    id: 'outlook', group: 'gunluk', title: 'Outlook ve hatırlatma',
    intro: 'Rota görevlerin ana kaynağıdır. Outlook’a yalnızca takvim daveti gönderilir; Outlook’ta yaptığınız değişiklik Rota’ya aktarılmaz.',
    parts: [
      { title: 'Görevi Outlook takvimine ekleme', question: 'Görevi Outlook takvimime nasıl eklerim?', steps: [
        'Görev penceresinde **Outlook’a Ekle**’ye basın. Yalnızca bu görev için kişisel abonelik açılır.',
        'Görev, termin gününde tüm gün ve serbest olarak görünür.',
        'Daveti kaçırdıysanız ya da sildiyseniz aynı yerden yeniden gönderin.'
      ] },
      { title: 'Birden çok görev için gönderme', question: 'Birden çok göreve nasıl hatırlatma gönderirim?', steps: [
        'Listede görevleri işaretleyin.',
        'İşlem çubuğu tercihinize göre başlık satırında, süzgeç satırında veya altta açılır. **Hatırlat**’ı ya da Outlook işlemini seçin.'
      ], go: { label: 'Liste’yi aç', view: 'veri' } }
    ],
    notes: [
      'Rota davetin gönderildiğini bilir; kabul edildiğini ya da silinmediğini doğrulayamaz.',
      'Outlook’ta elle değiştirdiğiniz tarih veya başlık sonraki Rota güncellemesiyle değişebilir.',
      'Hatırlatma ve Outlook yalnızca Gerçek Sistem verisiyle çalışır.'
    ]
  },
  {
    id: 'veri', view: 'veri', group: 'planlama', title: 'Liste', page: 'Plan · Liste',
    intro: 'Görevleri süzer, sıralar ve topluca düzenlersiniz. Öteki plan görünümleri aynı görevleri farklı biçimde çizer.',
    parts: [
      { title: 'Görevleri süzme', question: 'Geciken işleri nasıl bulurum?', steps: [
        '**Geciken**, **Bu hafta** gibi düğmelerden birine basın; ikinci basış süzgeci kaldırır.',
        'Daha ince bir seçim için sütun başlığındaki huniyi açın. Birden çok sütunun süzgeci birlikte çalışır.'
      ] },
      { title: 'Sütunları gizleme ve taşıma', question: 'Sütunları nasıl gizler ya da taşırım?', steps: [
        '**Sütunlar** menüsünde görmek istemediğiniz sütunun işaretini kaldırın.',
        'Ayarlar’daki **Sütun sırası** seçimine göre başlıktan veya menüden taşıyabilirsiniz. Başlıktan taşıma açıksa sürükleyin ya da başlık odaktayken `Alt` `←` ya da `Alt` `→` kullanın. **Yalnız menü** seçiliyse **Sütunlar** menüsündeki taşıma düğmelerini kullanın.',
        'Süzgeci etkin olan sütun gizlenmez; önce süzgecini temizleyin.'
      ] },
      { title: 'Birden çok görevle çalışma', question: 'Birden çok görevi birlikte nasıl işlerim?', steps: [
        'Satır başındaki kutuları işaretleyin.',
        'Ayarlar’da seçtiğiniz konumda (başlık satırında, süzgeç satırında veya altta) açılan çubuktan hatırlatma, Outlook ya da silme işlemini seçin.'
      ] }
    ],
    notes: [
      'Yanında onay işareti olan tarih gerçekleşmiştir; işaretsiz tarih plandır.',
      'Geciken görevler **Yapılacak** ve **Devam ediyor** süzgeçlerinde gösterilmez.'
    ]
  },
  {
    id: 'gantt', view: 'gantt', group: 'planlama', title: 'Gantt', page: 'Plan · Gantt',
    intro: 'Zaman çizelgesini, iş dağılım ağacını, sorumluları, bağımlılıkları ve kritik yolu birlikte gösterir.',
    parts: [
      { title: 'Planı kaydırma', question: 'Gantt’ta planı nasıl kaydırırım?', steps: [
        'Çubuğa bir kez basarak görevi seçin.',
        'Çubuğu ya da ucunu sürükleyin; yalnızca plan tarihleri değişir.',
        '**Kaydet**’e basın. Kaydetmeden hiçbir şey yazılmaz.'
      ] },
      { title: 'Görünümü ayarlama', question: 'Uzun bir projeyi nasıl sığdırırım?', steps: [
        '**Yıl** ya da **Ay** ölçeğini seçin; boş alanı basılı tutup sürükleyerek gezin.',
        '**Görünüm** panelinden gruplamayı, sütunları, çizgileri ve tarih aralığını belirleyin.',
        '**Açık** ile biten işleri gizleyin.'
      ] },
      { title: 'İşaretleri okuma', question: 'Gantt’taki işaretler ne anlama gelir?', steps: [
        'Turuncu kesikli çizgi bugünü, noktalı çizgi termini, kırmızı çizgi gecikmeyi gösterir.',
        'Elmas kilometre taşıdır; çubuğun altındaki koyu çizgi kritik yoldur.'
      ] }
    ],
    notes: ['Seçili göreve ikinci kez basmak görev penceresini açar.', 'Çubuk ekran dışındaysa satırın kenarındaki tarih sizi oraya götürür.']
  },
  {
    id: 'kanban', view: 'kanban', group: 'planlama', title: 'Kanban', page: 'Plan · Kanban',
    intro: 'İşlerin hangi aşamada biriktiğini gösterir.',
    parts: [
      { title: 'Durum değiştirme', question: 'Kanban’da durumu nasıl değiştiririm?', steps: [
        'Kartı başka bir sütuna sürükleyin ya da kart menüsünden durumu seçin.',
        '**Yapılacak**’a dönen işin gerçekleşen tarihleri silinir, ilerlemesi %0 olur.'
      ] },
      { title: 'Bekleyen işleri ayırma', question: 'Başlamaya hazır işleri nasıl ayırırım?', steps: [
        '**Akış** düzenini seçin; yapılacak işler **Planlandı**, **Öncül bekliyor** ve **Hazır** olarak ayrılır.',
        '**Görünüm** düğmesinden kulvarı, kişi başına iş sınırını ve açık sütunları belirleyin.'
      ] }
    ],
    notes: ['Liste ve Kanban aynı direktörlük, müdürlük ve birim seçimini paylaşır.']
  },
  {
    id: 'takvim', view: 'takvim', group: 'planlama', title: 'Takvim', page: 'Plan · Takvim',
    intro: 'Bir ayın işlerini tek ekranda gösterir. Hafta sonları ve resmî tatiller çalışma takvimine göre ayrılır.',
    parts: [
      { title: 'Ayı gezme', question: 'Bir günün bütün işlerini nasıl görürüm?', steps: [
        'Gün numarasına ya da “+n” yazısına basın; o günün bütün işleri açılır.',
        'Ayı ve yılı üstten seçin ya da ok tuşlarıyla ilerleyin.'
      ] },
      { title: 'Düzeni seçme', question: 'Termin ile Plan düzeninin farkı nedir?', steps: [
        '**Termin** işi termin gününde gösterir; termin yoksa planlanan bitişi kullanır.',
        '**Plan** çok günlük işi başlangıcından bitişine kadar uzatır.'
      ] }
    ]
  },
  {
    id: 'yapi', view: 'yapi', group: 'planlama', title: 'Yapı', page: 'Plan · Yapı',
    intro: 'Seçili projenin iş dağılım ağacıdır (WBS). Serbest projede ağacı siz kurarsınız; kurumsal projede ağaç CN43N kaynağından eşitlenir ve buradan değiştirilmez.',
    parts: [
      { title: 'Ağacı düzenleme', question: 'İş dağılım ağacını nasıl düzenlerim?', steps: [
        'Kenar çubuğundan serbest bir proje seçin.',
        'Satırın solundaki tutamakla sürükleyin ya da satır menüsünü kullanın. Klavyede `Insert` alt düğüm ekler, `F2` yeniden adlandırır, `Alt` `Shift` ve ok tuşları taşır.',
        'Başka dala taşımadan önce yeni kod ve etkilenen görevler sorulur.'
      ] },
      { title: 'Ağaçta gezinme', question: 'Büyük bir ağaçta nasıl gezinirim?', steps: [
        'Düzey düğmeleriyle ağacı düzey düzey açın.',
        '**Odak** düzenini seçin; seçili düğümün görevleri yanında görünür.'
      ] }
    ],
    notes: ['Kurumsal projede görevlerinizi var olan düğümlere bağlayabilirsiniz.', 'Portföydeyken önce bir proje seçmeniz gerekir.']
  },
  {
    id: 'wbs', view: 'wbs', group: 'planlama', title: 'Projeler',
    intro: 'Bütün projelerinizin durumunu gösterir. Projeye basmak onun sayfasını açar.',
    parts: [
      { title: 'Projeyi inceleme', question: 'Bir projenin durumunu nerede görürüm?', steps: [
        'Listeden projeyi seçin.',
        '**Özet** sağlığı ve ana dalları, **Ekip** kişi başına haftalık yükü, **Tanım** kimlik bilgilerini ve etiketleri taşır.'
      ] },
      { title: 'Yeni proje oluşturma', question: 'Yeni projeyi nerede oluştururum?', steps: [
        '**Yeni proje**’ye basın ve bilgileri girin. Serbest projede kod isteğe bağlıdır.',
        'Etiketleri **Tanım** bölümünde ekleyin; görevlerde seçilebilir değer olurlar.'
      ], go: { label: 'Projeler’i aç', view: 'wbs' } }
    ]
  },
  {
    id: 'rapor', view: 'rapor', group: 'izleme', title: 'Raporlar',
    intro: 'Çözümleme dönemin gidişatını, Görev Hareketleri kimin neyi ne zaman değiştirdiğini gösterir. Yalnızca görme yetkiniz olan görevler hesaba katılır.',
    parts: [
      { title: 'Dönemi çözümleme', question: 'Bir dönemin gidişatını nasıl incelerim?', steps: [
        '**Genel**, **Teslim**, **Risk** ya da **Projeler** sayfasını seçin.',
        'Dönemi ve kurumsal süzgeci belirleyin; bütün bileşenlere birlikte uygulanır.',
        'Grafiğin üzerine gelin ya da ok tuşlarını kullanın. Kartın tablo düğmesi aynı veriyi sütunlarıyla açar.'
      ] },
      { title: 'Kimin neyi değiştirdiğini bulma', question: 'Bir görevi kimin değiştirdiğini nasıl bulurum?', steps: [
        '**Görev Hareketleri**’ni açın; dönemi, kişiyi, projeyi ve hareket türünü seçin.',
        'Görev adına basın; son bir yıldaki geçmişi ve terminin nasıl değiştiği açılır.'
      ] },
      { title: 'Excel’e aktarma', question: 'Verileri Excel’e nasıl aktarırım?', steps: [
        'Üst çubuktaki **Dışa Aktar** menüsünden Excel raporunu ya da CSV’yi seçin. Seçili proje, proje seçili değilse portföy aktarılır.'
      ] }
    ],
    notes: ['Uzun çizgi (—) değerin hesaplanamadığını gösterir; sıfır demek değildir.', 'Çevrim süresi gerçekleşen başlangıçtan gerçekleşen bitişe geçen takvim günüdür.']
  },
  {
    id: DECISION_VIEW, view: DECISION_VIEW, group: 'izleme', title: 'Karar Destek',
    intro: 'Geçmişteki akıştan önümüzdeki haftaları öngörür, varsayımları denemenizi sağlar ve ekipte iş dağılımı önerir. Görev kayıtlarını siz istemeden değiştirmez.',
    parts: [
      { title: 'Öngörüyü okuma', question: 'Önümüzdeki haftalarda iş birikip birikmeyeceğini nasıl görürüm?', steps: [
        '**Öngörü** bölümünde kapsamı (**İşlerim**, **Ekibim**, **Tümü**) ve süreyi seçin; başlıktaki cümle yanıttır.',
        'Kesik çizgi orta tahmindir; koyu alan %50, açık alan %80 olasılıklı aralıktır. Çizimin üzerinde ok tuşlarıyla haftaları gezebilirsiniz.',
        '**Kanıtlar** altında geciken teslim olasılıkları, uzun süren işler ve işin biriktiği kollar bulunur. Teslim ve uzun süren iş satırı görevin kendisini, teslimin yanındaki olasılık dayandığı benzer işleri, kol satırı ise o kolun açık işlerini açar.'
      ], go: { label: 'Karar Destek’i aç', view: DECISION_VIEW } },
      { title: 'Varsayım deneme', question: 'Gelen iş artarsa ya da birkaç kişi birden yokken ne olur?', steps: [
        '**Senaryolar** bölümünde gelen işi, tempoyu, tek seferlik ek işi ya da yokluğu denenecek kişileri değiştirin.',
        'Karşılaştırmak için artı düğmesiyle en çok üç senaryo kurun; bugünkü gidiş hep yanında kalır.',
        '**Açık iş hedefi**’ni seçin; o düzeye inmek için gereken tempo hesaplanır.'
      ] },
      { title: 'İşi dengeleme', question: 'İşi ekipte daha iyi nasıl dağıtırım?', steps: [
        '**Dengeleme** bölümünde kaç iş taşınınca gecikmenin ne kadar azalacağını görün; sürgüyle başka bir seçeneğe geçin.',
        'İş alamayacak kişiyi **İş daha iyi dağıtılabilir mi?** bileşeninde, adının yanındaki düğmeyle dışarıda bırakın; öneri yeniden hesaplanır. Bileşen sayfanızda yoksa önce **Düzenle** ile ekleyin.',
        'Uygun bulduğunuz işi **Devret** ile tek tek aktarın. Atama yetkiniz ve bildirimler her zamanki gibi işler.'
      ] }
    ],
    notes: [
      'Yeterli geçmiş yoksa sayı yerine “yetersiz veri” yazar; bu, sıfır demek değildir.',
      'İş yükü saatle değil iş sayısıyla ölçülür; kayıtlarda işin kaç saat süreceği bulunmaz.',
      'Senaryolar kaydedilmez ve kimseyle paylaşılmaz; sayfa kapanınca silinir.'
    ]
  },
  {
    id: EXECUTIVE_REPORT_VIEW, view: EXECUTIVE_REPORT_VIEW, group: 'izleme', title: 'Yönetici Raporu',
    intro: 'Yetkili kayıtlardan kurumsal bir belge hazırlar. Taslağı Bilgin yazar; belgeyi siz düzenler, inceler ve onaylarsınız.',
    parts: [
      { title: 'Raporu hazırlatma', question: 'Haftalık raporumu nasıl hazırlarım?', steps: [
        '**Yapılandır** aşamasında dönemi, kapsamı ve bölümleri seçin. Belge seçimlerinizi anında gösterir.',
        'Raporu oluşturun. Hazırlanırken başka sayfalarda çalışabilirsiniz; menüdeki işaret sürdüğünü gösterir.'
      ], go: { label: 'Yönetici Raporu’nu aç', view: EXECUTIVE_REPORT_VIEW } },
      { title: 'Metni düzenleme', question: 'Rapordaki metni nasıl değiştiririm?', steps: [
        '**Düzenle** aşamasında metni, bileşenleri ve kaynakları aynı belge üzerinde değiştirin.',
        'Seçili bölümün dayandığı kayıtları **Kanıt** sekmesinden okuyun.'
      ] },
      { title: 'Onaylama ve indirme', question: 'Raporu nasıl onaylayıp indiririm?', steps: [
        '**İncele** aşamasında her bölümü kanıtıyla birlikte okuyup inceledim olarak işaretleyin.',
        'Beyanı işaretleyip **Raporu onayla**’ya basın. İndirme yalnızca onaydan sonra açılır.',
        'Metni, tablo veya şekil numarası ya da gönderme yaptığı öğe değişen bölümü yeniden inceleyin. Bağımsız bölümler incelenmiş kalır.'
      ] }
    ],
    notes: [
      'Gösterge kartları, tablolar ve kaynak notu Rota verisinden gelir; elle değiştirilmez.',
      'Taslak geçici olarak en çok 60 dakika saklanır. Ek kaynak oturumu daha erken biterse süre kısalır; kalan süre üst satırda yazar.'
    ]
  },
  {
    id: 'kisi', view: 'kisi', group: 'izleme', title: 'Ekip',
    intro: 'Ekip üyelerinin iş yükünü ve görev dağılımını gösterir.',
    parts: [
      { title: 'Yükü karşılaştırma', question: 'Kimin yükünün fazla olduğunu nasıl görürüm?', steps: [
        '**Yük haritası**’nda kişilerin önümüzdeki sekiz haftasına bakın. Her kare, o haftanın en dolu günündeki açık iş sayısıdır.',
        'Kareye basarak o haftanın işlerini görün.'
      ] },
      { title: 'Sorumluyu değiştirme', question: 'Bir işin sorumlusunu nasıl değiştiririm?', steps: [
        '**Kişi masası**’nda kişiyi seçin; işleri listelenir.',
        'Yetkiniz olan görevde sorumluyu buradan ya da görev penceresinden değiştirin.'
      ] }
    ],
    notes: ['İzinler iş yükü hesabına katılmaz.']
  },
  {
    id: 'bilgin', view: 'bilgin', group: 'bilgin', title: 'Bilgin’e soru sorma', page: 'Bilgin',
    intro: 'Bilgin; görev, proje ve ekip kayıtlarından yanıt verir. Yalnızca sizin görebildiğiniz kayıtları okur, hiçbir kaydı değiştirmez.',
    parts: [
      { title: 'Soru sorma', question: 'Bilgin’e nasıl soru sorarım?', steps: [
        'Kenar çubuğundaki **Bilgin** düğmesine basın.',
        'Sorunuzu günlük dille yazın; kişi, proje ya da dönem adı vermek yanıtı daraltır.',
        '`Enter` ile gönderin; `Shift` `Enter` yeni satır ekler. Önceki yanıtın üzerine soru sorarak ilerleyebilirsiniz.'
      ] },
      { title: 'Konuşarak yazma', question: 'Sorumu konuşarak nasıl yazarım?', steps: [
        'Yazı alanındaki mikrofona basıp konuşun. Bir kayıt en çok 2 dakika sürer.',
        '**Bitir**’e basın. Metin yazı alanına eklenir, kendiliğinden gönderilmez.',
        'Özel adları, kodları ve tarihleri gözden geçirin, sonra gönderin. Ses, yazıya çevrilmek için kurumun yapay zekâ hizmetine iletilir; Rota kaydı saklamaz.'
      ] },
      { title: 'Kaynağı ve derinliği seçme', question: 'Yanıtın neye dayanacağını nasıl seçerim?', steps: [
        'Yazı alanındaki kaynak düğmesini açın. **Rota verisi** kayıtlarınızdan, **Genel sohbet** kayıt okumadan yanıtlar.',
        'Karmaşık sorularda **Derin düşünme**’yi açın; yanıt daha uzun sürebilir.',
        'Kayıtlı açıklama ve talep notlarının da okunması için **Notlar ve iletiler**’i açın; yalnızca o ileti için geçerlidir.'
      ] },
      { title: 'Uzun konuşmada gezinme', question: 'Uzun bir konuşmada eski soruya nasıl dönerim?', steps: [
        'Üçüncü sorudan itibaren sağdaki **İleti şeridi** veya başlıktaki **Soru dizini** düğmesiyle sorularınızı arayabilirsiniz.',
        '**Sabit soru satırı** düzeninde konuşmayı kaydırın ve üstte beliren soru satırına basın.',
        '`Alt` `↑` ve `Alt` `↓` önceki ve sonraki soruya götürür.'
      ] },
      { title: 'Konuşmayı saklama ve paylaşma', question: 'Konuşmayı nasıl dışa aktarırım?', steps: [
        'Üstteki indirme düğmesinden Word belgesini ya da PDF için yazdırmayı seçin.',
        'Tek bir yanıtı altındaki **Kopyala** ile alın.'
      ] }
    ],
    notes: [
      'Yanıt ayrıntısı, Bilgin’in açıldığı yer, konuşmanın ve sesle yazmanın görünümü Ayarlar’daki Yapay zekâ bölümünden seçilir.',
      'Mikrofon düğmesi, kurulumunuzda konuşmayı yazıya çeviren model açıksa görünür.'
    ]
  },
  {
    id: 'kaynaklar', needs: 'bilgin', group: 'bilgin', title: 'Bilgin’in yanıtını denetleme',
    intro: 'Rota verisine dayanan yanıtlarda sayıların ve adların yanında kaynak numarası bulunur.',
    parts: [
      { title: 'Kaynağı açma', question: 'Bilgin’in yanıtını nasıl denetlerim?', steps: [
        'Cümlenin sonundaki numaraya basarak kaynak künyesini, veri zamanını ve kapsamı okuyun.',
        'Tek bir görevin kanıt kartında **Görev ayrıntısını aç** düğmesi varsa ve erişiminiz sürüyorsa göreve buradan gidin.'
      ] },
      { title: 'Eksik kapsamı anlama', question: 'Yanıtın bütün kayıtları kapsadığını nasıl anlarım?', steps: [
        'Kaynağın **Kapsam** satırına bakın. Kayıtların tümü okunamadıysa burada yazar.',
        'Daha dar bir soru sorun: tek proje, tek kişi ya da daha kısa bir dönem.'
      ] }
    ],
    notes: ['Bilgin yanılabilir. Karar vermeden önce kaynağı açıp kaydı denetleyin.']
  },
  {
    id: 'ayarlar', view: 'ayarlar', group: 'kisisel', title: 'Ayarlar',
    intro: 'Tema, vurgu rengi, yazı boyutu, sayfa düzenleri ve açılış tercihleri buradadır. Tercihler bu tarayıcıda saklanır; veriyi ve yetkinizi değiştirmez.',
    parts: [
      { title: 'Sayfa düzenini değiştirme', question: 'Bir sayfanın yerleşimini nasıl değiştiririm?', steps: [
        'Ayarlar’da **Düzen** bölümünü açın.',
        'Sayfanın satırındaki küçük çizimlerden birini seçin; değişiklik hemen uygulanır.'
      ], go: { label: 'Ayarlar’ı aç', view: 'ayarlar' } },
      { title: 'Okumayı kolaylaştırma', question: 'Yazıları nasıl büyütürüm?', steps: [
        '**Görünüm** bölümünden yazı boyutunu ve yoğunluğu seçin.',
        'Sınırları ve ikincil metni belirginleştirmek için **Yüksek karşıtlık**’ı, hareketi durdurmak için **Animasyonlar**’ı kullanın.'
      ] },
      { title: 'Açılışı belirleme', question: 'Rota’nın hangi sayfayla açılacağını nasıl seçerim?', steps: [
        '**Başlangıç** bölümünden açılış sayfasını ve ana sayfa odağını seçin.',
        '**Günün özeti**, geciken, bugün teslim edilecek ya da kararınızı bekleyen bir iş varsa günün ilk açılışında görünür; buradan kapatılır.'
      ] }
    ]
  },
  {
    id: 'tamekran', group: 'kisisel', title: 'Tam ekran',
    intro: 'Tarayıcının adres çubuğunu ve sekmelerini gizleyerek sayfaya yer açar.',
    parts: [
      { title: 'Tam ekrana geçme', question: 'Tam ekrana nasıl geçerim?', steps: [
        'Kenar çubuğunda adınıza basın ve **Tam ekran**’ı seçin.',
        'Çıkmak için üst çubuktaki **Tam ekrandan çık** düğmesine ya da `Esc` tuşuna basın.'
      ] },
      { title: 'Yalnızca sayfayı bırakma', question: 'Menüyü de nasıl gizlerim?', steps: [
        'Ayarlar’ın **Düzen** bölümünde **Tam ekran** için **Odak görünümü** ya da **İkisi birlikte**’yi seçin.',
        'Menü gizliyken sayfalara `Ctrl` `K` ile gidersiniz.'
      ], go: { label: 'Ayarlar’ı aç', view: 'ayarlar' } }
    ],
    notes: ['**Açılışta tam ekran** açıkken tam ekran hemen istenir. Tarayıcınız izin vermezse sayfadaki ilk tıklamanız ya da tuşunuz başlatır.']
  },
  {
    id: 'sistem', view: 'sistem', group: 'kisisel', title: 'Sistem Yönetimi',
    intro: 'Sistemin sağlığını, kuyrukları, hataları ve bağlantıları izler. Yalnızca sistem yöneticilerine açıktır.',
    parts: [
      { title: 'Sorunu bulma', question: 'Bir sistem sorununu nereden izlerim?', steps: [
        '**Genel Durum** sekmesinde uyarı veren bileşene bakın.',
        'Yavaşlık için **Performans**, bekleyen işler için **Kuyruklar ve İşler**, hata kayıtları için **Hatalar ve Olaylar** sekmesini açın.'
      ] },
      { title: 'Hatırlatma e-postalarını yönetme', question: 'Hatırlatma e-postalarını nasıl ayarlarım?', steps: [
        '**Hatırlatma E-postaları** sekmesinde gönderim planını ve şablonları düzenleyin.',
        'Kaydetmeden önce önizlemeyi denetleyin.'
      ] }
    ]
  }
].map(Object.freeze));

const lower = (value) => {
  const text = value.replace(/[’‘]/g, "'");
  return [text.toLocaleLowerCase('tr-TR'), text.toLowerCase()];
};
export const plainText = (text) => String(text ?? '').replace(/\*\*|`/g, '');

/** Bu oturumun görebileceği konular; yetki isteyen ya da kapalı sayfanın konusu yer almaz. */
export const guideTopics = (canOpen) => GUIDE_TOPICS.filter(({ view, needs }) => [view, needs].every((id) => !id || canOpen(id)));

/** Sayfanın kendi konusu. */
export const topicOfView = (view) => GUIDE_TOPICS.find((topic) => topic.view === view) ?? null;

/**
 * Aranan sözcüklerin hepsini içeren bölümler. Konu adı ya da tanımı eşleşen konu bütün bölümleriyle, ötekiler
 * yalnızca eşleşen bölümleriyle döner.
 */
export function searchGuide(topics, query) {
  const words = String(query ?? '').normalize('NFC').replace(/(ctrl|alt|shift)\s*\+\s*/gi, '$1 ').split(/\s+/).filter(Boolean).map(lower);
  if (!words.length) return topics.map((topic) => ({ topic, parts: topic.parts }));
  const matches = (...texts) => {
    const [turkish, plain] = lower(plainText(texts.flat().join(' ')).normalize('NFC'));
    return words.every(([word, ascii]) => turkish.includes(word) || plain.includes(ascii));
  };
  return topics.flatMap((topic) => {
    if (matches(topic.title, topic.intro, topic.page ?? '')) return [{ topic, parts: topic.parts }];
    const parts = topic.parts.filter((part) => matches(topic.title, part.title, part.question, part.steps));
    if (parts.length) return [{ topic, parts }];
    return matches(topic.title, topic.intro, topic.notes ?? [], (topic.keys ?? []).flatMap(([keys, text]) => [...keys, text])) ? [{ topic, parts: [] }] : [];
  });
}
