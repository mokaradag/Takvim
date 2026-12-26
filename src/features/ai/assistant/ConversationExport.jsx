'use client';
import { useEffect, useRef, useState } from 'react';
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
    const finish = () => done.current();
    // Kapalı değer tabloları kâğıtta açılamaz; belgede açık yer alır.
    for (const details of sheet.current.querySelectorAll('details')) details.open = true;
    // Kaydedilen dosyanın adını tarayıcı sayfa başlığından alır.
    document.title = exportFileName(title);
    window.addEventListener('afterprint', finish);
    // Grafikler genişliklerini ilk karede ölçer; yazdırma ondan sonra açılır.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => window.print()); });
    return () => {
      cancelAnimationFrame(frame);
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
          <UserMessage content={question} contextTrimmed={contextTrimmed} />
          <div className="rota-assistant-answer">
            {answer.content && <AssistantMarkdown text={answer.content} evidence={evidence} rotaData={answer.rotaData} />}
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
  { id: 'pdf', Icon: Icons.Printer, title: 'PDF', detail: 'Yazdırma penceresinde “PDF olarak kaydet”i seçin; grafikler çizimiyle basılır' }
];

export function ConversationExport({ title, turns, busy = false }) {
  const triggerRef = useRef(null);
  const [anchor, setAnchor] = useState(null);
  const [failure, setFailure] = useState('');
  const [printing, setPrinting] = useState(null);
  if (!hasExportableAnswer(turns)) return null;
  const close = () => {
    setAnchor(null);
    setFailure('');
  };
  const produce = {
    word: () => downloadFile(conversationWordDocument({ title, turns }), `${exportFileName(title)}.docx`, DOCX_CONTENT_TYPE),
    pdf: () => setPrinting({ title, turns, exportedAt: new Date() })
  };
  const run = (id) => {
    try {
      produce[id]();
      close();
    } catch {
      setFailure('Belge hazırlanamadı. Yeniden deneyin ya da yanıtı kopyalayın.');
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
        <AnchoredPopover anchor={anchor} align="end" label="Konuşmayı dışa aktar" className="rota-assistant-export" onClose={close} restoreFocusRef={triggerRef}>
          {failure && <p className="rota-assistant-export-error" role="alert">{failure}</p>}
          {FORMATS.map(({ id, Icon, title: name, detail }) => (
            <button key={id} type="button" onClick={() => run(id)}>
              <Icon size={16} aria-hidden="true" />
              <span><strong>{name}</strong><small>{detail}</small></span>
            </button>
          ))}
          <p>{EXPORT_CAUTION}</p>
        </AnchoredPopover>
      )}
      {printing && <PrintedConversation {...printing} onDone={() => setPrinting(null)} />}
    </>
  );
}
