import { Icons } from '../icons';

/** Tam ekranın her zaman görünen çıkışı. Dar yerde yalnızca simge kalır, adı okunmaya devam eder. */
export function ScreenExitButton({ label = 'Tam ekrandan çık', onExit }) {
  return (
    <button type="button" className="screen-exit" title={`${label} (Esc)`} aria-label={label} onClick={onExit}>
      <Icons.Minimize size={15} aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
      <kbd aria-hidden="true">Esc</kbd>
    </button>
  );
}
