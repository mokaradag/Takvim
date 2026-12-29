import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { StudioGenerating } = await import('../src/features/ai/reports/executive/StudioGenerating.jsx');
const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
const { generationSteps, recordGenerationStage } = await import('../src/features/ai/reports/executive/studioModel.js');
const { resolveStudioProgressLayout, resolveStudioReviewLayout, STUDIO_PROGRESS_LAYOUTS, STUDIO_REVIEW_LAYOUTS } = await import('../src/features/reports/studioViews.js');

const text = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });

test('tanınmayan düzen tercihi varsayılan rapor düzenine döner', () => {
  assert.deepEqual([undefined, null, 'halka', 3].map(resolveStudioProgressLayout), Array(4).fill('yanda'));
  assert.deepEqual([undefined, null, 'panel', {}].map(resolveStudioReviewLayout), Array(4).fill('yanyana'));
});

test('tarayıcı uykuda durunca toplam süre sunucuda tamamlanan evrenin gerisine düşmez', t => {
  const now = 13000;
  t.mock.method(performance, 'now', () => now);
  const start = recordGenerationStage({ startedAt: 0 }, { asama: 'kanit', durum: 'basladi', gecenMs: 0 }, 1000);
  const complete = recordGenerationStage(start, { asama: 'kanit', durum: 'tamamlandi', gecenMs: 30000 }, 11000);
  for (const [generation, expected] of [[complete, '0:32'], [recordGenerationStage(start,
    { asama: 'kanit', durum: 'tamamlandi', gecenMs: 8000 }, 11000), '0:13']]) {
    const view = mountDom(StudioGenerating, { generation, onCancel() {} });
    try { assert.equal(view.host.querySelector('[role="timer"]').textContent, expected); }
    finally { view.unmount(); }
  }
});

test('biten adımın süresi sunucunun iki bildiriminin farkıdır; ölçülmeyen süre uydurulmaz', () => {
  let generation = { startedAt: 0, stages: {}, times: {} };
  const report = (asama, durum, gecenMs, at) => { generation = recordGenerationStage(generation, { asama, durum, gecenMs }, at); };
  report('yapilandirma', 'basladi', 10, 900);
  report('yapilandirma', 'tamamlandi', 130, 5000);
  report('kanit', 'basladi', 130, 5000);
  report('kanit', 'tamamlandi', 4230, 5100);
  report('plan', 'tamamlandi', 4300, 5200);
  report('yazim', 'basladi', 4300, 6000);
  const steps = generationSteps(generation, 71000);
  assert.deepEqual(steps.map(({ status }) => status), ['done', 'done', 'done', 'active', 'pending']);
  assert.deepEqual(steps.map(({ label }) => label), ['Yapılandırma doğrulandı', 'Yetkili kanıtlar hazırlandı', 'Bölüm planı oluşturuldu', 'Yönetici anlatısı yazılıyor', 'Taslak hazırlanıyor']);
  assert.equal(steps[0].time, '1 sn’den kısa');
  assert.match(steps[1].time, /^4\s?sn$/u);
  assert.equal(steps[2].time, '', 'başlangıcı bildirilmeyen adımın süresi yazılmaz');
  assert.equal(steps[3].time, '1:05', 'süren adım bildirimin geldiği andan sayılır');
  assert.equal(steps[4].time, '');
});

for (const { id: layout } of STUDIO_PROGRESS_LAYOUTS) {
  test(`üretim canlı bölgesi yalnızca sunucunun bildirdiği adımı duyurur (${layout})`, () => {
    const generation = { startedAt: performance.now(), stages: {}, times: {} };
    let cancelled = 0;
    const props = { layout, onCancel: () => { cancelled += 1; } };
    const view = mountDom(StudioGenerating, { ...props, generation });
    const announced = (stages) => {
      if (stages) view.render({ ...props, generation: { ...generation, stages } });
      const regions = view.host.querySelectorAll('[role="status"]');
      assert.equal(regions.length, 1, 'durum tek yerden duyurulur');
      assert.equal(regions[0].getAttribute('aria-live'), 'polite');
      return regions[0].textContent;
    };
    try {
      assert.equal(announced(), 'Sunucudan ilk durum bilgisi bekleniyor.');
      assert.equal(announced({ yapilandirma: 'basladi' }), 'Yapılandırma doğrulanıyor…');
      assert.equal(announced({ yapilandirma: 'tamamlandi' }), 'Sonraki aşama bekleniyor.');
      assert.equal(announced(Object.fromEntries(['yapilandirma', 'kanit', 'plan', 'yazim', 'taslak'].map((id) => [id, 'tamamlandi']))), 'Taslak hazırlandı.');
      assert.equal(view.host.querySelector('[role="timer"]').closest('[role="status"]'), null, 'saniyeler duyurulmaz');
      assert.doesNotMatch(view.host.textContent, /%/u);
      const cancel = button('Oluşturmayı iptal et', view.host);
      assert.equal(document.activeElement, cancel);
      click(cancel);
      assert.equal(cancelled, 1);
    } finally { view.unmount(); }
  });
}

