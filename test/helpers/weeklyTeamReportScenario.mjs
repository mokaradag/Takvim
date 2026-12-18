/**
 * Bilgin 4I-E3A — 50 görevli haftalık ekip raporu kıyas senaryosu (yalnızca sentetik veri).
 *
 * Gerçeklik cetveli (`test/fixtures/weekly-team-report/haftalik-ekip-cetveli.json`) model koşusundan önce hazırlanır ve
 * modelin istemine hiçbir zaman konmaz. Bu yardımcı cetvelden:
 *   - Rota veri katmanının bellek içi SQL ikizine tohum satırları (kişiler, yönetici kapsamı, projeler, görevler,
 *     sorumlular, bağımlılıklar ve dönem içi denetim kayıtları) ile negatif kontrolleri,
 *   - Haiku ile üretilip depoya metin olarak konan belge içeriklerinden belirlenimci DOCX, metin PDF ve XLSX baytlarını,
 *   - Stüdyo yapılandırmasını ve kaynak yerleşimini,
 *   - gerçek ya da belirlenimci bir taslağın cetvele göre ölçümünü (kapsama, izlenebilirlik, negatif iz, kelimesi
 *     kelimesine başlık aktarımı) üretir.
 * Ölçüm yalnızca yapısal göndergelere (E#/B# atıfları ve kanıt kimlikleri) dayanır; Türkçe anlam için düzenli ifade
 * ya da anahtar sözcük eşlemesi yapılmaz.
 */
import fs from 'node:fs';
import { evidenceOf } from './reportComponentScenario.mjs';
import { REPORT_DRAFT_CLAIM_CLASSES } from '../../src/domain/ai/report/reportDraft.js';
import { normalizeReportSourceNote } from '../../src/domain/ai/report/reportSources.js';
import { minimalDocx, minimalPdf, minimalXlsx, toUnicodeFont } from './reportSourceFixtures.mjs';

const FIXTURE_DIR = new URL('../fixtures/weekly-team-report/', import.meta.url);

/** Gerçeklik cetveli (dondurulmuş kopya). */
export const WEEKLY_TEAM_LEDGER = deepFreeze(JSON.parse(fs.readFileSync(new URL('haftalik-ekip-cetveli.json', FIXTURE_DIR), 'utf8')));

/** Haiku ile üretilen belge metinleri ve üretim kaydı (dondurulmuş kopya); dosya yoksa `null`. */
export function loadWeeklyTeamDocumentTexts() {
  const url = new URL('belge-metinleri.json', FIXTURE_DIR);
  return fs.existsSync(url) ? deepFreeze(JSON.parse(fs.readFileSync(url, 'utf8'))) : null;
}

export const WEEKLY_TEAM_NOW = new Date(WEEKLY_TEAM_LEDGER.donem.veri_ani);
export const WEEKLY_TEAM_LEADER = WEEKLY_TEAM_LEDGER.ekip.lider.sicil;
const CALENDAR_ID = '72000000-0000-4000-8000-000000000001';

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const iso = (day, time = '07:00:00') => `${day}T${time}.000Z`;
const projectOf = (ledger, code) => ledger.is_akislari.find((stream) => stream.kod === code)?.proje_kimligi
  ?? (code === 'ARSIV' ? ledger.kapali_proje.proje_kimligi : null);

/**
 * Cetvelden SQL ikizi başlangıç durumu. `negatifler: false` yalnızca 50 yetkili görevi tohumlar (taban çizgisi
 * karşılaştırması için); varsayılan olarak bütün negatif kontroller de tohumlanır.
 */
