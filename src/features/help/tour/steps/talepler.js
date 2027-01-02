/** Talepler sayfasının turu. Talebi açmak onu okundu yapar; tur bu yüzden hiçbir satıra basmaz. */
export const chapters = [
  {
    title: 'Kutular',
    steps: [
      {
        id: 'kutular', anchor: 'talep.kutular', title: 'Top kimde?',
        text: '**Gelenler** sizi, **Gönderdiklerim** başkasını bekler. Sonuçlanan her karar **Geçmiş**’te kalır.',
        marks: [{ at: 'talep.kutu:pending', y: .9, label: 'Kararınızı bekleyenler' }, { at: 'talep.kutu:sent', y: .9, label: 'Yanıtını beklediğiniz istekler' }, { at: 'talep.kutu:history', y: .9, label: 'Sonuçlananlar' }]
      },
      {
        id: 'atama', for: ['lead', 'manager', 'director', 'sector'], anchor: 'talep.kutu:coordination', title: 'Başka birimden birine iş verirken',
        text: 'Ekibiniz dışından birini seçince iş hemen atanmaz, yöneticisine talep gider. Yönetici onaylar, değişiklik ister ya da başka birini önerir.',
        marks: [{ at: 'talep.kutu:coordination', y: .9, label: 'Birimler arası atamalar' }]
      },
      {
        id: 'suz', anchor: 'talep.suzgec', open: ['talep.suzgec'], lit: ['talep.ara', 'talep.suzgec', 'talep.alanlar'], title: 'Eski bir kararı bulun', invite: 'Süzgeçler düğmesine basın',
        text: 'Arama görev, proje, kişi ve not metnine bakar. Süzgeçler proje, talep eden, durum ve tarihle daraltır.',
        marks: [{ at: 'talep.ara', x: .8, label: 'Not metninde de arar' }, { at: 'talep.alanlar', x: .3, y: .8, label: 'Ayrıntılı süzgeç' }]
      }
    ]
  },
  {
    title: 'Karar',
    steps: [
      {
        id: 'satir', anchor: 'talep.satir', title: 'Talep size ne soruyor?',
        text: 'Satırda görev, istenen değişiklik ve isteyen yazar. Okunmamış kayıtlar kalın durur.',
        marks: [{ at: 'talep.satir', x: .1, label: 'Ayrıntısını açar' }]
      },
      {
        id: 'ayrinti', anchor: 'talep.ayrinti', demo: 'termin', title: 'Karardan önce etkisini okuyun',
        text: 'Mevcut ve istenen tarih yan yana durur. Kararın görevde ve ardıllarında neyi değiştireceği, düğmelerden önce yazar.',
        marks: [{ at: 'talep.tarih', x: .5, y: .2, label: 'Mevcut ve istenen tarih' }]
      },
      {
        id: 'gorunum', anchor: 'talep.gorunum', title: 'Çok talebiniz varsa',
        text: '**Karar tablosu** talepleri sıralanıp süzülebilen satırlara dizer. **Gelen kutusu** her birini ayrıntısıyla okutur.',
        marks: [{ at: 'talep.gorunum', y: .9, label: 'Kutu ya da tablo' }]
      },
      {
        id: 'zil', anchor: 'ust.bildirim', title: 'Zil kısa yoldur',
        text: 'Son sekiz bildirimi gösterir. Okundu işareti geçmişi silmez; kararınızı bekleyenler burada da görünür kalır.',
        marks: [{ at: 'ust.bildirim', y: .9, label: 'Son sekiz bildirim' }]
      }
    ]
  }
];

export const outcome = 'Karar bekleyen işi artık nerede bulacağınızı biliyorsunuz.';
