/**
 * Bilgin'in karşılaması ve geçmiş listesi.
 *
 * Karşılama tarayıcıda yüklü yetkili görevlerden çıkar: istek atmaz, model
 * çağırmaz. Beş kullanıcı düzeyi yalnız özetin ve örnek soruların hangisinin
 * gösterileceğini seçer; yetki vermez.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { managementLevel } from '../src/domain/organization/managementLevel.js';
import { assistantAudience, assistantWelcome } from '../src/features/ai/assistant/assistantWelcome.js';
import { conversationAge } from '../src/features/ai/assistant/assistantPresentation.js';

const { AssistantQuestions, AssistantWelcome } = await import('../src/features/ai/assistant/AssistantWelcome.jsx');
const { AssistantConversationList } = await import('../src/features/ai/assistant/AssistantConversationList.jsx');

const BUGUN = new Date(2026, 11, 23); // Çarşamba
const kurum = (directorate = '', department = '', unit = '') => ({ sector: 'Teknoloji', directorate, department, unit });
const kisi = (id, ...yer) => ({ id, name: `Kişi ${id}`, organization: kurum(...yer) });
let sira = 0;
const gorev = (targetFinish, ek = {}) => ({ id: `g${++sira}`, task: 'Görev', projectId: 'p1', status: 'todo', assigneeIds: ['1'], targetFinish, ...ek });
const duz = (metin) => metin.replace(/\u00a0/g, ' ');

const KISILER = [
  kisi('1', 'Yazılım', 'Uygulama', 'Rota'), kisi('2', 'Yazılım', 'Uygulama', 'Rota'), kisi('3', 'Yazılım', 'Uygulama', 'Arayüz'),
  kisi('4', 'Yazılım', 'Altyapı', 'Ağ'), kisi('5', 'Sistem', 'Test', 'Laboratuvar')
];

const SEKTOR = 'Genel Müdür Yardımcısı ve Sektör Başkanı';
/** Yönetici: yönettiği en üst kademe ve kapsamındaki kişiler. */
const yonetici = (managementLevels, ...assignmentScopeSicils) => ({ isExecutive: true, managementLevels, assignmentScopeSicils });

test('beş düzey yönetilen kademeden, sektör başkanı kurumsal unvanın tamamından anlaşılır', () => {
  const duzey = (managementLevels, role = 'Uzman') => managementLevel({ currentUser: { ...KISILER[0], role }, managementLevels });
  assert.equal(duzey([]), 'member');
  assert.equal(duzey(['unit']), 'lead');
  assert.equal(duzey(['department']), 'manager');
  assert.equal(duzey(['directorate', 'department', 'unit']), 'director', 'en üst kademe geçerlidir');
  assert.equal(duzey([], SEKTOR), 'sector', 'kademe kaydında sektör yoktur');
  assert.equal(duzey(['directorate'], ` ${SEKTOR.toLocaleUpperCase('tr')} `), 'sector');
  // Unvanın bir bölümü ya da benzeri düzey vermez.
  for (const role of ['Sektör Başkanı', 'Genel Müdür Yardımcısı', `${SEKTOR} Asistanı`, 'Direktör', '', null]) assert.equal(duzey([], role), 'member', String(role));
  assert.equal(managementLevel(), 'member');
});

test('ana sayfa odağı özeti daraltır; yönetim kapsamı olmayana ekip özeti sunulmaz', () => {
  for (const level of ['member', 'lead', 'manager', 'director', 'sector']) assert.equal(assistantAudience(level, 'mine', { isExecutive: true }), 'member', level);
  assert.equal(assistantAudience('member', 'auto'), 'member');
  assert.equal(assistantAudience('member', 'team'), 'member');
  assert.equal(assistantAudience('member', 'projects'), 'director');
  assert.equal(assistantAudience('lead', 'auto', { isExecutive: true }), 'lead');
  assert.equal(assistantAudience('manager', 'projects', { isExecutive: true }), 'director');
  assert.equal(assistantAudience('sector', 'auto', { isExecutive: true }), 'sector');
  assert.equal(assistantAudience('sector', 'team', { isExecutive: true }), 'sector');
  assert.equal(assistantAudience('sector', 'projects', { isExecutive: true }), 'director');
  assert.equal(assistantAudience('sector', 'auto'), 'sector', 'unvanı olan kişi kademe kaydı olmadan da kendi özetini görür');
});

