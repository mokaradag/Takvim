/** Yanıttaki kişilerin fotoğrafı yüklü rehberden bulunur; kişi kesin değilse kimsenin yüzü gösterilmez. */
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { mountDom } from './helpers/clientDomHarness.mjs';

process.env.NEXT_PUBLIC_MERGEN_ROTA_USER_PHOTO_BASE_URL = 'https://fotograf.test.internal/personel';
const { PeopleDirectoryProvider } = await import('../src/components/PeopleDirectoryContext.jsx');
const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
const { AssistantTurn, UserMessage } = await import('../src/features/ai/assistant/AssistantThread.jsx');
const { ANSWER_CHART_FENCE } = await import('../src/domain/ai/answerChart.js');

const kisi = (sicil, name, unit = 'Yazılım') => ({ id: String(sicil), employeeNo: String(sicil), name, organization: { unit, department: 'Teknoloji', directorate: 'Bilişim' } });
const REHBER = [kisi(900001, 'Ahmet Yılmaz'), kisi(900002, 'Ayşe Kaya'), kisi(900003, 'Elif Yıldız'), kisi(900004, 'Can Özkan'), kisi(900005, 'Can Özkan', 'Kalite')];
const kimlik = (name = 'Ahmet Yılmaz', id = '900001') => [{ ...kaynak()[0], entity: { type: 'person', name, id } }];
const kaynak = (kind = 'workload') => [{ id: 'R1', kind, complete: true, label: 'Kaynak', highlights: [] }];
const KAYNAK = '\n\n_Kaynak:_ 【R1】';
const tablo = (...satirlar) => satirlar.map((hucreler) => `| ${hucreler.join(' | ')} |`).toSpliced(1, 0, `|${' --- |'.repeat(satirlar[0].length)}`).join('\n') + KAYNAK;
const Rehberli = ({ people = REHBER, bilesen = AssistantMarkdown, ...props }) => React.createElement(PeopleDirectoryProvider, { people }, React.createElement(bilesen, props));

function ciz(t, text, props = {}) {
  const view = mountDom(Rehberli, { text, rotaData: true, evidence: kaynak(), ...props });
  t.after(() => view.unmount());
  return view.host;
}
const fotograflar = (host) => [...host.querySelectorAll('img.avatar-photo')].map((img) => `${img.alt}:${img.src.match(/(\d+)\.jpg/)[1]}`);

const GOREVLER = [['Görev', 'Termin', 'Sorumlular'], ['Yük testi · ALT · Altyapı', '5 Aralık 2026', 'Ahmet Yılmaz'], ['Belge · KAP · KAP TOOL', '1 Aralık 2026', 'Ayşe Kaya, Elif Yıldız']];
const EKIP = [['Kişi', 'Açık görev', 'Gecikmiş görev'], ['Ahmet Yılmaz', 7, 2], ['Ayşe Kaya', 5, 1], ['Elif Yıldız', 3, 1]];

test('sorumlular sütununda yalnız kimliği doğrulanan kişi fotoğraflıdır, virgüllü ad bölünmez', (t) => {
  const host = ciz(t, tablo(...GOREVLER), { evidence: kimlik() });
  const ad = 'Ahmet Yılmaz, PMP';
  const virgullu = ciz(t, tablo(GOREVLER[0], ['Görev', 'Bugün', ad]), { people: [...REHBER, kisi(900006, ad)], evidence: kaynak('task-list') });
  assert.equal(virgullu.querySelectorAll('.answer-person').length, 1);
  assert.deepEqual(fotograflar(virgullu), []);
  assert.deepEqual(fotograflar(host), ['Ahmet Yılmaz:900001']);
  assert.deepEqual([...host.querySelectorAll('.answer-people')].map((node) => node.textContent), ['Ahmet Yılmaz', 'Ayşe Kaya, Elif Yıldız']);
  for (const im of host.querySelectorAll('img.avatar-photo')) assert.ok(im.closest('[aria-hidden="true"]'), 'ad yanında yazdığı için fotoğraf ikinci kez okunmaz');
});

test('tablo, sıralama ve grafiklerde tam iş yükü kaynağı tek başına kimliği kanıtlamaz', (t) => {
  assert.deepEqual(fotograflar(ciz(t, tablo(...EKIP))), []);
  const host = ciz(t, tablo(...EKIP), { evidence: kimlik() });
  const [cizim, satirlar] = ['.answer-sheet-chart', '.answer-sheet table'].map((secici) => host.querySelector(secici));
  assert.deepEqual(fotograflar(satirlar), ['Ahmet Yılmaz:900001']);
  assert.equal(fotograflar(cizim).length, 1);
  const liste = ciz(t, '- **Ahmet Yılmaz** — **5** görev 【R1】\n- **Ayşe Kaya** — **3** görev 【R1】\n- **Elif Yıldız** — **1** görev 【R1】');
  assert.deepEqual(fotograflar(liste.querySelector('.answer-ranks')), []);
  const grafik = ciz(t, `\`\`\`${ANSWER_CHART_FENCE}\n${JSON.stringify({ version: 1, locale: 'tr', type: 'bar', title: 'Kişi yükü', unit: 'count', evidence: ['R1'], items: [{ label: 'Ahmet Yılmaz', value: 5 }, { label: 'Ayşe Kaya', value: 3 }] })}\n\`\`\``);
  assert.deepEqual(fotograflar(grafik.querySelector('.assistant-chart')), []);
});

