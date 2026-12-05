'use client';
import { useEffect, useRef, useState } from 'react';
import { Icons } from '../icons';
import { useDataLifecycle } from '../../state/hooks';
import { dataRefreshCompletedLabel, dataRefreshFailure, dataRefreshLabel, dataRefreshLabelParts, dataRefreshTitle } from './dataRefreshLabel.js';

// Kullanıcının başlattığı yenilemenin sonucu bu süre boyunca görünür kalır.
const COMPLETION_NOTICE_MS = 6000;

/*
 * Üst çubuk yenileme denetimi. Geniş görünümde etiket görünürdür: son başarılı
 * güncelleme zamanı yeni bir yenileme başlatmadan (dokunarak da) okunur ve
 * istek sürerken "Yenileniyor…" yazar. Dar görünümde düğme yalnız simgedir;
 * kullanıcı yenilemeyi başlattığında altında durağan bir durum balonu
 * belirir. İki gösterim de canlandırmaya bağlı değildir, bu yüzden "hareketi
 * azalt" açıkken de ilerleme ve sonuç görünür.
 */
export function DataRefreshControl() {
  const { dataStatus, loadError, lastRefreshedAt, reloadData } = useDataLifecycle();
  const [refreshing, setRefreshing] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const noticeTimer = useRef(null);
  const mounted = useRef(true);
  const busy = refreshing || dataStatus === 'loading';
  const refreshFailure = dataRefreshFailure({ localFailure: outcome?.failure, dataStatus, loadError });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(noticeTimer.current); };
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
  const status = refreshing ? 'Yenileniyor…'
    : outcome ? (outcome.failure || dataRefreshCompletedLabel(lastRefreshedAt)) : '';

  return (
    <span className="data-refresh">
      <button
        type="button"
        className={`data-refresh-control${refreshFailure ? ' is-error' : ''}`}
        onClick={refresh}
        disabled={busy}
        aria-busy={busy}
        title={refreshFailure || dataRefreshTitle(lastRefreshedAt)}
      >
        <Icons.Refresh size={18} aria-hidden="true" className={busy ? 'is-spinning' : ''} />
        <span className="topbar-tool-label data-refresh-label">
          {busy ? 'Yenileniyor…' : outcome?.failure ? 'Yenileme başarısız' : labelParts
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
