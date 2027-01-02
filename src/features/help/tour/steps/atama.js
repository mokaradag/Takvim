/** İş atama ve uyum turu. */
export const chapters = [
  {
    title: 'Kişi seçme',
    steps: [
      {
        id: 'harita', anchor: 'ekip.harita', lit: ['ekip.harita'], demo: 'yuk', title: 'Atamadan önce haftaya bakın',
        text: 'Koyu kare, o hafta dolu kişidir. İşi en iyi bilen değil, yetiştirebilecek olan doğru kişi olabilir.',
        marks: [{ at: 'ekip.hucre', label: 'O haftanın en dolu günü' }]
      },
      {
        id: 'kisi', anchor: 'ekip.kisi', open: ['ekip.kisi'], lit: ['ekip.ozet'], title: 'Kişinin elindekileri görün', invite: 'Listeden birinin adına basın',
        text: 'Yakın görevleri önceliğiyle listelenir. Yetkiniz olan işi, satırındaki seçimle başka birine aktarabilirsiniz.',
        marks: [{ at: 'ekip.ozet', x: .07, y: .52, label: 'Yakın görevleri' }]
      },
      {
        id: 'pencere', anchor: 'gorev.yeni', open: ['gorev.yeni'], lit: ['gorev.kisi'], title: 'Görevi kişisiyle birlikte açın',
        text: 'Ad, sicil, unvan ya da birimle arayın. Başka birimden birini seçerseniz iş hemen atanmaz; yöneticisine koordinasyon talebi gider.',
        marks: [{ at: 'gorev.kisi', x: .6, label: 'Bir ya da daha çok sorumlu' }]
      },
      {
        id: 'havuz', anchor: 'ekip.havuz', title: 'Sahipsiz iş bırakmayın',
        text: 'Sorumlusu olmayan iş kimseye hatırlatılmaz. Hepsi burada toplanır.',
        marks: [{ at: 'ekip.havuz', x: .3, y: .15, label: 'Kişisini buradan seçin' }]
      }
    ]
  },
  {
    title: 'Talepler',
    steps: [
      {
        id: 'gelen', view: 'talepler', anchor: 'talep.kutular', title: 'Atamanın devamı Talepler’de',
        text: 'Gönderdiğiniz talebin yanıtı, size gelen isteklerle aynı sayfadadır. Yanındaki sayı kaç kayıt olduğunu gösterir.',
        marks: [{ at: 'talep.kutu:sent', y: .9, label: 'Yanıt beklediğiniz' }, { at: 'talep.kutu:pending', y: .9, label: 'Yanıtınızı bekleyen' }]
      },
      {
        id: 'koordinasyon', view: 'talepler', anchor: 'talep.kutu:coordination', title: 'Başka birimle anlaşma',
        text: 'Yönetici onaylar, reddeder, değişiklik ister ya da başka birini önerir. Karar görevin sorumlusuna buradan işlenir.',
        marks: [{ at: 'talep.kutu:coordination', y: .9, label: 'Birimler arası atamalar' }]
      }
    ]
  }
];

export const outcome = 'İşi artık yetiştirebilecek kişiye, yanıtını da izleyerek veriyorsunuz.';