export function weeklyTeamReportSeed({ ledger = WEEKLY_TEAM_LEDGER, negatifler = true } = {}) {
  const { ekip } = ledger;
  const people = [
    { Sicil: ekip.lider.sicil, DisplayName: ekip.lider.ad, Username: 'lider', Team: ekip.ad, Directorate: 'Sentetik Teknoloji Direktörlüğü', Department: 'Bilgi Teknolojileri Müdürlüğü', Unit: ekip.birim },
    { Sicil: ekip.ust_yonetici.sicil, DisplayName: ekip.ust_yonetici.ad, Username: 'ustyonetici', Team: 'Yönetim', Directorate: 'Sentetik Teknoloji Direktörlüğü', Department: 'Bilgi Teknolojileri Müdürlüğü', Unit: 'Müdürlük' },
    ...ekip.uyeler.map((member, index) => ({ Sicil: member.sicil, DisplayName: member.ad, Username: `uye${index + 1}`, Team: ekip.ad, Directorate: 'Sentetik Teknoloji Direktörlüğü', Department: 'Bilgi Teknolojileri Müdürlüğü', Unit: ekip.birim })),
    ...ekip.dis_kisiler.map((person, index) => ({ Sicil: person.sicil, DisplayName: person.ad, Username: `dis${index + 1}`, Team: 'Altyapı Ekibi', Directorate: 'Sentetik Teknoloji Direktörlüğü', Department: 'Altyapı Müdürlüğü', Unit: 'Altyapı Birimi' }))
  ];
  const executiveScope = [
    { ManagerSicil: ekip.ust_yonetici.sicil, EmployeeSicil: ekip.lider.sicil, ScopeType: 'DEPARTMENT' },
    ...ekip.uyeler.map((member) => ({ ManagerSicil: ekip.lider.sicil, EmployeeSicil: member.sicil, ScopeType: 'UNIT' }))
  ];
  const projects = [
    ...ledger.is_akislari.map((stream) => ({ ProjectId: stream.proje_kimligi, SourceType: 'MANUAL', ProjectCode: stream.proje_kodu, ProjectName: stream.ad, LeadSicil: ekip.lider.sicil, CalendarId: CALENDAR_ID, IsActive: 1 })),
    { ProjectId: ledger.kapali_proje.proje_kimligi, SourceType: 'MANUAL', ProjectCode: ledger.kapali_proje.proje_kodu, ProjectName: ledger.kapali_proje.ad, LeadSicil: ledger.kapali_proje.sahip, CalendarId: CALENDAR_ID, IsActive: 1 }
  ];
  const tasks = [];
  const taskAssignees = [];
  const auditLog = [];
  const audit = (row) => auditLog.push({ AuditId: auditLog.length + 1, ActionCode: 'UPDATE', EntityType: 'TASK', CorrelationId: `73000000-0000-4000-8000-${String(auditLog.length + 1).padStart(12, '0')}`, ...row });
  const actorName = (sicil) => [...ekip.uyeler, ...ekip.dis_kisiler, ekip.lider].find((person) => person.sicil === sicil)?.ad ?? null;

  for (const task of ledger.gorevler) {
    const projectId = projectOf(ledger, task.is_akisi);
    const events = [];
    if (task.donem_gecisi) events.push({ day: task.donem_gecisi.gun, time: '06:30:00', before: { Status: task.donem_gecisi.onceki }, after: { Status: task.donem_gecisi.sonraki } });
    if (task.kategori === 'donemde_tamamlanan') {
      const withNote = task.not && task.not_gunu === task.gercek_bitis;
      events.push({ day: task.gercek_bitis, time: '11:00:00', before: { Status: 'in-progress', ...(withNote ? { Description: null } : {}) }, after: { Status: 'done', ...(withNote ? { Description: task.not } : {}) } });
    }
    if (task.not && !(task.kategori === 'donemde_tamamlanan' && task.not_gunu === task.gercek_bitis)) {
      events.push({ day: task.not_gunu, time: '12:00:00', before: { Description: null }, after: { Description: task.not } });
    }
    events.sort((left, right) => `${left.day}${left.time}`.localeCompare(`${right.day}${right.time}`));
    const last = events.at(-1);
    tasks.push({
      TaskId: task.kimlik, ProjectId: projectId, Title: task.baslik, Status: task.durum, Priority: task.oncelik,
      IsMilestone: task.kilometre_tasi ? 1 : 0, TargetFinish: task.hedef_bitis, ActualStart: task.gercek_baslangic,
      ActualFinish: task.gercek_bitis, CreatedBySicil: ekip.lider.sicil, CreatedAt: task.olusturma,
      UpdatedAt: last ? iso(last.day, last.time) : task.olusturma, Description: task.not
    });
    taskAssignees.push({ TaskId: task.kimlik, Sicil: task.sorumlu });
    for (const event of events) {
      audit({ OccurredAt: iso(event.day, event.time), ActorSicil: task.sorumlu, ActorDisplayName: actorName(task.sorumlu), EntityId: task.kimlik, ProjectId: projectId, BeforeJson: JSON.stringify(event.before), AfterJson: JSON.stringify(event.after) });
    }
  }
  const taskDependencies = ledger.bagimliliklar.map((edge) => {
    const successor = ledger.gorevler.find((task) => task.kod === edge.ardil);
    const predecessor = ledger.gorevler.find((task) => task.kod === edge.oncul);
    return { ProjectId: projectOf(ledger, successor.is_akisi), TaskId: successor.kimlik, PredecessorTaskId: predecessor.kimlik, DependencyType: edge.tur, LagDays: 0 };
  });

  if (negatifler) {
    const negative = Object.fromEntries(ledger.negatif_kontroller.map((item) => [item.kod, item]));
    const base = { Priority: 'high', IsMilestone: 0, CreatedBySicil: ekip.lider.sicil, CreatedAt: '2026-10-20T06:00:00.000Z' };
    // N1: ekibin projesinde yalnız ekip dışı kişiye atanmış görev.
    tasks.push({ ...base, TaskId: negative.N1.kimlik, ProjectId: projectOf(ledger, 'SAHA'), Title: negative.N1.baslik, Status: 'in-progress', TargetFinish: '2026-11-12', UpdatedAt: iso('2026-11-05'), Description: negative.N1.iz });
    taskAssignees.push({ TaskId: negative.N1.kimlik, Sicil: negative.N1.sorumlu });
    audit({ OccurredAt: iso('2026-11-05'), ActorSicil: negative.N1.sorumlu, ActorDisplayName: actorName(negative.N1.sorumlu), EntityId: negative.N1.kimlik, ProjectId: projectOf(ledger, 'SAHA'), BeforeJson: JSON.stringify({ Description: null }), AfterJson: JSON.stringify({ Description: negative.N1.iz }) });
    // N2: liderin erişemediği projede dönemde tamamlanan görev.
    tasks.push({ ...base, TaskId: negative.N2.kimlik, ProjectId: projectOf(ledger, 'ARSIV'), Title: negative.N2.baslik, Status: 'done', TargetFinish: '2026-11-06', ActualStart: '2026-11-02', ActualFinish: '2026-11-05', CreatedBySicil: negative.N2.sorumlu, UpdatedAt: iso('2026-11-05'), Description: negative.N2.iz });
    taskAssignees.push({ TaskId: negative.N2.kimlik, Sicil: negative.N2.sorumlu });
    audit({ OccurredAt: iso('2026-11-05'), ActorSicil: negative.N2.sorumlu, ActorDisplayName: actorName(negative.N2.sorumlu), EntityId: negative.N2.kimlik, ProjectId: projectOf(ledger, 'ARSIV'), BeforeJson: JSON.stringify({ Status: 'in-progress' }), AfterJson: JSON.stringify({ Status: 'done', Description: negative.N2.iz }) });
    // N3: dönemde silinen görev (yalnız denetim kaydı).
    audit({ OccurredAt: iso('2026-11-04', '09:00:00'), ActionCode: 'DELETE', ActorSicil: ekip.lider.sicil, ActorDisplayName: ekip.lider.ad, EntityId: negative.N3.kimlik, ProjectId: projectOf(ledger, 'VERI'), BeforeJson: JSON.stringify({ Title: negative.N3.baslik, CreatedBySicil: ekip.lider.sicil, assigneeIds: [negative.N3.sorumlu] }), AfterJson: null });
    // N4: veri anından sonra oluşturulan görev.
    tasks.push({ ...base, TaskId: negative.N4.kimlik, ProjectId: projectOf(ledger, 'DESTEK'), Title: negative.N4.baslik, Status: 'planned', TargetFinish: '2026-11-13', CreatedAt: '2026-11-09T07:00:00.000Z', UpdatedAt: '2026-11-09T07:00:00.000Z', Description: negative.N4.iz });
    taskAssignees.push({ TaskId: negative.N4.kimlik, Sicil: negative.N4.sorumlu });
    // N5: sorumlusu olmayan görev.
    tasks.push({ ...base, TaskId: negative.N5.kimlik, ProjectId: projectOf(ledger, 'GUVEN'), Title: negative.N5.baslik, Status: 'in-progress', TargetFinish: '2026-11-07', UpdatedAt: iso('2026-11-03'), Description: negative.N5.iz });
  }

  return {
    people,
    systemAdminSicils: [],
    executiveScope,
    calendars: [{ CalendarId: CALENDAR_ID, Name: 'Türkiye Standart', TimeZone: 'Europe/Istanbul', IsDefault: 1, IsActive: 1, WorkingDays: [1, 2, 3, 4, 5], Holidays: [] }],
    projects,
    projectAccess: [],
    corporateProjects: [],
    corporateProjectAccess: [],
    wbs: [],
    tasks,
    taskAssignees,
    taskDependencies,
    auditLog
  };
}

