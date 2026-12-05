'use client';
import { useCallback, useState } from 'react';
import Image from 'next/image';
import { publicRotaPath } from '../../lib/publicPath.js';

const logoUrl = publicRotaPath('/api/mergen-rota/company-logo');

export function useCompanyLogo() {
  const [{ attempt, retryUrl }, setRequest] = useState({ attempt: 0, retryUrl: null });
  const onLoadFailure = useCallback(() => {
    // Başarılı ilk istek olağan önbelleği kullanır. Yalnız hata sonrası,
    // önbellekteki bozuk bir 200 yanıtını atlamak için farklı URL kullanılır.
    const nextUrl = attempt === 0 ? logoUrl + '?yenile=' + Date.now().toString(36) : null;
    setRequest((current) => current.attempt === attempt ? { attempt: attempt + 1, retryUrl: nextUrl } : current);
  }, [attempt]);
  return { attempt, retryUrl, onLoadFailure };
}

export function CompanyLogo({ className = '', attempt, retryUrl, onLoadFailure }) {
  // Mevcut uç açık logo varyantını sunar. Geçici hatada bir kez daha denenir.
  const checkImage = useCallback((image) => {
    if (image?.complete && !image.naturalWidth) onLoadFailure();
  }, [onLoadFailure]);

  if (!logoUrl || attempt >= 2) return null;
  return (
    <div className={`company-logo ${className}`.trim()}>
      <Image
        key={attempt}
        ref={checkImage}
        src={retryUrl ?? logoUrl}
        alt="Kurum logosu"
        width={168}
        height={32}
        unoptimized
        draggable={false}
        onError={onLoadFailure}
      />
    </div>
  );
}
