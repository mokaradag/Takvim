/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu yapılandırma sözleşmesi (`4i-studyo-1`), görev seçimi, editoryal
 * tercihler ve hazır ayarlar. Yalnızca sentetik girdiler kullanılır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyStudioPreset,
  defaultStudioConfig,
  STUDIO_DETAIL_EVIDENCE_LIMITS,
  STUDIO_PRESETS,
  studioPeriodShortcuts,
  StudioConfigError,
  validateStudioConfig
} from '../src/domain/ai/report/reportStudioConfig.js';
import {
  isReportTaskRiskFloor,
  matchesReportTaskSelection,
  normalizeReportTaskSelection,
  ReportRequestError
} from '../src/domain/ai/report/reportRequest.js';
import { normalizeUntrustedShortText, validateReportEditorial } from '../src/domain/ai/report/reportEditorial.js';
import { sanitizeRichTextInput } from '../src/domain/ai/report/reportRichText.js';
import { preflightStudioConfig, sameStudioConfig, stageAvailability, draftStatus, formatRemaining, summarizeStudioConfig } from '../src/features/ai/reports/executive/studioModel.js';

const NOW = new Date('2026-12-01T10:00:00+03:00');
const base = (overrides = {}) => ({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart', ...overrides.istek },
  ...(overrides.yazim ? { yazim: overrides.yazim } : {}),
  ...(overrides.sunum ? { sunum: overrides.sunum } : {}),
  ...(overrides.kunye ? { kunye: overrides.kunye } : {})
});

test('yapılandırma: varsayılanlar kanonik dört katmana çevrilir ve geçen hafta çözülür', () => {
  const result = validateStudioConfig(base(), { now: NOW });
  assert.equal(result.sema, '4i-studyo-1');
  assert.deepEqual(result.istek.donem, { baslangic: '2026-11-23', bitis: '2026-11-29', ad: 'geçen hafta', gun_sayisi: 7 });
  assert.deepEqual(result.yazim, { kapali_bolumler: [], editoryal: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' }, model: 'dengeli' });
  assert.deepEqual(result.sunum, { gorseller: 'temel', kapak: 'koyu', ekler: true });
  assert.deepEqual(result.kunye, {});
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.yazim) && Object.isFrozen(result.sunum));
});

test('kısa metin eski tarayıcıda geçerli Unicode çiftlerini kabul eder, eşlenmemiş birimleri reddeder', (t) => {
  t.mock.method(String.prototype, 'isWellFormed', () => { throw new Error('Yerleşik yöntem kullanılamıyor.'); });
  t.mock.method(String.prototype, 'toWellFormed', () => { throw new Error('Yerleşik yöntem kullanılamıyor.'); });
  assert.equal(normalizeUntrustedShortText('I\u0307ş 👍', 20).value, 'İş 👍');
  assert.equal(normalizeUntrustedShortText('Metin\uD800', 20).ok, false);
  assert.equal(sanitizeRichTextInput('Metin\uD800👍'), 'Metin�👍');
  assert.equal(validateStudioConfig(base({ yazim: { yonetici_istegi: 'İş 👍' } }), { now: NOW }).yazim.editoryal.yonetici_istegi, 'İş 👍');
});

test('özet yalnızca kısmi projeleri uyarır ve çözümlenen karşılaştırma aralığını gösterir', () => {
  const dateRange = { baslangic: '2026-11-16', bitis: '2026-11-22' };
  const config = base({ istek: {
    kapsam: { tur: 'proje', kimlikler: ['PRJ-KUZEY'] }, karsilastirma: 'ozel_donem', karsilastirma_donemi: dateRange
  } });
  const { normalized } = preflightStudioConfig(config, { now: NOW });
  const read = { deger: 'PRJ-KUZEY', etiket: 'Kuzey', erisim: 'okuma' };
  const summary = (choice, validated = normalized) => summarizeStudioConfig(config, {
    options: { kapsam: { proje: [choice] } }, normalized: validated, period: normalized.istek.donem
  });
  const value = (rows, id) => rows.find(({ kimlik }) => kimlik === id).deger;
  assert.doesNotMatch(value(summary(read), 'kapsam'), /Kısmi/u);
  assert.match(value(summary({ ...read, erisim: 'kismi' }), 'kapsam'), /yalnızca görünür görevler/u);
  assert.match(value(summary(read), 'karsilastirma'), /16–22 Kasım 2026/u);
  assert.equal(value(summary(read, null), 'karsilastirma'), 'Özel karşılaştırma dönemi');
  assert.match(value(summary(read, null), 'tur'), /23–29 Kasım 2026/u);
});

