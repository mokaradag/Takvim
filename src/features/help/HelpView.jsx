'use client';
import { useEffect, useRef, useState } from 'react';
import { canOpenView, EXECUTIVE_REPORT_VIEW } from '../../components/shell/navigation';
import { Icons } from '../../components/icons';

const SECTIONS = [
  { id: 'summary', label: 'Başlangıç', icon: 'Help' },
  { id: 'ozet', label: 'Ana sayfa', icon: 'Dashboard' },
  { id: 'gorev', label: 'Görev oluşturma', icon: 'Plus' },
  { id: 'veri', label: 'Liste', icon: 'Table' },
  { id: 'gantt', label: 'Gantt', icon: 'Gantt' },
  { id: 'kanban', label: 'Kanban', icon: 'Kanban' },
  { id: 'takvim', label: 'Takvim', icon: 'Calendar' },
  { id: 'yapi', label: 'Yapı', icon: 'Hierarchy' },
  { id: 'wbs', label: 'Projeler', icon: 'Briefcase' },
  { id: 'talepler', label: 'Talepler', icon: 'Inbox' },
  { id: 'outlook', label: 'Outlook', icon: 'Mail' },
  { id: 'rapor', label: 'Raporlar', icon: 'Chart' },
  { id: EXECUTIVE_REPORT_VIEW, label: 'Yönetici Raporu', icon: 'Notes' },
  { id: 'kisi', label: 'Ekip', icon: 'Users' },
  { id: 'ayarlar', label: 'Ayarlar', icon: 'Settings' }
];

