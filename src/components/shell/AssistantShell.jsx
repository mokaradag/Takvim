'use client';
import '../../app/styles/assistant.css';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { RotaAssistantLauncher, RotaAssistantPanel, useRotaAssistant } from '../../features/ai/assistant/RotaAssistant.jsx';
import { useCurrentUser, useTaskActions } from '../../state/hooks';
import { resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { welcomeFirstName } from './welcomeGreeting.js';

/**
 * Bilgin'in kabuktaki iki parçası: kenar çubuğundaki düğme ve içerik alanındaki
 * panel. Panel, `host` düğümüne taşınır; sayfa ile dok arasında geçerken aynı
 * düğümde kalır.
 */
export default function AssistantShell({ host, open, page, dockable, focusRequest, requestedDraft, onDraftTaken, onOpenChange, onPageChange, onOpenSettings, answerDetail = null }) {
  const assistant = useRotaAssistant({ open, page, dockable, focusRequest, requestedDraft, onDraftTaken, onOpenChange, onPageChange });
  // Kanıt kartındaki görev, mevcut görev açma sözleşmesiyle (kimlikle) açılır; olağan erişim kuralları orada uygulanır.
  const { openTask } = useTaskActions();
  // Karşılamadaki kişisel selam için yalnız ilk ad iletilir.
  const firstName = welcomeFirstName(resolveUserDisplayName(useCurrentUser(), { fallback: '' }));
  // Ayarlar'daki yanıt ayrıntısı denetleyiciye bildirilir (tercih kabuğun görünüm tercihlerindedir).
  useEffect(() => { assistant.controller.setAnswerDetail(answerDetail); }, [assistant.controller, answerDetail]);
  return <>
    <RotaAssistantLauncher assistant={assistant} />
    {host && createPortal(
      <RotaAssistantPanel assistant={assistant} onOpenSettings={onOpenSettings} openEvidenceTask={openTask} firstName={firstName} />,
      host
    )}
  </>;
}
