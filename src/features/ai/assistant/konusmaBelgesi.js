import { conversationTitleFrom } from '../../../domain/ai/assistantContract.js';
import { ANSWER_CHART_FENCE, answerChartRows, parseAnswerChart } from '../../../domain/ai/answerChart.js';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { buildWordDocument, buildWordTurns } from '../../../lib/docx/wordDocument.js';
import { safeExportName } from '../../../lib/exportProjectData.js';
import { hasTopHeading, isNoteParagraph, parseAssistantMarkdown } from './assistantMarkdown.js';
import { answerBasis, evidenceKindLabel, evidenceNotes, evidenceTime, evidenceValue, isHeadingQuestion, shownFinishNote, UNANSWERED_NOTICE } from './assistantPresentation.js';

/**
 * Konuşmanın belgesi. Yalnızca kullanıcının ekranında duran ileti, yanıt ve kaynak künyeleri kullanılır: yeni veri
 * okunmaz, modele ya da sunucuya istek gitmez, belge saklanmaz. Kanıt kartlarının ayrıntısı belgeye girmez.
 */

export const EXPORT_CAUTION = 'Yanıtlar, hazırlandıkları andaki görüntüleme yetkisine göre verilmiştir. Paylaşmadan önce alıcının bu bilgileri görmeye yetkili olduğundan emin olun.';
/** Yanıt sürerken alınan belge, içinde ne olmadığını kendisi söyler. */
export const EXPORT_PENDING = 'Belge alınırken son yanıt henüz tamamlanmamıştı; o soru ve yanıtı bu belgede yer almaz.';

const RUNNING = new Set(['waiting', 'streaming']);
const PARTIAL = new Set(['stopped', 'interrupted', 'failed']);

function answerNotes({ status, error, content, finishReason }) {
  const failure = status === 'unanswered' ? UNANSWERED_NOTICE : error;
  return [
    failure ? `${failure.title}.` : null,
    content && PARTIAL.has(status) ? 'Yanıtın bu bölümü tamamlanmadı.' : null,
    status === 'complete' ? shownFinishNote(finishReason) : null
  ].filter(Boolean);
}

/**
 * Sonucu kesinleşmiş turlar. Hazırlanmakta olan ya da tamamlanmadan sunucudan kontrol edilen (`reconciling`) son yanıt,
 * sorusuyla birlikte dışarıda kalır: yarım metin belgeye tamamlanmış gibi giremez.
 */
export const settledTurns = (turns, reconciling = false) => turns.filter(({ answer }, index) => answer && !RUNNING.has(answer.status)
  && !(reconciling && answer.status !== 'complete' && index === turns.length - 1));

/** Belgeye giren turlar; yanıtsız kalan soru nedeniyle birlikte yazılır. */
export function exportedTurns(turns) {
  return settledTurns(turns).map(({ key, user, answer, contextTrimmed }) => {
    const evidence = (answer.status === 'complete' && answer.evidence) || [];
    return { key, question: user.content, contextTrimmed, answer, evidence, basis: answerBasis(answer, evidence), notes: answerNotes(answer) };
  });
}

export const hasExportableAnswer = (turns) => exportedTurns(turns).some(({ answer }) => answer.content);

/** Konuşmanın adı çoğu zaman ilk sorunun başıdır; soru hemen altında başlık olacaksa yinelenmez. */
export function documentTitle(title, turns) {
  const question = exportedTurns(turns)[0]?.question;
  return question && (question.startsWith(title) || conversationTitleFrom(question) === title) ? 'Bilgin konuşması' : title;
}

export const documentLine = (exportedAt) => `MERGEN Rota · Bilgin · ${evidenceTime(exportedAt)}`;

/** `Bilgin_Geciken_islerim`: iki biçimin de dosya adı. */
export const exportFileName = (title) => `Bilgin_${safeExportName(title)}`;

/* ── Word blokları ─────────────────────────────────────────────── */

const text = (value) => ({ type: 'text', value });
const line = (value, style) => ({ type: 'paragraph', style, children: [text(value)] });
const cells = (row) => row.map((value) => [text(value)]);

function inlineNode(node, evidenceIds) {
  if (node.type === 'cite') {
    return evidenceIds.has(node.id) ? { type: 'sup', children: [text(`[${evidenceOrdinal(node.id)}]`)] } : text(`【${node.id}】`);
  }
  if (!node.children) return node;
  const children = node.children.map((child) => inlineNode(child, evidenceIds));
  return { ...node, children: node.image ? [text('Görsel: '), ...children] : children };
}