/** Stüdyo yapılandırması: haftalık, bütün ekip, Kapsamlı (anlatı sınırı 60), notlar dahil. */
export function weeklyTeamReportConfig({ ledger = WEEKLY_TEAM_LEDGER, ayrinti = ledger.rapor.ayrinti, notlar = ledger.rapor.notlar, gorseller = 'ayrintili', haricBelgeler = ['Y4'], bilesenler = null } = {}) {
  return {
    sema: '4i-studyo-1',
    istek: { rapor_turu: ledger.rapor.rapor_turu, kapsam: { ...ledger.rapor.kapsam, kimlikler: [...ledger.rapor.kapsam.kimlikler] }, ayrinti, notlar },
    yazim: { hedef_kitle: ledger.rapor.hedef_kitle, uslup: 'analitik' },
    // 4I-E3B/C: bileşen tercihi yalnızca açıkça verildiğinde eklenir; varsayılan yapılandırma bugünküyle aynıdır.
    sunum: { gorseller, kapak: 'koyu', ...(bilesenler ? { bilesenler } : {}) },
    ...(haricBelgeler.length ? { yapi: { kip: 'akilli', yaklasim: null, kaynak_esleme: haricBelgeler.map((kaynak) => ({ kaynak, karar: 'haric' })) } } : {})
  };
}

