'use client';
import { createContext, useContext, useState } from 'react';
import { DATA_MODES } from '../../data/dataMode.js';

export const DataModeContext = createContext({
  dataMode: DATA_MODES.DEMO,
  async setDataMode() {}
});

export function useDataMode() {
  return useContext(DataModeContext);
}

export function useDataModeTransition(flushPendingChanges) {
  const { setDataMode } = useDataMode();
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState(null);

  const switchMode = async (mode) => {
    setSwitching(true);
    setSwitchError(null);
    try {
      const flushResult = await flushPendingChanges();
      if (!flushResult?.ok) {
        setSwitchError(flushResult?.error?.message || 'Değişiklikler kaydedilemedi.');
        return;
      }
      await setDataMode(mode);
    } catch {
      setSwitchError('Veri kipi değiştirilemedi. Yeniden deneyin.');
    } finally {
      setSwitching(false);
    }
  };
  return { switching, switchError, switchMode };
}
