import { useState } from 'react';
import { Icons } from '../../../components/icons';
import { TOUR_DRAWINGS } from './tourDrawings.jsx';

/** Anlatımın yanındaki küçük çizim. Açılınca bir kez oynar, istenince yineler; bittiği kare sonucu gösterir. */
export function TourDemo({ name }) {
  const [turn, setTurn] = useState(0);
  const { label, Drawing } = TOUR_DRAWINGS[name];
  return (
    <figure className="tour-demo">
      <svg key={turn} viewBox="0 0 228 100" role="img" aria-label={label} data-demo={name}><Drawing /></svg>
      <button type="button" className="icon-btn" aria-label="Gösterimi yeniden oynat" title="Yeniden oynat" onClick={() => setTurn(turn + 1)}><Icons.Undo size={15} aria-hidden="true" /></button>
    </figure>
  );
}
