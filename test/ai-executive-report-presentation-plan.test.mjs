import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

/**
 * Bilgin Aşama 4I-E3A — Yapılandır ekranındaki sunum kartı ve "Rapor planı". Plan yalnızca yapılandırmadan
 * türetilir; burada hem saf durum işlevleri hem de gerçek Stüdyo akışından alınmış kompozisyon fikstürleriyle
 * tutarlılık ve DOM davranışı sınanır.
 */

const { defaultStudioConfig, STUDIO_DETAIL_EVIDENCE_LIMITS } = await import('../src/domain/ai/report/reportStudioConfig.js');
const { REPORT_SERVER_BLOCKS_BY_ROLE } = await import('../src/domain/ai/report/reportComposition.js');
const { REPORT_SOURCE_LIMITS } = await import('../src/domain/ai/report/reportSources.js');
const { STUDIO_PRESENTATION_COMPONENTS, studioPresentationComponents, summarizeStudioConfig } = await import('../src/features/ai/reports/executive/studioModel.js');
const { structureReportPlan, structureSourceAvailability } = await import('../src/features/ai/reports/executive/studioStructureModel.js');
const { StudioConfigure } = await import('../src/features/ai/reports/executive/StudioConfigure.jsx');

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const CANONICAL = ['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyetler', 'riskler', 'oncelikler', 'genel_sonuc'];
const HEADINGS = { appendixHeading: 'Ekler', hasIndicatorCards: true };

function config(overrides = {}) {
  const base = defaultStudioConfig();
  base.istek.kapsam = { tur: 'ekip', kimlikler: ['tum_ekip'] };
  return {
    ...base, ...overrides,
    istek: { ...base.istek, ...overrides.istek },
    sunum: { ...base.sunum, ...overrides.sunum },
    yazim: { ...base.yazim, ...overrides.yazim }
  };
}

const states = (value) => Object.fromEntries(studioPresentationComponents(value, HEADINGS).map((item) => [item.kimlik, item.durum]));
const planOf = (value, headings = HEADINGS, options) => structureReportPlan(value, value.istek.kapsam?.tur ?? null, headings, options);

test('sunum bileşenleri: anlatı odaklı sunumda yalnızca kaynak notu kalır, ekler hiçbir ayrıntıda açılmaz', () => {
  for (const ayrinti of ['kisa', 'standart', 'kapsamli']) {
    assert.deepEqual(states(config({ istek: { ayrinti }, sunum: { gorseller: 'duzyazi_agirlikli' } })),
      { gosterge_kartlari: 'yok', sekil_1: 'yok', tablo_1: 'yok', ek_a: 'yok', kaynak_notu: 'dahil' });
  }
  assert.deepEqual(STUDIO_PRESENTATION_COMPONENTS.map(({ kimlik }) => kimlik), ['gosterge_kartlari', 'sekil_1', 'tablo_1', 'ek_a', 'kaynak_notu']);
});

test('sunum bileşenleri: dengeli ve veri zengin sunumda veriye bağlı bileşenler sayı uydurmadan koşullu gösterilir', () => {
  assert.deepEqual(states(config()), { gosterge_kartlari: 'kosullu', sekil_1: 'kosullu', tablo_1: 'kosullu', ek_a: 'yok', kaynak_notu: 'dahil' });
  assert.equal(states(config({ istek: { ayrinti: 'kapsamli' } })).ek_a, 'kosullu', 'Kapsamlı ayrıntı dengeli sunumda ekleri açar.');
  assert.equal(states(config({ sunum: { gorseller: 'ayrintili' } })).ek_a, 'kosullu');
  const closed = studioPresentationComponents(config({ sunum: { gorseller: 'ayrintili', ekler: false } }), HEADINGS).find((item) => item.kimlik === 'ek_a');
  assert.deepEqual([closed.durum, closed.aciklama], ['yok', 'Ekler kapatıldı.']);
  const unavailable = studioPresentationComponents(config(), HEADINGS).find((item) => item.kimlik === 'ek_a');
  assert.match(unavailable.aciklama, /Veri zengin sunum ya da Kapsamlı ayrıntı/u);
  for (const item of studioPresentationComponents(config({ sunum: { gorseller: 'ayrintili' } }), HEADINGS)) {
    assert.doesNotMatch(item.aciklama, /\d{2,}/u, 'Açıklamalar sayı önizlemesi içermez.');
    assert.ok(Object.isFrozen(item));
  }
});

