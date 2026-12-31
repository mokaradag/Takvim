'use client';
import { useEffect, useState } from 'react';

/** Varış hareketinin bütünü (ms); shell.css'teki en geç başlayan parçanın bitişinden uzundur. */
const ARRIVE_MS = 1800;

/**
 * Açılış ekranı ya da tam ekran sahne (karşılama, günün özeti) kalkınca uygulama parçalarının yerine oturması.
 * Kabuğun sınıf ekini döndürür; süre dolunca ya da başka sayfaya geçilince ek kalkar, yeni sayfa beklemeden görünür.
 */
export function useArrival(stageOpen, view) {
  const [shown, setShown] = useState({ stageOpen, view });
  const [arrival, setArrival] = useState(stageOpen ? '' : ' is-arriving');
  if (shown.stageOpen !== stageOpen || shown.view !== view) {
    setShown({ stageOpen, view });
    setArrival(stageOpen || shown.stageOpen === stageOpen ? '' : ' is-arriving is-from-stage');
  }
  useEffect(() => {
    if (!arrival) return undefined;
    const timer = setTimeout(() => setArrival(''), ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [arrival]);
  return arrival;
}