const alan = (ek = {}) => ({ tasks: [], people: KISILER, projects: [{ id: 'p1', name: 'Rota' }, { id: 'p2', name: 'Pusula' }], today: BUGUN, currentUser: KISILER[0], ...ek });
const HAFTA = [gorev('2026-12-23'), gorev('2026-12-25'), gorev('2026-12-25', { assigneeIds: ['2'] }), gorev('2026-12-20', { assigneeIds: ['2'] }),
  gorev('2026-12-30'), gorev('2026-12-24', { status: 'done' }), gorev(null)];

test('çalışan kendi yedi gününü görür: bugün dahil yedi yüz, geciken ayrı söylenir', () => {
  const { audience, faces, sentence, questions } = assistantWelcome(alan({ tasks: HAFTA }));
  assert.equal(audience, 'member');
  assert.deepEqual(faces.map((face) => face.count), [1, 0, 1, 0, 0, 0, 0], 'başkasının, tamamlanan, tarihsiz ve sekizinci gündeki iş sayılmaz');
  assert.equal(faces[0].label, 'Bugün');
  assert.equal(faces[1].name, '24 Aralık Perşembe: teslim yok');
  assert.equal(faces[2].name, '25 Aralık Cuma: 1 teslim');
  assert.equal(faces[2].question, '25 Aralık 2026 Cuma günü termini olan açık görevlerim hangileri?');
  assert.equal(duz(sentence), 'Önümüzdeki yedi günde 2 tesliminiz var, ilki bugün. Geciken iş yok.');
  assert.ok(sentence.includes('2\u00a0tesliminiz'), 'sayı satır sonunda sözcüğünden ayrılmaz');
  assert.ok(questions.every(([, text]) => /görevlerim|görevim/.test(text)));
  assert.equal(assistantWelcome(alan()).sentence, 'Üzerinizde açık iş yok.');
  assert.equal(duz(assistantWelcome(alan({ tasks: [gorev('2026-12-01')] })).sentence), 'Önümüzdeki yedi günde tesliminiz yok. 1 işiniz gecikmiş.');
});

test('ekip lideri ve müdür ekibinin haftasını görür; en yoğun gün yalnız gerçekten yoğunsa söylenir', () => {
  const ekip = assistantWelcome(alan({ tasks: HAFTA, ...yonetici(['unit'], '1', '2') }));
  assert.equal(ekip.audience, 'lead');
  assert.equal(duz(ekip.sentence), 'Ekibinizin önümüzdeki yedi günde 1 teslimi var. 1 iş gecikmiş.');
  assert.equal(ekip.faces[0].question, 'Ekibimin bugün termini olan açık görevleri hangileri?');
  const mudur = assistantWelcome(alan({ tasks: [gorev('2026-12-24', { assigneeIds: ['3'] })], ...yonetici(['department'], '3') }));
  assert.equal(mudur.audience, 'manager');
  assert.equal(duz(mudur.sentence), 'Müdürlüğünüzün önümüzdeki yedi günde 1 teslimi var. Geciken iş yok.');
  // Müdür birimlerini karşılaştırır; tek birimi olan müdüre ve ekip liderine kişiler sorulur.
  const birimler = assistantWelcome(alan(yonetici(['department'], '1', '2', '3')));
  assert.equal(birimler.audience, 'manager');
  assert.match(birimler.questions[0][1], /^Birimlere göre/);
  assert.match(mudur.questions[0][1], /^Ekibimde kimde/);
});

