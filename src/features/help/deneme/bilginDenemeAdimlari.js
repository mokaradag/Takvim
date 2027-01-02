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
      return innerWidth < 700 ? { left: c.left - 40, right: c.right + 76, top: y.top + 1, bottom: y.top + 236 } : { left: c.left - 92, right: c.right + 34, top: y.top + 1, bottom: y.bottom - 1 };
    },
    dar() { const c = kutu(document.querySelector('.gantt-today')); const y = yaprak(); return { left: c.left - 22, right: c.right + 22, top: y.top + 1, bottom: y.bottom - 1 }; },
    isaretler() {
      const c = kutu(document.querySelector('.gantt-today'));
      const geri = satir('CI/CD')?.querySelector('.gantt-bar > i'); const gec = satir('Q1 kampanya')?.querySelector('.gantt-late');
      const ust = kutu(document.querySelector('.gantt-day.is-today'));
      return [
        { yuz: 0, nokta: [c.left + 1, ust.bottom + 14], yazi: 'Bugün', yer: [70, 0] },
        geri && { yuz: 2, nokta: [kutu(geri).right, orta(kutu(geri))[1]], yazi: 'Dolu bölüm çizginin gerisinde', yer: [109, 62] },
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
    metin: 'Okun ucundaki iş, önceki bitmeden başlayamaz. Altı çizili işler kritik yoldadır: biri gecikirse proje de gecikir.',
    hedef() {
      const s = ['Push notification', 'Entegrasyon', 'App Store'].map(satir); const bar = s.map((x) => kutu(x.querySelector('.gantt-bar'))); const r = s.map(kutu);
      return kirp({ left: bar[0].right - 40, right: bar[2].left + 200, top: r[0].top - 2, bottom: r[2].bottom + 2 });
    },
    isaretler() {
      const [a, b, c] = ['Push notification', 'Entegrasyon', 'App Store'].map((ad) => kutu(satir(ad).querySelector('.gantt-bar')));
      return [
        { yuz: 1, nokta: [a.right, (a.top + a.bottom) / 2], yazi: 'Bu iş bitince…', yer: [-40, -58] },
        { yuz: 3, nokta: [c.left, (c.top + c.bottom) / 2], yazi: '…sıradaki başlar', yer: [-40, 62] },
        { yuz: 5, nokta: [b.left + 70, b.bottom + 3], yazi: 'Altı çizili: kritik yol', yer: [-60, 128] }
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
  if (adim.id === 'bugun') { kap.scrollTop = 0; return; }
  const satirlar = (adim.id === 'ok' ? ['Push notification', 'App Store'] : ['Push notification']).map((ad) => kutu(satir(ad)));
  const taban = Math.min(k.bottom, innerHeight - alt - 24);
  if (satirlar.at(-1).bottom > taban || satirlar[0].top < k.top + bas) kap.scrollTop += satirlar[0].top - (k.top + bas) - Math.max(0, (taban - k.top - bas - (satirlar.at(-1).bottom - satirlar[0].top)) / 2);
  const son = adim.id === 'ok' && kutu(satir('App Store').querySelector('.gantt-bar'));
  if (innerWidth >= 700 && son && son.left > k.right - 130) kap.scrollLeft += son.left - (k.right - 130);
  const bar = kutu(satir(adim.id === 'ok' ? 'Entegrasyon' : 'Push notification').querySelector('.gantt-bar'));
  if (innerWidth < 700) kap.scrollLeft += (adim.id === 'ok' ? bar.left - 46 : bar.right - 118) - (k.left + tablo);
}

export const hazirla = async () => {
  const bekle = () => new Promise((coz) => requestAnimationFrame(() => requestAnimationFrame(coz)));
  for (let i = 0; i < 120 && !document.querySelector('.gantt-today'); i += 1) await bekle();
  await bekle();
};
