'use client';
import { watchLayoutFallback } from '../../lib/zoom.js';
import { useEffect, useRef, useState } from 'react';
import { AccentDots } from '../../components/AccentDots.jsx';
import { DENSITIES, FONT_SCALES, THEMES } from '../../components/appearanceOptions.js';
import { DataModeIndicator } from '../../components/shell/DataModeIndicator';
import { ASSISTANT_PLACES, resolveAssistantPlace } from '../../components/shell/assistantPlace.js';
import { initialLandingView, landingItems } from '../../components/shell/navigation';
import { Icons } from '../../components/icons';
import { RangeInput } from '../../components/RangeInput.jsx';
import { Segmented } from '../../components/Segmented.jsx';
import { Switch } from '../../components/Switch.jsx';
import { ANSWER_DETAIL_LABELS, ANSWER_DETAILS, normalizeAnswerDetail } from '../../domain/ai/answerDetail.js';
import { DEFAULT_TASK_FINISH_OFFSET, MAX_TASK_FINISH_OFFSET } from '../../domain/calendar/taskCreationDates.js';
import { assistantEnabledInDocument } from '../../lib/runtimeFeatures.js';
import { TWEAK_DEFAULTS } from '../../lib/tweaks-defaults';
import { AiAccessSettings } from '../ai/AiAccessSettings.jsx';
import { AssistantAppearanceSettings } from '../ai/AssistantAppearanceSettings.jsx';
import { HOME_FOCUSES } from '../dashboard/homeFocus.js';
import { TASK_FORM_VIEWS } from '../task-detail/taskFormViews.js';
import { COMPOSER_CHOICES, ChoiceRows, LayoutOptions, LayoutSettings } from './LayoutSettings.jsx';
import { SettingsRow } from './SettingsRow.jsx';

// Yanıt uzadıkça satır sayısı artar.
const ANSWER_ICONS = { short: Icons.TextBrief, balanced: Icons.TextMedium, detailed: Icons.TextFull };
const PLACE_ICONS = { sayfa: Icons.Maximize, yan: Icons.PanelRight };

const SECTIONS = [
  ['gorunum', 'Görünüm', Icons.Palette],
  ['duzen', 'Düzen', Icons.Dashboard],
  ['baslangic', 'Başlangıç', Icons.Flag],
  ['gorev', 'Görev ve takvim', Icons.Calendar],
  ['yapay-zeka', 'Yapay zekâ', Icons.Sparkles],
  ['veri', 'Veri kaynağı', Icons.Database]
];