const PLANLI = (projectId, count, done) => Array.from({ length: count }, (_, index) => gorev('2026-12-10', {
  projectId, status: index < done ? 'done' : 'todo', plannedStart: '2026-12-01', plannedFinish: '2026-12-10', actualFinish: index < done ? '2026-12-09' : null }));

test('direktör yedi haftanın kilometre taşlarını ve planının gerisindeki projeleri görür', () => {
  const tasks = [...PLANLI('p1', 4, 1), ...PLANLI('p2', 4, 4), gorev('2027-01-05', { projectId: 'p2', milestone: true }), gorev('2027-01-06', { projectId: 'p2', milestone: true }), gorev('2026-12-24')];
  const sonuc = assistantWelcome(alan({ tasks, ...yonetici(['directorate'], '2', '3', '4') }));
  assert.equal(sonuc.audience, 'director');
  assert.deepEqual(sonuc.faces.map((face) => face.count), [0, 0, 2, 0, 0, 0, 0], 'hafta pazartesiden başlar');
  assert.equal(sonuc.faces[0].label, 'Bu hafta');
  assert.equal(sonuc.faces[2].question, '4 Ocak 2027 ile 10 Ocak 2027 arasında termini olan açık kilometre taşları hangileri?');
  assert.equal(duz(sonuc.sentence), '2 projeden 1 tanesi planının gerisinde. Bu haftadan başlayarak yedi haftada 2 açık kilometre taşı var, en yoğunu 4 Ocak haftası.');
  // Bir bölümü görülemeyen proje için hüküm verilmez ve bu söylenir.
  const kismi = assistantWelcome(alan({ tasks, ...yonetici(['directorate'], '2', '3', '4'), missingProjects: new Map([['p1', {}]]) }));
  assert.match(duz(kismi.sentence), /^Planı karşılaştırılabilen 1 projede planının gerisinde kalan yok\./);
  const taslar = assistantWelcome(alan({ tasks: [gorev('2026-12-24')], ...yonetici(['directorate'], '2', '3', '4') }));
  assert.match(duz(taslar.sentence), /açık kilometre taşı yok, 1 teslim var\.$/);
  assert.equal(taslar.group, 'Bu haftadan başlayarak yedi hafta, teslim sayıları');
});

test('sektör başkanı gecikmenin toplandığı direktörlüğü görür; ortak görev her direktörlükte bir kez sayılır', () => {
  const tasks = [gorev('2026-12-01', { assigneeIds: ['1', '2'] }), gorev('2026-12-02', { assigneeIds: ['4', '5'] }), gorev('2026-12-03', { assigneeIds: [] })];
  const sonuc = assistantWelcome(alan({ tasks, currentUser: { ...KISILER[0], role: SEKTOR }, ...yonetici(['directorate'], '2', '3', '4', '5') }));
  assert.equal(sonuc.audience, 'sector');
  assert.match(duz(sonuc.sentence), /^3 iş gecikmiş; en çoğu Yazılım kapsamında \(2\)\./);
  assert.match(assistantWelcome(alan({ currentUser: { ...KISILER[0], role: SEKTOR }, ...yonetici(['directorate'], '2', '3', '4', '5') })).sentence, /^Geciken iş yok\. /);
});

test('soru, kayıt sayısından bağımsızdır: çok işi olan kişiye de aynı soru sorulur', () => {
  const cok = Array.from({ length: 400 }, (_, index) => gorev(index % 2 ? '2026-12-01' : '2026-12-24'));
  const az = assistantWelcome(alan({ tasks: HAFTA }));
  const yogun = assistantWelcome(alan({ tasks: cok }));
  assert.deepEqual(yogun.questions, az.questions);
  assert.equal(yogun.faces[1].question, az.faces[1].question);
});

