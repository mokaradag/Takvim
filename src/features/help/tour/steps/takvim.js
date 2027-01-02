/** Takvim sayfasının turu. */
export const chapters = [
  {
    title: 'Ay',
    steps: [
      {
        id: 'gezin', anchor: 'takvim.gezin', title: 'Aylar arasında gezin',
        text: 'Oklar bir ay ileri ya da geri götürür. Uzak bir aya gidecekseniz ayı ve yılı doğrudan seçin.',
        marks: [{ at: 'takvim.git', y: .9, label: 'Belirli bir güne gider' }]
      },
      {
        id: 'git', anchor: 'takvim.git', open: ['takvim.git'], lit: ['takvim.gezin', 'acilan'], title: 'Güne atlayın', invite: 'Tarihe git’e basın',
        text: 'Tarihi yazıp **Git**’e basın. Bugün, sonraki ay ve sonraki çeyrek için altındaki kısa yollar yeter.',
        marks: []
      },
      {
        id: 'izgara', anchor: 'takvim.izgara', title: 'Kutular günleri, çizgiler işleri gösterir',
        text: 'Hafta sonu ve resmî tatiller soluk çizilir. Görevin adına basınca penceresi açılır.',
        marks: [{ at: 'takvim.gun:bugun', label: 'Bugün' }, { at: 'takvim.is', x: .5, label: 'Görev' }]
      }
    ]
  },
  {
    title: 'Gün',
    steps: [
      {
        id: 'gun', anchor: 'takvim.gun:bugun | takvim.gun', open: ['takvim.gun:bugun | takvim.gun'], lit: ['takvim.gun:bugun | takvim.gun', 'acilan'], demo: 'gun', title: 'Güne basın, hepsini görün', invite: 'Bir gün numarasına basın',
        text: 'Kutuya sığmayan işler “+3” gibi bir sayıyla anlatılır. Gün numarası ya da o sayı, günün bütün işlerini listeler.',
        marks: [{ at: 'takvim.gun:bugun | takvim.gun', x: .12, label: 'Günün listesi' }]
      }
    ]
  },
  {
    title: 'Düzen',
    steps: [
      {
        id: 'duzen', anchor: 'duzen', title: 'Teslim günü mü, çalışma süresi mi?',
        text: '**Termin** işi biteceği günde bir kez gösterir. **Plan** başlangıçtan bitişe kadar uzatır; aynı günlerde kaç işin üst üste geldiğini böyle görürsünüz.',
        marks: [{ at: 'duzen > secenek:termin', y: .9, label: 'Teslim günü' }, { at: 'duzen > secenek:plan', y: .9, label: 'Çalışma süresi' }]
      },
      {
        id: 'buyut', anchor: 'takvim.buyut', title: 'Kutuları büyütün',
        text: 'Büyük kutuda daha çok iş sığar, sayfa uzar. Seçiminiz bir sonraki gelişinizde de geçerlidir.',
        marks: [{ at: 'takvim.buyut', y: .9, label: 'Büyük gün kutuları' }]
      }
    ]
  }
];

export const outcome = 'Ayın hangi günlerinin sıkışacağını artık önceden görürsünüz.';
