/** Ekip yükünü dengeleme turu. Hiçbir işi devretmez. */
export const chapters = [
  {
    title: 'Yük haritası',
    steps: [
      {
        id: 'harita', anchor: 'ekip.harita', lit: ['ekip.harita'], title: 'Kim, hangi hafta dolu?',
        text: 'Satır boyunca okuyun: bir kişi haftalarca koyu kalıyorsa iş ona yığılmıştır. Sayı iş adedidir, saat değildir.',
        marks: [{ at: 'ekip.hucre', label: 'En dolu gündeki açık iş' }]
      },
      {
        id: 'cakisma', anchor: 'ekip.sayilar', title: 'Yalnızca sayıya bakmayın',
        text: 'Teslim çakışması, aynı kişinin aynı gün birden çok iş teslim edeceğini söyler. Sayı az olsa da o gün zor geçer. İzinler hesaba katılmaz.',
        marks: [{ at: 'ekip.cakisma', y: .9, label: 'Aynı güne düşen teslimler' }]
      },
      {
        id: 'dengele', anchor: 'ekip.dengele', demo: 'yuk', title: 'Kaydırmadan önce deneyin',
        text: 'Düğme sizi Karar Destek’e götürür. Orada önerinin sonucunu görürsünüz; hiçbir iş kendiliğinden yer değiştirmez.',
        marks: [{ at: 'ekip.dengele', y: .9, label: 'Öneriyi açar' }]
      }
    ]
  },
  {
    title: 'Öngörü',
    steps: [
      {
        id: 'birikme', view: 'karar', anchor: 'karar.baslik', lit: ['karar.baslik', 'karar.cizim'], needs: 'karar.cizim', title: 'Yoğunluk geçici mi, kalıcı mı?',
        text: 'Çizgi iniyorsa yoğunluk kendiliğinden geçer. Yükseliyorsa iş, ekibin bitirdiğinden hızlı geliyor demektir; dengelemek tek başına yetmez.',
        marks: [{ at: 'karar.cizim', x: .7, y: .4, label: 'Önünüzdeki haftalar' }]
      },
      {
        id: 'oneri', view: 'karar', anchor: 'karar.alan:balance', open: ['karar.alan:balance'], lit: ['karar.baslik', 'karar.cizim'], needs: 'karar.cizim', title: 'Öneriyi okuyun', invite: 'Öneri ile bugünü karşılaştırın',
        text: 'Kaç iş taşınınca gecikmenin ne kadar azalacağı başlıkta yazar. Bugün ile öneriyi aynı çizimde karşılaştırın.',
        marks: [{ at: 'karar.cizim', x: .3, y: .3, label: 'Kişi başına önümüzdeki iş' }]
      },
      {
        id: 'devret', view: 'karar', anchor: 'karar.alan:balance', open: ['karar.alan:balance'], lit: ['bilesen'], title: 'Son söz sizin',
        text: '**Devret** işi tek tek aktarır ve her zamanki atama yetkisiyle çalışır. Önerinin bilmediği bir neden varsa o işi atlayın.',
        marks: [{ at: 'bilesen', x: .1, y: .3, label: 'Önerilen işler' }]
      }
    ]
  }
];

export const outcome = 'Yükü artık hissederek değil, görerek dağıtırsınız.';