test('kurumsal karşılaştırma sorusu yalnız yönetim kapsamı olana önerilir', () => {
  const sorular = (ek) => assistantWelcome(alan(ek)).questions.map(([, text]) => text);
  const kapsamli = /üdürlük.*karşılaştır/;
  assert.ok(sorular({ ...yonetici(['directorate'], '2', '3', '4') }).some((text) => kapsamli.test(text)));
  assert.ok(!sorular(yonetici(['unit'], '2', '3', '4')).some((text) => kapsamli.test(text)), 'başka düzeyin yöneticisine sunucu yanıt vermez');
  const metinler = sorular({ homeFocus: 'projects' });
  assert.equal(metinler.length, 3);
  assert.ok(!sorular({ currentUser: { ...KISILER[0], role: SEKTOR } }).some((text) => /ekib/i.test(text)), 'kademe kaydı olmayan sektör başkanına ekip sorulmaz');
  assert.ok(!metinler.some((text) => kapsamli.test(text) || /ekib/i.test(text)), metinler.join(' '));
});

const bitir = (node, animationName) => act(() => {
  const event = new window.Event('animationend', { bubbles: true });
  Object.defineProperty(event, 'animationName', { value: animationName });
  node.dispatchEvent(event);
});

test('kurumsal yedigen her karşılamada bir kez taşa dönüşür; bitince çizgi kalmaz, yeniden çizim başlatmaz', () => {
  const content = assistantWelcome(alan({ tasks: HAFTA }));
  for (const kacinci of ['ilk', 'sonraki']) {
    const view = mountDom(AssistantWelcome, { content });
    const tas = () => view.host.querySelector('.rota-week');
    assert.equal(tas().getAttribute('class'), 'rota-week is-opening', kacinci);
    assert.equal(tas().querySelectorAll('.rota-week-emblem[aria-hidden="true"] path').length, 5);
    assert.deepEqual([...tas().querySelectorAll('.rota-week-count')].map((node) => node.textContent), content.faces.map((face) => String(face.count)), 'sayılar baştan yazılıdır');
    const ayni = tas();
    view.render({ content: { ...content }, firstName: 'Ayşe' });
    assert.equal(tas(), ayni, 'yenilenen veri süren hareketi baştan başlatmaz');
    const sayilar = tas().querySelectorAll('.rota-week-count');
    bitir(sayilar[0], 'rota-week-number');
    bitir(sayilar[6], 'assistant-chart-fade');
    assert.ok(tas().querySelector('.rota-week-emblem'));
    bitir(sayilar[6], 'rota-week-number');
    assert.equal(tas().getAttribute('class'), 'rota-week');
    view.render({ content: { ...content } });
    assert.equal(tas().querySelector('.rota-week-emblem'), null);
    view.unmount();
  }
});

test('kaynak seçimi ve hareket tercihi karşılama hareketini yeniden başlatmaz', (t) => {
  const content = assistantWelcome(alan({ tasks: HAFTA }));
  const view = mountDom(AssistantWelcome, { content });
  t.after(() => view.unmount());
  view.render({ content, rotaSelected: false });
  assert.equal(view.host.querySelector('.rota-week'), null);
  view.render({ content });
  assert.equal(view.host.querySelector('.rota-week').getAttribute('class'), 'rota-week', 'Rota verisine dönünce taş son hâliyledir');
  const sakin = mountDom(AssistantWelcome, { content, reducedMotion: true });
  t.after(() => sakin.unmount());
  assert.equal(sakin.host.querySelector('.rota-week-emblem'), null);
  sakin.render({ content, reducedMotion: false });
  assert.equal(sakin.host.querySelector('.rota-week').getAttribute('class'), 'rota-week');
});

