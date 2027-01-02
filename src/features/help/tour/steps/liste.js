/** Liste sayfasının turu. */
const chapters = [
  {
    title: 'Tablo',
    steps: [
      {
        id: 'gorunumler', name: 'Beş görünüm', anchor: 'plan', title: 'Aynı görevler, beş görünüm',
        text: 'Liste, Gantt, Kanban, Takvim ve Yapı aynı kayıtları gösterir. Birinde yaptığınız değişiklik ötekilerde de görünür.',
        marks: [{ at: 'plan.gorunum:veri', y: .9, label: 'Buradasınız' }, { at: 'plan.ongoru', y: .9, label: 'Önünüzdeki haftaların öngörüsü' }]
      },
      {
        id: 'satir', name: 'Görev satırı', anchor: 'liste.satir', title: 'Her satır bir görev',
        text: 'Satıra basınca görev penceresi açılır. Tarihin yanındaki onay işareti o tarihin gerçekleştiğini, işaretsiz tarih planı anlatır.',
        marks: [{ at: 'liste.satir > satir.ad', x: .3, y: .95, label: 'Görevi açar' }, { at: 'liste.satir > satir.durum', x: .4, y: .84, label: 'Durum' }, { at: 'liste.satir > satir.termin', y: .84, label: 'Termin: geçtiyse kırmızı' }]
      }
    ]
  },
  {
    title: 'Süzme',
    steps: [
      {
        id: 'ara', name: 'Arama ve hızlı süzgeç', anchor: 'liste.ara', lit: ['liste.ara', 'liste.hizli', 'liste.sayi'], demo: 'suz', title: 'Aradığınızı daraltın',
        text: 'Arama görev, proje, sorumlu ve etikette çalışır. Hızlı süzgecin yanındaki sayı, tek başına kaç görev göstereceğini önceden söyler.',
        marks: [{ at: 'liste.ara', x: .8, label: 'Yazdıkça süzer' }, { at: 'liste.hizli > hizli:overdue', y: .95, label: 'Tek basışta süzer, yeniden basınca kaldırır' }, { at: 'liste.sayi', y: 1, label: 'Görünen ve toplam görev' }]
      },
      {
        id: 'kurum', name: 'Kurumsal süzgeç', anchor: 'kurum', open: ['kurum > secim'], lit: ['kurum', 'secim.panel'], title: 'Direktörlükten birime inin',
        invite: 'Direktörlük listesini açın',
        text: 'Direktörlük seçince müdürlük, müdürlük seçince birim listesi daralır. Uzun listede adı yazmanız yeter.',
        marks: [{ at: 'secim.ara', x: .85, label: 'Listede arama' }, { at: 'secim.liste', x: .01, y: .3, label: 'Seçenekler' }]
      },
      {
        id: 'kurum-dar', name: 'Kurumsal süzgeç', anchor: 'kurum.ac', open: ['kurum.ac'], lit: ['kurum.ac', 'kurum'], title: 'Direktörlükten birime inin',
        invite: 'Kurumsal filtreyi açın',
        text: 'Direktörlük seçince müdürlük, müdürlük seçince birim listesi daralır. Seçili süzgeç sayısı düğmenin üstünde yazar.',
        marks: [{ at: 'kurum.ac', label: 'Seçili süzgeç sayısı burada yazar' }]
      },
      {
        id: 'sutun-suz', name: 'Sütun süzgeci', anchor: 'liste.tablo > sutun:status', open: ['liste.tablo > sutun:status > sutun.suz'], lit: ['liste.tablo > sutun:status', 'suzgec'], demo: 'suz', title: 'Her sütunun kendi süzgeci var',
        invite: 'Durum sütunundaki huniye basın',
        text: 'Değerleri işaretleyip **Uygula**’ya basın. Süzgeç açıkken huni renkli kalır; **Temizle** yalnızca bu sütunu bırakır.',
        marks: [{ at: 'liste.tablo > sutun:status > sutun.suz', y: .1, label: 'Huni süzgeci açar' }, { at: 'suzgec.secenek', x: .97, y: .3, label: 'Birden çok değer seçilir' }, { at: 'suzgec.uygula', y: .98, label: 'Süzgeci uygular' }]
      },
      {
        id: 'tarih-suz', name: 'Tarih süzgeci', anchor: 'liste.tablo > sutun:targetFinish', open: ['liste.tablo > sutun:targetFinish > sutun.suz'], lit: ['liste.tablo > sutun:targetFinish', 'suzgec'], title: 'Tarihi aralıkla süzün',
        invite: 'Termin sütunundaki huniye basın',
        text: '**Hızlı** bölümünde bu hafta, bu ay gibi hazır aralıklar durur. Önce, Sonra ve Arası için tarihi siz seçersiniz.',
        marks: [{ at: 'suzgec.tarih', x: .01, label: 'Dört süzme biçimi' }, { at: 'suzgec.hazir', x: .01, label: 'Hazır aralıklar' }]
      }
    ]
  },
  {
    title: 'Sütunlar',
    steps: [
      {
        id: 'sirala', name: 'Sıralama', anchor: 'liste.tablo > sutun:priority', lit: ['liste.tablo > sutun:sorumlu', 'liste.tablo > sutun:progress'], demo: 'sirala', title: 'Ada basınca sıralanır',
        text: 'Sütunun adı satırları sıralar; yeniden basınca yön döner. Ok, sıralamanın hangi sütunda ve hangi yönde olduğunu gösterir.',
        marks: [{ at: 'liste.tablo > sutun:priority > sutun.sirala', y: .1, label: 'Ad: sıralar' }, { at: 'liste.tablo > sutun:priority > sutun.suz', y: .95, label: 'Huni: süzer' }]
      },
      {
        id: 'sutunlar', name: 'Sütunlar', anchor: 'liste.sutunlar', open: ['liste.sutunlar'], lit: ['liste.sutunlar', 'sutunlar'], demo: 'sutun', title: 'Tabloyu kendinize göre kurun',
        invite: 'Sütunlar düğmesine basın',
        text: 'Kullanmadığınız sütunun işaretini kaldırın, sırasını değiştirin. Yalnızca sizin görünümünüz değişir; göreve ve dışa aktarıma dokunmaz.',
        marks: [{ at: 'sutunlar.satir:keyword', x: .18, label: 'İşareti kaldırınca sütun gizlenir' }, { at: 'sutunlar.satir:status', x: .92, label: 'Sütunu taşır' }]
      }
    ]
  },
  {
    title: 'Toplu işlem',
    steps: [
      {
        id: 'sec', name: 'Toplu işlem', anchor: 'liste.satir > satir.sec', open: ['liste.satir > satir.sec'], lit: ['toplu', 'liste.satir'], demo: 'sec', title: 'Birden çok görevi birlikte işleyin',
        invite: 'İlk satırı işaretleyin',
        text: 'Satır seçince işlem şeridi açılır: hatırlatma, Outlook ve silme. Yetkiniz olmayan işlem kapalı durur; silmeden önce onay istenir.',
        marks: [{ at: 'liste.satir > satir.sec', label: 'Satırı seçer' }, { at: 'toplu.sil', y: .1, label: 'Silmeden önce onay ister' }, { at: 'toplu.temizle', y: .1, label: 'Seçimi bırakır' }]
      }
    ]
  }
];

export default chapters;
