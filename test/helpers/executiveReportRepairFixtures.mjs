/**
 * Bilgin Aşama 4I-C yönetici raporu doğrulama/onarım sınamaları için ortak, saf sınama yardımcıları:
 * bağlamsal kanıt paketi, taslak kurucu, kontrollü denetçi/onarım yanıtları ve çağrı kaydeden ağ geçidi.
 */
/** Test için basit çok-projeli yetkili kanıt paketi üretir (A=12, B=8, Toplam=20, %75, 4-6 Kasım). */
export function makeContextualPackage(overrides = {}) {
  return {
    sema: '4i-kanit-1',
    istek: {
      rapor_turu: 'haftalik',
      donem: { baslangic: '2026-11-02', bitis: '2026-11-08', ad: 'geçen hafta', gun_sayisi: 7 },
      kapsam: { tur: 'projeler', kimlikler: ['PRJ-A', 'PRJ-B'] },
      ayrinti: 'standart',
      odak: 'dengeli',
      notlar: 'dahil',
      karsilastirma: 'onceki_donem',
      karsilastirma_donemi: { baslangic: '2026-10-26', bitis: '2026-11-01', ad: 'önceki hafta', gun_sayisi: 7 }
    },
    veri_ani: '2026-11-09T08:30:00+03:00',
    kanitlar: [
      {
        id: 'E1', tur: 'olcu', kaynak: 'rota_task_analytics',
        kapsam: ['PRJ-A', 'PRJ-B'], olcu: 'tamamlanan', deger: 20,
        donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'complete'
      },
      {
        id: 'E2', tur: 'olcu', kaynak: 'rota_task_analytics',
        kapsam: ['PRJ-A'], proje: 'PRJ-A', proje_adi: 'Alfa', olcu: 'tamamlanan', deger: 12,
        donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'complete'
      },
      {
        id: 'E3', tur: 'olcu', kaynak: 'rota_task_analytics',
        kapsam: ['PRJ-B'], proje: 'PRJ-B', proje_adi: 'Beta', olcu: 'tamamlanan', deger: 8,
        donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'complete'
      },
      {
        id: 'E4', tur: 'olcu', kaynak: 'rota_task_analytics',
        kapsam: ['PRJ-A', 'PRJ-B'], olcu: 'tamamlanan', deger: 15,
        donem: { baslangic: '2026-10-26', bitis: '2026-11-01' }, tamlik: 'complete'
      },
      {
        id: 'E5', tur: 'olcu', kaynak: 'rota_task_analytics',
        kapsam: ['PRJ-A', 'PRJ-B'], olcu: 'acik', deger: 34,
        veri_ani: '2026-11-09T08:30:00+03:00', tamlik: 'complete'
      },
      {
        id: 'E6', tur: 'gorev', kaynak: 'rota_task_search',
        gorev: 'T-A-01', proje: 'PRJ-A', proje_adi: 'Alfa',
        baslik: 'Teknik inceleme', durum: 'tamamlandi',
        donemde_tamamlandi: true, gerceklesen_bitis: '2026-11-04', hedef_bitis: '2026-11-05'
      },
      {
        id: 'E7', tur: 'gorev', kaynak: 'rota_task_search',
        gorev: 'T-A-02', proje: 'PRJ-A', proje_adi: 'Alfa',
        baslik: 'Değerlendirme toplantısı', durum: 'tamamlandi',
        donemde_tamamlandi: true, gerceklesen_bitis: '2026-11-06', hedef_bitis: '2026-11-06'
      },
      {
        id: 'E8', tur: 'gorev', kaynak: 'rota_task_search',
        gorev: 'T-B-01', proje: 'PRJ-B', proje_adi: 'Beta',
        baslik: 'Sürüm 2.4 doğrulaması', durum: 'devam_ediyor',
        hedef_bitis: '2026-11-12', sorumlu: 'Can Ertem'
      },
      {
        id: 'E9', tur: 'not', kaynak: 'MR_AuditLog',
        gorev: 'T-B-01', proje: 'PRJ-B', proje_adi: 'Beta',
        kayit_zamani: '2026-11-06T14:00:00+03:00', kayit_zamani_durumu: 'biliniyor',
        metin: 'Tedarik sürecinde gecikmeler yaşandı; kayıtlar 1.250,75 birimlik stok kontrolünün sürdüğünü gösteriyor.',
        guvenilmez_veri: true, metin_turu: 'kayitli_kullanici_metni', olay_tarihi_ayri: true
      }
    ],
    turetilmis: [
      { id: 'F1', tur: 'tamamlanma_orani', girdiler: ['E1'], deger: { oran_yuzde: 75 } },
      { id: 'F2', tur: 'karsilastirma', girdiler: ['E1', 'E4'], deger: { mevcut: 20, onceki: 15, fark: 5, fark_yuzde: 33.3 } }
    ],
    tamlik: {
      kapsam_gorunurlugu: 'complete',
      gorevler: { dahil: 3, kesildi: false },
      notlar: '1 not',
      not_ozeti: { riza: true, dahil: 1 },
      hareket: 'complete',
      tarihsiz_tamamlanan: 0,
      paket_kesildi: false
    },
    celiskiler: [],
    sinirlar: { kanit_sayisi_en_fazla: 120, karakter_en_fazla: 120000, not_karakter_en_fazla: 1600 },
    ...overrides
  };
}

