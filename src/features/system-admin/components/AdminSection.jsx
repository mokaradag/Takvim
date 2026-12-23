'use client';
import { Icons } from '../../../components/icons';

/**
 * Yönetim konsolunun bir bölümü: ortak yüzeyde başlık ve içerik.
 *
 * Yükleme, boş ve hata durumları TEK yerde tanımlanır: her sekme aynı iskelet,
 * aynı boşluk ve aynı başlık hiyerarşisini kullanır. Sorun olmaması tek satırdır;
 * bölümün yerini kaplamaz.
 */
export function AdminSection({
  title,
  description = null,
  actions = null,
  loading = false,
  error = null,
  empty = false,
  emptyMessage = 'Gösterilecek kayıt yok.',
  emptyHint = null,
  skeletonRows = 3,
  children,
  className = ''
}) {
  return (
    <section className={`sysadmin-section ${className}`.trim()}>
      <header className="sysadmin-section-head">
        <h3>{title}</h3>
        {description && <p className="sysadmin-section-desc">{description}</p>}
        {actions && <div className="sysadmin-section-actions">{actions}</div>}
      </header>
      {loading ? <SkeletonRows count={skeletonRows} />
        : error ? (
          <p className="sysadmin-inline-error" role="status">
            <Icons.Alert size={13} aria-hidden="true" /> {error}
          </p>
        )
          : empty ? (
            <div className="sysadmin-empty">
              <p>{emptyMessage}</p>
              {emptyHint && <small>{emptyHint}</small>}
            </div>
          )
            : children}
    </section>
  );
}

export function SkeletonRows({ count = 3 }) {
  return (
    <div className="sysadmin-skeleton" aria-hidden="true">
      {Array.from({ length: Math.max(1, count) }, (unused, index) => (
        <span key={index} className="sysadmin-skeleton-row" style={{ animationDelay: `${index * 60}ms` }} />
      ))}
    </div>
  );
}