const CONTENT = {
  outlook: {
    title: 'Outlook bağlantısı',
    intro: 'Rota → Outlook tek yönlüdür. Rota görevlerin ana kaynağıdır; Outlook değişiklikleri Rota’ya aktarılmaz.',
    points: ["Outlook'a Ekle yalnızca seçtiğiniz görev için kişisel abonelik açar. Saat seçilmez; Takvim ile aynı termin günü tüm gün ve serbest gösterilir.", 'Outlook bağlantısı etkin, abonelik ve son SMTP gönderimini belirtir. Rota davetin kabul edildiğini, takvimde göründüğünü veya silinmediğini doğrulayamaz.', 'Daveti reddettiyseniz, sildiyseniz veya kaçırdıysanız Outlook davetini yeniden gönder eylemini kullanın.', 'Outlook’ta elle değiştirilen tarih veya başlık sonraki Rota güncellemesiyle değişebilir.', 'Bugün/gelecek terminli görev tamamlanınca iptal edilir; geçmiş kayıt tamamlanma nedeniyle değiştirilmez. Görev yeniden açıldığında etkin bağlantı aynı öğeyi geri getirir. Açıkça kaldırılan abonelik kendiliğinden açılmaz.', 'Her üretilmiş tekrar görevi ayrı takvim öğesidir; Outlook Tasks/To Do bu bağlantının kapsamı dışındadır.']
  },
  ozet: {
    title: 'Ana sayfa',
    intro: 'Seçili çalışma alanının durumunu ve önünüzdeki haftaları gösterir. Proje seçildiğinde yalnızca o proje, portföy seçildiğinde görebildiğiniz bütün projeler hesaba katılır.',
    points: [
      'İşlerim, Ekibim ve Projeler düğmeleri sayfanın kimin işini özetlediğini seçer. Bu bir görünüm tercihidir, yetkinizi değiştirmez.',
      'Zaman şeridi geçen haftadan başlar ve beş hafta sürer. Ekibim görünümünde sütun yüksekliği kişinin aynı gün taşıdığı iş sayısıdır; satırı açınca işler tek tek görünür. Tarihler Gantt’ta düzenlenir.',
      'Açık iş, geciken ve tamamlanan kartlarının üzerine gelince görevler listelenir. KPI zengin listesindeki Tüm görevleri gör, sütun ve kurumsal süzgeçleriyle geniş görev penceresini açar. Penceredeki Filtreleri Temizle yalnızca pencere süzgeçlerini sıfırlar.',
      'Tarih süzgecinde Tüm görev tarihleri planlanan ve gerçekleşen tarihlere, Termin yalnızca termin gününe bakar.',
      'Düzenle ile bileşen ekleyin, sürükleyin, boyunu değiştirin ya da kaldırın; tutamak ok tuşlarıyla da çalışır. Hazır düzenler Sade, Varsayılan ve Ayrıntılı’dır.',
      'Bir bileşenin üzerine gelince tanımı, tablosu ve geniş görünümü açılır. Sığmayan satırların sayısı altta yazar; tıklayınca hepsi listelenir.',
      'Filtreleri Temizle tarih ve kurumsal seçimleri sıfırlar; çalışma alanınız ve görünürlük yetkileriniz korunur.',
      'Bir gösterge beklenmedik görünüyorsa önce üstteki seçili proje bilgisini doğrulayın.'
    ]
  },
  gorev: {
    title: 'Görev oluşturma ve düzenleme',
    intro: 'Üst çubuktaki artı simgesi her sayfada, Liste araç çubuğundaki Yeni görev düğmesi listede kısa bir pencere açar. Yalnızca görev adı zorunludur.',
    points: [
      'Görev adını yazarken @ kişi, # proje, ! öncelik önerir. Seçtiğiniz öneri ilgili alana yazılır ve addan silinir.',
      'Etiket, projenin etiket listesinden seçilir. Yetkiniz varsa listede olmayan bir etiketi aynı yerden ekleyebilirsiniz.',
      'Sade ve Ayrıntılı düğmeleri aynı pencerenin iki görünümüdür. Ayrıntılı bütün alanları açar: durum, planlanan ve gerçekleşen tarihler, iş paketi, ilerleme, kilometre taşı, tekrar ve ilişkiler. Geçiş yaptığınızda yazdıklarınız korunur, gizlenen alanın değeri silinmez.',
      'Pencere, Ayarlar’daki tercihinizle açılır. O an başka bir görünümdeyken Varsayılan yap düğmesi tercihi günceller.',
      'Oluştur ve yenisine geç, arka arkaya görev girerken proje ve görünüm seçiminizi korur.',
      'Kayıtlı bir görevde plan ayrıntıları kapalıysa pencerede tek satırlık özetiyle durur; açıp kapamak veriyi ve tercihinizi değiştirmez.'
    ]
  },
  veri: {
    title: 'Plan · Liste',
    intro: 'Görevlerin ayrıntılı listesidir. Süzme, sıralama, toplu işlem ve düzenleme burada yapılır.',
    points: [
      'Bana atanan, Geciken, Bu hafta, Devam eden ve Yüksek öncelik düğmeleri tek tıkla süzer. İkinci tıklama süzgeci kaldırır.',
      'Sütun başlıklarındaki filtreler birden çok koşulu birlikte kullanabilir. Sütunlar düğmesiyle gereksiz sütunları gizleyin; etkin süzgeci olan sütun gizlenmez.',
      'Geciken görevler Yapılacak veya Devam ediyor süzgecinde gösterilmez.',
      'Başlangıç/Bitiş, gerçekleşen tarih varsa onu gösterir; nötr ✓ bu tarihi belirtir. Sıralama ve süzme görünen tarihi izler.',
      'Alt satırdaki İlk/Önceki/Sonraki/Son ile sayfalar arasında geçin; tarih açıklaması aynı satırdadır.',
      'Göreve tıklayarak tarihleri, etiketi, sorumluları ve ilişkileri düzenleyin.',
      'Devam ediyor eksik gerçekleşen başlangıcı, Tamamlandı eksik bitişi bugünün Rota takvim tarihiyle doldurur. Tamamlanmada ilerleme %100 olur; yalnız ilerlemeyi %100 yapmak görevi kapatmaz.',
      'Gerçek başlangıç görevi başlatır; gerçek bitiş tamamlar. Yeniden açma bitişi temizler, başlangıç ve ilerlemeyi korur. Yapılacak durumuna dönüşte tarihleri temizlemek için onay istenir.',
      'Yalnız kendinize atanmış yetkili göreviniz için Tekrar tanımlayabilirsiniz; oluşumlar üretildikten sonra kural kilitlenir.',
      'Tatil veya hafta sonuna denk gelen plan tarihleri görev ayrıntısında uyarı olarak gösterilir.'
    ]
  },
  talepler: {
    title: 'Talepler',
    intro: 'Tarih değişikliği taleplerini, atama bildirimlerini ve kalıcı karar geçmişini inceleyin.',
    points: ['Gelen kutusu listeyi ve seçili talebi yan yana, Karar tablosu bütün talepleri sütunlarda gösterir. Kararın görevde ve ardıllarda neyi değiştireceği düğmelerden önce yazar.', 'Bekleyenler kararınızı bekleyenleri, Gönderdiklerim kendi taleplerinizi, Geçmiş sonuçlanan kayıtları gösterir.', 'Görev/proje araması, talep eden, durum ve tarih süzgeçleriyle geçmişi daraltın; kayıtlar sayfalar halinde yüklenir.', 'Talebi açarak özgün/önerilen tarihleri ve notları karşılaştırın; yetkiniz varsa kabul veya reddedin.', 'Zil yalnızca son sekiz bildirimi gösterir. Okundu/temizle geçmişi silmez; açık kararlar görünür kalır. Tüm talepleri gör ile bu sayfaya geçin.']
  },
  wbs: {
    title: 'Projeler',
    intro: 'Bütün projelerinizin durumunu gösterir; bir projeye tıklamak onun sayfasını açar.',
    points: [
      'Sütun başlıkları süzer ve sıralar. Düzeni Çizelge, Cetvel ve Odak arasında değiştirebilirsiniz.',
      'Projenin sayfasında Özet sağlığı ve ana dalları, Ekip kişi başına haftalık yükü, Tanım kimlik bilgilerini ve etiketleri taşır.',
      'Yeni proje düğmesiyle kayıt oluşturun; serbest projelerde kod isteğe bağlıdır.',
      'Etiketler görevlerde seçilebilir değerler olarak kullanılır.'
    ]
  },
  yapi: {
    title: 'Plan · Yapı',
    intro: 'Seçili projenin iş dağılım ağacıdır (WBS). Serbest projelerde ağacı siz kurarsınız; kurumsal projelerde ağaç CN43N kaynağından eşitlenir ve buradan değiştirilmez.',
    points: [
      'Serbest projede satırın solundaki tutamakla sürükleyin veya satır menüsünü kullanın. Başka dala taşımadan önce yeni kod ve etkilenen görevler sorulur.',
      'Klavyede Insert alt düğüm ekler, F2 yeniden adlandırır, Alt+Shift+ok tuşları taşır.',
      'Düzey düğmeleri ağacı düzey düzey açar. Odak düzeni seçili düğümün görevlerini yanında gösterir.',
      'Kurumsal projede görevlerinizi mevcut düğümlere bağlayabilirsiniz.',
      'Portföy görünümündeyken önce bir proje seçin.'
    ]
  },
  takvim: {
    title: 'Plan · Takvim',
    intro: 'Bir ayın işlerini tek ekranda gösterir. Hafta sonları ve resmi tatiller çalışma takvimine göre ayrılır.',
    points: ['Termin düzeni işi termin gününde gösterir. Termin yoksa planlanan bitişi kullanır. Plan düzeni çok günlük işi günler boyunca çizer.', 'Gün numarasına veya “+n” yazısına tıklayarak o günün bütün işlerini açın.', 'İşe tıklayarak görev penceresini açın.', 'Ay ve yıl seçerek ya da ok tuşlarıyla dönemler arasında ilerleyin.']
  },
  gantt: {
    title: 'Plan · Gantt',
    intro: 'Zaman çizelgesini, WBS yapısını, sorumluları, bağımlılıkları ve kritik yolu birlikte gösterir.',
    points: ['İlk tıklama görevi seçer, ikincisi görev penceresini açar. Boş alanı basılı tutup sürüklemek çizelgeyi kaydırır.', 'Seçili çubuğun ucunu sürüklemek yalnız plan tarihlerini değiştirir. Kaydet demeden hiçbir şey yazılmaz. Termin ayrı değiştirilir. Termini değiştirme yetkiniz yoksa satır menüsünden talep gönderin.', 'Turuncu kesikli çizgi bugünü, noktalı çizgi termini, kırmızı çizgi gecikmeyi gösterir. Elmas, kilometre taşıdır; çubuğun altındaki koyu çizgi kritik yoldur.', 'Görünüm panelinden gruplama, sütun, çizgi ve tarih aralığı seçin; işaretlerin anlamı da oradadır.', 'Eklediğiniz her sütun başlığından süzülür ve sıralanır.', 'Uzun projelerde Yıl ve Ay ölçeğini kullanın, Açık ile biten işleri gizleyin. Çubuk ekran dışındaysa satırın kenarındaki tarih sizi oraya götürür.', 'FS, SS, FF ve SF ilişkileri ile pozitif gecikme (lag) veya negatif öne çekme (lead) görev penceresinde tanımlanır.']
  },
  kanban: {
    title: 'Plan · Kanban',
    intro: 'İşlerin hangi aşamada biriktiğini gösterir.',
    points: ['Kartı sürükleyerek veya kart menüsünden durumunu değiştirin. Yapılacak’a dönen işin gerçekleşen tarihleri silinir, ilerlemesi %0 olur.', 'Akış düzeni Yapılacak işleri Planlandı, Öncül bekliyor ve Hazır olarak ayırır. Bu sütunlar tarih ve öncüllerden hesaplanır.', 'Akış düzenindeki Görünüm düğmesinden kulvar, kişi başına iş sınırı ve açık sütunları seçin.', 'Görev, proje, sorumlu veya etiket arayın; Direktörlük → Müdürlük → Birim süzgeçleriyle daraltın.', 'Liste ve Kanban aynı kurumsal seçimi paylaşır; Filtreleri temizle seçimi sıfırlar.']
  },
  rapor: {
    title: 'Raporlar',
    intro: 'Çözümleme, seçtiğiniz bileşenlerle dönemin gidişatını; Görev Hareketleri kimin neyi ne zaman değiştirdiğini gösterir. Yalnızca görme yetkiniz olan görevler hesaba katılır.',
    points: [
      'Genel, Teslim, Risk ve Projeler hazır sayfalardır. Düzenle ile bileşen ekleyin, sürükleyin, boyunu değiştirin ya da kaldırın; düzen sayfa başına saklanır.',
      'Dönem ve kurumsal süzgeç bütün bileşenlere birlikte uygulanır. Dönemi değiştirmeden önce başlığın altındaki kapsam satırına bakın.',
      'Uzun çizgi (—), değerin hesaplanamadığını gösterir; sıfır demek değildir. Hesaba girmeyen görevlerin sayısı aynı yerde yazar.',
      'Çevrim süresi gerçekleşen başlangıçtan gerçekleşen bitişe geçen takvim günüdür. İki tarihi de girilmemiş iş ortalamaya katılmaz.',
      'Grafiğin üzerine gelin ya da ok tuşlarını kullanın; değerler okunur. Kartın sağ üstündeki tablo düğmesi aynı veriyi sütunlarıyla açar.',
      'Görev Hareketleri Bugün ile açılır. Dönem, kapsam, kişi, proje ve hareket türü sunucuda süzülür; saatler Türkiye saatidir.',
      'Hareketteki görev adına tıklayınca o görevin son bir yıldaki geçmişi ve terminin nasıl değiştiği açılır. Silinen görev o günkü adıyla kalır.',
      'Her değişikliği ayrı satırda görmek için Ayarlar · Düzen bölümünden Defter’i seçin.',
      'Dışa Aktar menüsünden seçili proje veya portföy için biçimlendirilmiş Excel raporu ve CSV alın.'
    ]
  },
  [EXECUTIVE_REPORT_VIEW]: {
    title: 'Yönetici Raporu',
    intro: 'Yetkili kayıtlardan kurumsal bir belge hazırlar. Bilgin taslağı yazar; belgeyi siz düzenler, inceler ve onaylarsınız.',
    points: [
      'Yapılandır’da dönemi, kapsamı ve bölümleri seçin. Ortadaki belge seçimlerinizi anında gösterir.',
      'Oluştur’da belge gerçekleşen adımlarla büyür. Üretim sürerken başka sayfalarda çalışabilirsiniz; menüdeki Yönetici Raporu işareti sürdüğünü gösterir.',
      'Düzenle’de metin, bileşen ve kaynaklar aynı belge üzerindedir. Gösterge kartları, tablolar ve kaynak notu Rota verisinden gelir; elle değiştirilmez.',
      'Sağ paneldeki Kanıt sekmesi, seçili bölümün dayandığı kayıtları gösterir.',
      'İncele aşamasında her bölümü okuyup işaretleyin. İçeriği değişen bölüm yeniden inceleme ister.',
      'İndirme yalnızca onaydan sonra açılır. Yetki ya da veri değişmişse belge yeniden oluşturulur.',
      'Taslak geçici olarak en çok 60 dakika saklanır; ek kaynak oturumu daha erken sona ererse taslağın süresi de kısalır. Kalan süre üst satırda yazar.'
    ]
  },
  kisi: {
    title: 'Ekip',
    intro: 'Ekip üyelerinin görev dağılımını ve iş yükünü incelemek için kullanılır. Veritabanı entegrasyonunda kişi adıyla birlikte çalışan numarası da saklanabilir.',
    points: ['Yük haritası önümüzdeki sekiz haftayı kişi kişi gösterir; bir kare, o haftanın en dolu günündeki açık iş sayısıdır.', 'Kişi masası seçtiğiniz kişinin işlerini, Zengin tablo bütün kişileri süzülebilir sütunlarla açar.', 'Proje çalışma alanında yalnızca ilgili kişiler ve görevler gösterilir.', 'Yetkiniz olan görevlerde sorumluyu buradan ya da görev penceresinden değiştirin.']
  },
  ayarlar: {
    title: 'Ayarlar',
    intro: 'Tema, vurgu rengi, yoğunluk, yazı boyutu ve açılış tercihlerini yönetir. Tercihler bu tarayıcıda saklanır ve proje seçiminden bağımsızdır.',
    points: [
      'Düzen; ana sayfa ve rapor bileşenlerinin, görev penceresinin ve öteki sayfaların yerleşimini seçer. Bilgi ve yetki aynı kalır.',
      'Ana sayfa odağı açılışta İşlerim, Ekibim ya da Projeler görünümünü getirir.',
      'Günün özeti, geciken, bugün teslim edilecek ya da kararınızı bekleyen bir iş varsa günün ilk açılışında gösterilir. Buradan kapatabilirsiniz.',
      'Görev penceresi görünümü, yeni görevin Sade mi Ayrıntılı mı açılacağını belirler. Ayrıntılı bütün alanları açar; Sade görünüm alanı gizler, verisini silmez.',
      'Yazı boyutunu büyüttüğünüzde kenar çubuğu alt alanı görünür kalır.',
      'Animasyonlar kapalıyken ya da işletim sisteminizde hareketi azalt seçiliyken grafik ve arayüz geçişleri çalışmaz; yükleme göstergesi durum bildirimi olarak kalır.'
    ]
  }
};

