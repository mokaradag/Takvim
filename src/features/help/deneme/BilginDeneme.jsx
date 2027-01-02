'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { STONE_TONES, corner, stoneFacets } from '../../../components/assistantStone.js';
import { HEPT_PATHS } from '../../../components/ui';
import { Icons } from '../../../components/icons';
import { etiketYerlestir } from './etiketYeri.js';
import { ACILIS, ADIMLAR, hazirla, odakla } from './bilginDenemeAdimlari.js';
import './bilgin-deneme.css';

/** Kontrol noktası A · geçici deneme. Seçimden sonra bütünüyle kaldırılır. */
const BUYUK = stoneFacets({ outer: 11.4, inner: 3.9, gap: .4, corner: .32, node: 8.2 });

function useOlcum(adim, acik, secenek) {
  const [olcum, setOlcum] = useState(null);
  useLayoutEffect(() => {
    if (!acik) { setOlcum(null); return undefined; }
    const olc = () => setOlcum((eski) => { const yeni = { id: adim.id, kutu: adim.hedef(), dar: (adim.dar ?? adim.hedef)(), isaretler: adim.isaretler(), w: innerWidth, h: innerHeight }; return JSON.stringify(eski) === JSON.stringify(yeni) ? eski : yeni; });
    const alt = innerWidth < 700 ? { A: 180, B: 330, C: 0 }[secenek] : secenek === 'B' ? 250 : 0;
    odakla(adim, alt);
    olc();
    const kare = setTimeout(() => { odakla(adim, alt); requestAnimationFrame(() => requestAnimationFrame(olc)); }, 60);
    addEventListener('resize', olc);
    return () => { clearTimeout(kare); removeEventListener('resize', olc); };
  }, [adim, acik, secenek]);
  return olcum;
}

function Dugmeler({ sira, onGeri, onIleri }) {
  const son = sira === ADIMLAR.length - 1;
  return (
    <div className="bd-dugmeler">
      {sira > 0 && <button type="button" className="btn ghost sm" onClick={onGeri}>Geri</button>}
      <button type="button" className="btn primary sm" autoFocus onClick={onIleri}>{son ? 'Bitir' : 'Sonraki'}{!son && <Icons.ArrowRight size={14} aria-hidden="true" />}</button>
    </div>
  );
}
const Sayac = ({ sira }) => <span className="bd-sayac" aria-label={`Adım ${sira + 1}, toplam ${ADIMLAR.length}`}>{sira + 1} / {ADIMLAR.length}</span>;
const Kapat = ({ onKapat }) => <button type="button" className="icon-btn bd-kapat" aria-label="Turu kapat" title="Kapat (Esc)" onClick={onKapat}><Icons.Close size={16} aria-hidden="true" /></button>;

/** Sayfanın üstündeki örtü; hedefin yeri boş kalır. */
function Ortu({ kutu, sinif }) {
  const k = kutu ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 };
  const r = kutu ? 7 : 0;
  const [l, t, g, a] = [k.left, k.top, k.right, k.bottom].map(Math.round);
  const delik = `M${l + r} ${t}H${g - r}Q${g} ${t} ${g} ${t + r}V${a - r}Q${g} ${a} ${g - r} ${a}H${l + r}Q${l} ${a} ${l} ${a - r}V${t + r}Q${l} ${t} ${l + r} ${t}Z`;
  return <div className={`bd-ortu ${sinif}`} style={{ clipPath: `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z${delik}")` }} />;
}
const Cerceve = ({ kutu, sinif = '' }) => kutu && <div className={`bd-cerceve ${sinif}`} style={{ transform: `translate(${kutu.left}px, ${kutu.top}px)`, width: kutu.right - kutu.left, height: kutu.bottom - kutu.top }} />;

