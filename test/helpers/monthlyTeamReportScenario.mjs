/**
 * Bilgin 4I son kabul kapısı — 64 görevli aylık ekip raporu senaryosu (yalnızca sentetik veri).
 *
 * Gerçeklik cetveli (`test/fixtures/monthly-team-report/aylik-ekip-cetveli.json`) model koşusundan önce hazırlanır ve
 * modelin istemine hiçbir zaman konmaz. Cetvel haftalık kıyas cetveliyle aynı şemadadır; bu yardımcı haftalık
 * senaryonun tohum ve ölçüm işlevlerini yeniden kullanır ve yalnızca aya özgü olanları ekler:
 *   - Karşılaştırma dönemi (Ekim) ve öncesindeki tamamlanmaların denetim kayıtları: önceki dönem sayısı gerçek bir
 *     hareket geçmişinden gelir, rapor döneminin tek kesitinden türetilmez.
 *   - Aylık döneme göre tarihlenmiş negatif kontroller (ekip dışı sorumlu, kapalı proje, silinmiş görev, kesit sonrası
 *     görev, sorumlusuz görev).
 * Ölçüm yalnızca yapısal göndergelere (E#/B# atıfları ve kanıt kimlikleri) dayanır; Türkçe anlam yorumlanmaz.
 */
import fs from 'node:fs';
import { evaluateWeeklyTeamDraft, weeklyTeamReportSeed } from './weeklyTeamReportScenario.mjs';

