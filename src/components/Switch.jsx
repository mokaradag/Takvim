/** Aç/kapa anahtarının ortak çizimi; durumu taşıyan öğe kendi rolünü korur. */
export function SwitchTrack() {
  return <span className="switch-track" aria-hidden="true" />;
}

/** Tek başına duran aç/kapa anahtarı. Adı yanındaki satır başlığıdır. */
export function Switch({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}>
      <SwitchTrack />
    </button>
  );
}