test('rapor planı: varsayılan akıllı yapıda kurumsal sıra, isteğe bağlı bölümler kanıta bağlı ve sunucu bölümleri sonda', () => {
  const plan = planOf(config());
  assert.deepEqual(plan.map(({ kimlik }) => kimlik), [...CANONICAL, 'kaynak_ve_yontem', 'ekler']);
  assert.deepEqual(plan.map(({ durum }) => durum), ['acik', 'acik', 'acik', 'kanit_varsa', 'kanit_varsa', 'acik', 'acik', 'kapali']);
  assert.deepEqual(plan.find((section) => section.kimlik === 'yonetici_degerlendirmesi').bilesenler.map(({ kimlik }) => kimlik), ['gosterge_kartlari']);
  assert.deepEqual(plan.find((section) => section.kimlik === 'one_cikan_gelismeler').bilesenler.map(({ kimlik }) => kimlik), ['sekil_1']);
  assert.deepEqual(plan.find((section) => section.kimlik === 'faaliyetler').bilesenler.map(({ kimlik }) => kimlik), ['tablo_1']);
  assert.deepEqual(plan.at(-2).bilesenler.map(({ kimlik, durum }) => [kimlik, durum]), [['kaynak_notu', 'dahil']]);
  assert.deepEqual(plan.at(-1).bilesenler, []);
  assert.ok(Object.isFrozen(plan) && plan.every((section) => Object.isFrozen(section) && Object.isFrozen(section.bilesenler)));
});

test('rapor planı: bileşen yerleri belge üreticisinin rol tablosundan okunur, ikinci bir yerleşim kuralı yoktur', () => {
  const plan = planOf(config({ sunum: { gorseller: 'ayrintili' } }));
  const roles = { yonetici_degerlendirmesi: 'yonetici_degerlendirmesi', one_cikan_gelismeler: 'one_cikan_gelismeler', faaliyetler: 'faaliyet_ilerleme' };
  for (const section of plan.filter((item) => !item.sunucu)) {
    const expected = (REPORT_SERVER_BLOCKS_BY_ROLE[roles[section.kimlik]] ?? []);
    assert.deepEqual(section.bilesenler.map(({ kimlik }) => kimlik), section.durum === 'kapali' ? [] : expected, section.kimlik);
  }
  assert.deepEqual(plan.at(-1).bilesenler.map(({ kimlik, durum }) => [kimlik, durum]), [['ek_a', 'kosullu']]);
  assert.equal(plan.at(-1).durum, 'kanit_varsa');
});

