/*
 * Uygulama amblemi: pusula. Kutu ya da düğme görünümü yoktur; pusula doğrudan
 * zeminde durur ve ürün adından ince bir ayraçla ayrılır (bkz. globals.css ·
 * .brand-mark). İğne kuzeyi (yukarıyı) gösterir; kuzey yarısı turuncudur.
 *
 * Açılışta iğne bir kez gerçek bir pusula gibi salınıp kuzeye oturur; veri
 * yenilenirken salınım sürer. Canlandırma yalnızca CSS dönüşümüdür, boyut
 * `size` ile orantılıdır ve "hareketi azalt" tercihinde çalışmaz.
 */
export function AppLogo({ size = 34 }) {
  return (
    <div className="brand-mark" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {/* Rota pusula işareti.*/}
        <circle cx="12" cy="12" r="8.5" className="brand-mark-ring" />
        {/* Dış grup açılıştaki tek seferlik salınımı, iç grup yenileme salınımını
            taşır: yenileme bitince açılış canlandırması yeniden başlamaz. */}
        <g className="brand-mark-needle">
          <g className="brand-mark-needle-seek">
            <polygon className="brand-mark-north" points="12 5.78 14.12 12 9.88 12" />
            <polygon className="brand-mark-south" points="12 18.22 9.88 12 14.12 12" />
          </g>
        </g>
        <circle cx="12" cy="12" r="1.15" className="brand-mark-hub" />
      </svg>
    </div>
  );
}
