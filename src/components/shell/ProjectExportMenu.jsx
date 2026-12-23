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
import { useDismissableMenu } from '../../hooks/useDismissableMenu.js';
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

export function ProjectExportMenu({ project, projects = [], tasks = [], wbs = [], people = [], oldTasks = null }) {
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

  useDismissableMenu(menuRef, triggerRef);
  // Yeniden girişi DURUM DEĞİL ref engeller: `busy` bir sonraki çizime kadar
  // güncellenmez ve arka arkaya iki tıklama iki kare kuyruğa girebilirdi.
  // Büyük bir portföyde bu, aynı çalışma kitabını iki kez kurup iki indirme
  // başlatıyordu.
  const runningRef = useRef(false);

  // Dosya bütün geçmişi taşır: yüklenmemiş eski görev varsa önce o yüklenir ve
  // dışa aktarma, tam liste çizime ulaştığında buradan sürer.
  const [waiting, setWaiting] = useState(null);
  const unloadedCount = oldTasks?.count || 0;
  const writeRef = useRef(null);
  useEffect(() => { writeRef.current = write; });
  useEffect(() => {
    if (!waiting) return;
    if (waiting.projectId !== project?.id) {
      runningRef.current = false;
      setWaiting(null);
      setBusy(null);
      setFailure('Proje değiştiği için dışa aktarma iptal edildi.');
      return;
    }
    if (unloadedCount) return;
    setWaiting(null);
    runningRef.current = true;
    writeRef.current(waiting.kind, waiting.menu);
  }, [waiting, unloadedCount, project?.id]);

  const run = (kind) => (event) => {
    const menu = event.currentTarget.closest('details');
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(kind);
    setFailure('');
    if (!unloadedCount) {
      write(kind, menu);
      return;
    }
    const request = { kind, menu, projectId: project?.id };
    runningRef.current = request;
    setWaiting(request);
    Promise.resolve().then(() => oldTasks.load()).catch(() => ({ ok: false })).then((result) => {
      if (runningRef.current !== request) return;
      if (result?.ok !== false) return;
      runningRef.current = false;
      setWaiting(null);
      setBusy(null);
      setFailure('Eski tamamlanmış görevler yüklenemediği için dosya hazırlanmadı. Yeniden deneyin.');
    });
  };

  const write = (kind, menu) => {
    // Çizim, indirme başlamadan ÖNCE güncellensin diye bir kare beklenir.
    requestAnimationFrame(() => {
      try {
        produce[kind]();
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

  const produce = {
    excel: () => download(
      buildProjectWorkbook(payload),
      `${baseName}_Raporu.xlsx`,
      XLSX_CONTENT_TYPE
    ),
    'csv-bundle': () => download(
      buildProjectCsvBundle(payload, { baseName }),
      `${baseName}_CSV.zip`,
      'application/zip'
    ),
    csv: () => download(
      `﻿${buildProjectCsv(payload)}`,
      `${baseName}_Gorevler.csv`,
      'text/csv;charset=utf-8'
    )
  };

  return (
    <details className="export-menu" ref={menuRef}>
      <summary ref={triggerRef} className="topbar-tool" title="Dışa aktar">
        {busy ? <Spinner size={16} /> : <Icons.Download size={18} aria-hidden="true" />}
        <span className="topbar-tool-label">Dışa aktar</span>
      </summary>
      <div ref={panelRef} className="export-menu-pop chrome-popover">
        {failure && <p ref={failureRef} className="export-menu-error" role="alert" tabIndex={-1}>{failure}</p>}
        <button type="button" onClick={run('excel')} aria-disabled={Boolean(busy)}>
          <Icons.Table size={14} />
          <span><strong>Excel çalışma kitabı</strong><small>Özet, görevler, dağılım ağacı · süzgeçli ve dondurulmuş başlık</small></span>
        </button>
        <button type="button" onClick={run('csv-bundle')} aria-disabled={Boolean(busy)}>
          <Icons.Layers size={14} />
          <span><strong>CSV paketi (ZIP)</strong><small>Her sayfa ayrı CSV dosyası</small></span>
        </button>
        <button type="button" onClick={run('csv')} aria-disabled={Boolean(busy)}>
          <Icons.ArrowRight size={14} />
          <span><strong>Görev listesi (CSV)</strong><small>Tek dosya · veri aktarımı için</small></span>
        </button>
      </div>
    </details>
  );
}
