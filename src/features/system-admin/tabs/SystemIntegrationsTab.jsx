'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { formatDuration, formatRelativeTime } from '../../../domain/observability/metrics.js';
import { AdminSection } from '../components/AdminSection.jsx';
import { HealthDot } from '../components/HealthDot.jsx';
import { stalenessNotice } from '../systemAdminPresentation.js';
import { loadSystemIntegrationsRequest, testIntegrationRequest } from '../systemAdminClient.js';
import { useAdminResource } from '../useAdminResource.js';

/**
 * Entegrasyonlar.
 *
 * Tek soruyu yanıtlar: MERGEN Rota bağımlılıklarına ulaşabiliyor mu? Kartlar
 * parola, jeton, bağlantı dizesi ya da adres göstermez; yapılandırma yalnızca
 * "Yapılandırılmış / Yapılandırılmamış" olarak bildirilir.
 *
 * Bağlantı testleri yıkıcı değildir; SMTP testi ileti GÖNDERMEZ.
 */
const INTEGRATIONS_REFRESH_MS = 30000;

export function SystemIntegrationsTab({ enabled = true }) {
  const loader = useCallback((options) => loadSystemIntegrationsRequest(options), []);
  const resource = useAdminResource(loader, { intervalMs: INTEGRATIONS_REFRESH_MS, enabled });
  const [testing, setTesting] = useState(null);
  const [results, setResults] = useState({});
  // Süren bağlantı testinin isteği: sekmeden ayrılınca (ya da Demo Kipine
  // geçilince) kesilir; sunucu da testi (ör. yapay zekâ `GET /models`) iptal eder.
  const testRef = useRef(null);

  useEffect(() => {
    if (!enabled) return undefined;
    return () => {
      testRef.current?.abort();
      testRef.current = null;
    };
  }, [enabled]);

  const runTest = async (id) => {
    // Aynı anda TEK test çalışır. Yalnızca seçilen düğme kapatılsaydı, ikinci
    // bir test başlatıldığında ilkinin bitişi `testing` değerini temizler ve
    // bütün düğmeler yeniden açılır: yinelenen yoklamalar gönderilebilirdi.
    if (testing) return;
    const controller = new AbortController();
    testRef.current = controller;
    setTesting(id);
    try {
      const response = await testIntegrationRequest(id, { signal: controller.signal });
      // Kesilen testin sonucu (bileşen kapanmış ya da kip değişmiştir) uygulanmaz.
      if (controller.signal.aborted) return;
      setResults((current) => ({
        ...current,
        [id]: response?.ok
          ? { ok: response.result?.ok, message: response.result?.message || 'Test tamamlandı.' }
          : { ok: false, message: response?.message || 'Test çalıştırılamadı.' }
      }));
      await resource.refresh(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      setResults((current) => ({
        ...current,
        [id]: { ok: false, message: `Test çalıştırılamadı (${String(error?.code || error?.name || 'REQUEST_FAILED')}).` }
      }));
    } finally {
      // Yerine yeni bir test başlamadıysa düğmeler yeniden açılır (kesilen test dâhil).
      if (testRef.current === controller) testRef.current = null;
      if (testRef.current === null) setTesting(null);
    }
  };

  if (!enabled) {
    return (
      <AdminSection
        title="Entegrasyonlar"
        empty
        emptyMessage="Demo Kipinde bağımlılık durumu okunmaz."
        emptyHint="Gerçek Sistem verisine geçerek SQL, CN43N, kurumsal kaynaklar, kimlik doğrulama ve SMTP durumunu görüntüleyin."
      />
    );
  }

  const integrations = resource.data?.integrations || [];
  const notice = stalenessNotice({ stale: resource.stale, lastUpdatedAt: resource.lastUpdatedAt, error: resource.error });

  return (
    <div className="sysadmin-sheet">
      <p className="sysadmin-notice" role="status" aria-live="polite">{notice}</p>

      <AdminSection
        title="Bağımlılıklar"
        description="Bağlantı testleri veriyi değiştirmez; SMTP testi ileti göndermeden yapılır."
        loading={resource.loading}
        error={!resource.data && resource.error ? `Entegrasyon bilgisi alınamadı (${resource.error.code}).` : null}
        empty={!resource.loading && !resource.error && integrations.length === 0}
        emptyMessage="Entegrasyon bilgisi alınamadı."
      >
        <ul className="sysadmin-integration-list">
          {integrations.map((integration) => {
            const result = results[integration.id];
            return (
              <li key={integration.id} className="sysadmin-integration">
                <div className="sysadmin-integration-main">
                  <strong>{integration.label}</strong>
                  <span>{integration.kind}</span>
                </div>
                <div className="sysadmin-integration-state">
                  <HealthDot state={integration.state} size={14} />
                  <span>{integration.message}</span>
                  {integration.detail?.missing?.length > 0 && (
                    <span className="sysadmin-integration-missing">
                      Eksik ayarlar: <span className="tabular">{integration.detail.missing.join(', ')}</span>
                    </span>
                  )}
                  {result && (
                    <span className={`sysadmin-test-result ${result.ok ? 'is-ok' : 'is-fail'}`} role="status">
                      {result.ok ? <Icons.Check size={12} aria-hidden="true" /> : <Icons.Alert size={12} aria-hidden="true" />} {result.message}
                    </span>
                  )}
                </div>
                <dl className="sysadmin-integration-meta">
                  <div>
                    <dt>Yapılandırma</dt>
                    <dd>{integration.configured ? 'Yapılandırılmış' : 'Yapılandırılmamış'}</dd>
                  </div>
                  <div>
                    <dt>Son başarılı</dt>
                    <dd>{integration.lastSuccessAt ? formatRelativeTime(integration.lastSuccessAt) : 'bilinmiyor'}</dd>
                  </div>
                  <div>
                    <dt>Son hata</dt>
                    <dd>{integration.lastFailureAt
                      ? `${formatRelativeTime(integration.lastFailureAt)}${integration.lastFailureCode ? ` (${integration.lastFailureCode})` : ''}`
                      : 'yok'}</dd>
                  </div>
                  <div>
                    <dt>Gecikme</dt>
                    <dd>{integration.durationMs != null ? formatDuration(integration.durationMs) : '—'}</dd>
                  </div>
                </dl>
                {integration.testable && (
                  <button type="button" className="btn sm" disabled={testing != null} onClick={() => runTest(integration.id)}>
                    {testing === integration.id ? 'Deneniyor…' : 'Bağlantıyı Test Et'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </AdminSection>
    </div>
  );
}