function Flow({ steps }) {
  return (
    <div className="help-flow" aria-label="İş akışı">
      {steps.map((step, index) => (
        <div className="help-flow-part" key={step.title}>
          <div className="help-flow-step">
            <span>{index + 1}</span>
            <div><strong>{step.title}</strong><small>{step.text}</small></div>
          </div>
          {index < steps.length - 1 && <div className="help-flow-arrow">→</div>}
        </div>
      ))}
    </div>
  );
}

function Summary({ onOpenWelcome }) {
  return (
    <div className="help-content-grid">
      <section className="help-hero-card">
        <h2>MERGEN Rota’ya başlangıç</h2>
        <p>Görev yazmak için proje planı bilmeniz gerekmez. Görevi ekleyin; tarihleri, iş dağılım ağacını ve ilişkileri ihtiyaç duydukça tamamlayın.</p>
        <button type="button" id="rehber-karsilama" className="btn" onClick={onOpenWelcome}><Icons.Play size={14} aria-hidden="true" /> Karşılama adımlarını aç</button>
      </section>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Bir işin yolu</h3></div>
        <Flow steps={[
          { title: 'Görevi yazın', text: 'Üst çubuktaki artı simgesiyle adını, projesini ve terminini girin.' },
          { title: 'Sorumluyu seçin', text: 'Ad veya personel numarasıyla bir ya da daha çok kişi ekleyin.' },
          { title: 'Planı ayrıntılandırın', text: 'Gerekirse planlanan tarihleri, WBS düğümünü ve ilişkileri tamamlayın.' },
          { title: 'İzleyin', text: 'Ana sayfada, Liste, Gantt, Kanban ve Takvim’de aynı kaydı takip edin.' }
        ]} />
      </section>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Daha az alanla çalışın</h3></div>
        <div className="help-checks">
          <div><span>1</span><p><strong>Ayarlar</strong> sayfasında görev penceresi görünümünü <strong>Sade</strong> seçin; yeni görev yalnızca temel alanlarla açılır.</p></div>
          <div><span>2</span><p>Plan · Liste sayfasındaki <strong>Sütunlar</strong> düğmesiyle kullanmadığınız sütunları gizleyin.</p></div>
          <div><span>3</span><p>Ana sayfayı <strong>İşlerim</strong> görünümünde tutun; yalnızca size atanan işler gösterilir.</p></div>
        </div>
      </section>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Kısayollar</h3></div>
        <dl className="help-keys">
          <div><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Sayfa, görev ve komut arama</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Açık paneli ya da pencereyi kapatma</dd></div>
          <div><dt><kbd>@</kbd> <kbd>#</kbd> <kbd>!</kbd></dt><dd>Görev adında kişi, proje ve öncelik seçme</dd></div>
        </dl>
      </section>
    </div>
  );
}

