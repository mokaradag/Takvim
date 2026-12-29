'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnchoredPopover } from '../../../components/AnchoredPopover';
import { Icons } from '../../../components/icons';
import { PeopleDirectoryProvider } from '../../../components/PeopleDirectoryContext.jsx';
import { downloadFile } from '../../../lib/downloadFile.js';
import { DOCX_CONTENT_TYPE } from '../../../lib/docx/wordDocument.js';
import { AssistantMarkdown } from './AssistantMarkdown.jsx';
import { UserMessage } from './AssistantThread.jsx';
import { SourceList } from './EvidenceSource.jsx';
import { conversationWordDocument, documentLine, documentTitle, exportedTurns, exportFileName, EXPORT_CAUTION, EXPORT_PENDING, hasExportableAnswer, settledTurns } from './konusmaBelgesi.js';

/**
 * Konuşmayı dışa aktarma: Word dosyası tarayıcıda yazılır, PDF tarayıcının yazdırma penceresinden kaydedilir. İkisi de
 * yalnızca ekrandaki konuşmayı kullanır; sunucuya ya da modele istek gitmez. Yanıt hazırlanırken de çalışır: belge,
 * düğmeye basıldığı andaki tamamlanmış turlardan kurulur ve sürerken gelen yanıt onu değiştirmez.
 */

/**
 * Yazdırılan kopya: yanıtlar ekrandaki bileşenlerle ve açık temayla çizilir; yazdırma bitince kaldırılır. Kişiler baş
 * harfleriyle basılır: fotoğrafın yazdırma açılmadan yüklenmesi beklenmez.
 */
function PrintedConversation({ title, turns, pending, exportedAt, onDone }) {
  const sheet = useRef(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    const previous = document.title;
    const page = sheet.current;
    const prepare = () => {
      page.removeAttribute('aria-hidden');
      page.removeAttribute('inert');
    };
    const finish = () => {
      page.setAttribute('aria-hidden', 'true');
      page.setAttribute('inert', '');
      done.current();
    };
    window.addEventListener('beforeprint', prepare);
    // Kapalı değer tabloları kâğıtta açılamaz; belgede açık yer alır.
    for (const details of sheet.current.querySelectorAll('details')) details.open = true;
    // Kaydedilen dosyanın adını tarayıcı sayfa başlığından alır.
    document.title = exportFileName(title);
    window.addEventListener('afterprint', finish);
    // Grafikler genişliklerini ilk karede ölçer; yazdırma ondan sonra açılır.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => window.print()); });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('beforeprint', prepare);
      window.removeEventListener('afterprint', finish);
      document.title = previous;
    };
  }, [title]);
  return createPortal(
    <PeopleDirectoryProvider people={null}>
      <div ref={sheet} className="conversation-print theme-light" aria-hidden="true" inert="">
        <h1>{documentTitle(title, turns)}</h1>
        <p className="conversation-print-meta">{documentLine(exportedAt)}<br />{EXPORT_CAUTION}{pending && <><br />{EXPORT_PENDING}</>}</p>
        {exportedTurns(turns).map(({ key, question, contextTrimmed, answer, evidence, basis, notes }) => (
          <section key={key} className="rota-assistant-turn">
            <UserMessage printing content={question} contextTrimmed={contextTrimmed} />
            <div className="rota-assistant-answer">
              {answer.content && <AssistantMarkdown printing text={answer.content} evidence={evidence} rotaData={answer.rotaData} />}
              {notes.map((note) => <p key={note} className="rota-assistant-partial-note">{note}</p>)}
              {basis && <p className="conversation-print-meta">{basis}</p>}
              {evidence.length > 0 && <SourceList evidence={evidence} />}
            </div>
          </section>
        ))}
      </div>
    </PeopleDirectoryProvider>,
    document.body
  );
}

const FORMATS = [
  { id: 'word', Icon: Icons.FileText, title: 'Word belgesi', detail: 'Düzenlenebilir .docx; grafikler veri tablosu olarak yazılır' },
  { id: 'pdf', Icon: Icons.Printer, title: 'PDF', detail: 'Grafikler çizimiyle, tablolar varsayılan görünümüyle basılır. “PDF olarak kaydet”i seçin.' }
];

