/** Bir projeyi planlama turu: Projeler, Yapı ve Gantt. Proje oluşturmaz, tarih yazmaz. */
export const chapters = [
  {
    title: 'Proje',
    steps: [
      {
        id: 'yeni', anchor: 'proje.yeni', title: 'Plan, projeyle başlar',
        text: 'Kurumsal projeler zaten listededir. Listede olmayan bir iş için **Yeni proje** serbest bir proje açar; yetkiniz yoksa düğme kapalıdır.',
        marks: [{ at: 'proje.yeni', y: .9, label: 'Serbest proje açar' }]
      },
      {
        id: 'sec', anchor: 'proje.satir', title: 'Projenizi seçin',
        text: 'Satır projenin özetidir: sorumlusu, ilerlemesi, gecikeni ve bitişi. Adına basınca sayfası açılır.',
        marks: [{ at: 'proje.ad', x: .3, y: .9, label: 'Sayfasını açar' }]
      },
      {
        id: 'sayfa', anchor: 'proje.ad | proje.baglanti', open: ['proje.ad'], lit: ['proje.sekmeler', 'proje.baglanti'], title: 'Proje sayfasından plana geçin', invite: 'Projenin adına basın',
        text: 'Yapı ve Gantt düğmeleri bu projeyi seçili açar. **Tanım**’daki etiketler görevlerde seçilebilir değer olur.',
        marks: [{ at: 'proje.sekme:tanim', y: .9, label: 'Bilgiler ve etiketler' }, { at: 'proje.baglanti', y: .9, label: 'Plana geçer' }]
      }
    ]
  },
  {
    title: 'Yapı',
    steps: [
      {
        id: 'agac', view: 'yapi', anchor: 'proje.ad | yapi.agac', open: ['proje.ad'], lit: ['yapi.agac'], demo: 'agac', title: 'Önce işi bölün, sonra tarih verin', invite: 'Bir projenin ağacını açın',
        text: 'Projeyi teslim edilecek parçalara ayırın; her parça bir düğümdür. Kurumsal projede ağaç hazır gelir, siz görevleri bağlarsınız.',
        marks: [{ at: 'yapi.satir > yapi.kod', y: 1, label: 'Parçanın kodu' }]
      },
      {
        id: 'bagsiz', view: 'yapi', anchor: 'proje.ad | yapi.agac', open: ['proje.ad'], lit: ['yapi.agac', 'yapi.bagsiz'], title: 'Ağaçta yeri olmayan görev kalmasın', invite: 'Bir projenin ağacını açın',
        text: 'Düğümsüz görev, dalların ilerlemesine girmez. Varsa ağacın altında sayısı yazar; oradan uygun düğüme taşırsınız.',
        marks: [{ at: 'yapi.bagsiz', x: .1, y: .2, label: 'Yerini bekleyen görevler' }]
      }
    ]
  },
  {
    title: 'Gantt',
    steps: [
      {
        id: 'tarih', view: 'gantt', anchor: 'gantt.cubuk', lit: ['gantt.cizelge'], title: 'Tarihleri çizelgede yerleştirin',
        text: 'Çubuğu sürüklemek işi taşır, ucunu çekmek süresini değiştirir. **Kaydet** demeden hiçbir tarih yazılmaz; termin yerinde kalır.',
        marks: [{ at: 'gantt.cubuk', x: .3, label: 'Taşıyın ya da uzatın' }, { at: 'gantt.termin', label: 'Termin yerinde kalır' }]
      },
      {
        id: 'bag', view: 'gantt', anchor: 'gantt.cizelge', demo: 'bag', title: 'Sıralı işleri birbirine bağlayın',
        text: 'Görev penceresinin **İlişkiler** bölümünde öncülünü seçin. Plan bozulursa Gantt hangi işin etkilendiğini söyler.',
        marks: []
      }
    ]
  }
];

export const outcome = 'Parçalar, tarihler ve bağlar: projenizin planı artık okunur durumda.';