/** Bölüm adları: ok tuşlarıyla gezilen sekme listesi; dar ekranda yatay kayar. */
function SectionTabs({ active, onSelect }) {
  const listRef = useRef(null);
  const [horizontal, setHorizontal] = useState(false);
  useEffect(() => {
    const tabs = listRef.current;
    const measure = () => {
      setHorizontal(getComputedStyle(tabs).flexDirection === 'row');
      tabs.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    measure();
    if (typeof ResizeObserver !== 'function') {
      return watchLayoutFallback(tabs, measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    return () => observer.disconnect();
  }, []);
  // Dar şeritte yarısı görünen bölüm seçilince bütünüyle görünür.
  useEffect(() => {
    listRef.current.querySelector('[aria-selected="true"]').scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  const onKeyDown = (event) => {
    const index = SECTIONS.findIndex(([id]) => id === active);
    const next = {
      [horizontal ? 'ArrowRight' : 'ArrowDown']: index + 1,
      [horizontal ? 'ArrowLeft' : 'ArrowUp']: index - 1,
      Home: 0, End: SECTIONS.length - 1
    }[event.key];
    if (next == null) return;
    event.preventDefault();
    const target = (next + SECTIONS.length) % SECTIONS.length;
    onSelect(SECTIONS[target][0]);
    listRef.current?.children[target]?.focus();
  };
  return (
    <div className="settings-tabs" data-tour="ayar.bolumler" role="tablist" aria-label="Ayar bölümleri" aria-orientation={horizontal ? 'horizontal' : 'vertical'} ref={listRef}>
      {SECTIONS.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-tour="ayar.sekme"
          data-tour-key={id}
          id={`ayar-sekme-${id}`}
          aria-controls={`ayar-${id}`}
          aria-selected={active === id}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onSelect(id)}
          onKeyDown={onKeyDown}
        >
          <Icon size={15} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
}

/**
 * Bütün bölümler çizili kalır, yalnızca etkin olan görünür: bölüm değiştirmek
 * süren anahtar kaydını ya da yazılan taslağı kesmez.
 */
function Section({ id, active, children }) {
  return (
    <div className="settings-section" role="tabpanel" data-tour="ayar.bolum" data-tour-key={id} id={`ayar-${id}`} aria-labelledby={`ayar-sekme-${id}`} hidden={active !== id}>
      {children}
    </div>
  );
}

/**
 * Bilgin yanıt ayrıntısı: yalnızca Bilgin ortam yapılandırmasıyla açıksa görünür. Tercih görünüm tercihleriyle aynı
 * kayıtta saklanır; her turda sunucuya gönderilir ve orada kapalı sözlükle doğrulanır (yalnızca sunum sözleşmesi).
 */
/**
 * Yazı boyutu sayfayı, sayfa da bu kaydırıcıyı büyütür: değer sürüklerken uygulansaydı düğme imlecin altından kayar,
 * tarayıcı yeni bir değer okur ve ekran titrerdi. Sürüklerken yalnız yüzde değişir; bırakınca ya da ok tuşuyla uygulanır.
 */
function FontScaleRange({ value, onChange }) {
  const labelRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const shown = draft ?? value;
  // React `onChange` her ara değerde çalışır; tarayıcının `change` olayı seçim bitince bir kez gelir.
  useEffect(() => {
    const label = labelRef.current;
    const commit = (event) => {
      setDraft(null);
      onChange(parseFloat(event.target.value));
    };
    label.addEventListener('change', commit);
    return () => label.removeEventListener('change', commit);
  }, [onChange]);
  return (
    <label ref={labelRef}>
      <RangeInput min={0.8} max={1.4} step={0.05} value={shown} aria-label="Yazı tipi ölçeği"
        onChange={(event) => {
          // Başladığı değere dönülünce her tarayıcı `change` yaymaz; taslak kalırsa sonraki değer gösterilmezdi.
          const next = parseFloat(event.target.value);
          setDraft(next === value ? null : next);
        }} />
      <span className="tabular">%{Math.round(shown * 100)}</span>
    </label>
  );
}

function AssistantAnswerSettings({ value, onChange }) {
  const detail = normalizeAnswerDetail(value);
  return (
    <SettingsRow icon={Icons.Message} tone="violet" title="Yanıt ayrıntısı" data-tour="ayar.satir" data-tour-key="yanit" desc={ANSWER_DETAIL_LABELS[detail].description}>
      <Segmented label="Yanıt ayrıntısı" value={detail} onChange={(v) => onChange(v)}
        options={ANSWER_DETAILS.map((key) => [key, ANSWER_DETAIL_LABELS[key].label, ANSWER_ICONS[key]])} />
    </SettingsRow>
  );
}

export function SettingsView({
  initialSection = SECTIONS[0][0],
  t, setTweak, access, defaultTaskFinishOffset = DEFAULT_TASK_FINISH_OFFSET, onDefaultTaskFinishOffsetChange, onOpenWelcome
}) {
  const [section, setSection] = useState(initialSection);
  const bodyRef = useRef(null);
  const openSection = (id) => {
    if (id === section) return;
    setSection(id);
    // Yeni bölüm başından açılır; öncekinin kaydırdığı yerde kalmaz.
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  const assistantEnabled = assistantEnabledInDocument();
  const fontScale = t.fontScale || 1;
  const fontPreset = FONT_SCALES.find(([value]) => Math.abs(fontScale - value) < 0.001)?.[0];
  const landingOptions = landingItems(access).filter((item) => !['yardim', 'ayarlar'].includes(item.id));

  const resetDefaults = () => {
    if (!confirm('Tüm görünüm ve tercih ayarları varsayılan değerlerine döndürülsün mü?')) return;
    // Tur ilerlemesi bir tercih değildir; kişinin öğrenme kaydı yerinde kalır.
    setTweak({ ...TWEAK_DEFAULTS, tourProgress: t.tourProgress });
    onDefaultTaskFinishOffsetChange?.(DEFAULT_TASK_FINISH_OFFSET);
  };

  return (
    <div className="settings">
      <div className="settings-index">
        <SectionTabs active={section} onSelect={openSection} />
        <button className="btn ghost sm" type="button" data-tour="ayar.varsayilan" title="Tema, renk, yazı boyutu ve bütün tercihler" aria-label="Varsayılanlara dön" onClick={resetDefaults}><Icons.Undo size={13} aria-hidden="true" /> <span>Varsayılanlara dön</span></button>
      </div>

      <div className="settings-body" ref={bodyRef}>
        <Section id="gorunum" active={section}>
          <SettingsRow icon={Icons.Sun} tone="amber" title="Tema" data-tour="ayar.satir" data-tour-key="tema">
            <Segmented label="Tema" value={t.theme} onChange={(v) => setTweak('theme', v)}
              options={THEMES} />
          </SettingsRow>
          <SettingsRow icon={Icons.Palette} tone="violet" title="Vurgu rengi" titleId="ayar-vurgu">
            <AccentDots labelledBy="ayar-vurgu" accent={t.accent} theme={t.theme} onChange={(value) => setTweak('accent', value)} />
          </SettingsRow>
          <SettingsRow icon={Icons.TextSize} tone="blue" title="Yazı tipi boyutu" data-tour="ayar.satir" data-tour-key="yazi">
            <div className="settings-scale">
              <Segmented label="Yazı tipi boyutu önayarları" options={FONT_SCALES} value={fontPreset}
                onChange={(value) => setTweak('fontScale', value)} />
              <FontScaleRange value={fontScale} onChange={(value) => setTweak('fontScale', value)} />
            </div>
          </SettingsRow>
          <SettingsRow icon={Icons.Menu} tone="teal" title="Yoğunluk" data-tour="ayar.satir" data-tour-key="yogunluk" desc="Satır ve kart boşlukları.">
            <Segmented label="Yoğunluk" value={t.density} onChange={(v) => setTweak('density', v)}
              options={DENSITIES} />
          </SettingsRow>
          <SettingsRow icon={Icons.Contrast} tone="blue" title="Yüksek karşıtlık" data-tour="ayar.satir" data-tour-key="karsitlik" desc="Sınırları ve ikincil metni belirginleştirir.">
            <Switch label="Yüksek karşıtlık" checked={!!t.highContrast} onChange={(v) => setTweak('highContrast', v)} />
          </SettingsRow>
          <SettingsRow icon={Icons.Play} tone="teal" title="Animasyonlar" data-tour="ayar.satir" data-tour-key="hareket" desc="İşletim sisteminizde hareketi azalt seçiliyse kapalı kalır.">
            <Switch label="Animasyonlar" checked={!!t.animations} onChange={(v) => setTweak('animations', v)} />
          </SettingsRow>
          <SettingsRow icon={Icons.Compass} tone="amber" title="Marka amblemi" desc="Üst ve kenar çubuğundaki yedigen çizgileri.">
            <Switch label="Marka amblemi" checked={t.showEmblem !== false} onChange={(v) => setTweak('showEmblem', v)} />
          </SettingsRow>
        </Section>

        <Section id="duzen" active={section}>
          <LayoutSettings t={t} setTweak={setTweak} access={access} />
        </Section>

        <Section id="baslangic" active={section}>
          <SettingsRow icon={Icons.Flag} tone="blue" title="Açılış sayfası" data-tour="ayar.satir" data-tour-key="acilis">
            <select className="set-select" aria-label="Açılış sayfası" value={initialLandingView(t, access)} onChange={(e) => setTweak('landingView', e.target.value)}>
              {landingOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </SettingsRow>
          <SettingsRow icon={Icons.Target} tone="teal" title="Ana sayfa odağı" desc="Ana sayfanın önce kimin işini özetleyeceği. Varsayılan: yöneticilerde ekip, diğer kullanıcılarda kendi işleri. Yetkinizi değiştirmez.">
            <select className="set-select" aria-label="Ana sayfa odağı" value={t.homeFocus} onChange={(e) => setTweak('homeFocus', e.target.value)}>
              <option value="auto">Varsayılan</option>
              {HOME_FOCUSES.map((focus) => <option key={focus.id} value={focus.id}>{focus.label}</option>)}
            </select>
          </SettingsRow>
          <SettingsRow icon={Icons.Sun} tone="amber" title="Günün özeti" data-tour="ayar.satir" data-tour-key="ozet" desc="Bakmanız gereken bir iş varsa günün ilk açılışında gösterilir.">
            <Switch label="Günün özeti" checked={!!t.dailyBrief} onChange={(value) => setTweak('dailyBrief', value)} />
          </SettingsRow>
          <SettingsRow icon={Icons.Maximize} tone="blue" title="Açılışta tam ekran" desc="Tarayıcınız izin veriyorsa hemen, vermiyorsa ilk tıklamanızda ya da tuşunuzda başlar.">
            <Switch label="Açılışta tam ekran" checked={!!t.fullscreenOnOpen} onChange={(value) => setTweak('fullscreenOnOpen', value)} />
          </SettingsRow>
          <SettingsRow icon={Icons.Sparkles} tone="violet" title="Karşılama adımları" data-tour="ayar.satir" data-tour-key="karsilama" desc="Odak ve görünüm seçimlerini adım adım yeniden yapın.">
            <button className="btn sm" type="button" id="ayar-karsilama" onClick={onOpenWelcome}><Icons.Play size={13} aria-hidden="true" /> Aç</button>
          </SettingsRow>
        </Section>

        <Section id="gorev" active={section}>
          <SettingsRow icon={Icons.Clock} tone="blue" title="Varsayılan görev süresi" data-tour="ayar.satir" data-tour-key="sure" desc="Yeni görevin bitişi bugünden bu kadar takvim günü sonrası olur.">
            <select className="set-select" aria-label="Varsayılan görev süresi" value={defaultTaskFinishOffset}
              onChange={(event) => onDefaultTaskFinishOffsetChange?.(Number(event.target.value))}>
              <option value={0}>0 gün — Aynı gün</option>
              {Array.from({ length: MAX_TASK_FINISH_OFFSET }, (_, index) => index + 1).map((days) => (
                <option key={days} value={days}>{days} gün</option>
              ))}
            </select>
          </SettingsRow>
          <SettingsRow icon={Icons.Notes} tone="teal" title="Görev penceresi görünümü" data-tour="ayar.satir" data-tour-key="pencere" titleId="ayar-gorev-gorunumu" descId="ayar-gorev-gorunumu-aciklama"
            role="group" aria-labelledby="ayar-gorev-gorunumu" aria-describedby="ayar-gorev-gorunumu-aciklama"
            desc="Ayrıntılı bütün alanları açar. Sade’de plan tek satırda özetlenir; alanlar silinmez, istediğinizde açılır.">
            <LayoutOptions className="is-pair" options={TASK_FORM_VIEWS.map(([id, label]) => ({ id, label }))} preview={{ false: 'sade', true: 'ayrintili' }}
              value={!!t.planDetails} onSelect={(value) => setTweak('planDetails', value)} />
          </SettingsRow>
          <ChoiceRows choices={COMPOSER_CHOICES} t={t} setTweak={setTweak} />
          {/* Biçim, düzenlenebilir tarih alanlarını da kapsar; ayrıştırma iki
              yazımı da kabul eder (bkz. components/dateInputFormat.js). Grafik
              eksenleri her zaman kısa biçimdedir (bkz. fmtAxisDate). */}
          <SettingsRow icon={Icons.Calendar} tone="blue" title="Tarih biçimi" desc="Yazarken iki biçim de kabul edilir.">
            <Segmented label="Tarih biçimi" value={t.dateFormat || 'dd/mm/yyyy'} onChange={(v) => setTweak('dateFormat', v)}
              options={[['dd/mm/yyyy', 'gg/aa/yyyy', Icons.CalendarMonth], ['pattern', '18 Ağu 2026', Icons.Calendar]]} />
          </SettingsRow>
          <SettingsRow icon={Icons.Table} tone="violet" title="Takvim gün kutuları">
            <Segmented label="Takvim gün kutuları" value={!!t.calLarge} onChange={(v) => setTweak('calLarge', v)} options={[[false, 'Normal', Icons.CalendarMonth], [true, 'Büyük', Icons.Maximize]]} />
          </SettingsRow>
          <SettingsRow icon={Icons.Briefcase} tone="amber" title="Tamamlanan ve kapatılan projeler" desc="Kenar çubuğundaki proje seçicide de listelenir.">
            <Switch label="Tamamlanan ve kapatılanları göster" checked={!!t.showArchivedProjects} onChange={(value) => setTweak('showArchivedProjects', value)} />
          </SettingsRow>
        </Section>

        <Section id="yapay-zeka" active={section}>
          {assistantEnabled && (
            <SettingsRow icon={Icons.PanelRight} tone="blue" title="Bilgin’in açıldığı yer" data-tour="ayar.satir" data-tour-key="yer" desc="Bilgin’in içinden de değiştirilir. Dar ekranda her zaman tam sayfadır.">
              <Segmented label="Bilgin’in açıldığı yer" value={resolveAssistantPlace(t.assistantPlace)} onChange={(v) => setTweak('assistantPlace', v)}
                options={ASSISTANT_PLACES.map(({ id, label }) => [id, label, PLACE_ICONS[id]])} />
            </SettingsRow>
          )}
          {assistantEnabled && <AssistantAnswerSettings value={t.assistantDetail} onChange={(v) => setTweak('assistantDetail', v)} />}
          <AiAccessSettings />
          {assistantEnabled && <AssistantAppearanceSettings t={t} setTweak={setTweak} />}
        </Section>

        <Section id="veri" active={section}>
          <SettingsRow icon={Icons.Database} tone="teal" title="Çalışma verisi" desc="Demo örnek veriyle, Gerçek Sistem kurumsal veritabanıyla çalışır. Geçmeden önce bekleyen kayıtlar tamamlanır.">
            <DataModeIndicator variant="settings" />
          </SettingsRow>
        </Section>
      </div>
    </div>
  );
}
