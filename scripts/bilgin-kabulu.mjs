import assert from 'node:assert/strict';
import { olcumDefteri } from './raporlama-kontrast-denetimi.mjs';

/*
 * Bilgin'in tarayıcı kabulü. Model ve sunucu yanıtları sayfanın içindeki
 * sentetik uçtan gelir; akış adım adım denetlenir, hiçbir model çağrılmaz.
 */

const GUN = '2026-11-05';
const UZUN = 'Kurumsal Kaynak Planlama Sistemleri Geliştirme ve Bakım Müdürlüğü';
const grafik = (tanim) => '```rota-chart\n' + JSON.stringify({ version: 1, locale: 'tr', unit: 'count', evidence: ['R1'], ...tanim }) + '\n```';
const degerler = (...satirlar) => satirlar.map(([label, value, unit]) => ({ label, value, ...(unit ? { unit } : {}) }));
const seriler = (...satirlar) => satirlar.map(([label, ...values]) => ({ label, values }));
const dizi = (uzunluk, uret) => Array.from({ length: uzunluk }, (_, i) => uret(i));

export const YANIT = [
  'Açık iş yükü iki bölümde toplanıyor: **Yazılım 33**, **Teknoloji Altyapısı 28**. 【R1】\n\nAsıl fark oranda: açık işlerin %43’ü gecikmiş. 【R1】【R2】',
  grafik({ type: 'stacked', title: 'Bölümlere göre açık görev', series: ['Gecikmiş', 'Gecikmemiş'], items: seriler(['Yazılım', 12, 21], ['Teknoloji Altyapısı', 12, 16], ['Proje Yönetimi', 0, 2]) }),
  'Bölümlere göre görevler aşağıda yer alıyor.',
  `| Bölüm | Açık | Gecikmiş | Tamamlanan |\n|:--|--:|--:|--:|\n| Yazılım | 33 | 12 | 14 |\n| ${UZUN} | 28 | 12 | 4 |`,
  '#### Değerlendirme\n\n> [!WARNING]\n> **Dikkat:** gecikme aynı sayıda ama daha küçük yükte.\n\n- Birinci madde **12** görev\n- İkinci madde `kod`\n\n> **Öneri:** haftalık izleme.\n\n*Sorumluları farklı bölümlerde olan görev her bölümde sayılır.*'
].join('\n\n');

/** Bütün grafik türleri; eksik, sıfır, uzun adlı ve sık veriyle. */
const GRAFIKLER = [
  { type: 'bar', title: 'Gecikme (gün)', unit: 'days', items: degerler(['Haftalık durum toplantısı', 23], [UZUN, 10], ['Kısa', 1], ['Sıfır', 0]) },
  { type: 'column', title: 'Açık görev', items: degerler(['Yazılım', 33], ['Altyapı', 28], ['Kalite Güvence', 0]) },
  { type: 'stackedColumn', title: 'Aylara göre durum', series: ['Yapılacak', 'Devam ediyor', 'Tamamlandı'], items: seriler(['Eki 2026', 4, 6, 12], ['Kas 2026', 8, 5, 3], ['Ara 2026', 9, 1, 0]) },
  { type: 'percentStacked', title: 'Pay', series: ['Açık', 'Biten'], items: seriler(['Yazılım', 19999, 1], ['Altyapı', 10, 30], ['Boş birim', 0, 0]) },
  { type: 'percentColumn', title: 'Pay sütunu', series: ['Açık', 'Geciken', 'Biten'], items: seriler(['Yazılım', 10, 20, 30], ['Altyapı', 10, 30, 5]) },
  { type: 'line', title: 'Aylık tamamlanan', items: degerler(['Tem 2026', 3], ['Ağu 2026', 5], ['Eyl 2026', 9], ['Eki 2026', 7]) },
  { type: 'multiLine', title: 'Açılan ve kapanan', series: ['Açılan görev', 'Kapanan görev'], items: seriler(...dizi(24, (i) => [`${i + 1}. hafta`, 20 + (i % 7), 18 + (i % 5)])) },
  { type: 'burndown', title: 'Kalan görevler', series: ['Planlanan', 'Gerçekleşen'], items: seriler(['2026-10-01', 14, 14], ['2026-10-09', 10, 11], ['2026-10-23', 5, 9], ['2026-11-04', 0, 5]) },
  { type: 'burnup', title: 'Planlanan ve gerçekleşen', series: ['Planlanan', 'Gerçekleşen'], items: seriler(['2026-10-01', 0, 0], ['2026-10-09', 4, 3], ['2026-10-23', 9, 5], ['2026-11-04', 14, 9]) },
  { type: 'area', title: 'Biten iş', series: ['Biten'], items: seriler(['29–31 Ekim 2026 (kısmi)', 4], ['Kasım 2026', 12], ['1–3 Aralık 2026 (kısmi)', 2]) },
  { type: 'scatter', title: 'Açık ve geciken', series: ['Açık görev', 'Geciken görev'], items: seriler(['Yazılım', 33, 12], ['Altyapı', 28, 12], ['Proje Yönetimi', 2, 0], [UZUN, 30, 2]) },
  { type: 'bubble', title: 'Açık, geciken, yaklaşan', series: ['Açık', 'Geciken', 'Yaklaşan'], items: seriler(['Yazılım', 33, 12, 9], ['Altyapı', 28, 5, 0], ['Kalite', 15, 3, 4]) },
  { type: 'heatmap', title: 'Birim ve durum', series: ['Yapılacak', 'Devam ediyor', 'Tamamlandı'], items: seriler(['Yazılım', 4, 6, 12], ['Altyapı', 8, 5, 3], ['Kalite', 0, 1, 0]) },
  { type: 'donut', title: 'Durum dağılımı', items: degerler(['Yapılacak', 14], ['Devam ediyor', 9], ['Geciken', 5], ['Tamamlandı', 22], ['Beklemede', 2], ['İptal', 1]) },
  { type: 'pie', title: 'Öncelik', items: degerler(['Kritik', 3], ['Yüksek', 9], ['Orta', 22]) },
  { type: 'kpi', title: 'Öne çıkan göstergeler', unit: 'number', items: degerler(['Açık görev', 62, 'count'], ['Tamamlanma oranı', 14.29, 'percent'], ['Ortalama gecikme', 21, 'days']) },
  { type: 'milestone', title: 'Kilometre taşları', items: [{ label: 'Faz 1 kabulü', date: '2026-10-27' }, { label: UZUN, date: '2026-11-17' }] },
  { type: 'timeline', title: 'Eski terminler', items: [{ label: 'İlk teslim', date: '2025-03-01' }, { label: 'İkinci teslim', date: '2025-04-01' }] },
  { type: 'gantt', title: 'Plan', items: [{ label: 'Analiz', start: '2026-10-11', date: '2026-10-30' }, { label: 'Geliştirme', start: '2026-10-25', date: '2026-12-20' }, { label: 'Tek gün', start: '2026-11-07', date: '2026-11-07' }] }
];

/** Sunucunun kanıtlı yanıtta yazdığı biçimde tablolar ve sıralı liste; hepsinin kendi kaynak satırı vardır. */
const TABLOLAR = [
  `Ekibinizde **5** kişi var. 【R1】\n\n- **Selin Çelik** — **5** görev 【R1】\n- **Mehmet Kaya** — **3** görev 【R1】\n- **${UZUN}** — **1** görev 【R1】`,
  `_Ölçüt: Ekip düzeyi: Müdürlük_\n\n| Grup | Açık görev | Gecikmiş görev | Tamamlanan görev |\n| --- | ---: | ---: | ---: |\n| ${UZUN} | 33 | 12 | 14 |\n| Altyapı | 28 | 12 | 4 |\n| Proje Yönetimi | 2 | 0 | 1 |\n| Kalite | 9 | 3 | 11 |\n\n_Kaynak:_ 【R1】`,
  'Aylara göre tamamlanan görevler aşağıda yer alıyor.',
  '| Ay | Tamamlanan görev |\n| --- | ---: |\n| Ağustos 2026 | 4 |\n| Eylül 2026 | 9 |\n| Ekim 2026 | 7 |\n\n_Kaynak:_ 【R1】',
  `| Görev | Gecikme (gün) | Termin | Sorumlular |\n| --- | ---: | --- | --- |\n| Yük testi · ALT · Altyapı Yenileme | 21 | 15 Ekim 2026 | Mehmet Kaya |\n| Gereksinim belgesi · KAP · ${UZUN} | 3 | 2 Kasım 2026 | Deniz Ufuk KARAAĞAÇLI, Nehir SÜRMELİOĞLU |\n\n_Kaynak:_ 【R1】`,
  '| Proje | Planlanan başlangıç | Planlanan bitiş | Tamamlanma oranı (%) | Durum |\n| --- | --- | --- | ---: | --- |\n| ALT · Altyapı Yenileme | 1 Ekim 2026 | 31 Ocak 2027 | %34,5 | Devam ediyor |\n| KAP · KAP TOOL | 1 Mayıs 2026 | 20 Aralık 2026 | %100 | Tamamlandı |\n\n_Kaynak:_ 【R1】【R2】'
].join('\n\n');

/** Sözleşmenin izin verdiği uzunlukta eksen ve alan adları. */
const UZUN_EKSENLER = ['Planlanan tarihte tamamlanması gereken görev sayısı', 'Gerçekleşen tarihte tamamlanmış olan toplam görev sayısı', 'Faaliyetteki toplam açık iş paketi sayısı'];
const UZUN_EKSENLI = grafik({ type: 'bubble', title: 'Bölümlerin görev dağılımı', series: UZUN_EKSENLER, items: seriler(['Yazılım', 30, 12, 3], ['Altyapı', 25, 10, 5]) });

