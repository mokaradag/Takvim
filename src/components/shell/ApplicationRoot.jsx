'use client';
import { useEffect, useMemo, useState } from 'react';
import { AppStateProvider } from '../../state/AppStateProvider';
import { DATA_MODES, DATA_MODE_STORAGE_KEY, createRepositoryForDataMode } from '../../data/dataMode';
import { Icons } from '../icons';
import AppShell from './AppShell';
import { AppDataBoundary } from './AppDataBoundary';
import { BootCurtain, BootScreen } from './BootScreen.jsx';
import { DataModeChooser } from './DataModeChooser';
import { DataModeContext } from './DataModeContext';
import { PersistenceStatus } from './PersistenceStatus';
import { PresentationPolish } from './PresentationPolish';
import { UnsavedChangesGuard } from './UnsavedChangesGuard';
import { corporateLoginHref, hasCorporateSession } from './actualAuthBootstrap.js';

function browserStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readInitialDataMode() {
  try {
    const value = browserStorage()?.getItem(DATA_MODE_STORAGE_KEY);
    return value === DATA_MODES.DEMO || value === DATA_MODES.ACTUAL ? value : null;
  } catch {
    return null;
  }
}

/**
 * Oturum doğrulanana kadar uygulamayı kurmaz. Oturum yoksa bu belge kapanır ve
 * Keycloak'tan yeni bir belgeyle dönülür; arazi bu yüzden burada yükselmez,
 * yoksa dönüşte ikinci kez başlardı.
 */
function CorporateSessionGate({ children, onUseDemo }) {
  const [status, setStatus] = useState('checking');
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('checking');
    setError(null);

    hasCorporateSession({ signal: controller.signal })
      .then((authenticated) => {
        if (controller.signal.aborted) return;
        if (authenticated) {
          setStatus('ready');
          return;
        }
        setStatus('redirecting');
        window.location.replace(corporateLoginHref());
      })
      .catch((caught) => {
        if (controller.signal.aborted || caught?.name === 'AbortError') return;
        setError(caught);
        setStatus('error');
      });

    return () => controller.abort();
  }, [attempt]);

  if (status === 'ready') return children;

  if (status === 'error') {
    return (
      <BootScreen
        terrain={false}
        title="Kurumsal oturum denetlenemedi"
        message={error?.message || 'Oturum sunucusuna ulaşılamadı.'}
        actions={(
          <>
            <button className="btn primary" type="button" onClick={() => setAttempt((value) => value + 1)}>
              Yeniden Dene
            </button>
            <button className="btn" type="button" onClick={onUseDemo}>
              <Icons.Sparkle size={13} /> Demo kipine geç
            </button>
          </>
        )}
      />
    );
  }

  return (
    <BootScreen
      terrain={false}
      title="Kurumsal oturum hazırlanıyor"
      message={status === 'redirecting'
        ? 'Oturum açma sayfasına yönlendiriliyorsunuz.'
        : 'Kurumsal oturumunuz denetleniyor. Lütfen bekleyin.'}
    />
  );
}

export default function ApplicationRoot() {
  // Saklanan kip İLK RENDER'da okunur. Etkiyle okunduğunda ilk kare her zaman
  // `DataModeChooser` çiziyor, kullanıcı her yeniden yüklemede pencereyi
  // görüyor ve o karede yapılan bir tıklama saklanan kipi eziyordu. Bileşen
  // `dynamic(..., { ssr: false })` ile yüklenir (bkz. app/page.js), bu yüzden
  // tembel başlatıcı hidrasyon uyuşmazlığı üretmez.
  const [dataMode, setDataModeState] = useState(readInitialDataMode);
  const repository = useMemo(() => dataMode
    ? createRepositoryForDataMode(dataMode, { aliasStorage: browserStorage() })
    : null, [dataMode]);

  const setDataMode = async (nextMode) => {
    if (nextMode !== DATA_MODES.DEMO && nextMode !== DATA_MODES.ACTUAL) return;
    try { browserStorage()?.setItem(DATA_MODE_STORAGE_KEY, nextMode); } catch {}
    setDataModeState(nextMode);
  };

  if (!dataMode) return <DataModeChooser onChoose={setDataMode} />;

  const application = (
    <AppStateProvider key={dataMode} repository={repository}>
      <AppDataBoundary>
        <PresentationPolish />
        <AppShell />
        <PersistenceStatus actual={dataMode === DATA_MODES.ACTUAL} />
        <UnsavedChangesGuard />
      </AppDataBoundary>
    </AppStateProvider>
  );

  return (
    <DataModeContext.Provider value={{ dataMode, setDataMode }}>
      <BootCurtain>
        {dataMode === DATA_MODES.ACTUAL
          ? <CorporateSessionGate onUseDemo={() => setDataMode(DATA_MODES.DEMO)}>{application}</CorporateSessionGate>
          : application}
      </BootCurtain>
    </DataModeContext.Provider>
  );
}
