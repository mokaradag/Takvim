/** Ayarlar sayfasının turu. */
export const chapters = [
  {
    title: 'Bölümler',
    steps: [
      {
        id: 'bolumler', anchor: 'ayar.bolumler', title: 'Ayarlar yalnızca sizi etkiler',
        text: 'Seçtiğiniz anda uygulanır ve bu tarayıcıda saklanır. Başka bir bilgisayarda yeniden seçmeniz gerekir.',
        marks: [{ at: 'ayar.sekme:gorunum', x: .9, label: 'Tema ve yazı' }, { at: 'ayar.sekme:duzen', x: .9, label: 'Sayfaların düzeni' }, { at: 'ayar.sekme:gorev', x: .9, label: 'Görev penceresi' }]
      },
      {
        id: 'gorunum', anchor: 'ayar.sekme:gorunum', open: ['ayar.sekme:gorunum'], lit: ['ayar.bolum:gorunum'], title: 'Görünüm',
        text: 'Gözünüz yoruluyorsa yazıyı büyütün, metin soluk geliyorsa **Yüksek karşıtlık**’ı açın. Hareket istemiyorsanız **Animasyonlar**’ı kapatın; turlar da durağan oynar.',
        marks: [{ at: 'ayar.satir:yazi', x: .02, label: 'Okunaklı boyut' }, { at: 'ayar.satir:karsitlik', x: .02, label: 'Belirgin sınırlar' }]
      },
      {
        id: 'duzen', anchor: 'ayar.sekme:duzen', open: ['ayar.sekme:duzen'], lit: ['ayar.bolum:duzen'], title: 'Düzen',
        text: 'Hemen her sayfanın başka bir düzeni vardır; küçük çizimler farkı önceden gösterir.',
        marks: [{ at: 'ayar.satir:widgetStyle', x: .02, label: 'Kartların çizimi' }]
      },
      {
        id: 'baslangic', anchor: 'ayar.sekme:baslangic', open: ['ayar.sekme:baslangic'], lit: ['ayar.bolum:baslangic'], title: 'Başlangıç',
        text: 'Rota hangi sayfayla açılsın, ana sayfa önce kimin işini özetlesin? Karşılama adımlarını da buradan yeniden açarsınız.',
        marks: [{ at: 'ayar.satir:acilis', x: .02, label: 'İlk açılan sayfa' }, { at: 'ayar.satir:karsilama', x: .02, label: 'Karşılamayı yeniden açar' }]
      },
      {
        id: 'gorev', anchor: 'ayar.sekme:gorev', open: ['ayar.sekme:gorev'], lit: ['ayar.bolum:gorev'], title: 'Görev',
        text: 'Yeni görevin varsayılan süresini ve pencerenin Sade mi Ayrıntılı mı açılacağını burada belirleyin.',
        marks: [{ at: 'ayar.satir:sure', x: .02, label: 'Bitiş önerisi' }, { at: 'ayar.satir:pencere', x: .02, label: 'Sade ya da Ayrıntılı' }]
      },
      {
        id: 'zeka', anchor: 'ayar.sekme:yapay-zeka', open: ['ayar.sekme:yapay-zeka'], lit: ['ayar.bolum:yapay-zeka'], title: 'Yapay zekâ',
        text: 'Yanıtların uzunluğunu, Bilgin’in nerede açılacağını ve sesle yazmanın görünümünü seçersiniz.',
        marks: [{ at: 'ayar.satir:yer', x: .02, label: 'Tam sayfa ya da yanda' }, { at: 'ayar.satir:yanit', x: .02, label: 'Kısa ya da ayrıntılı' }]
      },
      {
        id: 'sifirla', anchor: 'ayar.varsayilan', title: 'Karıştıysa başa dönün',
        text: 'Bütün tercihleri ilk hâline getirir; önce onay ister. Görevlerinize ve tur ilerlemenize dokunmaz.',
        marks: [{ at: 'ayar.varsayilan', y: .9, label: 'Yalnızca tercihler sıfırlanır' }]
      }
    ]
  }
];

export const outcome = 'Aradığınız tercihin hangi bölümde durduğunu artık biliyorsunuz.';