export function HelpView({ access, onOpenWelcome }) {
  const [section, setSection] = useState('summary');
  const tabRefs = useRef(new Map());
  const focusedTab = useRef(null);
  // Yetki isteyen sayfanın konusu, gezinmede olduğu gibi yalnızca onu açabilene gösterilir.
  const sections = SECTIONS.filter((item) => canOpenView(item.id, access));
  const activeSection = sections.some((item) => item.id === section) ? section : 'summary';
  const page = CONTENT[activeSection];
  useEffect(() => {
    if (activeSection === section) return;
    if (focusedTab.current === section && document.activeElement === document.body) tabRefs.current.get(activeSection)?.focus();
    setSection(activeSection);
  }, [activeSection, section]);

  // Gezinen sekme durağı, OK TUŞLARIYLA birlikte anlam taşır. Yalnızca
  // `tabIndex={-1}` eklemek, seçili olmayan bölümleri klavyeyle tümüyle
  // ulaşılamaz yapardı: eskiden her düğme sekme sırasındaydı, dolayısıyla bu
  // tek başına bir gerileme olurdu. WAI-ARIA sekme kalıbı odağı ok, Home ve
  // End tuşlarıyla taşır.
  const focusSection = (id) => {
    setSection(id);
    // Odak, seçim durumu çizildikten sonra taşınır.
    requestAnimationFrame(() => tabRefs.current.get(id)?.focus());
  };

  const onTabKeyDown = (event) => {
    const ids = sections.map((item) => item.id);
    const current = ids.indexOf(activeSection);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusSection(ids[(current + 1) % ids.length]);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusSection(ids[(current - 1 + ids.length) % ids.length]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusSection(ids[0]);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusSection(ids[ids.length - 1]);
    }
  };

  return (
    <div className="help-shell">
      {/* `role="tablist"` çocuklardan sekme anlamı bekler. Çocuklar düz düğme
          kaldığında ekran okuyucu "sekme içermeyen bir sekme listesi" duyuruyor
          ve seçili bölüm hiç bildirilmiyordu. */}
      <div className="seg help-page-switch" role="tablist" aria-label="Kullanım rehberi bölümleri">
        {sections.map((item) => {
          const Icon = Icons[item.icon];
          const selected = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`help-tab-${item.id}`}
              ref={(element) => {
                if (element) tabRefs.current.set(item.id, element);
                else tabRefs.current.delete(item.id);
              }}
              aria-selected={selected}
              aria-controls="help-tabpanel"
              tabIndex={selected ? 0 : -1}
              className={selected ? 'active' : ''}
              onFocus={() => { focusedTab.current = item.id; }}
              onBlur={(event) => { if (event.relatedTarget) focusedTab.current = null; }}
              onKeyDown={onTabKeyDown}
              onClick={() => setSection(item.id)}
            >
              <Icon size={13} /> {item.label}
            </button>
          );
        })}
      </div>
      <div id="help-tabpanel" role="tabpanel" aria-labelledby={`help-tab-${activeSection}`}>
        {activeSection === 'summary' ? <Summary onOpenWelcome={onOpenWelcome} /> : (
          <div className="help-content-grid">
            <section className="help-hero-card">
              <h2>{page.title}</h2>
              <p>{page.intro}</p>
            </section>
            <section className="card help-section-card">
              <div className="band-head"><h3 className="band-title">Nasıl kullanılır?</h3></div>
              <div className="help-checks">
                {page.points.map((point, index) => <div key={point}><span>{index + 1}</span><p>{point}</p></div>)}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
