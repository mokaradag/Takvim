'use client';
import { useState } from 'react';
import Image from 'next/image';
import { publicRotaPath } from '../../lib/publicPath.js';

/**
 * Kurum logosu: dağıtımın yapılandırdığı mevcut marka ucundan gelir
 * (`/api/mergen-rota/company-logo`, bkz. src/server/branding/companyLogo.js).
 *
 * Bu uç koyu/mavi zemin için hazırlanmış açık renkli logo varyantını sunar;
 * üst çubuk iki temada da kurumsal mavi olduğundan doğru varyant budur. Yeni
 * uç, uzak adres veya dosya erişimi eklenmez. Logo yapılandırılmamışsa ya da
 * yüklenemezse bileşen hiçbir şey çizmez; yerleşim bozulmaz. En-boy oranı
 * korunur, logo yeniden renklendirilmez veya kırpılmaz.
 */
export function CompanyLogo({ className = '' }) {
  const [failed, setFailed] = useState(false);
  const logoUrl = publicRotaPath('/api/mergen-rota/company-logo');
  if (!logoUrl || failed) return null;
  return (
    <div className={`company-logo ${className}`.trim()}>
      <Image
        src={logoUrl}
        alt="Kurum logosu"
        width={168}
        height={32}
        unoptimized
        draggable={false}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