/** Verilen paragraf metinlerinden geçerli `4i-yazim-1` taslak nesnesi kurar. */
export function makeDraft(sections, iddialar = null) {
  const normalizedSections = sections.map((s) => ({
    kimlik: s.kimlik,
    baslik: s.baslik ?? s.kimlik,
    paragraflar: s.paragraflar.map((p) => (
      typeof p === 'string'
        ? { metin: p, kanitlar: ['E1'] }
        : { metin: p.metin, kanitlar: p.kanitlar ?? ['E1'] }
    )),
    one_cikan_tespit: s.one_cikan_tespit ?? null
  }));
  const defaultClaims = iddialar ?? [
    {
      bolum: normalizedSections[0].kimlik,
      paragraf: 1,
      alinti: normalizedSections[0].paragraflar[0].metin.slice(0, 60),
      sinif: 'nesnel_olgu',
      kanitlar: normalizedSections[0].paragraflar[0].kanitlar,
      alinti_bulundu: true,
      alinti_normal_eslesti: false
    }
  ];
  return {
    sozlesme: '4i-yazim-1',
    bolumler: normalizedSections,
    iddialar: defaultClaims,
    uyarilar: []
  };
}

/**
 * Denetçi isteminin bütün hedef iletilerinden `rapor_ozeti_sha256`, paragraf kayıtlarını, düz cümle hedeflerini
 * (`H#`) ve açıklama hedeflerini (`A#`) çıkarır (kontrollü sahte denetçi yanıtları için).
 */
export function extractReviewRequestPayload(messages) {
  const parts = messages
    .filter((m) => m.role === 'user' && m.content.startsWith('DENETLENECEK TASLAK'))
    .map((m) => JSON.parse(m.content.slice(m.content.indexOf('{'))));
  const hedefler = parts.flatMap((p) => p.hedefler);
  return {
    ...parts[0],
    hedefler,
    cumle_hedefleri: hedefler.flatMap((h) => h.cumleler.map((c, idx) => ({ ...c, bolum: h.bolum, paragraf: h.paragraf, cumle: idx + 1 }))),
    aciklama_hedefleri: parts[0]?.aciklama_hedefleri ?? []
  };
}

/** Cümle ve açıklama hedefleri için değerlendirme üretir (cümle: kısıtlı destekli; açıklama: karşılandı). */
export function assessmentsForTargets({ cumle_hedefleri: sentences = [], aciklama_hedefleri: disclosures = [] }, overrides = {}) {
  return [
    ...sentences.map((h) => ({ hedef: h.hedef, sinif: 'nesnel_olgu', destek: 'kisitli_destek', kanitlar: [], ...(overrides[h.hedef] ?? {}) })),
    ...disclosures.map((a) => ({ hedef: a.hedef, sinif: 'nesnel_olgu', destek: 'destekli', kanitlar: [], ...(overrides[a.hedef] ?? {}) }))
  ];
}

/** Eşdeğer inceleme kancası girdisini (`hedefler`, `aciklama_hedefleri`) değerlendirme üreticisinin biçimine çevirir. */
export function hookTargets(args) {
  return { cumle_hedefleri: args.hedefler, aciklama_hedefleri: args.aciklama_hedefleri };
}

/** Konumla (`bolum`, `paragraf`, `cumle`) verilen sınama bulgusunu sunucu hedef kimliğine bağlar. */
export function bindFinding(payload, finding) {
  if (finding.hedef) return finding;
  const { bolum, paragraf, cumle = 1, ...rest } = finding;
  const target = payload.cumle_hedefleri.find((h) => h.bolum === bolum && h.paragraf === paragraf && h.cumle === (cumle ?? 1));
  return { ...rest, hedef: target?.hedef ?? 'H999' };
}

/** `4i-denetim-1` denetçi yanıtı üretir; bulgular konumla verilebilir, değerlendirme kipi `destek` ile ezilebilir. */
export function cleanReviewJson(messages, { assessments = null, findings = [], overrideHash = null, omitTargetIndex = -1, overrides = {} } = {}) {
  const payload = extractReviewRequestPayload(messages);
  let list = assessments ?? assessmentsForTargets(payload, overrides);
  if (omitTargetIndex >= 0) list = list.filter((_, idx) => idx !== omitTargetIndex);
  return JSON.stringify({
    sozlesme: '4i-denetim-1',
    rapor_ozeti_sha256: overrideHash ?? payload.rapor_ozeti_sha256,
    degerlendirmeler: list,
    bulgular: findings.map((f) => bindFinding(payload, f))
  });
}

/** Geçerli `4i-onarim-1` yerel onarım yanıtı üretir. */
export function repairJson({ bolum, paragraf, metin, kanitlar = ['E1'], iddialar = [], islem = 'duzeltildi' }) {
  return JSON.stringify({
    sozlesme: '4i-onarim-1',
    bolum,
    paragraf,
    metin,
    kanitlar,
    iddialar,
    uygulanan_islem: islem
  });
}

export const DEFAULT_WRITER_META = Object.freeze({
  yapilandirilanModel: 'yazar-model-a',
  bildirilenModel: 'yazar-model-a',
  modelKimligiDogrulandi: true
});

export function createControlledGateway({ onChat, onRerank = null }) {
  const chatCalls = [];
  const rerankCalls = [];
  return {
    chatCalls,
    rerankCalls,
    async completeChat(options) {
      if (options.beforeDispatch) await options.beforeDispatch(options.signal ?? null);
      chatCalls.push(options);
      return onChat(options, chatCalls.length);
    },
    ...(onRerank
      ? {
          async rerankTexts(options) {
            if (options.beforeDispatch) await options.beforeDispatch(options.signal ?? null);
            rerankCalls.push(options);
            return onRerank(options, rerankCalls.length);
          }
        }
      : {})
  };
}

