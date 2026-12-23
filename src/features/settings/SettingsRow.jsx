/** Bir ayar: adı ve gerekiyorsa tek cümlelik açıklaması solda, denetimi sağda. */
export function SettingsRow({ title, titleId, desc, descId, children, ...group }) {
  return (
    <div className="set-row" {...group}>
      <div className="set-row-text">
        <div className="set-row-title" id={titleId}>{title}</div>
        {desc && <div className="set-row-desc" id={descId}>{desc}</div>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}
