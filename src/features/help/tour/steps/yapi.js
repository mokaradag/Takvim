/** Yapı sayfasının turu. Proje seçili değilse ilk proje açılır, tur bitince listeye dönülür. */
export const chapters = [
  {
    title: 'Ağaç',
    steps: [
      {
        id: 'proje', anchor: 'kenar.calisma', pad: 3, title: 'Hangi projenin ağacı?', invite: 'Başka bir proje seçin',
        text: 'Yapı, tek bir projenin iş dağılım ağacıdır (WBS). Projeyi buradan ya da sayfadaki listeden seçersiniz. Seçili proje yoksa tur ilkini örnek olarak açar, bitince listeye döner.',
        marks: [{ at: 'kenar.calisma', x: .9, y: .16, label: 'Proje seçimi' }, { at: 'kenar.portfoy', x: .9, label: 'Bütün projelere döner' }]
      },
      {
        id: 'agac', anchor: 'yapi.satir', lit: ['yapi.agac'], title: 'Proje, dallara bölünmüş iştir',
        text: 'Her düğüm bir iş paketidir; görevler düğümlere bağlanır. Üst dalın sayıları altındaki her şeyi kapsar.',
        marks: [{ at: 'yapi.satir > yapi.kod', y: 1, label: 'Düğümün kodu' }, { at: 'yapi.satir > yapi.deger:total', label: 'Altındaki görevler' }, { at: 'yapi.satir > yapi.deger:late', label: 'Geciken' }]
      },
      {
        id: 'katla', anchor: 'yapi.katla', lit: ['yapi.hepsi', 'yapi.satir:dal'], demo: 'agac', title: 'İlgilendiğiniz dalı açın',
        text: 'Ok bir dalı, başlıktaki ok bütün dalları açıp kapatır. Kapalı dalın sayıları değişmez.',
        marks: [{ at: 'yapi.hepsi', y: .2, label: 'Bütün dallar' }, { at: 'yapi.katla', label: 'Yalnızca bu dal' }]
      },
      {
        id: 'menu', anchor: 'yapi.satir', open: ['yapi.satir > yapi.islem'], lit: ['yapi.satir', 'acilan'], title: 'Düğümün menüsü', invite: 'Satırın üç noktasına basın',
        text: 'Görev ya da alt düğüm eklemek, adını değiştirmek ve taşımak buradadır. Taşımadan önce yeni kod ve etkilenen görevler yazılır.',
        marks: [{ at: 'yapi.satir > yapi.islem', y: .2, label: 'Menüyü açar' }]
      }
    ]
  },
  {
    title: 'Araç çubuğu',
    steps: [
      {
        id: 'ara', anchor: 'yapi.ara', lit: ['yapi.ara', 'kademe'], title: 'Büyük ağaçta yolunuzu bulun',
        text: 'Adı ya da kodu yazınca eşleşen düğümler, üst dallarıyla birlikte kalır. Düzey düğmeleri ağacı kat kat açar.',
        marks: [{ at: 'yapi.ara', x: .8, y: .9, label: 'Ad ya da kod' }, { at: 'kademe', y: .9, label: 'Açık düzey' }]
      },
      {
        id: 'duzen', anchor: 'duzen', title: 'Odak düzeninde görevler yanınızda',
        text: '**Çizelge** ağacı, **Cetvel** daha çok sütunu gösterir. **Odak**, seçtiğiniz düğümün görevlerini yanda açar.',
        marks: [{ at: 'duzen > secenek:odak', y: .9, label: 'Düğüm ve görevleri' }]
      },
      {
        id: 'kaynak', anchor: 'yapi.kaynak', title: 'Bu ağaç nereden geliyor?',
        text: 'Kurumsal projenin ağacı CN43N kaynağından eşitlenir ve buradan değiştirilmez; görevlerinizi düğümlerine bağlayabilirsiniz. Serbest projenin ağacını siz kurarsınız.',
        marks: [{ at: 'yapi.kaynak', y: .9, label: 'Ağacın kaynağı' }]
      },
      {
        id: 'ekle', anchor: 'yapi.ekle', title: 'Yeni düğüm',
        text: 'Seçili düğümün altına eklenir; kodu sıradan verilir. Klavyede `Insert` ekler, `F2` adını değiştirir.',
        marks: [{ at: 'yapi.ekle', y: .9, label: 'Seçili dalın altına ekler' }]
      },
      {
        id: 'bagsiz', anchor: 'yapi.bagsiz', title: 'Ağaca bağlanmamış işler',
        text: 'Düğümü olmayan görev dalların sayısına girmez. Buradan görür, uygun düğüme taşırsınız.',
        marks: [{ at: 'yapi.bagsiz', x: .1, y: .2, label: 'Düğümsüz görevler' }]
      }
    ]
  }
];

export const enter = 'proje.ad';
export const outcome = 'Projenin hangi kolunda ne kadar iş kaldığını artık ağaçtan okursunuz.';