test('taş tek sekme durağıdır; ok tuşları yüzleri gezer, seçim yalnız soruyu verir', (t) => {
  const picked = [];
  const content = assistantWelcome(alan({ tasks: HAFTA }));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('karşılama istek göndermez'); });
  const view = mountDom(AssistantWelcome, { content, firstName: 'Ayşe', onPick: (text) => picked.push(text) });
  t.after(() => view.unmount());
  const yuzler = [...view.host.querySelectorAll('.rota-week-face')];
  assert.equal(yuzler.length, 7);
  assert.match(view.host.querySelector('h3').textContent, /, Ayşe\.$/);
  assert.deepEqual(yuzler.map((node) => node.getAttribute('tabindex')).filter((value) => value === '0'), ['0']);
  act(() => yuzler[0].focus());
  key('ArrowLeft', yuzler[0]);
  assert.ok(document.activeElement === yuzler[6], 'ilk yüzden geri gidince sona dönülür');
  key('Home', yuzler[6]);
  key('ArrowRight', yuzler[0]);
  assert.ok(document.activeElement === yuzler[1]);
  key('Enter', yuzler[1]);
  click(yuzler[2]);
  assert.deepEqual(picked, [content.faces[1].question, content.faces[2].question]);
  assert.equal(fetch.mock.callCount(), 0);
});

test('Rota verisi seçili değilken taş sayı taşımaz; hazırlık sürerken örnekler kapalıdır', (t) => {
  const content = assistantWelcome(alan({ tasks: HAFTA }));
  const genel = mountDom(AssistantWelcome, { content, rotaSelected: false });
  t.after(() => genel.unmount());
  assert.equal(genel.host.querySelector('.rota-week'), null);
  assert.match(genel.host.textContent, /Rota kayıtları okunmaz/);
  const kapali = mountDom(AssistantWelcome, { content, rotaSelected: false, dataReady: false });
  t.after(() => kapali.unmount());
  assert.match(kapali.host.textContent, /kayıtlarınıza erişim yok/);
  const bekleyen = mountDom(AssistantQuestions, { content, pending: true, dataReady: false, onPick() { throw new Error('hazır değil'); } });
  t.after(() => bekleyen.unmount());
  const dugmeler = [...bekleyen.host.querySelectorAll('button')];
  assert.deepEqual(dugmeler.map((node) => [node.textContent, node.disabled]), content.questions.map(([, text]) => [text, true]));
  assert.match(bekleyen.host.querySelector('[role="status"]').textContent, /hazırlanırken/);
});

/* ── Geçmiş listesi ───────────────────────────────────────── */

const SIMDI = new Date(2026, 11, 23, 14, 0).getTime();
const once = (saat) => new Date(SIMDI - saat * 3600000).toISOString();
const konusma = (id, title, saat) => ({ id, title, updatedAt: once(saat), messageCount: 2 });

test('konuşma yaşı takvim gününe göredir, geçen saate göre değil', () => {
  assert.equal(conversationAge(once(13), SIMDI), 'Bugün');
  assert.equal(conversationAge(once(15), SIMDI), 'Dün');
  assert.equal(conversationAge(once(24 * 7), SIMDI), 'Son 7 gün');
  assert.equal(conversationAge(once(24 * 8), SIMDI), 'Daha eski');
  assert.equal(conversationAge(null, SIMDI), 'Daha eski');
  assert.equal(conversationAge(new Date(SIMDI + 60000).toISOString(), SIMDI), 'Bugün', 'saat farkı geleceğe taşımaz');
});