/** Kesinleşmiş turlar aynı sırada duruyor mu? Sona eklenen tur ve süresi dolan kart hazırlanan belgeyi değiştirmez. */
function continues(previous, turns) {
  const sameExcept = (a, b, key) => Object.keys(a).every(k => k === key || a[k] === b[k])
    && Object.keys(b).every(k => k === key || a[k] === b[k]);
  return previous === turns || (previous.length <= turns.length && previous.every((turn, i) => {
    const next = turns[i];
    return turn === next || (turn.answer?.evidenceCards && next.answer && !next.answer.evidenceCards
      && sameExcept(turn, next, 'answer') && sameExcept(turn.answer, next.answer, 'evidenceCards'));
  }));
}

/** @param {boolean} [props.reconciling] son yanıtın sonucu sunucudan kontrol ediliyor */
export function ConversationExport({ title, turns, reconciling = false }) {
  const triggerRef = useRef(null);
  const [anchor, setAnchor] = useState(null);
  const [failure, setFailure] = useState('');
  const [printing, setPrinting] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const settled = useMemo(() => settledTurns(turns, reconciling), [turns, reconciling]);
  const pending = settled.length < turns.length;
  const owner = useRef(null);
  useLayoutEffect(() => () => { owner.current = null; }, []);
  useLayoutEffect(() => {
    const current = owner.current;
    if (current?.title === title && continues(current.turns, settled)) {
      if (!current.working && !printing) current.turns = settled;
      return;
    }
    owner.current = { turns: settled, title };
    setPreparing(false);
    setPrinting(null);
    setAnchor(null);
    setFailure('');
  }, [settled, title, printing]);
  if (!hasExportableAnswer(settled)) return null;
  const close = () => {
    setAnchor(null);
    setFailure('');
  };
  const run = async (format) => {
    const current = owner.current;
    if (!current || current.working) return;
    current.turns = settled;
    current.working = true;
    const snapshot = { title, turns: settled, pending, exportedAt: new Date() };
    try {
      if (format === 'word') {
        const large = settled.length > 5 || settled.some(({ answer }) => answer.content?.length > 8000);
        const resume = async () => {
          if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
          else await new Promise((resolve) => requestAnimationFrame(resolve));
          if (owner.current !== current) throw new Error('Konuşma değişti.');
        };
        if (large) setPreparing(true);
        const bytes = large ? await conversationWordDocument(snapshot, resume) : conversationWordDocument(snapshot);
        if (owner.current !== current) return;
        downloadFile(bytes, `${exportFileName(title)}.docx`, DOCX_CONTENT_TYPE);
      } else setPrinting(snapshot);
      close();
    } catch (error) {
      if (owner.current === current) setFailure(error.code === 'ZIP_ARCHIVE_TOO_LARGE'
        ? 'Konuşma Word belgesinin güvenli boyut sınırını aşıyor. Yanıtları ayrı ayrı kopyalayabilirsiniz.'
        : 'Belge hazırlanamadı. Yeniden deneyin ya da yanıtı kopyalayın.');
    } finally {
      current.working = false;
      if (owner.current === current) setPreparing(false);
    }
  };
  return (
    <>
      <button ref={triggerRef} type="button" className="icon-btn" aria-label="Konuşmayı dışa aktar" title="Konuşmayı dışa aktar" aria-haspopup="dialog" aria-expanded={Boolean(anchor)}
        onClick={() => (anchor ? close() : setAnchor(triggerRef.current))}>
        <Icons.Download size={16} aria-hidden="true" />
      </button>
      {anchor && (
        <AnchoredPopover dismissOnSuspend anchor={anchor} align="end" label="Konuşmayı dışa aktar" className="rota-assistant-export" onClose={close} restoreFocusRef={triggerRef}>
          {preparing && <p role="status">Word belgesi hazırlanıyor…</p>}
          {failure && <p className="rota-assistant-export-error" role="alert">{failure}</p>}
          {FORMATS.map(({ id, Icon, title: name, detail }) => (
            <button key={id} type="button" disabled={preparing} onClick={() => run(id)}>
              <Icon size={16} aria-hidden="true" />
              <span><strong>{name}</strong><small>{detail}</small></span>
            </button>
          ))}
          {pending && <p>Son yanıt henüz tamamlanmadı. Belgeye tamamlanan yanıtlar girer; son soru ve yanıtı yer almaz.</p>}
          <p>{EXPORT_CAUTION}</p>
        </AnchoredPopover>
      )}
      {printing && <PrintedConversation key={printing.exportedAt.getTime()} {...printing} onDone={() => setPrinting(null)} />}
    </>
  );
}
