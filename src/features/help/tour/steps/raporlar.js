/** Raporlar sayfasının turu: Çözümleme. */
export const chapters = [
  {
    title: 'Dönem',
    steps: [
      {
        id: 'donem', anchor: 'donem', lit: ['donem'], title: 'Önce dönemi seçin',
        text: 'Seçtiğiniz aralık sayfadaki bütün bileşenlere birlikte uygulanır. İki dönemi karşılaştırırken ikisinin de aynı uzunlukta olmasına bakın.',
        marks: [{ at: 'donem.hazir', x: .5, y: .9, label: 'Hazır aralıklar' }, { at: 'donem.alan', y: .9, label: 'Hangi tarihe göre?' }]
      },
      {
        id: 'ozet', anchor: 'rapor.baslik', title: 'Dönem tek cümlede',
        text: 'Başlık durumu özetler; altındaki satır kaç görevin sayıldığını, hangilerinin tarihi eksik olduğu için dışarıda kaldığını söyler.',
        marks: [{ at: 'rapor.baslik', x: .2, y: .95, label: 'Neler sayıldı, neler sayılmadı' }]
      }
    ]
  },
  {
    title: 'Göstergeler',
    steps: [
      {
        id: 'sayilar', anchor: 'sayi:completion', lit: ['sayi:completion', 'sayi:onTime', 'sayi:cycle', 'sayi:open'], title: 'Dört sayı, dört soru',
        text: 'Ne kadarı bitti, kaçı zamanında, kaç günde ve geriye ne kaldı? Çevrim süresi, gerçekleşen başlangıçtan bitişe geçen takvim günüdür.',
        marks: [{ at: 'sayi:completion', x: .6, y: .35, label: 'Ne kadarı bitti?' }, { at: 'sayi:onTime', x: .6, y: .35, label: 'Kaçı zamanında?' }, { at: 'sayi:cycle', x: .6, y: .35, label: 'Kaç günde?' }]
      },
      {
        id: 'ac', anchor: 'sayi:onTime', open: ['sayi:onTime'], lit: ['pencere'], title: 'Oranın arkasındaki işler', invite: 'Zamanında teslim kartına basın',
        text: 'Karta basınca hesaba giren görevler açılır. Uzun çizgi (—) sıfır değildir; o dönem için hesaplanamadığını gösterir.',
        marks: [{ at: 'pencere.ara', x: .8, label: 'Bu işlerin içinde arar' }, { at: 'pencere.kapat', y: .1, label: 'Kapatır' }]
      },
      {
        id: 'grafik', anchor: 'bilesen.cizim', open: ['bilesen.cizim > bilesen.buyut'], lit: ['pencere'], title: 'Grafiği büyütün, tablosunu açın', invite: 'Bir grafiği büyütün',
        text: 'Çizimin üzerinde gezinin ya da ok tuşlarını kullanın; o günün değeri okunur. Tablo düğmesi aynı veriyi sütunlarıyla verir.',
        marks: [{ at: 'pencere > bilesen.tablo', y: .1, label: 'Çizim ile tablo arasında geçer' }]
      }
    ]
  },
  {
    title: 'Bölümler',
    steps: [
      {
        id: 'sayfalar', anchor: 'rapor.sayfa', demo: 'yuk', title: 'Sorunuza uygun bölümü seçin',
        text: '**Genel** bütünü, **Teslim** sözlerin tutulup tutulmadığını, **Risk** geciken ve sıkışan işi, **Projeler** projelerin karşılaştırmasını verir.',
        marks: [{ at: 'rapor.sayfa > secenek:delivery', y: .9, label: 'Zamanında mı?' }, { at: 'rapor.sayfa > secenek:risk', y: .9, label: 'Nerede sıkışıyor?' }]
      },
      {
        id: 'duzenle', anchor: 'duzenle', open: ['duzenle'], lit: ['duzenle.katalog'], title: 'Her bölüm sizin olsun', invite: 'Düzenle’ye basın',
        text: 'Bileşen ekleyin, sırasını ve boyunu değiştirin. Her bölümün düzeni ayrı saklanır.',
        marks: [{ at: 'duzenle.bilesenler', x: .5, y: .02, label: 'Eklenebilen bileşenler' }]
      },
      {
        id: 'hareketler', anchor: 'rapor.sekme:activities', lit: ['rapor.sekmeler'], title: 'Sayı neden değişti?',
        text: 'Yanındaki **Görev Hareketleri** kimin neyi ne zaman değiştirdiğini gösterir. Onun da kendi turu var.',
        marks: [{ at: 'rapor.sekme:activities', y: .9, label: 'Değişikliklerin kaydı' }]
      }
    ]
  }
];

export const outcome = 'Dönemin sayılarını artık arkasındaki işlerle birlikte okursunuz.';