test('geçmiş güne göre gruplanır; süzgeç uzun listede görünür, Türkçe harfleri eşler ve istek atmaz', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('süzgeç istek göndermez'); });
  const items = [konusma('a', 'İş yükü', 1), konusma('b', 'Geciken işler', 20), konusma('c', 'Radar planı', 72), ...Array.from({ length: 5 }, (_, i) => konusma(`d${i}`, `Eski konu ${i}`, 400))];
  const opened = [];
  const props = { list: { items }, now: SIMDI, activeId: 'b', onOpen: (id) => opened.push(id), onDelete: async () => ({ ok: true }) };
  const view = mountDom(AssistantConversationList, props);
  t.after(() => view.unmount());
  const basliklar = () => [...view.host.querySelectorAll('h4')].map((node) => node.textContent);
  const satirlar = () => [...view.host.querySelectorAll('.rota-assistant-history-title')].map((node) => node.textContent);
  assert.deepEqual(basliklar(), ['Bugün', 'Dün', 'Son 7 gün', 'Daha eski']);
  assert.equal(view.host.querySelector('[aria-current="true"]').textContent, 'Geciken işler');
  const input = view.host.querySelector('input[type="search"]');
  const row = view.host.querySelector('.rota-assistant-history-open');
  act(() => row.focus());
  view.render({ ...props, now: SIMDI + 86400000 });
  assert.equal(document.activeElement, row, 'gün değişimi satırı yeniden kurmaz');
  view.render(props);
  click(view.host.querySelector('[aria-label$="konuşmasını sil"]'));
  act(() => input.focus());
  enter(input, 'iş');
  assert.equal(document.activeElement, input, 'onay kapanınca odak arama alanında kalır');
  view.render({ ...props, list: { items: items.slice(0, 3) } });
  assert.equal(view.host.querySelector('input'), input, 'etkin arama kısa listede de kalır');
  view.render(props);
  assert.deepEqual(satirlar(), ['İş yükü', 'Geciken işler']);
  click(view.host.querySelector('.rota-assistant-history-open'));
  assert.deepEqual(opened, ['a']);
  enter(input, 'yok böyle');
  assert.match(view.host.textContent, /“yok böyle” bulunamadı/);
  enter(input, '');
  assert.equal(satirlar().length, 8);
  view.render({ ...props, list: { items: items.slice(0, 3) } });
  assert.ok(view.host.querySelector('input') === input, 'odaktaki boş süzgeç korunur');
  act(() => input.blur());
  assert.ok(!view.host.querySelector('input'), 'odak çıkınca kısa listede süzgeç gizlenir');
  view.render({ ...props, list: { items: items.slice(0, 3), nextCursor: 'x' } });
  assert.ok(view.host.querySelector('input'), 'devamı olan listede süzgeç vardır');
  assert.equal(fetch.mock.callCount(), 0);
});

test('eksik proje, gizli atanan ve seçili proje odağı karşılaştırmayı sınırlar', () => {
  const kapsam = { currentUser: { ...KISILER[0], role: SEKTOR }, ...yonetici(['directorate'], '2', '3', '4', '5') };
  const tasks = [gorev('2026-12-01', { assigneeIds: ['2'], assigneeCount: 2 }), gorev('2026-12-02', { assigneeIds: ['5'] })];
  const sektor = assistantWelcome(alan({ ...kapsam, tasks }));
  assert.doesNotMatch(sektor.sentence, /en çoğu/);
  const proje = assistantWelcome(alan({ ...kapsam, homeFocus: 'projects', tasks: [...PLANLI('p1', 4, 4), gorev(null, { plannedStart: '2026-12-25', milestone: true })] }));
  assert.equal(proje.audience, 'director');
  assert.match(duz(proje.sentence), /^Planı karşılaştırılabilen 1 projede/);
  assert.equal(proje.faces[0].count, 1);
  assert.match(proje.faces[0].question, /planlanan/);
});

