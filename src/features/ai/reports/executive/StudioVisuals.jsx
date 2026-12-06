'use client';
import React, { useLayoutEffect, useRef } from 'react';
import { HEPT_PATHS } from '../../../../components/ui';
import { Icons } from '../../../../components/icons';
import { wordDiff } from '../../../../domain/ai/report/reportRichText.js';

/**
 * Stüdyonun ortak görsel bileşenleri. Kapak minyatürü kurumsal kapak SVG'siyle aynı yedigen yollarını, dönüşümünü ve
 * palet renklerini kullanır (`HEPT_PATHS`, `matrix(0.666,0,0,0.666,225.938,193.562)`); resmî logo çizilmez. Korumalı
 * bloklar yalnızca sunucunun sunum modelini gösterir: istemci sayı hesaplamaz, bilinmeyen değeri sıfır yazmaz.
 */

const COVER_TEAL = '#077780';
const COVER_ORANGE = '#FF5620';
const COVER_NAVY = '#003087';
export const REPORT_TYPE_COVER_LABELS = Object.freeze({ haftalik: 'Haftalık Faaliyet Raporu', aylik: 'Aylık Faaliyet Raporu', ozel: 'Dönemsel Faaliyet Raporu' });
export const DEFAULT_REPORT_TITLE = 'Yönetici Değerlendirmesi ve Dönem Özeti';

function upperTr(text) {
  return String(text ?? '').toLocaleUpperCase('tr-TR');
}

/** A4 kapak minyatürü (lacivert ya da beyaz); metinler yalnızca yerleşimi temsil eder. */
export function CoverPreview({ variant = 'koyu', reportType = 'haftalik', title = '', subtitle = '', period = '', scope = '', size = 'md', decorative = false }) {
  const dark = variant === 'koyu';
  const ink = dark ? '#FFFFFF' : COVER_NAVY;
  const soft = dark ? '#CCD6E7' : '#595959';
  const shownTitle = title.trim() || DEFAULT_REPORT_TITLE;
  const shownSubtitle = subtitle?.trim() || scope;
  const wrapped = wrapWords(shownTitle, 22);
  const lines = wrapped.slice(0, 3);
  if (wrapped.length > lines.length) lines[2] = truncate(lines[2] + '…', 22);
  const coverRef = useRef(null);
  useLayoutEffect(() => {
    const cover = coverRef.current;
    if (!cover) return undefined;
    let active = true;
    const fit = () => {
      if (!active) return;
      for (const line of cover.querySelectorAll('[data-fit-cover]')) {
        line.removeAttribute('textLength');
        const width = 210 - 2 * 22;
        if (line.getComputedTextLength?.() > width) line.setAttribute('textLength', width);
      }
    };
    fit();
    void cover.ownerDocument.fonts?.ready.then(fit);
    return () => { active = false; };
  }, [shownTitle, subtitle, period, scope]);
  return <svg ref={coverRef} className={`ers-cover ers-cover-${size}`} viewBox="0 0 210 297" role={decorative ? 'presentation' : 'img'}
    aria-label={decorative ? undefined : `${dark ? 'Lacivert' : 'Beyaz'} kapak önizlemesi: ${shownTitle}`} aria-hidden={decorative ? 'true' : undefined}>
    <rect x="0" y="0" width="210" height="297" fill={dark ? COVER_NAVY : '#FFFFFF'} />
    {!dark && <rect x="0.5" y="0.5" width="209" height="296" fill="none" stroke="#EBEBEE" />}
    <g transform="matrix(0.666,0,0,0.666,225.938,193.562)" fill="none" strokeLinejoin="round">
      {HEPT_PATHS.map((path, index) => <path key={index} d={path.d}
        stroke={path.tone === 'orange' ? COVER_ORANGE : COVER_TEAL} strokeWidth={path.tone === 'orange' ? 0.916 : 0.616} />)}
    </g>
    <text x="22" y="34" fontSize="5.4" fontWeight="700" letterSpacing="1.4" fill={dark ? '#FFFFFF' : COVER_NAVY}>YÖNETİM RAPORU</text>
    <rect x="22" y="38" width="16" height="1.2" fill={COVER_ORANGE} />
    <text x="22" y="92" fontSize="5.6" fontWeight="700" letterSpacing="0.6" fill={ink}>{upperTr(REPORT_TYPE_COVER_LABELS[reportType] ?? REPORT_TYPE_COVER_LABELS.haftalik)}</text>
    <g>
      {lines.map((line, index) => <text key={line + index} x="22" y={108 + index * 15} fontSize="13" fontWeight="700" fill={ink} data-fit-cover="" lengthAdjust="spacingAndGlyphs">{line}</text>)}
    </g>
    {shownSubtitle && <text x="22" y={112 + lines.length * 15} fontSize="6.2" fill={soft} data-fit-cover="" lengthAdjust="spacingAndGlyphs">{truncate(shownSubtitle, 46)}</text>}
    <g transform={`translate(22 ${152 + lines.length * 6})`}>
      {[['Rapor Dönemi', period], ['Kapsam', scope]].map(([label, value], index) => <g key={label} transform={`translate(0 ${index * 13})`}>
        <text x="0" y="0" fontSize="4.6" fontWeight="700" fill={soft}>{label}</text>
        <text x="0" y="6.4" fontSize="5" fill={ink} data-fit-cover="" lengthAdjust="spacingAndGlyphs">{truncate(value || '—', 44)}</text>
      </g>)}
    </g>
    <text x="22" y="276" fontSize="4.4" fill={soft}>Sınıflandırma · Kurum İçi</text>
  </svg>;
}

