'use client';
import React, { useId } from 'react';
import { Icons } from '../../../../components/icons';
import { sectionNumber } from './studioModel.js';
import { CoverBand } from './StudioFrame.jsx';

/**
 * Belgenin üretimden önceki hâli. Yapılandır ve Oluştur aşamaları aynı tuvali kullanır: kapak, bölüm sırası, atanmış
 * kaynaklar ve bileşenlerin yeri yapılandırmadan türetilir. Sayı ya da metin uydurulmaz; yazılmamış anlatı boş satırla,
 * veriye bağlı bileşen kesikli çerçeveyle gösterilir. Üretim sırasında yalnızca sunucunun bildirdiği evreler işaretlenir.
 */

const PLAN_STATES = Object.freeze({ kanit_varsa: 'Kanıt varsa', kapali: 'Kapalı' });
// Bileşenlerin şematik çizimi; satır ve sütun sayıları içerik önizlemesi değildir.
const PART_BARS = Object.freeze({ gosterge_kartlari: 4, sekil_1: 6, tablo_1: 3, ek_a: 5 });

export function StudioDocumentPreview({ plan, cover, sourceNames = null, loading = false, scopeMissing = false, structureError = false, stages = null, onOpen = null }) {
  const id = useId();
  const counts = new Map();
  for (const name of sourceNames?.values() ?? []) counts.set(name, (counts.get(name) ?? 0) + 1);
  let position = 0;
  const evidenceReady = stages?.kanit === 'tamamlandi';
  const settled = !stages || stages.plan === 'tamamlandi';
  const writing = stages?.yazim === 'basladi';
  const band = <CoverBand {...cover} />;
  return <div className="ers-canvas ers-preview" role="region" aria-label="Belge önizlemesi" tabIndex={onOpen ? undefined : 0}>
    <div className={`ers-document${stages ? ' is-producing' : ''}${settled ? ' is-settled' : ''}${writing ? ' is-writing' : ''}`}>
      {onOpen ? <button type="button" className="ers-coverband-button" onClick={() => onOpen('sunum')}
        title="Kapağı düzenle" aria-label={`Kapağı düzenle: ${cover.title}`}>{band}</button> : band}
      <section className="ers-page ers-plan" aria-labelledby={`${id}-baslik`}>
        <h3 id={`${id}-baslik`} className="ers-visually-hidden">Rapor planı</h3>
        <p className="ers-plan-note" role="status">{loading && 'Kayıtlı taslağın yapılandırması okunuyor; plan okuma tamamlandığında güncellenir.'}</p>
        {structureError && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> Yapı sekmesindeki hata düzeltilene kadar bu plan oluşturulamaz.</p>}
        {scopeMissing && <p className="ers-plan-note">Kapsam seçilmedi; bölüm başlıkları seçilen kapsama göre adlandırılır.</p>}
        {plan ? <ol className="ers-plan-list" aria-busy={loading || undefined}>
          {plan.map((section) => {
            const closed = section.durum === 'kapali';
            if (!closed) position += 1;
            const state = section.sunucu && closed ? 'Bu sunumda yok' : PLAN_STATES[section.durum];
            const title = section.baslik || 'Adsız özel bölüm';
            const evidence = evidenceReady && section.durum === 'acik' && !section.sunucu;
            const heading = <>
              <span className="ers-plan-index" aria-hidden="true">{closed ? '–' : sectionNumber(position - 1)}</span>
              <strong className="ers-plan-title">{title}</strong>
            </>;
            return <li key={section.kimlik} className={`ers-plan-item is-${section.durum}${section.sunucu ? ' is-server' : ''}${section.ozel ? ' is-custom' : ''}`}>
              <div className="ers-plan-head">
                {onOpen ? <button type="button" className="ers-plan-heading" title={section.sunucu ? 'Sunum ayarlarını aç' : 'Bölümü düzenle'}
                  onClick={() => onOpen(section.sunucu ? 'sunum' : 'yapi', section.kimlik)}>{heading}</button>
                  : <span className="ers-plan-heading">{heading}</span>}
                {section.ozel && <span className="ers-plan-tag">Özel bölüm</span>}
                {evidence && <span className="ers-plan-tag is-dayanak"><Icons.Link size={11} aria-hidden="true" /> Dayanak</span>}
                {state && !evidence && <span className="ers-plan-tag is-durum">{state}</span>}
              </div>
              {section.bilesenler.filter((component) => component?.kimlik === 'gosterge_kartlari').map((component) => <PlanPart key={component.kimlik} component={component} />)}
              {!section.sunucu && !closed && <span className="ers-plan-lines"><span className="ers-visually-hidden">Anlatı</span><i /><i /><i /></span>}
              {section.bilesenler.filter((component) => component && component.kimlik !== 'gosterge_kartlari').map((component) => <PlanPart key={component.kimlik} component={component} />)}
              {section.kaynaklar.length > 0 && <ul className="ers-plan-sources" aria-label={`${title} bölümüne atanan kaynaklar`}>
                {section.kaynaklar.map((source) => {
                  const name = <><Icons.Upload size={11} aria-hidden="true" /> {sourceNames?.get(source) ?? source}{counts.get(sourceNames?.get(source)) > 1 && ` (${source})`}</>;
                  return <li key={source}>{onOpen ? <button type="button" className="ers-plan-source" title="Kaynak yerleşimini aç" onClick={() => onOpen('yapi', source)}>{name}</button>
                    : <span className="ers-plan-source">{name}</span>}</li>;
                })}
              </ul>}
            </li>;
          })}
        </ol> : <p className="ers-plan-note">Bölüm düzeni, kurumsal rapor stili yüklendiğinde burada görünür.</p>}
      </section>
    </div>
  </div>;
}

function PlanPart({ component }) {
  const bars = PART_BARS[component.kimlik] ?? 0;
  return <span className={`ers-plan-part is-${component.kimlik} is-${component.durum}`}>
    <span className="ers-plan-part-name">{component.kisa}{component.durum === 'kosullu' && <span className="ers-visually-hidden"> (veriye bağlı)</span>}</span>
    {bars > 0 && <span className="ers-plan-part-sketch" aria-hidden="true">{Array.from({ length: bars }, (_, index) => <i key={index} />)}</span>}
  </span>;
}
