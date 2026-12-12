/**
 * Bilgin 4I-E3B/C sentetik bileşen senaryosu: belirlenimci model yanıtına sekiz türün tamamını ve kapalı sorun kodlarını
 * üreten bileşen önerileri ekler. Sınamalar ve tarayıcı kabulü aynı öneriyi kullanır. Veri sentetiktir; öneriler
 * yalnızca kanıt paketindeki ölçü kimliklerine dayanır, sayı yazmaz.
 */
import { studioGateway, writerResponseFor } from './executiveStudioHarness.mjs';

export const planOf = (messages) => JSON.parse(messages[1].content.slice(messages[1].content.indexOf('\n{') + 1));
export function evidenceOf(messages) {
  const chunks = messages.filter(({ role, content }) => role === 'user' && content.startsWith('KANIT İLETİSİ '))
    .map(({ content }) => JSON.parse(content.slice(content.indexOf('\n{') + 1)));
  return { ...chunks[0], kanitlar: chunks.flatMap((part) => part.kanitlar ?? []), turetilmis: chunks.flatMap((part) => part.turetilmis ?? []) };
}
const ref = (gonderge) => ({ tur: 'gonderge', gonderge });

/** Kanıt paketinden proje bazlı tamamlanma ölçüleri (tek kapsam kodlu, dönemli sayımlar). */
function projectCompletions(evidence) {
  const period = evidence.paket?.istek?.donem;
  return evidence.kanitlar.filter((item) => item.tur === 'olcu' && item.olcu === 'tamamlanan' && item.kapsam?.length === 1
    && item.donem && item.donem.baslangic === period?.baslangic && item.donem.bitis === period?.bitis);
}
function snapshot(evidence, name) {
  const measure = evidence.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === name && item.veri_ani);
  if (!measure) throw new Error('Anlık ölçü bulunamadı: ' + name);
  return measure.id;
}

