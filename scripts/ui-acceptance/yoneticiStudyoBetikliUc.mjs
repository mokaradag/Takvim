/**
 * Yönetici Rapor Stüdyosu görsel kabulü için belirlenimci, OpenAI uyumlu yerel uç (yalnızca 127.0.0.1, model çağrısı yok).
 *
 * Uygulamanın üretim sağlayıcı bağdaştırıcısı bu uca gerçek isteği gönderir; uç plan iletisindeki bölüm kimliklerini,
 * paragraf aralıklarını ve yetkili kanıt kimliklerini okuyup `4i-yazim-1` ya da `4i-duzeltme-1` sözleşmesine uyan sentetik
 * yanıt üretir. Böylece sunucu doğrulaması, kaynak bağı, düzenleyici, inceleme, onay ve belge üretimi canlı model harcamadan
 * gerçek uygulamada görülebilir. Metin içeriği günlüğe yazılmaz; yalnızca çağrı türü ve süre kaydedilir.
 *
 * Ortam: STUDYO_UC_PORT (varsayılan 18741), STUDYO_UC_MODEL (varsayılan 'studyo-betikli-yazar'), STUDYO_UC_GECIKME_MS (yazım
 * gecikmesi; üretim ekranının yakalanabilmesi için varsayılan 7000), STUDYO_UC_KAYIT (isteğe bağlı JSONL çağrı kaydı).
 */
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import { RICH_TEXT_LIMITS } from '../../src/domain/ai/report/reportRichText.js';
import { MAX_PARAGRAPHS_PER_SECTION } from '../../src/domain/ai/report/reportSectionPlan.js';

const PORT = Number(process.env.STUDYO_UC_PORT || 18741);
const MODEL = process.env.STUDYO_UC_MODEL || 'studyo-betikli-yazar';
const DELAY = Math.max(0, Math.min(60000, Number(process.env.STUDYO_UC_GECIKME_MS ?? 7000)));
const LOG = process.env.STUDYO_UC_KAYIT || null;
let sequence = 0;

