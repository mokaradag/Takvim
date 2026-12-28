import { Icons } from '../../components/icons.jsx';

/** Toplu işlemin sonucu: çubuğun yanında açılır, okununca kapatılır. */
export function BulkNotice({ tone, text, onDismiss }) {
  return (
    <div className={`tasks-bulk-notice is-${tone}`}>
      <p role="status">{text}</p>
      <button type="button" className="icon-btn" aria-label="Sonucu kapat" title="Kapat" onClick={onDismiss}><Icons.Close size={13} aria-hidden="true" /></button>
    </div>
  );
}
