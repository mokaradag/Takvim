'use client';
import '../../app/styles/assistant.css';
import '../../app/styles/voice-input.css';
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { RotaAssistantLauncher, RotaAssistantPanel, useRotaAssistant } from '../../features/ai/assistant/RotaAssistant.jsx';
import { TodayKeyContext, useTodayKey } from '../../hooks/useTodayKey.js';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { parseDate } from '../../scheduling/dates/index.js';
import { useAppState } from '../../state/AppStateProvider';
import { useTaskActions } from '../../state/hooks';
import { resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { welcomeFirstName } from './welcomeGreeting.js';

/**
 * Bilgin'in kabuktaki iki parçası: kenar çubuğundaki düğme ve içerik alanındaki
 * panel. Panel, `host` düğümüne taşınır; sayfa ile dok arasında geçerken aynı
 * düğümde kalır.
 */
export default function AssistantShell({ onLoaded, host, open, page, dockable, focusRequest, requestedDraft, onDraftTaken, onOpenChange, onPageChange, onOpenSettings, answerDetail = null, tweaks = null, homeFocus = 'auto' }) {
  useEffect(() => { onLoaded?.(true); return () => onLoaded?.(false); }, [onLoaded]);
  const assistant = useRotaAssistant({ open, page, dockable, focusRequest, requestedDraft, onDraftTaken, onOpenChange, onPageChange });
  // Kanıt kartındaki görev, mevcut görev açma sözleşmesiyle (kimlikle) açılır; olağan erişim kuralları orada uygulanır.
  const { openTask } = useTaskActions();
  // Karşılamadaki kişisel selam için yalnız ilk ad iletilir.
  const { tasks, people, projects, currentUser, isExecutive, assignmentScopeSicils, managementLevels, unloadedTasks } = useAppState();
  const firstName = welcomeFirstName(resolveUserDisplayName(currentUser, { fallback: '' }));
  // Sorunun yanındaki fotoğraf, kenar çubuğundaki kullanıcı bloğuyla aynı kimliktendir.
  const askerName = resolveUserDisplayName(currentUser);
  const askerNo = currentUser?.employeeNo || currentUser?.sicil || null;
  const asker = useMemo(() => ({ name: askerName, employeeNo: askerNo }), [askerName, askerNo]);
  // Karşılamadaki taş, tarayıcıda zaten yüklü olan yetkili kayıtları özetler; seçili projeden bağımsızdır ve istek atmaz.
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const workspace = useMemo(() => ({
    tasks, people, projects, currentUser, isExecutive, assignmentScopeSicils, managementLevels, homeFocus, today: parseDate(todayKey),
    missingProjects: new Set((unloadedTasks?.projects ?? []).filter((item) => item.count > 0).map((item) => String(item.projectId)))
  }), [tasks, people, projects, currentUser, isExecutive, assignmentScopeSicils, managementLevels, homeFocus, todayKey, unloadedTasks]);
  // Ayarlar'daki yanıt ayrıntısı denetleyiciye bildirilir (tercih kabuğun görünüm tercihlerindedir).
  useEffect(() => { assistant.controller.setAnswerDetail(answerDetail); }, [assistant.controller, answerDetail]);
  return <>
    <RotaAssistantLauncher assistant={assistant} />
    {host && createPortal(
      <TodayKeyContext.Provider value={todayKey}>
        <RotaAssistantPanel assistant={assistant} onOpenSettings={onOpenSettings} openEvidenceTask={openTask} firstName={firstName} asker={asker} workspace={workspace} tweaks={tweaks} />
      </TodayKeyContext.Provider>,
      host
    )}
  </>;
}
