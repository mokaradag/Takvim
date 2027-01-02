'use client';
import React, { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { HEPT_PATHS } from '../../../../components/ui';
import { Icons } from '../../../../components/icons';
import { revealStudioElement, revealStudioHorizontal, STUDIO_STAGES } from './studioModel.js';
import { REPORT_TYPE_COVER_LABELS } from './StudioVisuals.jsx';

/**
 * Stüdyonun bütün aşamalarda aynı kalan parçaları: başlıktaki eylem alanı, aşama çizgisi, belge kapağı ve panel
 * sekmeleri. Aşamalar kendi durumlarını yönetir; burada yalnızca ortak yerleşim öğeleri bulunur.
 */

const ActionSlot = createContext(undefined);
export const StageActionSlot = ActionSlot.Provider;

/**
 * Aşamanın ana eylemleri Stüdyo başlığında görünür. Düğme, durumunu bilen aşamada tanımlı kalır ve başlıktaki yere
 * taşınır. Sağlayıcı yoksa (aşama tek başına kullanılıyorsa) eylemler yerinde gösterilir.
 */
export function StageActions({ children }) {
  const slot = useContext(ActionSlot);
  if (slot === undefined) return <div className="ers-actions">{children}</div>;
  return slot && createPortal(children, slot);
}

export function StudioStepper({ stage, availability, done, onSelect }) {
  const activeIndex = STUDIO_STAGES.findIndex((item) => item.kimlik === stage);
  return <nav className="ers-stepper" data-tour="rapor.asamalar" aria-label="Rapor aşamaları">
    <ol>
      {STUDIO_STAGES.map((item, index) => {
        const current = item.kimlik === stage;
        const complete = done.has(item.kimlik);
        const available = availability[item.kimlik];
        return <li key={item.kimlik} className={`ers-step${current ? ' is-current' : ''}${complete ? ' is-done' : ''}${index < activeIndex ? ' is-passed' : ''}`}>
          <button type="button" data-tour="rapor.asama" data-tour-key={item.kimlik} onClick={() => onSelect(item.kimlik)} disabled={!available && !current} title={item.aciklama}
            aria-current={current ? 'step' : undefined}
            aria-label={`${index + 1}. ${item.etiket}${current ? ' (geçerli aşama)' : complete ? ' (tamamlandı)' : !available ? ' (henüz kullanılamaz)' : ''}`}>
            <span className="ers-step-dot" aria-hidden="true">{complete && !current && <Icons.Check size={9} />}</span>
            <span className="ers-step-label">{item.etiket}</span>
          </button>
        </li>;
      })}
    </ol>
  </nav>;
}

/** Belgenin kapak şeridi. Word kapağının renklerini, başlığını ve sağ alttaki yedigen çeyreğini kullanır; uygulama temasıyla değişmez. */
export function CoverBand({ variant = 'koyu', reportType, title, subtitle = '', period = '', level = 3, children = null }) {
  const Heading = `h${level}`;
  return <div className={`ers-coverband is-${variant}`}>
    <svg className="ers-coverband-art" viewBox="-147 4 133 136" preserveAspectRatio="xMaxYMax meet" aria-hidden="true" focusable="false">
      {HEPT_PATHS.map((path, index) => <path key={index} d={path.d} className={`is-${path.tone}`} />)}
    </svg>
    <span className="ers-coverband-kicker">{REPORT_TYPE_COVER_LABELS[reportType] ?? reportType}</span>
    <Heading className="ers-coverband-title">{title}</Heading>
    {subtitle && <span className="ers-coverband-subtitle">{subtitle}</span>}
    {period && <span className="ers-coverband-period">{period}</span>}
    {children}
  </div>;
}

/** Sağ panelin sekmeleri: ok, Home ve End tuşlarıyla gezilir; seçili sekme klavye sırasındaki tek duraktır. `children` sekme değildir, listenin yanında durur. */
export function PanelTabs({ label, prefix, tabs, active, onSelect, activeRef = null, children = null }) {
  const move = (event, index) => {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : null;
    if (next === null) return;
    event.preventDefault();
    const list = event.currentTarget.closest('[role="tablist"]');
    const targetId = `${prefix}tab-${tabs[next].id}`;
    onSelect(tabs[next].id);
    const tab = list?.querySelector(`#${targetId}`);
    tab?.focus({ preventScroll: true });
    const reveal = () => {
      const current = list?.querySelector(`#${targetId}`);
      if (!current || document.activeElement !== current) return;
      revealStudioHorizontal(current, list);
      revealStudioElement(current);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
    else reveal();
  };
  return <div className="ers-panel-tabs">
    <div role="tablist" aria-label={label}>{tabs.map(({ id, label: text, icon, count = 0, countLabel, alert = false }, index) => {
      const Icon = Icons[icon];
      const selected = active === id;
      return <button key={id} type="button" role="tab" data-tour="rapor.panel" data-tour-key={id} id={`${prefix}tab-${id}`} ref={selected ? activeRef : null}
        aria-selected={selected} aria-controls={`${prefix}panel-${id}`} tabIndex={selected ? 0 : -1} className={selected ? 'is-active' : ''}
        onClick={() => onSelect(id)} onKeyDown={(event) => move(event, index)}>
        <span className="ers-tab-icon" aria-hidden="true"><Icon size={16} />
          {alert ? <span className="ers-tab-alert" /> : count > 0 && <span className="ers-tab-count">{count}</span>}</span>
        <span>{text}</span>
        {alert ? <span className="ers-visually-hidden"> (düzeltme gerekiyor)</span> : count > 0 && <span className="ers-visually-hidden"> ({countLabel})</span>}
      </button>;
    })}</div>
    {children}
  </div>;
}
