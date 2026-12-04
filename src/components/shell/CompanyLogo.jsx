'use client';
import { useCallback, useState } from 'react';
import Image from 'next/image';
import { publicRotaPath } from '../../lib/publicPath.js';

const logoUrl = publicRotaPath('/api/mergen-rota/company-logo');

export function useCompanyLogo() {
  const [attempt, setAttempt] = useState(0);
  const onLoadFailure = useCallback(() => {
    setAttempt((current) => current === attempt ? current + 1 : current);
  }, [attempt]);
  return { attempt, onLoadFailure };
}

export function CompanyLogo({ className = '', attempt, onLoadFailure }) {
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
        src={logoUrl}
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
