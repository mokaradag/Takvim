'use client';
import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnchoredPopover } from '../../../components/AnchoredPopover';
import { Icons } from '../../../components/icons';
import { downloadFile } from '../../../lib/downloadFile.js';
import { DOCX_CONTENT_TYPE } from '../../../lib/docx/wordDocument.js';
import { AssistantMarkdown } from './AssistantMarkdown.jsx';
import { SourceList, UserMessage } from './AssistantThread.jsx';
import { conversationWordDocument, documentLine, documentTitle, exportedTurns, exportFileName, EXPORT_CAUTION, hasExportableAnswer } from './konusmaBelgesi.js';

/**
 * Konuşmayı dışa aktarma: Word dosyası tarayıcıda yazılır, PDF tarayıcının yazdırma penceresinden kaydedilir. İkisi de
 * yalnızca ekrandaki konuşmayı kullanır; sunucuya ya da modele istek gitmez.
 */

/** Yazdırılan kopya: yanıtlar ekrandaki bileşenlerle ve açık temayla çizilir; yazdırma bitince kaldırılır. */
function PrintedConversation({ title, turns, exportedAt, onDone }) {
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
    <div ref={sheet} className="conversation-print theme-light" aria-hidden="true" inert="">
      <h1>{documentTitle(title, turns)}</h1>
      <p className="conversation-print-meta">{documentLine(exportedAt)}<br />{EXPORT_CAUTION}</p>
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
    </div>,
    document.body
  );
}

const FORMATS = [
  { id: 'word', Icon: Icons.FileText, title: 'Word belgesi', detail: 'Düzenlenebilir .docx; grafikler veri tablosu olarak yazılır' },
  { id: 'pdf', Icon: Icons.Printer, title: 'PDF', detail: 'Grafikler çizimiyle, tablolar varsayılan görünümüyle basılır. “PDF olarak kaydet”i seçin.' }
];

// Süresi dolan kart belgeye girmez. Diğer bütün alanlar ve tur sırası aynı kalmalıdır.
function sameExport(previous, turns) {
  const sameExcept = (a, b, key) => Object.keys(a).every(k => k === key || a[k] === b[k])
    && Object.keys(b).every(k => k === key || a[k] === b[k]);
  return previous === turns || (previous.length === turns.length && previous.every((turn, i) => {
    const next = turns[i];
    return turn === next || (turn.answer?.evidenceCards && next.answer && !next.answer.evidenceCards
      && sameExcept(turn, next, 'answer') && sameExcept(turn.answer, next.answer, 'evidenceCards'));
  }));
}

export function ConversationExport({ title, turns, busy = false }) {
  const triggerRef = useRef(null);
  const [anchor, setAnchor] = useState(null);
  const [failure, setFailure] = useState('');
  const [printing, setPrinting] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const owner = useRef(null);
  useLayoutEffect(() => () => { owner.current = null; }, []);
  useLayoutEffect(() => {
    const prior = owner.current;
    if (prior && prior.busy === busy && prior.title === title && sameExport(prior.turns, turns)) return;
    owner.current = { turns, busy, title };
    setPreparing(false);
    setPrinting(null);
    setAnchor(null);
    setFailure('');
  }, [turns, busy, title]);
  if (!hasExportableAnswer(turns)) return null;
  const close = () => {
    setAnchor(null);
    setFailure('');
  };
  const run = async (format) => {
    const current = owner.current;
    if (!current || current.working || busy) return;
    current.working = true;
    try {
      if (format === 'word') {
        const large = turns.length > 5 || turns.some(({ answer }) => answer?.content?.length > 8000);
        const resume = async () => {
          if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
          else await new Promise((resolve) => requestAnimationFrame(resolve));
          if (owner.current !== current) throw new Error('Konuşma değişti.');
        };
        if (large) setPreparing(true);
        const bytes = large ? await conversationWordDocument({ title, turns }, resume) : conversationWordDocument({ title, turns });
        if (owner.current !== current) return;
        downloadFile(bytes, `${exportFileName(title)}.docx`, DOCX_CONTENT_TYPE);
      } else setPrinting({ title, turns, exportedAt: new Date() });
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
  const label = busy ? 'Yanıt tamamlanınca dışa aktarabilirsiniz' : 'Konuşmayı dışa aktar';
  return (
    <>
      <button ref={triggerRef} type="button" className="icon-btn" disabled={busy} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={Boolean(anchor) && !busy}
        onClick={() => (anchor ? close() : setAnchor(triggerRef.current))}>
        <Icons.Download size={16} aria-hidden="true" />
      </button>
      {anchor && !busy && (
        <AnchoredPopover dismissOnSuspend anchor={anchor} align="end" label="Konuşmayı dışa aktar" className="rota-assistant-export" onClose={close} restoreFocusRef={triggerRef}>
          {preparing && <p role="status">Word belgesi hazırlanıyor…</p>}
          {failure && <p className="rota-assistant-export-error" role="alert">{failure}</p>}
          {FORMATS.map(({ id, Icon, title: name, detail }) => (
            <button key={id} type="button" disabled={preparing} onClick={() => run(id)}>
              <Icon size={16} aria-hidden="true" />
              <span><strong>{name}</strong><small>{detail}</small></span>
            </button>
          ))}
          <p>{EXPORT_CAUTION}</p>
        </AnchoredPopover>
      )}
      {printing && !busy && printing.title === title && sameExport(printing.turns, turns) && <PrintedConversation {...printing} onDone={() => setPrinting(null)} />}
    </>
  );
}
