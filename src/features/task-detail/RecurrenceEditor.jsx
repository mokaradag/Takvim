'use client';
import { useState } from 'react';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { TASK_SERIES_BATCH_LIMIT } from '../../domain/constants/index.js';
import { TR_DAYS, fmt } from '../../scheduling/dates';
import {
  MAX_RECURRENCE_OCCURRENCES,
  RECURRENCE_WEEKDAYS,
  describeRecurrenceRule,
  formatRecurrenceRule,
  normalizeRecurrenceRule,
  summarizeRecurrencePlan
} from '../../scheduling/recurrence';
import { planTemplateStartAlignment } from './recurrenceTemplateAlignment.js';

/**
 * Tekrar kuralı düzenleyicisi.
 *
 * Kural içeride RFC 5545 `RRULE` metni olarak tutulur; form alanları yalnızca
 * bu metnin okunabilir bir yüzüdür. Böylece kural dışa aktarımda ve başka
 * sistemlerle alışverişte standart kalır.
 */
export function RecurrenceEditor({ staged = false, task, calendar, occurrenceCount, occurrenceDates, onChange, onGenerate, isSaving = false }) {
  const rule = normalizeRecurrenceRule(task.recurrence);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  // Toplam yineleme alanı geçerli olana kadar YEREL taslakta tutulur.
  const [countDraft, setCountDraft] = useState(null);
  /**
   * Kural alanları, seriden yineleme üretildikten sonra KİLİTLENİR.
   *
   * `clearRule` kuralın kaldırılmasını zaten engelliyordu, ama sıklık/aralık/
   * gün/COUNT/UNTIL düzenlemeleri açıktı. Üretilmiş çocuklar şablona bağlı
   * kaldığı ve bir sonraki üretim yalnızca "zaten üretilmiş günleri" elediği
   * için tek bir seri sessizce ESKİ ve YENİ takvimin karışımına dönüşüyordu.
   */
  const ruleLocked = occurrenceCount > 0;

  // Serinin başlangıç günü (RFC 5545 DTSTART). Yalnızca BİLGİ amaçlıdır: gün
  // seçimi kullanıcınındır, bu gün de serbestçe kaldırılabilir. Daha önce bu
  // gün zorla seçili tutuluyordu ve kullanıcı haftanın başka günlerini
  // tanımlamak istediğinde bulunduğu günü listeden çıkaramıyordu.
  const startWeekday = task.plannedStart
    ? RECURRENCE_WEEKDAYS[(new Date(`${task.plannedStart}T00:00:00`).getDay() + 6) % 7]
    : null;

  const patch = (changes) => {
    if (ruleLocked) {
      setMessage({
        type: 'error',
        text: 'Bu seriden yinelemeler üretildi. Kuralı değiştirmek için önce üretilmiş yinelemeleri silin.'
      });
      return;
    }
    const merged = { ...(rule || { freq: 'WEEKLY', interval: 1 }), ...changes };
    const next = normalizeRecurrenceRule(merged);
    setMessage(null);
    if (!next) {
      onChange(null);
      return;
    }
    // RFC 5545, `DTSTART` kuralla senkron değilken yineleme kümesini tanımsız
    // sayar. Kullanıcı şablonun gününü kural dışında bıraktığında başlangıç
    // kuralın ilk yinelemesine taşınır; plan ve termin aynı farkla kayar.
    // Takvim verilir: bitiş, çalışma günü süresi korunarak yeniden hesaplanır.
    const alignment = planTemplateStartAlignment(task, next, { calendar });
    if (alignment) {
      const { shiftDays, ...dates } = alignment;
      setMessage({
        type: 'success',
        text: `Planlanan başlangıç kuralın ilk yinelemesine taşındı (${shiftDays} gün ileri); tarih ve termin aynı farkla kaydırıldı.`
      });
      onChange(formatRecurrenceRule(next), dates);
      return;
    }
    onChange(formatRecurrenceRule(next));
  };

  const clearRule = () => {
    // Üretilmiş yinelemeler şablona bağlı kalır; kural silinseydi bu görevler
    // kuralsız bir şablona bağlı "yineleme" olarak kalır, sonra tanımlanan yeni
    // bir kural eskilerin yanına ikinci bir seri eklerdi.
    if (occurrenceCount > 0) {
      setMessage({
        type: 'error',
        text: 'Bu seriden üretilmiş yinelemeler var. Kuralı kaldırmadan önce yinelemeleri silin.'
      });
      return;
    }
    setMessage(null);
    onChange(null);
  };

  // Önizleme üretimle AYNI planlayıcıyı kullanır: ham açılım hafta sonuna denk
  // gelen günleri gösterir, üretim ise onları iş gününe kaydırıp tekilleştirir;
  // ikisi ayrıştığında onay ekranı oluşacak görevlerle çelişirdi.
  const plan = summarizeRecurrencePlan(task, rule, { calendar, previewLimit: 8 });
  const templateOccurrence = task.recurrenceOccurrenceDate || task.plannedStart;
  // KALAN yineleme sayısı: kuralın toplamı değil, henüz kalıcılaşmamış günler.
  // Not daha önce `generatedCount` yazıyordu; bir bölümü zaten üretilmişken de
  // "hepsi oluşturulacak" diyor, üstelik tek işlemin toplu sınırını saklıyordu.
  const pendingOccurrences = plan.occurrences.filter((occurrence) => (
    occurrence.occurrenceDate !== templateOccurrence
    && !(occurrenceDates?.has?.(occurrence.occurrenceDate))
  )).length;
  // Sınırsız ve kesilmiş planda `plan.occurrences` yalnızca ÖNİZLEME
  // penceresidir (bkz. summarizeRecurrencePlan · boundedLimit). Kalan sayı bu
  // örnekten türetilseydi süresiz bir seri "en fazla 7 kaldı" der, önizlenen
  // günler üretilince de "oluşturulacak yineleme yok" derdi — oysa üretim
  // sonraki toplu partileri açmayı sürdürür.
  const pendingUnknown = plan.unbounded || plan.truncated;
  const nextBatch = pendingUnknown
    ? TASK_SERIES_BATCH_LIMIT
    : Math.min(pendingOccurrences, TASK_SERIES_BATCH_LIMIT);

  const generate = async () => {
    setBusy(true);
    setMessage(null);
    let result;
    try { result = await onGenerate(); }
    catch (error) { result = { ok: false, error: { message: error.message } }; }
    finally { setBusy(false); }
    if (!result?.ok) {
      setMessage({ type: 'error', text: result?.error?.message || 'Tekrarlar oluşturulamadı.' });
      return;
    }
    const created = Array.isArray(result.value?.taskUpserts) ? result.value.taskUpserts.length : 0;
    setMessage({
      type: 'success',
      text: result.staged ? 'Görev kaydedildiğinde tekrarlar oluşturulacak.' : created ? `${created} yineleme oluşturuldu.` : 'Oluşturulacak yeni yineleme yok.'
    });
  };

  if (task.recurrenceParentId) {
    return (
      <div className="recurrence-note">
        <Icons.Clock size={13} />
        <span>Bu görev bir tekrar serisinin yinelemesidir. Kural, serinin şablon görevinde tanımlıdır.</span>
      </div>
    );
  }

  return (
    <div className="recurrence-editor col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <select
          className="input"
          aria-label="Tekrar sıklığı"
          value={rule?.freq || ''}
          disabled={ruleLocked}
          onChange={(event) => (event.target.value
            ? patch({ freq: event.target.value })
            : clearRule())}
          style={{ maxWidth: 170 }}
        >
          <option value="">Tekrar yok</option>
          <option value="DAILY">Günlük</option>
          <option value="WEEKLY">Haftalık</option>
          <option value="MONTHLY">Aylık</option>
          <option value="YEARLY">Yıllık</option>
        </select>
        {rule && (
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="muted">Aralık</span>
            <input
              className="input tabular"
              type="number"
              min={1}
              max={99}
              aria-label="Tekrar aralığı"
              disabled={ruleLocked}
              value={rule.interval}
              onChange={(event) => patch({ interval: event.target.value })}
              style={{ width: 68 }}
            />
          </label>
        )}
      </div>

      {rule?.freq === 'WEEKLY' && (
        <div className="col" style={{ gap: 6 }}>
          <div className="recurrence-days" role="group" aria-label="Tekrar günleri">
            {RECURRENCE_WEEKDAYS.map((day, index) => {
              const active = rule.byWeekday.includes(day);
              const isStart = day === startWeekday;
              return (
                <button
                  key={day}
                  type="button"
                  className={`recurrence-day${active ? ' active' : ''}${isStart ? ' is-start' : ''}`}
                  aria-pressed={active}
                  disabled={ruleLocked}
                  title={isStart ? 'Planlanan başlangıç bu güne denk geliyor.' : undefined}
                  onClick={() => patch({
                    byWeekday: active
                      ? rule.byWeekday.filter((value) => value !== day)
                      : [...rule.byWeekday, day]
                  })}
                >
                  {TR_DAYS[index]}
                </button>
              );
            })}
          </div>
          {!rule.byWeekday.length && (
            <span className="muted" style={{ fontSize: 11.5 }}>
              Gün seçilmedi: seri planlanan başlangıcın haftanın gününü kullanır
              {startWeekday ? ` (${TR_DAYS[RECURRENCE_WEEKDAYS.indexOf(startWeekday)]})` : ''}.
            </span>
          )}
        </div>
      )}

      {rule?.freq === 'MONTHLY' && (
        <label className="row" style={{ gap: 6, fontSize: 12 }}>
          <span className="muted">Ayın günü</span>
          <input
            className="input tabular"
            type="number"
            min={1}
            max={31}
            aria-label="Ayın günü"
            disabled={ruleLocked}
            value={rule.byMonthDay || ''}
            placeholder="Başlangıç günü"
            onChange={(event) => patch({ byMonthDay: event.target.value })}
            style={{ width: 90 }}
          />
        </label>
      )}

      {rule && (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="muted">Toplam yineleme</span>
            <input
              className="input tabular"
              type="number"
              min={1}
              max={MAX_RECURRENCE_OCCURRENCES}
              aria-label="Toplam yineleme sayısı"
              value={countDraft ?? (rule.count || '')}
              disabled={ruleLocked}
              /*
               * `min={1}` yalnızca tarayıcı kısıtı bildirir; `onChange` yine de
               * `0`, `-1` ya da düzenleme sırasındaki ondalık bir değer alır.
               * Bu değerler normalleştirmede DÜŞÜYOR, aynı yama `until` alanını
               * da temizlediği için SONLU bir kural sessizce SINIRSIZ bir RRULE
               * olarak kalıcılaşıyordu. Geçersiz girdi artık yalnızca taslakta
               * durur: kural değişmez, önceki sonlandırıcı korunur.
               */
              onChange={(event) => {
                const raw = event.target.value;
                setCountDraft(raw);
                if (raw === '') {
                  patch({ count: null });
                  return;
                }
                const value = Number(raw);
                if (!Number.isInteger(value) || value < 1) return;
                patch({ count: Math.min(value, MAX_RECURRENCE_OCCURRENCES), until: null });
              }}
              onBlur={() => setCountDraft(null)}
              style={{ width: 92 }}
            />
          </label>
          <label className="row" style={{ gap: 6, fontSize: 12, whiteSpace: 'nowrap' }}>
            <span className="muted">Bitiş tarihi</span>
            <DateInput
              value={rule.until || ''}
              disabled={ruleLocked}
              // Başlangıçtan önce biten kural sözdizimsel olarak geçerlidir ama
              // hiçbir yineleme üretemez; kaydedilmeden önce reddedilir.
              onChange={(value) => {
                if (value && task.plannedStart && value < task.plannedStart) {
                  setMessage({ type: 'error', text: 'Tekrar bitiş tarihi planlanan başlangıçtan önce olamaz.' });
                  return;
                }
                patch(value ? { until: value, count: null } : { until: null });
              }}
              allowEmpty
            />
          </label>
        </div>
      )}

      {rule && (
        <div className="recurrence-summary">
          <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="recurrence-rule">{describeRecurrenceRule(rule)}</span>
            <code className="recurrence-code">RRULE:{formatRecurrenceRule(rule)}</code>
          </div>

          {/* "3 yineleme" tek başına belirsizdir: RFC 5545'te COUNT serinin
              TOPLAM yineleme sayısıdır ve planlanan başlangıç kurala uyuyorsa
              ilk yineleme şablonun kendisidir. Kaç yeni görev oluşacağı bu
              yüzden açıkça yazılır. */}
          {(plan.totalCount > 0 || plan.truncated || plan.unbounded) && (
            <div className="recurrence-count-note">
              <Icons.Info size={12} />
              <span>
                {plan.unbounded
                  ? <>Seri süresizdir; sonu belirtilmedi.</>
                  : plan.truncated
                    // UNTIL kuralı güvenlik tavanına dayandı: 400 rakamı serinin
                    // TOPLAMI değil, açılabilen kısmıdır ve öyle sunulamaz.
                    ? <>Seri {MAX_RECURRENCE_OCCURRENCES} yinelemelik güvenli açılım sınırını aşıyor; toplam sayı gösterilemiyor.</>
                    : (
                      <>
                        Seri toplam <strong>{plan.totalCount}</strong> yinelemeden oluşur.
                        {plan.includesTemplate
                          ? <> İlki bu görevin kendisidir.</>
                          : <> Şablonun günü kuralın dışındadır.</>}
                      </>
                    )}
                {occurrenceCount > 0 && <> Şu ana kadar <strong>{occurrenceCount}</strong> yineleme oluşturuldu.</>}
                {pendingUnknown
                  ? <> Seri sürdüğü için kalan yineleme sayısı bilinmiyor; bu işlemde en fazla <strong>{nextBatch}</strong> görev oluşturulur.</>
                  : pendingOccurrences > 0
                    ? <> Sırada <strong>{pendingOccurrences}</strong> yineleme var; bu işlemde en fazla <strong>{nextBatch}</strong> görev oluşturulur.</>
                    : <> Oluşturulacak yeni yineleme yok.</>}
              </span>
            </div>
          )}

          {plan.preview.length > 0 && (
            <div className="col" style={{ gap: 5 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>Yineleme takvimi</span>
              <div className="recurrence-preview">
                {plan.preview.map((date) => (
                  <span
                    key={date}
                    className={`recurrence-preview-chip${date === task.plannedStart ? ' is-template' : ''}`}
                    title={date === task.plannedStart ? 'Şablon görevin kendi günü' : undefined}
                  >
                    <span className="recurrence-preview-day">{fmt(date, 'dd MMM')}</span>
                    <span className="recurrence-preview-dow">{TR_DAYS[(new Date(`${date}T00:00:00`).getDay() + 6) % 7]}</span>
                  </span>
                ))}
                {/* Sınırsız/kesilmiş seride GERİYE KALAN sayı bilinmez. Önizleme
                    sınırının bir fazlası yalnızca "devamı var" işaretidir; bu
                    değer sayı gibi yazıldığında her süresiz seri "+1 daha"
                    diyordu. */}
                {plan.unbounded || plan.truncated
                  ? <span className="recurrence-preview-more">{plan.unbounded ? 'süresiz' : 'devamı var'}</span>
                  : plan.hiddenCount > 0 && <span className="recurrence-preview-more">+{plan.hiddenCount} daha</span>}
              </div>
            </div>
          )}

          {!task.plannedStart && (
            <div className="muted" style={{ fontSize: 11.5, color: 'var(--status-overdue-ink)' }}>
              Yinelemeleri üretmek için önce planlanan başlangıç tarihi girilmelidir.
            </div>
          )}
        </div>
      )}

      {rule && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn primary"
            disabled={busy || isSaving || !task.plannedStart}
            onClick={generate}
          >
            <Icons.Plus size={13} /> {busy || isSaving ? 'Oluşturuluyor…' : 'Tekrarları hazırla'}
          </button>
          <span className="muted" style={{ fontSize: 11.5, alignSelf: 'center' }}>
            {occurrenceCount} yineleme bu seriden üretildi.
            {ruleLocked ? ' Kural alanları kilitli: değiştirmek için yinelemeleri silin.' : ''}
          </span>
        </div>
      )}

      {staged && rule && !message && <p className="muted" role="status">Görev kaydedildiğinde tekrarlar oluşturulacak.</p>}
      {message && (
        <div className="muted" style={{ fontSize: 11.5, color: message.type === 'error' ? 'var(--status-overdue-ink)' : 'var(--status-done-ink)' }}>
          {message.text}
        </div>
      )}
    </div>
  );
}
