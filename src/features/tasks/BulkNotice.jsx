import { Icons } from '../../components/icons.jsx';

/** Toplu işlemin sonucu: çubuğun yanında açılır, okununca kapatılır. */
export function BulkNotice({ tone, text, onDismiss, trigger }) {
  return (
    <div className={`tasks-bulk-notice is-${tone}`}>
      <p role="status">{text}</p>
      <button type="button" className="icon-btn" aria-label="Sonucu kapat" title="Kapat" onClick={event => {
        const target = trigger?.current;
        const fallback = event.currentTarget.closest('.tasks-bulk-bar')?.querySelector('button:not(:disabled)');
        const control = target && !target.disabled ? target : fallback;
        control?.focus({ preventScroll: true });
        control?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        onDismiss();
      }}><Icons.Close size={13} aria-hidden="true" /></button>
    </div>
  );
}
