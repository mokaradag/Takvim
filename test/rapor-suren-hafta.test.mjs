/**
 * Yönetici Raporu'nda süren hafta: varsayılan dönem içinde bulunulan takvim haftasıdır. Belge ve yazar dönemin
 * sürdüğünü bilir; süren hafta tam bir haftayla karşılaştırılmaz ve başka açık dönem kabul edilmez. Veri sentetiktir.
 */
import './helpers/clientDomHarness.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { click } from './helpers/clientDomHarness.mjs';
import { mountConfigureStage } from './helpers/studioConfigureHarness.mjs';
import { studioGateway, withStudioStack } from './helpers/executiveStudioHarness.mjs';
import { ReportRequestError, isOngoingReportPeriod, validateExecutiveReportRequest } from '../src/domain/ai/report/reportRequest.js';
import { defaultStudioConfig } from '../src/domain/ai/report/reportStudioConfig.js';

const { generateStudioDraft } = await import('../src/server/ai/report/reportStudioService.js');

// Sentetik kayıtların haftası 2–8 Kasım 2026; pazar akşamı hafta hâlâ sürer, pazartesi sabahı kapanmıştır.
const PAZAR = '2026-11-08T18:00:00+03:00';
const PAZARTESI = '2026-11-09T08:30:00+03:00';
const HAFTA = { baslangic: '2026-11-02', bitis: '2026-11-08' };
const KAPSAM = { tur: 'ekip', kimlikler: ['tum_ekip'] };
const SURUYOR = /Rapor dönemi veri anında sürmektedir; dönem ölçüleri yalnızca veri anına kadar olan kayıtları kapsar\./u;

const istek = (ek, now) => validateExecutiveReportRequest({ rapor_turu: 'haftalik', kapsam: KAPSAM, ...ek }, { now, studioTeamSelectors: true });
const aralik = ({ donem: { baslangic, bitis } }) => ({ baslangic, bitis });
const ayarla = (ek = {}) => { const config = defaultStudioConfig(); return { ...config, istek: { ...config.istek, kapsam: KAPSAM, ...ek } }; };

async function rapor(now, config = ayarla()) {
  const gateway = studioGateway();
  return withStudioStack({ now, gateway }, async ({ deps }) => {
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: config } });
    const plan = gateway.calls[0].messages[1].content;
    return { taslak, meta: JSON.parse(plan.slice(plan.indexOf('\n{') + 1)).rapor };
  });
}

test('süren hafta pazartesiden pazara rapora açıktır; ertesi gün kapanmış dönem olur', () => {
  for (const now of ['2026-11-02T00:00:00+03:00', '2026-11-04T12:00:00+03:00', '2026-11-08T23:59:59+03:00']) {
    assert.deepEqual(aralik(istek({ donem: 'this_week' }, now)), HAFTA, now);
    assert.deepEqual(aralik(istek({ donem: HAFTA }, now)), HAFTA, `${now}: açık tarih çifti`);
  }
  assert.deepEqual(aralik(istek({ donem: HAFTA }, PAZARTESI)), HAFTA, 'gösterilen hafta gece yarısından sonra da geçerlidir');
  assert.deepEqual(aralik(istek({}, PAZARTESI)), HAFTA, 'dönem verilmeyen haftalık istek yine geçen haftadır');
  const paket = (veri_ani, rapor_turu = 'haftalik') => ({ veri_ani, istek: { rapor_turu, donem: HAFTA } });
  assert.equal(isOngoingReportPeriod(paket(PAZAR)), true);
  assert.equal(isOngoingReportPeriod(paket(PAZARTESI)), false);
  assert.equal(isOngoingReportPeriod(paket(PAZAR, 'ozel')), false);
});

