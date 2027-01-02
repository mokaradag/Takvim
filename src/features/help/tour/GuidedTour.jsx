'use client';
import { useEffect, useState } from 'react';
import { TourStage } from './TourStage.jsx';
import { audiencesOf } from './tourAudience.js';
import { findTour, journeyOf, tourOpens } from './tourCatalogue.js';
import { completeTour, saveTourStep, tourState } from './tourProgress.js';
import { loadTourSteps } from './tourSteps.js';

/** Bitince önerilecek tur: kişinin sırasında bundan sonra gelen, yoksa kalan ilk izlenmemiş tur. */
export function nextTour(tour, journey, statusOf) {
  const at = journey.indexOf(tour);
  return [...journey.slice(at + 1), ...journey.slice(0, Math.max(at, 0))].find((item) => item !== tour && ['new', 'started'].includes(statusOf(item))) ?? null;
}

/**
 * Turun adımlarını yükler, sahneyi açar ve ilerlemeyi yazar. Adımlar yalnızca istenen turla birlikte gelir.
 *
 * @param {{id: string, from?: {step?: number, chapter?: number} | null, audience?: string}} props.lesson
 *   `audience` yönetici önizlemesidir: adımlar o kitleye göre seçilir, ilerleme yazılmaz
 * @param {string} props.view kabuğun açık sayfası; tam sayfa Bilgin de bir sayfadır
 * @param {boolean} props.assistantOpen Bilgin sayfanın yanında da açık olabilir; onun turu orada da oynar
 */
export default function GuidedTour({ lesson, learner, progress, canOpen, view, assistantOpen, navigate, returnFocusRef, onProgress, onLesson, onAll, onClose }) {
  const tour = findTour(lesson.id);
  const [audiences] = useState(() => (lesson.audience ? [lesson.audience] : audiencesOf(learner)));
  const [content, setContent] = useState(null);
  const [failure, setFailure] = useState(null);
  useEffect(() => {
    let current = true;
    loadTourSteps(tour.id).then((loaded) => { if (current) setContent(loaded); }, (error) => { if (current) setFailure(error); });
    return () => { current = false; };
  }, [tour.id]);
  // Yüklenemeyen tur, kabuğun yükleme sınırında "Yeniden dene" ile gösterilir.
  if (failure) throw failure;
  if (!content) return null;
  const userId = learner.currentUser?.id;
  const write = (next) => { if (!lesson.audience) onProgress(next); };
  const statusOf = (item) => (lesson.audience ? 'new' : tourState(progress, userId, item).status);
  return (
    <TourStage
      tour={tour}
      content={content}
      audiences={audiences}
      from={lesson.from}
      view={assistantOpen && tour.views[0] === 'bilgin' ? 'bilgin' : view}
      navigate={navigate}
      returnFocusRef={returnFocusRef}
      next={nextTour(tour, journeyOf(audiences).filter((item) => tourOpens(item, canOpen)), statusOf)}
      onStep={(position) => write(saveTourStep(progress, userId, tour, position))}
      onFinish={() => write(completeTour(progress, userId, tour))}
      onNext={(item) => onLesson({ id: item.id, audience: lesson.audience })}
      onRestart={() => onLesson({ id: tour.id, audience: lesson.audience })}
      onAll={onAll}
      onClose={onClose}
    />
  );
}