const kaynak = (id, label, ek = {}) => ({ id, kind: 'task-list', complete: true, label, generatedAt: `${GUN}T08:05:00.000Z`, partial: false, truncated: false,
  counts: { returned: 63, total: 63 }, entity: null, highlights: [{ label: 'Açık görev', value: '62' }, { label: 'Gecikmiş', value: '24' }], ...ek });
const KAYNAKLAR = [kaynak('R1', 'Bölümlere göre görev özeti'), kaynak('R2', 'Görev listesi · 63 görev', { partial: true, truncated: true, counts: { returned: 20, total: 63 } })];

const kimlik = (n) => `6f1c2d3e-4a5b-4c6d-8e7f-${String(n).padStart(12, '0')}`;
const saatOnce = (saat) => new Date(Date.parse(`${GUN}T08:30:00Z`) - saat * 3600000).toISOString();
const GECMIS = [['Bölümlere göre iş yükü', 1], ['Bütün grafik türleri', 2], [`${UZUN} için önümüzdeki otuz günün kilometre taşları`, 5], ['Bu hafta tamamlananlar', 26], ['Gecikme nedenleri', 60],
  ['Baz plan karşılaştırması', 90], ['Kritik yol', 300], ['Toplantı daveti taslağı', 400], ['Haftalık özet', 700]]
  .map(([title, saat], i) => ({ id: kimlik(i + 1), title, createdAt: saatOnce(saat), updatedAt: saatOnce(saat), messageCount: 2 }));
const ILETILER = Object.fromEntries([[GECMIS[0], YANIT], [GECMIS[1], GRAFIKLER.map(grafik).join('\n\n')], [GECMIS[3], TABLOLAR], [GECMIS[4], UZUN_EKSENLI]].map(([konusma, content], n) => [konusma.id, [
  { id: kimlik(100 + n * 2), sequence: 1, role: 'user', content: konusma.title, turnId: kimlik(200 + n), replyToId: null, mode: null, finishReason: null, createdAt: konusma.createdAt, length: konusma.title.length },
  { id: kimlik(101 + n * 2), sequence: 2, role: 'assistant', content, turnId: null, replyToId: kimlik(100 + n * 2), mode: 'standard', finishReason: 'stop', createdAt: konusma.createdAt, length: content.length, evidence: KAYNAKLAR, rotaData: true }
]]));
/** Kayıtta tutulabilen en uzun konuşma: elli soru ve yanıtı. */
const UZUN_KONUSMA = 50;
GECMIS[2].messageCount = UZUN_KONUSMA * 2;
ILETILER[GECMIS[2].id] = dizi(UZUN_KONUSMA, (i) => {
  const ortak = { turnId: kimlik(500 + i), createdAt: GECMIS[2].createdAt };
  const soru = `${i + 1}. soru: ${['Geciken işler neler?', 'Ekibin yükü nasıl dağılıyor?', 'Bu hafta ne bitmeli?'][i % 3]}`;
  const yanit = i % 5 ? `Sentetik yanıt ${i + 1}. 【R1】` : YANIT;
  return [
    { ...ortak, id: kimlik(600 + i * 2), sequence: i * 2 + 1, role: 'user', content: soru, replyToId: null, mode: null, finishReason: null, length: soru.length },
    { ...ortak, id: kimlik(601 + i * 2), sequence: i * 2 + 2, role: 'assistant', content: yanit, turnId: null, replyToId: kimlik(600 + i * 2), mode: 'standard', finishReason: 'stop', length: yanit.length, evidence: KAYNAKLAR, rotaData: true }
  ];
}).flat();

const KIPLER = [{ id: 'standard', label: 'Standart', available: true }, { id: 'deep', label: 'Derin düşünme', available: true }];
const HAZIRLIK = { available: true, reason: null, credentialSource: 'default', modes: KIPLER, limits: { maxMessageChars: 8000, maxConversationMessages: 100 },
  rotaData: { enabled: true, available: true, reason: null, modes: KIPLER }, speech: { available: true, timeoutMs: 180000 } };

/**
 * Sayfanın Bilgin isteklerini karşılar. Sonraki turun akışını `window.__akis`
 * belirler; `{ bekle }` süre, `{ kapi }` ise `window.__ac(ad)` çağrılana kadar durur.
 */
async function sentetikBilgin(page) {
  await page.evaluate(({ gecmis, iletiler, hazirlik }) => {
    const asil = window.fetch.bind(window);
    const kapilar = new Map();
    const kapi = (ad) => { if (!kapilar.has(ad)) { let ac; const soz = new Promise((bitti) => { ac = bitti; }); kapilar.set(ad, { soz, ac }); } return kapilar.get(ad); };
    const json = (veri) => new Response(JSON.stringify({ ok: true, ...veri }), { headers: { 'content-type': 'application/json' } });
    Object.assign(window, { __akis: [], __turlar: [], __istekler: [], __kayitlar: [], __dokum: null, __ac: (ad) => kapi(ad).ac() });
    let sira = 0;
    window.fetch = async (adres, ayar = {}) => {
      const yol = new URL(String(adres?.url ?? adres), location.href).pathname;
      const yontem = ayar.method || 'GET';
      window.__istekler.push(`${yontem} ${yol}`);
      if (yol.endsWith('/ai/assistant')) return json({ assistant: hazirlik });
      if (yol.endsWith('/ai/assistant/transcriptions')) {
        window.__kayitlar.push(ayar.body);
        await kapi(`dokum-${window.__kayitlar.length}`).soz;
        return window.__dokum.hata ? new Response(JSON.stringify(window.__dokum.hata), { status: 503, headers: { 'content-type': 'application/json' } }) : json(window.__dokum);
      }
      const konusma = yol.match(/\/ai\/assistant\/conversations(?:\/([\w-]+))?$/u);
      if (konusma && yontem === 'GET') {
        if (!konusma[1]) return json({ conversations: gecmis, nextCursor: null, scanCursor: null });
        return json({ conversation: gecmis.find((item) => item.id === konusma[1]), messages: iletiler[konusma[1]] || [] });
      }
      if (!yol.endsWith('/ai/assistant/turns')) return asil(adres, ayar);
      const istek = JSON.parse(ayar.body);
      window.__turlar.push(istek);
      sira += 1;
      const numara = (k) => `${k}0000000-0000-4000-8000-${String(sira).padStart(12, '0')}`;
      const at = new Date().toISOString();
      const conversation = { id: istek.conversationId || numara(1), title: istek.message.slice(0, 60), createdAt: at, updatedAt: at, messageCount: 1 };
      const userMessage = { id: numara(2), sequence: 1, role: 'user', content: istek.message, turnId: istek.turnId, replyToId: null, mode: null, finishReason: null, createdAt: at, length: istek.message.length };
      if (!gecmis.some((item) => item.id === conversation.id)) gecmis.unshift(conversation);
      iletiler[conversation.id] = [userMessage];
      const adimlar = window.__akis;
      const kodla = new TextEncoder();
      const akis = new ReadableStream({
        async start(denetim) {
          let bitti = false;
          let metin = '';
          const olay = (ad, veri) => { if (!bitti) denetim.enqueue(kodla.encode(`event: ${ad}\ndata: ${JSON.stringify(veri)}\n\n`)); };
          const kapat = (hata) => { if (bitti) return; bitti = true; if (hata) denetim.error(hata); else denetim.close(); };
          const metniYay = async (adim) => {
            const harfler = Array.from(adim.metin);
            const boy = Math.max(1, adim.parca || harfler.length);
            for (let i = 0; i < harfler.length; i += boy) {
              const parca = harfler.slice(i, i + boy).join('');
              metin += parca;
              olay('delta', { text: parca });
              if (adim.ara) await new Promise((tamam) => setTimeout(tamam, adim.ara));
            }
          };
          ayar.signal?.addEventListener('abort', () => kapat(new DOMException('durduruldu', 'AbortError')));
          for (const adim of adimlar) {
            if (adim.bekle) await new Promise((tamam) => setTimeout(tamam, adim.bekle));
            if (adim.kapi) await kapi(adim.kapi).soz;
            if (adim.kabul) olay('accepted', { v: 1, conversation, userMessage, mode: istek.mode, replay: false, context: { trimmed: false, omittedMessages: 0 }, rotaData: adim.rota !== false });
            if (adim.durum) olay('status', adim.durum);
            if (adim.metin) await metniYay(adim);
            if (adim.ham && !bitti) denetim.enqueue(kodla.encode(adim.ham));
            if (adim.hata) olay('error', adim.hata);
            if (adim.kopar) { await new Promise((tamam) => setTimeout(tamam, 60)); kapat(new TypeError('bağlantı koptu')); }
            if (adim.bitti) {
              const assistantMessage = { id: numara(3), sequence: 2, role: 'assistant', turnId: null, replyToId: userMessage.id, mode: istek.mode, finishReason: adim.sonuc || 'stop', createdAt: at,
                length: metin.trim().length, rotaData: adim.rota !== false, ...(adim.kanit ? { evidence: adim.kanit } : {}) };
              iletiler[conversation.id] = [userMessage, { ...assistantMessage, content: metin.trim() }];
              olay('done', { conversation: { ...conversation, messageCount: 2 }, assistantMessage, replayed: false });
            }
          }
          kapat();
        }
      });
      return new Response(akis, { headers: { 'content-type': 'text/event-stream', 'x-mergen-rota-assistant-protocol': '1' } });
    };
  }, { gecmis: GECMIS, iletiler: ILETILER, hazirlik: HAZIRLIK });
}

