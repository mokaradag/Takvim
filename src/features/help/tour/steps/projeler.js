/** Projeler sayfasının turu. Seçili proje varsa sayfada liste yerine o projenin sayfası durur. */
export const chapters = [
  {
    title: 'Liste',
    steps: [
      {
        id: 'ara', anchor: 'proje.ara', lit: ['proje.ara', 'proje.tur', 'proje.biten'], title: 'Projeyi adıyla, koduyla ya da sorumlusuyla bulun',
        text: 'Tür seçimi listeyi tek bir proje türüne indirir. Biten projeler, siz istemedikçe listede yer kaplamaz.',
        marks: [{ at: 'proje.ara', x: .8, y: .9, label: 'Yazdıkça süzer' }, { at: 'proje.tur', x: .8, y: .9, label: 'Tek bir tür' }, { at: 'proje.biten', y: .9, label: 'Tamamlananları gösterir' }]
      },
      {
        id: 'satir', anchor: 'proje.satir', title: 'Her satır bir projenin durumu',
        text: 'Geciken sayısı ve ilerleme yan yana okunur. Satıra basınca projenin kendi sayfası açılır.',
        marks: [{ at: 'proje.satir', x: .12, label: 'Projeyi açar' }, { at: 'proje.satir > proje.deger:late', label: 'Geciken' }, { at: 'proje.satir > proje.deger:progress', x: .4, label: 'İlerleme' }]
      },
      {
        id: 'sutun', anchor: 'proje.liste > sutun', lit: ['proje.liste > sutun:late', 'proje.liste > sutun:lead'], title: 'En riskli projeyi üste alın',
        text: 'Sütunun adı sıralar, huni süzer. **Geciken**’e göre sıralayınca önce konuşulması gereken projeler üste çıkar.',
        marks: [{ at: 'proje.liste > sutun:late > sutun.sirala', y: .1, label: 'Ad: sıralar' }, { at: 'proje.liste > sutun:late > sutun.suz', y: .95, label: 'Huni: süzer' }]
      },
      {
        id: 'duzen', anchor: 'duzen', title: 'Listenin üç düzeni',
        text: 'Her düzen aynı projeleri farklı ayrıntıda gösterir. **Odak**, seçtiğiniz projenin özetini listenin yanında açar.',
        marks: [{ at: 'duzen > secenek:odak', y: .9, label: 'Liste ve özet yan yana' }]
      },
      {
        id: 'toplam', anchor: 'proje.toplam', title: 'Görünenin toplamı',
        text: 'Alttaki sayılar yalnızca süzgeçten geçen projeleri toplar. Süzgeç kalmışsa temizleme düğmesi de burada belirir.',
        marks: [{ at: 'proje.toplam', x: .1, y: .2, label: 'Proje, açık görev ve geciken' }]
      }
    ]
  },
  {
    title: 'Proje sayfası',
    steps: [
      {
        id: 'sekmeler', anchor: 'proje.ad | proje.sekmeler', open: ['proje.ad'], lit: ['proje.geri', 'proje.sekmeler'], title: 'Bir projenin her şeyi tek sayfada', invite: 'Bir projenin adına basın',
        text: '**Özet** durumu, **Ekip** kişi başına haftalık yükü, **Tanım** kimlik bilgilerini ve etiketleri taşır.',
        marks: [{ at: 'proje.geri', y: .9, label: 'Listeye döner' }, { at: 'proje.sekme:ekip', y: .9, label: 'Kim ne kadar dolu?' }, { at: 'proje.sekme:tanim', y: .9, label: 'Bilgiler ve etiketler' }]
      },
      {
        id: 'ozet', anchor: 'proje.ad | proje.sayilar', open: ['proje.ad'], lit: ['proje.sayilar', 'proje.dallar'], title: 'Gecikme hangi kolda?',
        text: 'Sayılara basınca arkasındaki görevler açılır. **Ana dallar** gecikmenin projenin neresinde toplandığını söyler; dala basınca Yapı’da açılır.',
        marks: [{ at: 'proje.sayilar', x: .12, label: 'Görevleri açar' }, { at: 'proje.dallar', x: .3, y: .3, label: 'Dalı Yapı’da açar' }]
      },
      {
        id: 'baglanti', anchor: 'proje.ad | proje.baglanti', open: ['proje.ad'], lit: ['proje.baglanti'], title: 'Aynı projeye başka yerden bakın',
        text: 'Öngörü, Gantt ve Yapı bu proje seçili olarak açılır; projeyi yeniden aramazsınız.',
        marks: [{ at: 'proje.baglanti', y: .9, label: 'Proje seçili kalır' }]
      }
    ]
  }
];

export const outcome = 'Hangi projenin ilgi beklediğini artık listeden seçebilirsiniz.';
