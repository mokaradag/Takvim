/** Görevi yürütme turu. İlk görevin penceresi açılır; hiçbir alan değiştirilmez, kaydedilmez. */
const WINDOW = ['liste.satir > satir.ad'];

export const chapters = [
  {
    title: 'Görev penceresi',
    steps: [
      {
        id: 'ac', anchor: 'liste.satir', title: 'Göreve nereden basarsanız basın',
        text: 'Liste, Gantt, Kanban ya da Takvim: aynı pencere açılır. İşi yürütmek için sayfa değiştirmeniz gerekmez.',
        marks: [{ at: 'liste.satir > satir.ad', x: .3, y: .9, label: 'Görevi açar' }]
      },
      {
        id: 'durum', anchor: 'liste.satir > satir.ad', open: WINDOW, lit: ['gorev.durum'], demo: 'ilerleme', title: 'Durumu değiştirmeniz yeter',
        text: '**Devam ediyor** boş olan gerçekleşen başlangıcı, **Tamamlandı** gerçekleşen bitişi bugünle doldurur ve ilerlemeyi %100 yapar.',
        marks: [{ at: 'gorev.durum', x: .5, y: .8, label: 'Durum' }]
      },
      {
        id: 'ilerleme', anchor: 'liste.satir > satir.ad', open: [...WINDOW, 'gorev.plan'], lit: ['gorev.ilerleme'], title: 'İlerleme, kapatmak değildir',
        text: 'İlerlemeyi %100 yapmak görevi bitirmez; durumu ayrıca **Tamamlandı** yapın. Yoksa termini geçince gecikmiş görünür.',
        marks: [{ at: 'gorev.ilerleme', x: .6, label: 'Ne kadarı bitti?' }]
      },
      {
        id: 'sorumlu', anchor: 'liste.satir > satir.ad', open: WINDOW, lit: ['gorev.kisi', 'gorev.oncelik'], title: 'Kim yapıyor, ne kadar acil?',
        text: 'Yetkiniz yoksa alan kapalı durur ve nedenini yazar. Sorumluyu değiştirince iş yeni kişinin listesine geçer.',
        marks: [{ at: 'gorev.kisi', x: .7, label: 'Sorumlular' }, { at: 'gorev.oncelik', x: .7, label: 'Öncelik' }]
      },
      {
        id: 'kaydet', anchor: 'liste.satir > satir.ad', open: WINDOW, lit: ['gorev.alt'], pad: 1, title: 'Kaydetmeden hiçbir şey değişmez',
        text: 'Kaydedilmemiş değişiklikle kapatırsanız pencere sorar. Sorumlulara e-posta yalnızca siz kutuyu işaretlerseniz gider.',
        marks: [{ at: 'gorev.kaydet', x: .9, y: .1, label: 'Değişiklikleri yazar' }]
      },
      {
        id: 'gezin', anchor: 'liste.satir > satir.ad', open: WINDOW, lit: ['gorev.gezin'], title: 'Listeye dönmeden sıradaki göreve',
        text: 'Oklar listedeki sıraya göre önceki ve sonraki görevi aynı pencerede açar.',
        marks: [{ at: 'gorev.gezin', y: .9, label: 'Önceki, sonraki, kapat' }]
      }
    ]
  },
  {
    title: 'Termin isteği',
    steps: [
      {
        id: 'oner', anchor: 'liste.satir > satir.ad', open: WINDOW, lit: ['gorev.alt'], pad: 1, demo: 'termin', title: 'Yetişmeyecekse erken söyleyin',
        text: 'Termini değiştirme yetkiniz yoksa burada **Yeni tarih öner** durur. Tarihi gerekçesiyle yazın; karar verilene kadar termin aynı kalır.',
        marks: [{ at: 'gorev.oner', y: .1, label: 'Yeni tarih ister' }]
      },
      {
        id: 'izle', anchor: 'kenar.sayfa:talepler', title: 'Yanıtı Talepler’den izleyin',
        text: 'İsteğiniz **Gönderdiklerim** sekmesinde bekler. Karar verilince zil de haber verir.',
        marks: [{ at: 'kenar.sayfa:talepler', x: .96, label: 'Gönderdiklerim burada' }, { at: 'ust.bildirim', y: .9, label: 'Yeni yanıt' }]
      }
    ]
  }
];

export const outcome = 'İşi artık başlatıp bitirirken tarihleri de doğru bırakıyorsunuz.';
export const empty = 'Listede açılacak bir görev yok. Süzgeçleri temizleyip turu yeniden açın.';
