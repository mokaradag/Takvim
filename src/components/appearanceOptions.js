import { createElement } from 'react';
import { Icons } from './icons';

/** Görünüm seçenekleri: `[değer, etiket, simge]`. Karşılama ve Ayarlar aynı listeleri kullanır. */
export const THEMES = [['light', 'Açık', Icons.Sun], ['dark', 'Koyu', Icons.Moon]];
export const DENSITIES = [['compact', 'Sıkışık', Icons.RowsDense], ['balanced', 'Dengeli', Icons.Menu], ['spacious', 'Ferah', Icons.RowsRoomy]];
// Simgenin boyu seçeneğin kendisini anlatır.
const letters = (size) => function Letters(props) { return createElement(Icons.TextSize, { ...props, size }); };
export const FONT_SCALES = [[0.9, 'Küçük', letters(11)], [1, 'Normal', letters(13)], [1.1, 'Büyük', letters(15)], [1.25, 'Çok büyük', letters(17)]];
