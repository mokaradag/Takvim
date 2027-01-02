/** Ana sayfanın turu. */
export const chapters = [
  {
    title: 'Kapsam',
    steps: [
      {
        id: 'odak', anchor: 'ozet.odak', title: 'Kimin işine bakıyorsunuz?',
        text: 'Seçim bütün sayfayı değiştirir. Yetkiniz aynı kalır; yalnızca neyin özetleneceğini belirlersiniz.',
        marks: [{ at: 'ozet.odak', x: .15, y: .9, label: 'Size atananlar' }, { at: 'ozet.odak', x: .5, y: .9, label: 'Ekibinizin işleri' }, { at: 'ozet.odak', x: .85, y: .9, label: 'Proje proje durum' }]
      },
      {
        id: 'donem', anchor: 'donem', title: 'Hangi tarihe, hangi aralığa göre?',
        text: '**Tüm görev tarihleri** plana ve gerçekleşene, **Termin** yalnızca termin gününe bakar. Sayı beklediğinizden azsa önce buraya göz atın.',
        marks: [{ at: 'donem.alan', y: .9, label: 'Hangi tarih?' }, { at: 'donem.hazir', x: .4, y: .9, label: 'Hazır aralıklar ve Özel' }]
      },
      {
        id: 'kurum', anchor: 'kurum', open: ['kurum > secim'], lit: ['kurum', 'secim.panel'], title: 'Birime göre daraltın', invite: 'Direktörlük listesini açın',
        text: 'Direktörlükten müdürlüğe, oradan birime inersiniz. Bu süzgeç Plan sayfalarıyla ortaktır; orada da seçili kalır.',
        marks: [{ at: 'secim.ara', x: .85, label: 'Uzun listede arama' }]
      }
    ]
  },
  {
    title: 'Sayılar',
    steps: [
      {
        id: 'kartlar', anchor: 'sayi:all', lit: ['sayi:all', 'sayi:overdue', 'sayi:done'], title: 'Her sayının arkasında bir liste var',
        text: 'Kartın üzerinde durunca ilk görevler belirir, basınca tamamı açılır. Altındaki küçük çizgi işin durumlara nasıl dağıldığını gösterir.',
        marks: [{ at: 'sayi:overdue', x: .5, y: .35, label: 'Termini geçmiş, bitmemiş işler' }, { at: 'sayi:done', x: .5, y: .35, label: 'Biten işler' }]
      },
      {
        id: 'pencere', anchor: 'sayi:all', open: ['sayi:all'], lit: ['pencere'], maxHeight: 210, title: 'Sayıyı açınca', invite: 'Toplam görev kartına basın',
        text: 'Listede arayın, sütun başlığından sıralayıp süzün. Görevin adına basınca görev penceresi açılır.',
        marks: [{ at: 'pencere.ara', x: .8, y: .9, label: 'Bu işlerin içinde arar' }, { at: 'pencere.liste > sutun.suz', y: .1, label: 'Sütunu süzer' }]
      }
    ]
  },
  {
    title: 'Bileşenler',
    steps: [
      {
        id: 'araclar', anchor: 'bilesen.cizim | bilesen:horizon', title: 'Grafiğin küçük düğmeleri',
        text: 'Üzerine gelince görünürler: hesabın nasıl yapıldığı, büyük görünüm ve çoğu grafikte aynı verinin tablosu.',
        marks: [{ at: 'bilesen.cizim > bilesen.tablo', y: .1, label: 'Satırlarıyla tablo' }, { at: 'bilesen.cizim > bilesen.buyut | bilesen:horizon > bilesen.buyut', y: .1, label: 'Büyük görünüm' }]
      },
      {
        id: 'buyuk', anchor: 'bilesen.cizim | bilesen:horizon', open: ['bilesen.cizim > bilesen.buyut | bilesen:horizon > bilesen.buyut'], lit: ['pencere'], title: 'Büyük görünümde okuyun', invite: 'Bir bileşeni büyütün',
        text: 'Çizimin üzerinde gezinince değerler okunur. Rakamları tek tek görmek için tablosu olan grafikte tablo düğmesine basın.',
        marks: [{ at: 'pencere > bilesen.tablo', y: .1, label: 'Çizim ile tablo arasında geçer' }]
      },
      {
        id: 'katalog', anchor: 'duzenle', open: ['duzenle'], lit: ['duzenle.katalog'], demo: 'duzen', title: 'Sayfayı kendinize göre kurun', invite: 'Düzenle’ye basın',
        text: 'Listeden bileşen ekleyin ya da hazır bir düzenle başlayın. Hoşunuza gitmezse geri alabilirsiniz.',
        marks: [{ at: 'duzenle.hazir', x: .3, y: .1, label: 'Sade, Varsayılan, Ayrıntılı' }, { at: 'duzenle.bicim', x: 0, y: .5, label: 'Kartların görünüşü' }]
      },
      {
        id: 'tasima', anchor: 'duzenle', open: ['duzenle'], lit: ['bilesen'], title: 'Taşıyın, büyütün, kaldırın', invite: 'Bir bileşeni tutamağından taşıyın',
        text: 'Tutamaktan sürükleyin ya da tutamak odaktayken ok tuşlarını kullanın. Değişiklik yalnızca sizin ana sayfanızdadır.',
        marks: [{ at: 'bilesen > duzenle.tut', y: .1, label: 'Taşır' }, { at: 'bilesen > duzenle.boyut', y: .1, label: 'Boyunu değiştirir' }, { at: 'bilesen > duzenle.kaldir', y: .1, label: 'Kaldırır' }]
      }
    ]
  }
];

export const outcome = 'Ana sayfa artık sizin sorularınıza göre kuruldu sayılır.';