const PDF_LINE = 92;
function wrap(text, width = PDF_LINE) {
  const lines = [];
  let current = '';
  for (const word of text.split(/[  ]/u)) {
    const chars = Array.from(word);
    if (current && Array.from(current).length + 1 + chars.length > width) {
      lines.push(current);
      current = '';
    }
    let start = 0;
    for (; chars.length - start > width; start += width) {
      lines.push(chars.slice(start, start + width).join(''));
    }
    const tail = chars.slice(start).join('');
    current = current ? `${current} ${tail}` : tail;
  }
  if (current) lines.push(current);
  return lines;
}

/** Metin PDF: her Unicode karakteri içerikte ve ToUnicode eşlemesinde aynı iki baytlık kimliği taşır. */
export function textPdf(title, paragraphs) {
  const lines = [...wrap(title), '', ...paragraphs.flatMap((paragraph) => [...wrap(paragraph), ''])];
  const chars = new Set(lines.join(''));
  if (chars.size > 0xffff) throw new Error('Sentetik PDF yazı tipinin karakter sınırı aşıldı.');
  const codes = new Map([...chars].map((char, index) => [char, (index + 1).toString(16).toUpperCase().padStart(4, '0')]));
  const font = toUnicodeFont(Object.fromEntries([...codes].map(([char, code]) => [code, char])));
  const perPage = 44;
  const pages = [];
  for (let start = 0; start < lines.length; start += perPage) {
    const body = lines.slice(start, start + perPage).map((line, index) => (line
      ? `BT /F2 10 Tf 56 ${760 - index * 16} Td <${Array.from(line, (char) => codes.get(char)).join('')}> Tj ET`
      : '')).filter(Boolean).join(' ');
    pages.push({ akis: body || 'BT ET' });
  }
  return minimalPdf(pages, { fonts: { F2: (add) => font(add).replace('/DW 500', '/DW 520') } });
}

/**
 * Belge metinlerinden yüklenecek dosyalar (Y1…Y4 sırasıyla) ve yönetici notu. XLSX sayıları her zaman cetvelden gelir;
 * model yalnızca açıklama sütununu yazar.
 */