/* ── A · Yol arkadaşı ─────────────────────────────────────────── */
function kartYeri(kutu, { w, h }, boy) {
  const en = Math.min(344, w - 24);
  if (w < 700) return { left: 12, top: h - boy - 12, yon: null, en };
  const sag = kutu.right + 18;
  const dar = kutu.bottom - kutu.top < 220;
  if (dar) {
    const alt = kutu.bottom + 16 + boy < h;
    const left = Math.min(Math.max(kutu.left, 12), w - en - 12);
    return { left, top: alt ? kutu.bottom + 16 : kutu.top - 16 - boy, yon: alt ? 'ust' : 'alt', en };
  }
  if (sag + en < w - 12) return { left: sag, top: Math.max(76, kutu.top + 76), yon: 'sol', en };
  return { left: kutu.left - 18 - en, top: Math.max(76, kutu.top + 76), yon: 'sag', en };
}
function YolArkadasi({ sira, acilis, olcum, calisiyor, git, kapat }) {
  const kart = useRef(null);
  const [boy, setBoy] = useState(190);
  useLayoutEffect(() => { if (kart.current) setBoy(kart.current.offsetHeight); });
  const pencere = olcum ?? { w: innerWidth, h: innerHeight };
  const yer = acilis ? { left: pencere.w < 700 ? 12 : pencere.w - 344 - 84, top: pencere.w < 700 ? pencere.h - boy - 12 : 68, yon: pencere.w < 700 ? null : 'ikon', en: Math.min(344, pencere.w - 24) } : olcum && kartYeri(olcum.dar, pencere, boy);
  const adim = acilis ? ACILIS : ADIMLAR[sira];
  if (!yer) return null;
  return (
    <>
      {!acilis && <><Ortu kutu={olcum.dar} sinif="bd-ince" /><Cerceve kutu={olcum.dar} /></>}
      <section ref={kart} className="bd-kart" data-yon={yer.yon ?? undefined} role="dialog" aria-label={adim.baslik} style={{ width: yer.en, transform: `translate(${Math.round(yer.left)}px, ${Math.round(yer.top)}px)` }}>
        <header><AssistantMark size={34} working={calisiyor} /><h2>{adim.baslik}</h2><Kapat onKapat={kapat} /></header>
        <p key={adim.baslik}>{adim.metin}</p>
        <footer>
          {acilis ? <><span className="bd-sayac">{ACILIS.sure}</span><div className="bd-dugmeler"><button type="button" className="btn primary sm" autoFocus onClick={() => git(0)}>Başla</button></div></>
            : <><Sayac sira={sira} /><Dugmeler sira={sira} onGeri={() => git(sira - 1)} onIleri={() => git(sira + 1)} /></>}
        </footer>
      </section>
    </>
  );
}