const panel = (page) => page.locator('.rota-assistant');
const alan = (page) => page.locator('.rota-assistant-composer .rota-assistant-input');
const sonYanit = (page) => page.locator('.rota-assistant-answer').last();

async function bilginiAc(page) {
  const acici = page.locator('button.rota-assistant-launcher').first();
  await acici.waitFor({ state: 'attached' });
  if (!(await acici.isVisible())) await page.locator('.topbar').getByRole('button', { name: /menü/iu }).click();
  await acici.click();
  await page.locator('.rota-assistant-welcome').waitFor();
  await page.waitForFunction(() => !document.querySelector('.rota-assistant-suggestion:disabled'));
}

async function sor(page, metin, akis) {
  await page.evaluate((adimlar) => { window.__akis = adimlar; }, akis);
  await alan(page).fill(metin);
  await page.locator('.rota-assistant-send:enabled').waitFor();
  await alan(page).press('Enter');
}

async function gecmisiGoster(page) {
  if (await page.locator('.rota-assistant-history').isVisible()) return;
  await page.locator('.rota-assistant-title').click();
  await page.locator('.rota-assistant-history').waitFor();
}

async function konusmaAc(page, sira) {
  await gecmisiGoster(page);
  await page.locator('.rota-assistant-history-open', { hasText: GECMIS[sira].title }).click();
  await page.locator('.rota-assistant-foot').first().waitFor();
}

const yeniKonusma = (page) => panel(page).getByRole('button', { name: 'Yeni konuşma', exact: true }).first().click();
const bitsin = (page) => page.waitForFunction(() => {
  const yanitlar = document.querySelectorAll('.rota-assistant-answer');
  return yanitlar.length && !yanitlar[yanitlar.length - 1].matches('[aria-busy]');
});
const kabul = { kabul: true };
const bitti = { bitti: true, kanit: KAYNAKLAR };
const thread = { kapsam: '.rota-assistant', kayan: '.rota-assistant-thread' };

/** Bilgin'in bütün yüzeyleri ve durumları, boyanan renklerle. */
export async function bilginKarsitligi(page) {
  await sentetikBilgin(page);
  const { olc, bitir } = olcumDefteri(page);
  const uzerinde = async (secici, ad, kapsam = '.rota-assistant') => {
    await page.locator(secici).first().hover();
    await olc(ad, { kapsam, enAz: 1 });
  };
  await bilginiAc(page);
  await olc('Karşılama');
  await uzerinde('.rota-week-face >> nth=2', 'Taşın yüzü üzerinde');
  await page.locator('.rota-week-face').first().focus();
  await page.keyboard.press('ArrowRight');
  await olc('Taşın yüzü odakta', { kapsam: '.rota-week', enAz: 7 });
  await uzerinde('.rota-assistant-suggestion', 'Örnek soru üzerinde');
  await uzerinde('.rota-assistant-new', 'Yeni konuşma üzerinde');
  await uzerinde('.rota-assistant-history-item >> nth=1', 'Geçmiş satırı üzerinde');
  await page.locator('.rota-assistant-history-item').nth(1).getByRole('button', { name: /sil/iu }).click();
  await olc('Silme onayı', { kapsam: '.rota-assistant-side' });
  await page.locator('.rota-assistant-side').getByRole('button', { name: 'Vazgeç' }).click();
  await page.locator('.rota-assistant-history-filter input').fill('bulunmaz');
  await olc('Süzgeçte sonuç yok', { kapsam: '.rota-assistant-side', enAz: 3 });
  await page.locator('.rota-assistant-history-filter input').fill('');
  await page.locator('.rota-composer-options').click();
  await page.locator('.rota-composer-menu').waitFor();
  await olc('Yanıt seçenekleri', { kapsam: '.rota-composer-menu', enAz: 6 });
  for (let i = 0; i < await page.locator('.rota-composer-menu button').count(); i += 1) await uzerinde(`.rota-composer-menu button >> nth=${i}`, `Yanıt seçeneği ${i + 1} üzerinde`, '.rota-composer-menu');
  await page.keyboard.press('Escape');

  await konusmaAc(page, 1);
  await olc('Bütün grafikler', { ...thread, enAz: 150 });
  await page.locator('.assistant-chart-data').evaluateAll((liste) => liste.forEach((el) => { el.open = true; }));
  await olc('Değer tabloları', { ...thread, enAz: 200 });
  for (const secici of ['.assistant-chart-fill', '.assistant-chart-hit', '.assistant-chart-legend-item']) {
    const isaret = page.locator(secici).first();
    await isaret.scrollIntoViewIfNeeded();
    await isaret.hover();
    await page.locator('.rich-tip').waitFor();
    await olc(`${secici} ipucu`, { kapsam: '.rich-tip', enAz: 1 });
    await page.mouse.move(0, 0);
    await page.locator('.rich-tip').waitFor({ state: 'detached' });
  }
  await grafikIsaretleri(page);

  await konusmaAc(page, 3);
  await tabloGorunumleri(page, (ad) => olc(ad, { ...thread, enAz: 80 }));

  await konusmaAc(page, 0);
  await olc('Yanıt', thread);
  await uzerinde('.assistant-md-cite', 'Kaynak numarası üzerinde');
  await page.locator('.assistant-md-cite').first().click();
  await olc('Kaynak kartı', { kapsam: '.rich-tip', enAz: 5 });
  await page.keyboard.press('Escape');
  await page.locator('.rota-assistant-foot-action[aria-expanded]').click();
  await olc('Kaynak listesi', thread);

  await yeniKonusma(page);
  await sor(page, 'Bekleyen soru', [kabul, { durum: { phase: 'tools', topic: 'tasks' } }, { kapi: 'metin' }, { metin: 'Yanıtın ilk bölümü geldi.' }, { kapi: 'son' }, { hata: { code: 'AI_PROVIDER_UNAVAILABLE', message: 'Yapay zekâ hizmeti şu anda yanıt vermiyor.', retryable: true } }]);
  await sonYanit(page).getByText('Görevler inceleniyor…').waitFor();
  await olc('Bekleme', { kapsam: '.rota-assistant-main', enAz: 5 });
  await page.evaluate(() => window.__ac('metin'));
  await sonYanit(page).getByText('Yanıtın ilk bölümü geldi.').waitFor();
  await olc('Yazma', { kapsam: '.rota-assistant-main', enAz: 5 });
  await uzerinde('.rota-assistant-stop', 'Durdur üzerinde');
  await page.evaluate(() => window.__ac('son'));
  await bitsin(page);
  await olc('Hizmet hatası', { kapsam: '.rota-assistant-main', enAz: 5 });
  bitir();
}

/** Yanıttaki her tablonun bütün görünümleri açılır ve ölçülür. */
async function tabloGorunumleri(page, olc) {
  const tablolar = page.locator('.answer-sheet');
  assert.equal(await tablolar.count(), 4);
  assert.equal(await page.locator('.answer-ranks > li').count(), 3);
  for (let sira = 0; sira < await tablolar.count(); sira += 1) {
    const secenekler = tablolar.nth(sira).locator('.answer-sheet-head').getByRole('button');
    const adet = await secenekler.count();
    assert.ok(adet >= 3, `${sira + 1}. tablonun grafik görünümleri olmalı`);
    for (let i = 0; i < adet; i += 1) {
      await secenekler.nth(i).click();
      const ad = `${sira + 1}. tablo ${await secenekler.nth(i).getAttribute('aria-label') || await secenekler.nth(i).innerText()}`;
      assert.equal(await tablolar.nth(sira).locator('.answer-sheet-chart').count(), Number(i > 0), ad);
      assert.equal(await tablolar.nth(sira).locator('table').count(), 1, 'Tablo her görünümde yerindedir.');
      await olc(ad);
    }
  }
}

