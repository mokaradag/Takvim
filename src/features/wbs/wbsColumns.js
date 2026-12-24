import { resolvePlanView } from '../gantt/planViews.js';

/** `room`: bölme daraldıkça önce 3, sonra 2 olan sütun gizlenir. */
const column = (key, label, room = 1, title) => Object.freeze({ key, label, room, title });

const LAYOUTS = Object.freeze({
  cizelge: Object.freeze({
    id: 'cizelge', row: 38,
    columns: Object.freeze([column('total', 'Görev'), column('late', 'Geciken', 2), column('meter', 'İlerleme'), column('span', 'Plan', 3)])
  }),
  cetvel: Object.freeze({
    id: 'cetvel', row: 30,
    columns: Object.freeze([
      column('total', 'Görev'), column('open', 'Açık', 2), column('late', 'Geciken', 2), column('critical', 'Kritik', 3, 'Kritik yoldaki görevler'),
      column('start', 'Başlangıç', 3), column('finish', 'Bitiş', 2), column('variance', 'Baz plan', 3, 'Bitişin baz plana göre farkı, iş günü'), column('progress', 'İlerleme')
    ])
  }),
  odak: Object.freeze({ id: 'odak', row: 36, columns: Object.freeze([column('progress', 'İlerleme')]) })
});

/** Proje Yapısı'nın düzeni: satır yüksekliği ve sütunlar. */
export const wbsLayout = (view) => LAYOUTS[resolvePlanView(view)];
