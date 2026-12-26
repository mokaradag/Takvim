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

const kaynak = (id, label, ek = {}) => ({ id, kind: 'task-list', complete: true, label, generatedAt: `${GUN}T08:05:00.000Z`, partial: false, truncated: false,
  counts: { returned: 63, total: 63 }, entity: null, highlights: [{ label: 'Açık görev', value: '62' }, { label: 'Gecikmiş', value: '24' }], ...ek });
const KAYNAKLAR = [kaynak('R1', 'Bölümlere göre görev özeti'), kaynak('R2', 'Görev listesi · 63 görev', { partial: true, truncated: true, counts: { returned: 20, total: 63 } })];

const kimlik = (n) => `6f1c2d3e-4a5b-4c6d-8e7f-${String(n).padStart(12, '0')}`;
const saatOnce = (saat) => new Date(Date.parse(`${GUN}T08:30:00Z`) - saat * 3600000).toISOString();
const GECMIS = [['Bölümlere göre iş yükü', 1], ['Bütün grafik türleri', 2], [`${UZUN} için önümüzdeki otuz günün kilometre taşları`, 5], ['Bu hafta tamamlananlar', 26], ['Gecikme nedenleri', 60],
  ['Baz plan karşılaştırması', 90], ['Kritik yol', 300], ['Toplantı daveti taslağı', 400], ['Haftalık özet', 700]]
  .map(([title, saat], i) => ({ id: kimlik(i + 1), title, createdAt: saatOnce(saat), updatedAt: saatOnce(saat), messageCount: 2 }));
const ILETILER = Object.fromEntries([[GECMIS[0], YANIT], [GECMIS[1], GRAFIKLER.map(grafik).join('\n\n')]].map(([konusma, content], n) => [konusma.id, [
  { id: kimlik(100 + n * 2), sequence: 1, role: 'user', content: konusma.title, turnId: kimlik(200 + n), replyToId: null, mode: null, finishReason: null, createdAt: konusma.createdAt, length: konusma.title.length },
  { id: kimlik(101 + n * 2), sequence: 2, role: 'assistant', content, turnId: null, replyToId: kimlik(100 + n * 2), mode: 'standard', finishReason: 'stop', createdAt: konusma.createdAt, length: content.length, evidence: KAYNAKLAR, rotaData: true }
]]));

const KIPLER = [{ id: 'standard', label: 'Standart', available: true }, { id: 'deep', label: 'Derin düşünme', available: true }];
const HAZIRLIK = { available: true, reason: null, credentialSource: 'default', modes: KIPLER, limits: { maxMessageChars: 8000, maxConversationMessages: 100 },
  rotaData: { enabled: true, available: true, reason: null, modes: KIPLER } };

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
    Object.assign(window, { __akis: [], __turlar: [], __istekler: [], __ac: (ad) => kapi(ad).ac() });
    let sira = 0;
    window.fetch = async (adres, ayar = {}) => {
      const yol = new URL(String(adres?.url ?? adres), location.href).pathname;
      const yontem = ayar.method || 'GET';
      window.__istekler.push(`${yontem} ${yol}`);
      if (yol.endsWith('/ai/assistant')) return json({ assistant: hazirlik });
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
  const acici = page.locator('.assistant-launcher').first();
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
  await page.locator('.rota-assistant-foot').waitFor();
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
    await page.locator('.assistant-launcher').first().click();
    await gorunum.waitFor();
    assert.equal(await menu.count(), 0);
  }
  await gorunum.press('Enter');
  assert.equal(await kulvar.innerText(), secim);
  await page.keyboard.press('Escape');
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
  await page.locator('.rota-assistant-thread').hover();
  await page.mouse.wheel(0, -400);
  await page.locator('.rota-assistant-jump').waitFor();
  const okunan = await konum(page);
  await page.evaluate(() => window.__ac('devam'));
  await bitsin(page);
  assert.ok(Math.abs((await konum(page)).ust - okunan.ust) <= 1, 'Okunan yer kaymamalı.');
  await page.locator('.rota-assistant-jump').click();
  await page.waitForFunction(() => { const el = document.querySelector('.rota-assistant-thread'); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; });
  assert.equal(await turSayisi(page), 1, 'Tek soru tek istektir.');

  // Yarım Markdown akarken çizim bozulmaz; tamamlanınca tablo ve grafik çizilir.
  await yeniKonusma(page);
  await sor(page, 'Tablo ve grafik', [kabul, { metin: YANIT, parca: 23, ara: 2 }, bitti]);
  await bitsin(page);
  assert.equal(await sonYanit(page).locator('table').count(), 1);
  assert.equal(await sonYanit(page).locator('figure').count(), 1);
  assert.doesNotMatch(await sonYanit(page).innerText(), /rota-chart|\{"version"/u);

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

  // Durdurunca yazılan bölüm kalır; sunucuda tamamlanmış olabileceği için sonucu sorulur.
  await yeniKonusma(page);
  await sor(page, 'Durdurulacak yanıt', [kabul, { metin: 'Yazılmış bölüm burada kalır.' }, { kapi: 'hic' }]);
  await sonYanit(page).getByText('Yazılmış bölüm burada kalır.').waitFor();
  await page.locator('.rota-assistant-stop').click();
  await sonYanit(page).getByText('Yanıtın sonucu kontrol ediliyor').waitFor();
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
