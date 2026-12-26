'use client';
import { createContext, useEffect, useState } from 'react';
import { fmtISO, today } from '../scheduling/dates';
import { businessDate } from '../domain/calendar/businessDate.js';

export const TodayKeyContext = createContext(null);

function nextBusinessMidnight(now, timeZone) {
  const currentDate = businessDate(now, timeZone);
  let before = now.getTime();
  let after = before + 27 * 60 * 60 * 1000;
  while (after - before > 1000) {
    const middle = Math.floor((before + after) / 2);
    if (businessDate(new Date(middle), timeZone) === currentDate) before = middle;
    else after = middle;
  }
  return after;
}

/**
 * Takvim gününü İZLEYEN referans anahtarı.
 *
 * Tarihe duyarlı memolar `today()` yerine kararlı bir ISO anahtara bağlanır.
 * Ancak anahtarı yalnızca çizim sırasında hesaplamak yetmez: hiçbir görev/durum
 * değişikliği olmayan bir sayfa gece yarısını açık geçtiğinde yeniden
 * çizilmez ve bütün ölçümler dünün sınıflandırmasında kalırdı.
 *
 * Bu yüzden takvimin bir sonraki gece yarısında durum güncellenir. Sekme uykuda
 * kalıp zamanlayıcı ertelenirse görünürlük değişimi de anahtarı tazeler.
 */
export function useTodayKey(timeZone) {
  const readToday = () => timeZone ? businessDate(new Date(), timeZone) : fmtISO(today());
  const [date, setDate] = useState(() => ({ timeZone, key: readToday() }));

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    let timer;
    const scheduleNextMidnight = () => {
      const now = new Date();
      const key = timeZone ? businessDate(now, timeZone) : fmtISO(now);
      setDate((current) => current.timeZone === timeZone && current.key === key ? current : { timeZone, key });
      clearTimeout(timer);
      const midnight = timeZone ? nextBusinessMidnight(now, timeZone)
        : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime();
      timer = setTimeout(scheduleNextMidnight, Math.max(1000, midnight - now.getTime()));
    };
    scheduleNextMidnight();
    const onVisibilityChange = () => { if (!document.hidden) scheduleNextMidnight(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [timeZone]);

  return date.timeZone === timeZone ? date.key : readToday();
}
