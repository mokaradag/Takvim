/** Görev oluşturma turu. Pencere açılır ama hiçbir alan doldurulmaz, görev kaydedilmez. */
const COMPOSER = ['gorev.yeni'];
const DETAILED = ['gorev.yeni', 'gorev.bicim:true'];

export const chapters = [
  {
    title: 'Pencere',
    steps: [
      {
        id: 'ac', anchor: 'gorev.yeni', title: 'Artıya her sayfadan basabilirsiniz',
        text: 'Yeni görev penceresi bulunduğunuz sayfanın üstünde açılır; kapatınca kaldığınız yerdesiniz.',
        marks: [{ at: 'gorev.yeni', y: .9, label: 'Yeni görev' }]
      },
      {
        id: 'baslik', anchor: 'gorev.yeni', open: COMPOSER, lit: ['gorev.baslik'], title: 'Zorunlu olan yalnızca ad', invite: 'Görev adına @ yazıp bir kişi seçin',
        text: 'Yazarken `@` kişi, `#` proje, `!` öncelik önerir. Seçtiğiniz öneri ilgili alana geçer, adı kalabalıklaştırmaz.',
        marks: [{ at: 'gorev.baslik', x: .3, y: .8, label: 'Ne yapılacak?' }]
      },
      {
        id: 'alanlar', anchor: 'gorev.yeni', open: COMPOSER, lit: ['gorev.proje', 'gorev.termin', 'gorev.kisi'], title: 'Nerede, ne zamana, kim?',
        text: 'Termin işin teslim günüdür. Birden çok sorumlu seçebilirsiniz; iş hepsinin listesinde görünür.',
        marks: [{ at: 'gorev.terminkisa', x: .5, y: .5, label: 'Bugün, Yarın, Haftaya' }, { at: 'gorev.proje', x: .8, label: 'Projesi' }, { at: 'gorev.kisi', x: .8, label: 'Ad ya da sicille arayın' }]
      },
      {
        id: 'kaydet', anchor: 'gorev.yeni', open: COMPOSER, lit: ['gorev.kaydet'], title: 'Arka arkaya görev girin',
        text: '**Oluştur ve yenisine geç** kaydeder ve boş bir pencere açar; proje seçiminiz korunur. Yanlışlıkla açtığınız boş pencere iz bırakmadan kapanır.',
        marks: [{ at: 'gorev.kaydet', x: .8, y: .1, label: 'Kaydeder' }, { at: 'gorev.kaydet', x: .2, y: .1, label: 'Kaydeder, yenisini açar' }]
      }
    ]
  },
  {
    title: 'Plan ayrıntısı',
    steps: [
      {
        id: 'ayrintili', anchor: 'gorev.yeni', open: DETAILED, lit: ['gorev.bicim:false', 'gorev.bicim:true'], title: 'Gerektiğinde ayrıntıya inin', invite: 'Sade ile Ayrıntılı arasında geçin',
        text: '**Ayrıntılı** plan alanlarını açar; yazdıklarınız yerinde kalır. Hep böyle açılsın isterseniz **Varsayılan yap**’a basın.',
        marks: [{ at: 'gorev.bicim:true', y: .9, label: 'Plan alanlarını açar' }]
      },
      {
        id: 'plan', anchor: 'gorev.yeni', open: DETAILED, lit: ['gorev.tarihler', 'gorev.paket'], title: 'Plan tarihi ile termin aynı şey değil',
        text: 'Plan, işi ne zaman yapacağınızdır; termin, en geç ne zaman teslim edeceğinizdir. İş paketi, görevin proje ağacındaki yeridir.',
        marks: [{ at: 'gorev.tarihler', x: .75, y: .2, label: 'Çalışma günleri' }, { at: 'gorev.paket', x: .8, label: 'Ağaçtaki yeri' }]
      },
      {
        id: 'tekrar', anchor: 'gorev.yeni', open: DETAILED, lit: ['gorev.tekrar', 'gorev.iliskiler'], title: 'Düzenli ve birbirine bağlı işler',
        text: '**Tekrar**, yalnızca size atanan iş için açılır. **İlişkiler**’de bu işten önce bitmesi gerekeni, yani öncülünü seçersiniz.',
        marks: [{ at: 'gorev.tekrar', x: .2, y: .3, label: 'Her hafta, her ay' }, { at: 'gorev.iliskiler', x: .2, y: .3, label: 'Önce ne bitmeli?' }]
      }
    ]
  }
];

export const outcome = 'Görevi artık bir satırla açıp gerektiğinde ayrıntılandırabilirsiniz.';
