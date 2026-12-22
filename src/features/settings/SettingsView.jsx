'use client';
import { Icons } from '../../components/icons';
import { DataModeIndicator } from '../../components/shell/DataModeIndicator';
import { HeroHeader } from '../../components/ui';
import { DEFAULT_TASK_FINISH_OFFSET, MAX_TASK_FINISH_OFFSET } from '../../domain/calendar/taskCreationDates.js';
import { TWEAK_DEFAULTS } from '../../lib/tweaks-defaults';
import { AccentSwatches } from '../../components/AccentSwatches.jsx';
import { navigationItems } from '../../components/shell/navigation';
import { HOME_FOCUSES } from '../dashboard/homeFocus.js';
import { AiAccessSettings } from '../ai/AiAccessSettings.jsx';
import { assistantEnabledInDocument } from '../../lib/runtimeFeatures.js';
import { ANSWER_DETAIL_LABELS, ANSWER_DETAILS, normalizeAnswerDetail } from '../../domain/ai/answerDetail.js';

function SettingsRow({ title, desc, children }) {
  return (
    <div className="set-row">
      <div className="col" style={{ gap: 3, flex: '1 1 9rem', minWidth: 0 }}>
        <div className="set-row-title">{title}</div>
        {desc && <div className="set-row-desc">{desc}</div>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}

function Segmented({ value, options, onChange, label, style }) {
  return (
    <div className="seg" role="group" aria-label={label} style={style}>
      {options.map(([val, label]) => (
        <button
          key={String(val)}
          className={`seg-btn${value === val ? ' active' : ''}`}
          aria-pressed={value === val}
          onClick={() => onChange(val)}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ToggleSeg({ value, onChange, on = 'Açık', off = 'Kapalı' }) {
  return (
    <div className="seg">
      <button type="button" className={`seg-btn${value ? ' active' : ''}`} onClick={() => onChange(true)}>{on}</button>
      <button type="button" className={`seg-btn${!value ? ' active' : ''}`} onClick={() => onChange(false)}>{off}</button>
    </div>
  );
}

/**
 * Bilgin yanıt ayrıntısı: yalnızca Bilgin ortam yapılandırmasıyla açıksa görünür. Tercih görünüm tercihleriyle aynı
 * kayıtta saklanır; her turda sunucuya gönderilir ve orada kapalı sözlükle doğrulanır (yalnızca sunum sözleşmesi).
 */
function AssistantAnswerSettings({ value, onChange }) {
  const detail = normalizeAnswerDetail(value);
  return (
    <div className="card" data-testid="assistant-answer-settings">
      <div className="band-head">
        <div className="card-title">
          <Icons.Sparkle size={14} /><span>Bilgin yanıtları</span>
        </div>
        <div className="card-sub">Bilgin&apos;in Rota analizlerini ne kadar ayrıntılı anlatacağı. Yanıtlar her zaman doğrulanmış veriye dayanır.</div>
      </div>
      <SettingsRow title="Yanıt ayrıntısı" desc={ANSWER_DETAIL_LABELS[detail].description}>
        <Segmented label="Yanıt ayrıntısı" value={detail} onChange={(v) => onChange(v)}
          options={ANSWER_DETAILS.map((key) => [key, ANSWER_DETAIL_LABELS[key].label])} />
      </SettingsRow>
    </div>
  );
}

export function SettingsView({
  t, setTweak, defaultTaskFinishOffset = DEFAULT_TASK_FINISH_OFFSET, onDefaultTaskFinishOffsetChange, onOpenWelcome
}) {
  const assistantEnabled = assistantEnabledInDocument();
  const fontScale = t.fontScale || 1;
  const fontPresets = [[0.9, 'Küçük'], [1, 'Normal'], [1.1, 'Büyük'], [1.25, 'Çok büyük']];
  const fontPreset = fontPresets.find(([value]) => Math.abs(fontScale - value) < 0.001)?.[0];
  const landingOptions = navigationItems(false).filter((item) => !['yardim', 'ayarlar'].includes(item.id));
  const pct = Math.round(fontScale * 100);

  const resetDefaults = () => {
    if (!confirm('Tüm görünüm ve tercih ayarları varsayılan değerlerine döndürülsün mü?')) return;
    setTweak({ ...TWEAK_DEFAULTS });
    onDefaultTaskFinishOffsetChange?.(DEFAULT_TASK_FINISH_OFFSET);
  };

  return (
    <div className="col stagger" style={{ gap: 20 }}>
      <HeroHeader title="Ayarlar">
        <div className="muted" style={{ fontSize: 13.5 }}>Görünüm, okunabilirlik ve uygulama tercihleri.</div>
      </HeroHeader>

      <div className="settings-grid">
        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Sun size={14} /><span>Görünüm</span>
            </div>
            <div className="card-sub">Tema ve arayüz yoğunluğu.</div>
          </div>

          <SettingsRow title="Tema" desc="Açık veya koyu arayüz.">
            <Segmented label="Tema" value={t.theme} onChange={(v) => setTweak('theme', v)}
              options={[["dark", 'Koyu'], ['light', 'Açık']]} />
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Yoğunluk" desc="Satır ve kart boşluklarının sıklığı.">
            <Segmented label="Yoğunluk" value={t.density} onChange={(v) => setTweak('density', v)}
              options={[["compact", 'Sıkışık'], ['balanced', 'Dengeli'], ['spacious', 'Ferah']]} />
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Marka amblemi" desc="Üst çubuk ve kenar çubuğundaki yedigen konturları.">
            <ToggleSeg value={t.showEmblem !== false} onChange={(v) => setTweak('showEmblem', v)} />
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Animasyonlar" desc="Kısa geçişler. İşletim sisteminizde hareketi azalt seçiliyse her zaman kapalıdır; yükleme göstergesi çalışmaya devam eder.">
            <ToggleSeg value={t.animations} onChange={(v) => setTweak('animations', v)} />
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow
            title="Yüksek karşıtlık"
            desc="Sınırları ve ikincil metni koyulaştırır; parlak ortamda ve açık temada okunabilirliği artırır."
          >
            <ToggleSeg value={!!t.highContrast} onChange={(v) => setTweak('highContrast', v)} />
          </SettingsRow>
        </div>

        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Sparkle size={14} /><span>Vurgu rengi</span>
            </div>
            <div className="card-sub">Düğmeler, bağlantılar ve seçili öğeler. Açık ve koyu temada aynı ailenin uygun tonu kullanılır.</div>
          </div>
          <AccentSwatches accent={t.accent} theme={t.theme} onChange={(value) => setTweak('accent', value)} />
        </div>

        <section className="card task-creation-settings" aria-labelledby="task-creation-settings-title">
          <div className="band-head">
            <h2 className="card-title" id="task-creation-settings-title">
              <Icons.Calendar size={14} /><span>Görev Oluşturma Tercihleri</span>
            </h2>
            <p className="card-sub" id="task-creation-settings-desc">Bu tarayıcıda hesabınıza özel saklanır.</p>
          </div>
          <SettingsRow title="Varsayılan görev süresi" desc="Yeni görevlerin bitiş tarihini bugünden itibaren takvim günü olarak belirler.">
            <select
              className="input task-finish-offset"
              aria-label="Varsayılan görev süresi"
              aria-describedby="task-creation-settings-desc"
              value={defaultTaskFinishOffset}
              onChange={(event) => onDefaultTaskFinishOffsetChange?.(Number(event.target.value))}
            >
              <option value={0}>0 gün — Aynı gün</option>
              {Array.from({ length: MAX_TASK_FINISH_OFFSET }, (_, index) => index + 1).map((days) => (
                <option key={days} value={days}>{days} gün</option>
              ))}
            </select>
          </SettingsRow>
          <div className="set-sep" />
          <SettingsRow title="Plan ayrıntıları" desc="Görev penceresinde planlanan tarihler, tekrar, gerçekleşen değerler ve ilişkiler. Kapalıyken alanlar silinmez, özetiyle durur.">
            <ToggleSeg value={t.planDetails} onChange={(value) => setTweak('planDetails', value)} on="Açık gelsin" off="Kapalı gelsin" />
          </SettingsRow>
        </section>

        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Table size={14} /><span>Yazı tipi boyutu</span>
            </div>
            <div className="card-sub">Tüm uygulama metnini ölçeklendirir.</div>
          </div>

          <div className="set-row" style={{ alignItems: 'flex-start' }}>
            <div className="col" style={{ gap: 3, flex: '1 1 9rem', minWidth: 0 }}>
              <div className="set-row-title">Ölçek</div>
              <div className="set-row-desc">Önayar seçin veya kaydırıcıyla ince ayar yapın.</div>
            </div>
            <div className="font-preview" style={{ fontSize: `${14 * fontScale}px` }}>Aa</div>
          </div>

          <Segmented
            label="Yazı tipi boyutu önayarları"
            options={fontPresets}
            value={fontPreset}
            onChange={(value) => setTweak('fontScale', value)}
            style={{ marginTop: 10 }}
          />

          <div className="row" style={{ gap: 12, marginTop: 14, alignItems: 'center' }}>
            {/* `SettingsRow` başlığı bir `div`'dir ve hiçbir denetimi
                etiketlemez; ekran okuyucu kullanıcıları bu iki denetimin ne
                yaptığını anlayamıyordu. */}
            <input type="range" min="0.8" max="1.4" step="0.05" value={fontScale}
              aria-label="Yazı tipi ölçeği"
              onChange={(e) => setTweak('fontScale', parseFloat(e.target.value))}
              style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
            <span className="tabular" style={{ fontSize: 13, fontWeight: 600, minWidth: 44, textAlign: 'right' }}>%{pct}</span>
          </div>
        </div>

        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Dashboard size={14} /><span>Çalışma alanı</span>
            </div>
            <div className="card-sub">Başlangıç ve görünüm davranışı.</div>
          </div>

          <SettingsRow title="Tamamlanan ve kapatılanları göster" desc="Kenar çubuğunun proje seçicisine arşivlenmiş projeleri de ekler.">
            <button type="button" role="switch" aria-checked={!!t.showArchivedProjects}
              aria-label="Tamamlanan ve kapatılanları göster" className="settings-switch"
              onClick={() => setTweak('showArchivedProjects', !t.showArchivedProjects)}>
              <span />
            </button>
          </SettingsRow>
          <div className="set-sep" />

          <SettingsRow title="Açılış sayfası" desc="Uygulama açıldığında gösterilecek sayfa.">
            <select className="set-select" aria-label="Açılış sayfası" value={t.landingView || 'ozet'} onChange={(e) => setTweak('landingView', e.target.value)}>
              {landingOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Ana sayfa odağı" desc="Ana sayfanın önce kimin işini özetleyeceği. Yetkinizi değiştirmez.">
            <select className="set-select" aria-label="Ana sayfa odağı" value={t.homeFocus} onChange={(e) => setTweak('homeFocus', e.target.value)}>
              <option value="auto">Kurum kaydıma göre</option>
              {HOME_FOCUSES.map((focus) => <option key={focus.id} value={focus.id}>{focus.label}</option>)}
            </select>
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Günün özeti" desc="Geciken, bugün teslim edilecek ya da kararınızı bekleyen bir iş varsa günün ilk açılışında gösterilir.">
            <ToggleSeg value={t.dailyBrief} onChange={(value) => setTweak('dailyBrief', value)} />
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Takvim gün kutuları" desc="Takvimde her güne daha fazla alan ve görev ayır.">
            <ToggleSeg value={!!t.calLarge} onChange={(v) => setTweak('calLarge', v)} on="Büyük" off="Normal" />
          </SettingsRow>

          <div className="set-sep" />

          {/* Tarih biçimi daha önce koda gömülüydü; kurumsal alışkanlığa göre
              seçilebilmesi gerekir.

              Sözleşme, DÜZENLENEBİLİR tarih alanlarını da kapsar: `DateInput`
              seçilen biçime göre `formatEditableDate()`/`maskDateDraft()`
              kullanır, yani "18 Ağu 2026" seçildiğinde giriş alanları da o
              biçimde görünür ve yazılır. Ayrıştırma her iki biçimi de kabul
              eder (bkz. components/dateInputFormat.js · parseDisplayDate), bu
              yüzden alışkın olunan gg/aa/yyyy yazımı hiçbir zaman reddedilmez.

              Grafik EKSENLERİ bu ayardan etkilenmez: eksen etiketi her zaman
              kısa biçimdedir (bkz. fmtAxisDate). */}
          <SettingsRow
            title="Tarih biçimi"
            desc="Gösterilen VE düzenlenen tarihlerin yazımını belirler; her iki biçimde yazılan giriş de kabul edilir. Grafik eksenleri her zaman kısa biçimi kullanır."
          >
            <Segmented
              label="Tarih biçimi"
              value={t.dateFormat || 'dd/mm/yyyy'}
              onChange={(v) => setTweak('dateFormat', v)}
              options={[['dd/mm/yyyy', 'gg/aa/yyyy'], ['pattern', '18 Ağu 2026']]}
            />
          </SettingsRow>

        </div>

        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Help size={14} /><span>Uygulama</span>
            </div>
            <div className="card-sub">Yardım, kısayollar ve sıfırlama.</div>
          </div>

          <SettingsRow title="Karşılama adımları" desc="Ana sayfa odağı ve görünüm seçimlerini adım adım yeniden yapın.">
            <button className="btn sm" type="button" id="ayar-karsilama" onClick={onOpenWelcome}>Aç</button>
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Komut paleti" desc="Hızlı gezinme ve eylemler.">
            <span className="kbd-hint"><kbd>Ctrl</kbd><kbd>K</kbd></span>
          </SettingsRow>

          <div className="set-sep" />

          <SettingsRow title="Varsayılanlara dön" desc="Tema, yoğunluk, yazı boyutu, renk ve tüm tercihleri sıfırlar.">
            <button className="btn sm" type="button" onClick={resetDefaults}>
              <Icons.Sparkle size={13} /> Sıfırla
            </button>
          </SettingsRow>
        </div>

        <div className="card">
          <div className="band-head">
            <div className="card-title">
              <Icons.Database size={14} /><span>Veri kaynağı</span>
            </div>
            <div className="card-sub">Uygulamanın hangi veri kaynağıyla çalıştığını belirler.</div>
          </div>

          <SettingsRow
            title="Çalışma verisi"
            desc="Gerçek Sistem kurumsal SQL Server üzerinde çalışır; Demo kipi örnek veriyle güvenle denemenizi sağlar. Kip değiştirilmeden önce bekleyen kayıtlar tamamlanır."
          >
            <DataModeIndicator variant="settings" />
          </SettingsRow>
        </div>

        {assistantEnabled && <AssistantAnswerSettings value={t.assistantDetail} onChange={(v) => setTweak('assistantDetail', v)} />}

        <AiAccessSettings />
      </div>
    </div>
  );
}
