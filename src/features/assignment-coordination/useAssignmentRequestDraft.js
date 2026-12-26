'use client';
import { useCallback, useEffect, useMemo } from 'react';
import { organizationPath } from '../../domain/assignment/assignmentCoordination.js';

/** Boş talep taslağı. */
export const NO_ASSIGNMENT_REQUEST = { requested: [], note: '' };

/**
 * Görev düzenleyicisinin ATAMA TALEBİ taslağı.
 *
 * Taslak yalnızca arayüzdedir: talep edilen kişi hiçbir zaman `assigneeIds`
 * içine yazılmaz, bu yüzden iş yükü, Özet, Kanban, hatırlatma ve Outlook
 * onaylanmamış bir atamayı kabul edilmiş iş gibi görmez. Değeri pencerenin
 * sahibi tutar: görev oluşup talep gönderilemezse seçim kaybolmadan görev
 * penceresinde sürer.
 *
 * Doğrudan atama yetkisi burada YALNIZCA arayüz için kestirilir; sorumlu kapsam
 * denetimi her durumda sunucuda yeniden yapılır ve son sözü o söyler.
 */
export function useAssignmentRequestDraft({ assignmentScopeOnly, canManageAssignees, assigned, draft = NO_ASSIGNMENT_REQUEST, onChange }) {
  const { note } = draft;
  const requested = useMemo(() => {
    if (!draft.requested.length || !assigned?.length) return draft.requested;
    const direct = new Set(assigned.map(String));
    return draft.requested.filter((person) => !direct.has(String(person.sicil)));
  }, [assigned, draft.requested]);
  useEffect(() => {
    if (requested.length !== draft.requested.length) onChange?.({ requested, note: requested.length ? note : '' });
  }, [draft.requested.length, note, onChange, requested]);

  const canAssignDirectly = useCallback((person) => {
    if (!canManageAssignees) return false;
    if (!assignmentScopeOnly) return true;
    return assignmentScopeOnly.has(String(person?.sicil ?? ''));
  }, [assignmentScopeOnly, canManageAssignees]);

  const setNote = (value) => onChange({ requested, note: value });
  const requestAssignee = (person) => {
    if (!person || requested.some((item) => String(item.sicil) === String(person.sicil))) return;
    onChange({
      note,
      requested: [...requested, {
        sicil: String(person.sicil),
        name: person.name,
        organizationPath: organizationPath(person.organization || {})
      }]
    });
  };
  const cancelRequest = (sicil) => {
    const remaining = requested.filter((item) => String(item.sicil) !== String(sicil));
    onChange({ note: remaining.length ? note : '', requested: remaining });
  };

  const payload = useMemo(() => (requested.length ? {
    assigneeSicils: requested.map((person) => Number(person.sicil)),
    message: note.trim()
  } : null), [requested, note]);

  return {
    requested,
    note,
    setNote,
    canAssignDirectly,
    requestAssignee,
    cancelRequest,
    assignmentRequest: payload
  };
}
