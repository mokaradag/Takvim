/** Bilgin'e iyi soru sorma turu. Soru göndermez. */
export const chapters = [
  {
    title: 'Soru',
    steps: [
      {
        id: 'net', anchor: 'bilgin.yazma', demo: 'soru', title: 'Kim, hangi proje, ne zaman?',
        text: '“Durum nasıl?” yerine “Bu ay biten işlerim hangi projede gecikti?” yazın. Yeri, zamanı ve istediğiniz bilgiyi söylemek yanıtı netleştirir.',
        marks: [{ at: 'bilgin.yazma', x: .3, y: .3, label: 'Üçünü de yazın' }]
      },
      {
        id: 'zincir', anchor: 'bilgin.yazma', title: 'Önceki yanıtın üstüne sorun',
        text: '“Bunlardan hangisi bu hafta bitmeli?” gibi bir devam sorusu aynı konuşmada çalışır. Konu değişince yeni konuşma açın.',
        marks: [{ at: 'bilgin.gonder', label: 'Enter da gönderir' }]
      },
      {
        id: 'kaynak-sec', anchor: 'bilgin.secenek', open: ['bilgin.secenek'], lit: ['bilgin.secenek', 'acilan'], title: 'Kaynağını siz seçin', invite: 'Yanıt seçeneklerini açın',
        text: 'Sayı ve ad gerekiyorsa **Rota verisi**. Metin yazdırmak ya da fikir almak için **Genel sohbet**; o, kayıtlarınızı okumaz.',
        marks: []
      },
      {
        id: 'ornek', anchor: 'bilgin.oneri', title: 'Örnekten başlayın',
        text: 'Örneğe basınca soru yazma alanına gelir. Değiştirip gönderin; iyi bir sorunun nasıl kurulduğunu da görmüş olursunuz.',
        marks: [{ at: 'bilgin.oneri', x: .1, y: .2, label: 'Bugününüze göre örnekler' }]
      }
    ]
  },
  {
    title: 'Yanıt',
    steps: [
      {
        id: 'numara', anchor: 'bilgin.yazma', title: 'Numaraya basın, kaydı görün',
        text: 'Rota verisine dayanan cümlenin sonunda kaynak numarası olur. Basınca hangi kayıtlara, hangi saatteki veriye dayandığı açılır.',
        marks: []
      },
      {
        id: 'kapsam', anchor: 'bilgin.yazma', title: 'Kapsam satırını okuyun',
        text: 'Kayıtların tümü okunamadıysa kaynakta yazar. O zaman daraltın: tek proje, tek kişi ya da daha kısa bir dönem.',
        marks: []
      },
      {
        id: 'karar', anchor: 'bilgin.yazma', title: 'Karar sizin',
        text: 'Bilgin yanılabilir ve hiçbir kaydı değiştirmez. Önemli bir adımdan önce kaynağı açıp görevin kendisine bakın.',
        marks: []
      }
    ]
  }
];

export const outcome = 'İyi soru, denetlenebilir yanıt getirir. Artık ikisini de biliyorsunuz.';
export const empty = 'Bilgin şu an kullanıma açık değil; Gerçek Sistem’de ve yapay zekâ erişimi açıkken çalışır. Açılınca turu buradan başlatın.';
