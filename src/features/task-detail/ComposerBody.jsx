'use client';
import { Fragment, useEffect, useRef } from 'react';
import { Icons } from '../../components/icons';
import { DETAILED_COLUMNS, SHORT_FIELDS } from './composerLayout.js';

const place = (ids, fields) => ids.map((id) => fields[id] && <Fragment key={id}>{fields[id]}</Fragment>);

/** Kapalıyken özeti okunan bölüm; aynı anda yalnızca biri açıktır. */
function ComposerGroup({ group, open, summary, onToggle, children }) {
  const panelId = `yeni-gorev-bolum-${group.id}`;
  return (
    <section className="composer-group">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={onToggle}>
          <b>{group.title}</b>
          <span>{summary}</span>
          <Icons.ChevronDown size={15} aria-hidden="true" />
        </button>
      </h3>
      {open && <div id={panelId}>{children}</div>}
    </section>
  );
}

/**
 * Yeni görev penceresinin gövdesi: başlık ve düzenin söylediği sütunlar.
 *
 * Alanları kurmaz, yalnızca yerleştirir; tek kaydırma yüzeyi gövdedir. İlk sütun
 * görünür alana sığdığında, uzun plan kaydırılırken yerinde kalır.
 */
export function ComposerBody({ detailed, layout, title, fields, summaries, openGroup, onOpenGroup }) {
  const bodyRef = useRef(null);
  const firstRef = useRef(null);
  useEffect(() => {
    const body = bodyRef.current;
    const first = firstRef.current;
    if (!body || !first || typeof ResizeObserver !== 'function') return undefined;
    const update = () => { first.dataset.fits = String(body.clientHeight > 0 && first.offsetHeight <= body.clientHeight); };
    const observer = new ResizeObserver(update);
    observer.observe(body);
    observer.observe(first);
    return () => observer.disconnect();
  }, [detailed, layout]);

  if (!detailed) {
    return <div className="composer-body">{title}<div className="composer-column">{place(SHORT_FIELDS, fields)}</div></div>;
  }
  return (
    <div className="composer-body" ref={bodyRef}>
      {title}
      {DETAILED_COLUMNS[layout].map((column, index) => (
        <div key={column.id} className={`composer-column is-${column.id}`} role={column.label ? 'group' : undefined} aria-label={column.label}>
          <div className="composer-column-body" ref={index ? undefined : firstRef}>
            {column.title && <h3 className="composer-column-title">{column.title}</h3>}
            {column.fields && place(column.fields, fields)}
            {column.groups?.map((group) => (group.fields.some((id) => fields[id]) ? (
              <ComposerGroup
                key={group.id}
                group={group}
                open={openGroup === group.id}
                summary={summaries[group.id]}
                onToggle={() => onOpenGroup(openGroup === group.id ? null : group.id)}
              >
                {place(group.fields, fields)}
              </ComposerGroup>
            ) : null))}
          </div>
        </div>
      ))}
    </div>
  );
}
