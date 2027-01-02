'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReportDetailRevision, useReportScopeKey } from '../../state/hooks/index.js';
import { Icons } from '../../components/icons';
import { KpiTaskModal } from './KpiTaskModal.jsx';
import { WidgetBoard } from './WidgetBoard.jsx';
import { resolveWidgetStyle } from './widgetStyles.js';
import { WidgetWindow } from './widgets/WidgetCard.jsx';
import { HomeProvider } from './widgets/parts.jsx';

/**
 * Bileşen panosu taşıyan sayfanın ortak gövdesi: sayfa başı, düzenleme düğmesi,
 * pano, büyütülmüş bileşen ve bir sayının arkasındaki görev listesi.
 *
 * @param {object} props
 * @param {object} props.data bileşenlerin ortak verisi; kararlı bir nesne olmalıdır
 * @param {object} props.catalog bkz. widgetCatalog.js
 * @param {string} props.page kataloğun sayfası; her sayfanın düzeni ayrı saklanır
 * @param {{id: string}|null} [props.arrival] başka sayfadan gelen kişiye büyütülmüş açılacak bileşen; her yeni nesne bir geliştir
 * @param {() => void} [props.onArrivalClose] büyütülmüş bileşen kapatıldı; `arrival` artık yeniden açılmamalıdır
 * @param {React.ReactNode} props.head başlık ve sayfa seçimi; `useHome` ile aynı veriyi okuyabilir
 * @param {Element|null} [props.headSlot] başlığın çizileceği sabit üst alan (bkz. StickyTop); verilmezse başlık panonun üstündedir
 */
export function WidgetPage(props) {
  return <WidgetScope key={useReportScopeKey()} {...props} />;
}

function WidgetScope({ data, catalog, views, page, head, layout, onLayoutChange, widgetStyle: stylePreference, onWidgetStyleChange, arrival = null, onArrivalClose = null, headSlot }) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const revision = useReportDetailRevision(detail?.ids);
  const [enlarged, setEnlarged] = useState(arrival);
  const [arrived, setArrived] = useState(arrival);
  if (arrived !== arrival) {
    setArrived(arrival);
    if (arrival) setEnlarged(arrival);
  }
  const widgetStyle = resolveWidgetStyle(stylePreference);
  const openDetail = useCallback((title, items, opener, pick = null) => {
    setDetail({ revision, title, opener, pick, ids: new Set(items.map((task) => task.id)) });
  }, [revision]);
  if (detail && detail.revision !== revision) setDetail(null);
  const board = useMemo(() => ({ ...data, widgetStyle, openDetail }), [data, widgetStyle, openDetail]);
  const items = useMemo(() => catalog.layoutFor(layout, page), [catalog, layout, page]);
  const selection = useMemo(
    () => (detail ? detail.pick ? detail.pick(board, true) || [] : board.workspaceTasks.filter((task) => detail.ids.has(task.id)) : []),
    [detail, board]
  );

  const header = (
    <header className="board-head">
      {head}
      <button ref={editRef} type="button" data-tour="duzenle" data-tour-open="" className={`btn${editing ? ' primary' : ''}`} aria-pressed={editing} onClick={() => setEditing((value) => !value)}>
        {editing ? <Icons.Check size={14} /> : <Icons.Edit size={14} />}{editing ? 'Bitti' : 'Düzenle'}
      </button>
    </header>
  );

  return (
    <HomeProvider value={board}>
      {headSlot === undefined ? header : headSlot && createPortal(header, headSlot)}
      <WidgetBoard
        key={page}
        catalog={catalog}
        views={views}
        page={page}
        items={items}
        editing={editing}
        onChange={(next) => onLayoutChange(catalog.storeLayout(layout, page, next))}
        widgetStyle={widgetStyle}
        onWidgetStyleChange={onWidgetStyleChange}
        onEnlarge={(id, opener) => setEnlarged({ id, opener })}
      />
      {enlarged && (
        <WidgetWindow
          key={enlarged.id}
          widget={catalog.widgetById(enlarged.id)}
          view={views[enlarged.id]}
          opener={enlarged.opener}
          fallbackFocusRef={editRef}
          blocked={Boolean(detail)}
          onClose={() => { setEnlarged(null); onArrivalClose?.(); }}
        />
      )}
      {detail && (
        <KpiTaskModal
          referenceDay={board.today}
          title={selection.title ?? detail.title}
          tasks={Array.isArray(selection) ? selection : selection.items}
          onClose={() => setDetail(null)}
          onOpenTask={board.openTask}
          restoreFocusRef={detail.opener}
        />
      )}
    </HomeProvider>
  );
}