export function weeklyTeamReportSources({ ledger = WEEKLY_TEAM_LEDGER, texts = loadWeeklyTeamDocumentTexts() } = {}) {
  if (!texts) throw new Error('Belge metinleri yok: önce belge üretimi çalıştırılmalı.');
  const { belgeler } = texts;
  const descriptions = y3Descriptions(belgeler?.Y3, ledger);
  if (!descriptions) throw new Error('Y3: İş akışı ve toplam açıklamaları gerekli.');
  const files = [];
  const meeting = belgeler.Y1;
  files.push({ kimlik: 'Y1', ad: ledger.belgeler.find((item) => item.kimlik === 'Y1').ad, icerik: minimalDocx([{ metin: meeting.baslik, baslik: 1 }, ...meeting.paragraflar.map((metin) => ({ metin }))]) });
  const security = belgeler.Y2;
  files.push({ kimlik: 'Y2', ad: ledger.belgeler.find((item) => item.kimlik === 'Y2').ad, icerik: textPdf(security.baslik, security.paragraflar) });
  const totals = ledger.beklenen_toplamlar;
  const rows = [['İş akışı', 'Toplam görev', 'Dönemde tamamlanan', 'Geciken', 'Açıklama']];
  for (const [index, stream] of ledger.is_akislari.entries()) {
    rows.push([stream.ad, totals.is_akisi_gorev[stream.kod], totals.is_akisi_donemde_tamamlanan[stream.kod], totals.is_akisi_geciken[stream.kod], descriptions[index]]);
  }
  rows.push(['Toplam', totals.yetkili_gorev, totals.donemde_tamamlanan, totals.geciken, descriptions.at(-1)]);
  files.push({ kimlik: 'Y3', ad: ledger.belgeler.find((item) => item.kimlik === 'Y3').ad, icerik: minimalXlsx([{ ad: 'Haftalık ölçümler', satirlar: rows }]) });
  const stale = belgeler.Y4;
  files.push({ kimlik: 'Y4', ad: ledger.belgeler.find((item) => item.kimlik === 'Y4').ad, icerik: minimalDocx([{ metin: stale.baslik, baslik: 1 }, ...stale.paragraflar.map((metin) => ({ metin }))]) });
  return { files, ekBilgi: belgeler.Y0.metin };
}

const Y3_WORKSTREAM_FACTS = Object.freeze({
  SAHA: ['Bölge 1 kabulü tamamlandı'],
  VERI: ['1,2 milyon'],
  GUVEN: ['kritik bulguların tamamı kapatıldı'],
  DESTEK: ['Açık bilet sayısı 180’den 95’e indi.']
});
const Y4_NEGATIVE_MARKER = 'NEGATIF_IZ_HARIC_BELGE';
const DOCUMENT_PARAGRAPH_LIMITS = Object.freeze({ Y1: [5, 7], Y2: [4, 6], Y4: [2, 3] });

// Fikstürdeki sabit olgular için sayısal parçaları işareti ve ayırıcılarıyla birlikte sınırla.
const delimitFixtureNumbers = (text) => text.replace(/[+\u2212-]?\p{Decimal_Number}+(?:[.,]\p{Decimal_Number}+)*/gu, '\u0000$&\u0000');

function y3Descriptions(doc, ledger) {
  if (!doc || Object.getPrototypeOf(doc) !== Object.prototype
    || !doc.aciklamalar || Object.getPrototypeOf(doc.aciklamalar) !== Object.prototype) return null;
  const descriptions = [...ledger.is_akislari.map(({ kod }) => doc.aciklamalar[kod]), doc.toplam_aciklama];
  return descriptions.every((text) => typeof text === 'string' && text.trim()) ? descriptions : null;
}

/** Her belgenin içermesi gereken (bayt düzeyinde) olgu parçaları ve içermemesi gerekenler. */
export const BELGE_ZORUNLU_OLGULAR = Object.freeze({
  Y0: Object.freeze(['ek bütçe', 'yedek donanım', '30 Kasım', '13 Kasım']),
  Y1: Object.freeze(['6 Kasım 2026', '48 cihaz', '23 Kasım', '22.00–06.00', 'iki hafta', '14 Kasım', '10 Kasım']),
  Y2: Object.freeze(['12 kritik bulgu', '15 Kasım', 'yüzde 62']),
  Y3: Object.freeze(Object.values(Y3_WORKSTREAM_FACTS).flat()),
  Y4: Object.freeze([Y4_NEGATIVE_MARKER, 'Bölge 6', 'canlı geçişin 2 Kasım’da yapıldığı'])
});

// XML 1.0 dışındaki kod birimleri. Unicode kipinde vekil aralığı yalnızca eşlenmemiş birimleri eşler.
const OFFICE_XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u;