/* ── B · Yedi nokta ───────────────────────────────────────────── */
function Tas({ boy, disarida, refSvg }) {
  return (
    <svg ref={refSvg} className="bd-tas assistant-mark" width={boy} height={boy} viewBox="0 0 24 24" aria-hidden="true">
      {BUYUK.map(({ path, node: [x, y] }, i) => (
        <g key={path} className={`assistant-mark-facet${i ? '' : ' is-node'}${disarida.has(i) ? ' is-disarida' : ''}`} style={{ '--i': i, '--tone': STONE_TONES[i], '--cx': `${x}px`, '--cy': `${y}px` }}><path d={path} /></g>
      ))}
    </svg>
  );
}
function blokYeri(adim, kutu, { w, h }, alan) {
  const en = 420;
  if (w < 700) return { left: 20, top: null, bottom: 20, en: w - 40 };
  if (adim.blok === 'sol') {
    const sag = kutu.left - 56;
    const left = Math.max(alan + 40, sag - en - 60);
    const ust = adim.id === 'ok' ? kutu.top - 24 : (h - 220) / 2;
    return { left, top: Math.min(ust, h - 260), en: Math.min(en, sag - left) };
  }
  return { left: Math.max(alan + 60, kutu.left - 120), top: Math.min(kutu.bottom + 56, h - 250), en };
}
function YediNokta({ sira, acilis, olcum, git, kapat }) {
  const tas = useRef(null);
  const [yuva, setYuva] = useState(null);
  const [inen, setInen] = useState(false);
  const adim = ADIMLAR[sira];
  const mobil = innerWidth < 700;
  const alan = document.querySelector('.main')?.getBoundingClientRect().left ?? 0;
  const isaretler = !acilis && olcum?.id === adim.id ? olcum.isaretler.filter(({ nokta: [x] }) => !mobil || (x >= olcum.kutu.left - 8 && x <= olcum.kutu.right)) : [];
  const kutu = olcum?.kutu;
  const yer = acilis || !kutu ? null : blokYeri(adim, kutu, olcum, alan);
  useLayoutEffect(() => {
    setInen(false);
    const k = tas.current?.getBoundingClientRect();
    setYuva(k && !acilis && olcum?.id === adim.id ? { id: adim.id, yer: BUYUK.map(({ node: [x, y] }) => [k.left + (x / 24) * k.width, k.top + (y / 24) * k.height]) } : null);
    const s = setTimeout(() => setInen(true), 60);
    return () => clearTimeout(s);
  }, [sira, acilis, olcum, adim.id]);
  const disarida = new Set(inen ? isaretler.map(({ yuz }) => yuz) : []);
  const metin = acilis ? ACILIS : adim;
  return (
    <>
      <Ortu kutu={acilis ? null : kutu} sinif="bd-sahne" />
      {!acilis && <Cerceve kutu={kutu} sinif="is-sahne" />}
      <section className={`bd-blok${acilis ? ' is-acilis' : ''}`} role="dialog" aria-modal="true" aria-label={metin.baslik}
        style={yer ? { left: yer.left, top: yer.top ?? undefined, bottom: yer.bottom, width: yer.en } : undefined}>
        <Tas boy={acilis ? 132 : mobil ? 56 : 84} disarida={disarida} refSvg={tas} />
        <div key={metin.baslik} className="bd-blok-metin">
          <h2>{metin.baslik}</h2>
          <p>{metin.metin}</p>
          {mobil && !acilis && <ol className="bd-lejant">{isaretler.map(({ yuz, yazi }, i) => <li key={yuz}><i data-yuz={yuz}>{i + 1}</i>{yazi}</li>)}</ol>}
          <footer>
            {acilis ? <><div className="bd-dugmeler"><button type="button" className="btn primary" autoFocus onClick={() => git(0)}>Başla</button><button type="button" className="btn ghost" onClick={kapat}>Şimdi değil</button></div><span className="bd-sayac">{ACILIS.sure}</span></>
              : <><Dugmeler sira={sira} onGeri={() => git(sira - 1)} onIleri={() => git(sira + 1)} /><Sayac sira={sira} /><button type="button" className="btn ghost sm" onClick={kapat}>Turu kapat</button></>}
          </footer>
        </div>
      </section>
      {yuva?.id === adim.id && isaretler.map(({ yuz, nokta, yazi, yer: [dx, dy] }, i) => {
        const [x, y] = inen ? nokta : yuva.yer[yuz];
        const sola = dx < 0;
        return (
          <div key={`${adim.id}-${yuz}`} className="bd-isaret" data-indi={inen || undefined} style={{ '--i': i }}>
            {!mobil && <svg className="bd-hat" aria-hidden="true">{['zemin', 'cizgi'].map((ad) => <path key={ad} className={`is-${ad}`} pathLength="1" d={`M${nokta[0]} ${nokta[1]}L${nokta[0] + dx} ${nokta[1] + dy}h${sola ? -10 : 10}`} />)}</svg>}
            {!mobil && <span className="bd-etiket" style={{ left: nokta[0] + dx + (sola ? -16 : 16), top: nokta[1] + dy, translate: sola ? '-100% -50%' : '0 -50%' }}>{yazi}</span>}
            <i className="bd-nokta" data-yuz={yuz} style={{ transform: `translate(${x}px, ${y}px)` }}>{mobil ? i + 1 : ''}</i>
          </div>
        );
      })}
    </>
  );
}

