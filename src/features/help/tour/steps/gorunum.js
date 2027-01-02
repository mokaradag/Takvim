/** Rota'yı kendine göre kurma turu. Hiçbir tercihi değiştirmez. */
export const chapters = [
  {
    title: 'Görünüm',
    steps: [
      {
        id: 'tema', anchor: 'ayar.sekme:gorunum', open: ['ayar.sekme:gorunum'], lit: ['ayar.bolum:gorunum'], title: 'Gözünüze göre ayarlayın', invite: 'Temayı ya da yazı boyutunu değiştirin',
        text: 'Açık ya da koyu tema, vurgu rengi ve yazı boyutu bütün sayfalara birden uygulanır. **Yoğunluk** satır aralarını daraltır; ekrana daha çok iş sığar.',
        marks: [{ at: 'ayar.satir:tema', x: .02, label: 'Açık ya da koyu' }, { at: 'ayar.satir:yazi', x: .02, label: 'Okunaklı boyut' }, { at: 'ayar.satir:yogunluk', x: .02, label: 'Satır aralığı' }]
      },
      {
        id: 'karsitlik', anchor: 'ayar.sekme:gorunum', open: ['ayar.sekme:gorunum'], lit: ['ayar.satir:karsitlik', 'ayar.satir:hareket'], title: 'Daha net, daha sakin',
        text: '**Yüksek karşıtlık** sınırları ve ikincil metni belirginleştirir. **Animasyonlar** kapanınca geçişler ve turlar durağan olur.',
        marks: [{ at: 'ayar.satir:karsitlik', x: .02, label: 'Belirgin sınırlar' }, { at: 'ayar.satir:hareket', x: .02, label: 'Hareketi kapatır' }]
      }
    ]
  },
  {
    title: 'Düzen',
    steps: [
      {
        id: 'duzen', anchor: 'ayar.sekme:duzen', open: ['ayar.sekme:duzen'], lit: ['ayar.bolum:duzen'], title: 'Sayfaların başka düzenleri', invite: 'Bir sayfanın düzenini değiştirin',
        text: 'Küçük çizimler farkı önceden gösterir. Beğenmezseniz aynı yerden geri dönersiniz; verileriniz hiç değişmez.',
        marks: [{ at: 'ayar.satir:widgetStyle', x: .02, label: 'Kartların çizimi' }]
      },
      {
        id: 'acilis', anchor: 'ayar.sekme:baslangic', open: ['ayar.sekme:baslangic'], lit: ['ayar.bolum:baslangic'], title: 'Rota sizin sayfanızla açılsın',
        text: 'Gününüz Kanban’da geçiyorsa **Açılış sayfası**’nı Kanban yapın. **Günün özeti** bakmanız gereken bir iş varsa günün ilk açılışında belirir.',
        marks: [{ at: 'ayar.satir:acilis', x: .02, label: 'İlk açılan sayfa' }, { at: 'ayar.satir:ozet', x: .02, label: 'Günde bir kez' }]
      },
      {
        id: 'ana', anchor: 'ayar.bolumler', demo: 'duzen', title: 'Ana sayfayı yerinde düzenleyin',
        text: 'Ana sayfadaki **Düzenle** düğmesiyle bileşen ekler, taşır, kaldırırsınız. Liste’de **Sütunlar**, Gantt’ta **Görünüm** aynı işi görür.',
        marks: []
      }
    ]
  }
];

export const outcome = 'Rota artık sizin çalışma biçiminize göre açılacak.';