test('rapor planı: özel kipte başlık, sıra, özel bölüm, kaynak ataması ve kapatılan bölüm yapılandırmadan yansır', () => {
  const value = config({ yazim: { kapali_bolumler: ['oncelikler'] } });
  value.yapi = { kip: 'ozel', yaklasim: 'proje', bolumler: [
    { kimlik: 'yonetici_degerlendirmesi', baslik: 'Kurul İçin Özet' }, { kimlik: 'faaliyetler' }, { kimlik: 'one_cikan_gelismeler' },
    { kimlik: 'riskler' }, { kimlik: 'oncelikler' }, { kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik ve Lisanslar' },
    { kimlik: 'ozel_2', rol: 'faaliyet_ilerleme', baslik: '' }, { kimlik: 'genel_sonuc' }
  ], kaynak_esleme: [{ kaynak: 'Y1', karar: 'ata', bolumler: ['ozel_1', 'riskler'] }, { kaynak: 'Y2', karar: 'ata', bolumler: ['ozel_1'] }, { kaynak: 'Y3', karar: 'haric' }] };
  const sources = { oturum: 'guncel', belgeKimlikleri: ['Y1', 'Y2', 'Y3'], belgeSayisi: 3, dogrulandi: true, sureSonu: 1000 };
  const plan = planOf(value, HEADINGS, { availability: structureSourceAvailability(value, sources, true, 'guncel', 0) });
  assert.deepEqual(plan.map(({ kimlik }) => kimlik), ['yonetici_degerlendirmesi', 'faaliyetler', 'one_cikan_gelismeler', 'riskler', 'oncelikler', 'ozel_1', 'ozel_2', 'genel_sonuc', 'kaynak_ve_yontem', 'ekler']);
  const byId = Object.fromEntries(plan.map((section) => [section.kimlik, section]));
  assert.equal(byId.yonetici_degerlendirmesi.baslik, 'Kurul İçin Özet');
  assert.deepEqual([byId.riskler.durum, byId.riskler.kaynakSayisi], ['acik', 1], 'Kaynak atanan isteğe bağlı bölüm açık sayılır.');
  assert.deepEqual([byId.oncelikler.durum, byId.oncelikler.bilesenler], ['kapali', []]);
  assert.deepEqual([byId.ozel_1.ozel, byId.ozel_1.kaynakSayisi, byId.ozel_1.bilesenler], [true, 2, []]);
  assert.deepEqual([byId.ozel_2.baslik, byId.ozel_2.bilesenler], ['', []], 'Özel bölüm faaliyet rolünde de olsa Tablo 1 kurumsal bölümde kalır.');
  assert.deepEqual(byId.faaliyetler.bilesenler.map(({ kimlik }) => kimlik), ['tablo_1']);
});

test('rapor planı: gerçek Stüdyo akışından alınan v1 ve v2 kompozisyonlarıyla bölüm sırası ve sunucu blokları uyuşur', () => {
  const generationConfig = config({ sunum: { gorseller: 'ayrintili' } });
  const custom = config({ sunum: { gorseller: 'ayrintili' } });
  custom.yapi = { kip: 'ozel', yaklasim: 'proje', bolumler: [...CANONICAL.slice(0, -1).map((kimlik) => ({ kimlik })),
    { kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik ve Lisanslar', amac: 'Bekleyen kararlar' }, { kimlik: 'genel_sonuc' }],
  kaynak_esleme: [{ kaynak: 'Y1', karar: 'ata', bolumler: ['ozel_1'] }] };
  for (const [name, value] of [['executive-report-component-composition-v1.json', generationConfig], ['executive-report-component-composition-v2.json', custom]]) {
    const composition = fixture(name);
    const plan = planOf(value);
    const planIds = plan.map(({ kimlik }) => kimlik);
    const positions = composition.bolumler.map(({ kimlik }) => planIds.indexOf(kimlik));
    assert.ok(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])), `${name}: sıra`);
    for (const section of composition.bolumler) {
      const planned = plan.find((item) => item.kimlik === section.kimlik);
      const offered = new Set(planned.bilesenler.map(({ kimlik }) => kimlik));
      for (const block of section.bloklar.filter((item) => item.sahip === 'sunucu')) {
        assert.ok(offered.has(block.icerik), `${name}: ${section.kimlik} içindeki ${block.icerik} planda olmalı`);
      }
    }
    const missing = plan.filter((item) => !composition.bolumler.some((section) => section.kimlik === item.kimlik));
    assert.ok(missing.every((item) => item.durum === 'kanit_varsa' || item.durum === 'kapali'), `${name}: yazılmayan bölümler yalnızca kanıta bağlı ya da kapalı olabilir`);
  }
});

function mountConfigure(initial, extra = {}) {
  const options = { yapiBasliklari: HEADINGS, modeller: [{ kimlik: 'otomatik', etiket: 'Otomatik' }], kapsam: { ekip: [{ deger: 'tum_ekip', etiket: 'Tüm ekip' }] }, ...extra.options };
  function Fixture() {
    const [value, onChange] = React.useState(initial);
    return React.createElement(StudioConfigure, { config: value, options, onChange, now: Date.parse('2026-12-02'),
      loadingDraft: extra.loadingDraft ?? false, sources: extra.sources, placementSession: extra.placementSession,
      onSourcesChange: extra.sources ? () => {} : null });
  }
  return mountDom(Fixture);
}

