'use client';
import { useCallback, useEffect, useState } from 'react';
import { Icons } from '../icons';
import { useDataLifecycle } from '../../state/hooks';
import { DATA_MODES } from '../../data/dataMode';
import { corporateLoginHref } from './actualAuthBootstrap.js';
import { BOOT_STEPS, BootScreen } from './BootScreen.jsx';
import { useDataMode } from './DataModeContext';

/**
 * Veri kipi anahtarı Ayarlar sayfasında yaşar; Ayarlar'a ise yalnızca uygulama
 * kabuğu üzerinden ulaşılır. İlk yükleme başarısız olduğunda kabuk hiç render
 * edilmediği için kullanıcının Demo kipine dönebileceği tek çıkış yolu burada
 * sunulur. Aksi hâlde Gerçek Sistem erişilemediğinde uygulama tümüyle kilitlenir.
 */
function DemoModeEscape() {
  const { dataMode, setDataMode } = useDataMode();
  const [switching, setSwitching] = useState(false);
  if (dataMode === DATA_MODES.DEMO) return null;

  return (
    <button
      type="button"
      className="btn"
      disabled={switching}
      onClick={async () => {
        setSwitching(true);
        try { await setDataMode(DATA_MODES.DEMO); }
        finally { setSwitching(false); }
      }}
    >
      <Icons.Sparkle size={13} /> {switching ? 'Geçiliyor…' : 'Demo kipine geç'}
    </button>
  );
}

/**
 * Yükleme/hata perdesi YALNIZCA ilk veri yüklemesinde gösterilir.
 *
 * Daha önce veri yüklendiyse yeniden yükleme (proje oluşturma, kaydetme sonrası
 * tazeleme, veri kipi değişikliği dışındaki her akış) kabuğu söktürmez: aksi
 * hâlde AppShell yeniden monte olur, yerel durumu (açık sayfa, karşılama ekranı
 * tercihi, seçili sekme) sıfırlanır ve kullanıcı "Projeyi oluştur" düğmesine
 * bastığında uygulama baştan açılmış gibi davranıyordu.
 */
export function AppDataBoundary({ children }) {
  const { dataStatus, hasLoadedOnce, loadError, reloadData } = useDataLifecycle();
  const sessionRequired = loadError?.code === 'SESSION_REQUIRED';
  const authenticationRejected = loadError?.code === 'UNAUTHORIZED';
  const loginHref = corporateLoginHref();

  useEffect(() => {
    if (sessionRequired) window.location.replace(loginHref);
  }, [loginHref, sessionRequired]);

  // Perde yalnızca burada gerçekten gösterildiyse uygulamanın üzerinden çekilir.
  const waiting = !hasLoadedOnce && (dataStatus === 'loading' || dataStatus === 'error');
  const [curtain, setCurtain] = useState(waiting);
  const dropCurtain = useCallback(() => setCurtain(false), []);

  let screen = {
    title: 'Veriler yükleniyor',
    message: 'Çalışma alanınız hazırlanıyor.',
  };
  if (waiting && dataStatus === 'error') {
    screen = sessionRequired
      ? {
        title: 'Kurumsal oturum yenileniyor',
        message: 'Oturum açma sayfasına yönlendiriliyorsunuz.',
      }
      : {
        title: authenticationRejected ? 'Kimlik doğrulanamadı' : 'Veriler yüklenemedi',
        message: authenticationRejected
          ? (loadError?.message || 'Kurumsal kimliğiniz doğrulanamadı. Sistem yöneticinizle görüşün.')
          : 'Proje verilerine şu anda erişilemiyor. Bağlantı yeniden kullanılabilir olduğunda tekrar deneyin.',
        actions: (
          <>
            <button type="button" className="btn primary" onClick={reloadData}>Yeniden Dene</button>
            <DemoModeEscape />
          </>
        ),
      };
  }

  return (
    <>
      {!waiting && children}
      {(waiting || curtain) && (
        <BootScreen step={BOOT_STEPS.DATA} {...screen} leaving={!waiting} onLeft={dropCurtain} />
      )}
    </>
  );
}