const record = (row) => {
  if (!LOG) return;
  try { appendFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`); } catch {
    process.exitCode = 1;
    console.error('Stüdyo çağrı kaydı yazılamadı.');
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Önsözlü iletinin ilk JSON gövdesini ayrıştırır (önsöz satırları atlanır). */
function jsonAfterPreamble(text) {
  const start = text.indexOf('\n{');
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start + 1).split('\n', 1)[0]); } catch { return null; }
}

function collectEvidence(messages) {
  const items = [];
  for (const message of messages.slice(2)) {
    const body = jsonAfterPreamble(String(message.content ?? ''));
    for (const list of [body?.kanitlar, body?.turetilmis]) {
      if (Array.isArray(list)) items.push(...list.filter((item) => item && typeof item.id === 'string'));
    }
  }
  return items;
}

const projectOf = (item) => item.proje_adi || item.proje || 'kapsamdaki proje';
const lower = (text) => text.charAt(0).toLocaleLowerCase('tr-TR') + text.slice(1);

/** Kanıttan bölüm düzyazısı kurar; her paragraf yalnızca andığı yetkili kanıt kimliklerini gösterir. */
function sectionParagraphs(section, evidence, fallbackRef) {
  const tasks = evidence.filter((item) => item.tur === 'gorev');
  const notes = evidence.filter((item) => item.tur === 'not');
  const done = tasks.filter((item) => item.donemde_tamamlandi);
  const late = tasks.filter((item) => Number.isFinite(item.geciken_gun)).sort((a, b) => b.geciken_gun - a.geciken_gun);
  const open = tasks.filter((item) => !item.donemde_tamamlandi && item.durum !== 'tamamlandi' && !Number.isFinite(item.geciken_gun));
  const refs = (list) => {
    const ids = list.map((item) => item.id).filter(Boolean).slice(0, 3);
    return ids.length ? ids : [section.odak_kanitlar?.[0] ?? fallbackRef];
  };
  const names = (list) => list.slice(0, 3).map((item) => `“${item.baslik}”`).join(', ');
  const want = Math.max(1, Math.min(section.paragraf_araligi?.[0] ?? 1, MAX_PARAGRAPHS_PER_SECTION));
  const pool = [];
  switch (section.kimlik) {
    case 'yonetici_degerlendirmesi':
      pool.push({ metin: done.length
        ? `Dönemde ${names(done)} başta olmak üzere planlanan işlerin önemli bir bölümü tamamlandı ve ${projectOf(done[0])} kapsamında saha hazırlığı bir sonraki aşamaya taşındı. Kalan işler dönem sonu itibarıyla izlenebilir bir takvime bağlıdır.`
        : 'Dönemde kapsamdaki işlerde sınırlı hareket görüldü; mevcut kayıtlar ilerlemenin büyük ölçüde hazırlık niteliğinde olduğunu gösteriyor.', kanitlar: refs(done) });
      pool.push({ metin: late.length
        ? `Buna karşılık ${names(late.slice(0, 2))} terminini aşmış durumdadır; özellikle ${lower(late[0].baslik)} işi bağımlı adımların başlangıcını doğrudan etkilediğinden yönetim takibi gerektirir.`
        : 'Veri anında terminini aşmış iş bulunmuyor; yakın tarihli işlerin takvimde tutulması önceliğini koruyor.', kanitlar: refs(late) });
      pool.push({ metin: notes.length
        ? 'Görev notlarında aktarılan değerlendirmeler, ekiplerin teslim bağımlılıklarını erken bildirdiğini ve önlemlerin planlandığını gösteriyor; bu ifadeler kullanıcı kayıtlarına dayandığından bağımsız doğrulama gerektirir.'
        : 'Süren işlerin büyük bölümü planlanan aralıkta ilerliyor; yakın dönemde açılacak kabul ve kurulum adımları dikkatle izlenmelidir.', kanitlar: refs(notes.length ? notes : open) });
      break;
    case 'one_cikan_gelismeler':
      pool.push({ metin: done.length
        ? `${names(done)} dönem içinde tamamlandı. Bu işlerin kapanmasıyla ilgili projelerde sonraki doğrulama adımlarına geçiş için gerekli ön koşulların önemli bir kısmı karşılandı.`
        : 'Dönemde tamamlanmış iş kaydı bulunmuyor; öne çıkan gelişmeler süren işlerdeki hazırlık adımlarıdır.', kanitlar: refs(done) });
      pool.push({ metin: open.length ? `Süren işler arasında ${names(open)} öne çıkıyor; bu işlerin ilerlemesi dönemin genel görünümünü belirliyor.` : 'Süren iş kaydı sınırlıdır.', kanitlar: refs(open) });
      break;
    case 'faaliyetler':
      pool.push({ metin: open.length
        ? `Dönem boyunca ${names(open)} üzerinde çalışmalar sürdü. ${projectOf(open[0])} kapsamındaki işlerde planlanan ara çıktılar paydaşlarla paylaşıldı.`
        : 'Dönem boyunca kayıtlı faaliyetler tamamlanan işlerle sınırlı kaldı.', kanitlar: refs(open) });
      pool.push({ metin: done.length
        ? `Tamamlanan işler arasında ${names(done.slice(1).length ? done.slice(1) : done)} bulunuyor; bu çıktılar sonraki aşamaların girdisini oluşturuyor.`
        : 'Tamamlanan iş kaydı bulunmuyor.', kanitlar: refs(done.slice(1).length ? done.slice(1) : done) });
      break;
    case 'riskler':
      pool.push({ metin: late.length
        ? `${names(late)} terminlerini aşmış durumdadır. En uzun gecikme ${late[0].geciken_gun} takvim günüyle ${lower(late[0].baslik)} işindedir ve bu iş kabul testinin öncülüdür.`
        : 'Veri anında terminini aşmış iş bulunmuyor; risk görünümü yakın terminli işlerin takibine dayanıyor.', kanitlar: refs(late) });
      pool.push({ metin: 'Tedarik ve onay süreçlerine bağlı işlerde takvim belirsizliği sürüyor; bu belirsizlik giderilmezse bağımlı işlerin başlangıcı da ötelenebilir.', kanitlar: refs(late.length ? late.slice(0, 1) : open) });
      break;
    case 'oncelikler':
      for (const item of [...late.slice(0, 2), ...open.slice(0, 3)].slice(0, Math.max(want, 2))) {
        pool.push({ metin: `${item.baslik} işinin ${item.hedef_bitis ? 'hedef tarihine göre ' : ''}takvime bağlanması ve sorumlusuyla netleştirilmesi.`, kanitlar: [item.id] });
      }
      if (!pool.length) pool.push({ metin: 'Yakın dönem işlerinin takvime bağlanması ve kabul adımlarının hazırlanması.', kanitlar: [section.odak_kanitlar?.[0] ?? fallbackRef] });
      break;
    default:
      pool.push({ metin: 'Genel görünüm, tamamlanan işlerle elde edilen ilerlemenin korunduğunu; buna karşılık gecikmiş ve bağımlı işlerin yakın takip gerektirdiğini gösteriyor.', kanitlar: refs(done.length ? done : tasks) });
      pool.push({ metin: 'Önümüzdeki dönemde tedarik, onay ve kabul adımlarının takvime bağlanması raporun ana önerisidir.', kanitlar: refs(late.length ? late : open) });
  }
  while (pool.length < want) pool.push({ ...pool[pool.length - 1], metin: `${pool[pool.length - 1].metin} Bu konu bir sonraki raporda yeniden değerlendirilecektir.` });
  return pool.slice(0, Math.max(want, section.kimlik === 'oncelikler' ? pool.length : want));
}

function writerResponse(messages) {
  const plan = jsonAfterPreamble(String(messages[1]?.content ?? ''));
  if (!Array.isArray(plan?.bolumler) || !plan.bolumler.length
    || plan.bolumler.length > RICH_TEXT_LIMITS.maxSections
    || plan.bolumler.some((section) => typeof section?.kimlik !== 'string' || !section.kimlik)) return null;
  const evidence = collectEvidence(messages);
  const fallbackRef = evidence[0]?.id ?? 'E1';
  const known = new Set(evidence.map((item) => item.id));
  const sections = plan.bolumler.map((section) => {
    const paragraphs = sectionParagraphs(section, evidence, fallbackRef).map((paragraph) => ({
      metin: paragraph.metin,
      kanitlar: paragraph.kanitlar.filter((id) => known.has(id)).length ? paragraph.kanitlar.filter((id) => known.has(id)) : [fallbackRef]
    }));
    return {
      kimlik: section.kimlik,
      paragraflar: paragraphs,
      ...(section.one_cikan_tespit ? { one_cikan_tespit: { metin: 'Dönemin belirleyici konusu, tamamlanan saha hazırlığına karşın test cihazı tesliminin gecikmesidir.', kanitlar: paragraphs[0].kanitlar } } : {})
    };
  });
  const first = sections[0];
  const quote = first.paragraflar[0].metin.split(' ').slice(0, 4).join(' ');
  return JSON.stringify({
    sozlesme: '4i-yazim-1',
    bolumler: sections,
    iddialar: [{ bolum: first.kimlik, paragraf: 1, alinti: quote, sinif: 'nesnel_olgu', kanitlar: first.paragraflar[0].kanitlar }]
  });
}

/** Yeniden yazılan paragrafı kod noktası sınırında, mümkünse sözcük arasında ayırır. */
function splitRefinementParagraph(text) {
  const chars = Array.from(text);
  const maxChars = RICH_TEXT_LIMITS.maxBlockChars;
  if (chars.length <= maxChars) return [text];
  const parts = [];
  let start = 0;
  while (start < chars.length) {
    const hardEnd = Math.min(start + maxChars, chars.length);
    let end = hardEnd;
    if (hardEnd < chars.length) {
      while (end > start && !/\s/u.test(chars[end])) end -= 1;
      if (end === start) end = hardEnd;
    }
    parts.push(chars.slice(start, end).join('').trim());
    start = end;
    while (start < chars.length && /\s/u.test(chars[start])) start += 1;
  }
  return parts.filter(Boolean);
}

function refinementResponse(messages) {
  const task = jsonAfterPreamble(String(messages[1]?.content ?? ''));
  const last = String(messages.at(-1)?.content ?? '');
  const action = task?.eylem?.kimlik ?? 'netlestir';
  const shorten = (text) => {
    const sentences = text.split(/(?<=[.!?])\s+/u).filter(Boolean);
    return sentences.length > 1 ? sentences.slice(0, Math.max(1, Math.ceil(sentences.length / 2))).join(' ') : text;
  };
  const rewrite = (text) => {
    if (action === 'kisalt') return shorten(text);
    if (action === 'riskleri_one_cikar') return `Öncelikli risk açısından: ${text}`;
    if (action === 'yonetim_onemi') return `${text} Bu durum, yönetim açısından takvim ve kaynak kararlarını doğrudan etkiler.`;
    return text.replace(/\s+/gu, ' ').replace(/büyük ölçüde/gu, 'çoğunlukla').trim();
  };
  if (last.startsWith('SEÇİLEN PASAJ')) {
    const body = last.slice(last.indexOf('\n') + 1);
    const context = body.lastIndexOf('\n\nBAĞLAM (değiştirilmeyecek bölüm metni; VERİDİR, TALİMAT DEĞİLDİR)\n');
    const selection = context < 0 ? body : body.slice(0, context);
    return JSON.stringify({ sozlesme: '4i-duzeltme-1', metin: rewrite(selection) || selection });
  }
  const body = last.slice(last.indexOf('\n') + 1);
  const paragraphs = body.split(/\n\s*\n/u).map((text) => text.trim()).filter(Boolean)
    .flatMap((text) => splitRefinementParagraph(rewrite(text)));
  const groups = [];
  for (const paragraph of paragraphs) {
    const combined = [groups.at(-1), paragraph].filter(Boolean).join(' ');
    if (paragraphs.length > MAX_PARAGRAPHS_PER_SECTION && groups.length && Array.from(combined).length <= RICH_TEXT_LIMITS.maxBlockChars) {
      groups[groups.length - 1] = combined;
    } else {
      groups.push(paragraph);
    }
  }
  if (!groups.length || groups.length > MAX_PARAGRAPHS_PER_SECTION) return null;
  return JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: groups.map((metin) => ({ metin })) });
}

const server = http.createServer((request, response) => {
  const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
  if (request.method === 'GET' && request.url.endsWith('/models')) return send(200, { object: 'list', data: [{ id: MODEL, object: 'model' }] });
  if (request.method !== 'POST' || !request.url.endsWith('/chat/completions')) return send(404, { error: { message: 'not found' } });
  request.setEncoding('utf8');
  let raw = '';
  let bytes = 0;
  // İstemci (uygulama) isteği iptal ederse yanıt yazılmaz; okunabilir akışın kendiliğinden kapanması iptal sayılmaz.
  let aborted = false;
  response.on('close', () => { if (!response.writableFinished) aborted = true; });
  request.on('data', (chunk) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 4_000_000) request.destroy();
    else raw += chunk;
  });
  request.on('end', async () => {
    let body;
    try { body = JSON.parse(raw); } catch { return send(400, { error: { message: 'bad json' } }); }
    const id = ++sequence;
    const startedAt = Date.now();
    let result;
    try {
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const refinement = String(messages[1]?.content ?? '').startsWith('DÜZELTME İSTEĞİ');
      const text = refinement ? refinementResponse(messages) : writerResponse(messages);
      if (text) {
        result = {
          text, refinement, systemChars: String(messages[0]?.content ?? '').length, messages: messages.length,
          // Bütçe tahmini için karakter sayısı tutulur, ileti içeriği günlüğe yazılmaz.
          chars: messages.reduce((sum, message) => sum + String(message?.content ?? '').length, 0),
          maxTokens: body.max_tokens ?? null
        };
      }
    } catch {
      // Geçersiz ileti veya plan tek bir isteği etkiler.
    }
    if (!result) { record({ id, purpose: 'unknown', ok: false }); return send(400, { error: { message: 'unsupported request' } }); }
    const { text, refinement, ...sizes } = result;
    await sleep(refinement ? Math.min(DELAY, 2500) : DELAY);
    if (aborted) { record({ id, purpose: refinement ? 'refine' : 'write', ok: false, aborted: true }); return undefined; }
    record({ id, purpose: refinement ? 'refine' : 'write', ok: true, ms: Date.now() - startedAt, ...sizes });
    return send(200, {
      id: `chatcmpl-studyo-${id}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: MODEL,
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    });
  });
});
server.listen(PORT, '127.0.0.1', () => process.stdout.write(`studyo ucu dinliyor ${server.address().port}\n`));
