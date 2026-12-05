'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from '../icons';
import { Spinner } from '../Loader';
import {
  buildProjectCsv,
  buildProjectCsvBundle,
  buildProjectWorkbook,
  safeExportName
} from '../../lib/exportProjectData';
import { XLSX_CONTENT_TYPE } from '../../lib/xlsx/xlsxWorkbook';

function download(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function ProjectExportMenu({ project, projects = [], tasks = [], wbs = [], people = [] }) {
  const baseName = safeExportName(project?.name || 'MERGEN_Rota_Portfoy');
  // Kişi dizini proje sorumlusunun ADINI çözmek için taşınır: Gerçek Sistem
  // anlık görüntüsü projede yalnızca `leadId` (Sicil) tutar.
  const payload = { project, projects, tasks, wbs, people };
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState('');
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  const failureRef = useRef(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!failure || !menuRef.current?.open || !panel) return;
    panel.scrollTop = 0;
    const focused = document.activeElement;
    if (!panel.contains(focused)) return;
    const bounds = focused.getBoundingClientRect();
    const viewport = panel.getBoundingClientRect();
    // Uyarı eylemi görünümün dışına taşıdıysa klavye gezintisi uyarıdan sürer.
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      failureRef.current?.focus({ preventScroll: true });
    }
  }, [failure]);

  useEffect(() => {
    const menu = menuRef.current;
    const disarida = (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    };
    const klavye = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !menu.open) return;
      event.preventDefault();
      menu.open = false;
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', disarida, true);
    document.addEventListener('focusin', disarida);
    menu.addEventListener('keydown', klavye);
    return () => {
      document.removeEventListener('pointerdown', disarida, true);
      document.removeEventListener('focusin', disarida);
      menu.removeEventListener('keydown', klavye);
    };
  }, []);
  // Yeniden girişi DURUM DEĞİL ref engeller: `busy` bir sonraki çizime kadar
  // güncellenmez ve arka arkaya iki tıklama iki kare kuyruğa girebilirdi.
  // Büyük bir portföyde bu, aynı çalışma kitabını iki kez kurup iki indirme
  // başlatıyordu.
  const runningRef = useRef(false);

  const run = (kind, produce) => (event) => {
    const menu = event.currentTarget.closest('details');
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(kind);
    setFailure('');
    // Çizim, indirme başlamadan ÖNCE güncellensin diye bir kare beklenir.
    requestAnimationFrame(() => {
      try {
        produce();
        if (menu?.open) {
          menu.open = false;
          triggerRef.current?.focus({ preventScroll: true });
        }
      } catch (error) {
        // Hata yutulursa arayüz başarılı bir dışa aktarma gibi görünür ama
        // dosya inmez; menü açık kalır ve neden görünür olur.
        console.error('Dışa aktarma tamamlanamadı', error);
        setFailure('Dışa aktarma tamamlanamadı. Daha dar bir kapsam seçip yeniden deneyin.');
      } finally {
        runningRef.current = false;
        setBusy(null);
      }
    });
  };

  const exportExcel = run('excel', () => download(
    buildProjectWorkbook(payload),
    `${baseName}_Raporu.xlsx`,
    XLSX_CONTENT_TYPE
  ));

  const exportCsvBundle = run('csv-bundle', () => download(
    buildProjectCsvBundle(payload, { baseName }),
    `${baseName}_CSV.zip`,
    'application/zip'
  ));

  const exportCsv = run('csv', () => download(
    `﻿${buildProjectCsv(payload)}`,
    `${baseName}_Gorevler.csv`,
    'text/csv;charset=utf-8'
  ));

  return (
    <details className="export-menu" ref={menuRef}>
      <summary ref={triggerRef} className="topbar-tool" title="Dışa aktar">
        {busy ? <Spinner size={16} /> : <Icons.Download size={18} aria-hidden="true" />}
        <span className="topbar-tool-label">Dışa aktar</span>
      </summary>
      <div ref={panelRef} className="export-menu-pop chrome-popover">
        {failure && <p ref={failureRef} className="export-menu-error" role="alert" tabIndex={-1}>{failure}</p>}
        <button type="button" onClick={exportExcel} aria-disabled={Boolean(busy)}>
          <Icons.Table size={14} />
          <span><strong>Excel çalışma kitabı</strong><small>Özet, görevler, dağılım ağacı · süzgeçli ve dondurulmuş başlık</small></span>
        </button>
        <button type="button" onClick={exportCsvBundle} aria-disabled={Boolean(busy)}>
          <Icons.Layers size={14} />
          <span><strong>CSV paketi (ZIP)</strong><small>Her sayfa ayrı CSV dosyası</small></span>
        </button>
        <button type="button" onClick={exportCsv} aria-disabled={Boolean(busy)}>
          <Icons.ArrowRight size={14} />
          <span><strong>Görev listesi (CSV)</strong><small>Tek dosya · veri aktarımı için</small></span>
        </button>
      </div>
    </details>
  );
}
