'use client';
import { Icons } from '../../components/icons';
import { Switch } from '../../components/Switch.jsx';
import { ChoiceRows } from '../settings/LayoutSettings.jsx';
import { SettingsRow } from '../settings/SettingsRow.jsx';
import { ASSISTANT_APPEARANCE, resolveAssistantAppearance } from './assistant/assistantAppearance.js';

/** Bilgin'in görünüm tercihlerinin simgesi, tonu ve çizimleri; seçenekler assistantAppearance.js içindedir. */
const ASSISTANT_LOOKS = {
  layout: { icon: Icons.PanelLeft, tone: 'blue', preview: { masa: 'konusmaMasasi', kaynak: 'kaynakYaninda', odak: 'odakKonusma' } },
  messages: { icon: Icons.Message, tone: 'teal', preview: { zemin: 'soruZemin', sag: 'soruSagda', kenar: 'soruKenarda' } },
  navigation: { icon: Icons.List, tone: 'amber', preview: { serit: 'iletiSeridi', dizin: 'soruDizini', sabit: 'sabitSoru' } },
  waiting: { icon: Icons.Clock, tone: 'violet', preview: { iz: 'adimIzi', satir: 'tekSatir', tas: 'dolanTas' } },
  voiceWindow: { icon: Icons.Mic, tone: 'blue', preview: { alan: 'sesAlanda', pencere: 'sesPencerede', sahne: 'sesSahnede' } },
  voiceFeedback: { icon: Icons.Activity, tone: 'teal', preview: { iz: 'konusmaIzi', tas: 'dinleyenTas', duzey: 'sesDuzeyi' } },
  voiceEntry: { icon: Icons.Edit, tone: 'amber', preview: { yan: 'mikrofonYaninda', yuva: 'mikrofonYerinde', etiket: 'mikrofonAdiyla' } },
};
const ASSISTANT_CHOICES = Object.entries(ASSISTANT_APPEARANCE).map(([name, choice]) => ({
  ...choice, ...ASSISTANT_LOOKS[name], current: (value) => resolveAssistantAppearance({ [choice.key]: value })[name],
}));

/** Bilgin'in görünüm tercihleri: sayfa düzeni, ileti görünümü, gezinme, bekleme ve sesle yazma. Fotoğraf, soru görünümünün altındadır. */
export function AssistantAppearanceSettings({ t, setTweak }) {
  const [pageLayout, messages, ...others] = ASSISTANT_CHOICES;
  return (
    <>
      <ChoiceRows choices={[pageLayout, messages]} t={t} setTweak={setTweak} />
      <SettingsRow icon={Icons.User} tone="blue" title="Sorularda fotoğrafım" desc="Fotoğrafınız, yoksa adınızın baş harfleri, sorunuzun solunda görünür.">
        <Switch label="Sorularda fotoğrafım" checked={t.assistantPhoto !== false} onChange={(value) => setTweak('assistantPhoto', value)} />
      </SettingsRow>
      <ChoiceRows choices={others} t={t} setTweak={setTweak} />
    </>
  );
}
