import { Icons } from '../../../components/icons';

/**
 * Bilgin'in görsel kimliği: im (iki yıldızlı parıltı) ve tek çizgili ad.
 *
 * İkisi de yalnız sunumdur. Renkler tema belirteçlerinden gelir; boyut yazı
 * boyutuna (em) bağlıdır, böylece yakınlaştırma ve ekran genişliği değişse de
 * oran bozulmaz. Canlandırmalar yalnız CSS ile yapılır (JS ile ölçüm yoktur)
 * ve "hareketi azalt" tercihinde kapanır.
 */

/** Parıltı imi; büyük yıldız mavi, küçük yıldız turuncu (renkleri CSS verir). */
export function AssistantMark({ size = 13, className = '' }) {
  return (
    <span className={`rota-assistant-mark${className ? ` ${className}` : ''}`} aria-hidden="true">
      <Icons.Sparkles size={size} />
    </span>
  );
}

/*
 * "Bilgin" harfleri tek çizgilik yollar olarak çizilir. Her yol pathLength=1
 * ile normalleşir; kalem canlandırması yalnızca stroke-dashoffset değiştirir.
 * Sıra kalemin izlediği sıradır (harf harf, soldan sağa).
 */
const WORDMARK_STROKES = Object.freeze([
  'M1.5 3V14',
  'M1.5 3H5.6A2.6 2.6 0 0 1 5.6 8.2H1.5',
  'M1.5 8.2H6A2.9 2.9 0 0 1 6 14H1.5',
  'M11 6.3V14',
  'M11 3.1V3.15',
  'M14.2 2.6V14',
  'M24.3 10A3.7 3.7 0 1 1 16.9 10A3.7 3.7 0 1 1 24.3 10',
  // "g" kuyruğu: düz çıkıntı yerine yumuşak bir kanca ile biter.
  'M24.3 6.3V15A3.7 3.7 0 0 1 17.12 16.27',
  'M27.6 6.3V14',
  'M27.6 3.1V3.15',
  'M30.9 6.3V14',
  'M30.9 9.6A3.3 3.3 0 0 1 37.5 9.6V14'
]);

/**
 * Panel başlığındaki ad. Görsel çizim ekran okuyuculardan gizlenir; gerçek
 * metin ("Bilgin") DOM'da kalır, böylece başlığın erişilebilir adı değişmez.
 */
export function BilginWordmark({ className = '' }) {
  return (
    <span className={`rota-assistant-wordmark${className ? ` ${className}` : ''}`}>
      <svg viewBox="0 0 40 20" fill="none" focusable="false" aria-hidden="true">
        {WORDMARK_STROKES.map((d, index) => (
          <path key={d} d={d} pathLength="1" style={{ '--stroke-i': index }} />
        ))}
      </svg>
      <span className="sr-only">Bilgin</span>
    </span>
  );
}