/** Grafik ekrandaki kuralla girer (kanıtı yanıtta yoksa hiç yazılmaz) ve verisinin tablosu olur. */
function chartBlocks(block, evidenceIds) {
  const spec = parseAnswerChart(block.text);
  if (!spec?.evidence.every((id) => evidenceIds.has(id))) return [];
  const { title, header, rows } = answerChartRows(spec);
  const width = rows[0].length;
  return [
    { type: 'paragraph', children: [{ type: 'strong', children: [text(title)] }, ...spec.evidence.map((id) => ({ type: 'sup', children: [text(`[${evidenceOrdinal(id)}]`)] }))] },
    { type: 'table', header: header && cells(header), rows: rows.map(cells), align: Array.from({ length: width }, (_, index) => (index && spec.type !== 'gantt' && header ? 'right' : null)) }
  ];
}

const BLOCKS = new Map(Object.entries({
  paragraph: (block, ids) => ({ ...block, style: isNoteParagraph(block) ? 'Not' : undefined, children: block.children.map((node) => inlineNode(node, ids)) }),
  heading: (block, ids, offset) => ({ ...block, level: Math.max(2, block.level + offset), children: block.children.map((node) => inlineNode(node, ids)) }),
  quote: (block, ids, offset) => {
    const children = wordBlocks(block.children, ids, offset);
    if (block.tone) children.unshift(line(({ warning: 'Uyarı', success: 'Başarı', info: 'Bilgi' })[block.tone], 'Not'));
    return { ...block, children };
  },
  list: (block, ids, offset) => ({ ...block, items: block.items.map((item) => wordBlocks(item, ids, offset)) }),
  table: (block, ids) => {
    const row = (columns) => columns.map((nodes) => nodes.map((node) => inlineNode(node, ids)));
    return { ...block, header: row(block.header), rows: block.rows.map(row) };
  }
}));

function wordBlocks(blocks, evidenceIds, offset = Number(hasTopHeading(blocks))) {
  const converted = blocks.flatMap((block) => {
    if (block.type === 'code' && block.language === ANSWER_CHART_FENCE) return chartBlocks(block, evidenceIds);
    const convert = BLOCKS.get(block.type);
    return convert ? convert(block, evidenceIds, offset) : block;
  });
  // Tablonun başlığı, ölçütü ya da giriş cümlesi önceki sayfada kalmaz.
  return converted.map((block, index) => (block.type === 'paragraph' && converted[index + 1]?.type === 'table' ? { ...block, keepNext: true } : block));
}

function sourceLine(item) {
  const facts = [evidenceKindLabel(item.kind), evidenceTime(item.generatedAt), ...evidenceNotes(item), ...(item.highlights || []).map(({ label, value }) => `${label}: ${evidenceValue(value, label, item.kind)}`)].filter(Boolean).join(' · ');
  return line(`[${evidenceOrdinal(item.id)}] ${item.label} — ${facts}`, 'Kaynak');
}

function turnBlocks({ question, contextTrimmed, answer, evidence, basis, notes }) {
  const heading = isHeadingQuestion(question);
  const evidenceIds = new Set(evidence.map((item) => item.id));
  return [
    heading ? { type: 'heading', level: 1, children: [text(question)] } : line(question, 'Soru'),
    ...(contextTrimmed ? [{ ...line('Konuşma uzun olduğu için en eski iletiler bu yanıtın bağlamına alınmadı.', 'Not'), keepNext: true }] : []),
    ...(answer.content ? wordBlocks(parseAssistantMarkdown(answer.content, { rotaData: answer.rotaData === true }), evidenceIds) : []),
    ...notes.map((note) => line(note, 'Not')),
    ...(basis ? [{ ...line(basis, 'Kaynak'), keepNext: evidence.length > 0 }] : []),
    ...evidence.map(sourceLine)
  ];
}

/** Konuşma → `.docx` baytları. */
export function conversationWordDocument({ title, turns, pending = false, exportedAt = new Date() }, resume = null) {
  const blocks = [
    line(documentTitle(title, turns), 'Title'),
    line(documentLine(exportedAt), 'Kaynak'),
    line(EXPORT_CAUTION, 'Kaynak'),
    ...(pending ? [line(EXPORT_PENDING, 'Kaynak')] : [])
  ];
  const options = { title, creator: 'MERGEN Rota · Bilgin', createdAt: exportedAt };
  function* sections() {
    yield blocks;
    for (const turn of exportedTurns(turns)) yield turnBlocks(turn);
  }
  if (resume) return buildWordTurns(sections(), options, resume);
  return buildWordDocument([...sections()].flat(), options);
}
