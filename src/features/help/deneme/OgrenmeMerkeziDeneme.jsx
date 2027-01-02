'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { GuideSteps } from '../GuideParts.jsx';
import { topicOfView } from '../guideTopics.js';
import { AUDIENCES } from '../tour/tourAudience.js';
import { JOURNEYS, TOURS } from '../tour/tourCatalogue.js';
import './ogrenme-deneme.css';

/** Kontrol noktası C · geçici deneme. İlerleme örnektir; seçilen düzen gerçek kaydı okur. */
const ORNEK = { tanisma: ['bitti'], 'gorev-acma': ['bitti'], liste: ['yarim', 4, 9], ozet: ['yenilendi'] };
const durum = ({ id }) => ORNEK[id] ?? ['yeni'];
const bul = (id) => TOURS.find((tur) => tur.id === id);
const TUR_ADI = { baslangic: 'Başlangıç', akis: 'İş akışı', sayfa: 'Sayfa turu' };
const kucuk = (metin) => metin.toLocaleLowerCase('tr');
const eslesen = (aranan) => TOURS.filter((tur) => kucuk([tur.title, tur.summary, ...tur.chapters].join(' ')).includes(kucuk(aranan.trim())));
const dugme = (tur) => ({ bitti: 'Yeniden izle', yarim: 'Sürdür', yenilendi: 'Yeniden izle', yeni: 'Başlat' })[durum(tur)[0]];

