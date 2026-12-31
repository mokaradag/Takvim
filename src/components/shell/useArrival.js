'use client';
import { useEffect, useState } from 'react';

/** Varış hareketinin bütünü (ms); shell.css'teki en geç başlayan parçanın bitişinden uzundur. */
const ARRIVE_MS = 1800;

/**
 * Açılış ekranı ya da tam ekran sahne (karşılama, günün özeti) kalkınca uygulama parçalarının yerine oturması.
 * Kabuğun sınıf ekini döndürür; süre dolunca ek kalkar, sayfa değişimi hareketi yeniden başlatmaz.
 */
export function useArrival(stageOpen) {
  const [open, setOpen] = useState(stageOpen);
  const [arrival, setArrival] = useState(stageOpen ? '' : ' is-arriving');
  if (open !== stageOpen) {
    setOpen(stageOpen);
    setArrival(stageOpen ? '' : ' is-arriving is-from-stage');
  }
  useEffect(() => {
    if (!arrival) return undefined;
    const timer = setTimeout(() => setArrival(''), ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [arrival]);
  return arrival;
}