/** Grafik işaretleri yüzeyden en az 3:1 ayrışır; komşu seriler arasında yüzey rengi boşluk vardır. */
async function grafikIsaretleri(page) {
  const eksikler = await page.evaluate(() => {
    const tuval = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const parlaklik = (renk, zemin) => {
      tuval.fillStyle = zemin; tuval.fillRect(0, 0, 1, 1); tuval.fillStyle = renk; tuval.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...tuval.getImageData(0, 0, 1, 1).data].map((k) => { const s = k / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let zeminOgesi = document.querySelector('.assistant-chart');
    while (getComputedStyle(zeminOgesi).backgroundColor === 'rgba(0, 0, 0, 0)') zeminOgesi = zeminOgesi.parentElement;
    const zemin = getComputedStyle(zeminOgesi).backgroundColor;
    const sonuc = new Set();
    let olculen = 0;
    for (const [secici, ozellik] of [['.assistant-chart-fill', 'backgroundColor'], ['.assistant-chart-stack-part', 'backgroundColor'], ['.assistant-chart-line-path', 'stroke'], ['.assistant-chart-dot', 'fill'],
      ['.assistant-chart-slice', 'fill'], ['.assistant-chart-span', 'backgroundColor'], ['.assistant-chart-day', 'backgroundColor'], ['.assistant-chart-swatch', 'backgroundColor']]) {
      for (const oge of document.querySelectorAll(secici)) {
        const renk = getComputedStyle(oge)[ozellik];
        if (renk === 'rgba(0, 0, 0, 0)' || renk === 'none') continue;
        const [a, b] = [parlaklik(renk, zemin), parlaklik(zemin, zemin)];
        const oran = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        olculen += 1;
        if (oran < 3) sonuc.add(`${secici} ${renk}: ${oran.toFixed(2)}`);
      }
    }
    return olculen > 60 ? [...sonuc] : [`yalnız ${olculen} işaret ölçüldü`];
  });
  assert.deepEqual(eksikler, [], 'Grafik işaretleri zeminden ayrışmalı.');
}

/** Taşma, ekran dışında kalan denetim ve okunmayacak kadar küçük yazı. */
async function yerlesimSaglam(page, ad) {
  const sorunlar = await page.evaluate(() => {
    const liste = [];
    const yazi = parseFloat(getComputedStyle(document.body).zoom) || 1;
    const kok = document.scrollingElement;
    if (kok.scrollWidth > kok.clientWidth + 1) liste.push(`sayfa yatay taşıyor: ${kok.scrollWidth - kok.clientWidth}`);
    for (const secici of ['.rota-assistant', '.rota-assistant-main', '.rota-assistant-head', '.rota-assistant-thread', '.rota-assistant-composer-box', '.rota-assistant-side', '.rota-composer-menu', '.rich-tip']) {
      for (const oge of document.querySelectorAll(secici)) {
        const r = oge.getBoundingClientRect();
        if (!r.width) continue;
        if (oge.scrollWidth > oge.clientWidth + 1) liste.push(`${secici} yatay taşıyor: ${oge.scrollWidth - oge.clientWidth}`);
        if (r.left < -1 || r.right > innerWidth + 1) liste.push(`${secici} ekran dışında: ${Math.round(r.left)}–${Math.round(r.right)} / ${innerWidth}`);
      }
    }
    for (const oge of document.querySelectorAll('.rota-assistant svg text')) {
      const r = oge.getBoundingClientRect();
      const olcek = oge.ownerSVGElement.getScreenCTM()?.a || 1;
      if (r.width && parseFloat(getComputedStyle(oge).fontSize) * olcek < 10 * Math.min(1, yazi)) liste.push(`küçük yazı: “${oge.textContent}”`);
    }
    return [...new Set(liste)];
  });
  assert.deepEqual(sorunlar, [], ad);
}

/** Uzun eksen ve alan adları tablo açılmadan, kırpılmadan okunur. */
async function eksenAdlariOkunur(page) {
  await yerlesimSaglam(page, 'Uzun eksen adları');
  assert.equal(await page.locator('.assistant-chart-data').evaluate((el) => el.open), false);
  const okunan = await page.locator('.assistant-chart-series-legend.is-axes').evaluate((el) => {
    const panel = el.closest('.rota-assistant-main').getBoundingClientRect();
    const sigar = [el, ...el.querySelectorAll('*')].every((oge) => {
      const r = oge.getBoundingClientRect();
      return r.left >= panel.left - 1 && r.right <= panel.right + 1 && (oge === el || getComputedStyle(oge).textOverflow !== 'ellipsis');
    });
    return sigar && el.scrollWidth <= el.clientWidth + 1 ? el.innerText : '';
  });
  for (const ad of UZUN_EKSENLER) assert.ok(okunan.replace(/\s+/gu, ' ').includes(ad), `eksen adı okunmuyor: ${ad}`);
}

/** Odaktaki sayfa denetiminin görünen ortası dokun altında mı? Dok çekilmişse örtmez. */
const odakDurumu = (page) => page.evaluate(async () => {
  await new Promise((tamam) => { requestAnimationFrame(() => requestAnimationFrame(tamam)); });
  const oge = document.activeElement;
  const dok = document.querySelector('.rota-assistant.is-dock');
  const r = oge.getBoundingClientRect();
  const nokta = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
  return {
    sayfada: Boolean(oge.closest('.main-body > .content')), dokta: dok.contains(oge), cekildi: dok.hasAttribute('data-yielding'),
    ortulu: r.width > 0 && dok.contains(nokta), ad: oge.getAttribute('aria-label') || oge.textContent.trim().slice(0, 40)
  };
});

/** İçeriğin üstünde duran dok, klavye odağındaki denetimi örtmez; yan yana düzende hiç çekilmez. */
export async function bilginOdagiOrtmez(page) {
  await sentetikBilgin(page);
  await bilginiAc(page);
  const ustte = await page.locator('.rota-assistant.is-dock').evaluate((el) => getComputedStyle(el).position === 'absolute');
  const cekilen = [];
  for (const tus of ['Shift+Tab', 'Tab']) {
    if (tus === 'Tab') await page.locator('.main-body > .content').evaluate((el) => [...el.querySelectorAll('button, a[href], input, [tabindex="0"]')].find((oge) => oge.offsetParent && !oge.disabled).focus());
    for (let i = 0; i < 160; i += 1) {
      const durum = await odakDurumu(page);
      if (durum.sayfada) assert.equal(durum.ortulu, false, `dok odaktaki denetimi örtüyor: ${durum.ad}`);
      if (durum.dokta) assert.equal(durum.cekildi, false, 'Bilgin odaktayken yerindedir.');
      if (durum.cekildi) cekilen.push(durum.ad);
      if (tus === 'Tab' ? durum.dokta : !durum.sayfada && !durum.dokta) break;
      await page.keyboard.press(tus);
    }
  }
  if (!ustte) return assert.deepEqual(cekilen, [], 'Yan yana düzende dok yerinde kalmalı.');
  assert.ok(cekilen.length > 2, 'Örtülen denetimler sınanmalı.');
  assert.ok((await odakDurumu(page)).dokta, 'Sekme sırası Bilgin’e geri döner.');
  // Dok çekiliyken açılan eylem görünür; odak Bilgin'e dönünce dok yerine gelir.
  await page.getByRole('button', { name: 'Düzenle', exact: true }).focus();
  assert.deepEqual(await odakDurumu(page).then(({ cekildi, ortulu }) => ({ cekildi, ortulu })), { cekildi: true, ortulu: false });
  await alan(page).focus();
  assert.equal((await odakDurumu(page)).cekildi, false);
  await konusmaAc(page, 0);
  await page.locator('.assistant-md-cite').first().hover();
  await page.locator('.rich-tip.ice-card').waitFor();
  const duzenle = page.getByRole('button', { name: 'Düzenle', exact: true });
  await duzenle.focus();
  assert.equal((await odakDurumu(page)).cekildi, true);
  await page.locator('.rich-tip.ice-card').waitFor({ state: 'detached' });
  assert.ok(await duzenle.evaluate(node => node === document.activeElement));
}

/** Karşılama, geçmiş, yanıt, grafikler, kaynak kartı ve seçenekler görünüme sığar. */
export async function bilginYerlesimi(page) {
  await sentetikBilgin(page);
  await bilginiAc(page);
  await yerlesimSaglam(page, 'Karşılama');
  assert.ok(await page.locator('.rota-assistant-composer-box').evaluate((el) => {
    const kaydirici = el.closest('.rota-assistant-main');
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    return r.bottom <= innerHeight + 1 && r.top >= kaydirici.getBoundingClientRect().top - 1;
  }), 'Yazma alanı görünür olmalı.');
  await page.locator('.rota-composer-options').click();
  await page.locator('.rota-composer-menu').waitFor();
  await yerlesimSaglam(page, 'Yanıt seçenekleri');
  await page.keyboard.press('Escape');
  await gecmisiGoster(page);
  await yerlesimSaglam(page, 'Geçmiş');
  await konusmaAc(page, 1);
  assert.equal(await page.locator('figure.assistant-chart').count(), GRAFIKLER.length, 'Yığılmış çubuk dışındaki bütün grafikler çizilmeli');
  await yerlesimSaglam(page, 'Bütün grafikler');
  await konusmaAc(page, 3);
  await tabloGorunumleri(page, (ad) => yerlesimSaglam(page, ad));
  await konusmaAc(page, 4);
  await eksenAdlariOkunur(page);
  await konusmaAc(page, 0);
  assert.equal(await page.locator('figure.assistant-chart.is-stacked').count(), 1);
  await yerlesimSaglam(page, 'Yanıt');
  const numara = page.locator('.assistant-md-cite').first();
  await numara.scrollIntoViewIfNeeded();
  await numara.click();
  await page.locator('.rich-tip').waitFor();
  await yerlesimSaglam(page, 'Kaynak kartı');
  await page.keyboard.press('Escape');
  await page.locator('.rich-tip').waitFor({ state: 'detached' });
}

const turSayisi = (page) => page.evaluate(() => window.__turlar.length);
const konum = (page) => page.locator('.rota-assistant-thread').evaluate((el) => ({ ust: el.scrollTop, alt: el.scrollHeight - el.clientHeight - el.scrollTop }));

/** Komut paletinden Bilgin'e geçildiğinde gizlenen panonun menüleri klavyeyi bırakır. */
export async function bilginKanbanGecisi(page) {
  await sentetikBilgin(page);
  await page.locator('.kanban-look').getByText('Akış', { exact: true }).click();
  const gorunum = page.locator('.kanban-look [aria-label="Görünüm"]');
  const kart = page.locator('.kanban [data-task-id]').first();
  const kulvar = page.locator('.flow-menu [aria-label="Kulvar"] [aria-pressed="true"]');
  await gorunum.press('Enter');
  const secim = await kulvar.innerText();
  for (const yol of ['görünüm', 'kart', 'sağ tık']) {
    if (yol === 'kart') await kart.press('Shift+F10');
    if (yol === 'sağ tık') await kart.click({ button: 'right' });
    const menu = page.locator(yol === 'görünüm' ? '.flow-menu' : '.action-menu');
    await menu.waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.cmd-input').fill('Deneme sorusu');
    await page.keyboard.press('ControlOrMeta+Enter');
    await menu.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.matches('.rota-assistant-input') && document.activeElement.value === 'Deneme sorusu');
    await page.keyboard.press('Tab');
    assert.ok(await panel(page).evaluate((el) => el.contains(document.activeElement)), yol);
    await page.keyboard.press('Space');
    assert.equal(await turSayisi(page), 0);
    await page.keyboard.press('Escape');
    await alan(page).fill('');
    await page.locator('button.rota-assistant-launcher').first().click();
    await gorunum.waitFor();
    assert.equal(await menu.count(), 0);
  }
  await gorunum.press('Enter');
  assert.equal(await kulvar.innerText(), secim);
  await page.keyboard.press('Escape');
}

const enAltta = (page) => page.waitForFunction(() => { const el = document.querySelector('.rota-assistant-thread'); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; });

// Tekerlek bildirimi izlemeyi hemen kapatır, tarayıcı kaydırmayı sonraki karede uygulayabilir.
// Okuma konumu düğmenin görünmesine göre değil, gerçek yukarı hareketten sonra ölçülür.
async function yukariKaydir(page, miktar) {
  const konusma = page.locator('.rota-assistant-thread');
  await konusma.hover();
  const once = await konum(page);
  await page.mouse.wheel(0, -miktar);
  await page.waitForFunction(ust => document.querySelector('.rota-assistant-thread').scrollTop < ust, once.ust);
  await page.locator('.rota-assistant-jump').waitFor();
}

/** Yanıt hazırlanırken konuşma en altta kalır; okurun hareketi ve kullandığı denetim görünümü altından kaydırmaz. */
async function izlemeKorunur(page, paragraf) {
  const dugme = page.locator('.rota-assistant-jump');
  await yeniKonusma(page);
  // Yukarı çıkıp akış sürerken aşağı dönen okur yeniden izler.
  await sor(page, 'Akan yanıt', [kabul, { metin: `${paragraf}\n\n`.repeat(12), parca: 90, ara: 4 }, { kapi: 'surdur' }, { metin: `${paragraf}\n\n`.repeat(14), parca: 24, ara: 12 }, bitti]);
  await page.waitForFunction(() => { const el = document.querySelector('.rota-assistant-thread'); return el && el.scrollHeight > el.clientHeight * 1.6; });
  await yukariKaydir(page, 300);
  await page.evaluate(() => window.__ac('surdur'));
  await page.mouse.wheel(0, 4000);
  await dugme.waitFor({ state: 'detached' });
  await bitsin(page);
  await enAltta(page);
  // Yazma alanı büyüyünce son satır örtülmez.
  await alan(page).fill('Uzun taslak\n'.repeat(5));
  await enAltta(page);
  assert.equal(await dugme.count(), 0);
  await alan(page).fill('');

  // Tek parça gelen tablo ve grafik de en alta kadar izlenir; görünüm düğmesi basıldığı yerde kalır.
  await yeniKonusma(page);
  await sor(page, 'Tek parça yanıt', [kabul, { metin: `${paragraf}\n\n`.repeat(6) + TABLOLAR }, bitti]);
  await bitsin(page);
  await enAltta(page);
  assert.equal(await dugme.count(), 0);
  const gorunum = sonYanit(page).locator('.answer-sheet').last().getByRole('button', { name: 'Tablo', exact: true });
  await gorunum.scrollIntoViewIfNeeded();
  const sayfa = sonYanit(page).locator('.answer-sheet').last();
  for (const secenek of await sayfa.locator('.answer-sheet-head button').all()) {
    const once = (await secenek.boundingBox()).y;
    await secenek.click();
    await secenek.evaluate(async node => {
      await document.fonts.ready;
      await Promise.all(node.closest('.answer-sheet').getAnimations({ subtree: true })
        .filter(oynatim => oynatim.effect.getTiming().iterations !== Infinity).map(oynatim => oynatim.finished.catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await secenek.getAttribute('aria-pressed'), 'true');
    assert.ok(Math.abs((await secenek.boundingBox()).y - once) <= 1, 'Basılan görünüm düğmesi yerinde kalmalı.');
  }
}

/** Word dosyası tarayıcıda iner, PDF kopyası yazdırma penceresine hazırlanır; ikisi de istek göndermez ve iz bırakmaz. */
async function disaAktarim(page, sutun = 0) {
  const ac = () => panel(page).getByRole('button', { name: 'Konuşmayı dışa aktar', exact: true }).click();
  const secenek = (ad) => page.locator('.rota-assistant-export').getByRole('button', { name: ad });
  await page.evaluate(() => { window.__istekler.length = 0; window.__yazdirma = 0; window.print = () => { window.__yazdirma += 1; }; });
  await ac();
  const [indirilen] = await Promise.all([page.waitForEvent('download'), secenek(/^Word belgesi/u).click()]);
  assert.match(indirilen.suggestedFilename(), /^Bilgin_.+\.docx$/u);
  const sayfaAdi = await page.title();
  await ac();
  await secenek(/^PDF/u).click();
  await page.waitForFunction(() => window.__yazdirma === 1);
  assert.match(await page.title(), /^Bilgin_/u);
  const kopya = page.locator('.conversation-print');
  assert.deepEqual([await kopya.locator('table').count() > 0, await kopya.locator('figure').count(), await kopya.locator('details:not([open])').count()], [true, 1, 0]);
  await page.emulateMedia({ media: 'print' });
  const grafik = kopya.locator('figure');
  assert.ok(await grafik.isVisible(), 'Grafik yazdırma düzeninde görünür kalmalı.');
  assert.equal(await grafik.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  assert.equal(await grafik.evaluate(node => getComputedStyle(node).breakInside), 'avoid', 'Bir sayfaya sığan grafik bölünmez.');
  assert.ok(await kopya.locator('.rota-assistant-user').evaluateAll(sorular => sorular.every(soru => getComputedStyle(soru).breakAfter === 'avoid')),
    'Soru yanıtından ayrı sayfada kalmaz.');
  const kisaTablolar = kopya.locator('p + .answer-sheet:not(:has(tbody > tr:nth-child(9)))');
  assert.ok(await kisaTablolar.count() > 0, 'Paragrafın hemen ardından kısa tablo gelmeli.');
  assert.ok(await kisaTablolar.evaluateAll(kutular => kutular.every(kutu => getComputedStyle(kutu).breakBefore === 'avoid')),
  'Kısa tablo onu tanıtan paragraftan ayrı sayfada kalmaz.');
  if (sutun) {
    const satirlar = grafik.locator('.assistant-chart-bars > li');
    assert.equal(await satirlar.count(), sutun);
    assert.ok(await satirlar.evaluateAll(rows => rows.every(row => {
      const stil = getComputedStyle(row);
      return stil.display === 'inline-block' && stil.breakInside === 'avoid'
        && row.querySelector('.assistant-chart-label') && row.querySelector('.assistant-chart-bar');
    })), 'Sütun ve etiketi sayfalar arasında bölünmeyen bir kutuda olmalı.');
    assert.ok(await satirlar.evaluateAll(rows => rows.every(row => {
      const alan = row.closest('figure').getBoundingClientRect();
      const kutu = row.getBoundingClientRect();
      return kutu.width > 0 && kutu.left >= alan.left - 1 && kutu.right <= alan.right + 1;
    })), 'Bütün sütunlar baskı alanına sığmalı.');
  }
  const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await kopya.waitFor({ state: 'detached' });
  assert.equal(await page.title(), sayfaAdi);
  assert.deepEqual((await page.evaluate(() => window.__istekler)).filter((istek) => istek.includes('/api/')), [], 'Dışa aktarma sunucuya istek göndermemeli.');
}

/** Yazma, gönderme, akış, durdurma, konuşma değiştirme ve hata yolları. */
export async function bilginDavranisi(page) {
  await sentetikBilgin(page);
  await bilginiAc(page);

  // Karşılamadaki seçim yalnız soruyu yazar; yer, geçmiş ve pencere değişikliği taslağı korur ve istek göndermez.
  await page.locator('.rota-assistant-suggestion').first().click();
  const taslak = await alan(page).inputValue();
  assert.ok(taslak.length > 10);
  await page.evaluate(() => { window.__istekler.length = 0; });
  await page.locator('.rota-week-face').nth(3).hover();
  await panel(page).getByRole('button', { name: 'Yanda tut' }).click();
  await panel(page).getByRole('button', { name: 'Tam sayfada aç' }).click();
  const boyut = page.viewportSize();
  await page.setViewportSize({ width: 700, height: 800 });
  await page.setViewportSize(boyut);
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.cmd-input').fill('gant');
  await page.locator('.cmd-row').first().waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('.cmd-panel').waitFor({ state: 'detached' });
  assert.equal(await alan(page).inputValue(), taslak, 'Taslak korunmalı.');
  assert.deepEqual(await page.evaluate(() => window.__istekler), [], 'Görünüm ve arama istek göndermemeli.');

  // Shift+Enter satır açar, birleştirme sırasındaki Enter ve art arda Enter fazladan göndermez.
  await alan(page).fill('Birinci satır');
  await alan(page).press('Shift+Enter');
  await alan(page).pressSequentially('ikinci');
  assert.equal(await alan(page).inputValue(), 'Birinci satır\nikinci');
  await alan(page).evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })));
  assert.equal(await turSayisi(page), 0);
  const paragraf = 'Uzun yanıtın sentetik paragrafı okunurken görünüm yerinde kalmalıdır. '.repeat(4);
  await page.evaluate((adimlar) => { window.__akis = adimlar; }, [kabul, { durum: { phase: 'reasoning' } }, { metin: `${paragraf}\n\n`.repeat(20), parca: 90, ara: 4 }, { kapi: 'devam' }, { metin: `${paragraf}\n\n`.repeat(6), parca: 90, ara: 4 }, bitti]);
  await alan(page).press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  // Okur yukarı çıkınca akış onu sürüklemez; "En yeni" izlemeyi geri verir.
  await page.waitForFunction(() => { const el = document.querySelector('.rota-assistant-thread'); return el && el.scrollHeight > el.clientHeight * 2; });
  await yukariKaydir(page, 400);
  const okunan = await konum(page);
  await page.evaluate(() => window.__ac('devam'));
  await bitsin(page);
  assert.ok(Math.abs((await konum(page)).ust - okunan.ust) <= 1, 'Okunan yer kaymamalı.');
  await page.locator('.rota-assistant-jump').click();
  await page.waitForFunction(() => { const el = document.querySelector('.rota-assistant-thread'); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; });
  assert.equal(await turSayisi(page), 1, 'Tek soru tek istektir.');
  await izlemeKorunur(page, paragraf);

  // Yarım Markdown akarken çizim bozulmaz; tamamlanınca tablo ve grafik çizilir.
  await yeniKonusma(page);
  await sor(page, 'Tablo ve grafik', [kabul, { metin: YANIT, parca: 23, ara: 2 }, bitti]);
  await bitsin(page);
  assert.equal(await sonYanit(page).locator('table').count(), 1);
  assert.equal(await sonYanit(page).locator('figure').count(), 1);
  assert.doesNotMatch(await sonYanit(page).innerText(), /rota-chart|\{"version"/u);
  await disaAktarim(page);
  for (const type of ['column', 'stackedColumn', 'percentColumn']) {
    await yeniKonusma(page);
    const tek = type === 'column';
    const genis = grafik({ type, title: 'Haftalık durum', unit: 'hours', ...(tek ? {} : { series: ['Açık', 'Biten'] }),
      items: dizi(10, i => ({ label: `Hafta ${i + 1}`, ...(tek ? { value: 1200 + i } : { values: [600, 600 + i] }) })) });
    const giris = tek ? '' : 'Kısa paragraf.\n\n'.repeat(10);
    await sor(page, 'Haftalık durum', [kabul, { metin: giris + genis + '\n\n' + TABLOLAR }, bitti]);
    await bitsin(page);
    await disaAktarim(page, 10);
  }

  // Konuşma değişince geç gelen yanıt başka konuşmaya yazılmaz; dönünce kendi yerindedir.
  await yeniKonusma(page);
  await sor(page, 'Geç gelen yanıt', [kabul, { kapi: 'gec' }, { metin: 'Bu yanıt geç geldi.' }, bitti]);
  await sonYanit(page).waitFor();
  await konusmaAc(page, 0);
  const geciken = page.locator('.rota-assistant-history-open', { hasText: 'Geç gelen yanıt' });
  await geciken.getByText('Yanıt hazırlanıyor').waitFor({ state: 'attached' });
  await page.evaluate(() => window.__ac('gec'));
  await geciken.getByText('Yanıt hazırlanıyor').waitFor({ state: 'detached' });
  assert.doesNotMatch(await page.locator('.rota-assistant-thread').innerText(), /geç geldi/u);
  await page.locator('.rota-assistant-history-open', { hasText: 'Geç gelen yanıt' }).click();
  await sonYanit(page).getByText('Bu yanıt geç geldi.').waitFor();

  // Durdurunca yazılan bölüm kalır; sunucudaki sonuç arkada sorulurken yeniden deneme hemen kullanılabilir.
  await yeniKonusma(page);
  await sor(page, 'Durdurulacak yanıt', [kabul, { metin: 'Yazılmış bölüm burada kalır.' }, { kapi: 'hic' }]);
  await sonYanit(page).getByText('Yazılmış bölüm burada kalır.').waitFor();
  await page.locator('.rota-assistant-stop').click();
  await sonYanit(page).getByRole('button', { name: 'Yeniden dene', exact: true }).waitFor({ timeout: 2000 });
  assert.match(await sonYanit(page).innerText(), /Yazılmış bölüm burada kalır\./u);

  // Kopan bağlantı, hizmet hatası ve bozuk akış başarı gibi görünmez; yeniden deneme tek yeni istektir.
  await yeniKonusma(page);
  await sor(page, 'Kopan bağlantı', [kabul, { metin: 'Yarım kalan' }, { kopar: true }]);
  await sonYanit(page).getByText('Yanıtın sonucu kontrol ediliyor').waitFor();
  await yeniKonusma(page);
  await sor(page, 'Hizmet hatası', [kabul, { metin: 'Yarım kalan' }, { bekle: 60, hata: { code: 'AI_PROVIDER_UNAVAILABLE', message: 'Yapay zekâ hizmeti şu anda yanıt vermiyor.', retryable: true } }]);
  await bitsin(page);
  const yeniden = sonYanit(page).getByRole('button', { name: /Yeniden dene/u });
  await yeniden.waitFor();
  const once = await turSayisi(page);
  await page.evaluate((adimlar) => { window.__akis = adimlar; }, [kabul, { metin: 'İkinci denemede tamamlandı.' }, bitti]);
  await yeniden.click();
  await sonYanit(page).getByText('İkinci denemede tamamlandı.').waitFor();
  assert.equal(await turSayisi(page), once + 1);
  assert.equal(await page.locator('.rota-assistant-turn').count(), 1, 'Yeniden deneme soruyu yinelemez.');
  await yeniKonusma(page);
  await sor(page, 'Bozuk olay', [kabul, { ham: 'event: delta\ndata: {bozuk\n\n' }]);
  await sonYanit(page).getByText('Yanıtın sonucu kontrol ediliyor').waitFor();
  assert.doesNotMatch(await sonYanit(page).innerText(), /bozuk/u);
}

const ACICILAR = { serit: '.rota-guide-rail', dizin: '.rota-guide-index', sabit: '.rota-guide-question' };
/** Sorunun başı görünür alanın üstünde, sabit satırın altında mı? */
const soruBasta = (page, sira) => page.waitForFunction((i) => {
  const alan = document.querySelector('.rota-assistant-thread');
  const soru = alan.querySelectorAll('.rota-assistant-user')[i].getBoundingClientRect();
  const satir = document.querySelector('.rota-guide-row.is-shown')?.getBoundingClientRect().bottom ?? 0;
  const ust = Math.max(alan.getBoundingClientRect().top, satir);
  return soru.top >= ust - 1 && soru.top <= ust + 48;
}, sira);

/** Ayarlar'dan seçilen görünümler: aynı konuşma, aynı gezinme ve aynı dışa aktarma bütün seçeneklerde çalışır. */
export async function bilginGorunumleri(page, { senaryo: { tweaks = {} } }) {
  await sentetikBilgin(page);
  const { olc, bitir } = olcumDefteri(page);
  const { assistantNavigation: gezinme = 'serit', assistantWaiting: bekleme = 'iz', assistantLayout: duzen = 'masa', assistantPhoto = true } = tweaks;
  await bilginiAc(page);
  for (let i = 0; i < 4; i += 1) {
    await sor(page, `${i + 1}. soru: iş yükü`, [kabul, { durum: { phase: 'tools', topic: 'tasks' } }, { metin: YANIT }, bitti]);
    await page.waitForFunction((n) => document.querySelectorAll('.rota-assistant-answer.is-complete').length === n, i + 1);
  }
  await olc('Konuşma', { ...thread, enAz: 80 });
  await yerlesimSaglam(page, 'Konuşma');
  assert.equal(await page.locator('.rota-assistant-user-photo').count(), assistantPhoto ? 4 : 0);
  const gorunum = await page.locator('.rota-assistant[data-layout]').evaluate(el =>
    [el.dataset.layout, el.dataset.messages, el.dataset.navigation]);
  assert.deepEqual(gorunum, [duzen, tweaks.assistantMessages ?? 'zemin', gezinme]);
  const genis = await panel(page).evaluate((el) => el.clientWidth);
  if (duzen === 'kaynak' && genis >= 1000) {
    const kaynak = page.locator('.rota-assistant-side.is-sources');
    await kaynak.waitFor();
    assert.equal(await kaynak.getAttribute('tabindex'), '0', 'Kaynak sütununa klavyeyle girilebilmelidir.');
    await olc('Kaynak sütunu', { kapsam: '.rota-assistant-side.is-sources', enAz: 6 });
  }
  const uzun = `4. sorudan sonra ${'bağlamı ayrıntılı anlatılan bir soru '.repeat(24)}`;
  await sor(page, uzun, [kabul, { durum: { phase: 'thinking' } }, { bekle: 40, durum: { phase: 'tools', topic: 'tasks' } }, { bekle: 40, durum: { phase: 'verifying' } }, { kapi: 'yanit' }, { metin: YANIT }, { kapi: 'bitis' }, bitti]);
  await sonYanit(page).getByText('Yanıt kaynaklarla doğrulanıyor…').waitFor();
  // Adım izi okunur iki adımı yazar; taş, sunucunun soruyu almasını da geride kalan evre sayar.
  assert.deepEqual([await page.locator('.rota-assistant-steps li').count(), await page.locator('.rota-fill-facet.is-filled').count()], [bekleme === 'iz' ? 2 : 0, bekleme === 'tas' ? 3 : 0]);
  await olc('Bekleme', { kapsam: '.rota-assistant-main', enAz: 5 });
  await page.getByRole('button', { name: 'Tamamını göster' }).click();
  await page.getByRole('button', { name: 'Daralt' }).click();

  // Yanıt hazırlanırken tamamlanan turlar iner; süren tur belgede yoktur ve bu söylenir.
  await page.evaluate(() => { window.__istekler.length = 0; });
  await panel(page).getByRole('button', { name: 'Konuşmayı dışa aktar', exact: true }).click();
  const pencere = page.locator('.rota-assistant-export');
  await pencere.getByText('Son yanıt henüz tamamlanmadı.').waitFor();
  await olc('Dışa aktarma', { kapsam: '.rota-assistant-export', enAz: 4 });
  const [indirilen] = await Promise.all([page.waitForEvent('download'), pencere.getByRole('button', { name: /^Word belgesi/u }).click()]);
  assert.match(indirilen.suggestedFilename(), /\.docx$/u);

  // Önceki soruya giden okuru süren yanıt geri çekmez.
  await page.locator('.rota-assistant-thread').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  const gidilen = await page.evaluate(() => [...document.querySelectorAll('[data-turn]')].indexOf(document.activeElement.closest('[data-turn]')));
  assert.ok(gidilen >= 1 && gidilen <= 3, `gidilen soru: ${gidilen + 1}`);
  await soruBasta(page, gidilen);
  const okunan = await konum(page);
  await page.evaluate(() => window.__ac('yanit'));
  await sonYanit(page).getByText('Asıl fark oranda').waitFor();
  await page.evaluate(() => window.__ac('bitis'));
  await bitsin(page);
  assert.ok(Math.abs((await konum(page)).ust - okunan.ust) <= 1, 'Okunan soru yerinde kalmalı.');

  // Listeden aranan soruya gidilir; Esc listeyi kapatır ve Bilgin açık kalır.
  await page.locator('.rota-assistant-thread').evaluate((el) => { el.scrollTop = 80; });
  await page.locator(ACICILAR[gezinme]).focus();
  await page.keyboard.press('Enter');
  const liste = page.locator('.rota-guide-list');
  await liste.waitFor();
  await olc('Soru listesi', { kapsam: '.rota-guide-list', enAz: 5 });
  await liste.locator('li > button').nth(1).hover();
  await olc('Soru üzerinde', { kapsam: '.rota-guide-list', enAz: 5 });
  await yerlesimSaglam(page, 'Soru listesi');
  await page.keyboard.press('Escape');
  await liste.waitFor({ state: 'detached' });
  assert.ok(await panel(page).isVisible());
  await page.keyboard.press('Enter');
  await liste.locator('input').fill('3. SORU');
  await page.keyboard.press('Enter');
  await soruBasta(page, 2);
  if (gezinme === 'sabit') {
    await page.locator('.rota-assistant-thread').evaluate((el) => { el.scrollTop += 260; });
    // Kenarda yapışan soru okunurken görünürdür; satır onu yinelemez, ikisi üst üste gelmez.
    const yapisan = await page.locator('.rota-assistant-user').nth(2).evaluate((el) => getComputedStyle(el).position === 'sticky');
    await page.locator('.rota-guide-text').waitFor({ state: yapisan ? 'detached' : 'visible' });
    if (yapisan) await soruBasta(page, 2);
    await olc('Sabit soru satırı', { kapsam: '.rota-guide-row', enAz: 2 });
  }
  await yerlesimSaglam(page, 'Gidilen soru');
  assert.deepEqual((await page.evaluate(() => window.__istekler)).filter((istek) => istek.includes('/turns') || istek.includes('/conversations/')), [], 'Gezinme ve dışa aktarma istek göndermemeli.');
  await page.locator('.rota-assistant-jump').click();
  await enAltta(page);
  bitir();
}

/** Elli soruluk konuşma: her soru listededir, aranır, adım adım gezilir; hiçbiri istek göndermez. */
export async function bilginUzunKonusma(page) {
  await sentetikBilgin(page);
  await bilginiAc(page);
  await konusmaAc(page, 2);
  const cizgiler = page.locator('.rota-guide-rail > span');
  assert.equal(await cizgiler.count(), UZUN_KONUSMA);
  assert.ok(await page.locator('.rota-guide-rail').evaluate((el) => {
    const serit = el.getBoundingClientRect();
    const alan = el.parentElement.getBoundingClientRect();
    return serit.top >= alan.top && serit.bottom <= alan.bottom && [...el.children].every((cizgi) => cizgi.getBoundingClientRect().bottom <= serit.bottom + 1);
  }), 'Elli çizgi şeride sığmalı.');
  await page.evaluate(() => { window.__istekler.length = 0; });
  const okunan = async () => Number((await page.locator('.rota-guide-rail').getAttribute('aria-label')).match(/^Soru (\d+)/u)[1]);
  assert.equal(await okunan(), UZUN_KONUSMA);
  await page.locator('.rota-guide-rail').focus();
  await page.keyboard.press('Enter');
  const liste = page.locator('.rota-guide-list');
  assert.equal(await liste.locator('li').count(), UZUN_KONUSMA);
  for (const sira of [37, 1, 24, 50]) {
    if (!await liste.count()) { await page.locator('.rota-guide-rail').focus(); await page.keyboard.press('Enter'); }
    await liste.locator('input').fill(`${sira}. soru`);
    await page.keyboard.press('Enter');
    await liste.waitFor({ state: 'detached' });
    await page.waitForFunction((n) => document.querySelector('.rota-guide-rail').getAttribute('aria-label').startsWith(`Soru ${n} /`), sira);
    if (sira !== UZUN_KONUSMA) await soruBasta(page, sira - 1);
  }
  for (let sira = UZUN_KONUSMA - 1; sira >= 1; sira -= 1) {
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await okunan(), sira, 'Her adım bir önceki sorudur.');
  }
  await soruBasta(page, 0);
  // Kaydırma okunan soruyu izler ve yalnızca gezinme denetimini yeniden çizer.
  const hareket = await page.locator('.rota-assistant-thread').evaluate((el) => {
    const kutu = el.getBoundingClientRect();
    return { x: kutu.left + 6, y: kutu.top + kutu.height / 2, mesafe: el.scrollHeight / 2 - el.scrollTop };
  });
  await page.mouse.move(hareket.x, hareket.y);
  await page.mouse.wheel(0, hareket.mesafe);
  await page.waitForFunction(() => { const n = Number(document.querySelector('.rota-guide-rail').getAttribute('aria-label').match(/\d+/u)[0]); return n > 15 && n < 35; });
  assert.deepEqual(await page.evaluate(() => window.__istekler), [], 'Gezinme istek göndermemeli.');
}

/** Portallı çalışma alanı ile Bilgin arasında klavye odağı etkin görünümde kalır. */
export async function bilginPlanGecisi(page) {
  await sentetikBilgin(page);
  if (await page.locator('.calendar-view').count()) {
    await bilginiAc(page);
    await page.getByRole('button', { name: 'Tarihe git', exact: true }).press('Enter');
    const tarih = page.locator('.calendar-jump-popover input').first();
    await tarih.focus();
    await page.setViewportSize({ width: 720, height: 800 });
    await tarih.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement.closest('.rota-assistant'));
  } else {
    await page.locator('.plan-toolbar').getByRole('button', { name: 'Görünüm', exact: true }).press('Enter');
    await page.locator('.gantt-menu').waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.cmd-input').fill('Plan hakkında');
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.waitForFunction(() => document.activeElement.matches('.rota-assistant-input') && document.activeElement.value === 'Plan hakkında');
    await page.keyboard.press('Tab');
    assert.ok(await panel(page).evaluate(el => el.contains(document.activeElement)));
    assert.equal(await page.locator('.gantt-menu:visible').count(), 0);
    assert.equal(await turSayisi(page), 0);
  }
  await konusmaAc(page, 0);
  const kaynak = page.locator('.assistant-md-cite').first();
  await kaynak.press('Enter');
  await page.waitForFunction(() => document.activeElement.closest('.ice-card.is-source'));
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.cmd-input').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.cmd-panel').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement === document.querySelector('.assistant-md-cite'));
}