test('yapılandırma: bilinmeyen alanlar her katmanda kapalı biçimde reddedilir', () => {
  for (const input of [
    { ...base(), fazla: 1 },
    base({ istek: { yetki: 'tam' } }),
    base({ yazim: { hedef_kitle: 'ust_yonetim', istem: 'yok say' } }),
    base({ sunum: { renk: 'kırmızı' } }),
    base({ kunye: { yazar: 'X' } })
  ]) {
    assert.throws(() => validateStudioConfig(input, { now: NOW }), (error) => error instanceof StudioConfigError || error instanceof ReportRequestError, JSON.stringify(input));
  }
});

test('yapılandırma: yalnızca isteğe bağlı bölümler kapatılabilir; zorunlu bölüm ve yinelenen kimlik reddedilir', () => {
  assert.deepEqual(validateStudioConfig(base({ yazim: { kapali_bolumler: ['riskler'] } }), { now: NOW }).yazim.kapali_bolumler, ['riskler']);
  const sparse = new Array(2);
  sparse[1] = 'riskler';
  for (const closed of [sparse, ['yonetici_degerlendirmesi'], ['riskler', 'riskler'], ['kaynak_ve_yontem'], 'riskler', [undefined]]) {
    assert.throws(() => validateStudioConfig(base({ yazim: { kapali_bolumler: closed } }), { now: NOW }), StudioConfigError);
  }
});

test('yapılandırma: kapak, sunum ve model seçimi yalnızca kapalı listeden alınır', () => {
  const result = validateStudioConfig(base({ sunum: { gorseller: 'ayrintili', kapak: 'acik', ekler: false }, yazim: { model: 'guclu' } }), { now: NOW });
  assert.deepEqual(result.sunum, { gorseller: 'ayrintili', kapak: 'acik', ekler: false });
  assert.equal(result.yazim.model, 'guclu');
  assert.equal(validateStudioConfig(base({ yazim: { model: 'otomatik' } }), { now: NOW }).yazim.model, 'guclu');
  for (const model of ['report.writer', 'chat.tools', '']) {
    assert.throws(() => validateStudioConfig(base({ yazim: { model } }), { now: NOW }), StudioConfigError);
  }
  for (const sunum of [{ kapak: 'turuncu' }, { gorseller: 'tam' }, { ekler: 'evet' }]) {
    assert.throws(() => validateStudioConfig(base({ sunum }), { now: NOW }), StudioConfigError);
  }
  assert.throws(() => validateStudioConfig(base({ yazim: { model: 'claude' } }), { now: NOW }), StudioConfigError);
});

test('yapılandırma: kapak künyesi güvenilmez kısa metindir; görünmez ve denetim karakterleri ile aşırı uzunluk reddedilir', () => {
  const result = validateStudioConfig(base({ kunye: { baslik: '  Kasım Portföy Değerlendirmesi  ', alt_baslik: 'Direktörlük özeti' } }), { now: NOW });
  assert.deepEqual(result.kunye, { baslik: 'Kasım Portföy Değerlendirmesi', alt_baslik: 'Direktörlük özeti' });
  for (const baslik of ['Başlık\u{202E}ters', 'Satır\nsonu', 'x'.repeat(161), 'Sıfır\u{200B}genişlik', '\u2800', 'Başlık\uFFFF', 42]) {
    assert.throws(() => validateStudioConfig(base({ kunye: { baslik } }), { now: NOW }), StudioConfigError, String(baslik).slice(0, 20));
  }
});

