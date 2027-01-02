/** Konuşarak yazma turu. Mikrofona basmak kaydı başlatır; tur düğmeyi yalnızca gösterir. */
export const chapters = [
  {
    title: 'Sesle yazma',
    steps: [
      {
        id: 'basla', anchor: 'bilgin.mikrofon', lit: ['bilgin.yazma'], demo: 'ses', title: 'Basın, konuşun, Bitir deyin',
        text: 'Bir kayıt en çok 2 dakika sürer. Tarayıcı ilk kullanımda mikrofon izni ister.',
        marks: [{ at: 'bilgin.mikrofon', label: 'Kaydı başlatır' }]
      },
      {
        id: 'duzelt', anchor: 'bilgin.mikrofon', lit: ['bilgin.yazma'], title: 'Metin önce size gelir',
        text: 'Konuşmanız yazma alanına yazı olarak eklenir, kendiliğinden gönderilmez. Özel adları, kodları ve tarihleri düzeltin; sonra siz gönderin.',
        marks: [{ at: 'bilgin.yazma', x: .3, y: .3, label: 'Düzeltilebilir metin' }, { at: 'bilgin.gonder', label: 'Göndermek size kalır' }]
      },
      {
        id: 'ses', anchor: 'bilgin.mikrofon', lit: ['bilgin.yazma'], title: 'Sesiniz nereye gidiyor?',
        text: 'Ses, yazıya çevrilmek için kurumun yapay zekâ hizmetine iletilir. Rota ses kaydını saklamaz.',
        marks: []
      }
    ]
  }
];

export const outcome = 'Uzun soruları artık yazmak yerine anlatabilirsiniz.';
export const empty = 'Sesle yazma kurulumunuzda açık değil ya da tarayıcınız desteklemiyor. Açıldığında yazma alanında bir mikrofon görürsünüz.';