const SOZ = 'Pompa istasyonu projesinde 12 Kasım’a kadar bitmesi gereken görevleri ve sorumlularını özetler misin?';

/** Belirlenimci mikrofon: hece ritminde bir ton ya da sessizlik. Kaydedici, çözücü ve sıkıştırma tarayıcının kendisidir. */
async function sentetikMikrofon(page) {
  await page.evaluate(() => {
    window.__mikrofon = { sessiz: false, hata: null, izler: [] };
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.__mikrofon.hata) throw new DOMException('sentetik', window.__mikrofon.hata);
      const baglam = new AudioContext();
      const cikis = baglam.createMediaStreamDestination();
      const ton = new OscillatorNode(baglam, { type: 'sawtooth', frequency: 160 });
      const hece = new OscillatorNode(baglam, { frequency: 3 });
      const derinlik = new GainNode(baglam, { gain: window.__mikrofon.sessiz ? 0 : .12 });
      const ses = new GainNode(baglam, { gain: window.__mikrofon.sessiz ? 0 : .14 });
      hece.connect(derinlik).connect(ses.gain);
      ton.connect(ses).connect(cikis);
      ton.start();
      hece.start();
      const [iz] = cikis.stream.getTracks();
      const durdur = iz.stop.bind(iz);
      iz.stop = () => { durdur(); void baglam.close(); };
      window.__mikrofon.izler.push(iz);
      return cikis.stream;
    };
  });
}

