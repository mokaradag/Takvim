/** Kontrol noktası A · geçici deneme: üç düzen de aynı dört adımı anlatır. */
const satir = (ad) => [...document.querySelectorAll('.gantt-row')].find((el) => el.querySelector('.gantt-name')?.textContent.includes(ad));
const kutu = (el) => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom }; };
const yaprak = () => kutu(document.querySelector('.gantt-scroll'));
const kirp = (k) => { const y = yaprak(); const sol = y.left + (document.querySelector('.gantt-head .gantt-table')?.getBoundingClientRect().width ?? 0); return { left: Math.max(k.left, sol + 2), top: Math.max(k.top, y.top), right: Math.min(k.right, y.right - 2), bottom: Math.min(k.bottom, y.bottom - 2) }; };
const orta = (k) => [(k.left + k.right) / 2, (k.top + k.bottom) / 2];

export const ACILIS = {
  baslik: 'Gantt’ı birlikte okuyalım',
  metin: 'Üç işaret planın nerede olduğunu anlatır: bugünün çizgisi, çubuklar ve oklar.',
  sure: '3 adım, yaklaşık 1 dakika'
};

export const ADIMLAR = [
  {
    id: 'bugun', baslik: 'Turuncu çizgi bugündür',
    metin: 'Dolu bölümü çizgiye yetişmeyen iş, takvimin gerisinden geliyor olabilir. Çubuğun sonundan bugüne uzanan çizgi, terminin geçtiğini söyler.',
    hedef() {
      const c = kutu(document.querySelector('.gantt-today')); const y = yaprak();
      return innerWidth < 700 ? { left: c.left - 58, right: c.right + 62, top: y.top + 1, bottom: y.top + 236 } : { left: c.left - 92, right: c.right + 34, top: y.top + 1, bottom: y.bottom - 1 };
    },
    dar() { const c = kutu(document.querySelector('.gantt-today')); const y = yaprak(); return { left: c.left - 22, right: c.right + 22, top: y.top + 1, bottom: y.bottom - 1 }; },
    isaretler() {
      const c = kutu(document.querySelector('.gantt-today'));
      const geri = satir(innerWidth < 700 ? 'CI/CD' : 'Push notification')?.querySelector('.gantt-bar > i'); const gec = satir('Q1 kampanya')?.querySelector('.gantt-late');
      const ust = kutu(document.querySelector('.gantt-day.is-today'));
      return [
        { yuz: 0, nokta: [c.left + 1, ust.bottom + (innerWidth < 700 ? 88 : 42)], yazi: 'Bugün', yer: [70, 0] },
        geri && { yuz: 2, nokta: [kutu(geri).right, orta(kutu(geri))[1]], yazi: 'Dolu bölüm çizginin gerisinde', yer: [128, 0] },
        gec && { yuz: 4, nokta: [kutu(gec).right, orta(kutu(gec))[1]], yazi: 'Termin geçti, iş bitmedi', yer: [70, 0] }
      ].filter(Boolean);
    },
    blok: 'sol'
  },
  {
    id: 'cubuk', baslik: 'Çubuk, işin süresidir',
    metin: 'Uzunluğu planlanan günleri, dolu bölümü ilerlemeyi gösterir. Yanındaki noktalı çizgi termindir.',
    hedef() { const s = satir('Push notification'); const b = kutu(s.querySelector('.gantt-bar')); const d = s.querySelector('.gantt-due'); const r = kutu(s); return kirp({ left: b.left - 14, right: (d ? kutu(d).right : b.right) + 102, top: r.top - 2, bottom: r.bottom + 2 }); },
    isaretler() {
      const s = satir('Push notification'); const b = kutu(s.querySelector('.gantt-bar')); const f = kutu(s.querySelector('.gantt-bar > i')); const d = s.querySelector('.gantt-due');
      const y = (b.top + b.bottom) / 2;
      return [
        { yuz: 1, nokta: [f.right, y], yazi: 'Dolu bölüm: ilerleme', yer: [-64, -74] },
        { yuz: 3, nokta: [b.right, y], yazi: 'Çubuğun sonu: planlanan bitiş', yer: [-70, -112] },
        d && { yuz: 5, nokta: [kutu(d).left, y], yazi: 'Noktalı çizgi: termin', yer: [26, -74] }
      ].filter(Boolean);
    },
    blok: 'alt'
  },
  {
    id: 'ok', baslik: 'Ok, işlerin sırasını gösterir',
    metin: 'Bu okta ikinci iş, ilki bitmeden başlayamaz. Altı çizili işler kritik yoldadır: biri gecikirse proje de gecikir.',
    hedef() {
      const s = ['Tipografi', 'Marka rehberi'].map(satir); const [a, b] = s.map((x) => kutu(x.querySelector('.gantt-bar'))); const r = s.map(kutu);
      return kirp({ left: a.right - 130, right: b.right + 26, top: r[0].top - 2, bottom: r[1].bottom + 2 });
    },
    isaretler() {
      const [a, b] = ['Tipografi', 'Marka rehberi'].map((ad) => kutu(satir(ad).querySelector('.gantt-bar')));
      const alt = innerWidth < 700 ? 44 : 110;
      return [
        { yuz: 1, nokta: [a.right, (a.top + a.bottom) / 2], yazi: 'Bu iş bitince…', yer: [-40, -58] },
        { yuz: 3, nokta: [b.left, (b.top + b.bottom) / 2], yazi: '…bu iş başlayabilir', yer: [-40, 62] },
        { yuz: 5, nokta: [b.left + alt, b.bottom + 3], yazi: 'Altı çizili: kritik yol', yer: [60, 92] }
      ];
    },
    blok: 'sol'
  }
];

/** Hedefi kaydırma kabının görünür bölümüne getirir; `alt`, anlatımın kapladığı alt paydır. */
export function odakla(adim, alt = 0) {
  const kap = document.querySelector('.gantt-scroll');
  if (!kap) return;
  const tablo = document.querySelector('.gantt-head .gantt-table')?.getBoundingClientRect().width ?? 0;
  const k = kap.getBoundingClientRect();
  const bas = document.querySelector('.gantt-head').getBoundingClientRect().height;
  if (adim.id === 'bugun') {
    const gec = satir('Q1 kampanya');
    if (gec && innerWidth >= 700) kap.scrollTop += Math.max(-kap.scrollTop, kutu(gec).bottom + 30 - Math.min(k.bottom, innerHeight - 20));
    if (innerWidth < 700) kap.scrollLeft += kutu(document.querySelector('.gantt-today')).left - (k.left + tablo + 66);
    return;
  }
  const satirlar = (adim.id === 'ok' ? ['Tipografi', 'Marka rehberi'] : ['Push notification']).map((ad) => kutu(satir(ad)));
  const taban = Math.min(k.bottom, innerHeight - alt - 24);
  const [ilk, son] = [satirlar[0].top, satirlar.at(-1).bottom];
  if (son > taban || ilk < k.top + bas) kap.scrollTop += ilk - (k.top + bas) - Math.max(0, (taban - k.top - bas - (son - ilk)) / 2);
  const bar = kutu(satir(adim.id === 'ok' ? 'Marka rehberi' : 'Push notification').querySelector('.gantt-bar'));
  if (innerWidth < 700) kap.scrollLeft += (adim.id === 'ok' ? bar.left - 62 : bar.right - 118) - (k.left + tablo);
}

export const hazirla = async () => {
  const bekle = () => new Promise((coz) => requestAnimationFrame(() => requestAnimationFrame(coz)));
  for (let i = 0; i < 120 && !document.querySelector('.gantt-today'); i += 1) await bekle();
  await bekle();
};
