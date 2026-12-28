'use client';
import { Icons } from '../icons';
// Üretici ile tüketici aynı sabitlere bağlanır: `ApplicationRoot.setDataMode`
// tanımadığı değeri sessizce yok sayar ve ilk ekran hiçbir geri bildirim
// vermeden takılırdı.
import { DATA_MODES } from '../../data/dataMode';
import { Stage, StageTitle } from './Stage.jsx';

const TITLE_ID = 'veri-kaynagi-baslik';

const CHOICES = [
  { mode: DATA_MODES.ACTUAL, title: 'Gerçek Sistem', icon: Icons.Database, detail: 'Yetkili olduğunuz kurumsal projeler, çalışanlar ve kalıcı görev kayıtları.' },
  { mode: DATA_MODES.DEMO, title: 'Demo', icon: Icons.Play, detail: 'Örnek verilerle deneme. Yaptığınız değişiklikler Gerçek Sisteme gönderilmez.' }
];

/** İlk açılışta veri kaynağı seçimi; kapatılamaz, seçim doğrudan ilerletir. */
export function DataModeChooser({ onChoose }) {
  return (
    <Stage labelledBy={TITLE_ID} rings={1}>
      <div className="stage-copy">
        <StageTitle id={TITLE_ID}>Hangi verilerle çalışacaksınız?</StageTitle>
        <div className="stage-choices">
          {CHOICES.map(({ mode, title, icon: Icon, detail }) => (
            <button key={mode} type="button" onClick={() => onChoose(mode)}>
              <Icon size={22} aria-hidden="true" />
              <strong>{title}</strong>
              <span>{detail}</span>
              <Icons.ArrowRight size={18} aria-hidden="true" />
            </button>
          ))}
        </div>
        <p className="stage-note">Seçiminizi Ayarlar’dan değiştirebilirsiniz.</p>
      </div>
    </Stage>
  );
}
