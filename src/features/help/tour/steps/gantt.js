/** Gantt sayfasının turu. */
export const chapters = [
  {
    title: 'Çizelgeyi okuma',
    steps: [
      {
        id: 'cubuk', anchor: 'gantt.cubuk', lit: ['gantt.cizelge'], title: 'Çubuğun boyu, işin süresidir',
        text: 'Sol ucu planlanan başlangıç, sağ ucu planlanan bitiştir. İçindeki koyu kısım ilerlemeyi gösterir; elmas, tek günlük kilometre taşıdır.',
        marks: [{ at: 'gantt.cubuk', x: .2, label: 'Planlanan süre' }, { at: 'gantt.bugun', y: .3, label: 'Bugün' }, { at: 'gantt.termin', label: 'Termin' }]
      },
      {
        id: 'gecikme', anchor: 'gantt.gecikme', lit: ['gantt.cizelge'], title: 'Kırmızı çizgi uzadıkça gecikme artar',
        text: 'Termini geçmiş, bitmemiş işten bugüne kadar çizilir. Uzun çizgiler önce konuşulması gereken işlerdir.',
        marks: [{ at: 'gantt.gecikme', label: 'Gecikme' }]
      },
      {
        id: 'bag', anchor: 'gantt.baglar', lit: ['gantt.cizelge'], demo: 'bag', title: 'Oklar öncülden ardıla gider',
        text: 'Öncül uzarsa ardıl kendiliğinden kaymaz. Gantt ilişkinin bozulduğunu size söyler; yeni tarihe siz karar verirsiniz.',
        marks: [{ at: 'gantt.ok', label: 'Ok, ardılın başına varır' }]
      },
      {
        id: 'kritik', anchor: 'gantt.kritik', lit: ['gantt.cizelge'], demo: 'kritik', title: 'Altı koyu çizgili işler kritiktir',
        text: 'Kritik işin payı yoktur: gecikmesi proje bitişini kaydırır. Ötekiler payı kadar esneyebilir.',
        marks: [{ at: 'gantt.kritik', x: .3, y: .95, label: 'Kritik yoldaki iş' }]
      }
    ]
  },
  {
    title: 'Araç çubuğu',
    steps: [
      {
        id: 'kapsam', anchor: 'gantt.ara', lit: ['gantt.ara', 'gantt.kapsam', 'gantt.notlar'], title: 'Çizelgeyi sadeleştirin',
        text: 'Biten işler kalabalık yapıyorsa **Açık**’ı, yalnızca proje bitişini belirleyen işleri görmek için **Kritik**’i seçin.',
        marks: [{ at: 'gantt.ara', x: .8, y: .9, label: 'Görev ve kod arar' }, { at: 'gantt.kapsam', x: .8, y: .9, label: 'Hangi işler çizilsin?' }, { at: 'gantt.notlar', y: .9, label: 'Hesaba katılamayan kayıtlar' }]
      },
      {
        id: 'gezin', anchor: 'gantt.bugune', lit: ['gantt.bugune', 'kademe'], title: 'Zamanda gezinin',
        text: 'Yakınlaştıkça günler, uzaklaştıkça aylar ve yıllar okunur. Boş alanı basılı tutup sürükleyerek de kayabilirsiniz.',
        marks: [{ at: 'gantt.bugune', y: .9, label: 'Bugüne döner' }, { at: 'kademe', y: .9, label: 'Ölçeği değiştirir' }]
      },
      {
        id: 'duzenler', anchor: 'duzen', title: 'Aynı plan, üç düzen',
        text: '**Çizelge** günlük kullanım içindir. **Cetvel** sütunları ve baz planı, **Odak** seçtiğiniz işin öncül ve ardıllarını öne alır.',
        marks: [{ at: 'duzen > secenek:odak', y: .9, label: 'Seçili işin zinciri' }]
      },
      {
        id: 'gorunum', anchor: 'gantt.gorunum', open: ['gantt.gorunum'], lit: ['gantt.gorunum', 'acilan'], title: 'Ne çizileceğini siz seçin', invite: 'Görünüm menüsünü açın',
        text: 'Gruplamayı, çizgileri ve sütunları buradan değiştirin. Bir işaretin anlamını unutursanız en alttaki **İşaretler** anlatır.',
        marks: [{ at: 'gantt.gruplama', x: .02, label: 'Yapıya ya da kişiye göre' }, { at: 'gantt.katman:critical', x: .02, label: 'Çizgileri açıp kapatır' }, { at: 'gantt.ayrinti', x: .02, y: .8, label: 'Sütunlar, aralık, işaretler' }]
      }
    ]
  },
  {
    title: 'Tablo',
    steps: [
      {
        id: 'dallar', anchor: 'gantt.dal', lit: ['gantt.baslik', 'gantt.dal'], demo: 'agac', title: 'Dalları katlayın',
        text: 'Dalın satırı altındaki işlerin toplamını taşır. Katlayınca ayrıntı gizlenir, dalın çubuğu kalır.',
        marks: [{ at: 'gantt.hepsi', y: .2, label: 'Bütün dallar' }, { at: 'gantt.dal > gantt.katla', label: 'Yalnızca bu dal' }]
      },
      {
        id: 'sec', anchor: 'gantt.satir', lit: ['gantt.satir'], title: 'Bir kez basın, özetini görün', invite: 'Bir göreve basın',
        text: 'İlk basış görevi seçer ve altta payını gösterir, ikincisi pencereyi açar. Çubuğu sürüklerseniz **Kaydet** demeden hiçbir tarih yazılmaz.',
        marks: [{ at: 'gantt.satir > gantt.ad', x: .5, y: .9, label: 'Seçer' }, { at: 'gantt.satir > gantt.cubuk', x: .5, y: .9, label: 'Sürükleyince tarih önerir' }]
      },
      {
        id: 'menu', anchor: 'gantt.satir', open: ['gantt.satir > gantt.islem'], lit: ['gantt.satir', 'acilan'], title: 'Satırın menüsü', invite: 'Satırın sonundaki üç noktaya basın',
        text: 'Görevi açmak, tarihini değiştirmek ve termin istemek buradadır. Yapamayacağınız işlem nedenini söyler.',
        marks: [{ at: 'gantt.satir > gantt.islem', x: .5, y: .2, label: 'Menüyü açar' }]
      }
    ]
  }
];

export const outcome = 'Artık hangi işin projeyi beklettiğini çizelgeden okuyabilirsiniz.';
export const empty = 'Seçili çalışma alanında çizelgeye düşen görev yok. Bir proje seçince turu yeniden açın.';
