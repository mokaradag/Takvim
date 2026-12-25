'use client';
import { useEffect, useState } from 'react';
import { fetchTaskActivities } from '../../../data/api/taskActivityClient.js';
import { useSessionContext } from '../../../state/hooks/index.js';
import { EMPTY_TASK_ACTIVITY_DATA as EMPTY, taskActivityQueryViewState } from './taskActivityQueryState.js';

const RELATIVE_PERIODS = new Set(['today', 'yesterday', 'week']);

/** Doğrulanmış oturum ve proje erişim özeti: yetki daraldığında önbelleği geçersiz kılar. */
export function activitySessionKey(session) {
  if (!session) return '';
  const access = Array.isArray(session.projectAccess)
    ? session.projectAccess.map((entry) => `${entry?.projectId ?? entry?.id ?? ''}:${entry?.accessLevel ?? entry?.level ?? ''}`).sort().join(',')
    : '';
  return `${session.dataMode || ''}|${session.user?.id ?? ''}|${session.user?.employeeNo ?? ''}|${access}`;
}

/** `loaded`: gösterilen sayı bu sorgunun yanıtıdır. Hatalı ya da gönderilmemiş sorguda sıfır "hareket yok" demek değildir. */
export function useTaskActivities(query, enabled, { todayKey = '' } = {}) {
  const session = useSessionContext();
  const actual = session?.dataMode === 'actual';
  const requestKey = JSON.stringify(query);
  const authKey = activitySessionKey(session);
  const dayKey = RELATIVE_PERIODS.has(query?.period) ? todayKey : '';
  const cacheKey = `${authKey}|${dayKey}|${requestKey}`;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: '', data: EMPTY, loading: false, error: null });
  useEffect(() => {
    if (!actual || !enabled) return undefined;
    let cancelled = false;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    setState((current) => ({ ...current, loading: true, error: null }));
    const timer = setTimeout(async () => {
      const result = await fetchTaskActivities(JSON.parse(requestKey), { signal: controller?.signal });
      if (!cancelled) setState({ key: cacheKey, data: result.ok ? result.value : EMPTY, loading: false, error: result.ok ? null : result.message });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [actual, enabled, cacheKey, requestKey, revision]);
  const view = taskActivityQueryViewState(state, cacheKey, actual);
  return {
    ...view,
    loading: actual && enabled && (state.loading || state.key !== cacheKey),
    loaded: actual && state.key === cacheKey && !state.loading && !state.error,
    actual,
    refresh: () => setRevision((value) => value + 1)
  };
}
