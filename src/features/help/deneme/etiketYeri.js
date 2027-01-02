/**
 * Kontrol noktası A · geçici deneme. Etiketleri aydınlık bölgenin çevresine
 * kendisi yerleştirir: etiketler birbirine, çizgilere ve bölgeye binmez.
 */
const BOY = 28;
const SATIR = 36;
const CEZA = 1e5;
const arala = (n, alt, ust) => Math.min(Math.max(n, alt), ust);

function adaylar({ nokta: [x, y], en }, k, alan) {
  const liste = [];
  const ekle = (l, t, uc) => {
    if (l < alan.left || l + en > alan.right || t < alan.top || t + BOY > alan.bottom) return;
    liste.push({ l, t, r: l + en, b: t + BOY, uc, bedel: Math.hypot(uc[0] - x, uc[1] - y) + Math.min(Math.abs(uc[0] - x), Math.abs(uc[1] - y)) * 1.2 });
  };
  for (let s = 0; s < 4; s += 1) {
    for (const kay of [0, 16 - en / 2, en / 2 - 16, -40, 40, -84, 84]) {
      const l = arala(x + kay - en / 2, alan.left, Math.max(alan.left, alan.right - en));
      const ucX = arala(x, l + 12, l + en - 12);
      ekle(l, k.top - 20 - BOY - s * SATIR, [ucX, k.top - 20 - s * SATIR]);
      ekle(l, k.bottom + 20 + s * SATIR, [ucX, k.bottom + 20 + s * SATIR]);
    }
  }
  for (const kay of [0, -SATIR, SATIR, -2 * SATIR, 2 * SATIR]) {
    ekle(k.right + 30, y + kay - BOY / 2, [k.right + 30, y + kay]);
    ekle(k.left - 30 - en, y + kay - BOY / 2, [k.left - 30, y + kay]);
  }
  return liste.sort((a, b) => a.bedel - b.bedel);
}

const yon = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const kesisir = (a, b, c, d) => yon(a, b, c) !== yon(a, b, d) && yon(c, d, a) !== yon(c, d, b);
const icinde = ([x, y], e, pay) => x > e.l - pay && x < e.r + pay && y > e.t - pay && y < e.b + pay;
const cizgiBiner = (a, b, e) => {
  const [l, t, r, d] = [e.l - 6, e.t - 6, e.r + 6, e.b + 6];
  return icinde(a, e, 6) || icinde(b, e, 6) || kesisir(a, b, [l, t], [r, d]) || kesisir(a, b, [l, d], [r, t]);
};
const uzaklik = ([x, y], [ax, ay], [bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay];
  const o = arala(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - ax - o * dx, y - ay - o * dy);
};
const ceza = (p, a, q, b) => (
  (a.l < b.r + 8 && b.l < a.r + 8 && a.t < b.b + 6 && b.t < a.b + 6 ? CEZA : 0)
  + (kesisir(p, a.uc, q, b.uc) ? CEZA : 0)
  + (cizgiBiner(p, a.uc, b) || cizgiBiner(q, b.uc, a) ? CEZA : 0)
  + (uzaklik(q, p, a.uc) < 12 || uzaklik(p, q, b.uc) < 12 ? CEZA / 2 : 0)
);

/** @param isaretler `{ nokta: [x, y], en }` listesi; dönen sıra aynıdır, yeri bulunamayan `null` olur. */
export function etiketYerlestir(kutu, isaretler, alan) {
  const secenekler = isaretler.map((isaret) => adaylar(isaret, kutu, alan).slice(0, 36));
  let enIyi = { bedel: Infinity, secim: isaretler.map(() => null) };
  const dene = (i, secim, bedel) => {
    if (bedel >= enIyi.bedel) return;
    if (i === isaretler.length) { enIyi = { bedel, secim }; return; }
    if (!secenekler[i].length) { dene(i + 1, [...secim, null], bedel + CEZA); return; }
    for (const aday of secenekler[i]) {
      const ek = secim.reduce((toplam, onceki, j) => toplam + (onceki ? ceza(isaretler[j].nokta, onceki, isaretler[i].nokta, aday) : 0), 0);
      dene(i + 1, [...secim, aday], bedel + aday.bedel + ek);
    }
  };
  dene(0, [], 0);
  return enIyi.secim;
}
