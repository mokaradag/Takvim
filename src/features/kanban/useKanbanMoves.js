'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppState } from '../../state/AppStateProvider';
import { useTaskActions } from '../../state/hooks';
import { resolveTaskMutationAccess } from '../../state/projectWritePolicy.js';
import { BOARD_STAGES, boardStatus } from './kanbanStages.js';

const titleOf = (status) => BOARD_STAGES.find((stage) => stage.status === status).title;

/**
 * Panodaki durum değişikliği: sürükleyip bırakma ve kart menüsü aynı yoldan geçer.
 *
 * Yetki kararı görev penceresinin kullandığı ilkedendir ve sunucu ayrıca
 * doğrular. Gerçekleşen tarihi silecek değişikliğin onayını görev kaydı sorar.
 *
 * @param {(task: object, stage: object, result?: { moved: boolean }) => string|null} [options.explain]
 *   bırakılan işin neden başka bir sütunda durduğunu ya da aşılan sınırı yazar
 */
export function useKanbanMoves({ explain, shown } = {}) {
  const state = useAppState();
  const { updateTask } = useTaskActions();
  const latest = useRef(state);
  latest.current = { state, shown, explain };
  const [notice, setNotice] = useState(null);
  // Kartın yeni yeri gözle görülür; ekran okuyucuya sonucu bu metin söyler.
  const [said, setSaid] = useState('');
  const [flashId, setFlashId] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const flashTimer = useRef(null);
  // Görev → son yazma. Başka kartın eylemi ya da yazmasız bir bırakma bekleyen sonucu düşürmez.
  const writes = useRef(new Map());
  useEffect(() => {
    const pending = writes.current;
    return () => { pending.clear(); clearTimeout(flashTimer.current); };
  }, []);
  /** Eşzamanlı kayıtlardan birinin hatası, ötekinin sonucuyla silinmez. */
  const report = (text, failed = false) => setNotice((shownNotice) => (shownNotice?.failed && shownNotice.text !== text
    ? { text: `${shownNotice.text} ${text}`, failed: true } : { text, failed }));

  /** Durum değişikliğini engelleyen neden; engel yoksa `null`. */
  const blockOf = useCallback((task, status = 'in_progress') => {
    const access = resolveTaskMutationAccess(latest.current.state, task.id, { status });
    return access.ok ? null : access.message;
  }, []);

  const move = async (task, stage) => {
    if (!latest.current.shown.includes(task)) {
      setNotice({ text: 'Görev değişti. Güncel karttan yeniden seçin.', failed: true });
      return;
    }
    if (boardStatus(task) === stage.status) {
      const text = explain?.(task, stage, { moved: false });
      if (text) setNotice({ text });
      return;
    }
    const block = blockOf(task, stage.status);
    if (block) { setNotice({ text: block, failed: true }); return; }
    setNotice(null);
    setSaid('');
    const write = {};
    writes.current.set(task.id, write);
    const result = await updateTask(task.id, { status: stage.status });
    if (writes.current.get(task.id) !== write) return;
    writes.current.delete(task.id);
    if (result?.error?.code === 'DATABASE_UNAVAILABLE') {
      report('Kayıt sonucu doğrulanamadı. Verileri yenileyin.', true);
      return;
    }
    if (result?.ok === false) {
      if (!result.cancelled) report(result.error?.message || 'Görevin durumu değiştirilemedi.', true);
      return;
    }
    const saved = result?.value?.taskUpserts?.find((item) => item.id === task.id);
    if (!saved && result?.value != null) {
      report('Kayıt sonucu doğrulanamadı. Verileri yenileyin.', true);
      return;
    }
    if (!saved || boardStatus(saved) !== stage.status) {
      const record = saved || latest.current.state.tasks.find((item) => item.id === task.id);
      if (!record) return;
      const status = boardStatus(record);
      if (status !== boardStatus(task)) {
        report(`“${record.task}” için kayıtlı durum: ${titleOf(status)}.`);
        return;
      }
      report(`“${task.task}” için durum değişmedi: ${titleOf(status)}.`);
      return;
    }
    const text = latest.current.explain?.(saved, stage);
    if (text) report(text);
    else setSaid(`“${task.task}” ${titleOf(boardStatus(saved))} durumuna alındı.`);
    setFlashId(task.id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 900);
  };

  return { notice, said, dismiss: () => setNotice(null), refuse: (text) => setNotice({ text, failed: true }), flashId, blockOf, move, drag, setDrag, over, setOver };
}
