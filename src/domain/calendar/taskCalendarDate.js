/**
 * Takvim görünümünün TEK tarih kuralı.
 *
 * Takvim bir termin görünümüdür: her görev tek güne düşer. Kural burada, saf ve
 * katmansız bir yardımcıda durur; Takvim ızgarası da Outlook takvim daveti de
 * aynı işlevi çağırır. İkinci bir kopya, birinde düzeltilen bir davranışın
 * ötekinde kalmasına yol açardı.
 *
 * Görünen gün termindir; termin girilmemişse planlanan bitiş kullanılır.
 */
export function taskCalendarDate(task = {}) {
  return task?.targetFinish || task?.plannedFinish || null;
}