/* ── C · Anlatıcı ─────────────────────────────────────────────── */
const AMBLEM = [[1, 137.1, 2.476], [0, 137.9, 1.789], [2, 138.6, 1.436], [3, 139.4, 1.192], [4, 140.2, .995]];
const ACILAN = stoneFacets({ outer: 11, inner: 4.0, gap: .34, corner: .3, node: 7.55 });
function AcilisTasi({ refSvg }) {
  const id = useId();
  return (
    <svg ref={refSvg} className="bd-acilis-tasi" viewBox="0 0 240 240" aria-hidden="true">
      <g className="bd-amblem"><g transform="translate(120 120) scale(.82) translate(14 -140.2)">
        {AMBLEM.map(([i, orta, erim], n) => <path key={i} pathLength="1" className={`is-${HEPT_PATHS[i].tone}`} d={HEPT_PATHS[i].d} style={{ '--middle': `${orta}px`, '--reach': erim, '--n': n }} />)}
      </g></g>
      {ACILAN.map(({ path }, i) => {
        const [a, b] = [corner(11, i), corner(11, i + 1)];
        const uc = (p, s) => p.map((v, e) => (v + s * (b[e] - a[e])).toFixed(2));
        return (
          <g key={path} className={`bd-acilan${i ? '' : ' is-node'}`} style={{ '--i': i, '--tone': STONE_TONES[i] }}>
            <mask id={`${id}${i}`} maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28"><path className="bd-iris" d={`M${uc(a, -1)}L${uc(b, 1)}`} /></mask>
            <path d={path} mask={`url(#${id}${i})`} transform="translate(-4.8 -4.8) scale(10.4)" />
          </g>
        );
      })}
    </svg>
  );
}
function Acilis({ tas, git, kapat }) {
  return (
    <section className="bd-acilis" role="dialog" aria-modal="true" aria-label={ACILIS.baslik}>
      <AcilisTasi refSvg={tas} />
      <h2>{ACILIS.baslik}</h2>
      <p>{ACILIS.metin}</p>
      <div className="bd-dugmeler"><button type="button" className="btn primary" autoFocus onClick={() => git(0)}>Başla</button><button type="button" className="btn ghost" onClick={kapat}>Şimdi değil</button></div>
      <span className="bd-sayac">{ACILIS.sure}</span>
    </section>
  );
}
/** Küçük gösterim: ilk iş bir gün uzar, bağlı işler ve proje bitişi kayar. */
function KaymaGosterimi({ tekrar }) {
  return (
    <svg key={tekrar} className="bd-gosterim" viewBox="0 0 320 116" role="img" aria-label="İlk iş uzayınca bağlı iki iş ve proje bitişi aynı kadar kayar.">
      {Array.from({ length: 9 }, (_, i) => <line key={i} x1={16 + i * 34} x2={16 + i * 34} y1="6" y2="110" />)}
      <g className="g-1"><rect x="16" y="14" width="102" height="14" rx="2" /><rect className="g-ek" x="118" y="14" width="34" height="14" rx="2" /><path d="M16 32h102" /><path className="g-ek-cizgi" d="M118 32h34" /></g>
      <g className="g-kay"><path className="g-ok" d="M118 21h8v19h-16v15h6" /><path className="g-uc" d="M114 51.500l6 3.500-6 3.500z" /><rect x="120" y="48" width="68" height="14" rx="2" /><path d="M120 66h68" />
        <path className="g-ok" d="M188 55h8v19h-16v15h6" /><path className="g-uc" d="M184 85.500l6 3.500-6 3.500z" /><rect x="190" y="82" width="68" height="14" rx="2" /><path d="M190 100h68" /></g>
      <g className="g-bitis"><path d="M258 6v104" /><text x="263" y="15">Bitiş</text></g>
      <path className="g-eski" d="M258 6v104" />
    </svg>
  );
}
function Anlatici({ sira, acilis, olcum, calisiyor, git, kapat }) {
  const tas = useRef(null);
  const serit = useRef(null);
  const onceki = useRef(null);
  const [tekrar, setTekrar] = useState(0);
  const adim = ADIMLAR[sira];
  const gosterim = !acilis && adim.id === 'ok';
  const [kilit, setKilit] = useState(true);
  useEffect(() => {
    if (acilis) return undefined;
    const coz = () => setKilit(false);
    const bekle = setTimeout(() => addEventListener('pointermove', coz, { once: true }), 300);
    return () => { clearTimeout(bekle); removeEventListener('pointermove', coz); };
  }, [acilis]);
  useLayoutEffect(() => {
    const app = document.querySelector('.app');
    if (acilis) return undefined;
    const olc = () => app.style.setProperty('--bd-serit', `${serit.current?.offsetHeight ?? 0}px`);
    app.classList.add('bd-anlatimda');
    olc();
    dispatchEvent(new Event('resize'));
    return () => { app.classList.remove('bd-anlatimda'); };
  }, [acilis, sira]);
  // Ortadaki taş, şeritteki yerine yürür.
  useLayoutEffect(() => {
    const k = tas.current?.getBoundingClientRect();
    if (!k) return;
    const e = onceki.current;
    onceki.current = k;
    if (!e || acilis || e.width === k.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    tas.current.animate([{ transform: `translate(${e.left + e.width / 2 - k.left - k.width / 2}px, ${e.top + e.height / 2 - k.top - k.height / 2}px) scale(${e.width * .917 / k.width})` }, { transform: 'none' }], { duration: 760, easing: 'cubic-bezier(.5, 0, .15, 1)' });
  }, [acilis]);
  if (acilis) return <><div className="bd-perde" /><Acilis tas={tas} git={git} kapat={kapat} /></>;
  return (
    <>
      {kilit && <div className="bd-kilit" />}
      <Cerceve kutu={olcum?.dar} sinif="is-sade" />
      <section ref={serit} className="bd-serit" data-gosterim={gosterim || undefined} role="region" aria-label="Bilgin anlatıyor" style={{ left: innerWidth < 700 ? 0 : document.querySelector('.main').getBoundingClientRect().left }}>
        <span ref={tas} className="bd-serit-tas"><AssistantMark size={52} working={calisiyor} /></span>
        <div key={adim.id} className="bd-serit-metin"><h2>{adim.baslik}</h2><p>{adim.metin}</p></div>
        {gosterim && <figure><KaymaGosterimi tekrar={tekrar} /><button type="button" className="btn ghost sm" onClick={() => setTekrar(tekrar + 1)}><Icons.Undo size={13} aria-hidden="true" /> Yeniden göster</button></figure>}
        <footer><Sayac sira={sira} /><Dugmeler sira={sira} onGeri={() => git(sira - 1)} onIleri={() => git(sira + 1)} /></footer>
        <Kapat onKapat={kapat} />
      </section>
    </>
  );
}

/* ── D · Yedi nokta, sabit anlatım ────────────────────────────── */
const YUZLER = [0, 2, 5];
const azHareket = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('reduce-motion');
const yaziEni = (() => {
  let kalem;
  return (yazi) => {
    kalem ??= document.createElement('canvas').getContext('2d');
    kalem.font = `600 13.5px ${getComputedStyle(document.body).fontFamily}`;
    return Math.ceil(kalem.measureText(yazi).width) + 20;
  };
})();
function Sahne({ sira, acilis, olcum, git, kapat }) {
  const tas = useRef(null);
  const bant = useRef(null);
  const ortadaki = useRef(null);
  const sonOlcum = useRef(null);
  const [yuva, setYuva] = useState(null);
  const [inen, setInen] = useState(false);
  const [bantBoyu, setBantBoyu] = useState(0);
  const [tekrar, setTekrar] = useState(0);
  const adim = ADIMLAR[sira];
  if (olcum?.id === adim.id) sonOlcum.current = olcum;
  const o = acilis ? null : sonOlcum.current;
  const alan = innerWidth < 700 ? 0 : document.querySelector('.main').getBoundingClientRect().left;
  useLayoutEffect(() => {
    if (acilis) return undefined;
    const app = document.querySelector('.app');
    const boy = bant.current.offsetHeight;
    app.style.setProperty('--bd-serit', `${boy}px`);
    app.classList.add('bd-anlatimda');
    setBantBoyu(boy);
    dispatchEvent(new Event('resize'));
    return () => app.classList.remove('bd-anlatimda');
  }, [acilis, sira]);
  // Taş ortadan banda yürür; yerine oturunca yüzleri nokta olup ayrılır.
  useLayoutEffect(() => {
    const k = tas.current.getBoundingClientRect();
    if (acilis) { ortadaki.current = k; return undefined; }
    const e = ortadaki.current;
    const sure = azHareket() ? 0 : 720;
    if (sure) tas.current.animate([{ transform: `translate(${e.left + e.width / 2 - k.left - k.width / 2}px, ${e.top + e.height / 2 - k.top - k.height / 2}px) scale(${e.width / k.width})` }, { transform: 'none' }], { duration: sure, easing: 'cubic-bezier(.5, 0, .15, 1)' });
    setYuva(BUYUK.map(({ node: [x, y] }) => [k.left + (x / 24) * k.width, k.top + (y / 24) * k.height]));
    const s = setTimeout(() => setInen(true), sure + 30);
    return () => clearTimeout(s);
  }, [acilis]);
  const isaretler = (o?.isaretler ?? []).filter(({ nokta: [x, y] }) => x >= o.kutu.left - 2 && x <= o.kutu.right && y >= o.kutu.top && y <= o.kutu.bottom).map((isaret) => ({ ...isaret, en: yaziEni(isaret.yazi) }));
  const yerler = o ? etiketYerlestir(o.kutu, isaretler, { left: alan + 10, right: o.w - 10, top: 10, bottom: o.h - bantBoyu - 6 }) : [];
  return (
    <>
      <div className="bd-kilit" />
      <Ortu kutu={o?.kutu} sinif="bd-sahne" />
      {o && <Cerceve key={o.id} kutu={o.kutu} sinif="is-sahne" />}
      {acilis ? <Acilis tas={tas} git={git} kapat={kapat} /> : (
        <section ref={bant} className="bd-bant" data-gosterim={adim.id === 'ok' || undefined} role="dialog" aria-modal="true" aria-label="Bilgin anlatıyor" style={{ left: alan }}>
          <Tas boy={innerWidth < 700 ? 48 : 88} disarida={new Set(inen ? isaretler.map((_, i) => YUZLER[i]) : [])} refSvg={tas} />
          <div key={adim.id} className="bd-bant-metin" aria-live="polite"><h2>{adim.baslik}</h2><p>{adim.metin}</p></div>
          {adim.id === 'ok' && <figure><KaymaGosterimi tekrar={tekrar} /><button type="button" className="icon-btn" aria-label="Gösterimi yeniden oynat" title="Yeniden göster" onClick={() => setTekrar(tekrar + 1)}><Icons.Undo size={15} aria-hidden="true" /></button></figure>}
          <footer><Sayac sira={sira} /><Dugmeler sira={sira} onGeri={() => git(sira - 1)} onIleri={() => git(sira + 1)} /></footer>
          <Kapat onKapat={kapat} />
        </section>
      )}
      {inen && isaretler.map(({ nokta: [x, y], yazi }, i) => yerler[i] && (
        <div key={`${adim.id}-${yazi}`} className="bd-ad" style={{ '--i': i }}>
          <svg className="bd-hat" aria-hidden="true">{['zemin', 'cizgi'].map((ad) => <path key={ad} className={`is-${ad}`} pathLength="1" d={`M${x} ${y}L${yerler[i].uc.join(' ')}`} />)}</svg>
          <span className="bd-etiket" style={{ left: yerler[i].l, top: yerler[i].t, width: isaretler[i].en }}>{yazi}</span>
        </div>
      ))}
      {yuva && YUZLER.map((yuz, i) => {
        const disarida = inen && isaretler[i];
        const [x, y] = disarida ? isaretler[i].nokta : yuva[yuz];
        return <i key={yuz} className="bd-nokta" data-yuz={yuz} data-evde={disarida ? undefined : ''} style={{ '--i': i, transform: `translate(${x}px, ${y}px)` }} />;
      })}
    </>
  );
}

const DUZENLER = { A: YolArkadasi, B: YediNokta, C: Anlatici, D: Sahne };

export default function BilginDeneme({ secenek, onKapat }) {
  const [sira, setSira] = useState(0);
  const [acilis, setAcilis] = useState(true);
  const [hazir, setHazir] = useState(false);
  const [calisiyor, setCalisiyor] = useState(false);
  const olcum = useOlcum(ADIMLAR[sira], hazir && !acilis, secenek);
  useEffect(() => { hazirla().then(() => setHazir(true)); }, []);
  useEffect(() => {
    const tus = (event) => { if (event.key === 'Escape') { event.stopPropagation(); onKapat(); } };
    addEventListener('keydown', tus, true);
    return () => removeEventListener('keydown', tus, true);
  }, [onKapat]);
  const git = (yeni) => {
    if (yeni >= ADIMLAR.length) { onKapat(); return; }
    setCalisiyor(true);
    setTimeout(() => setCalisiyor(false), 120);
    setAcilis(false);
    setSira(yeni);
  };
  if (!hazir) return null;
  const Duzen = DUZENLER[secenek];
  return <div className="bd" data-secenek={secenek}><Duzen sira={sira} acilis={acilis} olcum={olcum} calisiyor={calisiyor} git={git} kapat={onKapat} /></div>;
}
