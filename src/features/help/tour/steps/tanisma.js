/** Rota’yla tanışma: ilk kullanımda önerilen kısa tur. */
export const chapters = [
  {
    title: 'Genel bakış',
    steps: [
      {
        id: 'ne', anchor: 'ozet.baslik', title: 'Kim, neyi, ne zamana kadar yapacak?',
        text: 'Rota bu sorunun yanıtını tek kayıtta tutar. Ana sayfa size bugünkü özetini verir: geciken, bu hafta biten ve sırada bekleyen işler.',
        marks: [{ at: 'ozet.baslik', x: .05, y: .92, label: 'Bugünün özeti' }]
      },
      {
        id: 'sayfalar', anchor: 'kenar.sayfalar', title: 'Aynı işler, farklı sorular',
        text: 'Plan işin kendisidir, Raporlar geriye, Karar Destek ileriye bakar. Görev her sayfada aynı görevdir; birinde değişen ötekinde de değişir.',
        marks: [{ at: 'kenar.sayfa:plan', x: .96, label: 'Ne yapılacak?' }, { at: 'kenar.sayfa:rapor', x: .96, label: 'Nasıl gitti?' }, { at: 'kenar.sayfa:karar', x: .96, label: 'Nereye gidiyor?' }]
      },
      {
        id: 'calisan', for: ['member'], anchor: 'kenar.sayfa:plan', lit: ['kenar.sayfa:plan', 'kenar.sayfa:talepler'], title: 'Gününüz en çok Plan’da geçer',
        text: 'Liste’de işinizi bulur, Takvim’de haftanızı görür, Kanban’da durumunu değiştirirsiniz. Terminle ilgili bir isteğiniz olursa yanıtı Talepler’e düşer.',
        marks: [{ at: 'kenar.sayfa:plan', x: .96, label: 'İşleriniz ve tarihleri' }, { at: 'kenar.sayfa:talepler', x: .96, label: 'İstekler ve yanıtlar' }]
      },
      {
        id: 'lider', for: ['lead'], anchor: 'kenar.sayfa:kisi', lit: ['kenar.sayfa:kisi', 'kenar.sayfa:talepler'], title: 'Ekibiniz için iki sayfa',
        text: 'Ekip, kimin hangi hafta dolduğunu gösterir. Talepler, kararınızı bekleyen tarih isteklerini toplar.',
        marks: [{ at: 'kenar.sayfa:kisi', x: .96, label: 'Kimin yükü artıyor?' }, { at: 'kenar.sayfa:talepler', x: .96, label: 'Kararınızı bekleyenler' }]
      },
      {
        id: 'mudur', for: ['manager'], anchor: 'kenar.sayfa:kisi', lit: ['kenar.sayfa:rapor', 'kenar.sayfa:karar', 'kenar.sayfa:kisi'], title: 'Müdürlüğünüz için üç sayfa',
        text: 'Ekip yükün dağılımını, Raporlar teslimin gidişini, Karar Destek önünüzdeki haftaları gösterir. Sayıların hepsinden göreve inebilirsiniz.',
        marks: [{ at: 'kenar.sayfa:kisi', x: .96, label: 'Yükün dağılımı' }, { at: 'kenar.sayfa:rapor', x: .96, label: 'Teslimin gidişi' }, { at: 'kenar.sayfa:karar', x: .96, label: 'Önümüzdeki haftalar' }]
      },
      {
        id: 'direktor', for: ['director', 'sector'], anchor: 'kenar.sayfa:rapor', lit: ['kenar.sayfa:rapor', 'kenar.sayfa:karar', 'kenar.sayfa:yonetici-raporu'], title: 'Resmin bütünü için',
        text: 'Raporlar dönemi, Karar Destek gidişi özetler. Yönetici Raporu yetkiniz açıksa aynı veriden onaylayıp indirebileceğiniz bir belge hazırlar.',
        marks: [{ at: 'kenar.sayfa:rapor', x: .96, label: 'Dönemin özeti' }, { at: 'kenar.sayfa:karar', x: .96, label: 'Gidişin öngörüsü' }, { at: 'kenar.sayfa:yonetici-raporu', x: .96, label: 'Kurumsal belge' }]
      },
      {
        id: 'sorumlu', for: ['projectLead'], anchor: 'kenar.sayfa:wbs', lit: ['kenar.sayfa:wbs'], title: 'Projenizin evi Projeler sayfası',
        text: 'Projenize basınca durumu, ekibi ve ana dalları açılır. Yapı ile Gantt’a da oradan geçersiniz.',
        marks: [{ at: 'kenar.sayfa:wbs', x: .96, label: 'Durum, ekip ve tanım' }]
      },
      {
        id: 'ara', anchor: 'kenar.ara', title: 'Aradığınızı adıyla bulun',
        text: 'Görevin, sayfanın ya da komutun adını yazın; `Enter` açar. Nerede olursanız olun `Ctrl` `K` aynı kutuyu getirir.',
        marks: [{ at: 'kenar.ara', x: .9, label: 'Görev, sayfa ve komut' }]
      },
      {
        id: 'bilgin', anchor: 'bilgin.ac', title: 'Bulamadığınızı Bilgin’e sorun',
        text: 'Bilgin sorunuzu görebildiğiniz kayıtlardan yanıtlar ve dayandığı kaynağı gösterir. Kayıtlarınızı değiştirmez.',
        marks: [{ at: 'bilgin.ac', x: .9, label: 'Konuşmayı açar' }]
      },
      {
        id: 'yardim', anchor: 'ust.yardim', open: ['ust.yardim'], lit: ['ust.yardim', 'acilan'], title: 'Takıldığınız sayfada bu simgeye basın',
        text: 'O sayfanın turu, bölümleri ve yazısı buradan açılır. Bütün turlar, adınızın altındaki menüde duran Kullanım Rehberi’nde.',
        marks: [{ at: 'ust.yardim', y: .9, label: 'Her sayfada aynı yerde' }]
      }
    ]
  }
];

export const outcome = 'Hazırsınız. Gerisini kullanırken öğrenirsiniz.';