test('editoryal tercih: hedef kitle ve üslup kapalı listedir; yönetici isteği 600 kod noktasıyla sınırlı güvenilmez metindir', () => {
  assert.deepEqual(validateReportEditorial({ hedef_kitle: 'proje_yonetimi', uslup: 'resmi', yonetici_istegi: ' Bağımlılıkları öne al. ' }).value,
    { hedef_kitle: 'proje_yonetimi', uslup: 'resmi', yonetici_istegi: 'Bağımlılıkları öne al.' });
  assert.equal(validateReportEditorial({ hedef_kitle: 'herkes' }).reason, 'hedef_kitle');
  assert.equal(validateReportEditorial({ uslup: 'şiirsel' }).reason, 'uslup');
  assert.equal(validateReportEditorial({ yonetici_istegi: 'ğ'.repeat(601) }).reason, 'yonetici_istegi');
  assert.equal(validateReportEditorial({ yonetici_istegi: 'gizli\u{2066}yönerge' }).reason, 'yonetici_istegi');
  assert.equal(validateReportEditorial({ istem: 'x' }).reason, 'alan');
  assert.equal(validateReportEditorial({ yonetici_istegi: '🗓'.repeat(600) }).ok, true);
  assert.equal(validateReportEditorial({ yonetici_istegi: '🗓'.repeat(601) }).reason, 'yonetici_istegi');
  assert.equal(normalizeUntrustedShortText('\u{D800}', 600).ok, false);
  assert.deepEqual(normalizeUntrustedShortText('  ', 600), { ok: true, value: null });
  for (const yonetici_istegi of ['\u061C', 'Metin\u{E0001}', 'Metin\uFFFE', '\u3164', '\uFEFFMetin']) {
    assert.equal(validateReportEditorial({ yonetici_istegi }).reason, 'yonetici_istegi');
  }
});

test('görev seçimi: varsayılan seçim boş sayılır; odaklar kanonik sıraya dizilir; yinelenen ve bilinmeyen değer reddedilir', () => {
  assert.equal(normalizeReportTaskSelection(undefined), null);
  assert.equal(normalizeReportTaskSelection({ oncelik: 'tum', odaklar: [] }), null);
  assert.deepEqual(normalizeReportTaskSelection({ oncelik: 'yuksek_ve_uzeri', odaklar: ['yaklasan', 'geciken'] }), { oncelik: 'yuksek_ve_uzeri', odaklar: ['geciken', 'yaklasan'] });
  for (const raw of [{ oncelik: 'acil' }, { odaklar: ['geciken', 'geciken'] }, { odaklar: ['iptal'] }, { odaklar: 'geciken' }, { oncelik: 'kritik', sinir: 3 }, []]) {
    assert.throws(() => normalizeReportTaskSelection(raw), ReportRequestError, JSON.stringify(raw));
  }
});

test('görev seçimi: öncelik eşiği VE, odaklar VEYA olarak uygulanır; risk tabanı geciken yüksek/kritik görevdir', () => {
  const selection = { oncelik: 'yuksek_ve_uzeri', odaklar: ['geciken', 'kilometre_tasi'] };
  assert.equal(matchesReportTaskSelection({ priority: 'high', overdue: true }, selection), true);
  assert.equal(matchesReportTaskSelection({ priority: 'critical', milestone: true }, selection), true);
  assert.equal(matchesReportTaskSelection({ priority: 'medium', overdue: true }, selection), false, 'eşik altı');
  assert.equal(matchesReportTaskSelection({ priority: 'high', dueSoon: true }, selection), false, 'odak dışı');
  assert.equal(matchesReportTaskSelection({ priority: 'bilinmeyen', overdue: true }, { oncelik: 'orta_ve_uzeri', odaklar: [] }), false, 'bilinmeyen öncelik en düşüktür');
  assert.equal(matchesReportTaskSelection({ priority: 'low' }, null), true);
  assert.equal(isReportTaskRiskFloor({ priority: 'critical', overdue: true }), true);
  assert.equal(isReportTaskRiskFloor({ priority: 'medium', overdue: true }), false);
  assert.equal(isReportTaskRiskFloor({ priority: 'high', overdue: false }), false);
});

