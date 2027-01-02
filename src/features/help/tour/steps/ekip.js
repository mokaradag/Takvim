/** Ekip sayfasının turu. */
export const chapters = [
  {
    title: 'Kişi bulma',
    steps: [
      {
        id: 'ara', anchor: 'ekip.ara', lit: ['ekip.arac'], title: 'Kişiyi ya da birimi bulun',
        text: 'Ad, sicil, unvan veya birim yazın; ya da yanındaki listelerden direktörlükten birime inin.',
        marks: [{ at: 'ekip.ara', x: .7, y: .9, label: 'Ad, sicil, unvan, birim' }, { at: 'ekip.arac > secim', y: .9, label: 'Kurumsal süzgeç' }]
      },
      {
        id: 'sayilar', anchor: 'ekip.sayilar', title: 'Ekibin dört sorusu',
        text: 'Kaç iş açık, kaçı gecikti, hangisinin sorumlusu yok, kimin teslimleri aynı güne düşüyor? Sayıya basınca görevler listelenir.',
        marks: [{ at: 'ekip.sayilar', x: .08, y: .9, label: 'Sayıya basın, işleri görün' }]
      }
    ]
  },
  {
    title: 'Yük haritası',
    steps: [
      {
        id: 'harita', anchor: 'ekip.harita', lit: ['ekip.harita', 'ekip.olcek'], title: 'Renk koyulaştıkça hafta dolar',
        text: 'Karedeki sayı, o haftanın en dolu iş gününde kişinin taşıdığı açık iştir. Nokta, aynı güne birden çok teslim düştüğünü gösterir.',
        marks: [{ at: 'ekip.hucre', label: 'Haftanın en dolu günü' }, { at: 'ekip.olcek', x: .3, label: 'Renk ölçeği' }]
      },
      {
        id: 'kisi', anchor: 'ekip.kisi', open: ['ekip.kisi'], lit: ['ekip.ozet'], title: 'Kişinin dört haftası', invite: 'Listeden birinin adına basın',
        text: 'Sütun o günkü açık işi, altındaki nokta teslimi gösterir. Altta işleri listelenir; yetkiniz varsa sorumluyu buradan değiştirirsiniz.',
        marks: [{ at: 'ekip.ozet', x: .07, y: .3, label: 'Gün gün açık iş' }]
      },
      {
        id: 'havuz', anchor: 'ekip.havuz', title: 'Kimseye atanmamış işler',
        text: 'Sorumlusu olmayan iş kimsenin haritasında görünmez. Burada durur; **Ata** ile kişisini seçersiniz.',
        marks: [{ at: 'ekip.havuz', x: .3, y: .15, label: 'Sahipsiz işler' }]
      }
    ]
  },
  {
    title: 'Görünümler',
    steps: [
      {
        id: 'gorunum', anchor: 'ekip.gorunum', title: 'Aynı ekip, üç bakış',
        text: '**Kişi masası** tek kişinin işlerine, **Zengin tablo** ekibin sıralanıp süzülebilen sayılarına bakmak içindir.',
        marks: [{ at: 'ekip.gorunum > secenek:masa', y: .9, label: 'Tek kişi' }, { at: 'ekip.gorunum > secenek:tablo', y: .9, label: 'Sırala ve süz' }]
      },
      {
        id: 'dengele', anchor: 'ekip.dengele', title: 'Dağılımı denemeden değiştirmeyin',
        text: 'Karar Destek’i açar: hangi iş kime geçerse gecikme ne kadar azalır, orada görürsünüz. Basınca hiçbir iş yer değiştirmez.',
        marks: [{ at: 'ekip.dengele', y: .9, label: 'Öneriyi açar' }]
      }
    ]
  }
];

export const outcome = 'Kimin hangi hafta sıkışacağını artık önceden görürsünüz.';