test('adaş ve çelişen birim için fotoğraf gösterilmez', (t) => {
  const ekip = [['Kişi', 'Açık görev'], ['Can Özkan', 4], ['Ahmet Yılmaz', 2]];
  const host = ciz(t, tablo(...ekip), { evidence: kimlik() });
  const satirlar = host.querySelector('.answer-sheet table');
  assert.deepEqual(fotograflar(satirlar), ['Ahmet Yılmaz:900001']);
  assert.equal(satirlar.querySelector('.answer-person-mark .avatar:not(img)').textContent, 'CÖ', 'kişi olduğu bilinir ama kim olduğu belirsizdir');
  const baska = ciz(t, tablo(['Kişi', 'Açık görev'], ['Ahmet Yılmaz · Satın Alma', 4], ['Ayşe Kaya · Yazılım', 2]), { evidence: kimlik('Ayşe Kaya', '900002') });
  assert.deepEqual(fotograflar(baska.querySelector('.answer-sheet table')), ['Ayşe Kaya:900002'], 'rehberdeki birimle çelişen ad o kişi sayılmaz');
});

test('rehber dışını da adlandırabilen ya da türü bilinmeyen kaynakta ad tek başına kişi sayılmaz', (t) => {
  for (const evidence of [kaynak(), kaynak('people'), kaynak('activity'), [{ id: 'R1', label: 'Kaynak', highlights: [] }]]) {
    assert.deepEqual(fotograflar(ciz(t, tablo(...GOREVLER), { evidence })), [], evidence[0].kind);
  }
  assert.deepEqual(fotograflar(ciz(t, tablo(...GOREVLER).replace(KAYNAK, ''))), [], 'kaynaksız tablo');
});

test('kişi olmayan adlara resim yeri açılmaz; rehberde bulunmayan ad fotoğraf uydurmaz', (t) => {
  const birimler = ciz(t, '- **Yazılım** — **5** görev 【R1】\n- **Altyapı** — **3** görev 【R1】\n- **Kalite** — **2** görev 【R1】');
  assert.ok(birimler.querySelector('.answer-ranks'));
  assert.equal(birimler.querySelector('.answer-person-mark'), null);
  const karisik = ciz(t, '- **Ahmet Yılmaz** — **5** görev 【R1】\n- **Atanmamış** — **3** görev 【R1】\n- **Ayşe Kaya** — **2** görev 【R1】');
  assert.equal(karisik.querySelectorAll('.answer-person-mark').length, 0);
  assert.deepEqual(fotograflar(ciz(t, tablo(...EKIP), { people: [] })), []);
});

test('sorunun solunda soranın fotoğrafı durur; ekran okuyucuda soran "Siz"dir, yazdırılan kopyada fotoğraf yoktur', (t) => {
  const turn = { key: 'a', user: { content: 'Geciken işler neler?' }, answer: { status: 'complete', content: 'Yok.', evidence: [] } };
  const view = mountDom(Rehberli, { bilesen: AssistantTurn, turn, asker: { name: 'Selin Çelik', employeeNo: '900010' }, onRetry() {}, onAction() {} });
  t.after(() => view.unmount());
  const soru = view.host.querySelector('.rota-assistant-user');
  assert.deepEqual(fotograflar(soru), ['Selin Çelik:900010']);
  assert.ok(soru.firstElementChild.matches('.rota-assistant-user-photo[aria-hidden="true"]'));
  assert.equal(soru.querySelector('h3').textContent, 'Siz: Geciken işler neler?');
  const baski = mountDom(UserMessage, { content: 'Geciken işler neler?', printing: true, asker: { name: 'Selin Çelik', employeeNo: '900010' } });
  t.after(() => baski.unmount());
  assert.equal(baski.host.querySelector('.avatar'), null);
});

test('açık, kısmi veya kişi boyutu belirsiz kaynakta ad ve birim fotoğraf için yetmez', t => {
  const satir = tablo(['Kişi', 'Açık görev'], ['Ahmet Yılmaz · Yazılım', 4], ['Ayşe Kaya', 2]);
  for (const evidence of [kaynak(), kaynak('people'), [{ ...kaynak()[0], partial: true }]]) {
    assert.deepEqual(fotograflar(ciz(t, satir, { evidence })), []);
  }
  const metin = '- **Ahmet Yılmaz** — **5** görev 【R1】\n- **Ayşe Kaya** — **3** görev 【R1】';
  assert.deepEqual(fotograflar(ciz(t, metin, { evidence: kaynak('task-analytics') })), []);
  assert.deepEqual(fotograflar(ciz(t, metin, { evidence: kaynak('task-list') })), []);
  const people = [kisi(900010, 'Ahmet Yılmaz'), kisi(900011, 'Ahmet Yılmaz')];
  assert.deepEqual(fotograflar(ciz(t, satir, { people })), []);
  const evidence = [{ ...kaynak('people')[0], entity: { type: 'person', name: 'Ahmet Yılmaz', id: '900011' } }];
  assert.deepEqual(fotograflar(ciz(t, satir, { people, evidence }).querySelector('table')), ['Ahmet Yılmaz:900011']);
});
