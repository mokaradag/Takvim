'use client';
import { useRef, useState } from 'react';
import { Icons } from '../../components/icons';

const SECTIONS = [
  { id: 'summary', label: 'Başlangıç', icon: 'Dashboard' },
  { id: 'modes', label: 'Çalışma Kipleri', icon: 'Sparkle' },
  { id: 'ozet', label: 'Özet', icon: 'Dashboard' },
  { id: 'veri', label: 'Görevler', icon: 'Table' },
  { id: 'talepler', label: 'Talepler', icon: 'Bell' },
  { id: 'wbs', label: 'Proje Yapısı', icon: 'Layers' },
  { id: 'takvim', label: 'Takvim', icon: 'Calendar' },
  { id: 'outlook', label: 'Outlook', icon: 'Mail' },
  { id: 'gantt', label: 'Gantt', icon: 'Gantt' },
  { id: 'kanban', label: 'Kanban', icon: 'Kanban' },
  { id: 'rapor', label: 'Raporlar', icon: 'Chart' },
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
    title: 'Özet',
    intro: 'Seçili çalışma alanının genel durumunu tek bakışta izlemek için kullanılır. Proje seçildiğinde göstergeler yalnızca o projeyi, portföy seçildiğinde tüm projeleri temel alır. Özet, Temel Kipin de açılış sayfasıdır.',
    points: ['Filtreleri Temizle tarih ve kurumsal seçimleri sıfırlar; çalışma alanınız ve görünürlük yetkileriniz korunur.', 'Görev, gecikme ve ilerleme göstergelerini izleyin.', 'KPI zengin listesindeki Tüm görevleri gör, sütun ve kurumsal süzgeçleriyle geniş görev penceresini açar. Penceredeki Filtreleri Temizle yalnızca pencere süzgeçlerini sıfırlar. Projeler ve Portföy sağlığı sayfalanır; iş yükü ve yaklaşan teslimlerde 5/10/20/50 sonuç seçilebilir. Görev panelinden dönünce liste durumunuz korunur.', 'Temel Kipte aralık seçimi Termin aralığıdır ve yalnızca Termin gününü okur; KPI penceresi Proje, Görev, Kısa açıklama, Sorumlular, Öncelik, Durum ve Termin sütunlarını gösterir. Plan bütünlüğü ve bağımlılık kartları Kapsamlı Kiptedir.', 'Temel Kipteki + Yeni Görev düğmesi Takvim sayfasındaki Hızlı Görev Tanımı sekmesini açar.', 'Grafiklerdeki eğilimleri ayrıntılı sayfalara geçmeden önce kontrol edin.', 'Bir gösterge beklenmedik görünüyorsa önce üstteki seçili proje bilgisini doğrulayın.']
  },
  veri: {
    title: 'Görevler',
    intro: 'Görevlerin ayrıntılı listesidir. Yeni görev oluşturma, filtreleme, sıralama ve görev ayrıntılarını düzenleme işlemleri burada yapılır.',
    points: ['Yeni görev düğmesi seçili proje altında yeni kayıt oluşturur.', 'Geciken görevler Yapılacak veya Devam ediyor süzgecinde gösterilmez.', 'Kapsamlı Kipte Başlangıç/Bitiş, gerçekleşen tarih varsa onu gösterir; nötr ✓ bu tarihi belirtir. Sıralama ve süzme görünen tarihi izler.', 'Alt satırdaki İlk/Önceki/Sonraki/Son ile sayfalar arasında geçin; tarih açıklaması aynı satırdadır.', 'Sütun başlıklarındaki filtreler birden çok koşulu birlikte kullanabilir.', 'Göreve tıklayarak tarihleri, etiketi, sorumluları ve ilişkileri düzenleyin.', 'Devam ediyor eksik gerçekleşen başlangıcı, Tamamlandı eksik bitişi bugünün Rota takvim tarihiyle doldurur. Tamamlanmada ilerleme %100 olur; yalnız ilerlemeyi %100 yapmak görevi kapatmaz.', 'Gerçek başlangıç görevi başlatır; gerçek bitiş tamamlar. Yeniden açma bitişi temizler, başlangıç ve ilerlemeyi korur. Yapılacak durumuna dönüşte tarihleri temizlemek için onay istenir.', 'Kapsamlı Kipte yalnız kendinize atanmış yetkili göreviniz için Tekrar tanımlayabilirsiniz; oluşumlar üretildikten sonra kural kilitlenir.', 'Tatil veya hafta sonuna denk gelen plan tarihleri görev ayrıntısında uyarı olarak gösterilir.']
  },
  talepler: {
    title: 'Talepler',
    intro: 'Her iki kipte tarih değişikliği taleplerini ve kalıcı karar geçmişini inceleyin.',
    points: ['Bekleyenler kararınızı bekleyenleri, Gönderdiklerim kendi taleplerinizi, Geçmiş sonuçlanan kayıtları gösterir.', 'Görev/proje araması, talep eden, durum ve tarih süzgeçleriyle geçmişi daraltın; kayıtlar sayfalar halinde yüklenir.', 'Talebi açarak özgün/önerilen tarihleri ve notları karşılaştırın; yetkiniz varsa kabul veya reddedin.', 'Zil yalnızca son sekiz bildirimi gösterir. Okundu/temizle geçmişi silmez; açık kararlar görünür kalır. Tüm talepleri gör ile bu sayfaya geçin.']
  },
  wbs: {
    title: 'Proje Yapısı',
    intro: 'Projelerin oluşturulduğu, temel bilgilerinin ve kullanılabilir etiketlerin yönetildiği, iş dağılım ağacının düzenlendiği ana tanım alanıdır.',
    points: ['Yeni Proje ile proje kaydı oluşturun; proje kodu kurumsal projelerde kullanılabilir, serbest projelerde isteğe bağlıdır.', 'Proje Tanımı bölümünde kod, ad, sorumlu, veri tarihi, renk ve etiketleri yönetin.', 'Etiketler görevlerde seçilebilir değerler olarak kullanılır.', 'İş Dağılım Ağacı sekmesinde WBS düğümlerini ekleyin, yeniden adlandırın ve hiyerarşiyi düzenleyin.']
  },
  takvim: {
    title: 'Takvim',
    intro: 'Görevleri aylık takvim üzerinde görsel olarak izlemek için kullanılır. Temel Kipte Takvim varsayılan sekmedir; Hızlı Görev Tanımı ayrı bir sekmede açılır. Hafta sonları ve resmi tatiller çalışma takvimine göre ayırt edilir.',
    points: ['Temel Kipte önce Takvim görünür; yeni kayıt için Hızlı Görev Tanımı sekmesine geçin.', 'Sorumluları ad veya personel numarasıyla arayın ve bir ya da daha çok kişiyi seçin.', 'Ay ve yıl seçerek dönemler arasında ilerleyin.', 'Görev kartına tıklayarak ayrıntı panelini açın.', 'Planlama yaparken çalışma günü dışı uyarılarını dikkate alın.']
  },
  gantt: {
    title: 'Gantt',
    intro: 'Yalnızca Kapsamlı Kipte sunulur. Zaman çizelgesini, WBS yapısını, sorumluları, bağımlılıkları ve kritik yolu birlikte incelemek için kullanılır.',
    points: ['Tarih aralığını elle seçebilir veya Otomatik seçeneğiyle görevlerin kapsadığı döneme dönebilirsiniz.', 'Proje görünümünde WBS ile Sorumlu / Kritik Yol görünümleri arasında geçiş yapın.', 'FS, SS, FF ve SF ilişkileri ile pozitif gecikme (lag) veya negatif öne çekme (lead) tanımlanabilir.', 'Görev ipuçlarında sorumluların fotoğraf ve adlarını, Sorumluya göre görünümünde grup avatarlarını izleyin.', 'Gantt içeriği kendi alanında yatay ve dikey kaydırılır; sayfanın bütünü gereksiz yere kaymaz.']
  },
  kanban: {
    title: 'Kanban',
    intro: 'Görevlerin durum bazlı akışını izlemek ve işin hangi aşamada biriktiğini görmek için kullanılır.',
    points: ['Görev, proje, sorumlu veya etiket arayın; Direktörlük → Müdürlük → Birim süzgeçleriyle daraltın.', 'Görevler ve Kanban aynı kurumsal seçimi paylaşır; Filtreleri temizle seçimi sıfırlar.', 'Görevleri durum kolonlarında izleyin.', 'Kartlara tıklayarak görev ayrıntılarını açın.', 'Proje seçimi değiştiğinde pano otomatik olarak seçili projenin görevlerine geçer.']
  },
  rapor: {
    title: 'Raporlar',
    intro: 'Performans ve Görev Hareketleri sekmelerinde raporları ve kalıcı görev değişikliklerini inceleyin.',
    points: ['Filtreleri Temizle etkin sekmenin filtrelerini varsayılana döndürür; hareketlerde bağımlı seçimler ve sayfa da sıfırlanır.', 'Performans mevcut metrikleri ve görev tarih aralığını korur.', 'Görev Hareketleri, Bugün ve uygun kullanıcıda Ekibim ile açılır; güncelleyen kişi denetim kaydından alınır.', 'Kişi, proje, hareket türü, tarih ve kurumsal yol filtreleri yalnızca yetkili görevleri daraltır; Türkiye saati kullanılır.', 'Bir kaydetmedeki alan değişiklikleri birlikte gösterilir. Görev adına tıklayarak ayrıntıları açın; silinen görevler tarihsel adlarıyla kalır.', 'Grafikler sayfa açıldığında ve veri değiştiğinde hareketli olarak görünür.', 'Gösterge açıklamaları için bilgi simgelerini kullanın.', 'Dışa Aktar menüsünden seçili proje veya portföy için biçimlendirilmiş Excel raporu ve CSV alın.']
  },
  kisi: {
    title: 'Ekip',
    intro: 'Ekip üyelerinin görev dağılımını ve iş yükünü incelemek için kullanılır. Veritabanı entegrasyonunda kişi adıyla birlikte çalışan numarası da saklanabilir.',
    points: ['Proje çalışma alanında yalnızca ilgili kişiler ve görevler gösterilir.', 'İş yükü dengesini raporlarla birlikte değerlendirin.', 'Görev sorumlularını görev ayrıntı panelinden güncelleyin.']
  },
  ayarlar: {
    title: 'Ayarlar',
    intro: 'Temel / Kapsamlı Kip seçimi ile tema, vurgu rengi, yoğunluk, yazı boyutu ve hareket tercihlerini yönetir. Bu sayfa proje seçiminden bağımsızdır.',
    points: ['Çalışma Kipi kartlarından Temel veya Kapsamlı Kipi seçin.', 'Kip değiştirmek veriyi dönüştürmez veya silmez; aynı kayıtlar kullanılmaya devam eder.', 'Yazı boyutunu büyüttüğünüzde kenar çubuğu alt alanı görünür kalır.', 'Hareketi azalt seçeneği açıkken grafik ve arayüz animasyonları sınırlandırılır; açılıştaki yıldızlar ve yükleme çubuğu durum geri bildirimi olarak çalışmaya devam eder.']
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

function ModeGuide() {
  return (
    <div className="help-content-grid">
      <section className="help-hero-card">
        <div className="help-kicker">İki deneyim · tek veri altyapısı</div>
        <h2>İhtiyacınıza göre başlayın, istediğiniz zaman derinleşin</h2>
        <p>Temel Kip ve Kapsamlı Kip ayrı uygulamalar değildir. İkisi de aynı proje, görev ve kişi kayıtlarını kullanır. Temel Kipte girilen bir kayıt daha sonra Kapsamlı Kipte WBS, plan tarihleri, iş gücü, ilişkiler ve diğer alanlarla zenginleştirilebilir.</p>
      </section>
      <div className="help-mode-grid">
        <section className="card help-mode-card simple">
          <div className="help-mode-card-head band-head"><Icons.Calendar size={20} /><div><small>Hızlı takip</small><h3>Temel Kip</h3></div></div>
          <p className="muted">Özet, Görevler, Takvim ve Talepler ile çalışın. Ara veya komut çalıştır… ve Ctrl/Cmd+K kullanılabilir; Gantt Kapsamlı Kiptedir.</p>
          <Flow steps={[
            { title: 'Özeti gör', text: 'Temel Kip Özet sayfasıyla açılır; durum, gecikme ve ekip yükü buradadır.' },
            { title: 'Hızlı tanıma geç', text: '+ Yeni Görev ile Hızlı Görev Tanımı sekmesini açın.' },
            { title: 'Sorumluyu ara', text: 'Ad veya personel numarasıyla bir ya da daha çok kişi seçin.' },
            { title: 'Termini ver', text: 'Termin tarihini belirleyip Takvime ekleyin.' }
          ]} />
        </section>
        <section className="card help-mode-card advanced">
          <div className="help-mode-card-head band-head"><Icons.Gantt size={20} /><div><small>Tam görev yönetimi</small><h3>Kapsamlı Kip</h3></div></div>
          <Flow steps={[
            { title: 'Projeyi yapılandır', text: 'Kod, tanımlar, etiket ve WBS yapısını yönetin.' },
            { title: 'Planı ayrıntılandır', text: 'Tarih, süre, iş gücü ve sorumluları tamamlayın.' },
            { title: 'İlişkileri kur', text: 'FS/SS/FF/SF ile lead/lag değerlerini tanımlayın.' },
            { title: 'İzle ve raporla', text: 'Gantt, Kanban, Takvim ve raporlarla yönetin.' }
          ]} />
        </section>
      </div>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Kipler arasında geçiş</h3></div>
        <div className="help-checks">
          <div><span>1</span><p><strong>Ayarlar</strong> sayfasını açın.</p></div>
          <div><span>2</span><p>Üstteki çalışma kipi kartlarından istediğiniz kipi seçin.</p></div>
          <div><span>3</span><p>Temel Kip seçildiğinde uygulama Özet sayfasıyla açılan sade görünüme geçer; Kapsamlı Kip seçildiğinde tüm görev yönetimi sayfaları yeniden açılır.</p></div>
        </div>
      </section>
    </div>
  );
}

function Summary() {
  return (
    <div className="help-content-grid">
      <section className="help-hero-card">
        <div className="help-kicker">MERGEN Rota · Sürüm 1.0</div>
        <h2>İki çalışma biçimiyle hızlı başlangıç</h2>
        <p>Yalnızca proje, görev, kısa açıklama, sorumlu ve termin takibi gerekiyorsa Temel Kipi; WBS, bağımlılık, kritik yol, Kanban ve raporlama gerekiyorsa Kapsamlı Kipi kullanın. Ayarlar sayfasından iki kip arasında veri kaybı olmadan geçiş yapabilirsiniz.</p>
      </section>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Temel Kip akışı</h3></div>
        <Flow steps={[
          { title: 'Özet', text: 'Temel Kip Özet sayfasıyla başlar; durum, gecikme ve ekip yükü buradadır.' },
          { title: 'Hızlı Görev Tanımı', text: '+ Yeni Görev düğmesiyle Takvim sayfasındaki sekmeye geçin.' },
          { title: 'Proje ve görev', text: 'Projeyi belirleyip görevi ve kısa açıklamayı yazın.' },
          { title: 'Sorumlu', text: 'Ad veya personel numarasıyla kişileri arayıp seçin.' },
          { title: 'Termin', text: 'Termin tarihini girip kaydı Takvime ekleyin.' }
        ]} />
      </section>
      <section className="card help-section-card">
        <div className="band-head"><h3 className="band-title">Kapsamlı Kip akışı</h3></div>
        <Flow steps={[
          { title: 'Proje oluştur', text: 'Proje Yapısı sayfasında kod ve temel bilgileri girin.' },
          { title: 'Etiket ve WBS', text: 'Etiketleri tanımlayın, iş dağılım ağacını kurun.' },
          { title: 'Görevleri girin', text: 'Tarih, sorumlu ve etiket bilgilerini tamamlayın.' },
          { title: 'İlişkileri kurun', text: 'FS/SS/FF/SF ve lead/lag değerlerini tanımlayın.' },
          { title: 'Planı izleyin', text: 'Gantt, Takvim ve Raporlar içindeki Performans ve Görev Hareketleri ile kontrol edin.' }
        ]} />
      </section>
      <section className="help-tip-grid">
        <div><Icons.Sparkle size={18} /><strong>Tek veri altyapısı</strong><span>Temel Kip kayıtları Kapsamlı Kipte yeniden kullanılabilir ve zenginleştirilebilir.</span></div>
        <div><Icons.Calendar size={18} /><strong>Hızlı takip</strong><span>Takvim varsayılan görünüm, hızlı görev tanımı ise aynı sayfadaki ayrı sekmedir.</span></div>
        <div><Icons.Gantt size={18} /><strong>Derinleşen plan</strong><span>Gerektiğinde WBS, bağımlılık ve kritik yol araçlarına geçin.</span></div>
      </section>
    </div>
  );
}

export function HelpView() {
  const [section, setSection] = useState('summary');
  const page = CONTENT[section];
  const tabRefs = useRef(new Map());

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
    const ids = SECTIONS.map((item) => item.id);
    const current = ids.indexOf(section);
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
      <div className="help-page-switch" role="tablist" aria-label="Kullanım rehberi bölümleri">
        {SECTIONS.map((item) => {
          const Icon = Icons[item.icon];
          const selected = section === item.id;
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
              onKeyDown={onTabKeyDown}
              onClick={() => setSection(item.id)}
            >
              <Icon size={13} /> {item.label}
            </button>
          );
        })}
      </div>
      <div id="help-tabpanel" role="tabpanel" aria-labelledby={`help-tab-${section}`}>
        {section === 'summary' ? <Summary /> : section === 'modes' ? <ModeGuide /> : (
          <div className="help-content-grid">
            <section className="help-hero-card">
              <div className="help-kicker">Sayfa rehberi</div>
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
