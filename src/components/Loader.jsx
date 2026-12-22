'use client';

/**
 * Yükleniyor göstergeleri — TEK merkez.
 *
 * Kayıt işlemleri veritabanına yazılırken birkaç saniye sürebilir. Görsel bir
 * geri bildirim olmadan kullanıcı düğmeye ikinci kez basıyor ya da işlemin
 * düştüğünü sanıyordu. Buradaki bileşenler aynı hareket dilini paylaşır ve
 * `reduce-motion` tercihinde animasyonlar CSS tarafında durur.
 */

/** Satır içi dönen halka. Düğme ve durum satırlarında kullanılır. */
export function Spinner({ size = 14, label = null, className = '' }) {
  return (
    <span
      className={`app-spinner${className ? ` ${className}` : ''}`}
      style={{ '--spinner-size': `${size}px` }}
      role={label ? 'status' : 'presentation'}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : 'true'}
    />
  );
}

/** Düğme içeriği: kayıt sürerken dönen halka, sonrasında asıl simge. */
export function ButtonSpinner({ busy, children, size = 13 }) {
  return busy ? <Spinner size={size} /> : children;
}
