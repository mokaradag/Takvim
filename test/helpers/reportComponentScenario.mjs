/**
 * Bilgin 4I-E3B/C sentetik bileşen senaryosu: belirlenimci model yanıtına sekiz türün tamamını ve kapalı sorun kodlarını
 * üreten bileşen önerileri ekler (geçerli öneriler sunucu kartlarını ve proje tablosunu yinelemez, az veriye grafik
 * önermez; `faulty` açıkken yinelenen ve uygunsuz öneriler sorun kodlarıyla düşer); `gorsellestirme` seçeneği (`rapor` ya da bir `katalog-*` kümesi) son kabul kapısının grafik
 * uygunluğu ve tekrarsızlık senaryolarını önerir. Sınamalar ve tarayıcı kabulü aynı öneriyi kullanır. Veri sentetiktir; öneriler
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
/** Rapor döneminin kapsam toplamı dönem ölçüsü (paketteki ilk eşleşme; proje kırılımları toplamdan sonra gelir). */
function periodMeasure(evidence, name) {
  const period = evidence.paket?.istek?.donem;
  const measure = evidence.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === name && item.donem
    && item.donem.baslangic === period?.baslangic && item.donem.bitis === period?.bitis);
  if (!measure) throw new Error('Dönem ölçüsü bulunamadı: ' + name);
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
    // Sunucu açılış kartları tamamlanan, açık, geciken ve yaklaşan sayılarını gösterir; bileşenler bunları yinelemez
    // (TEKRAR). Kart, kartlarda olmayan bir değeri; grafik ise dönem hareketini kesitle birlikte gösterir.
    return [
      { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Tamamlanma tarihi kayıtsız görev', olcu: ref(snapshot(evidence, 'history.undatedDone')) }] } },
      { tur: 'grafik', veri: { baslik: 'Dönem hareketi ve açık görevler', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Adet', noktalar: [
        { etiket: 'Toplam hareket', olcu: ref(periodMeasure(evidence, 'hareket')) }, { etiket: 'Tamamlanan', olcu: ref(periodMeasure(evidence, 'tamamlanan')) },
        { etiket: 'Açık', olcu: ref(open) }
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
      // Sunucunun proje tablosu (Tablo 1) aynı değerleri gösterir; grafikle yeniden çizilmez (TEKRAR).
      ...(faulty ? [{ tur: 'grafik', veri: { baslik: 'Projelere göre tamamlanan görevler', cizim: 'yatay_cubuk', birim: 'adet', seriler: [{ ad: 'Tamamlanan',
        noktalar: projects.map((item) => ({ etiket: item.kapsam[0], olcu: ref(item.id) })) }] } }] : []),
      { tur: 'madde_listesi', veri: { ogeler: projects.slice(0, 2).map((item) => ({ metin: `${item.kapsam[0]} projesinde dönem çalışmaları izlendi.`, kanitlar: [item.id] })) } },
      ...(faulty ? [{ tur: 'tablo', veri: { baslik: 'GİZLİ-BAŞLIK-TABLO', sutunlar: [{ kimlik: 'olcu', baslik: 'Ölçü', tur: 'olcu', birim: 'adet' }],
        satirlar: [{ hucreler: [{ tur: 'oran', pay: open, payda: overdue }], kanitlar: [open] }] } }] : [])
    ];
  }
  if (sectionId === 'oncelikler') {
    return [
      { tur: 'numarali_liste', veri: { ogeler: [{ metin: 'Yaklaşan terminli işler haftalık izlenecek.', kanitlar: [soon] }, { metin: 'Geciken iş kalmaması korunacak.', kanitlar: [overdue] }] } },
      ...(faulty ? [
        // İki noktalı ve dönemsiz çizgi grafik uygun değildir (UYGUNLUK).
        { tur: 'grafik', veri: { baslik: 'Projelerde tamamlanma görünümü', cizim: 'cizgi', birim: 'adet', seriler: [
          { ad: 'Tamamlanan', noktalar: projects.slice(0, 2).map((item) => ({ etiket: item.kapsam[0], olcu: ref(item.id) })) }
        ] } },
        // Bütün noktaları eksik grafik uydurulmaz (VERI_YOK).
        { tur: 'grafik', veri: { baslik: 'GİZLİ-BAŞLIK-BOS', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Seri', noktalar: [{ etiket: 'A', olcu: { tur: 'bos' } }, { etiket: 'B', olcu: { tur: 'bos' } }] }] } }
      ] : [])
    ];
  }
  return null;
}

/** Anlık sayımın kapsam toplamı ve proje kırılımı (son kabul kapısı ölçüleri; bileşenler açıkken pakette bulunur). */
function snapshotSplit(evidence, name) {
  const items = evidence.kanitlar.filter((item) => item.tur === 'olcu' && item.olcu === name && item.veri_ani);
  const whole = items.find((item) => !(Array.isArray(item.kapsam) && item.kapsam.length === 1));
  const projects = items.filter((item) => Array.isArray(item.kapsam) && item.kapsam.length === 1);
  if (!whole) throw new Error('Anlık ölçü bulunamadı: ' + name);
  return { whole: whole.id, projects: new Map(projects.map((item) => [item.kapsam[0], item.id])) };
}

// Göreli dönem adı ("geçen ay") belgede kalıcı etiket olamaz; ekseni dönemin ay ve yılı adlandırır.
const MONTH = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthLabel = (donem) => MONTH.format(new Date(`${donem.baslangic}T00:00:00Z`));

/** Dönem ölçüsü: rapor dönemi ya da karşılaştırma dönemi için kapsam toplamı. */
function periodTotal(evidence, name, donem) {
  const item = evidence.kanitlar.find((entry) => entry.tur === 'olcu' && entry.olcu === name && entry.donem
    && entry.donem.baslangic === donem?.baslangic && entry.donem.bitis === donem?.bitis
    && !(Array.isArray(entry.kapsam) && entry.kapsam.length === 1));
  if (!item) throw new Error('Dönem ölçüsü bulunamadı: ' + name);
  return item.id;
}

/**
 * Son kabul kapısı görselleştirme kabulü. Öneriler yalnızca pakette bulunan ölçü kimliklerine dayanır (sayı yazılmaz);
 * önceki dönem ölçüsü gerektirdiğinden karşılaştırmalı aylık senaryoyla kullanılır.
 *
 * - `rapor`: gerçekçi yönetici raporu. Sunucu kartları ve Tablo 1 zaten tamamlanan, açık, geciken ve yaklaşan sayılarını
 *   gösterir. Yığın her projenin sayımlarını, pasta bütün gecikmelerin projelere göre paylarını gösterir.
 *   İki noktalı çizgi ve tek kategorili yığın uygun değildir. Karşılaştırma kartı sunucu kartını yineler.
 * - `katalog-a` … `katalog-e`: modele açık dokuz grafik türünün çizim kapsamı. Her küme kendi içinde değer yinelemeyen bir rapordur;
 *   sunucunun tamamladığı grafiklerle birlikte yazılan bütün türleri kapsar. Çizgi grafik en az üç ardışık dönem ister; kanıt paketi en çok iki dönem
 *   (rapor ve karşılaştırma) sunduğundan her kümede iki noktalı çizgi önerisi UYGUNLUK ile düşer.
 *
 * `tamamlanan`: kabul edilen öneri sayısı Veri zengin sunumun dört grafiğinin altında kaldığında sunucunun eklediği grafikler.
 * Model projelerin açık ve geciken görevlerini çizdiyse (`rapor`, `katalog-c` … `katalog-e`) sunucu proje grafiğini yinelemez.
 */
export const VISUALIZATION_SETS = Object.freeze({
  rapor: Object.freeze({ kabul: ['yigilmis_yatay_cubuk', 'pasta'], tamamlanan: ['cizgi', 'cizgi'], sorunlar: { UYGUNLUK: 2, TEKRAR: 1 } }),
  'katalog-a': Object.freeze({ kabul: ['cubuk', 'halka'], tamamlanan: ['cizgi', 'yuzde_yigilmis_yatay_cubuk'], sorunlar: { UYGUNLUK: 1 } }),
  'katalog-b': Object.freeze({ kabul: ['yatay_cubuk', 'pasta'], tamamlanan: ['cizgi', 'yuzde_yigilmis_yatay_cubuk'], sorunlar: { UYGUNLUK: 1 } }),
  'katalog-c': Object.freeze({ kabul: ['yigilmis_cubuk'], tamamlanan: ['cizgi', 'cizgi', 'zaman_cizelgesi'], sorunlar: { UYGUNLUK: 1 } }),
  'katalog-d': Object.freeze({ kabul: ['yuzde_yigilmis_cubuk'], tamamlanan: ['cizgi', 'cizgi', 'zaman_cizelgesi'], sorunlar: { UYGUNLUK: 1 } }),
  'katalog-e': Object.freeze({ kabul: ['yuzde_yigilmis_yatay_cubuk'], tamamlanan: ['cizgi', 'cizgi', 'zaman_cizelgesi'], sorunlar: { UYGUNLUK: 1 } })
});

export function visualizationProposalsFor(sectionId, evidence, set = 'rapor') {
  const request = evidence.paket?.istek;
  const open = snapshotSplit(evidence, 'acik');
  const overdue = snapshotSplit(evidence, 'geciken');
  const soon = snapshot(evidence, 'yaklasan_7_gun');
  const other = snapshot(evidence, 'acik_diger');
  const codes = [...open.projects.keys()];
  const completed = projectCompletions(evidence);
  const chart = (cizim, baslik, seriler) => ({ tur: 'grafik', veri: { baslik, cizim, birim: 'adet', seriler } });
  const byProject = (ad, map) => ({ ad, noktalar: codes.map((code) => ({ etiket: code, olcu: ref(map.get(code)) })) });
  const onTime = { ad: 'Gecikmeyen açık', noktalar: codes.map((code) => ({ etiket: code,
    olcu: { tur: 'fark', eksilen: open.projects.get(code), cikan: overdue.projects.get(code) } })) };
  const current = periodTotal(evidence, 'tamamlanan', request.donem);
  const previous = periodTotal(evidence, 'tamamlanan', request.karsilastirma_donemi);
  // İki dönem çizgi grafik için yetersizdir; aynı bilgi sunucunun karşılaştırmalı kartındadır (UYGUNLUK).
  const twoPointLine = chart('cizgi', 'Tamamlanan görevler: önceki dönem ve rapor dönemi', [{ ad: 'Tamamlanan', noktalar: [
    { etiket: monthLabel(request.karsilastirma_donemi), olcu: ref(previous) }, { etiket: monthLabel(request.donem), olcu: ref(current) }] }]);
  const lists = {
    oncelikler: { tur: 'madde_listesi', veri: { ogeler: [
      { metin: 'Geciken işlerin bulunduğu projelerde termin planı yenilenmeli.', kanitlar: [overdue.whole] },
      { metin: 'Yedi gün içinde terminli işler için kaynak önceliği netleştirilmeli.', kanitlar: [soon] },
      { metin: 'Proje bazında açık iş yükü haftalık izlenmeli.', kanitlar: [open.whole] }
    ] } },
    genel_sonuc: { tur: 'numarali_liste', veri: { ogeler: [
      { metin: 'Gecikme payını düşürmek için geciken işlerin sahipleri ve yeni terminleri onaylanmalı.', kanitlar: [overdue.whole] },
      { metin: 'Yaklaşan terminler için bağımlılıklar gözden geçirilmeli.', kanitlar: [soon] },
      { metin: 'Bir sonraki dönem raporunda proje bazında ilerleme yeniden değerlendirilmeli.', kanitlar: [open.whole] }
    ] } }
  };
  if (set === 'rapor') {
    const proposals = {
      yonetici_degerlendirmesi: [twoPointLine],
      one_cikan_gelismeler: [
        // Sunucu açılış kartı tamamlananı önceki dönemle zaten gösterir (TEKRAR).
        { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Tamamlanan görev', olcu: ref(current), onceki: ref(previous) }] } },
        chart('yigilmis_yatay_cubuk', 'Projelerde açık görevlerin gecikme durumu', [byProject('Geciken', overdue.projects), onTime])
      ],
      // Tablo 1 proje bazında tamamlananları gösterdiğinden faaliyetler bölümü grafik değil, kısa bir madde listesi ekler.
      faaliyetler: [{ tur: 'madde_listesi', veri: { ogeler: completed.slice(0, 3).map((item) => ({
        metin: `${item.kapsam[0]} projesinde dönem çalışmaları tamamlanan görevlerle ilerledi.`, kanitlar: [item.id] })) } }],
      riskler: [
        // Yığındaki sayımların yanında gecikmelerin projelere göre yüzdeleri de gösterilir.
        chart('pasta', 'Geciken görevlerin projelere dağılımı', [byProject('Geciken', overdue.projects)]),
        { tur: 'vurgu_kutusu', veri: { nitelik: 'risk', metin: 'Geciken işler birkaç projede yoğunlaşıyor; termin planı yenilenmeli.', kanitlar: [overdue.whole] } }
      ],
      oncelikler: [
        lists.oncelikler,
        // Tek kategorinin parçaları yığılmış grafik olmaz; aynı sayılar açılış kartlarında (UYGUNLUK).
        chart('yigilmis_yatay_cubuk', 'Açık görevlerin termin durumu', [
          { ad: 'Geciken', noktalar: [{ etiket: 'Açık görevler', olcu: ref(overdue.whole) }] },
          { ad: '7 gün içinde terminli', noktalar: [{ etiket: 'Açık görevler', olcu: ref(soon) }] },
          { ad: 'Daha ileri tarihli ya da terminsiz', noktalar: [{ etiket: 'Açık görevler', olcu: ref(other) }] }
        ])
      ],
      genel_sonuc: [lists.genel_sonuc]
    };
    return proposals[sectionId] ?? null;
  }
  const catalog = {
    'katalog-a': {
      one_cikan_gelismeler: [chart('cubuk', 'Projelere göre geciken görevler', [byProject('Geciken', overdue.projects)])],
      faaliyetler: [chart('halka', 'Açık görevlerin projelere dağılımı', [byProject('Açık görev', open.projects)])]
    },
    'katalog-b': {
      one_cikan_gelismeler: [chart('yatay_cubuk', 'Projelere göre açık görevler', [byProject('Açık görev', open.projects)])],
      faaliyetler: [chart('pasta', 'Geciken görevlerin projelere dağılımı', [byProject('Geciken', overdue.projects)])]
    },
    'katalog-c': { one_cikan_gelismeler: [chart('yigilmis_cubuk', 'Projelerde açık görevlerin gecikme durumu', [byProject('Geciken', overdue.projects), onTime])] },
    'katalog-d': { one_cikan_gelismeler: [chart('yuzde_yigilmis_cubuk', 'Projelerde açık görevlerin gecikme oranı', [byProject('Geciken', overdue.projects), onTime])] },
    'katalog-e': { one_cikan_gelismeler: [chart('yuzde_yigilmis_yatay_cubuk', 'Projelerde gecikmiş açık görevlerin payı', [byProject('Geciken', overdue.projects), onTime])] }
  }[set];
  if (!catalog) throw new Error('Bilinmeyen görselleştirme kümesi: ' + set);
  if (sectionId === 'yonetici_degerlendirmesi') return [twoPointLine];
  return catalog[sectionId] ?? (lists[sectionId] ? [lists[sectionId]] : null);
}

// Haftalık kabulde cetveldeki olguları yalnızca sentetik yazar yanıtına yerleştirir. İstem değişmez.
function haftalikAnlati(draft, messages, evidence, ledger) {
  const chunks = messages.filter(({ content }) => content.startsWith('EK KAYNAK İLETİSİ'))
    .flatMap(({ content }) => JSON.parse(content.slice(content.indexOf('\n') + 1)).parcalar);
  const source = (id) => chunks.find((chunk) => chunk.kaynak === id).kimlik;
  const tasks = new Map(evidence.kanitlar.filter((item) => item.tur === 'gorev').map((item) => [item.baslik, item.id]));
  const refs = new Map(ledger.gorevler.map((task) => [task.kod, tasks.get(task.baslik)]));
  const section = (id) => draft.bolumler.find((item) => item.kimlik === id);
  const paragraph = (metin, ...kanitlar) => ({ metin, kanitlar });
  const facts = (items) => items.map(({ ozet, gorevler }) => paragraph(ozet, ...gorevler.map((code) => refs.get(code))));
  const opening = section('yonetici_degerlendirmesi').paragraflar[0];
  opening.metin = 'Dört iş akışında dönemin çalışmaları 15 görevin tamamlanmasıyla sonuçlandı. Açık 31 işin yedisi gecikmiş durumda. Öncelik, saha tedariki ve lisans yenilemesi için karar alınmasıdır.';
  opening.kanitlar = [...new Set([...opening.kanitlar, snapshot(evidence, 'acik'), snapshot(evidence, 'geciken')])];
  section('one_cikan_gelismeler').paragraflar = facts(ledger.basarilar);
  section('faaliyetler').paragraflar = [paragraph('Saha, veri göçü ve güvenlik ekipleri dörder, destek ekibi üç işi tamamladı. Ekip, saha kabulünü takiben ikinci bölgenin hazırlıklarına geçti.',
    ...projectCompletions(evidence).map((item) => item.id))];
  section('riskler').paragraflar = facts(ledger.riskler);
  section('oncelikler').paragraflar = [...facts(ledger.kilometre_taslari.slice(1)),
    paragraph(ledger.kararlar[0].ozet, source('Y1')), paragraph(ledger.kararlar[1].ozet, source('Y0'))];
  section('genel_sonuc').paragraflar = [paragraph(ledger.celiskiler[0].ozet, source('Y1'), source('Y0'), refs.get('G23')),
    paragraph('Geçiş tarihi kesinleşene kadar ekip doğrulama testini ve donanım teslimini günlük izlemeli. Yönetim bütçe kararını saha planı güncellenmeden iletmeli.', refs.get('G19'), refs.get('G07'))];
}

export function componentGateway(options = {}) {
  return studioGateway((request) => {
    const draft = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    if (options.haftalik) haftalikAnlati(draft, request.messages, evidence, options.haftalik.WEEKLY_TEAM_LEDGER);
    if (options.faaliyetBeyani) {
      const section = draft.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
      draft.iddialar.push({ ...draft.iddialar[0], bolum: section.kimlik, kanitlar: section.paragraflar[0].kanitlar });
    }
    if (options.ikiParagraf) {
      const section = draft.bolumler.find((item) => item.kimlik === 'faaliyetler');
      section.paragraflar.push({ metin: 'Ekibin sonraki adımı saha kabulüdür.', kanitlar: section.paragraflar[0].kanitlar });
    }
    for (const section of draft.bolumler) {
      const proposals = options.gorsellestirme
        ? visualizationProposalsFor(section.kimlik, evidence, typeof options.gorsellestirme === 'string' ? options.gorsellestirme : 'rapor')
        : proposalsFor(section.kimlik, evidence, options);
      if (proposals) section.bilesenler = proposals;
    }
    if (options.fourSeries) {
      // Dar görünümlerde dört serili tek kategorili sütunlar: dönem hareketi kesitle birlikte gösterilir; toplam
      // hareket sayısı kartlarda olmadığından grafik kartları yinelemez.
      const chart = draft.bolumler.find((section) => section.kimlik === 'one_cikan_gelismeler').bilesenler.find(({ tur }) => tur === 'grafik');
      chart.veri.baslik = 'Dönem hareketi ve kesit';
      chart.veri.seriler = [['Toplam hareket', ref(periodMeasure(evidence, 'hareket'))], ['Tamamlanan', ref(periodMeasure(evidence, 'tamamlanan'))],
        ['Açık', ref(snapshot(evidence, 'acik'))], ['Yaklaşan', ref(snapshot(evidence, 'yaklasan_7_gun'))]]
        .map(([ad, olcu]) => ({ ad, noktalar: [{ etiket: 'Adet', olcu }] }));
    }
    return { text: JSON.stringify(draft) };
  });
}