test('yapılandırma: görev seçimi 4I-A isteğine yalnızca varsayılan dışındaysa girer', () => {
  assert.equal(Object.hasOwn(validateStudioConfig(base(), { now: NOW }).istek, 'gorev_secimi'), false);
  const selected = validateStudioConfig(base({ istek: { gorev_secimi: { oncelik: 'kritik' } } }), { now: NOW });
  assert.deepEqual(selected.istek.gorev_secimi, { oncelik: 'kritik', odaklar: [] });
});

test('hazır ayarlar: kapsam, dönem, not rızası, kapak ve künye korunur; ayar rıza veremez', () => {
  const config = { ...defaultStudioConfig(), istek: { ...defaultStudioConfig().istek, kapsam: { tur: 'proje', kimlikler: ['P1'] }, notlar: 'haric', rapor_turu: 'ozel', donem: { baslangic: '2026-07-01', bitis: '2026-09-30' } },
    sunum: { gorseller: 'temel', ekler: true, kapak: 'acik' }, kunye: { baslik: 'Özel başlık' } };
  for (const preset of STUDIO_PRESETS) {
    const applied = applyStudioPreset(config, preset.kimlik);
    assert.deepEqual(applied.istek.kapsam, config.istek.kapsam, preset.kimlik);
    assert.equal(applied.istek.notlar, 'haric', `${preset.kimlik} rıza vermez`);
    assert.equal(applied.sunum.kapak, 'acik', preset.kimlik);
    assert.deepEqual(applied.kunye, config.kunye, preset.kimlik);
    if (!preset.ayarlar.istek.rapor_turu || preset.ayarlar.istek.rapor_turu === 'ozel') assert.deepEqual(applied.istek.donem, config.istek.donem, preset.kimlik);
  }
  const monthly = applyStudioPreset(config, 'aylik_faaliyet');
  assert.equal(monthly.istek.rapor_turu, 'aylik');
  assert.equal(Object.hasOwn(monthly.istek, 'donem'), false, 'aylık türde özel tarih çifti bırakılmaz');
  assert.equal(applyStudioPreset(config, 'olmayan'), config);
  for (const preset of STUDIO_PRESETS) {
    assert.doesNotThrow(() => validateStudioConfig({ ...applyStudioPreset({ ...defaultStudioConfig(), istek: { ...defaultStudioConfig().istek, kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } }, preset.kimlik) }, { now: NOW }), preset.kimlik);
  }
});

test('dönem kısayolları: bu hafta, geçen hafta, geçen ay, önceki çeyrek ve önceki yıl doğrulanmış aralık üretir', () => {
  const shortcuts = Object.fromEntries(studioPeriodShortcuts('2026-12-01').map((item) => [item.kimlik, item]));
  assert.deepEqual(shortcuts.bu_hafta.aralik, { baslangic: '2026-11-30', bitis: '2026-12-06' });
  assert.deepEqual(shortcuts.gecen_hafta.aralik, { baslangic: '2026-11-23', bitis: '2026-11-29' });
  assert.deepEqual(shortcuts.gecen_ay.aralik, { baslangic: '2026-11-01', bitis: '2026-11-30' });
  assert.deepEqual(shortcuts.onceki_ceyrek.donem, { baslangic: '2026-07-01', bitis: '2026-09-30' });
  assert.deepEqual(shortcuts.onceki_yil.donem, { baslangic: '2025-01-01', bitis: '2025-12-31' });
  for (const item of Object.values(shortcuts)) {
    assert.doesNotThrow(() => validateStudioConfig(base({ istek: { rapor_turu: item.rapor_turu, ...(item.donem ? { donem: item.donem } : {}) } }), { now: NOW }), item.kimlik);
  }
  assert.deepEqual(studioPeriodShortcuts('2026-13-01'), []);
});