const optionByValue = (host, value) => host.querySelector(`input[type="radio"][value="${value}"]`);
const componentState = (host, label) => [...host.querySelectorAll('.ers-component')].find((item) => item.querySelector('strong').textContent === label)
  ?.querySelector('.ers-component-state').textContent;

test('sunum kartı ve plan şablonda bulunmayan ekleri, tanımsız kartları ve tek proje tablosunu göstermez', () => {
  for (const tur of ['proje', 'projeler']) {
    const value = config({ istek: { kapsam: { tur, kimlikler: ['PRJ-KUZEY'] }, ayrinti: 'kapsamli' } });
    const headings = { appendixHeading: null, hasIndicatorCards: false };
    const view = mountConfigure(value, { options: { yapiBasliklari: headings } });
    try {
      for (const label of ['Gösterge kartları', 'Tablo 1 · Proje tablosu', 'Ek A · Görev tablosu']) {
        assert.equal(componentState(view.host, label), 'Bu sunumda yok');
      }
      assert.match(view.host.querySelector('.ers-presentation').textContent, /Kurumsal şablon ekleri desteklemiyor/u);
      assert.match(view.host.querySelector('.ers-summary').textContent, /Şablonda ek desteği yok/u);
      const appendix = view.host.querySelector('.ers-presentation [role="switch"]');
      assert.equal(appendix.getAttribute('aria-checked'), 'false');
      assert.equal(appendix.disabled, true);
      const disable = button('Ek tercihini kapat', view.host);
      click(disable);
      assert.equal(view.host.contains(disable), false);
      assert.equal(appendix.getAttribute('aria-checked'), 'false');
      assert.equal(appendix.disabled, true);
      assert.match(view.host.querySelector('.ers-summary').textContent, /Ekler kapalı/u);
      assert.equal(view.host.querySelector('.ers-plan-item:last-child').textContent.includes('Bu sunumda yok'), true);
      assert.doesNotMatch(view.host.querySelector('.ers-plan').textContent, /Kartlar|Tablo 1|Ek A/u);
    } finally { view.unmount(); }
  }
  const multi = config({ istek: { kapsam: { tur: 'projeler', kimlikler: ['PRJ-KUZEY', 'PRJ-MELTEM'] } } });
  assert.equal(states(multi).tablo_1, 'kosullu');
  assert.equal(states(config()).tablo_1, 'kosullu');
});

test('ek özeti yükleme durumunu ayırır ve doğrulanmış ayrıntı düzeyini kullanır', () => {
  const raw = config();
  const normalized = config({ istek: { ayrinti: 'kapsamli' } });
  const summary = (options, value = normalized) => summarizeStudioConfig(raw, { options, normalized: value }).at(-1).deger;
  assert.match(summary(null), /Ekler, uygun görev varsa · Şablon seçenekleri bekleniyor/u);
  assert.match(summary({ yapiBasliklari: null }), /Ek desteği doğrulanamadı/u);
  assert.match(summary({ yapiBasliklari: { appendixHeading: null } }), /Şablonda ek desteği yok/u);
  assert.match(summary({ yapiBasliklari: HEADINGS }), /Ekler, uygun görev varsa$/u);
  assert.match(summary(null, raw), /Ekler uygulanmaz/u);
  assert.match(summary(null, config({ sunum: { ekler: false } })), /Ekler kapalı/u);
});

test('rapor planı doğrulanmamış ya da önceki oturumda kalmış atamayı geçerli saymaz', () => {
  const value = config({ yapi: { kip: 'ozel', yaklasim: 'faaliyet', kaynak_esleme: [{ kaynak: 'Y1', karar: 'ata', bolumler: ['riskler'] }] } });
  const sources = { oturum: 'guncel', belgeKimlikleri: ['Y1'], belgeSayisi: 1, ekBilgi: '', dogrulandi: true, sureSonu: 1000 };
  const availability = structureSourceAvailability(value, sources, true, 'eski', 0);
  assert.deepEqual(availability.staleIds, ['Y1']);
  const risk = (status) => planOf(value, undefined, { availability: status }).find(({ kimlik }) => kimlik === 'riskler');
  assert.deepEqual([risk(availability).durum, risk(availability).kaynakSayisi], ['kanit_varsa', 0]);
  assert.equal(risk(structureSourceAvailability(value, { ...sources, dogrulandi: false }, true, 'guncel', 0)).kaynakSayisi, 0);
  assert.equal(risk(structureSourceAvailability(value, sources, true, 'guncel', 0)).kaynakSayisi, 1);
  assert.equal(risk(undefined).kaynakSayisi, 0);
  assert.equal(value.yapi.kaynak_esleme.length, 1);
});