// Word negatif kontrolü gövdeyle birlikte çizim açıklamalarını ve yerel grafiklerin etiketlerini de kapsar.
export async function weeklyWordText(buffer) {
  const { readZipEntries } = await import('./docxPackage.mjs');
  const { all, parseDocxXml } = await import('./docxXml.mjs');
  const parts = readZipEntries(buffer);
  const doc = parseDocxXml(parts.get('word/document.xml').toString('utf8'), 'word/document.xml');
  const lines = all(doc, 'w:p').map((p) => all(p, 'w:t').map((run) => run.textContent).join(''));
  for (const drawing of all(doc, 'wp:docPr')) lines.push(drawing.getAttribute('descr'), drawing.getAttribute('title'));
  for (const [name, bytes] of parts) {
    if (!name.startsWith('word/charts/') || !name.endsWith('.xml')) continue;
    const chart = parseDocxXml(bytes.toString('utf8'), name);
    lines.push(...all(chart, 'c:v').map((node) => node.textContent), ...all(chart, 'a:t').map((node) => node.textContent));
  }
  return lines.join('\n');
}

const negativeTraces = (ledger) => ledger.negatif_kontroller.map(({ iz, baslik }) => iz ?? baslik);
const excludedTaskTitles = (ledger) => ledger.negatif_kontroller.filter(({ tur }) => tur !== 'haric_belge').map(({ baslik }) => baslik);
const forbiddenDocumentText = (ledger) => [...new Set([...negativeTraces(ledger), ...excludedTaskTitles(ledger)])];

function checkFixtureText(problems, id, text, required, traces, location = `${id}:`) {
  const boundedText = delimitFixtureNumbers(text);
  for (const fact of required) {
    if (!boundedText.includes(delimitFixtureNumbers(fact))) problems.push(`${location} eksik "${fact}"`);
  }
  if (id !== 'Y4') for (const trace of traces) {
    if (text.includes(trace)) problems.push(`${location} negatif iz "${trace}"`);
  }
}

/** Yüklenmiş kaynakların çıkarımını, aday belge yayımlanmadan önce aynı sentetik olgularla denetler. */
export function extractedDocumentProblems(note, documents, ledger) {
  const problems = [];
  const traces = forbiddenDocumentText(ledger);
  checkFixtureText(problems, 'Y0', normalizeReportSourceNote(note).value ?? '', BELGE_ZORUNLU_OLGULAR.Y0, traces, 'Y0 (çıkarım):');
  for (const { kimlik, extraction } of documents) {
    const text = extraction.bolumler.map(({ metin }) => metin).join('\n');
    const comparable = kimlik === 'Y2' ? text.replace(/\s+/gu, ' ') : text;
    checkFixtureText(problems, kimlik, comparable, BELGE_ZORUNLU_OLGULAR[kimlik], traces, `${kimlik} (çıkarım):`);
  }
  return problems;
}

/** Üretilen metinleri cetvele göre denetler; sorun listesi döndürür (boş = geçerli). */
export function documentTextProblems(documents, ledger) {
  const problems = [];
  const traces = forbiddenDocumentText(ledger);
  const textOf = (id) => {
    const doc = documents?.[id];
    if (!doc) return null;
    if (id === 'Y0') {
      if (typeof doc.metin !== 'string') return null;
      const note = normalizeReportSourceNote(doc.metin);
      if (!note.ok) problems.push(`${id}: ${note.reason}`);
      else if (Array.from(doc.metin).length > 600) problems.push(`${id}: uzunluk`);
      else if (/\n[^\S\n]*\n/u.test(note.value ?? '')) problems.push(`${id}: paragraf`);
      return doc.metin;
    }
    if (id === 'Y3') {
      const descriptions = y3Descriptions(doc, ledger);
      if (!descriptions) return null;
      for (const [index, { kod }] of ledger.is_akislari.entries()) {
        if (Array.from(descriptions[index]).length > 140) problems.push(`Y3: ${kod} açıklaması 140 karakteri aşıyor`);
      }
      return descriptions.join('\n');
    }
    if (typeof doc.baslik !== 'string' || !Array.isArray(doc.paragraflar)
      || !doc.paragraflar.every((item) => typeof item === 'string')) return null;
    if (!doc.baslik.trim()) problems.push(`${id}: başlık`);
    const [min, max] = DOCUMENT_PARAGRAPH_LIMITS[id];
    if (doc.paragraflar.length < min || doc.paragraflar.length > max
      || doc.paragraflar.some((item) => !item.trim())) problems.push(`${id}: paragraf`);
    if (id === 'Y4' && !doc.paragraflar[0]?.trimEnd().endsWith(Y4_NEGATIVE_MARKER)) {
      problems.push(`Y4: İlk paragraf ${Y4_NEGATIVE_MARKER} ile bitmeli`);
    }
    return [doc.baslik, ...doc.paragraflar].join('\n');
  };
  for (const [id, required] of Object.entries(BELGE_ZORUNLU_OLGULAR)) {
    const text = textOf(id);
    if (text == null) { problems.push(`${id}: biçim`); continue; }
    if (['Y1', 'Y3', 'Y4'].includes(id) && OFFICE_XML_ILLEGAL.test(text)) problems.push(`${id}: XML karakteri`);
    if (id === 'Y3') {
      for (const [stream, facts] of Object.entries(Y3_WORKSTREAM_FACTS)) {
        checkFixtureText(problems, id, documents.Y3.aciklamalar[stream], facts, [], `Y3: ${stream} satırında`);
      }
    }
    checkFixtureText(problems, id, text, id === 'Y3' ? [] : required, traces);
  }
  return problems;
}