function Kitle({ kitle, sec }) {
  return <label className="om-kitle"><span>İçerik önizlemesi</span><select className="input" value={kitle} onChange={(e) => sec(e.target.value)}>{AUDIENCES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>;
}
const Ara = ({ deger, yaz }) => <label className="guide-search is-large om-ara"><Icons.Search size={16} aria-hidden="true" /><input type="search" aria-label="Tur ve yazılarda ara" placeholder="Örneğin: süzme, kritik yol" value={deger} onChange={(e) => yaz(e.target.value)} /></label>;
function Isaret({ tur }) {
  const [d, adim, toplam] = durum(tur);
  if (d === 'bitti') return <span className="om-durum is-bitti"><Icons.Check size={13} aria-hidden="true" /> Tamamlandı</span>;
  if (d === 'yarim') return <span className="om-durum is-yarim">{adim} / {toplam} adım</span>;
  if (d === 'yenilendi') return <span className="om-durum is-yeni"><Icons.Refresh size={13} aria-hidden="true" /> İçeriği yenilendi</span>;
  return <span className="om-durum">{tur.minutes} dk</span>;
}

/* ── Sayfaların küçük çizimleri ───────────────────────────────── */
const r = (x, y, w, h, c) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="1.5" className={c} />;
const CIZIM = {
  ozet: [r(6, 6, 24, 14), r(34, 6, 24, 14), r(62, 6, 24, 14, 'v'), r(6, 26, 52, 26), r(62, 26, 24, 26)],
  liste: [r(6, 6, 80, 4, 'k'), ...[16, 25, 34, 43].map((y) => r(6, y, 80, 4)), r(58, 16, 12, 4, 'v'), r(58, 34, 12, 4, 'v')],
  gantt: [r(6, 8, 30, 6, 'v'), r(24, 19, 32, 6), r(44, 30, 26, 6), r(60, 41, 26, 6), <path key="t" d="M48 4V54" className="n" />],
  kanban: [6, 34, 62].flatMap((x, i) => [r(x, 6, 24, 3, 'k'), ...Array.from({ length: 3 - (i % 2) }, (_, n) => r(x, 13 + n * 13, 24, 10, i === 1 && !n ? 'v' : undefined))]),
  takvim: Array.from({ length: 20 }, (_, i) => r(6 + (i % 5) * 16.5, 6 + Math.floor(i / 5) * 12, 14, 9, i === 7 ? 'v' : undefined)),
  yapi: [r(6, 6, 26, 7, 'k'), r(20, 19, 30, 7), r(20, 31, 30, 7), r(34, 43, 34, 7, 'v'), <path key="t" d="M12 13V35H20M12 23H20M27 38V47H34" className="c" />],
  talepler: [r(6, 6, 28, 46), r(40, 6, 46, 30), r(40, 42, 20, 9, 'v'), r(64, 42, 22, 9)],
  raporlar: [r(6, 6, 24, 12), r(34, 6, 24, 12), r(62, 6, 24, 12), ...[22, 14, 26, 18, 10].map((h, i) => r(8 + i * 16, 52 - h, 9, h, i === 2 ? 'v' : undefined))],
  karar: [<path key="a" d="M6 46C24 44 30 20 46 22S66 40 86 14" className="e" />, <path key="b" d="M6 52H86" className="c" />, <path key="n" d="M40 6V52" className="n" />],
  'yonetici-raporu': [r(22, 4, 48, 50), r(28, 11, 26, 4, 'v'), r(28, 20, 36, 3, 'z'), r(28, 27, 36, 3, 'z'), r(28, 34, 22, 3, 'z')],
  ekip: Array.from({ length: 24 }, (_, i) => r(20 + (i % 6) * 11.4, 6 + Math.floor(i / 6) * 12, 9, 9, [3, 9, 10].includes(i) ? 'v' : i % 5 === 0 ? 'k' : undefined)).concat([6, 18, 30, 42].map((y) => <circle key={y} cx="10" cy={y + 4.500} r="4" />)),
  projeler: [8, 20, 32, 44].flatMap((y, i) => [r(6, y, 26, 5, 'k'), r(40, y, 46, 5), r(40, y, [34, 20, 40, 12][i], 5, i === 1 ? 'v' : 'k')]),
  bilgin: [r(6, 6, 44, 9), r(30, 20, 56, 14, 'k'), r(6, 43, 80, 9, 'v')],
  ayarlar: [12, 27, 42].flatMap((y, i) => [r(6, y, 46, 4), r(68, y - 2, 18, 8, i === 1 ? 'v' : 'k')])
};
const SAYFA = Object.fromEntries(TOURS.filter(({ kind }) => kind === 'sayfa').map((tur) => [tur.views[0], tur.id]).reverse());
const CIZILEN = { ...SAYFA, rapor: 'raporlar' };
const Cizim = ({ id }) => <svg className="om-cizim" viewBox="0 0 92 58" aria-hidden="true">{CIZIM[id]}</svg>;

/* ── 1 · Rota: kişinin sırası ─────────────────────────────────── */
function Rota({ basla, kitle, kitleSec }) {
  const [ara, setAra] = useState('');
  const yol = JOURNEYS[kitle].map(bul);
  const siradaki = yol.find((tur) => durum(tur)[0] === 'yarim') ?? yol.find((tur) => durum(tur)[0] === 'yeni');
  const biten = yol.filter((tur) => durum(tur)[0] === 'bitti').length;
  const kalan = eslesen(ara).filter((tur) => ara || !yol.includes(tur));
  return (
    <div className="om om-rota">
      <section className="om-yol">
        <header><div><h2>{AUDIENCES.find(({ id }) => id === kitle).label} rotası</h2><p>{yol.length} turun {biten} tanesi tamam. Sırayla gidebilir, istediğinizden başlayabilirsiniz.</p></div><Kitle kitle={kitle} sec={kitleSec} /></header>
        <ol>{yol.map((tur) => (
          <li key={tur.id} data-durum={durum(tur)[0]} data-siradaki={tur === siradaki ? '' : undefined}>
            <i>{durum(tur)[0] === 'bitti' && <Icons.Check size={12} aria-hidden="true" />}</i>
            <div><h3>{tur.title}</h3><p>{tur.summary}</p>{tur === siradaki && <button type="button" className="btn primary sm" onClick={() => basla(tur)}><Icons.Play size={13} aria-hidden="true" /> {dugme(tur)}</button>}</div>
            <Isaret tur={tur} />
            {tur !== siradaki && <button type="button" className="btn ghost sm" onClick={() => basla(tur)}>{dugme(tur)}</button>}
          </li>
        ))}</ol>
      </section>
      <section className="om-diger">
        <Ara deger={ara} yaz={setAra} />
        {['akis', 'sayfa'].map((tur) => { const l = kalan.filter(({ kind }) => kind === tur); return l.length > 0 && <div key={tur}><h3>{tur === 'akis' ? 'Diğer iş akışları' : 'Sayfaları keşfet'}</h3><ul>{l.map((t) => <li key={t.id}><button type="button" onClick={() => basla(t)}><span>{t.title}</span><Isaret tur={t} /></button></li>)}</ul></div>; })}
      </section>
    </div>
  );
}

/* ── 2 · Dizin: liste ve ayrıntı ──────────────────────────────── */
function Dizin({ basla, kitle, kitleSec }) {
  const [ara, setAra] = useState('');
  const [secili, setSecili] = useState('liste');
  const [acik, setAcik] = useState(false);
  const yol = JOURNEYS[kitle].map(bul);
  const sonuc = eslesen(ara);
  const gruplar = ara ? [['Sonuçlar', sonuc]] : [['Sizin rotanız', yol, true], ['İş akışları', TOURS.filter(({ kind, id }) => kind === 'akis' && !JOURNEYS[kitle].includes(id))], ['Sayfalar', TOURS.filter(({ kind, id }) => kind === 'sayfa' && !JOURNEYS[kitle].includes(id))]];
  const tur = bul(secili);
  const konular = tur.views.map(topicOfView).filter(Boolean);
  return (
    <div className="om om-dizin" data-acik={acik || undefined}>
      <nav aria-label="Turlar ve yazılar">
        <Ara deger={ara} yaz={setAra} />
        {gruplar.map(([ad, liste, rota]) => <section key={ad}><h2>{ad}</h2><ul className={rota ? 'is-rota' : undefined}>{liste.map((t) => (
          <li key={t.id} data-durum={durum(t)[0]}><button type="button" aria-current={t.id === secili ? 'true' : undefined} onClick={() => { setSecili(t.id); setAcik(true); }}><i aria-hidden="true">{durum(t)[0] === 'bitti' && <Icons.Check size={10} />}</i><span>{t.title}</span>{durum(t)[0] === 'yenilendi' ? <small>Yenilendi</small> : durum(t)[0] === 'yarim' ? <small>{durum(t)[1]}/{durum(t)[2]}</small> : null}</button></li>
        ))}</ul></section>)}
        {ara && !sonuc.length && <p className="guide-empty">“{ara}” için tur bulunamadı.</p>}
      </nav>
      <article>
        <button type="button" className="btn ghost sm om-geri" onClick={() => setAcik(false)}><Icons.ArrowLeft size={14} aria-hidden="true" /> Bütün turlar</button>
        <header>
          <div><small>{TUR_ADI[tur.kind]}</small><h2>{tur.title}</h2><p>{tur.summary}</p></div>
          <Kitle kitle={kitle} sec={kitleSec} />
        </header>
        <div className="om-tur">
          <div>
            <ol>{tur.chapters.map((ad) => <li key={ad}><button type="button" onClick={() => basla(tur)}>{ad}</button></li>)}</ol>
            <p><button type="button" className="btn primary" onClick={() => basla(tur)}><Icons.Play size={14} aria-hidden="true" /> {dugme(tur)}</button>{durum(tur)[0] === 'yarim' && <button type="button" className="btn ghost" onClick={() => basla(tur)}>Baştan başla</button>}<span>{tur.minutes} dakika</span><Isaret tur={tur} /></p>
          </div>
          <div className="om-onizleme">{tur.views.map((view, i) => <figure key={view}><Cizim id={tur.kind === 'sayfa' ? tur.id === 'hareketler' ? 'raporlar' : tur.id : CIZILEN[view]} />{tur.views.length > 1 && <figcaption>{i + 1}. {bul(CIZILEN[view]).title}</figcaption>}</figure>)}</div>
        </div>
        {konular.map((konu) => <section key={konu.id} className="om-yazi"><h3>{konular.length > 1 ? konu.title : 'Yazılı anlatım'}</h3>{konu.parts.map((part) => <details key={part.title}><summary>{part.question}<Icons.ChevronDown size={14} aria-hidden="true" /></summary><GuideSteps part={part} actions={{ can: () => false }} /></details>)}</section>)}
      </article>
    </div>
  );
}

/* ── 3 · Harita: uygulamanın küçük çizimi ─────────────────────── */
const BOLGE = [['Günlük iş', ['ozet', 'talepler', 'bilgin', 'ayarlar']], ['Plan', ['liste', 'gantt', 'kanban', 'takvim', 'yapi']], ['İzle', ['raporlar', 'karar', 'yonetici-raporu', 'ekip', 'projeler']]];
function Harita({ basla, kitle, kitleSec }) {
  const [akis, setAkis] = useState('proje-plani');
  const [yol, setYol] = useState('');
  const alan = useRef(null);
  const tur = bul(akis);
  const duraklar = useMemo(() => tur.views.map((view) => CIZILEN[view]), [tur]);
  useLayoutEffect(() => {
    const ciz = () => {
      const k = alan.current.getBoundingClientRect();
      const p = duraklar.map((id) => alan.current.querySelector(`[data-sayfa="${id}"] svg`)?.getBoundingClientRect()).filter(Boolean).map((b) => [b.left + b.width / 2 - k.left, b.top + b.height / 2 - k.top]);
      setYol(p.map(([x, y], i) => { if (!i) return `M${x} ${y}`; const [a, b] = p[i - 1]; return Math.abs(b - y) < 8 ? `C${a + (x - a) * .3} ${b - 70} ${a + (x - a) * .7} ${y - 70} ${x} ${y}` : `C${a} ${(b + y) / 2} ${x} ${(b + y) / 2} ${x} ${y}`; }).join(''));
    };
    ciz();
    const g = new ResizeObserver(ciz); g.observe(alan.current);
    return () => g.disconnect();
  }, [duraklar]);
  const akislar = JOURNEYS[kitle].map(bul).filter(({ kind }) => kind === 'akis').concat(TOURS.filter(({ kind, id }) => kind === 'akis' && !JOURNEYS[kitle].includes(id)));
  return (
    <div className="om om-harita">
      <nav aria-label="İş akışları">
        <h2>Ne yapmak istiyorsunuz?</h2>
        <ul>{akislar.map((t) => <li key={t.id}><button type="button" aria-pressed={t.id === akis} onClick={() => setAkis(t.id)}>{t.title}<Isaret tur={t} /></button></li>)}</ul>
        <Kitle kitle={kitle} sec={kitleSec} />
      </nav>
      <section>
        <header><div><h2>{tur.title}</h2><p>{tur.summary}</p></div><button type="button" className="btn primary" onClick={() => basla(tur)}><Icons.Play size={14} aria-hidden="true" /> {dugme(tur)} <span>{tur.minutes} dk</span></button></header>
        <div className="om-plan" ref={alan}>
          <svg className="om-cizgi" aria-hidden="true"><path key={akis + yol.length} d={yol} pathLength="1" /></svg>
          {BOLGE.map(([ad, sayfalar]) => <div key={ad} className="om-bolge"><h3>{ad}</h3><div>{sayfalar.map((id) => { const t = bul(id); const sira = duraklar.indexOf(id); return (
            <button key={id} type="button" data-sayfa={id} data-durak={sira >= 0 ? '' : undefined} data-durum={durum(t)[0]} onClick={() => basla(t)}>
              <span><Cizim id={id} />{sira >= 0 && <b>{sira + 1}</b>}</span><em>{t.title}</em><Isaret tur={t} />
            </button>); })}</div></div>)}
        </div>
      </section>
    </div>
  );
}

const DUZEN = { 1: Rota, 2: Dizin, 3: Harita };
export default function OgrenmeMerkeziDeneme({ secenek, basla }) {
  const [kitle, setKitle] = useState(secenek === '3' ? 'projectLead' : 'lead');
  const Duzen = DUZEN[secenek];
  return <Duzen basla={basla} kitle={kitle} kitleSec={setKitle} />;
}
