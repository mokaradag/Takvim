'use client';
import React from 'react';
import { Icons } from '../../../../components/icons';
import { REPORT_CUSTOM_ROLE_LABELS } from '../../../../domain/ai/report/reportStructure.js';
import { REPORT_COMPONENT_TYPE_LABELS } from '../../../../domain/ai/report/reportComponentComposition.js';
import { reportTransformTarget } from '../../../../domain/ai/report/reportRefinementActions.js';
import { richTextWordCount } from '../../../../domain/ai/report/reportRichText.js';

/**
 * Bilgin Aşama 4I-E4B — bağlamsal paneldeki "Bölüm" sekmesi.
 *
 * Bölümün başlığı, rolü, amacı, kullanabileceği ek kaynaklar (seçilen kapsamla), bileşenleri ve durumu tek yerde
 * gösterilir. İkinci bir durum modeli yoktur: her değer taslağın sunucu görünümünden (yapılandırma, plan yapısı, kaynak
 * özeti, kompozisyon) okunur. Değişikliğin sonucu türüne göre açıklanır: biçim anında uygulanır, metin bölümün
 * incelemesini yeniler, yapı ve kaynak kararı raporun yeniden üretilmesini gerektirir.
 */

const NUMBER = new Intl.NumberFormat('tr-TR');
const FILE_TYPE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });

function sectionSources(draft, sectionId) {
  const summary = draft.kaynaklar;
  if (!summary) return { mode: 'yok', items: [] };
  const documents = summary.belgeler ?? [];
  const allowed = draft.yapi?.bolumler?.find(({ kimlik }) => kimlik === sectionId)?.kaynaklar;
  const ids = Array.isArray(allowed) ? new Set(allowed) : null;
  const items = [
    ...(summary.ekBilgi && (!ids || ids.has('Y0')) ? [{ kimlik: 'Y0', ad: 'Yöneticinin ek bilgisi', tur: 'Not', kapsam: null, belge: false }] : []),
    ...documents.filter(({ kimlik }) => !ids || ids.has(kimlik)).map((document) => ({
      kimlik: document.kimlik, ad: document.ad, tur: FILE_TYPE_LABELS[document.dosyaTuru] ?? 'Belge', kapsam: document.kapsam ?? null, belge: true
    }))
  ];
  return { mode: ids ? 'atamali' : 'otomatik', items };
}