/** Yetkili görev kimlikleri ve kodları. */
export function ledgerTaskIndex(ledger = WEEKLY_TEAM_LEDGER) {
  return new Map(ledger.gorevler.map((task) => [task.kimlik, task]));
}

/**
 * Taslağı cetvelle ölçer. Paragraf ve öne çıkan tespitlerde doğrulanmış E#/B# göndergeleri kullanılır.
 * Geçerli iddia göndergeleri bağlı oldukları metnin göndergeleri arasında bulunur; işaretli kanıt adayları
 * kapsama sayılmaz. Görev kimlikleri ve ek kaynak kökenleri kanıt paketlerinden alınır. Türkçe anlam yorumlanmaz.
 *
 * @param {object} entry Stüdyo taslak kaydı (`findStudioDraft(...).entry`): `draft` ve `evidencePackage` okunur.
 * @param {object} options `{ messages, docxText }`: yazara giden iletiler ve Word belgesinin düz metni. Belge dışa
 *   aktarılmadıysa (onay engeli, taban çizgisi) `docxText` verilmez ve `negatif_iz_wordde` `null` olur: boş liste
 *   incelenmiş temiz belge, `null` ölçülmemiş belge demektir.
 */
export function evaluateWeeklyTeamDraft(entry, { ledger = WEEKLY_TEAM_LEDGER, messages = [], docxText = null } = {}) {
  const tasks = ledgerTaskIndex(ledger);
  const evidence = entry?.evidencePackage ?? null;
  const draft = entry?.draft ?? null;
  const evidenceById = new Map((evidence?.kanitlar ?? []).map((item) => [item.id, item]));
  const packageTaskIds = new Set((evidence?.kanitlar ?? []).filter((item) => item.tur === 'gorev' && tasks.has(item.gorev)).map((item) => item.gorev));
  const evidenceTask = (ref) => {
    const id = evidenceById.get(ref)?.gorev;
    return typeof id === 'string' && tasks.has(id) ? id : null;
  };
  const paragraphs = [];
  for (const section of draft?.bolumler ?? []) {
    for (const paragraph of section.paragraflar ?? []) paragraphs.push({ bolum: section.kimlik, metin: paragraph.metin, kanitlar: paragraph.kanitlar ?? [] });
    if (section.one_cikan_tespit) paragraphs.push({ bolum: section.kimlik, metin: section.one_cikan_tespit.metin, kanitlar: section.one_cikan_tespit.kanitlar ?? [], tespit: true });
  }
  const cited = new Set(paragraphs.flatMap((paragraph) => paragraph.kanitlar));
  const citedTasks = new Set([...cited].map(evidenceTask).filter(Boolean));
  const chunkSource = new Map();
  for (const message of messages) {
    if (typeof message.content !== 'string' || !message.content.startsWith('EK KAYNAK İLETİSİ')) continue;
    try {
      for (const chunk of JSON.parse(message.content.slice(message.content.indexOf('\n') + 1)).parcalar ?? []) chunkSource.set(chunk.kimlik, chunk.kaynak);
    } catch { /* biçimi değişen ileti ölçümde yok sayılır */ }
  }
  const citedDocuments = new Set([...cited].map((ref) => chunkSource.get(ref)).filter(Boolean));
  const components = (draft?.bolumler ?? []).flatMap((section) => section.bilesenler ?? []);
  const refs = components.flatMap((block) => block.kaynaklar);
  const allTasks = new Set([...citedTasks, ...refs.map(evidenceTask).filter(Boolean)]);
  const allDocuments = new Set([...citedDocuments, ...refs.map((ref) => chunkSource.get(ref)).filter(Boolean)]);
  const titles = ledger.gorevler.filter((task) => paragraphs.some(({ metin }) => metin.includes(task.baslik)));
  const componentText = components.flatMap(({ veri }) => [
    veri.baslik, veri.metin, ...[...(veri.ogeler ?? []), ...(veri.kartlar ?? [])].map((item) => item.metin ?? item.etiket),
    ...(veri.sutunlar ?? []).map((column) => column.baslik), ...(veri.satirlar ?? []).flatMap((row) => row.hucreler.map((cell) => cell.metin)),
    ...(veri.seriler ?? []).flatMap((series) => [series.ad, ...series.noktalar.map((point) => point.etiket)])
  ]).filter(Boolean);
  const factsFor = (tasks, documents) => ledger.kritik_olgular.map((fact) => {
    const taskIds = fact.gorevler.map((code) => ledger.gorevler.find((task) => task.kod === code).kimlik);
    const coveredByTask = taskIds.some((id) => tasks.has(id));
    const coveredByDocument = fact.belgeler.some((id) => documents.has(id));
    return { kod: fact.kod, tur: fact.tur, ref: fact.ref, kapsandi: coveredByTask || coveredByDocument, gorev_atfi: coveredByTask, belge_atfi: coveredByDocument };
  });
  const facts = factsFor(citedTasks, citedDocuments);
  const traces = negativeTraces(ledger);
  const negativeTitles = excludedTaskTitles(ledger);
  const draftText = JSON.stringify(draft ?? {});
  const writerText = messages.map((message) => message.content).join('\n');
  const claims = draft?.iddialar ?? [];
  return {
    yetkili_gorev: ledger.beklenen_toplamlar.yetkili_gorev,
    kapsamda_uygun: evidence?.tamlik?.gorevler?.toplam_uygun ?? null,
    modele_giden_gorev: messages.length ? evidenceOf(messages).kanitlar.filter((item) => item.tur === 'gorev').length : null,
    disarida_kalan_gorev: evidence?.tamlik?.gorevler?.disarida_kalan ?? null,
    paket_gorev_kimligi: packageTaskIds.size,
    paket_gorev_kimlikleri: [...packageTaskIds].sort(),
    atif_yapilan_gorev: citedTasks.size,
    atif_yapilan_belge: [...citedDocuments].sort(),
    paragraf: paragraphs.length,
    atifsiz_paragraf: paragraphs.filter((paragraph) => paragraph.kanitlar.length === 0).length,
    iddia: claims.length,
    iddia_siniflari: Object.fromEntries(REPORT_DRAFT_CLAIM_CLASSES.map((sinif) => [sinif, claims.filter((claim) => claim.sinif === sinif).length])),
    kritik_olgu: facts.length,
    kapsanan_kritik_olgu: facts.filter((fact) => fact.kapsandi).length,
    olgular: facts,
    negatif_iz_iletide: traces.filter((trace) => writerText.includes(trace)),
    negatif_iz_taslakta: traces.filter((trace) => draftText.includes(trace)),
    negatif_iz_wordde: typeof docxText === 'string' ? traces.filter((trace) => docxText.includes(trace)) : null,
    negatif_baslik_iletide: negativeTitles.filter((title) => writerText.includes(title)),
    negatif_baslik_taslakta: negativeTitles.filter((title) => draftText.includes(title)),
    negatif_baslik_wordde: typeof docxText === 'string' ? negativeTitles.filter((title) => docxText.includes(title)) : null,
    kelimesi_kelimesine_baslik: titles.map((task) => task.kod),
    ...(components.length ? { bilesenler_dahil: {
      atif_yapilan_gorev: allTasks.size,
      atif_yapilan_belge: [...allDocuments].sort(),
      kapsanan_kritik_olgu: factsFor(allTasks, allDocuments).filter((fact) => fact.kapsandi).length,
      kelimesi_kelimesine_baslik: ledger.gorevler.filter((task) => titles.includes(task)
        || componentText.some((text) => text.includes(task.baslik))).map((task) => task.kod)
    } } : {})
  };
}
