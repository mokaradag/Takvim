/** Karar Destek turu. Üç düzenden hangisi seçiliyse onun denetimlerini anlatır. */
export const chapters = [
  {
    title: 'Ufuk',
    steps: [
      {
        id: 'kapsam', anchor: 'karar.kapsam', title: 'Kimin önündeki haftalar?',
        text: 'Kapsamı ve süreyi seçin; bütün sayfa ona göre hesaplanır. Yanındaki güven notu, sonucun kaç haftalık geçmişe dayandığını açar.',
        marks: [{ at: 'karar.kapsam', x: .1, y: .1, label: 'İşlerim, Ekibim, Tümü' }, { at: 'karar.guven', x: .3, y: .9, label: 'Ne kadar güvenilir?' }]
      },
      {
        id: 'yanit', anchor: 'karar.baslik', title: 'Başlıktaki cümle, yanıttır',
        text: 'Önce cümleyi okuyun, sonra çizime bakın. Geçmiş yetmiyorsa sayı yerine “yetersiz veri” yazar; bu, sıfır demek değildir.',
        marks: [{ at: 'karar.baslik', x: .2, y: .9, label: 'Sayfanın yanıtı' }, { at: 'karar.alan:scenario', y: .9, label: 'Varsayım deneme' }]
      },
      {
        id: 'cizim', anchor: 'karar.cizim', demo: 'ongoru', title: 'Çizgi tahmin, alan belirsizliktir',
        text: 'Kesik çizgi orta tahmindir. Koyu alan %50, açık alan %80 olasılıklı aralıktır; alan genişledikçe geleceği söylemek zorlaşır.',
        marks: [{ at: 'karar.cizim', x: .3, y: .4, label: 'Olanlar' }, { at: 'karar.cizim', x: .8, y: .4, label: 'Olabilecekler' }]
      },
      {
        id: 'katman', anchor: 'karar.katman', open: ['karar.katman'], lit: ['karar.katman', 'karar.katmanlar'], title: 'Çizime katman ekleyin', invite: 'Katmanlar’a basın',
        text: 'Gelen ve biten işleri, teslimleri ya da kolların yükünü aynı zaman çizgisine ekleyebilirsiniz.',
        marks: [{ at: 'karar.katmanlar', x: .1, label: 'Neler çizilsin?' }]
      },
      {
        id: 'sorular', anchor: 'karar.sorular', lit: ['karar.sorular', 'karar.soru'], title: 'Soruyu seçin, kanıtını okuyun',
        text: 'Soldaki her soru, altında o anki yanıtını taşır. Basınca çizimi ve hesabı sağda açılır.',
        marks: [{ at: 'karar.sorular', y: .2, label: 'Sorular ve kısa yanıtları' }]
      }
    ]
  },
  {
    title: 'Varsayım',
    steps: [
      {
        id: 'kollar', anchor: 'karar.alan:scenario', open: ['karar.alan:scenario'], lit: ['karar.kollar'], title: 'Şöyle olursa ne olur?', invite: 'Bir sürgüyü oynatın',
        text: 'Gelen işi, tempoyu, tek seferlik ek işi ya da birkaç kişinin yokluğunu deneyin. Çizim bugünkü gidişi yanında tutar.',
        marks: [{ at: 'karar.senaryolar', x: .3, y: .2, label: 'En çok üç senaryo' }, { at: 'karar.hazir', x: .3, label: 'Geçmişinizden başlangıçlar' }]
      },
      {
        id: 'guvenli', anchor: 'karar.alan:scenario', open: ['karar.alan:scenario'], lit: ['karar.cizim', 'karar.kollar'], title: 'Denemek serbest',
        text: 'Senaryolar hiçbir görevi değiştirmez, kaydedilmez ve kimseyle paylaşılmaz. Sayfa kapanınca silinir.',
        marks: []
      }
    ]
  },
  {
    title: 'Risk',
    steps: [
      {
        id: 'yanitlar', anchor: 'karar.yanitlar', title: 'Hangi işler gecikebilir?',
        text: 'Kalan cümleler riskli teslimi ve işin biriktiği yeri söyler. Ayrıntıları aşağıdaki **Kanıtlar** bölümündedir.',
        marks: [{ at: 'karar.yanitlar', x: .1, y: .9, label: 'Risk bir bakışta' }]
      },
      {
        id: 'kanit', anchor: 'bilesen.cizim | bilesen', title: 'Olasılıktan göreve inin',
        text: 'Teslim satırı görevi, yanındaki olasılık dayandığı benzer işleri açar. Olasılık kesinlik değildir; önce neye dayandığına bakın.',
        marks: [{ at: 'bilesen.cizim > bilesen.tablo', y: .1, label: 'Aynı verinin tablosu' }]
      },
      {
        id: 'dengele', for: ['lead', 'manager', 'director', 'sector'], anchor: 'karar.alan:balance', open: ['karar.alan:balance'], lit: ['karar.baslik', 'karar.cizim'], title: 'İş yer değiştirirse', invite: 'Dengeleme önerisine bakın',
        text: 'Öneri, hangi işin kime geçince gecikmenin ne kadar azalacağını gösterir. Aktarmaya siz karar verirsiniz; her iş tek tek devredilir.',
        marks: [{ at: 'karar.cizim', x: .3, y: .3, label: 'Kişi başına önümüzdeki iş' }]
      }
    ]
  }
];

export const outcome = 'Önünüzdeki haftalar için artık tahminle değil, aralıkla konuşabilirsiniz.';