/** Pencere, düğmeleri ve yazıları ekranda ve kendi içinde sığar; şerit düzeni yazma kutusunun tam üstündedir. */
async function sesPenceresiSaglam(page, ad) {
  const sorunlar = await page.evaluate(() => {
    const liste = [];
    const pencere = document.querySelector('.voice-window').getBoundingClientRect();
    const gorunen = [...document.querySelectorAll('.voice-window :is(h2, p, button)')].filter((el) => el.getClientRects().length && getComputedStyle(el).position !== 'absolute' && getComputedStyle(el).visibility !== 'hidden');
    const kutular = gorunen.map((el) => [el.className || el.tagName, el.getBoundingClientRect()]);
    for (const [kim, r] of [['pencere', pencere], ...kutular]) {
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) liste.push(`${kim} ekran dışında`);
      if (r.left < pencere.left - 1 || r.right > pencere.right + 1 || r.top < pencere.top - 1 || r.bottom > pencere.bottom + 1) liste.push(`${kim} pencereden taşıyor`);
    }
    for (const el of gorunen) if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline-flex') liste.push(`${el.className} kırpılıyor`);
    kutular.forEach(([a, x], i) => kutular.slice(i + 1).forEach(([b, y]) => {
      if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) liste.push(`${a} ile ${b} üst üste`);
    }));
    if (document.querySelector('.voice-layer.is-alan')) {
      const kutu = document.querySelector('.rota-assistant-composer-box').getBoundingClientRect();
      // Alçak ekranda uzun taslak kutuyu ekranın altına iter; şerit o zaman ekranın kenarında durur.
      for (const kenar of kutu.bottom <= innerHeight ? ['left', 'right', 'bottom'] : ['left', 'right']) if (Math.abs(kutu[kenar] - pencere[kenar]) > 1.5) liste.push(`şerit yazma kutusundan kaymış: ${kenar} ${kutu[kenar] - pencere[kenar]}`);
    }
    return liste;
  });
  assert.deepEqual(sorunlar, [], ad);
}