export function StudioSectionPanel({ draft, doc, sectionId, number, edited = false, reviewed = false, componentsAvailable = true, components = [], readOnly, onResynthesize, onConfigure, onComponents, onInspectSource }) {
  const meta = draft.bolumler.find(({ kimlik }) => kimlik === sectionId);
  const section = doc.bolumler.find(({ kimlik }) => kimlik === sectionId);
  if (!meta || !section) return <p className="ers-hint">Bir bölüm seçin.</p>;
  const sources = sectionSources(draft, sectionId);
  const role = meta.rol ? (REPORT_CUSTOM_ROLE_LABELS[meta.rol] ?? 'Kurumsal bölüm') : 'Kurumsal bölüm';
  const range = meta.sozcukAraligi;
  const synthesisProblem = reportTransformTarget(section.bloklar).problem('yeniden_sentezle');
  const sessionOpen = Boolean(draft.kaynaklar?.oturum);
  return <div className="ers-section-panel">
    <header className="ers-sp-head">
      <span className="ers-sp-number" aria-hidden="true">{number}</span>
      <div>
        <h4>{meta.baslik}</h4>
        <p className="ers-sp-badges">
          <span className="ers-badge is-model">{role}</span>
          {meta.zorunlu && <span className="ers-badge is-model">Zorunlu</span>}
          {(edited || meta.duzenlendi) && <span className="ers-badge is-edited">Düzenlendi</span>}
          {/* Kaydedilmemiş düzenlemesi olan bölüm incelenmiş sayılmaz; değer anahattaki kuralla aynıdır. */}
          {reviewed && <span className="ers-badge is-reviewed">İncelendi</span>}
        </p>
      </div>
    </header>

    <dl className="ers-sp-facts">
      <div><dt>Amaç</dt><dd>{meta.amac?.trim() || 'Kurumsal rapor planındaki bölüm rehberiyle yazıldı.'}</dd></div>
      <div><dt>Uzunluk</dt><dd>{NUMBER.format(richTextWordCount(section))} sözcük{range ? ` · önerilen ${NUMBER.format(range[0])}–${NUMBER.format(range[1])}` : ''}</dd></div>
      <div><dt>Bileşenler</dt><dd>{components.length
        ? components.map((component) => component ? REPORT_COMPONENT_TYPE_LABELS[component.tur] ?? component.tur : 'Geçersiz bileşen').join(', ')
        : 'Bu bölümde bileşen yok'}</dd></div>
    </dl>

    <section className="ers-sp-block" aria-labelledby="ers-sp-kaynak">
      <h5 id="ers-sp-kaynak">Ek kaynaklar</h5>
      {sources.mode === 'yok' ? <p className="ers-hint">Bu rapor ek kaynak kullanmadan hazırlandı.</p> : <>
        <p className="ers-hint">{sources.mode === 'atamali' ? 'Bu bölümün kullanmasına izin verilen kaynaklar aşağıda listelenmiştir.' : 'Bilgin, rapordaki ek kaynakları uygun bölümlere kendisi yerleştirdi.'}</p>
        {sources.items.length ? <ul className="ers-sp-sources">
          {sources.items.map((item) => <li key={item.kimlik}>
            <span className="ers-source-type" aria-hidden="true">{item.tur}</span>
            <span className="ers-sp-source-copy">
              <strong>{item.ad}</strong>{item.belge && <small>Belge {item.kimlik.slice(1)}</small>}
              <small>{item.kapsam ? `Kapsam: ${item.kapsam}` : item.belge ? 'Tüm belge kullanıldı' : 'Yönetici notu'}</small>
            </span>
            {item.belge && sessionOpen && <button type="button" className="btn ghost sm" onClick={() => onInspectSource(item)}
              aria-label={`${item.ad} kaynağını incele, belge ${item.kimlik.slice(1)}`}><Icons.Search size={13} aria-hidden="true" /> İncele</button>}
          </li>)}
        </ul> : <p className="ers-hint">Bu bölüm için izin verilen ek kaynak yok.</p>}
      </>}
    </section>

    <section className="ers-sp-block" aria-labelledby="ers-sp-eylem">
      <h5 id="ers-sp-eylem">Bölüm eylemleri</h5>
      <div className="ers-sp-actions">
        <button type="button" className="btn sm" disabled={readOnly || Boolean(synthesisProblem)} onClick={onResynthesize}>
          <Icons.Sparkles size={13} aria-hidden="true" /> Bölümü yeniden sentezle…
        </button>
        {componentsAvailable && <button type="button" className="btn ghost sm" onClick={onComponents} disabled={readOnly}>
          <Icons.Layers size={13} aria-hidden="true" /> Bileşenleri düzenle
        </button>}
        <button type="button" className="btn ghost sm" onClick={onConfigure}>
          <Icons.Settings size={13} aria-hidden="true" /> Başlık, amaç ve kaynakları yapılandır
        </button>
      </div>
      {synthesisProblem && <p className="ers-hint">{synthesisProblem}</p>}
    </section>

    <section className="ers-sp-block ers-sp-impact" aria-labelledby="ers-sp-etki">
      <h5 id="ers-sp-etki">Değişikliklerin etkisi</h5>
      <ul>
        <li><strong>Biçim ve yerleşim</strong> (kalın, liste, bileşen yeri): hemen uygulanır; model çağrılmaz.</li>
        <li><strong>Metin</strong> (elle ya da Bilgin ile kabul edilen öneri): kaydedilir; bölümün incelemesi yenilenir.</li>
        <li><strong>Başlık, amaç ve kaynak ataması</strong>: Yapılandır aşamasında değişir; rapor yeniden üretilmelidir. Mevcut taslak siz yeniden üretene dek korunur.</li>
        <li><strong>Bölüm sırası</strong> (Özelleştirilmiş yapıda): anahattan değişir; yeniden üretim gerekmez, kayıt onayı düşürür.</li>
        <li><strong>Kaynak kapsamı ya da kaynağın kaldırılması</strong>: o kaynağı kullanan taslak geçersiz olur; onaydan önce sonucu açıklanır.</li>
      </ul>
    </section>
  </div>;
}
