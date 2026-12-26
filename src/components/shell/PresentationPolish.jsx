'use client';

/** Kart içi SVG çizgileri ölçeklenince kalınlaşmaz. */
export function PresentationPolish() {
  return (
    <style jsx global>{`
      .card svg line,
      .card svg polyline,
      .card svg circle {
        vector-effect: non-scaling-stroke;
        shape-rendering: geometricPrecision;
      }
    `}</style>
  );
}