test('süren hafta karşılaştırılmaz; istemci kapanmış dönem seçmeyi söyler', () => {
  for (const ek of [{ karsilastirma: 'onceki_donem' }, { karsilastirma: 'ozel_donem', karsilastirma_donemi: { baslangic: '2026-10-26', bitis: '2026-11-01' } }]) {
    assert.throws(() => istek({ donem: 'this_week', ...ek }, PAZAR), (error) => error instanceof ReportRequestError
      && error.code === 'REPORT_INVALID_COMPARISON' && error.details[0] === '$.karsilastirma:open_period' && /henüz bitmedi/u.test(error.message));
    assert.doesNotThrow(() => istek({ donem: HAFTA, ...ek }, PAZARTESI), 'aynı hafta kapanınca karşılaştırılır');
  }
});

test('varsayılan ayarla üretilen rapor süren haftayı yazara ve kaynak notuna bildirir', async () => {
  const suren = await rapor(PAZAR);
  assert.deepEqual(aralik(suren.taslak.yapilandirma.istek), HAFTA);
  assert.match(suren.meta.donem_durumu, /sürüyor/u);
  assert.match(suren.taslak.sunum.kaynakNotu, SURUYOR);
  const kapanan = await rapor(PAZARTESI, ayarla({ donem: HAFTA }));
  assert.equal(Object.hasOwn(kapanan.meta, 'donem_durumu'), false, 'kapanmış dönemde istem değişmez');
  assert.doesNotMatch(kapanan.taslak.sunum.kaynakNotu, SURUYOR);
});

test('Bu hafta ilk ve seçili kısayoldur; Haftalık seçilince yine o gelir', () => {
  const view = mountConfigureStage({ initialConfig: ayarla(), now: Date.parse(PAZAR),
    options: { yapiBasliklari: { appendixHeading: 'Ek A' }, modeller: [{ kimlik: 'otomatik' }], kapsam: { ekip: [{ deger: 'tum_ekip', etiket: 'Bütün ekibim' }] } } });
  try {
    const kisayollar = () => [...view.host.querySelectorAll('.ers-period')];
    const secili = () => kisayollar().filter((dugme) => dugme.getAttribute('aria-pressed') === 'true').map((dugme) => dugme.firstChild.textContent);
    const donemAlani = () => view.host.querySelector('.ers-periods').parentElement.textContent;
    assert.equal(kisayollar()[0].firstChild.textContent, 'Bu hafta');
    assert.deepEqual(secili(), ['Bu hafta']);
    assert.match(donemAlani(), /2–8 Kasım 2026 · Hafta sürüyor/u);
    click(kisayollar().find((dugme) => dugme.textContent.startsWith('Geçen hafta')));
    assert.deepEqual(secili(), ['Geçen hafta']);
    assert.doesNotMatch(donemAlani(), /Hafta sürüyor/u);
    click(view.host.querySelector('input[value="aylik"]'));
    assert.deepEqual(secili(), ['Geçen ay']);
    click(view.host.querySelector('input[value="haftalik"]'));
    assert.deepEqual(secili(), ['Bu hafta']);
  } finally { view.unmount(); }
});

test('özel döneme veya karşılaştırmalı haftaya geçiş son kapalı haftayı seçer', () => {
  const options = { yapiBasliklari: { appendixHeading: 'Ek A' }, modeller: [{ kimlik: 'otomatik' }],
    kapsam: { ekip: [{ deger: 'tum_ekip', etiket: 'Bütün ekibim' }] } };
  const now = Date.parse(PAZAR);
  const view = mountConfigureStage({ initialConfig: ayarla(), options, now });
  try {
    click(view.host.querySelector('input[value="ozel"]'));
    assert.equal(view.host.querySelector('[aria-label="Raporlama dönemi başlangıcı"]').value, '2026-10-26');
    assert.equal(view.host.querySelector('[aria-label="Raporlama dönemi bitişi"]').value, '2026-11-01');
  } finally { view.unmount(); }
  const initialConfig = ayarla({ rapor_turu: 'aylik', karsilastirma: 'onceki_donem' });
  delete initialConfig.istek.donem;
  const monthly = mountConfigureStage({ initialConfig, options, now });
  try {
    click(monthly.host.querySelector('input[value="haftalik"]'));
    assert.equal(monthly.host.querySelector('.ers-period.is-active').firstChild.textContent, 'Geçen hafta');
  } finally { monthly.unmount(); }
});
