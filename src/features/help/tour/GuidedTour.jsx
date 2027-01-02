'use client';
import { useEffect, useState } from 'react';
import { TourStage } from './TourStage.jsx';

const STEPS = {
  liste: () => import('./steps/liste.js')
};

/** Turun adımlarını yükler ve sahneyi açar. Adımlar yalnızca istenen turla birlikte gelir. */
export default function GuidedTour({ tour, start = 0, ...stage }) {
  const [chapters, setChapters] = useState(null);
  useEffect(() => {
    let current = true;
    STEPS[tour.id]().then((module) => { if (current) setChapters(module.default); });
    return () => { current = false; };
  }, [tour.id]);
  return chapters && <TourStage tour={tour} chapters={chapters} start={start} {...stage} />;
}