/** Sesle yazma: kayıt, çeviri, ekleme, sorunlar ve vazgeçme; hiçbir yol iletiyi kendiliğinden göndermez. */
export async function bilginSesleYazma(page, { senaryo: { tweaks = {} } }) {
  await sentetikBilgin(page);
  await sentetikMikrofon(page);
  const { olc, bitir } = olcumDefteri(page);
  const evre = (ad) => page.locator(`.voice-window[data-phase="${ad}"]`).waitFor();
  const kapansin = () => page.locator('.voice-layer').waitFor({ state: 'detached' });
  const pencere = async (ad) => {
    await olc(ad, { kapsam: '.voice-window', enAz: 2 });
    await sesPenceresiSaglam(page, ad);
  };
  const mikrofon = page.locator('.voice-button');
  const bitirDugmesi = page.locator('.voice-finish');
  const dokum = (sonuc) => page.evaluate((deger) => { window.__dokum = deger; window.__ac(`dokum-${window.__kayitlar.length}`); }, sonuc);
  /** Kayda en az bir saniyelik ses girmesini bekler; makinenin hızına bağlı değildir. */
  const konusulsun = () => page.waitForFunction(() => !['', '0:00'].includes(document.querySelector('.voice-clock b')?.textContent ?? ''));
  const mikrofonKapali = async () => assert.ok(await page.evaluate(() => window.__mikrofon.izler.every((iz) => iz.readyState === 'ended')), 'Mikrofon bırakılmalı.');
  await bilginiAc(page);
  await olc('Mikrofonlu yazma alanı', { kapsam: '.rota-assistant-composer', enAz: 1 });
  await yerlesimSaglam(page, 'Mikrofonlu yazma alanı');
  await mikrofon.hover();
  await olc('Mikrofon üzerinde', { kapsam: '.rota-assistant-composer', enAz: 1 });

  await mikrofon.focus();
  await page.keyboard.press('Enter');
  await evre('recording');
  await page.locator('.voice-status[data-heard="listening"]').waitFor();
  await konusulsun();
  await page.waitForFunction(() => document.activeElement.matches('.voice-finish'));
  await pencere('Kayıt');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest('.voice-window'))), 'Odak pencerede kalmalı.');
  await bitirDugmesi.press('Enter');
  await evre('processing');
  await page.waitForFunction(() => window.__kayitlar.length === 1);
  await mikrofonKapali();
  await pencere('Çeviri');
  const ses = await page.evaluate(() => { const v = new DataView(window.__kayitlar[0]); return [v.getUint32(24, true), v.getUint16(22, true), v.getUint16(34, true), v.byteLength]; });
  assert.deepEqual(ses.slice(0, 3), [16000, 1, 16]);
  assert.ok(ses[3] > 16000 && ses[3] < 400000, `Kaydın boyu konuşma kadardır (${ses[3]} bayt).`);
  await dokum({ text: SOZ });
  await evre('completed');
  await pencere('Tamamlandı');
  await kapansin();
  assert.equal(await alan(page).inputValue(), SOZ);
  assert.ok(await alan(page).evaluate((el) => document.activeElement === el && el.selectionStart === el.value.length));
  await olc('Eklenen metin', { kapsam: '.rota-assistant-composer', enAz: 3 });
  await yerlesimSaglam(page, 'Eklenen metin');

  // Uzun bir hizmet hatası her düzende okunur; kayıt durur ve yeniden denemek yeniden konuşturmaz.
  await mikrofon.click();
  await evre('recording');
  await konusulsun();
  await bitirDugmesi.click();
  await page.waitForFunction(() => window.__kayitlar.length === 2);
  await dokum({ hata: { ok: false, code: 'AI_PROVIDER_UNAVAILABLE', message: 'Yapay zekâ hizmeti şu anda yanıt vermiyor. Biraz sonra yeniden deneyin ya da sistem yöneticinize bilgi verin.', retryable: true } });
  await evre('error');
  await pencere('Hizmet hatası');
  await bitirDugmesi.click();
  await page.waitForFunction(() => window.__kayitlar.length === 3);
  assert.ok(await page.evaluate(() => window.__kayitlar[1] === window.__kayitlar[2]), 'Aynı kayıt yeniden gönderilmeli.');
  await dokum({ text: 'Yalnızca açık olanlar.' });
  await kapansin();
  assert.equal(await alan(page).inputValue(), `${SOZ} Yalnızca açık olanlar.`);

  await page.evaluate(() => { window.__mikrofon.sessiz = true; });
  await mikrofon.click();
  await page.locator('.voice-status[data-heard="silent"]').waitFor();
  await pencere('Sessiz mikrofon');
  await bitirDugmesi.click();
  await evre('error');
  await pencere('Konuşma duyulmadı');
  assert.equal(await page.evaluate(() => window.__kayitlar.length), 3, 'Sessizlik modele gönderilmez.');
  await page.keyboard.press('Escape');
  await kapansin();
  for (const hata of ['NotAllowedError', 'NotFoundError', 'NotReadableError']) {
    await page.evaluate((ad) => { window.__mikrofon.hata = ad; }, hata);
    await mikrofon.click();
    await evre('error');
    await pencere(hata);
    await page.locator('.voice-cancel').click();
    await kapansin();
    await page.waitForFunction(() => document.activeElement.matches('.voice-button'));
  }

  // Çeviri beklenirken vazgeçmek taslağı ve Bilgin'i yerinde bırakır; geç gelen metin eklenmez.
  await page.evaluate(() => { Object.assign(window.__mikrofon, { hata: null, sessiz: false }); });
  await mikrofon.click();
  await evre('recording');
  await konusulsun();
  await bitirDugmesi.click();
  await page.waitForFunction(() => window.__kayitlar.length === 4);
  await page.keyboard.press('Escape');
  await kapansin();
  await dokum({ text: 'GEÇ KALAN' });
  await mikrofonKapali();
  await panel(page).waitFor();
  // Geç dökümün sözü çözülmüş ve ekran yeniden çizilmiştir; yine de taslağa bir şey eklenmez.
  await page.evaluate(() => new Promise((cizildi) => { requestAnimationFrame(() => requestAnimationFrame(cizildi)); }));
  assert.equal(await alan(page).inputValue(), `${SOZ} Yalnızca açık olanlar.`, 'Vazgeçilen kaydın geç dökümü taslağa girmemeli.');
  await page.locator('.voice-clear').click();
  assert.equal(await alan(page).inputValue(), '', 'Silgi yazma alanını boşaltır.');
  assert.ok(await alan(page).evaluate((el) => document.activeElement === el));
  assert.equal(await page.locator('.voice-clear').count(), 0);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await alan(page).inputValue(), `${SOZ} Yalnızca açık olanlar.`, 'Geri al komutu silinen yazıyı getirir.');
  await alan(page).fill(`${SOZ} Düzenlendi.`);
  assert.equal(await turSayisi(page), 0, 'Hiçbir adım ileti göndermemeli.');
  await page.evaluate((adimlar) => { window.__akis = adimlar; }, [kabul, { metin: 'Sentetik yanıt.' }, { ...bitti, kanit: null, rota: false }]);
  await page.locator('.rota-assistant-send:enabled').click();
  await page.waitForFunction(() => window.__turlar.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__turlar.map((tur) => tur.message)), [`${SOZ} Düzenlendi.`]);
  await bitsin(page);
  // Geri alma geçmişi konuşmaya özgüdür: birinde silinen yazı, yeni konuşmada belirmez.
  await alan(page).fill('Bu konuşmada kalsın');
  await page.locator('.voice-clear').click();
  await yeniKonusma(page);
  await page.locator('.rota-assistant-turn').waitFor({ state: 'detached' });
  await alan(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await alan(page).inputValue(), '');
  // Mikrofon gönderin yerindeyken yazı varsa gönder, alan boşken mikrofon görünür.
  await page.locator('.rota-assistant-send').waitFor({ state: tweaks.assistantVoiceEntry === 'yuva' ? 'hidden' : 'visible' });
  bitir();
}