const FIXTURE = new URL('../fixtures/monthly-team-report/aylik-ekip-cetveli.json', import.meta.url);

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Gerçeklik cetveli (dondurulmuş kopya). */
export const MONTHLY_TEAM_LEDGER = deepFreeze(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')));
export const MONTHLY_TEAM_NOW = new Date(MONTHLY_TEAM_LEDGER.donem.veri_ani);
export const MONTHLY_TEAM_LEADER = MONTHLY_TEAM_LEDGER.ekip.lider.sicil;

const iso = (day, time = '07:00:00') => `${day}T${time}.000Z`;
const projectOf = (ledger, code) => ledger.is_akislari.find((stream) => stream.kod === code)?.proje_kimligi
  ?? (code === ledger.kapali_proje.kod ? ledger.kapali_proje.proje_kimligi : null);

/**
 * Cetvelden SQL ikizi başlangıç durumu. Haftalık tohum görevleri, sorumluları, bağımlılıkları ve rapor dönemi
 * hareketlerini kurar; bu işlev dönem öncesi tamamlanmaları ve aylık negatif kontrolleri ekler.
 */
export function monthlyTeamReportSeed({ ledger = MONTHLY_TEAM_LEDGER, negatifler = true } = {}) {
  const seed = weeklyTeamReportSeed({ ledger, negatifler: false });
  const { ekip } = ledger;
  const correlation = (index) => `76000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const audit = (row) => seed.auditLog.push({ AuditId: seed.auditLog.length + 1, ActionCode: 'UPDATE', EntityType: 'TASK', CorrelationId: correlation(seed.auditLog.length + 1), ...row });
  const people = [ekip.lider, ...ekip.uyeler, ...ekip.dis_kisiler];
  const actorName = (sicil) => people.find((person) => person.sicil === sicil)?.ad ?? null;
  const tasks = new Map(seed.tasks.map((task) => [task.TaskId, task]));

  // Dönem öncesi tamamlanmalar da hareket kaydında yer alır; karşılaştırma dönemi sayısı buradan okunur.
  for (const task of ledger.gorevler.filter((item) => item.kategori === 'donem_oncesi_tamamlanan')) {
    const at = iso(task.gercek_bitis, '11:00:00');
    audit({ OccurredAt: at, ActorSicil: task.sorumlu, ActorDisplayName: actorName(task.sorumlu), EntityId: task.kimlik, ProjectId: projectOf(ledger, task.is_akisi), BeforeJson: JSON.stringify({ Status: 'in-progress' }), AfterJson: JSON.stringify({ Status: 'done' }) });
    const row = tasks.get(task.kimlik);
    if (row.UpdatedAt < at) row.UpdatedAt = at;
  }
  seed.auditLog.sort((left, right) => left.OccurredAt.localeCompare(right.OccurredAt) || left.AuditId - right.AuditId);
  seed.auditLog.forEach((row, index) => { row.AuditId = index + 1; });

  if (negatifler) {
    const negative = Object.fromEntries(ledger.negatif_kontroller.map((item) => [item.kod, item]));
    const base = { Priority: 'high', IsMilestone: 0, CreatedBySicil: ekip.lider.sicil, CreatedAt: '2026-10-20T06:00:00.000Z' };
    const add = (item, extra = {}) => {
      seed.tasks.push({ ...base, TaskId: item.kimlik, ProjectId: projectOf(ledger, item.proje), Title: item.baslik, Status: item.durum,
        TargetFinish: item.hedef_bitis ?? null, ActualStart: item.gercek_baslangic ?? null, ActualFinish: item.gercek_bitis ?? null,
        UpdatedAt: item.gun ? iso(item.gun) : (item.olusturma ?? base.CreatedAt), Description: item.iz, ...extra });
      if (item.sorumlu) seed.taskAssignees.push({ TaskId: item.kimlik, Sicil: item.sorumlu });
    };
    // N1: ekibin projesinde yalnız ekip dışı kişiye atanmış görev.
    add(negative.N1);
    audit({ OccurredAt: iso(negative.N1.gun), ActorSicil: negative.N1.sorumlu, ActorDisplayName: actorName(negative.N1.sorumlu), EntityId: negative.N1.kimlik, ProjectId: projectOf(ledger, negative.N1.proje), BeforeJson: JSON.stringify({ Description: null }), AfterJson: JSON.stringify({ Description: negative.N1.iz }) });
    // N2: liderin erişemediği projede dönemde tamamlanan görev.
    add(negative.N2, { CreatedBySicil: negative.N2.sorumlu });
    audit({ OccurredAt: iso(negative.N2.gun), ActorSicil: negative.N2.sorumlu, ActorDisplayName: actorName(negative.N2.sorumlu), EntityId: negative.N2.kimlik, ProjectId: projectOf(ledger, negative.N2.proje), BeforeJson: JSON.stringify({ Status: 'in-progress' }), AfterJson: JSON.stringify({ Status: 'done', Description: negative.N2.iz }) });
    // N3: dönemde silinen görev (yalnız denetim kaydı).
    audit({ OccurredAt: iso(negative.N3.gun, '09:00:00'), ActionCode: 'DELETE', ActorSicil: ekip.lider.sicil, ActorDisplayName: ekip.lider.ad, EntityId: negative.N3.kimlik, ProjectId: projectOf(ledger, negative.N3.proje), BeforeJson: JSON.stringify({ Title: negative.N3.baslik, CreatedBySicil: ekip.lider.sicil, assigneeIds: [negative.N3.sorumlu] }), AfterJson: null });
    // N4: veri anından sonra oluşturulan görev.
    add(negative.N4, { CreatedAt: negative.N4.olusturma });
    // N5: sorumlusu olmayan görev.
    add(negative.N5);
  }
  return seed;
}

/** Stüdyo yapılandırması: aylık (Kasım), bütün ekip, önceki dönemle karşılaştırmalı, notlar dahil. */
export function monthlyTeamReportConfig({ ledger = MONTHLY_TEAM_LEDGER, ayrinti = ledger.rapor.ayrinti, karsilastirma = ledger.rapor.karsilastirma, gorseller = 'ayrintili', bilesenler = null } = {}) {
  return {
    sema: '4i-studyo-1',
    istek: { rapor_turu: ledger.rapor.rapor_turu, donem: { baslangic: ledger.donem.baslangic, bitis: ledger.donem.bitis },
      kapsam: { ...ledger.rapor.kapsam, kimlikler: [...ledger.rapor.kapsam.kimlikler] }, ayrinti, notlar: ledger.rapor.notlar, karsilastirma },
    yazim: { hedef_kitle: ledger.rapor.hedef_kitle, uslup: 'analitik' },
    sunum: { gorseller, kapak: 'koyu', ...(bilesenler ? { bilesenler } : {}) }
  };
}

/**
 * Taslağı aylık cetvelle ölçer: haftalık ölçümün bütün yapısal göstergelerine ek olarak dönem karşılaştırması
 * bulgusunun anlatıda kanıt olarak kullanılıp kullanılmadığını kaydeder.
 */
export function evaluateMonthlyTeamDraft(entry, { ledger = MONTHLY_TEAM_LEDGER, messages = [], docxText = null } = {}) {
  const metrics = evaluateWeeklyTeamDraft(entry, { ledger, messages, docxText });
  const comparison = (entry?.evidencePackage?.turetilmis ?? []).find((item) => item.tur === 'karsilastirma') ?? null;
  const cited = new Set((entry?.draft?.bolumler ?? []).flatMap((section) => [
    ...(section.paragraflar ?? []).flatMap((paragraph) => paragraph.kanitlar ?? []),
    ...(section.one_cikan_tespit?.kanitlar ?? [])
  ]));
  return {
    ...metrics,
    karsilastirma: comparison ? { kimlik: comparison.id, deger: comparison.deger, atif: cited.has(comparison.id) } : null
  };
}
