/** Bağlantılar ve kritik yol turu. */
export const chapters = [
  {
    title: 'Bağlantı',
    steps: [
      {
        id: 'ok', anchor: 'gantt.baglar', lit: ['gantt.cizelge'], title: 'Ok, “önce bu bitsin” demektir',
        text: 'Okun başladığı iş öncül, vardığı iş ardıldır. Seçtiğiniz işin okları belirginleşir; zinciri böyle izlersiniz.',
        marks: [{ at: 'gantt.ok', label: 'Ardıl iş buradan başlar' }]
      },
      {
        id: 'tur', anchor: 'gantt.cizelge', title: 'Dört bağ, dört cümle',
        text: '**FS** biri bitince öteki başlar. **SS** birlikte başlarlar. **FF** birlikte biterler. **SF** biri başlayınca öteki biter. Çoğu iş FS ile bağlanır.',
        marks: []
      },
      {
        id: 'kayma', anchor: 'gantt.cizelge', demo: 'bag', title: 'Bir iş uzarsa ne olur?',
        text: 'Ardılın tarihi kendiliğinden değişmez. Plan değişikliğini kaydetmeden önce Gantt, ilişkisi bozulan işleri adıyla yazar; kararı siz verirsiniz.',
        marks: []
      },
      {
        id: 'hepsi', anchor: 'gantt.gorunum', open: ['gantt.gorunum'], lit: ['gantt.gorunum', 'acilan'], title: 'Bütün okları açın', invite: 'Bütün bağımlılıklar’ı açın',
        text: 'Kalabalık olmasın diye oklar ancak seçili iş için çizilir. Bütün ağı görmek istediğinizde buradan açarsınız.',
        marks: [{ at: 'gantt.katman:links', x: .02, label: 'Bütün oklar' }, { at: 'gantt.katman:critical', x: .02, label: 'Kritik çizgi' }]
      }
    ]
  },
  {
    title: 'Kritik yol',
    steps: [
      {
        id: 'kritik', anchor: 'gantt.kritik', lit: ['gantt.cizelge'], demo: 'kritik', title: 'Projeyi kim bekletiyor?',
        text: 'Altı koyu çizgili işlerin payı yoktur: biri gecikirse proje bitişi de kayar. Önce bunları konuşun.',
        marks: [{ at: 'gantt.kritik', x: .3, y: .95, label: 'Payı olmayan iş' }]
      },
      {
        id: 'suz', anchor: 'gantt.kapsam', title: 'Yalnızca kritik işleri bırakın',
        text: '**Kritik** seçiliyken çizelgede sadece proje bitişini belirleyen işler kalır. Haftalık toplantı için iyi bir başlangıçtır.',
        marks: [{ at: 'gantt.kapsam > secenek:critical', y: .9, label: 'Yalnızca kritikler' }]
      },
      {
        id: 'bolluk', anchor: 'gantt.satir', title: 'Ötekilerin ne kadar payı var?',
        text: 'Bir işi seçince altta **Serbest bolluk** yazar: ardılını etkilemeden o kadar gün kayabilir. Payı bol işten kritik işe kişi kaydırabilirsiniz.',
        marks: [{ at: 'gantt.satir > gantt.ad', x: .5, y: .9, label: 'Seçin, payı altta yazsın' }]
      }
    ]
  }
];

export const outcome = 'Hangi gecikmenin gerçekten sorun olduğunu artık ayırt edersiniz.';
export const empty = 'Seçili çalışma alanında çizelgeye düşen görev yok. Bir proje seçince turu yeniden açın.';
