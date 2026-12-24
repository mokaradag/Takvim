/**
 * Yapılandır aşamasını tarayıcı benzeri ortamda kurar: belge önizlemesi ile ayar paneli, Stüdyo'daki gibi aynı rapor
 * planını paylaşır. Yapılandırma ve açık sekme düzenekte tutulur; sunucuya istek yapılmaz.
 */
import React from 'react';
import { click, mountDom } from './clientDomHarness.mjs';

const { StudioConfigure } = await import('../../src/features/ai/reports/executive/StudioConfigure.jsx');
const { StudioDraft } = await import('../../src/features/ai/reports/executive/StudioDraft.jsx');
const { studioReportPlan } = await import('../../src/features/ai/reports/executive/studioPlan.js');

function ConfigureStage({ initialConfig, options, now, sources = null, placementSession = null, loadingDraft = false, busy = false, workshop = false }) {
  const [config, setConfig] = React.useState(initialConfig);
  const [panel, setPanel] = React.useState(null);
  const report = studioReportPlan({ config, options, sources, sourcesEditable: Boolean(sources), placementSession, now });
  return React.createElement(StudioDraft, {
    report, workshop, loading: loadingDraft, scopeMissing: !config.istek.kapsam?.kimlikler?.length,
    onOpen: (tab, target = null) => setPanel({ tab, target })
  }, React.createElement(StudioConfigure, {
    report, options, config, onChange: setConfig, panel, onPanel: setPanel, workshop, busy, now, sources, placementSession, loadingDraft,
    onSourcesChange: sources ? () => {} : null
  }));
}

export const mountConfigureStage = (props) => mountDom(ConfigureStage, props);

/** Ayar sekmesini açar ve görünen grubu döndürür. */
export function openConfigureTab(host, tab) {
  click(host.querySelector(`#ers-ctab-${tab}`));
  return host.querySelector(`#ers-cpanel-${tab}`);
}