test('kaynak kullanılabilirliği planı, yerleşim özetini ve zorunluluk göstergelerini birlikte günceller', () => {
  const value = config({ yapi: { kip: 'ozel', yaklasim: 'faaliyet', kaynak_esleme: [{ kaynak: 'Y1', karar: 'ata', bolumler: ['riskler'] }] } });
  const current = { oturum: 'guncel', belgeKimlikleri: ['Y1'], belgeSayisi: 1, ekBilgi: '', dogrulandi: true, sureSonu: Infinity };
  for (const [sources, placementSession, available] of [
    [current, 'guncel', true],
    [current, 'eski', false],
    [{ ...current, belgeKimlikleri: [], belgeSayisi: 0 }, 'guncel', false],
    [{ ...current, sureSonu: 0 }, 'guncel', false],
    [{ ...current, dogrulandi: false }, 'guncel', false]
  ]) {
    const view = mountConfigure(value, { sources, placementSession, options: { kaynaklar: { durum: 'acik' } } });
    try {
      click(view.host.querySelector('.ers-advanced-toggle'));
      const plan = [...view.host.querySelectorAll('.ers-plan-item')].find((item) => item.textContent.includes('Riskler'));
      assert.equal(plan.textContent.includes('Kanıt varsa'), !available);
      assert.equal(view.host.querySelector('.ers-summary').textContent.includes('1 kaynak bölüme atandı'), available);
      assert.equal(view.host.querySelector('[aria-label="Zorunlu bölümler"]').textContent.includes('Riskler'), available);
      assert.equal(view.host.querySelector('input[data-ers-focus="riskler:baslik"]').closest('li').textContent.includes('Atanan kaynak:'), available);
      const optional = [...view.host.querySelectorAll('#ers-advanced-panel [role="switch"]')]
        .find((control) => document.getElementById(control.getAttribute('aria-labelledby')).textContent.startsWith('Riskler'));
      assert.equal(optional.disabled, true, 'Kayıtlı yerleşim kararı açıkça çözülmeli.');
    } finally { view.unmount(); }
  }
});

test('rapor planı geçersiz ek bilgiyi saymaz ve yönetici atamasını korur', () => {
  const value = config({ yapi: { kip: 'ozel', yaklasim: 'faaliyet', kaynak_esleme: [{ kaynak: 'Y0', karar: 'ata', bolumler: ['riskler'] }] } });
  const decision = structuredClone(value.yapi.kaynak_esleme);
  for (const [ekBilgi, expected] of [['İncelenecek risk.', ['acik', 1]], ['x'.repeat(REPORT_SOURCE_LIMITS.maxNoteChars + 1), ['kanit_varsa', 0]],
    ['Düzeltilen risk.', ['acik', 1]]]) {
    const availability = structureSourceAvailability(value, { ekBilgi }, true, null, 0);
    const risk = planOf(value, HEADINGS, { availability }).find(({ kimlik }) => kimlik === 'riskler');
    assert.deepEqual([risk.durum, risk.kaynakSayisi], expected);
    assert.deepEqual(availability.staleIds, []);
    assert.deepEqual(value.yapi.kaynak_esleme, decision);
  }
});