test('karışık haftada termin sayısı sunucunun kilometre taşı okumasıyla eşleşir, terminsiz plan ayrıca açıklanır', async () => {
  const { registerServerOnlyShim } = await import('./helpers/serverOnlyShim.mjs');
  registerServerOnlyShim();
  const { parseAnalysis, expandAnalysis } = await import('../src/server/ai/tools/analysisPlan.js');
  const { normalizeTaskFilters, matchesTaskFilters } = await import('../src/server/ai/tools/rota/taskFacts.js');
  const today = '2026-12-23';
  const tasks = [gorev('2026-12-24', { milestone: true, plannedFinish: '2027-01-05' }),
    gorev(null, { milestone: true, plannedFinish: '2026-12-25' }), gorev(null, { milestone: true, plannedStart: '2027-01-06' })];
  const [read] = expandAnalysis(parseAnalysis({ scope: 'all', focus: ['milestones'], dateFrom: '2026-12-21', dateTo: '2026-12-27' }), { today });
  const filtre = normalizeTaskFilters(read.filters);
  const ozet = assistantWelcome(alan({ homeFocus: 'projects', tasks }));
  assert.equal(ozet.faces[0].count, tasks.filter(t => matchesTaskFilters(t, filtre, { today })).length);
  assert.equal(ozet.faces[0].count, 1);
  assert.match(ozet.faces[0].question, /termini olan/);
  assert.match(ozet.faces[0].name, /termini olan/);
  assert.match(ozet.faces[2].question, /planlanan ve termini olmayan/);
  assert.match(duz(ozet.sentence), /3 açık kilometre taşı.*bu hafta 1/);
});

test('tek kişilik yönetim kapsamı ekip sorusu üretmez ve eşit günlerden biri öne çıkarılmaz', () => {
  const tasks = ['2026-12-24', '2026-12-25'].flatMap((day) => [gorev(day), gorev(day)]);
  const view = assistantWelcome(alan({ ...yonetici(['unit'], '1'), tasks }));
  assert.equal(managementLevel(alan(yonetici(['unit'], '1'))), 'lead');
  assert.equal(view.audience, 'member');
  assert.doesNotMatch(view.sentence, /en yoğun/i);
  assert.ok(view.questions.every(([, text]) => !/ekib/i.test(text)));
});

test('hafta yüzü tek tarih alanını sayar, terminsiz diğer taşlar özette kalır', () => {
  const tasks = [
    gorev(null, { milestone: true, plannedStart: '2026-12-24' }),
    gorev(null, { milestone: true, plannedStart: '2026-12-23', plannedFinish: '2026-12-30' }),
    gorev(null, { milestone: true, plannedStart: '2026-12-29' })
  ];
  const { faces, sentence } = assistantWelcome(alan({ homeFocus: 'projects', tasks }));
  assert.deepEqual(faces.slice(0, 2).map((face) => face.count), [2, 1]);
  assert.match(faces[0].question, /başlangıcı planlanan/);
  assert.match(faces[1].question, /bitişi planlanan/);
  assert.match(duz(sentence), /3 açık kilometre taşı.*dahil olmayan/);
});

test('başlangıç yüzündeki taş bitişi pencere dışında olsa da bir kez sayılır', () => {
  for (const plannedFinish of ['2027-02-12', '2026-12-30']) {
    const tasks = [gorev(null, { milestone: true, plannedStart: '2026-12-23' }),
      gorev(null, { milestone: true, plannedStart: '2026-12-24', plannedFinish }), gorev('2026-12-31', { milestone: true })];
    const result = assistantWelcome(alan({ homeFocus: 'projects', tasks }));
    assert.equal(result.faces[0].count, 2);
    const degisen = assistantWelcome(alan({ homeFocus: 'projects', tasks: [...tasks.slice(0, 2), gorev('2026-12-26', { milestone: true })] }));
    assert.match(duz(degisen.sentence), /3 açık kilometre taşı/);
    assert.match(duz(result.sentence), /3 açık kilometre taşı/);
    assert.doesNotMatch(result.sentence, /dahil olmayan/);
  }
});

