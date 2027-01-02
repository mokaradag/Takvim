/** Kanban sayfasının turu. */
export const chapters = [
  {
    title: 'Pano',
    steps: [
      {
        id: 'sutun', anchor: 'kanban.sutun:in_progress', lit: ['kanban.pano'], demo: 'kart', title: 'Sütun, işin durumudur',
        text: 'Kartı başka sütuna sürükleyince görevin durumu değişir. Bir sütun sürekli uzuyorsa iş orada birikiyor demektir.',
        marks: [{ at: 'kanban.sutun:in_progress > kanban.baslik', x: .35, y: .4, label: 'Kaç iş var, kaçı gecikti' }]
      },
      {
        id: 'sirala', anchor: 'kanban.sirala', lit: ['kanban.sutun:todo > kanban.baslik', 'kanban.sutun:in_progress > kanban.baslik'], title: 'Sütunu kendi içinde sıralayın',
        text: 'Düğme sırayı terminle bitiş arasında değiştirir. Her sütunun sırası ayrıdır.',
        marks: [{ at: 'kanban.sirala', y: .9, label: 'Sırayı değiştirir' }]
      },
      {
        id: 'duzen', anchor: 'kanban.duzen', title: 'İş nerede bekliyor?',
        text: '**Akış**, yapılacak işleri Planlandı, Öncül bekliyor ve Hazır diye ayırır. Başlanabilecek işi böyle bulursunuz. **Renkli** kartı projesinin rengiyle boyar.',
        marks: [{ at: 'kanban.duzen > secenek:akis', y: .9, label: 'Hazır işi ayırır' }]
      }
    ]
  },
  {
    title: 'Süzme',
    steps: [
      {
        id: 'ara', anchor: 'kanban.ara', lit: ['kanban.ara', 'kurum'], title: 'Panoyu daraltın',
        text: 'Arama, **Sorumlu** ve kurumsal süzgeç birlikte çalışır. Kurumsal seçim Liste’yle ortaktır.',
        marks: [{ at: 'kanban.ara', x: .8, y: .9, label: 'Yazdıkça süzer' }, { at: 'kurum', x: .5, y: .9, label: 'Direktörlük, müdürlük, birim' }]
      },
      {
        id: 'akis', anchor: 'kanban.akis', open: ['kanban.akis'], lit: ['kanban.akis', 'acilan'], title: 'Akış’ın kendi ayarları', invite: 'Görünüm düğmesine basın',
        text: 'Kişiye ya da projeye göre kulvar açın, kişi başına iş sınırı koyun. Sınırı aşan sütun işaretlenir; taşımanız engellenmez.',
        marks: [{ at: 'kanban.akis', y: .2, label: 'Kulvar, sınır ve sütunlar' }]
      }
    ]
  },
  {
    title: 'Kart',
    steps: [
      {
        id: 'kart', anchor: 'kart', title: 'Karta bakınca',
        text: 'Kartın altında termine kaç gün kaldığı yazar; termin geçtiyse gün sayısı kırmızıdır. Karta basınca görev açılır.',
        marks: [{ at: 'kart > kart.termin', y: .9, label: 'Termine kalan gün' }, { at: 'kart > kart.alt', x: .95, label: 'Sorumlular' }]
      },
      {
        id: 'menu', anchor: 'kart', open: ['kart > kart.islem'], lit: ['kart', 'acilan'], title: 'Sürüklemeden de taşınır', invite: 'Kartın üç noktasına basın',
        text: 'Durumu menüden değiştirin. Klavyede ok tuşları kartlar arasında gezer, `Enter` açar, `Shift` `F10` bu menüyü getirir.',
        marks: [{ at: 'kart > kart.islem', y: .2, label: 'Kartın menüsü' }]
      }
    ]
  }
];

export const outcome = 'İşin nerede biriktiğini artık bir bakışta görürsünüz.';
