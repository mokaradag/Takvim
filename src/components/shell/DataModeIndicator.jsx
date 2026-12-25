'use client';
import { Icons } from '../icons';
import { useAppState } from '../../state/AppStateProvider';
import { useDataMode, useDataModeTransition } from './DataModeContext';

const MODE_COPY = Object.freeze({
  demo: { label: 'Demo', hint: 'Örnek veri', icon: 'Sparkle' },
  actual: { label: 'Gerçek Sistem', hint: 'Kurumsal SQL Server', icon: 'Database' }
});

/**
 * Veri kipi anahtarı. Kenar çubuğunu sade tutmak için anahtar artık yalnızca
 * Ayarlar sayfasında (`variant="settings"`) yaşar.
 */
export function DataModeIndicator({ variant = 'settings' }) {
  const { dataMode } = useDataMode();
  const { actions } = useAppState();
  const { switching, switchError, switchMode } = useDataModeTransition(actions.flushPendingChanges);
  const nextMode = dataMode === 'demo' ? 'actual' : 'demo';
  const current = MODE_COPY[dataMode] || MODE_COPY.demo;
  const next = MODE_COPY[nextMode];
  const CurrentIcon = Icons[current.icon] || Icons.Database;
  const NextIcon = Icons[next.icon] || Icons.Database;

  return (
    <div
      className={`data-mode-indicator data-mode-variant-${variant} data-mode-${dataMode}`}
      aria-label={`Veri kipi: ${current.label}`}
    >
      <span className="data-mode-current">
        <CurrentIcon size={16} />
        <span className="data-mode-current-copy">
          <strong>{current.label}</strong>
          <small>{current.hint}</small>
        </span>
      </span>
      <button className="btn sm" type="button" onClick={() => switchMode(nextMode)} disabled={switching} title={`${next.label} kipine geç`}>
        <NextIcon size={13} aria-hidden="true" /> {switching ? 'Geçiliyor…' : `${next.label} kipine geç`}
      </button>
      {switchError && <span role="alert">{switchError}</span>}
    </div>
  );
}
