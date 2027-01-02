/** Görev Hareketleri turu. */
export const chapters = [
  {
    title: 'Akış',
    steps: [
      {
        id: 'satir', anchor: 'hareket.satir', title: 'Kim, neyi, ne zaman değiştirdi?',
        text: 'Her satır bir kişinin bir görevde yaptığı değişikliktir; eski ve yeni değer yan yana yazar. Saatler Türkiye saatidir.',
        marks: [{ at: 'hareket.satir > hareket.gorev', x: .5, y: .9, label: 'Görevin geçmişini açar' }]
      },
      {
        id: 'gecmis', anchor: 'hareket.gorev', open: ['hareket.gorev'], lit: ['hareket.satir', 'acilan'], title: 'Bir görevin son bir yılı', invite: 'Bir görevin adına basın',
        text: 'Terminin kaç kez ve nasıl değiştiğini buradan okursunuz. Sık sık ötelenen işi böyle yakalarsınız.',
        marks: []
      },
      {
        id: 'tur', anchor: 'hareket.tur', lit: ['hareket.tur', 'hareket.yenile'], title: 'Yalnızca aradığınız hareket',
        text: 'Oluşturulan, güncellenen, tamamlanan ve silinen görevleri ayrı ayrı izleyebilirsiniz.',
        marks: [{ at: 'hareket.tur', y: .9, label: 'Hareketin türü' }, { at: 'hareket.yenile', y: .9, label: 'Yeni hareketleri getirir' }]
      }
    ]
  },
  {
    title: 'Süzme',
    steps: [
      {
        id: 'suzgec', anchor: 'hareket.suzgec', title: 'Dönem, kapsam, kişi, proje',
        text: '**Kapsam**’da kendi hareketlerinizi ya da görebildiğiniz bütün görevleri seçin. Süzgeçler birlikte çalışır.',
        marks: [{ at: 'hareket.suzgec', x: .05, y: .9, label: 'Hangi günler, kimin hareketleri?' }, { at: 'hareket.ara', y: .9, label: 'Görev adında arar' }]
      }
    ]
  }
];

export const enter = 'rapor.sekme:activities';
export const outcome = 'Bir görevin başına ne geldiğini artık kaydından okursunuz.';
export const empty = 'Görev hareketleri Gerçek Sistem verisinden gelir; şu an gösterilecek bir hareket yok.';
