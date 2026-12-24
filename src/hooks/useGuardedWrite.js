import { useCallback, useRef, useState } from 'react';

/**
 * Sayfadan yapılan kayıtların ortak kilidi ve sonuç bildirimi.
 *
 * Aynı anda tek kayıt yürür: yanıt gelmeden yapılan ikinci basış yeni istek
 * üretmez, `{ ok: false, busy: true }` döner. Atılan hata da sonuç nesnesine
 * çevrilir; kilit hiçbir yolda asılı kalmaz.
 *
 * Hata bildirimi önceki işlemin geri alınmasını elden almaz; `undoOf` hangi işlemin
 * geri alınacağını ayrıca yazar.
 */
export function useGuardedWrite() {
  const [busy, setBusy] = useState(false);
  const [notice, publish] = useState(null);
  const setNotice = useCallback((next) => {
    publish((previous) => next?.failed && previous?.revert
      ? { ...next, revert: previous.revert, undoOf: previous.undoOf || previous.text } : next);
  }, []);
  const running = useRef(false);
  const run = useCallback(async (write, done) => {
    if (running.current) return { ok: false, busy: true };
    running.current = true;
    setBusy(true);

    try {
      const result = await write();
      if (result?.uncertain) publish(null);
      if (result?.ok) publish({ ...done, revert: done.revert && result.confirmed ? { ...done.revert, confirmed: result.confirmed } : null });
      return result;
    } catch (cause) {
      return { ok: false, error: { message: cause?.message || 'Kayıt tamamlanamadı.' } };
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { run, busy, notice, setNotice };
}
