'use client';
import dynamic from 'next/dynamic';
import { AppLogo } from '../components/shell/AppLogo';
import { setAppDateDisplayFormat } from '../scheduling/dates';

// Uygulama tercihleri yüklenene kadar geçerli olan başlangıç değeri. Kullanıcı
// seçimi Ayarlar > Tarih biçimi üzerinden gelir (bkz. hooks/useApplyTweaks.js).
setAppDateDisplayFormat('dd/mm/yyyy');

// Paket inerken açılış ekranının zemini ve markası görünür. Kurumsal oturumdan
// dönüşte de aynı çerçeve kalır; ekran boşalıp yeniden kurulmaz.
function OpeningFrame() {
  return (
    <div className="stage theme-dark is-opening-frame">
      <header className="stage-head"><span className="stage-brand"><AppLogo size={26} /> MERGEN Rota</span></header>
    </div>
  );
}

const App = dynamic(() => import('../components/shell/ApplicationRoot'), { ssr: false, loading: OpeningFrame });

export default function Page() {
  return <App />;
}