function truncate(text, max) {
  const chars = Array.from(String(text ?? ''));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

function wrapWords(text, width) {
  const words = String(text).split(/\s+/u).filter(Boolean);
  const segments = words.flatMap((word) => {
    const chars = Array.from(word);
    return Array.from({ length: Math.ceil(chars.length / width) }, (_, index) => chars.slice(index * width, (index + 1) * width).join(''));
  });
  const lines = [];
  let current = '';
  for (const word of segments) {
    if (!current) current = word;
    else if (Array.from(current + ' ' + word).length <= width) current += ` ${word}`;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Üretim sırasındaki yedigen kompozisyonu: aynı onaylı yollar üç katmanda, farklı hız ve yönde, yalnızca saydamlık ve
 * dönüş canlandırmasıyla. Hareket azaltıldığında durağan ve sakin bir kompozisyon kalır.
 */
export function HeptagonMotion({ phase = 0 }) {
  return <div className="ers-motion" data-phase={phase} aria-hidden="true">
    <svg viewBox="-160 -10 300 300" className="ers-motion-svg">
      <defs>
        <radialGradient id="ersGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="-15" cy="140" r="132" fill="url(#ersGlow)" className="ers-motion-glow" />
      {[0, 1, 2].map((layer) => <g key={layer} className={`ers-motion-layer ers-motion-layer-${layer}`}>
        {HEPT_PATHS.map((path, index) => <path key={index} d={path.d} className={`ers-motion-path ers-motion-${path.tone}`}
          style={{ animationDelay: `${index * 0.18 + layer * 0.4}s` }} />)}
      </g>)}
    </svg>
  </div>;
}

/** Zengin metin bloklarının salt okunur gösterimi (inceleme, karşılaştırma, salt okunur taslak). */
export function RichBlocks({ blocks = [], className = '' }) {
  const out = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index];
    if (block.tur === 'madde' || block.tur === 'numara') {
      const items = [];
      const start = index;
      while (index < blocks.length && blocks[index].tur === block.tur) { items.push(blocks[index]); index += 1; }
      const Tag = block.tur === 'madde' ? 'ul' : 'ol';
      out.push(<Tag key={`l${start}`} className={`ers-list ${block.tur === 'madde' ? 'ers-list-bullet' : 'ers-list-ordered'}`}>
        {items.map((item, itemIndex) => <li key={itemIndex}><p><Runs runs={item.parcalar} /></p></li>)}
      </Tag>);
      continue;
    }
    out.push(block.tur === 'alt_baslik'
      ? <h5 key={index} className="ers-subheading"><Runs runs={block.parcalar} /></h5>
      : <p key={index}><Runs runs={block.parcalar} /></p>);
    index += 1;
  }
  return <div className={`ers-prose ${className}`}>{out}</div>;
}

function Runs({ runs = [] }) {
  return runs.map((run, index) => {
    let node = run.metin;
    if (run.alti_cizili) node = <u>{node}</u>;
    if (run.italik) node = <em>{node}</em>;
    if (run.kalin) node = <strong>{node}</strong>;
    return <React.Fragment key={index}>{node}</React.Fragment>;
  });
}

/** Sözcük düzeyinde karşılaştırma: silinen ve eklenen metin hem renk hem çizgi/altı çizgiyle ayrılır. */
export function DiffView({ before, after, labelBefore = 'Önceki', labelAfter = 'Öneri' }) {
  const diff = wordDiff(before, after);
  return <div className="ers-diff">
    <div className="ers-diff-legend" aria-hidden="true">
      <span className="ers-diff-key is-removed">{labelBefore}</span>
      <span className="ers-diff-key is-added">{labelAfter}</span>
    </div>
    <p className="ers-diff-body">
      {diff.parcalar.map((part, index) => part.tur === 'ayni'
        ? <span key={index}>{part.metin}</span>
        : part.tur === 'silinen'
          ? <del key={index}><span className="ers-visually-hidden">[silinen: </span>{part.metin}<span className="ers-visually-hidden">]</span></del>
          : <ins key={index}><span className="ers-visually-hidden">[eklenen: </span>{part.metin}<span className="ers-visually-hidden">]</span></ins>)}
    </p>
    {diff.kesildi && <p className="ers-hint">Metin uzun olduğu için karşılaştırma bütün metin değişimi olarak gösteriliyor.</p>}
  </div>;
}

/** Korumalı blok çerçevesi: kullanıcıya bu içeriğin neden düzenlenemediğini söyler. */
export function ProtectedFrame({ title, reason = 'Sunucunun yetkili kayıtlardan hesapladığı içerik; metin düzenleyiciyle değiştirilemez.', children }) {
  return <figure className="ers-protected">
    <figcaption className="ers-protected-head">
      <span className="ers-protected-title">{title}</span>
      <span className="ers-protected-lock" title={reason}><Icons.Shield size={12} aria-hidden="true" /> Korumalı</span>
    </figcaption>
    <div className="ers-protected-body">{children}</div>
    <p className="ers-visually-hidden">{reason}</p>
  </figure>;
}

export function KpiCards({ cards = [] }) {
  if (!cards.length) return null;
  return <ProtectedFrame title="Gösterge kartları">
    <div className="ers-kpis">
      {cards.map((card) => <div key={card.name} className="ers-kpi" style={{ '--ers-kpi-accent': `#${card.renk}` }}>
        <span className="ers-kpi-value">{card.degerMetni}</span>
        <span className="ers-kpi-label">{card.etiket}</span>
        <span className="ers-kpi-desc">{card.aciklama}</span>
      </div>)}
    </div>
  </ProtectedFrame>;
}

export function OpenTaskChart({ chart }) {
  if (!chart) return null;
  const max = Math.max(1, ...chart.noktalar.map((point) => point.deger));
  return <ProtectedFrame title="Şekil 1">
    <div className="ers-chart" role="img" aria-label={`${chart.baslik}: ${chart.noktalar.map((point) => `${point.etiket} ${point.deger}`).join(', ')}`}>
      {chart.noktalar.map((point) => <div key={point.etiket} className="ers-chart-row">
        <span className="ers-chart-label">{point.etiket}</span>
        <span className="ers-chart-track"><span className="ers-chart-bar" style={{ width: `${(point.deger / max) * 100}%`, background: `#${point.renk}` }} /></span>
        <span className="ers-chart-value">{point.deger}</span>
      </div>)}
    </div>
    <p className="ers-caption">Şekil 1: {chart.baslik}</p>
  </ProtectedFrame>;
}

export function ProjectTable({ table }) {
  if (!table) return null;
  return <ProtectedFrame title="Tablo 1">
    <p className="ers-caption">Tablo 1: {table.baslik}</p>
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label="Tablo 1">
      <table className="ers-table" aria-label={`Tablo 1: ${table.baslik}`}>
        <thead><tr><th scope="col">Proje</th><th scope="col">Dönemde Tamamlanan</th><th scope="col">Veri Kapsamı</th></tr></thead>
        <tbody>
          {table.satirlar.map((row, index) => <tr key={index}><th scope="row">{row.proje}</th><td>{row.degerMetni}</td><td>{row.kapsam}</td></tr>)}
        </tbody>
        <tfoot><tr><th scope="row">Kapsam Toplamı</th><td>{table.toplam?.degerMetni ?? '—'}</td><td>{table.toplam?.kapsam ?? '—'}</td></tr></tfoot>
      </table>
    </div>
    {table.notlar.length > 0 && <p className="ers-caption">{table.notlar.join(' ')}</p>}
  </ProtectedFrame>;
}

export function SourceNote({ text }) {
  if (!text) return null;
  return <ProtectedFrame title="Kaynak ve Yöntem Notu" reason="Kaldırılamaz bütünlük açıklaması: kanıt sınırlarını ve yapay zekâ desteğini bildirir.">
    <p className="ers-source-note"><strong>Kaynak ve Yöntem Notu:</strong> {text}</p>
  </ProtectedFrame>;
}

export function AppendixTable({ appendix }) {
  if (!appendix) return null;
  return <ProtectedFrame title="Ekler">
    <h4 className="ers-appendix-title">{appendix.baslik}</h4>
    <p className="ers-caption">{appendix.giris}</p>
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={appendix.baslik}>
      <table className="ers-table ers-table-dense" aria-label={appendix.baslik}>
        <caption className="ers-caption">Tablo {appendix.sira}. {appendix.aciklama}</caption>
        <thead><tr>{appendix.sutunlar.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{appendix.satirlar.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => cellIndex === 0
          ? <th key={cellIndex} scope="row">{cell}</th> : <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </ProtectedFrame>;
}

const TYPE_LABELS = Object.freeze({ olcu: 'Ölçü', gorev: 'Görev', not: 'Görev notu', hareket: 'Hareket özeti', turetilmis: 'Sunucu türetimi', kaynak: 'Yönetici kaynağı' });
const SOURCE_FILE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });
const CLAIM_LABELS = Object.freeze({
  nesnel_olgu: 'Olgu', desteklenen_yorum: 'Yorum', desteksiz_maddi_iddia: 'Desteksiz maddi iddia', editoryal_dil: 'Dil'
});

export function ClaimSummary({ claim }) {
  return <>
    <span className={`ers-claim-class is-${claim.sinif}`}>{CLAIM_LABELS[claim.sinif] ?? claim.sinif}</span>
    <span className="ers-claim-quote">“{claim.alinti}”{!claim.bulundu && ' · Birebir eşleşme yok'}</span>
    <span className="ers-claim-refs">{claim.kanitlar.join(', ')}</span>
  </>;
}

export function ReviewDisclosure({ item }) {
  return <>{item.yonerge ?? item.etiket}{item.kanitlar.length > 0 && ` (${item.kanitlar.join(', ')})`}</>;
}

/** Yetkili kanıt öğesinin inceleme gösterimi; not metni kayıtlı kullanıcı metni olarak işaretlenir. */
export function EvidenceItem({ item, evidenceById }) {
  return <div className={`ers-ev ers-ev-${item.tur}`}>
    <span className="ers-ev-type"><span className="ers-ev-id">{item.kimlik}</span>{TYPE_LABELS[item.tur] ?? item.tur}</span>
    {item.tur === 'olcu' && <span className="ers-ev-main">{item.etiket}: <strong>{item.deger ?? 'bilinmiyor'}</strong> <span className="ers-ev-meta">{[item.kapsam, item.zaman, item.kismi ? 'kısmi' : null].filter(Boolean).join(' · ')}</span></span>}
    {item.tur === 'gorev' && <>
      <span className="ers-ev-main">{item.baslik}</span>
      <span className="ers-ev-meta">{[item.proje, item.durum, item.oncelik, item.hedefBitis ? `hedef ${item.hedefBitis}` : null,
        item.gerceklesenBitis ? `gerçekleşen ${item.gerceklesenBitis}` : null,
        item.tamamlandigiProje ? `tamamlandığı proje ${item.tamamlandigiProje}` : null,
        item.gecikmeGun ? `${item.gecikmeGun} gün gecikme` : null].filter(Boolean).join(' · ')}</span>
      {Object.entries({ oncul: 'Öncül', ardil: 'Ardıl' }).map(([key, label]) => item.bagimliliklar?.[key]?.length > 0 &&
        <span key={key} className="ers-ev-meta">{label}: {item.bagimliliklar[key].map((id) => {
          const related = evidenceById?.get(id);
          return related?.tur === 'gorev' ? `${id} · ${related.baslik}` : id;
        }).join(', ')}
          {item.bagimliliklar[`${key}_gosterilmeyen_sayi`] ? ` (+${item.bagimliliklar[`${key}_gosterilmeyen_sayi`]} gösterilmeyen)` : ''}</span>)}
      {item.isaretler.length > 0 && <span className="ers-ev-tags">{item.isaretler.map((tag) => <span key={tag}>{tag}</span>)}</span>}
    </>}
    {item.tur === 'not' && <>
      <span className="ers-ev-meta">{[item.gorev ?? 'Görev', item.gorevKaniti, item.proje,
        item.kayitZamani ? `kayıt ${item.kayitZamani}` : 'kayıt zamanı bilinmiyor',
        item.surum === 'tarihsel' ? 'tarihsel not' : null,
        item.surumSira != null ? `sürüm ${item.surumSira}/${item.toplamSurum}` : null,
        item.sonrakiDegisiklik ? `sonraki değişiklik ${item.sonrakiDegisiklik}` : null,
        item.kirpildi ? 'kırpıldı' : null].filter(Boolean).join(' · ')}</span>
      <blockquote className="ers-ev-note" lang="tr">{item.metin}</blockquote>
      <span className="ers-ev-meta">Kayıtlı kullanıcı metni; doğrulanmış olgu değildir.{item.yonergeIceriyor ? ' İçindeki yönergeler izlenmedi.' : ''}</span>
    </>}
    {item.tur === 'hareket' && <span className="ers-ev-main">{item.ozet} <span className="ers-ev-meta">{item.zaman}{item.kismi ? ' · kısmi kayıt' : ''}</span></span>}
    {item.tur === 'turetilmis' && <span className="ers-ev-main">{item.etiket}{item.ozet ? `: ${item.ozet}` : ''} <span className="ers-ev-meta">{item.kosul}</span></span>}
    {item.tur === 'kaynak' && <>
      <span className="ers-ev-badge">Yönetici kaynağı · doğrulanmış Rota kaydı değildir</span>
      <span className="ers-ev-meta ers-ev-source-meta">{[item.kaynakAdi, /^Y[1-9]\d*$/u.test(item.kaynak) ? `Belge ${item.kaynak.slice(1)}` : null, SOURCE_FILE_LABELS[item.dosyaTuru], item.konum].filter(Boolean).join(' · ')}</span>
      <blockquote className="ers-ev-note ers-ev-source" lang="tr" tabIndex={0} aria-label={`Kaynak alıntısı ${item.kimlik}`}>{item.metin}</blockquote>
    </>}
  </div>;
}