test('Yapılandır: sunum kartı gelişmiş panel açılmadan görünür ve seçim bileşen durumlarını anında günceller', () => {
  const view = mountConfigure(config());
  try {
    assert.equal(view.host.querySelector('#ers-advanced-panel'), null);
    const card = view.host.querySelector('.ers-presentation');
    assert.ok(card, 'Sunum kartı ana sütunda görünür.');
    assert.equal(document.getElementById(card.getAttribute('aria-labelledby')).textContent, 'Sunum ve kapak');
    assert.equal(componentState(view.host, 'Gösterge kartları'), 'Veriye bağlı');
    assert.equal(componentState(view.host, 'Ek A · Görev tablosu'), 'Bu sunumda yok');
    assert.equal(componentState(view.host, 'Kaynak ve yöntem notu'), 'Dahil');
    const appendix = card.querySelector('[role="switch"]');
    assert.equal(appendix.disabled, true);
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    click(optionByValue(view.host, 'duzyazi_agirlikli'));
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    assert.deepEqual([...view.host.querySelectorAll('.ers-component-state')].map((item) => item.textContent),
      ['Bu sunumda yok', 'Bu sunumda yok', 'Bu sunumda yok', 'Bu sunumda yok', 'Dahil']);
    click(optionByValue(view.host, 'ayrintili'));
    assert.equal(componentState(view.host, 'Ek A · Görev tablosu'), 'Veriye bağlı');
    assert.equal(appendix.disabled, false);
    assert.equal(appendix.getAttribute('aria-checked'), 'true');
    assert.ok([...card.querySelectorAll('.ers-anatomy')].every((item) => item.getAttribute('aria-hidden') === 'true'), 'Şematik çizim ekran okuyucudan gizlidir.');
    assert.equal(view.host.querySelector('.ers-advanced-toggle .ers-count'), null, 'Sunum tercihi artık gelişmiş sayaçta sayılmaz.');
    assert.doesNotMatch(view.host.querySelector('.ers-advanced-copy small').textContent, /sunum|kapak/u);
    assert.match(view.host.querySelector('.ers-summary').textContent, /Veri zengin/u, 'Yan özet aynı durumu gösterir.');
  } finally { view.unmount(); }
});

test('Yapılandır: ayrıntı kartları sunucunun kanıt sınırlarını gösterir; notlar açılınca not sınırı eklenir', () => {
  const view = mountConfigure(config());
  try {
    const meta = () => [...view.host.querySelectorAll('.ers-option-meta')].map((item) => item.textContent);
    assert.deepEqual(meta(), ['kisa', 'standart', 'kapsamli'].map((level) => `Anlatı için en çok ${STUDIO_DETAIL_EVIDENCE_LIMITS[level].maxSelectedTasks} görev`));
    assert.deepEqual(meta(), ['Anlatı için en çok 24 görev', 'Anlatı için en çok 45 görev', 'Anlatı için en çok 60 görev']);
    click(view.host.querySelector('.ers-advanced-toggle'));
    const notes = [...view.host.querySelectorAll('[role="switch"]')].find((control) => document.getElementById(control.getAttribute('aria-labelledby')).textContent.startsWith('Bu rapor için yetkili görev notlarını'));
    click(notes);
    assert.deepEqual(meta(), ['Anlatı için en çok 24 görev · 16 not', 'Anlatı için en çok 45 görev · 30 not', 'Anlatı için en çok 60 görev · 40 not']);
  } finally { view.unmount(); }
});