test('ayrıntı düzeyi: kanıt sınırları kısa < standart < kapsamlı sırasındadır', () => {
  const { kisa, standart, kapsamli } = STUDIO_DETAIL_EVIDENCE_LIMITS;
  assert.ok(kisa.maxSelectedTasks < standart.maxSelectedTasks && standart.maxSelectedTasks < kapsamli.maxSelectedTasks);
  assert.ok(kisa.maxSelectedNotes < standart.maxSelectedNotes && standart.maxSelectedNotes < kapsamli.maxSelectedNotes);
});

test('istemci ön denetimi: kapsamsız yapılandırma üretilemez; aynı yapılandırma karşılaştırması anahtar sırasından bağımsızdır', () => {
  const missing = preflightStudioConfig(defaultStudioConfig(), { now: NOW });
  assert.equal(missing.ok, false);
  const ready = { ...defaultStudioConfig(), istek: { ...defaultStudioConfig().istek, kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } };
  assert.equal(preflightStudioConfig(ready, { now: NOW }).ok, true);
  const reordered = { kunye: {}, sunum: { karsilastirma_tablosu: ['proje'], kapak: 'koyu', ekler: true, grafik_olcusu: 'uyarlanir', gorseller: 'temel' }, yazim: ready.yazim, istek: ready.istek, sema: ready.sema };
  assert.equal(sameStudioConfig(ready, reordered), true);
  const withClosedSections = { ...ready, yazim: { ...ready.yazim, kapali_bolumler: ['riskler', 'oncelikler'] } };
  assert.equal(sameStudioConfig(withClosedSections, { ...withClosedSections, yazim: { ...withClosedSections.yazim, kapali_bolumler: ['oncelikler', 'riskler'] } }), true);
  assert.equal(sameStudioConfig(withClosedSections, ready), false);
});

test('yapılandırma karşılaştırması varsayılan ayrıntı, odak ve görev seçimini açık değerlerle eşler', () => {
  const implicit = base();
  const explicit = { ...implicit, istek: { ...implicit.istek, ayrinti: 'standart', odak: 'dengeli', gorev_secimi: { oncelik: 'tum' } } };
  assert.equal(sameStudioConfig(implicit, explicit, { now: NOW }), true);
  assert.equal(sameStudioConfig(implicit, { ...explicit, istek: { ...explicit.istek, ayrinti: 'kisa' } }, { now: NOW }), false);
  assert.equal(sameStudioConfig(implicit, { ...explicit, istek: { ...explicit.istek, odak: 'riskler' } }, { now: NOW }), false);
});

test('yapılandırma özeti aynı adlı birimleri bağlı oldukları müdürlükle ayırır', () => {
  const options = { kapsam: { birim: [
    { deger: 'a', etiket: 'Planlama', ust: 'Kuzey › İşletme' },
    { deger: 'b', etiket: 'Planlama', ust: 'Güney › İşletme' },
    { deger: 'c', etiket: 'Arşiv', ust: 'Güney › İşletme' }
  ] } };
  const scope = (id) => summarizeStudioConfig(base({ istek: { kapsam: { tur: 'birim', kimlikler: [id] } } }), { options })
    .find(({ kimlik }) => kimlik === 'kapsam').deger;
  assert.equal(scope('a'), 'Birim: Planlama (Kuzey › İşletme)');
  assert.equal(scope('b'), 'Birim: Planlama (Güney › İşletme)');
  assert.equal(scope('c'), 'Birim: Arşiv');
});