const SECTIONS = [['faaliyetler', 'Faaliyetler'], ['riskler', 'Riskler'], ['genel_sonuc', 'Sonuç']];

/** Üç bölümlü taslak ve sunucunun kararını hemen uygulayan inceleme ekranı. */
function openReview(layout, { reviewed = [], issues = [], extra = {} } = {}) {
  const doc = { bolumler: SECTIONS.map(([kimlik, baslik]) => ({ kimlik, bloklar: [text(`${baslik} metni.`)] })) };
  const calls = [];
  let draft = { kimlik: 'taslak', durum: 'taslak', surum: 4, incelemeSurumu: 1, belge: doc, ozgun: doc, iddialar: [], sorunluIddialar: issues,
    kanitlar: SECTIONS.map(([kimlik, baslik]) => ({ kimlik: `E-${kimlik}`, tur: 'turetilmis', etiket: `${baslik} kaydı`, ozet: `${baslik} dayanağı.` })),
    bolumler: SECTIONS.map(([kimlik, baslik]) => ({ kimlik, baslik, incelendi: reviewed.includes(kimlik), aciklamalar: [], kanitlar: [`E-${kimlik}`] })), ...extra };
  const props = () => ({
    layout, draft, doc, readOnly: false,
    onKeepIssue: (kimlik, korundu) => {
      draft = { ...draft, sorunluIddialar: draft.sorunluIddialar.map((issue) => (issue.kimlik === kimlik ? { ...issue, durum: korundu ? 'korundu' : 'acik' } : issue)) };
      view.render(props());
    },
    onReviewed: async (kimlik, incelendi, surum) => {
      calls.push(['incele', kimlik, incelendi, surum]);
      draft = { ...draft, incelemeSurumu: draft.incelemeSurumu + 1, bolumler: draft.bolumler.map((section) => (section.kimlik === kimlik ? { ...section, incelendi } : section)) };
      view.render(props());
      return true;
    },
    onApprove: async (...versions) => {
      calls.push(['onayla', ...versions.slice(0, 2)]);
      draft = { ...draft, durum: 'onaylandi', onay: { surum: draft.surum, an: '2026-12-07T07:00:00.000Z' } };
      view.render(props());
    }
  });
  const view = mountDom(StudioReview, props());
  return { ...view, calls, press: (name) => act(async () => { button(name, view.host).click(); }) };
}

const statement = (host) => host.querySelector('.ers-statement input');

for (const { id: layout } of STUDIO_REVIEW_LAYOUTS) {
  test(`bütün bölümler incelenmeden onay verilemez; onay güncel sürümlere bağlanır (${layout})`, async () => {
    const { host, unmount, calls, press } = openReview(layout);
    try {
      for (let count = 0; count < SECTIONS.length; count += 1) {
        assert.equal(host.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), String(count));
        assert.ok(!statement(host) || statement(host).disabled, 'beyan erken verilemez');
        await press('Bu bölümü inceledim');
      }
      assert.deepEqual(calls, SECTIONS.map(([kimlik]) => ['incele', kimlik, true, 4]));
      assert.equal(button('Raporu onayla', host).disabled, true, 'beyan verilmeden onay kapalıdır');
      click(statement(host));
      await press('Raporu onayla');
      assert.deepEqual(calls.at(-1), ['onayla', 4, 4]);
      assert.match(host.textContent, /Sürüm 4 · 7 Ara 2026 10:00/u);
      assert.equal(statement(host), null);
    } finally { unmount(); }
  });

  test(`beyandan sonra geri alınan inceleme beyanı da düşürür (${layout})`, async () => {
    const { host, unmount, press } = openReview(layout, { reviewed: SECTIONS.map(([kimlik]) => kimlik) });
    try {
      click(statement(host));
      assert.equal(button('Raporu onayla', host).disabled, false);
      await press('İncelendi');
      assert.ok(!statement(host) || statement(host).disabled);
      await press('Bu bölümü inceledim');
      assert.equal(statement(host).checked, false, 'eski beyan yeni incelemeye taşınmaz');
      assert.equal(button('Raporu onayla', host).disabled, true);
    } finally { unmount(); }
  });
}

test('yan yana düzende her bölüm kendi kanıtıyla açılır, oklar yalnızca gidilecek bölüm varken çalışır', async () => {
  const { host, unmount } = openReview('yanyana');
  const title = () => host.querySelector('#ers-review-section-title').textContent;
  const evidence = () => host.querySelector('#ers-review-panel-kanit').textContent;
  assert.deepEqual([...host.querySelectorAll('[role="tabpanel"]')].map((panel) => [panel.tabIndex, panel.hidden]), [[0, false], [0, true]],
    'Yalnız görünen inceleme paneline sekme tuşuyla girilir.');
  const arrow = (name) => host.querySelector(`[aria-label="${name}"]`);
  try {
    assert.equal(title(), 'Faaliyetler');
    assert.match(evidence(), /Faaliyetler dayanağı/u);
    assert.doesNotMatch(evidence(), /Riskler dayanağı/u);
    assert.equal(arrow('Önceki bölüm').getAttribute('aria-disabled'), 'true');
    click(arrow('Önceki bölüm'));
    assert.equal(title(), 'Faaliyetler');
    click(arrow('Sonraki bölüm'));
    assert.equal(title(), 'Riskler');
    assert.match(evidence(), /Riskler dayanağı/u);
    click(arrow('Sonraki bölüm'));
    assert.equal(title(), 'Sonuç');
    assert.equal(arrow('Sonraki bölüm').getAttribute('aria-disabled'), 'true');
  } finally { unmount(); }
});