/** Sekiz türün tamamını ve yerel sorunları üreten belirlenimci bileşen önerileri. */
export function proposalsFor(sectionId, evidence, { faulty = true } = {}) {
  const projects = projectCompletions(evidence);
  const open = snapshot(evidence, 'acik');
  const overdue = snapshot(evidence, 'geciken');
  const soon = snapshot(evidence, 'yaklasan_7_gun');
  if (sectionId === 'yonetici_degerlendirmesi') {
    return [
      { tur: 'vurgu_kutusu', veri: { nitelik: 'karar_ihtiyaci', metin: 'Yaklaşan terminler için kaynak önceliği netleştirilmelidir.', kanitlar: [soon] } },
      // Açılış bölümünde sunucu kartları yer aldığından gösterge kartı izinli değildir (IZIN).
      ...(faulty ? [{ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Açık görev', olcu: ref(open) }] } }] : [])
    ];
  }
  if (sectionId === 'one_cikan_gelismeler') {
    return [
      { tur: 'gosterge_karti', veri: { kartlar: [
        { etiket: 'Açık görev', olcu: ref(open) },
        { etiket: 'Açık ve gecikmeyen', olcu: { tur: 'fark', eksilen: open, cikan: overdue } },
        { etiket: 'Yedi gün içinde terminli', olcu: ref(soon) }
      ] } },
      { tur: 'grafik', veri: { baslik: 'Açık görevlerin termin durumu', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Görev', noktalar: [
        { etiket: 'Açık', olcu: ref(open) }, { etiket: 'Geciken', olcu: ref(overdue) }, { etiket: 'Yedi gün içinde', olcu: ref(soon) }
      ] }] } },
      ...(faulty ? [
        // Sunucu Şekil 1 payını ayırdığından bu bölümde ikinci grafik tekrar sınırını aşar (IZIN).
        { tur: 'grafik', veri: { baslik: 'GİZLİ-BAŞLIK-GRAFİK', cizim: 'cizgi', birim: 'adet', seriler: [{ ad: 'Seri', noktalar: [{ etiket: 'A', olcu: ref(open) }, { etiket: 'B', olcu: ref(soon) }] }] } },
        { tur: 'vurgu_kutusu', veri: { nitelik: 'risk', metin: 'GİZLİ-METİN-VURGU', kanitlar: ['E9999'] } }
      ] : [])
    ];
  }
  if (sectionId === 'faaliyetler') {
    return [
      { tur: 'alt_baslik', veri: { metin: 'Proje bazında tamamlanan işler' } },
      { tur: 'tablo', veri: {
        baslik: 'Proje bazında dönemde tamamlanan görevler',
        sutunlar: [{ kimlik: 'proje', baslik: 'Proje', tur: 'metin' }, { kimlik: 'tamamlanan', baslik: 'Tamamlanan', tur: 'olcu', birim: 'adet' }],
        satirlar: projects.map((item) => ({ hucreler: [{ tur: 'metin', metin: `Proje ${item.kapsam[0]}` }, ref(item.id)], kanitlar: [item.id] }))
      } },
      { tur: 'grafik', veri: { baslik: 'Projelere göre tamamlanan görevler', cizim: 'yatay_cubuk', birim: 'adet', seriler: [{ ad: 'Tamamlanan',
        noktalar: projects.map((item) => ({ etiket: item.kapsam[0], olcu: ref(item.id) })) }] } },
      { tur: 'madde_listesi', veri: { ogeler: projects.slice(0, 2).map((item) => ({ metin: `${item.kapsam[0]} projesinde dönem çalışmaları izlendi.`, kanitlar: [item.id] })) } },
      ...(faulty ? [{ tur: 'tablo', veri: { baslik: 'GİZLİ-BAŞLIK-TABLO', sutunlar: [{ kimlik: 'olcu', baslik: 'Ölçü', tur: 'olcu', birim: 'adet' }],
        satirlar: [{ hucreler: [{ tur: 'oran', pay: open, payda: overdue }], kanitlar: [open] }] } }] : [])
    ];
  }
  if (sectionId === 'oncelikler') {
    return [
      { tur: 'numarali_liste', veri: { ogeler: [{ metin: 'Yaklaşan terminli işler haftalık izlenecek.', kanitlar: [soon] }, { metin: 'Geciken iş kalmaması korunacak.', kanitlar: [overdue] }] } },
      { tur: 'grafik', veri: { baslik: 'Projelerde tamamlanma görünümü', cizim: 'cizgi', birim: 'adet', seriler: [
        { ad: 'Tamamlanan', noktalar: projects.slice(0, 2).map((item) => ({ etiket: item.kapsam[0], olcu: ref(item.id) })) }
      ] } },
      // Bütün noktaları eksik grafik uydurulmaz (VERI_YOK).
      ...(faulty ? [{ tur: 'grafik', veri: { baslik: 'GİZLİ-BAŞLIK-BOS', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Seri', noktalar: [{ etiket: 'A', olcu: { tur: 'bos' } }, { etiket: 'B', olcu: { tur: 'bos' } }] }] } }] : [])
    ];
  }
  return null;
}

export function componentGateway(options = {}) {
  return studioGateway((request) => {
    const draft = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    for (const section of draft.bolumler) {
      const proposals = proposalsFor(section.kimlik, evidence, options);
      if (proposals) section.bilesenler = proposals;
    }
    if (options.fourSeries) {
      const open = snapshot(evidence, 'acik');
      const overdue = snapshot(evidence, 'geciken');
      const measures = [['Açık', ref(open)], ['Geciken', ref(overdue)], ['Yaklaşan', ref(snapshot(evidence, 'yaklasan_7_gun'))],
        ['Gecikmeyen', { tur: 'fark', eksilen: open, cikan: overdue }]];
      for (const id of ['one_cikan_gelismeler', 'faaliyetler']) {
        const chart = draft.bolumler.find((section) => section.kimlik === id).bilesenler.find(({ tur }) => tur === 'grafik');
        chart.veri.baslik = 'Kesit anındaki açık görevler';
        chart.veri.seriler = measures.map(([ad, olcu]) => ({ ad, noktalar: [{ etiket: 'Görev', olcu }] }));
      }
    }
    return { text: JSON.stringify(draft) };
  });
}
