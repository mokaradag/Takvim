/** Bir ayar: simgesi, adı ve gerekiyorsa tek cümlelik açıklaması solda, denetimi sağda. */
export function SettingsRow({ icon: Icon, tone = 'blue', title, titleId, desc, descId, children, ...group }) {
  return (
    <div className="set-row" {...group}>
      <div className="set-row-text">
        {Icon && <Icon size={18} className={`tone-${tone}`} aria-hidden="true" />}
        <div className="set-row-title" id={titleId}>{title}</div>
        {desc && <div className="set-row-desc" id={descId}>{desc}</div>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}