test('açık işaretli kayıt, bütün bölümler incelense de onayı durdurur ve kendi yerine götürür', async () => {
  const issue = (kimlik, bolum) => ({ kimlik, bolum, paragraf: null, metin: `${kimlik} açıklaması.`, alinti: null, durum: 'acik' });
  const options = { reviewed: SECTIONS.map(([kimlik]) => kimlik), issues: [issue('S1', 'riskler'), issue('S2', null)] };
  for (const layout of ['yanyana', 'belge']) {
    const { host, unmount } = openReview(layout, options);
    try {
      const bar = host.querySelector('.ers-review-bar');
      assert.match(bar.textContent, /2 işaretli ifade için karar bekleniyor/u);
      assert.equal(statement(host), null);
      assert.throws(() => button('Raporu onayla', host));
      click(button('İşaretli kaydı göster', bar));
      if (layout === 'yanyana') {
        assert.ok(document.activeElement.closest('.ers-claim-issue.is-acik'));
        click(button('İşaretli kaydı göster', bar));
        assert.ok(document.activeElement.closest('.ers-claim-issue.is-acik'), 'aynı bölümde kayda dönülür');
      }
      assert.ok(document.activeElement.closest('.ers-claim-issue.is-acik'));
      const opened = layout === 'belge' ? document.activeElement.closest('.ers-review-part').querySelector('[id^="ers-review-section-title"]') : host.querySelector('#ers-review-section-title');
      assert.equal(opened.textContent.replace(/^\d+/u, ''), 'Riskler', layout);
      click(button('İnceledim, kararımı verdim', host.querySelector('.ers-review-card, .ers-review-part:nth-child(2)')));
      assert.match(bar.textContent, /1 işaretli ifade için karar bekleniyor/u);
      click(button('İşaretli kaydı göster', bar));
      if (layout === 'belge') assert.equal(document.activeElement, host.querySelector('.is-report .ers-claim-issue.is-acik button:not(:disabled)'));
      else {
        assert.equal(document.getElementById('ers-review-tab-rapor').getAttribute('aria-selected'), 'true');
        assert.equal(document.activeElement, host.querySelector('#ers-review-panel-rapor .ers-claim-issue.is-acik button:not(:disabled)'));
      }
      click(button('İnceledim, kararımı verdim', host.querySelector('.ers-approval')));
      assert.ok(statement(host), 'bütün kararlar verilince beyan açılır');
    } finally { unmount(); }
  }
});

test('belge düzeninde bölümler sırayla akar, kanıt kendi bölümünün altında açılır', async () => {
  const { host, unmount, press } = openReview('belge', { reviewed: ['faaliyetler'] });
  try {
    const parts = [...host.querySelectorAll('.ers-review-part')];
    assert.deepEqual(parts.map((part) => part.querySelector('h4').textContent), ['01Faaliyetler', '02Riskler', '03Sonuç', 'Raporun geneli']);
    assert.equal(new Set([...host.querySelectorAll('[id]')].map(({ id }) => id)).size, host.querySelectorAll('[id]').length, 'kimlikler yinelenmez');
    click(button('Yetkili kanıtlar (1)', parts[1]));
    assert.match(parts[1].textContent, /Riskler dayanağı/u);
    assert.doesNotMatch(parts[0].textContent + parts[2].textContent, /dayanağı/u);
    const tuval = host.querySelector('.ers-canvas');
    tuval.style.overflowY = 'auto';
    tuval.getBoundingClientRect = () => ({ top: 100, bottom: 500 });
    parts[1].querySelector('h4').getBoundingClientRect = () => ({ top: 650, bottom: 670 });
    click(button('Sıradaki bölüme git', host));
    assert.equal(tuval.scrollTop, 550, 'yalnızca raporun kendi kaydırma alanı taşınır');
    assert.equal(document.activeElement, parts[1].querySelector('h4'));
    await press('Bu bölümü inceledim');
    assert.equal(host.querySelector('.ers-visually-hidden[role="status"]').textContent, 'Riskler incelendi.');
    await press('Bu bölümü inceledim');
    assert.equal(host.querySelector('.ers-visually-hidden[role="status"]').textContent, 'Bütün bölümler incelendi.');
    assert.throws(() => button('Sıradaki bölüme git', host));
  } finally { unmount(); }
});