test('aşama erişimi ve durum etiketi: taslaksız yalnızca Yapılandır açıktır; onaylı taslakta İndir açılır', () => {
  assert.deepEqual(stageAvailability({}), { yapilandir: true, olustur: false, duzenle: false, incele: false, indir: false });
  const draft = { durum: 'taslak', bolumler: [{ kimlik: 'a', incelendi: false, duzenlendi: true }] };
  assert.equal(stageAvailability({ draft }).indir, false);
  assert.equal(stageAvailability({ draft: { ...draft, durum: 'onaylandi' } }).indir, true);
  assert.equal(draftStatus({ draft: null }).etiket, 'Taslak yok');
  assert.equal(draftStatus({ draft: { ...draft, durum: 'onaylandi' } }).etiket, 'Onaylandı');
  assert.equal(formatRemaining(59 * 60 * 1000 + 1), '59 dk');
  assert.equal(formatRemaining(4 * 60 * 1000 + 5000), '4 dk 05 sn', 'son beş dakikada saniye gösterilir');
  assert.equal(formatRemaining(0), 'süre doldu');
});

test('kapak künyesi: XML dışı işaretler reddedilir ve başlık sınırı kod noktasıyla hesaplanır', () => {
  for (const key of ['baslik', 'alt_baslik']) {
    assert.throws(() => validateStudioConfig(base({ kunye: { [key]: 'Rapor\uFFFF' } }), { now: NOW }), StudioConfigError);
  }
  const title = '📊'.repeat(160);
  assert.equal(validateStudioConfig(base({ kunye: { baslik: title } }), { now: NOW }).kunye.baslik, title);
});

test('hazır ayar: aylık tür önceki özel dönemi ve eşleşmeyen özel karşılaştırmayı sıfırlar', () => {
  const current = base({ istek: {
    rapor_turu: 'ozel', donem: { baslangic: '2026-11-16', bitis: '2026-11-22' },
    karsilastirma: 'ozel_donem', karsilastirma_donemi: { baslangic: '2026-11-09', bitis: '2026-11-15' }
  } });
  const next = applyStudioPreset(current, 'aylik_faaliyet');
  assert.equal(next.istek.rapor_turu, 'aylik');
  assert.equal(next.istek.donem, undefined);
  assert.equal(next.istek.karsilastirma, 'yok');
  assert.equal(next.istek.karsilastirma_donemi, undefined);
  assert.doesNotThrow(() => validateStudioConfig(next, { now: NOW }));
});


test('hazır ayar çıktıları şablondan bağımsızdır, aylık ayar dondurulmuş ayı yeniler', () => {
  const current = base({ istek: {
    rapor_turu: 'aylik', donem: { baslangic: '2026-10-01', bitis: '2026-10-31' },
    karsilastirma: 'ozel_donem', karsilastirma_donemi: { baslangic: '2025-10-01', bitis: '2025-10-31' }
  } });
  const risk = applyStudioPreset(current, 'risk_oncelik');
  risk.istek.gorev_secimi.odaklar.length = 0;
  risk.yazim.kapali_bolumler.push('riskler');
  const nextRisk = applyStudioPreset(current, 'risk_oncelik');
  assert.deepEqual(nextRisk.istek.gorev_secimi.odaklar, ['geciken', 'yaklasan', 'kilometre_tasi']);
  assert.deepEqual(nextRisk.yazim.kapali_bolumler, []);
  const monthly = applyStudioPreset(current, 'aylik_faaliyet');
  assert.deepEqual(validateStudioConfig(monthly, { now: NOW }).istek.donem,
    { baslangic: '2026-11-01', bitis: '2026-11-30', ad: 'geçen ay', gun_sayisi: 30 });
  assert.equal(monthly.istek.karsilastirma, 'yok');
  assert.equal(monthly.istek.karsilastirma_donemi, undefined);
  assert.equal(current.istek.donem.baslangic, '2026-10-01');
  assert.equal(sameStudioConfig(current, { ...current, istek: { ...current.istek, gorev_secimi: { oncelik: 'tum', odaklar: [] } } }), true);
  assert.equal(matchesReportTaskSelection(null, { oncelik: 'tum', odaklar: ['suren'] }), false);
});