test('birleşik ekip kapsamı ve atamasız işler tek örgüt birimine yüklenmez', () => {
  const tasks = [gorev('2026-12-24', { assigneeIds: ['3'] })];
  assert.match(assistantWelcome(alan({ tasks, ...yonetici(['department', 'unit'], '3') })).sentence, /^Ekibinizin/);
  const late = ['2', '3', '5', null].map(id => gorev('2026-12-01', { assigneeIds: id ? [id] : [] }));
  const result = assistantWelcome(alan({ tasks: late, currentUser: { ...KISILER[0], role: SEKTOR } }));
  assert.match(duz(result.sentence), /Sorumlusu olmayan 1 iş karşılaştırma dışında/);
});

test('geçmişte karma dilde arama, adaş konuşma ayrımı ve boş sayfadan devam korunur', t => {
  const items = ['a', 'b'].map(id => konusma(id, 'İş API'.normalize(id === 'a' ? 'NFD' : 'NFC'), 1));
  const props = { list: { items, nextCursor: 'devam' }, now: SIMDI };
  const view = mountDom(AssistantConversationList, props);
  t.after(() => view.unmount());
  enter(view.host.querySelector('input'), 'iş api');
  const sil = [...view.host.querySelectorAll('[aria-label$="konuşmasını sil"]')];
  assert.equal(new Set(sil.map(node => node.getAttribute('aria-label').normalize('NFC'))).size, 2);
  click(sil[1]);
  assert.ok(view.host.querySelector('.is-confirming').contains(document.activeElement));
  view.render({ ...props, list: { ...props.list, items: [] } });
  assert.ok(view.host.querySelector('.rota-assistant-history-more'));
});

test('proje planında yalnız tarihli görevler ölçülür ve eksik tarihler belirtilir', () => {
  const ozet = tasks => duz(assistantWelcome(alan({ tasks, ...yonetici(['directorate'], '2', '3', '4') })).sentence);
  const tarihsiz = Array.from({ length: 99 }, () => gorev(null));
  assert.doesNotMatch(ozet(tarihsiz), /planının gerisinde/);
  assert.match(ozet([...PLANLI('p1', 1, 1), ...tarihsiz]), /100 görevin tarihi bilinen 1 tanesiyle sınırlı/);
  assert.doesNotMatch(ozet(PLANLI('p1', 100, 1)), /tarihi bilinen/);
});

test('tek planlı taşın başlangıcı yüzü seçtirir ve bitiş haftası özeti çoğaltmaz', () => {
  for (const plannedFinish of ['2027-02-12', '2026-12-30']) {
    const tasks = [gorev(null, { milestone: true, plannedStart: '2026-12-24', plannedFinish })];
    const { faces, sentence } = assistantWelcome(alan({ homeFocus: 'projects', tasks }));
    assert.equal(faces[0].count, 1);
    assert.match(faces[0].question, /başlangıcı planlanan/);
    assert.match(duz(sentence), /1 açık kilometre taşı/);
  }
});

test('Tireli ve ayrı kısaltmalar geçmişte bulunur, son sayfada odak yeni satıra gider', t => {
  const items = [konusma('a', 'İK-API geçişi', 1), konusma('b', 'İK API geçişi', 2)];
  const onLoadMore = t.mock.fn();
  const props = { list: { items, nextCursor: 'devam' }, onLoadMore, now: SIMDI };
  const view = mountDom(AssistantConversationList, props);
  t.after(() => view.unmount());
  const input = view.host.querySelector('input');
  for (const sorgu of ['ik-api', 'ik api']) {
    enter(input, sorgu);
    assert.ok(view.host.querySelector('[data-conversation="a"]'));
  }
  assert.ok(view.host.querySelector('[data-conversation="b"]'));
  const daha = view.host.querySelector('.rota-assistant-history-more');
  act(() => daha.focus());
  click(daha);
  assert.equal(onLoadMore.mock.callCount(), 1);
  view.render({ ...props, list: { ...props.list, loadingMore: true } });
  view.render({ ...props, list: { items: [...items, konusma('c', 'İK API', 3)], nextCursor: null } });
  assert.equal(document.activeElement, view.host.querySelector('[data-conversation="c"]'));
});
