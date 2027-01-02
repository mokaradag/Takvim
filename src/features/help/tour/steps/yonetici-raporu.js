/** Yönetici Raporu turu. Rapor oluşturmaz, onaylamaz; yalnızca yolu gösterir. */
export const chapters = [
  {
    title: 'Hazırlama',
    steps: [
      {
        id: 'asamalar', anchor: 'rapor.asamalar', title: 'Rapor beş adımda çıkar',
        text: 'Taslağı Bilgin yazar; düzenleyen, inceleyen ve onaylayan sizsiniz. Bir adım hazır olmadan sonraki açılmaz.',
        marks: [{ at: 'rapor.asama:yapilandir', y: .9, label: 'Kapsamı seçin' }, { at: 'rapor.asama:duzenle', y: .9, label: 'Metni düzeltin' }, { at: 'rapor.asama:indir', y: .9, label: 'Word belgesi' }]
      },
      {
        id: 'ayarlar', anchor: 'rapor.ayarlar', title: 'Önce kapsam ve dönem',
        text: 'Türü, dönemi ve bölümleri seçin. Yanındaki belge seçtiklerinizi hemen gösterir; daha hiçbir şey yazdırılmamıştır.',
        marks: [{ at: 'rapor.panel:kaynaklar', y: .2, label: 'Dayanacağı kaynaklar' }, { at: 'rapor.panel:yapi', y: .2, label: 'Bölümler ve sıraları' }]
      },
      {
        id: 'olustur', anchor: 'rapor.olustur', title: 'Oluşturun, işinize dönün',
        text: 'Hazırlanırken başka sayfalarda çalışabilirsiniz; menüdeki işaret sürdüğünü gösterir. Taslak en çok 60 dakika saklanır.',
        marks: [{ at: 'rapor.olustur', y: .9, label: 'Taslağı hazırlatır' }]
      }
    ]
  },
  {
    title: 'İnceleme',
    steps: [
      {
        id: 'incele', anchor: 'rapor.asama:incele', lit: ['rapor.asama:duzenle', 'rapor.asama:incele'], demo: 'rapor', title: 'Her bölümü kanıtıyla okuyun',
        text: 'Bölümü dayandığı kayıtlarla karşılaştırıp inceledim diye işaretleyin. Sonradan değişen bölüm yeniden incelenir, ötekiler kalır.',
        marks: [{ at: 'rapor.asama:incele', y: .9, label: 'Metin ve kanıt yan yana' }]
      }
    ]
  },
  {
    title: 'İndirme',
    steps: [
      {
        id: 'indir', anchor: 'rapor.asama:indir', title: 'Onay olmadan belge çıkmaz',
        text: 'Beyanı işaretleyip **Raporu onayla**’ya basınca Word belgesi indirilebilir. Sayılar Rota’dan gelir, elle değiştirilmez.',
        marks: [{ at: 'rapor.asama:indir', y: .9, label: 'Yalnızca onaydan sonra' }]
      }
    ]
  }
];

export const outcome = 'Raporu artık hazırlatıp, kanıtıyla okuyup onaylayabilirsiniz.';
export const empty = 'Rapor ekranı şu an açık değil; yalnızca Gerçek Sistem verisiyle çalışır. Açıldığında turu yeniden başlatın.';
