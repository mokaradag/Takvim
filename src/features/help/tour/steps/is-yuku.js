/** Kendi iş yükünü izleme turu. */
export const chapters = [
  {
    title: 'Bu hafta',
    steps: [
      {
        id: 'odak', anchor: 'ozet.odak', title: 'Güne İşlerim ile başlayın',
        text: 'Sayfa yalnızca size atananları özetler. Açılış hep böyle olsun isterseniz Ayarlar’daki **Ana sayfa odağı**’nı seçin.',
        marks: [{ at: 'ozet.odak', x: .15, y: .9, label: 'Yalnızca sizin işleriniz' }]
      },
      {
        id: 'geciken', anchor: 'sayi:overdue', lit: ['sayi:overdue', 'sayi:in_progress'], title: 'Önce kırmızı, sonra elinizdeki',
        text: 'Geciken iş ya bugün biter ya da yeni bir tarih ister. Devam eden sayısı yükseldikçe her biri yavaşlar.',
        marks: [{ at: 'sayi:overdue', x: .5, y: .35, label: 'Karar bekliyor' }, { at: 'sayi:in_progress', x: .5, y: .35, label: 'Aynı anda yürüyenler' }]
      },
      {
        id: 'serit', anchor: 'bilesen:horizon', title: 'Beş haftanız tek şeritte',
        text: 'Şerit geçen haftadan başlar. Çubuklar çalışacağınız günleri gösterir; üst üste geldikleri hafta sizi zorlayacak haftadır.',
        marks: [{ at: 'bilesen:horizon', x: .5, y: .24, label: 'İşlerinizin günleri' }]
      }
    ]
  },
  {
    title: 'Gelecek haftalar',
    steps: [
      {
        id: 'ay', view: 'takvim', anchor: 'takvim.izgara', lit: ['takvim.izgara'], title: 'Ayın sıkışık günlerini bulun',
        text: 'Aynı güne düşen teslimler alt alta dizilir. Kalabalık bir gün görürseniz birini öne çekin ya da şimdiden yeni tarih isteyin.',
        marks: [{ at: 'takvim.gun:bugun', label: 'Bugün' }]
      },
      {
        id: 'plan', view: 'takvim', anchor: 'duzen', title: 'Teslim değil, çalışma günleri',
        text: '**Plan** düzeni işi başlangıcından bitişine kadar uzatır. Aynı gün kaç işe bölündüğünüzü bu düzende görürsünüz.',
        marks: [{ at: 'duzen > secenek:plan', y: .9, label: 'Çalışma süresi' }]
      },
      {
        id: 'oner', view: 'takvim', anchor: 'takvim.is', title: 'Erken söylemek kolaydır',
        text: 'Yetişmeyeceğini gördüğünüz işe basın ve pencerenin altından **Yeni tarih öner**’i seçin. Termin geçmeden istemek herkesin planını korur.',
        marks: [{ at: 'takvim.is', x: .5, label: 'Görevi açar' }]
      }
    ]
  }
];

export const outcome = 'Haftanızın nerede sıkışacağını artık önceden görürsünüz.';
