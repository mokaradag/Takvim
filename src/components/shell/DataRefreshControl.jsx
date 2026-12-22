'use client';
import { useEffect, useRef, useState } from 'react';
import { Icons } from '../icons';
import { useDataLifecycle } from '../../state/hooks';
import { dataRefreshCompletedLabel, dataRefreshFailure, dataRefreshLabel, dataRefreshLabelParts, dataRefreshStale, dataRefreshTitle } from './dataRefreshLabel.js';

// Kullanıcının başlattığı yenilemenin sonucu bu süre boyunca görünür kalır.
const COMPLETION_NOTICE_MS = 6000;

const STALE_CHECK_MS = 60_000;

/*
 * Üst çubuk yenileme denetimi. Veri güncelken yalnız simgedir; zaman ve durum
 * erişilebilir adda ve araç ipucundadır. Kullanıcının bilmesi gereken bir şey
 * olduğunda etiket görünür: istek sürüyorsa "Yenileniyor…", başarısızsa hata,
 * yenileme yeni bittiyse ya da veri eskidiyse son güncelleme zamanı. Dar
 * görünümde düğme hep simgedir; kullanıcı yenilemeyi başlattığında altında
 * durağan bir durum balonu belirir. İki gösterim de canlandırmaya bağlı değildir, bu yüzden "hareketi
 * azalt" açıkken de ilerleme ve sonuç görünür.
 */
export function DataRefreshControl() {
  const { dataStatus, loadError, lastRefreshedAt, reloadData } = useDataLifecycle();
  const [refreshing, setRefreshing] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [now, setNow] = useState(() => new Date());
  const noticeTimer = useRef(null);
  const mounted = useRef(true);
  const busy = refreshing || dataStatus === 'loading';
  const refreshFailure = dataRefreshFailure({ localFailure: outcome?.failure, dataStatus, loadError });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(noticeTimer.current); };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), STALE_CHECK_MS);
    return () => clearInterval(timer);
  }, []);

  const refresh = async () => {
    if (busy) return;
    clearTimeout(noticeTimer.current);
    setOutcome(null);
    setRefreshing(true);
    let outcome;
    try {
      const result = await reloadData();
      outcome = {
        failure: result?.ok ? null : result?.error?.message || 'Veriler yenilenemedi.',
        superseded: result?.superseded === true
      };
    } catch {
      outcome = { failure: 'Veriler yenilenemedi.' };
    }
    // Yenilemenin sonucu, eşzamanlı veri durumu değişse bile bildirimde korunur.
    if (mounted.current) {
      setRefreshing(false);
      if (!outcome.superseded) {
        setOutcome(outcome);
        noticeTimer.current = setTimeout(() => setOutcome(null), COMPLETION_NOTICE_MS);
      }
    }
  };

  const labelParts = dataRefreshLabelParts(lastRefreshedAt);
  const stale = dataRefreshStale(lastRefreshedAt, now);
  const labelVisible = busy || Boolean(outcome || refreshFailure) || stale;
  const status = refreshing ? 'Yenileniyor…'
    : outcome ? (outcome.failure || dataRefreshCompletedLabel(lastRefreshedAt)) : stale ? dataRefreshLabel(lastRefreshedAt) : '';

  return (
    <span className="data-refresh">
      <button
        type="button"
        className={`data-refresh-control${refreshFailure ? ' is-error' : ''}${labelVisible ? '' : ' is-quiet'}`}
        onClick={refresh}
        disabled={busy}
        aria-busy={busy}
        aria-label={busy || refreshFailure || labelParts ? `Verileri yenile · ${busy ? 'Yenileniyor…' : refreshFailure || dataRefreshLabel(lastRefreshedAt)}` : 'Verileri yenile'}
        title={refreshFailure || dataRefreshTitle(lastRefreshedAt)}
      >
        <Icons.Refresh size={18} aria-hidden="true" className={busy ? 'is-spinning' : ''} />
        <span className="topbar-tool-label data-refresh-label">
          {busy ? 'Yenileniyor…' : refreshFailure ? 'Yenileme başarısız' : labelParts
            ? <><span className="data-refresh-label-prefix">{`${labelParts.prefix} `}</span>{labelParts.time}</>
            : dataRefreshLabel(lastRefreshedAt)}
        </span>
      </button>
      <span
        className={`data-refresh-status${status ? ' is-visible' : ''}${outcome?.failure ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {status}
      </span>
    </span>
  );
}
