import { addDays, fmtAxisDate } from '../../scheduling/dates/index.js';
import { RISK_DAYS, hasUnknownArrivals, reasonText } from '../../scheduling/flow/outlook.js';

/**
 * Karar Destek'in cümleleri: her soru, sayılardan kurallarla yazılan kısa bir
 * yanıt alır. Cümleler yapay zekâ olmadan da eksiksizdir ve aynı sayılardan her
 * zaman aynı cümle çıkar.
 */

export const whole = (value) => Math.round(value);
export const percentOf = (share) => `%${Math.round(share * 100)}`;
/** Benzetimin verdiği olasılık; hiçbir sonuç kesinmiş gibi yazılmaz. */
export const chanceOf = (share) => (share < 0.005 ? '<%1' : share >= 0.995 ? '>%99' : share < 0.8 && share >= 0.795 ? '<%80' : percentOf(share));
export const decimal = (value) => value.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
export const signed = (value, format = decimal) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${format(Math.abs(value))}`;
export const signedPercent = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}%${whole(Math.abs(value))}`;
export const range = ([low, , , , high]) => `${whole(low)}–${whole(high)}`;
/**
 * Haftalık sayının olağan aralığı. Sınırlar hep içeri yuvarlanır ki dışarıda kalan hafta yazılan aralığa
 * girmesin; aralıkta tam sayı yoksa ilk yeten ondalığa inilir.
 */
export function usualRange({ low, high }) {
  for (const digits of [0, 1, 2]) {
    const scale = 10 ** digits;
    const [first, last] = [Math.ceil(low * scale) / scale, Math.floor(high * scale) / scale];
    if (first <= last) return [first, last].map((value) => value.toLocaleString('tr-TR', { maximumFractionDigits: digits })).join('–');
  }
  return `${decimal(low)}–${decimal(high)}`;
}
export const weekLabel = (today, end) => `${fmtAxisDate(addDays(today, end - 6))} – ${fmtAxisDate(addDays(today, end))}`;

/** Açık işin yönü ancak ortadaki %50 aralık bugünkü sayıyı dışarıda bırakıyorsa söylenir. */
export function outlookAnswer({ forecast, open, readiness }) {
  if (!forecast) return reasonText(readiness.reasons[0]);
  const { open: levels } = forecast.at(-1);
  const now = open.length;
  const tail = `${forecast.length} hafta sonra ${range(levels)} arası`;
  if (levels[3] < now) return `Açık iş azalabilir: bugün ${now}, ${tail}`;
  if (levels[1] > now) return `Açık iş artabilir: bugün ${now}, ${tail}`;
  return `Belirgin bir yön yok: bugün ${now}, ${tail}`;
}

export function flowAnswer({ pace, readiness }) {
  if (!pace) return reasonText(readiness.reasons[0]);
  if (pace.incoming === null) return `Haftada ${decimal(pace.done)} iş bitiyor; bazı işlerin geldiği gün yazılı değil`;
  return `Haftada ${decimal(pace.incoming)} iş geliyor, ${decimal(pace.done)} iş bitiyor`;
}

/** Açık iş var ama hiçbirinin termini yazılmamış: "teslim yok" demek yanıltır. */
export const lacksDueDates = ({ open }) => open.length > 0 && open.every((item) => item.due == null);

export function riskAnswer(outlook) {
  const { soon, late } = outlook;
  const passed = late.length ? `; ${late.length} iş şimdiden gecikti` : '';
  if (!soon.total && lacksDueDates(outlook)) return 'Açık işlerin hiçbirinde termin yok; gecikme riski hesaplanamaz';
  if (!soon.total) return `${RISK_DAYS} gün içinde teslim yok${passed}`;
  if (soon.unknown === soon.total) return `${soon.total} teslim için karşılaştırılacak geçmiş yok${passed}`;
  const count = soon.low === soon.high ? soon.low : `${soon.low}–${soon.high}`;
  return `${RISK_DAYS} günde ${soon.total - soon.unknown} teslimin ${count} tanesi gecikebilir${soon.unknown ? `. ${soon.unknown} teslim ölçülemedi` : ''}${passed}`;
}

export function agingAnswer({ aging, open }) {
  if (!open.length) return 'Açık iş yok';
  if (!aging.rows.length) return 'Açık işlerin geldiği gün yazılı değil';
  const unusual = aging.rows.filter((row) => row.unusual).length;
  const missing = open.length - aging.rows.filter((row) => row.share != null).length;
  const note = missing ? `. ${missing} iş karşılaştırılamadı` : '';
  if (unusual) return `${unusual} iş, benzerlerinin %90’ından uzun süredir açık${note}`;
  return aging.rows.some((row) => row.share != null) ? `Olağandan uzun süren iş yok${note}` : 'Süreleri karşılaştıracak kadar biten iş yok';
}