test('Yapılandır: rapor planı bölümleri, kanıta bağlı ve kapalı bölümleri metinle ayırır, kapatma planı günceller', () => {
  const view = mountConfigure(config({ sunum: { gorseller: 'ayrintili' } }));
  try {
    const items = () => [...view.host.querySelectorAll('.ers-plan-item')];
    const titles = () => items().map((item) => item.querySelector('.ers-plan-title').textContent);
    assert.equal(titles().length, 8);
    assert.deepEqual(titles().slice(-2), ['Kaynak ve Yöntem Notu', 'Ekler']);
    const risk = items().find((item) => item.querySelector('.ers-plan-title').textContent.startsWith('Riskler'));
    assert.match(risk.textContent, /Kanıt varsa/u);
    const first = items()[0];
    assert.equal(first.querySelector('.ers-plan-index').textContent, '01');
    assert.match(first.textContent, /Anlatı.*Kartlar \(veriye bağlı\)/u);
    click(view.host.querySelector('.ers-advanced-toggle'));
    const switches = [...view.host.querySelectorAll('[role="switch"]')];
    const label = (control) => document.getElementById(control.getAttribute('aria-labelledby')).textContent;
    click(switches.find((control) => label(control).startsWith('Riskler')));
    const closed = items().find((item) => item.querySelector('.ers-plan-title').textContent.startsWith('Riskler'));
    assert.ok(closed.classList.contains('is-kapali'));
    assert.match(closed.textContent, /Kapalı/u);
    assert.equal(closed.querySelector('.ers-plan-index').textContent, '–');
    assert.equal(items().find((item) => item.querySelector('.ers-plan-title').textContent.startsWith('Önümüzdeki')).querySelector('.ers-plan-index').textContent, '04',
      'Kapalı bölüm numaralandırmaya girmez.');
    click(switches.find((control) => label(control) === 'Ekler'));
    assert.match(items().at(-1).textContent, /Bu sunumda yok/u);
  } finally { view.unmount(); }
});

test('Yapılandır: stil başlıkları yüklenemezse plan gösterilmez; taslak okunurken plan meşgul durumunu bildirir', () => {
  const withoutStyle = mountConfigure(config({ sunum: { gorseller: 'ayrintili' } }), { options: { yapiBasliklari: null } });
  try {
    assert.equal(withoutStyle.host.querySelector('.ers-plan'), null);
    assert.match(withoutStyle.host.textContent, /Kurumsal rapor stili yüklenemediği için/u);
    assert.ok(withoutStyle.host.querySelector('.ers-presentation'), 'Sunum tercihi stil yüklenmese de seçilebilir.');
    assert.equal(componentState(withoutStyle.host, 'Ek A · Görev tablosu'), 'Bu sunumda yok');
    const appendix = withoutStyle.host.querySelector('.ers-presentation [role="switch"]');
    assert.equal(appendix.disabled, true);
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    assert.match(appendix.textContent, /Kurumsal şablonun ek desteği doğrulanamadı/u);
    assert.match(withoutStyle.host.querySelector('.ers-summary').textContent, /Ek desteği doğrulanamadı/u);
    assert.equal(withoutStyle.host.querySelector('.ers-presentation .ers-anatomy .is-appendix'), null);
  } finally { withoutStyle.unmount(); }
  const loading = mountConfigure(config(), { loadingDraft: true });
  try {
    const plan = loading.host.querySelector('.ers-plan');
    assert.equal(plan.querySelector('.ers-plan-list').getAttribute('aria-busy'), 'true');
    const status = plan.querySelector('[role="status"]');
    assert.match(status.textContent, /okunuyor/u);
    assert.equal(status.closest('[aria-busy="true"]'), null);
  } finally { loading.unmount(); }
  const noScope = config();
  noScope.istek.kapsam = null;
  const empty = mountConfigure(noScope);
  try {
    assert.match(empty.host.querySelector('.ers-plan').textContent, /Kapsam seçilmedi/u);
    assert.equal(button('Rapor oluştur', empty.host).disabled, true);
  } finally { empty.unmount(); }
});

test('Yapılandır: güvenilmez uzun özel bölüm başlığı planda yalnızca metin olarak gösterilir', () => {
  const value = config();
  const heading = '<b>Uzun</b> başlık '.repeat(5).trim();
  value.yapi = { kip: 'ozel', yaklasim: null, bolumler: [...CANONICAL.slice(0, -1).map((kimlik) => ({ kimlik })),
    { kimlik: 'ozel_1', rol: 'ozel', baslik: heading }, { kimlik: 'genel_sonuc' }] };
  const view = mountConfigure(value);
  try {
    const custom = [...view.host.querySelectorAll('.ers-plan-item')].find((item) => item.classList.contains('is-custom'));
    assert.equal(custom.querySelector('.ers-plan-title').textContent, heading);
    assert.equal(custom.querySelector('b'), null, 'Biçimlendirme işlenmez.');
    assert.match(custom.textContent, /Özel bölüm/u);
  } finally { view.unmount(); }
});
