'use client';
import { useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import LazyPanel, { prepareLazyPanel } from '../../components/LazyPanel.jsx';

const loadHelpMenu = () => import('./HelpMenu.jsx');
/** Menü, düğmeye gelinince arka planda iner; basıldığında beklenmez. Hata, basınca açılan parçada gösterilir. */
const prepare = () => prepareLazyPanel(loadHelpMenu);

/** Üst çubuktaki yardım düğmesi: bu sayfanın turunu, bölümlerini ve yazısını açar. */
export function PageHelp({ buttonRef, onTour, onTopic, onAll, ...page }) {
  const own = useRef(null);
  const button = buttonRef ?? own;
  const [open, setOpen] = useState(false);
  const leave = (action) => (...args) => { setOpen(false); action(...args); };
  return (
    <div className="page-help">
      <button ref={button} type="button" className="icon-btn" aria-label="Bu sayfayı öğren" title="Bu sayfayı öğren" data-tour="ust.yardim"
        aria-haspopup="dialog" aria-expanded={open} onPointerEnter={prepare} onFocus={prepare} onClick={() => setOpen(!open)}><Icons.Help size={18} aria-hidden="true" /></button>
      {open && <LazyPanel load={loadHelpMenu} errorTitle="Yardım yüklenemedi" errorClassName="card page-help-error"
        panelProps={{ ...page, anchorRef: button, onTour: leave(onTour), onTopic: leave(onTopic), onAll: leave(onAll), onClose: () => setOpen(false) }} />}
    </div>
  );
}