export function pressureAnswer(groups, noun, ungrouped = 0) {
  const growing = groups.filter((group) => group.state === 'growing');
  const missing = groups.filter((group) => group.state === 'unknown').length;
  const outside = ungrouped ? `. ${ungrouped} açık iş, sorumlusu olmadığı, görünmediği ya da bu düzeyde bir kola bağlı olmadığı için karşılaştırmaya girmedi` : '';
  if (missing === groups.length) return `Karşılaştırma için yeterli geçmiş yok${outside}`;
  const note = `${missing ? `. ${missing} ${noun} için geçmiş yetersiz` : ''}${outside}`;
  if (!growing.length) return `Belirgin biçimde iş biriken ${noun} yok${note}`;
  const first = growing.reduce((fastest, group) => (group.net > fastest.net ? group : fastest));
  return growing.length === 1
    ? `${first.name}: iş birikiyor, haftada ${signed(first.net)}${note}`
    : `${growing.length} ${noun} birikiyor; en hızlısı ${first.name}, haftada ${signed(first.net)}${note}`;
}

/** Son sekiz haftanın sınır dışı haftaları; eski sinyal "yeni" diye okunmaz. */
export function changeSignals({ control, recent }) {
  if (!control) return [];
  const names = { incoming: 'gelen iş', done: 'biten iş' };
  return Object.entries(names).flatMap(([key, label]) => (control[key]?.signals ?? []).map((signal) => ({
    ...signal, key, label, end: recent[signal.index].end, value: recent[signal.index][key] + (key === 'incoming' ? recent[signal.index].planned : 0), low: control[key].low, high: control[key].high
  }))).filter((signal) => signal.index >= recent.length - 8).sort((left, right) => right.end - left.end);
}

export function changeAnswer(outlook, today) {
  const unknown = hasUnknownArrivals(outlook) ? '; bazı işlerin geldiği gün yazılı değil' : '';
  if (!outlook.control) return `Haftalık sayılar olağan aralık kurmaya yetmiyor${unknown}`;
  const [signal] = changeSignals(outlook);
  if (!signal) {
    const series = outlook.control.incoming && outlook.control.done ? '' : outlook.control.incoming ? ' gelen işte' : ' biten işte';
    return `Son sekiz haftada${series} olağandışı bir hafta yok${unknown}`;
  }
  const week = fmtAxisDate(addDays(today, signal.end));
  return signal.kind === 'spike'
    ? `${week} haftasında ${signal.label} ${signal.value}; olağan aralık ${usualRange(signal)}${unknown}`
    : `${week} haftasıyla biten sekiz haftada ${signal.label} ortanın ${signal.side > 0 ? 'üstünde' : 'altında'} kaldı${unknown}`;
}

/** Hedefe %80 olasılıkla inmek için ne gerekir? Açık iş zaten o düzeydeyse soru inmek değil, orada kalmaktır. */
export function goalAnswer({ forecast, readiness }, { target, chance, tempo, reached }) {
  if (!forecast) return reasonText(readiness.reasons[0]);
  if (reached) {
    if (chance.probability >= 0.8) return `Bugünkü gidişle açık iş ${forecast.length} hafta sonra da ${target} düzeyini aşmayabilir`;
    return tempo ? `Açık işin ${forecast.length} hafta sonra da ${target} düzeyini aşmaması için tempo değişimi ${signedPercent(tempo.percent)} olmalı` : `Açık işin ${forecast.length} hafta sonra da ${target} düzeyini aşmaması için tempoyu iki katına çıkarmak yetmiyor`;
  }
  if (chance.probability >= 0.8) return `Bugünkü gidişle ${forecast.length} haftada ${target} açık işe inilebilir`;
  return tempo ? `${forecast.length} haftada ${target} açık işe inmek için tempo değişimi ${signedPercent(tempo.percent)} olmalı` : `${forecast.length} haftada ${target} açık işe inmek için tempoyu iki katına çıkarmak da yetmiyor`;
}

const OWNERS = Object.freeze({ mine: 'Üzerimdeki', team: 'Ekibimdeki', all: 'Görebildiğim' });

/** Yalnızca Bilgin'in yetkili kayıtlardan okuyabildiği sorular; senaryo, iş yaşı, olağandışı hafta ve taşıma önerisi için kanıtı yoktur. */
const ASSISTANT_QUESTIONS = new Map(Object.entries({
  outlook: (owner, horizon) => `${owner} açık iş önümüzdeki ${horizon} haftada nasıl değişir? Öngörünün güvenini de değerlendir.`,
  rates: (owner) => `${owner} işlerde gelen ve biten iş dengede mi?`,
  risk: (owner) => `${owner} hangi teslimlerin gecikme olasılığı yüksek ve önce hangisine bakmalıyım?`,
  pressure: (owner) => `${owner} işler nerede birikiyor?`,
  balance: () => 'Ekibimde iş yükü dengeli mi, kimde gecikecek iş birikiyor?'
}));

/**
 * Bilgin'e açılacak hazır soru; Bilgin'in kanıt okuyamadığı soruda `null`. Ekrandaki
 * sayılar gönderilmez: Bilgin aynı hesabı yetkili kayıtlardan kendi okur.
 */
export const questionForAssistant = (question, { focus, horizon }) => ASSISTANT_QUESTIONS.get(question)?.(OWNERS[focus], horizon) ?? null;
