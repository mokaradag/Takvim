/** Bilgin sayfasının turu. Mikrofon düğmesi yalnız gösterilir; basmak kaydı başlatır, tur ona basmaz. */
export const chapters = [
  {
    title: 'Konuşmalar',
    steps: [
      {
        id: 'gecmis', anchor: 'bilgin.gecmis', lit: ['bilgin.gecmis'], title: 'Her konu ayrı bir konuşma',
        text: 'Konu değişince yeni konuşma açın; Bilgin önceki soruları yalnızca aynı konuşmanın içinde hatırlar.',
        marks: [{ at: 'bilgin.yeni', x: .9, label: 'Yeni konuşma' }, { at: 'bilgin.gecmisara', x: .9, label: 'Eski konuşmayı bulur' }]
      },
      {
        id: 'yer', anchor: 'bilgin.yer', title: 'Bilgin’i sayfanın yanına alın',
        text: 'Yanda açık Bilgin ile tabloya bakarken soru sorabilirsiniz. Tam sayfaya da aynı yerden dönersiniz.',
        marks: [{ at: 'bilgin.yer', y: .9, label: 'Tam sayfa ya da yanda' }]
      }
    ]
  },
  {
    title: 'Yazma alanı',
    steps: [
      {
        id: 'yaz', anchor: 'bilgin.yazma', title: 'Günlük dille sorun',
        text: '`Enter` gönderir, `Shift` `Enter` yeni satır açar. Kişi, proje ya da dönem adı vermek yanıtı daraltır.',
        marks: [{ at: 'bilgin.yazma', x: .3, y: .3, label: 'Sorunuz' }, { at: 'bilgin.gonder', label: 'Gönderir' }]
      },
      {
        id: 'secenek', anchor: 'bilgin.secenek', open: ['bilgin.secenek'], lit: ['bilgin.secenek', 'acilan'], title: 'Yanıt neye dayansın?', invite: 'Yanıt seçeneklerini açın',
        text: '**Rota verisi** kayıtlarınızdan, **Genel sohbet** kayıt okumadan yanıtlar. Zor sorularda **Derin düşünme**, açıklamaları da okusun isterseniz **Notlar ve iletiler** yardım eder.',
        marks: []
      },
      {
        id: 'mikrofon', anchor: 'bilgin.mikrofon', lit: ['bilgin.yazma'], title: 'Yazmak yerine konuşun',
        text: 'Metin yazma alanına gelir, kendiliğinden gönderilmez. Düzeltip siz gönderirsiniz.',
        marks: [{ at: 'bilgin.mikrofon', label: 'Kaydı başlatır' }]
      },
      {
        id: 'oneri', anchor: 'bilgin.oneri', title: 'Nereden başlayacağınızı bilmiyorsanız',
        text: 'Örnek sorular bugünkü kayıtlarınıza göre seçilir. Basınca yazma alanına gelir; değiştirip siz gönderirsiniz.',
        marks: [{ at: 'bilgin.oneri', x: .1, y: .2, label: 'Size göre örnekler' }]
      }
    ]
  },
  {
    title: 'Yanıt',
    steps: [
      {
        id: 'kaynak', anchor: 'bilgin.yanit', lit: ['bilgin.yanit'], title: 'Yanıtın kaynağı cümlenin sonunda',
        text: 'Cümledeki numaraya basınca dayandığı kayıt açılır. Alttaki satır verinin saatini ve kapsamını gösterir.',
        marks: [{ at: 'bilgin.kaynak', y: .9, label: 'Bütün kaynaklar' }, { at: 'bilgin.kopyala', y: .9, label: 'Yanıtı kopyalar' }]
      },
      {
        id: 'sinir', anchor: 'bilgin.yazma', title: 'Bilgin okur, değiştirmez',
        text: 'Yalnızca sizin görebildiğiniz kayıtları okur ve hiçbir kaydı değiştirmez. Yanılabilir; karar vermeden önce kaynağı açın.',
        marks: []
      }
    ]
  }
];

export const outcome = 'Artık sorup geçmez, yanıtın nereden geldiğine de bakarsınız.';
export const empty = 'Bilgin şu an kullanıma açık değil; Gerçek Sistem’de ve yapay zekâ erişimi açıkken çalışır. Açılınca turu buradan başlatın.';
