import 'server-only';
import { constants as zlibConstants, inflateSync } from 'node:zlib';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, codePointLength, renderSourceScript, ReportSourceError, splitLines, yieldToEventLoop } from './reportSourceErrors.js';
import { standardPdfEncoding, standardPdfFontMetrics, standardPdfSymbolGlyph } from './reportSourcePdfFontMetrics.js';

/**
 * Bilgin Aşama 4I-E1 — metin tabanlı PDF'ten sınırlı metin çıkarımı (harici kitaplık ya da hizmet kullanılmaz).
 *
 * Desteklenen alt küme: çapraz başvuru tabloları ve akışları (önceki sürüm zinciri dahil), nesne akışları, Flate
 * (PNG/TIFF öngörücüleriyle), ASCIIHex, ASCII85, LZW ve RunLength süzgeçleri, sayfa ağacı ve kalıtılan kaynaklar,
 * metin işleçleri, iç içe form nesneleri (derinlik sınırlı), ToUnicode eşlemeleri ve standart/Differences kodlamaları.
 * Şifrelenmiş PDF reddedilir. Görsel, taranmış sayfa, form alanı ve açıklamalar incelenmez; bildirilir. Metni
 * olmayan ya da karakter sınıfı oranına göre okunamayan sayfa "okunamayan" sayılır; sayfa düzeyinde köken tutulur.
 * Bozuk çapraz başvuruda nesneler dosya taranarak bulunur. Bütün döngüler süre, bayt ve sayı sınırlıdır.
 */

const LIMITS = Object.freeze({
  maxObjects: 200000,
  maxStreamBytes: 24 * 1024 * 1024,
  maxDecodedBytes: 160 * 1024 * 1024,
  maxXrefSections: 64,
  maxDepth: 48,
  maxFormDepth: 4,
  maxFormsPerPage: 256,
  maxTokensPerDocument: 8_000_000,
  maxCMapEntries: 120000,
  unreadableRatio: 0.25
});

class PdfRef {
  constructor(num, gen) {
    this.num = num;
    this.gen = gen;
  }
}
class PdfName {
  constructor(value) {
    this.v = value;
  }
}
class PdfStream {
  constructor(dict, data) {
    this.dict = dict;
    this.data = data;
  }
}
class NotDecodable extends Error {}

const corrupt = () => new ReportSourceError('SOURCE_CORRUPT');
const tooComplex = () => new ReportSourceError('SOURCE_TOO_COMPLEX');

// ------------------------------------------------------------------ sözcük çözümleyici

const isWhite = (b) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0x00;
const isDelim = (b) => b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;
const hexValue = (b) => (b >= 0x30 && b <= 0x39 ? b - 0x30 : (b >= 0x41 && b <= 0x46 ? b - 55 : (b >= 0x61 && b <= 0x66 ? b - 87 : -1)));

class PdfBytes {
  constructor(max) {
    this.max = max;
    this.buffer = Buffer.allocUnsafe(Math.min(256, max));
    this.length = 0;
  }

  push(value) {
    if (this.length === this.max) throw corrupt();
    if (this.length === this.buffer.length) {
      const next = Buffer.allocUnsafe(Math.min(this.max, this.buffer.length * 2));
      this.buffer.copy(next);
      this.buffer = next;
    }
    this.buffer[this.length++] = value;
  }

  result() {
    return this.buffer.subarray(0, this.length);
  }
}

class Lexer {
  constructor(buffer, position = 0, end = buffer.length) {
    this.buf = buffer;
    this.pos = position;
    this.end = end;
  }

  skip() {
    const { buf } = this;
    while (this.pos < this.end) {
      const b = buf[this.pos];
      if (isWhite(b)) this.pos += 1;
      else if (b === 0x25) {
        while (this.pos < this.end && buf[this.pos] !== 0x0a && buf[this.pos] !== 0x0d) this.pos += 1;
      } else break;
    }
  }

  next() {
    this.skip();
    const { buf } = this;
    if (this.pos >= this.end) return { t: 'eof' };
    const b = buf[this.pos];
    if (b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d) {
      this.pos += 1;
      return { t: String.fromCharCode(b) };
    }
    if (b === 0x3c) {
      if (buf[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return { t: '<<' };
      }
      return { t: 'str', v: this.hexString() };
    }
    if (b === 0x3e) {
      if (buf[this.pos + 1] === 0x3e) {
        this.pos += 2;
        return { t: '>>' };
      }
      this.pos += 1;
      return { t: 'kw', v: '>' };
    }
    if (b === 0x28) return { t: 'str', v: this.literalString() };
    if (b === 0x2f) return { t: 'name', v: this.name() };
    const start = this.pos;
    while (this.pos < this.end && !isWhite(buf[this.pos]) && !isDelim(buf[this.pos])) this.pos += 1;
    if (this.pos === start) {
      this.pos += 1;
      return { t: 'kw', v: String.fromCharCode(b) };
    }
    const word = buf.latin1Slice(start, this.pos);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(word)) return { t: 'num', v: Number(word) };
    return { t: 'kw', v: word };
  }

  name() {
    const { buf } = this;
    this.pos += 1;
    const bytes = new PdfBytes(this.end - this.pos);
    while (this.pos < this.end && !isWhite(buf[this.pos]) && !isDelim(buf[this.pos])) {
      const b = buf[this.pos];
      if (b === 0x23 && hexValue(buf[this.pos + 1]) >= 0 && hexValue(buf[this.pos + 2]) >= 0) {
        bytes.push(hexValue(buf[this.pos + 1]) * 16 + hexValue(buf[this.pos + 2]));
        this.pos += 3;
      } else {
        bytes.push(b);
        this.pos += 1;
      }
    }
    return bytes.result().latin1Slice();
  }

  hexString() {
    const { buf } = this;
    this.pos += 1;
    const bytes = new PdfBytes(Math.ceil((this.end - this.pos) / 2));
    let high = -1;
    while (this.pos < this.end && buf[this.pos] !== 0x3e) {
      const value = hexValue(buf[this.pos]);
      this.pos += 1;
      if (value < 0) continue;
      if (high < 0) high = value;
      else {
        bytes.push(high * 16 + value);
        high = -1;
      }
    }
    if (high >= 0) bytes.push(high * 16);
    this.pos += 1;
    return bytes.result();
  }

  literalString() {
    const { buf } = this;
    this.pos += 1;
    const bytes = new PdfBytes(this.end - this.pos);
    let depth = 1;
    while (this.pos < this.end) {
      const b = buf[this.pos];
      this.pos += 1;
      if (b === 0x5c) {
        const c = buf[this.pos];
        this.pos += 1;
        switch (c) {
          case 0x6e: bytes.push(0x0a); break;
          case 0x72: bytes.push(0x0d); break;
          case 0x74: bytes.push(0x09); break;
          case 0x62: bytes.push(0x08); break;
          case 0x66: bytes.push(0x0c); break;
          case 0x0d:
            if (buf[this.pos] === 0x0a) this.pos += 1;
            break;
          case 0x0a: break;
          default:
            if (c >= 0x30 && c <= 0x37) {
              let value = c - 0x30;
              for (let index = 0; index < 2 && buf[this.pos] >= 0x30 && buf[this.pos] <= 0x37; index += 1) {
                value = value * 8 + (buf[this.pos] - 0x30);
                this.pos += 1;
              }
              bytes.push(value & 0xff);
            } else if (c !== undefined) bytes.push(c);
        }
        continue;
      }
      if (b === 0x28) depth += 1;
      if (b === 0x29) {
        depth -= 1;
        if (depth === 0) break;
      }
      bytes.push(b);
    }
    return bytes.result();
  }
}

function parseObject(lexer, token = lexer.next(), depth = 0) {
  if (depth > LIMITS.maxDepth) throw tooComplex();
  switch (token.t) {
    case 'num': {
      if (Number.isInteger(token.v) && token.v >= 0) {
        const saved = lexer.pos;
        const second = lexer.next();
        if (second.t === 'num' && Number.isInteger(second.v) && second.v >= 0) {
          const third = lexer.next();
          if (third.t === 'kw' && third.v === 'R') return new PdfRef(token.v, second.v);
        }
        lexer.pos = saved;
      }
      return token.v;
    }
    case 'name':
      return new PdfName(token.v);
    case 'str':
      return token.v;
    case '[': {
      const list = [];
      for (;;) {
        const next = lexer.next();
        if (next.t === ']' || next.t === 'eof') return list;
        list.push(parseObject(lexer, next, depth + 1));
      }
    }
    case '<<': {
      const dict = new Map();
      for (;;) {
        const key = lexer.next();
        if (key.t === '>>' || key.t === 'eof') return dict;
        if (key.t !== 'name') continue;
        const value = lexer.next();
        if (value.t === '>>') {
          dict.set(key.v, null);
          return dict;
        }
        dict.set(key.v, parseObject(lexer, value, depth + 1));
      }
    }
    case 'kw':
      if (token.v === 'true') return true;
      if (token.v === 'false') return false;
      return null;
    default:
      return null;
  }
}

const nameOf = (value) => (value instanceof PdfName ? value.v : null);

// ------------------------------------------------------------------ süzgeçler

function pngUnpredict(data, columns, colors, bits) {
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8));
  const rowLength = Math.ceil((columns * colors * bits) / 8);
  if (!data.length) return data;
  if (data.length % (rowLength + 1) !== 0) throw new NotDecodable();
  const rows = data.length / (rowLength + 1);
  const out = Buffer.alloc(rows * rowLength);
  let previous = null;
  for (let row = 0; row < rows; row += 1) {
    const type = data[row * (rowLength + 1)];
    if (type > 4) throw new NotDecodable();
    const line = data.subarray(row * (rowLength + 1) + 1, (row + 1) * (rowLength + 1));
    const current = out.subarray(row * rowLength, (row + 1) * rowLength);
    for (let index = 0; index < rowLength; index += 1) {
      const left = index >= bpp ? current[index - bpp] : 0;
      const up = previous ? previous[index] : 0;
      const upLeft = previous && index >= bpp ? previous[index - bpp] : 0;
      let value = line[index];
      if (type === 1) value += left;
      else if (type === 2) value += up;
      else if (type === 3) value += (left + up) >> 1;
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : (pb <= pc ? up : upLeft);
      }
      current[index] = value & 0xff;
    }
    previous = current;
  }
  return out;
}

function tiffUnpredict(data, columns, colors, bits) {
  if (bits !== 8 && bits !== 16) throw new NotDecodable();
  const stride = colors * (bits / 8);
  const rowLength = columns * stride;
  if (data.length % rowLength !== 0) throw new NotDecodable();
  const out = Buffer.from(data);
  for (let start = 0; start + rowLength <= out.length; start += rowLength) {
    for (let index = start + stride; index < start + rowLength; index += bits / 8) {
      if (bits === 8) out[index] = (out[index] + out[index - stride]) & 0xff;
      else out.writeUInt16BE((out.readUInt16BE(index) + out.readUInt16BE(index - stride)) & 0xffff, index);
    }
  }
  return out;
}

function applyPredictor(data, parms) {
  const predictor = parms.get('Predictor') ?? 1;
  if (predictor === 1) return data;
  const columns = parms.get('Columns') ?? 1;
  const colors = parms.get('Colors') ?? 1;
  const bits = parms.get('BitsPerComponent') ?? 8;
  if (![columns, colors].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 65536) || ![1, 2, 4, 8, 16].includes(bits)) {
    throw new NotDecodable();
  }
  if (predictor === 2) return tiffUnpredict(data, columns, colors, bits);
  if (Number.isInteger(predictor) && predictor >= 10 && predictor <= 15) return pngUnpredict(data, columns, colors, bits);
  throw new NotDecodable();
}

function asciiHex(data) {
  return new Lexer(Buffer.concat([Buffer.from('<'), data.subarray(0, data.indexOf(0x3e) >= 0 ? data.indexOf(0x3e) : data.length), Buffer.from('>')])).hexString();
}

function ascii85(data, limit) {
  const out = [];
  let group = [];
  for (let index = 0; index < data.length; index += 1) {
    const b = data[index];
    if (isWhite(b)) continue;
    if (b === 0x7e) break;
    if (b === 0x7a && group.length === 0) {
      out.push(0, 0, 0, 0);
    } else {
      if (b < 0x21 || b > 0x75) throw new NotDecodable();
      group.push(b - 33);
      if (group.length === 5) {
        let value = 0;
        for (const digit of group) value = value * 85 + digit;
        out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
        group = [];
      }
    }
    if (out.length > limit) throw tooComplex();
  }
  if (group.length > 1) {
    const count = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const digit of group) value = value * 85 + digit;
    const bytes = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    out.push(...bytes.slice(0, count - 1));
  }
  return Buffer.from(out);
}

function lzw(data, earlyChange, limit, checkpoint) {
  const out = [];
  let table = [];
  const reset = () => {
    table = [];
    for (let index = 0; index < 256; index += 1) table.push([index]);
    table.push(null, null);
  };
  reset();
  let codeLength = 9;
  let buffer = 0;
  let bits = 0;
  let previous = null;
  for (let index = 0; index < data.length; index += 1) {
    if ((index & 0x0fff) === 0) checkpoint();
    buffer = (buffer << 8) | data[index];
    bits += 8;
    while (bits >= codeLength) {
      const code = (buffer >> (bits - codeLength)) & ((1 << codeLength) - 1);
      bits -= codeLength;
      if (code === 256) {
        reset();
        codeLength = 9;
        previous = null;
        continue;
      }
      if (code === 257) return Buffer.from(out);
      let entry;
      if (code < table.length && table[code]) entry = table[code];
      else if (code === table.length && previous) entry = [...previous, previous[0]];
      else throw new NotDecodable();
      if (out.length + entry.length > limit) throw tooComplex();
      out.push(...entry);
      if (previous && table.length < 4096) table.push([...previous, entry[0]]);
      previous = entry;
      const threshold = table.length + earlyChange;
      if (threshold >= 2048) codeLength = 12;
      else if (threshold >= 1024) codeLength = 11;
      else if (threshold >= 512) codeLength = 10;
    }
  }
  throw new NotDecodable();
}

function runLength(data, limit) {
  const out = [];
  let index = 0;
  while (index < data.length) {
    const length = data[index];
    index += 1;
    if (length === 128) return Buffer.from(out);
    if (length < 128) {
      if (index + length >= data.length) throw new NotDecodable();
      for (let copy = 0; copy <= length; copy += 1) out.push(data[index++]);
    } else {
      if (index >= data.length) throw new NotDecodable();
      const value = data[index++];
      for (let copy = 0; copy < 257 - length; copy += 1) out.push(value);
    }
    if (out.length > limit) throw tooComplex();
  }
  throw new NotDecodable();
}

// ------------------------------------------------------------------ belge

class PdfDocument {
  constructor(buffer, checkpoint) {
    this.buf = buffer;
    this.checkpoint = checkpoint;
    this.entries = new Map();
    this.cache = new Map();
    this.loading = new Set();
    this.objectStreams = new Map();
    this.trailer = new Map();
    this.decoded = 0;
    this.loaded = 0;
  }

  load() {
    const tail = this.buf.latin1Slice(Math.max(0, this.buf.length - 4096));
    const marker = tail.lastIndexOf('startxref');
    let ok = false;
    if (marker >= 0) {
      const offset = Number(/startxref\s+(\d+)/u.exec(tail.slice(marker))?.[1]);
      try {
        ok = Number.isSafeInteger(offset) && this.readXref(offset, new Set());
      } catch (error) {
        if (error?.name === 'AbortError' || error instanceof ReportSourceError) throw error;
        ok = false;
      }
    }
    if (!ok || !this.trailer.get('Root')) this.scan();
    if (this.trailer.has('Encrypt')) throw new ReportSourceError('SOURCE_ENCRYPTED_PDF');
  }

  setEntry(num, entry) {
    if (!this.entries.has(num) && this.entries.size >= LIMITS.maxObjects) throw tooComplex();
    this.entries.set(num, entry);
  }

  readXref(offset, visited, tableOffset = null) {
    if (visited.has(offset)) return true;
    if (visited.size >= LIMITS.maxXrefSections) throw tooComplex();
    if (offset < 0 || offset >= this.buf.length) return false;
    this.checkpoint();
    visited.add(offset);
    const lexer = new Lexer(this.buf, offset);
    const first = lexer.next();
    let trailer;
    if (tableOffset === null && first.t === 'kw' && first.v === 'xref') {
      for (;;) {
        const saved = lexer.pos;
        const start = lexer.next();
        if (start.t === 'kw' && start.v === 'trailer') break;
        const count = lexer.next();
        if (start.t !== 'num' || count.t !== 'num' || !Number.isSafeInteger(start.v) || start.v < 0
          || !Number.isSafeInteger(count.v) || count.v < 0 || count.v > LIMITS.maxObjects || !Number.isSafeInteger(start.v + count.v)) {
          lexer.pos = saved;
          return false;
        }
        for (let index = 0; index < count.v; index += 1) {
          if ((index & 0x0fff) === 0) this.checkpoint();
          const position = lexer.next();
          const generation = lexer.next();
          const kind = lexer.next();
          if (position.t !== 'num' || !Number.isSafeInteger(position.v) || position.v < 0
            || generation.t !== 'num' || !Number.isInteger(generation.v) || generation.v < 0 || generation.v > 65535
            || kind.t !== 'kw' || (kind.v !== 'n' && kind.v !== 'f')) return false;
          const num = start.v + index;
          if (this.entries.has(num)) continue;
          const entry = kind.v === 'n' && position.v > 0
            ? { type: 1, offset: position.v, gen: generation.v, tableOffset: offset }
            : { type: 0, tableOffset: offset };
          this.setEntry(num, entry);
        }
      }
      trailer = parseObject(lexer);
      if (!(trailer instanceof Map)) return false;
    } else if (first.t === 'num') {
      lexer.next();
      const keyword = lexer.next();
      if (keyword.t !== 'kw' || keyword.v !== 'obj') return false;
      const object = this.parseIndirect(offset);
      if (!(object instanceof PdfStream) || nameOf(object.dict.get('Type')) !== 'XRef') return false;
      trailer = object.dict;
      this.readXrefStream(object, tableOffset);
    } else {
      return false;
    }
    for (const [key, value] of trailer) if (!this.trailer.has(key)) this.trailer.set(key, value);
    if (tableOffset !== null) return true;
    // Karma sürümün ek akışı önce aynı tablonun girdilerini tamamlar. Önceki sürüm tablonun /Prev bağıyla bulunur.
    const stream = first.v === 'xref' ? trailer.get('XRefStm') : null;
    if (Number.isSafeInteger(stream) && !this.readXref(stream, visited, offset)) return false;
    const previous = trailer.get('Prev');
    if (Number.isSafeInteger(previous) && !this.readXref(previous, visited)) return false;
    return true;
  }

  readXrefStream(stream, tableOffset) {
    const widths = stream.dict.get('W');
    if (!Array.isArray(widths) || widths.length !== 3 || !widths.every((width) => Number.isInteger(width) && width >= 0 && width <= 8)) throw corrupt();
    const size = stream.dict.get('Size');
    const index = Array.isArray(stream.dict.get('Index')) ? stream.dict.get('Index') : [0, size];
    const data = this.decode(stream);
    const rowLength = widths[0] + widths[1] + widths[2];
    if (rowLength === 0 || index.length % 2 !== 0) throw corrupt();
    let position = 0;
    const field = (width, fallback) => {
      if (width === 0) return fallback;
      let value = 0;
      for (let byte = 0; byte < width; byte += 1) value = value * 256 + data[position++];
      return value;
    };
    for (let pair = 0; pair + 1 < index.length; pair += 2) {
      const start = index[pair];
      const count = index[pair + 1];
      if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(count) || count < 0
        || count > LIMITS.maxObjects || !Number.isSafeInteger(start + count) || position + count * rowLength > data.length) throw corrupt();
      for (let item = 0; item < count; item += 1) {
        if ((item & 0x0fff) === 0) this.checkpoint();
        const type = field(widths[0], 1);
        const second = field(widths[1], 0);
        const third = field(widths[2], 0);
        const num = start + item;
        const existing = this.entries.get(num);
        if (existing && (tableOffset === null || existing.tableOffset !== tableOffset || (type === 0 && existing.type !== 0))) continue;
        if (existing) this.cache.delete(num);
        if (type === 1) {
          if (!Number.isSafeInteger(second) || !Number.isInteger(third) || third > 65535) throw corrupt();
          this.setEntry(num, { type: 1, offset: second, gen: third });
        } else if (type === 2) {
          if (!Number.isSafeInteger(second) || !Number.isSafeInteger(third)) throw corrupt();
          this.setEntry(num, { type: 2, stream: second, index: third, gen: 0 });
        } else this.setEntry(num, { type: 0 });
      }
    }
  }

  /** Bozuk çapraz başvuruda nesne başlıkları ve son sürüm kuyruğu dosya taranarak bulunur. */
  scan() {
    this.entries = new Map();
    this.cache = new Map();
    const text = this.buf.latin1Slice();
    const pattern = /(?:^|[\r\n\s])(\d{1,10})\s+(\d{1,5})\s+obj\b/gu;
    let match;
    let count = 0;
    while ((match = pattern.exec(text))) {
      count += 1;
      if (count > LIMITS.maxObjects) throw tooComplex();
      const offset = match.index + match[0].indexOf(match[1]);
      this.setEntry(Number(match[1]), { type: 1, offset, gen: Number(match[2]) });
    }
    const trailers = [...text.matchAll(/trailer\s*<</gu)];
    for (const found of trailers.reverse()) {
      const dict = parseObject(new Lexer(this.buf, found.index + 7));
      if (dict instanceof Map) for (const [key, value] of dict) if (!this.trailer.has(key)) this.trailer.set(key, value);
    }
    // Akış biçimli çapraz başvurular: nesne akışlarındaki nesneler ve kök buradan bulunur.
    let visitedObjects = 0;
    for (const [num, entry] of [...this.entries]) {
      if (entry.type !== 1) continue;
      visitedObjects += 1;
      if (visitedObjects % 2000 === 0) this.checkpoint();
      let object;
      try {
        object = this.getObject(num);
      } catch (error) {
        if (error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT') continue;
        throw error;
      }
      if (!(object instanceof PdfStream)) continue;
      const type = nameOf(object.dict.get('Type'));
      if (type === 'XRef') {
        for (const [key, value] of object.dict) if (!this.trailer.has(key)) this.trailer.set(key, value);
      } else if (type === 'ObjStm') {
        const offsets = this.objectStreamOffsets(num, object);
        offsets.forEach((_offset, index) => {
          const contained = offsets.nums[index];
          if (!this.entries.has(contained) || this.entries.get(contained).type !== 1) this.setEntry(contained, { type: 2, stream: num, index, gen: 0 });
        });
      }
    }
    if (!this.trailer.get('Root')) {
      for (const num of this.entries.keys()) {
        let object;
        try {
          object = this.getObject(num);
        } catch {
          continue;
        }
        if (object instanceof Map && nameOf(object.get('Type')) === 'Catalog') {
          this.trailer.set('Root', new PdfRef(num, this.entries.get(num).gen));
          break;
        }
      }
    }
    if (!this.trailer.get('Root')) throw corrupt();
  }

  parseIndirect(offset, expected = null) {
    const lexer = new Lexer(this.buf, offset);
    const num = lexer.next();
    const generation = lexer.next();
    const keyword = lexer.next();
    if (expected && (num.v !== expected.num || generation.v !== expected.gen || keyword.v !== 'obj')) return null;
    if (num.t !== 'num' || generation.t !== 'num' || keyword.t !== 'kw' || keyword.v !== 'obj') throw corrupt();
    const value = parseObject(lexer);
    if (!(value instanceof Map)) return value;
    const saved = lexer.pos;
    const next = lexer.next();
    if (next.t !== 'kw' || next.v !== 'stream') {
      lexer.pos = saved;
      return value;
    }
    let start = lexer.pos;
    if (this.buf[start] === 0x0d) start += 1;
    if (this.buf[start] === 0x0a) start += 1;
    let length = value.get('Length');
    if (length instanceof PdfRef) {
      try {
        length = this.resolve(length);
      } catch {
        length = null;
      }
    }
    let end = -1;
    if (Number.isSafeInteger(length) && length >= 0 && start + length <= this.buf.length) {
      const after = new Lexer(this.buf, start + length);
      const word = after.next();
      if (word.t === 'kw' && word.v === 'endstream') end = start + length;
    }
    if (end < 0) {
      const found = this.buf.indexOf('endstream', start, 'latin1');
      if (found < 0) throw corrupt();
      end = found;
      while (end > start && (this.buf[end - 1] === 0x0a || this.buf[end - 1] === 0x0d)) end -= 1;
    }
    if (end - start > LIMITS.maxStreamBytes) throw tooComplex();
    return new PdfStream(value, this.buf.subarray(start, end));
  }

  objectStreamOffsets(num, stream) {
    if (this.objectStreams.has(num)) return this.objectStreams.get(num);
    const data = this.decode(stream);
    const count = stream.dict.get('N');
    const first = stream.dict.get('First');
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(first) || count < 0 || count > LIMITS.maxObjects || first < 0 || first > data.length) throw corrupt();
    const lexer = new Lexer(data, 0, first);
    const offsets = [];
    const nums = [];
    for (let index = 0; index < count; index += 1) {
      const objectNum = lexer.next();
      const offset = lexer.next();
      if (objectNum.t !== 'num' || offset.t !== 'num') break;
      nums.push(objectNum.v);
      offsets.push(first + offset.v);
    }
    offsets.nums = nums;
    offsets.data = data;
    this.objectStreams.set(num, offsets);
    return offsets;
  }

  getObject(num, gen = null) {
    const entry = this.entries.get(num);
    if (!entry || entry.type === 0 || (gen !== null && entry.gen !== gen)) return null;
    if (this.cache.has(num)) return this.cache.get(num);
    if (this.loading.has(num)) throw corrupt();
    this.loaded += 1;
    if (this.loaded > LIMITS.maxObjects) throw tooComplex();
    this.loading.add(num);
    try {
      let value;
      if (entry.type === 1) {
        value = this.parseIndirect(entry.offset, { num, gen: entry.gen });
      } else {
        const holder = this.getObject(entry.stream);
        if (!(holder instanceof PdfStream)) throw corrupt();
        const offsets = this.objectStreamOffsets(entry.stream, holder);
        const offset = offsets[entry.index];
        if (offset === undefined || offsets.nums[entry.index] !== num) throw corrupt();
        value = parseObject(new Lexer(offsets.data, offset));
      }
      this.cache.set(num, value);
      return value;
    } finally {
      this.loading.delete(num);
    }
  }

  resolve(value, depth = 0) {
    let current = value;
    while (current instanceof PdfRef) {
      if (depth > 16) throw corrupt();
      current = this.getObject(current.num, current.gen);
      depth += 1;
    }
    return current;
  }

  dict(value) {
    const resolved = this.resolve(value);
    if (resolved instanceof Map) return resolved;
    if (resolved instanceof PdfStream) return resolved.dict;
    return null;
  }

  decode(stream) {
    let data = stream.data;
    const filters = [].concat(this.resolve(stream.dict.get('Filter')) ?? []).map((item) => nameOf(this.resolve(item)));
    const params = [].concat(this.resolve(stream.dict.get('DecodeParms')) ?? []);
    const remaining = () => Math.min(LIMITS.maxStreamBytes, LIMITS.maxDecodedBytes - this.decoded);
    filters.forEach((filter, index) => {
      const parms = this.dict(params[index]) ?? new Map();
      switch (filter) {
        case 'FlateDecode':
        case 'Fl': {
          try {
            data = inflateSync(data, { maxOutputLength: Math.max(1, remaining()), finishFlush: zlibConstants.Z_SYNC_FLUSH });
          } catch (error) {
            if (error?.code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) throw tooComplex();
            throw new NotDecodable();
          }
          data = applyPredictor(data, parms);
          break;
        }
        case 'ASCIIHexDecode':
        case 'AHx':
          data = asciiHex(data);
          break;
        case 'ASCII85Decode':
        case 'A85':
          data = ascii85(data, remaining());
          break;
        case 'LZWDecode':
        case 'LZW':
          data = applyPredictor(lzw(data, parms.get('EarlyChange') === 0 ? 0 : 1, remaining(), this.checkpoint), parms);
          break;
        case 'RunLengthDecode':
        case 'RL':
          data = runLength(data, remaining());
          break;
        default:
          // Görüntü süzgeçleri (DCT, JPX, CCITT, JBIG2) ve şifre süzgeci metin taşımaz ya da desteklenmez.
          throw new NotDecodable();
      }
    });
    this.decoded += data.length;
    if (this.decoded > LIMITS.maxDecodedBytes) throw tooComplex();
    return data;
  }
}

// ------------------------------------------------------------------ yazı tipleri ve kodlamalar

const LATIN1_NAMES = ['space', 'exclamdown', 'cent', 'sterling', 'currency', 'yen', 'brokenbar', 'section', 'dieresis', 'copyright', 'ordfeminine',
  'guillemotleft', 'logicalnot', 'hyphen', 'registered', 'macron', 'degree', 'plusminus', 'twosuperior', 'threesuperior', 'acute', 'mu', 'paragraph',
  'periodcentered', 'cedilla', 'onesuperior', 'ordmasculine', 'guillemotright', 'onequarter', 'onehalf', 'threequarters', 'questiondown', 'Agrave',
  'Aacute', 'Acircumflex', 'Atilde', 'Adieresis', 'Aring', 'AE', 'Ccedilla', 'Egrave', 'Eacute', 'Ecircumflex', 'Edieresis', 'Igrave', 'Iacute',
  'Icircumflex', 'Idieresis', 'Eth', 'Ntilde', 'Ograve', 'Oacute', 'Ocircumflex', 'Otilde', 'Odieresis', 'multiply', 'Oslash', 'Ugrave', 'Uacute',
  'Ucircumflex', 'Udieresis', 'Yacute', 'Thorn', 'germandbls', 'agrave', 'aacute', 'acircumflex', 'atilde', 'adieresis', 'aring', 'ae', 'ccedilla',
  'egrave', 'eacute', 'ecircumflex', 'edieresis', 'igrave', 'iacute', 'icircumflex', 'idieresis', 'eth', 'ntilde', 'ograve', 'oacute', 'ocircumflex',
  'otilde', 'odieresis', 'divide', 'oslash', 'ugrave', 'uacute', 'ucircumflex', 'udieresis', 'yacute', 'thorn', 'ydieresis'];
const ASCII_NAMES = ['space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quotesingle', 'parenleft', 'parenright', 'asterisk',
  'plus', 'comma', 'hyphen', 'period', 'slash', 'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'colon', 'semicolon',
  'less', 'equal', 'greater', 'question', 'at', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore',
  'grave', ...'abcdefghijklmnopqrstuvwxyz', 'braceleft', 'bar', 'braceright', 'asciitilde'];
const WIN_ANSI_HIGH = [0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178];
const GLYPHS = new Map([
  ...LATIN1_NAMES.map((name, index) => [name, 0xa0 + index]),
  ...ASCII_NAMES.map((name, index) => [name, 0x20 + index]),
  ['nbspace', 0xa0], ['sfthyphen', 0xad], ['Gbreve', 0x011e], ['gbreve', 0x011f], ['Idotaccent', 0x0130], ['Idot', 0x0130], ['dotlessi', 0x0131],
  ['Scedilla', 0x015e], ['scedilla', 0x015f], ['Scommaaccent', 0x0218], ['scommaaccent', 0x0219], ['Euro', 0x20ac], ['quotesinglbase', 0x201a],
  ['florin', 0x0192], ['quotedblbase', 0x201e], ['ellipsis', 0x2026], ['dagger', 0x2020], ['daggerdbl', 0x2021], ['circumflex', 0x02c6],
  ['perthousand', 0x2030], ['Scaron', 0x0160], ['guilsinglleft', 0x2039], ['OE', 0x0152], ['Zcaron', 0x017d], ['quoteleft', 0x2018],
  ['quoteright', 0x2019], ['quotedblleft', 0x201c], ['quotedblright', 0x201d], ['bullet', 0x2022], ['endash', 0x2013], ['emdash', 0x2014],
  ['tilde', 0x02dc], ['trademark', 0x2122], ['scaron', 0x0161], ['guilsinglright', 0x203a], ['oe', 0x0153], ['zcaron', 0x017e], ['Ydieresis', 0x0178],
  ['minus', 0x2212], ['fraction', 0x2044], ['dotaccent', 0x02d9], ['breve', 0x02d8], ['ring', 0x02da], ['ogonek', 0x02db], ['caron', 0x02c7],
  ['hungarumlaut', 0x02dd], ['Lslash', 0x0141], ['lslash', 0x0142]
]);
const LIGATURES = new Map([['fi', 'fi'], ['fl', 'fl'], ['ff', 'ff'], ['ffi', 'ffi'], ['ffl', 'ffl']]);

function glyphToText(name, dingbats = false) {
  if (typeof name !== 'string') return null;
  const base = name.split('.')[0];
  if (LIGATURES.has(base)) return LIGATURES.get(base);
  if (GLYPHS.has(base)) return String.fromCodePoint(GLYPHS.get(base));
  const symbol = standardPdfSymbolGlyph(base, dingbats);
  if (symbol) return symbol;
  let match = /^uni((?:[0-9A-F]{4})+)$/u.exec(base);
  if (match) return match[1].match(/.{4}/gu).map((hex) => String.fromCharCode(parseInt(hex, 16))).join('').toWellFormed();
  match = /^u([0-9A-F]{4,6})$/u.exec(base);
  if (match) {
    const code = parseInt(match[1], 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : null;
  }
  if (base.includes('_')) {
    const parts = base.split('_').map((part) => glyphToText(part, dingbats));
    return parts.every(Boolean) ? parts.join('') : null;
  }
  return null;
}

function baseEncoding(name) {
  const table = new Array(256).fill(null);
  if (name !== 'WinAnsiEncoding') {
    standardPdfEncoding(name)?.forEach((glyph, index) => { table[0x20 + index] = glyphToText(glyph, name === 'ZapfDingbatsEncoding'); });
    return table;
  }
  for (let code = 0x20; code < 0x7f; code += 1) table[code] = String.fromCharCode(code);
  // WinAnsiEncoding (varsayılan): Windows-1252.
  WIN_ANSI_HIGH.forEach((code, index) => { if (code) table[0x80 + index] = String.fromCharCode(code); });
  for (let code = 0xa0; code <= 0xff; code += 1) table[code] = String.fromCharCode(code);
  return table;
}

function utf16be(bytes) {
  let text = '';
  for (let index = 0; index + 1 < bytes.length; index += 2) text += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
  return text.toWellFormed();
}

function codeOf(bytes) {
  let value = 0;
  for (const byte of bytes) value = value * 256 + byte;
  return value;
}

const isCMapCode = (bytes) => Buffer.isBuffer(bytes) && bytes.length >= 1 && bytes.length <= 4;
const isCMapText = (bytes) => Buffer.isBuffer(bytes) && bytes.length >= 2 && bytes.length <= 512 && bytes.length % 2 === 0;

function parseToUnicode(data, checkpoint, { maps = new Map(), spaces = [], entries = 0 } = {}) {
  const charge = (count) => {
    entries += count;
    if (entries > LIMITS.maxCMapEntries) throw tooComplex();
  };
  const put = (length, code, text) => {
    if (!maps.has(length)) maps.set(length, new Map());
    maps.get(length).set(code, text);
  };
  const lexer = new Lexer(data);
  const operands = [];
  let tokens = 0;
  for (;;) {
    if ((tokens++ & 0x0fff) === 0) checkpoint();
    const token = lexer.next();
    if (token.t === 'eof') break;
    if (token.t === 'kw') {
      if (token.v === 'endcodespacerange') {
        for (let index = 0; index + 1 < operands.length; index += 2) {
          const low = operands[index];
          const high = operands[index + 1];
          if (!isCMapCode(low) || !isCMapCode(high) || low.length !== high.length || low.some((byte, i) => byte > high[i])) continue;
          if (spaces.length >= 256) throw tooComplex();
          spaces.push({ length: low.length, low, high });
        }
      } else if (token.v === 'endbfchar') {
        for (let index = 0; index + 1 < operands.length; index += 2) {
          const source = operands[index];
          const target = operands[index + 1];
          if (!isCMapCode(source)) continue;
          charge(1);
          const text = isCMapText(target) ? utf16be(target) : glyphToText(target instanceof PdfName ? target.v : null);
          if (text !== null) put(source.length, codeOf(source), text);
        }
      } else if (token.v === 'endbfrange') {
        for (let index = 0; index + 2 < operands.length; index += 3) {
          const [low, high, target] = operands.slice(index, index + 3);
          if (!isCMapCode(low) || !isCMapCode(high) || low.length !== high.length) continue;
          const start = codeOf(low);
          const end = codeOf(high);
          if (end < start || end - start > 65535 || (!Array.isArray(target) && !isCMapText(target))) continue;
          const span = end - start + 1;
          const count = Array.isArray(target) ? Math.min(span, target.length) : span;
          charge(count);
          for (let offset = 0; offset < count; offset += 1) {
            if ((offset & 0x0fff) === 0) checkpoint();
            const code = start + offset;
            if (Array.isArray(target)) {
              const item = target[offset];
              if (isCMapText(item)) put(low.length, code, utf16be(item));
            } else {
              const shifted = Buffer.from(target);
              let carry = offset;
              for (let byte = shifted.length - 1; byte >= 0 && carry > 0; byte -= 1) {
                const sum = shifted[byte] + carry;
                shifted[byte] = sum & 0xff;
                carry = sum >> 8;
              }
              put(low.length, code, utf16be(shifted));
            }
          }
        }
      }
      operands.length = 0;
      continue;
    }
    if (token.t === '[') operands.push(parseObject(lexer, token));
    else if (token.t === 'str') operands.push(token.v);
    else if (token.t === 'name') operands.push(new PdfName(token.v));
    else if (token.t === 'num') operands.push(token.v);
  }
  return { maps, spaces, entries };
}

function readToUnicode(doc, stream, visited = new Set()) {
  if (visited.has(stream) || visited.size >= LIMITS.maxFormDepth) throw corrupt();
  visited.add(stream);
  const parent = doc.resolve(stream.dict.get('UseCMap'));
  const base = parent instanceof PdfStream ? readToUnicode(doc, parent, visited) : undefined;
  return parseToUnicode(doc.decode(stream), doc.checkpoint, base);
}

function cidAdvances(doc, source, stride) {
  const widths = new Map();
  const list = doc.resolve(source);
  if (!Array.isArray(list)) return widths;
  let assigned = 0;
  for (let index = 0; index < list.length;) {
    if ((index & 0x0fff) < 4) doc.checkpoint();
    const first = doc.resolve(list[index]);
    const second = doc.resolve(list[index + 1]);
    if (Array.isArray(second)) {
      const count = second.length / stride;
      if (Number.isInteger(first) && Number.isInteger(count) && first >= 0 && first + count <= 65536) {
        assigned += count;
        if (assigned > 65536) throw tooComplex();
        for (let item = 0; item < count; item += 1) widths.set(first + item, doc.resolve(second[item * stride]));
      }
      index += 2;
    } else {
      const width = doc.resolve(list[index + 2]);
      if (Number.isInteger(first) && Number.isInteger(second) && first >= 0 && first <= second && second <= 65535) {
        assigned += second - first + 1;
        if (assigned > 65536) throw tooComplex();
        for (let cid = first; cid <= second; cid += 1) widths.set(cid, width);
      }
      index += 2 + stride;
    }
  }
  return widths;
}

class PdfFont {
  constructor(doc, fontDict) {
    const subtype = nameOf(fontDict.get('Subtype'));
    this.composite = subtype === 'Type0';
    this.toUnicode = null;
    const unicodeStream = doc.resolve(fontDict.get('ToUnicode'));
    if (unicodeStream instanceof PdfStream) {
      try {
        this.toUnicode = readToUnicode(doc, unicodeStream);
      } catch (error) {
        if (!(error instanceof NotDecodable)) throw error;
      }
    }
    this.widths = new Map();
    this.defaultWidth = 500;
    if (this.composite) {
      const encodingValue = doc.resolve(fontDict.get('Encoding'));
      const encoding = nameOf(encodingValue);
      this.identity = encoding === 'Identity-H' || encoding === 'Identity-V';
      this.vertical = encoding?.endsWith('-V') || (encodingValue instanceof PdfStream && encodingValue.dict.get('WMode') === 1);
      this.uncertainAdvances = !this.identity;
      const descendant = doc.dict([].concat(doc.resolve(fontDict.get('DescendantFonts')) ?? [])[0]);
      if (this.vertical) {
        const defaults = doc.resolve(descendant?.get('DW2'));
        const advance = Array.isArray(defaults) ? doc.resolve(defaults[1]) : null;
        this.defaultWidth = Number.isFinite(advance) ? advance : -1000;
      } else {
        const advance = doc.resolve(descendant?.get('DW'));
        this.defaultWidth = Number.isFinite(advance) ? advance : 1000;
      }
      if (this.identity) this.widths = cidAdvances(doc, descendant?.get(this.vertical ? 'W2' : 'W'), this.vertical ? 3 : 1);
    } else {
      const encoding = doc.resolve(fontDict.get('Encoding'));
      const encodingDict = encoding instanceof Map ? encoding : null;
      const baseFont = nameOf(doc.resolve(fontDict.get('BaseFont')))?.replace(/^[A-Z]{6}\+/u, '');
      const symbolic = baseFont === 'Symbol' || baseFont === 'ZapfDingbats';
      const defaultEncoding = symbolic ? `${baseFont}Encoding` : (subtype === 'Type1' ? 'StandardEncoding' : 'WinAnsiEncoding');
      const encodingName = nameOf(encoding) ?? nameOf(doc.resolve(encodingDict?.get('BaseEncoding'))) ?? defaultEncoding;
      this.table = baseEncoding(encodingName);
      const firstChar = doc.resolve(fontDict.get('FirstChar'));
      const widths = doc.resolve(fontDict.get('Widths'));
      const explicitWidths = Number.isInteger(firstChar) && Array.isArray(widths);
      const descriptor = doc.dict(fontDict.get('FontDescriptor'));
      const missingWidth = doc.resolve(descriptor?.get('MissingWidth'));
      if (Number.isFinite(missingWidth) && missingWidth >= 0) this.defaultWidth = missingWidth;
      else if (descriptor && explicitWidths) this.defaultWidth = 0;
      const standard = !explicitWidths && subtype === 'Type1' ? standardPdfFontMetrics(baseFont, encodingName) : null;
      standard?.glyphs?.forEach((glyph, index) => {
        const width = standard.widths.get(glyph);
        if (width !== undefined) this.widths.set(0x20 + index, width);
      });
      const differences = doc.resolve(encodingDict?.get('Differences'));
      if (Array.isArray(differences)) {
        let code = 0;
        for (const item of differences) {
          const value = doc.resolve(item);
          if (typeof value === 'number') code = value;
          else if (value instanceof PdfName) {
            if (code >= 0 && code < 256) {
              this.table[code] = glyphToText(value.v, baseFont === 'ZapfDingbats' || encodingName === 'ZapfDingbatsEncoding') ?? '�';
              if (standard) {
                const width = standard.widths.get(value.v);
                if (width === undefined) this.widths.delete(code);
                else this.widths.set(code, width);
              }
            }
            code += 1;
          }
        }
      }
      if (explicitWidths) widths.slice(0, 256).forEach((width, index) => this.widths.set(firstChar + index, doc.resolve(width)));
      const matrix = doc.resolve(fontDict.get('FontMatrix'));
      this.widthScale = subtype === 'Type3' && Array.isArray(matrix) && typeof matrix[0] === 'number' ? matrix[0] * 1000 : 1;
    }
  }

  /** Bayt dizisini metin, 1/1000 em genişliği ve sözcük aralığı uygulanacak kodlara ayırır. */
  *decode(bytes) {
    let index = 0;
    const spaces = this.toUnicode?.spaces ?? [];
    while (index < bytes.length) {
      let length = this.composite ? 2 : 1;
      if (this.composite && spaces.length) {
        length = 0;
        for (let candidate = 1; candidate <= 4 && index + candidate <= bytes.length && !length; candidate += 1) {
          if (spaces.some((space) => space.length === candidate
            && space.low.every((byte, offset) => bytes[index + offset] >= byte && bytes[index + offset] <= space.high[offset]))) length = candidate;
        }
        if (!length) length = Math.min(2, bytes.length - index);
      }
      const code = codeOf(bytes.subarray(index, index + length));
      index += length;
      let text = this.toUnicode?.maps.get(length)?.get(code) ?? null;
      if (text === null) text = this.composite ? '�' : (this.table[code] ?? '�');
      const width = this.widths.get(code);
      yield {
        text,
        width: (Number.isFinite(width) ? width : this.defaultWidth) * (this.widthScale ?? 1),
        spaceCode: length === 1 && code === 0x20
      };
    }
  }
}

// ------------------------------------------------------------------ içerik yorumlayıcısı

const IDENTITY_MATRIX = Object.freeze([1, 0, 0, 1, 0, 0]);

function isTransformMatrix(values) {
  return Array.isArray(values) && values.length === 6 && values.every(Number.isFinite);
}

/** Noktayı önce iç, sonra dış dönüşümün koordinat sistemine taşır. */
function composeMatrices(outer, inner) {
  const [a, b, c, d, e, f] = outer;
  const [g, h, i, j, x, y] = inner;
  return [
    a * g + c * h, b * g + d * h,
    a * i + c * j, b * i + d * j,
    a * x + c * y + e, b * x + d * y + f
  ];
}

function rectangleOf(value, fallback = null) {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) return fallback;
  return [Math.min(value[0], value[2]), Math.min(value[1], value[3]), Math.max(value[0], value[2]), Math.max(value[1], value[3])];
}

function invertMatrix([a, b, c, d, x, y]) {
  const determinant = a * d - b * c;
  if (!determinant || !Number.isFinite(determinant)) return null;
  const inverse = [d / determinant, -b / determinant, -c / determinant, a / determinant,
    (c * y - d * x) / determinant, (b * x - a * y) / determinant];
  return isTransformMatrix(inverse) ? inverse : null;
}

function outsideClip(x, y, { bounds: [left, bottom, right, top], matrix: [a, b, c, d, e, f] }) {
  const localX = a * x + c * y + e;
  const localY = b * x + d * y + f;
  return localX < left || localX > right || localY < bottom || localY > top;
}

function skipInlineImage(lexer, doc, resources) {
  const entries = new Map();
  for (;;) {
    const token = lexer.next();
    if (token.t === 'eof') throw new NotDecodable();
    if (token.t === 'kw' && token.v === 'ID') break;
    if (token.t !== 'name') throw new NotDecodable();
    entries.set(token.v, parseObject(lexer));
  }
  const { buf } = lexer;
  if (!isWhite(buf[lexer.pos])) throw new NotDecodable();
  let position = lexer.pos + 1;
  if (buf[lexer.pos] === 0x0d && buf[position] === 0x0a) position += 1;
  const get = (short, full) => entries.get(short) ?? entries.get(full);
  const filter = get('F', 'Filter');
  if (!filter) {
    const width = get('W', 'Width');
    const height = get('H', 'Height');
    const mask = get('IM', 'ImageMask') === true;
    const bits = mask ? 1 : get('BPC', 'BitsPerComponent');
    const colorSpace = get('CS', 'ColorSpace');
    const colorName = nameOf(colorSpace);
    const alias = colorName && doc.resolve(doc.dict(resources?.get('ColorSpace'))?.get(colorName));
    const color = alias ?? colorSpace;
    const name = nameOf(Array.isArray(color) ? color[0] : color);
    let components = mask || ['G', 'DeviceGray', 'CalGray', 'I', 'Indexed', 'Separation'].includes(name) ? 1
      : ['RGB', 'DeviceRGB', 'CalRGB', 'Lab'].includes(name) ? 3 : ['CMYK', 'DeviceCMYK'].includes(name) ? 4 : 0;
    if (!mask && name === 'ICCBased') {
      const count = doc.resolve(doc.dict(color[1])?.get('N'));
      if ([1, 3, 4].includes(count)) components = count;
    }
    if (components && Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 && [1, 2, 4, 8, 16].includes(bits)) {
      const length = Math.ceil(width * components * bits / 8) * height;
      if (!Number.isSafeInteger(length) || length > lexer.end - position) throw new NotDecodable();
      lexer.pos = position + length;
      const end = lexer.next();
      if (!isWhite(buf[position + length]) || end.t !== 'kw' || end.v !== 'EI') throw new NotDecodable();
      return;
    }
  } else {
    // Süzgeçteki işaret doğrulanmadan görüntü baytları içerik işleci olarak okunmaz.
    const outer = nameOf(Array.isArray(filter) ? filter[0] : filter);
    const marker = ['ASCII85Decode', 'A85'].includes(outer) ? '~>' : ['ASCIIHexDecode', 'AHx'].includes(outer) ? '>' : null;
    if (outer === 'FlateDecode' || outer === 'Fl') {
      const remaining = Math.min(LIMITS.maxStreamBytes, LIMITS.maxDecodedBytes - doc.decoded);
      if (remaining <= 0) throw tooComplex();
      try {
        const result = inflateSync(buf.subarray(position, lexer.end), { info: true, maxOutputLength: remaining });
        doc.decoded += result.buffer.length;
        position += result.engine.bytesWritten;
      } catch (error) {
        if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw tooComplex();
        throw new NotDecodable();
      }
      doc.checkpoint();
    } else if (marker) {
      const end = buf.indexOf(marker, position, 'latin1');
      if (end < position) throw new NotDecodable();
      position = end + marker.length;
    } else {
      throw new NotDecodable();
    }
    if (position < lexer.end && isWhite(buf[position])) {
      lexer.pos = position;
      const token = lexer.next();
      if (token.t === 'kw' && token.v === 'EI') return;
    }
  }
  throw new NotDecodable();
}

function visibleLayers(doc, catalog) {
  const properties = doc.dict(catalog.get('OCProperties'));
  const defaults = doc.dict(properties?.get('D'));
  const base = nameOf(defaults?.get('BaseState'));
  const changes = new Map();
  for (const [key, visible] of [['ON', true], ['OFF', false]]) {
    const values = doc.resolve(defaults?.get(key));
    if (Array.isArray(values)) for (const item of values) {
      const layer = doc.dict(item);
      if (layer) changes.set(layer, visible);
    }
  }
  return (value) => {
    const layer = doc.dict(value);
    if (nameOf(layer?.get('Type')) !== 'OCG' || !defaults) return null;
    return changes.get(layer) ?? (base === 'Unchanged' ? null : base !== 'OFF');
  };
}

const PDF_DOC_ACCENTS = '˘ˇˆ˙˝˛˚˜';
const PDF_DOC_SYMBOLS = '•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž�';
const RTL_LETTER = /(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

function actualText(bytes, checkpoint) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16be(bytes.subarray(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8');
  // PDF 32000-1, Tablo D.2: BOM içermeyen belge dizgisi PDFDocEncoding kullanır.
  const parts = [];
  const codes = new Uint16Array(Math.min(4096, bytes.length));
  for (let offset = 0; offset < bytes.length; offset += codes.length) {
    checkpoint();
    const length = Math.min(codes.length, bytes.length - offset);
    for (let index = 0; index < length; index += 1) {
      const byte = bytes[offset + index];
      if (byte >= 0x18 && byte <= 0x1f) codes[index] = PDF_DOC_ACCENTS.charCodeAt(byte - 0x18);
      else if (byte >= 0x80 && byte <= 0x9f) codes[index] = PDF_DOC_SYMBOLS.charCodeAt(byte - 0x80);
      else if (byte === 0xa0) codes[index] = 0x20ac;
      else if (byte === 0x7f || byte === 0xad) codes[index] = 0xfffd;
      else codes[index] = byte;
    }
    parts.push(String.fromCharCode(...codes.subarray(0, length)));
  }
  return parts.join('');
}

class PageReader {
  constructor(doc, state, crop) {
    this.doc = doc;
    this.state = state;
    this.crop = crop;
    this.parts = [];
    this.forms = 0;
    this.skippedForms = 0;
    this.pendingChars = 0;
    this.textEnd = null;
    this.previousDraw = null;
    this.layerUncertain = false;
    this.partial = false;
    this.overflow = null;
  }

  font(resources, name) {
    const fonts = this.doc.dict(resources?.get('Font'));
    const reference = fonts?.get(name);
    const key = reference instanceof PdfRef ? `${reference.num}:${reference.gen}` : null;
    if (key && this.state.fontCache.has(key)) return this.state.fontCache.get(key);
    const dict = this.doc.dict(reference);
    if (!dict) return null;
    const font = new PdfFont(this.doc, dict);
    if (key) this.state.fontCache.set(key, font);
    return font;
  }

  newline() {
    if (this.parts.length && !this.parts.at(-1).endsWith('\n')) this.append('\n');
  }

  space() {
    const last = this.parts.at(-1);
    if (last && !/\s$/u.test(last)) this.append(' ');
  }

  append(text) {
    this.parts.push(text);
    this.pendingChars += text.length;
    if (this.pendingChars < 1024) return;
    this.state.checkpoint();
    const cleaned = cleanExtractedText(this.parts.join('').replace(/[^\S\n]+/gu, ' '), false);
    const length = codePointLength(cleaned.trim());
    if (this.overflow || length > REPORT_SOURCE_LIMITS.maxExtractedChars) {
      const { visible, bad } = textQuality(cleaned);
      this.overflow ??= { visible: 0, bad: 0 };
      this.overflow.visible += visible;
      this.overflow.bad += bad;
      this.parts = [];
    } else {
      this.parts = [cleaned];
    }
    this.pendingChars = 0;
  }

  finish(budget) {
    const text = cleanExtractedText(this.parts.join('').replace(/[^\S\n]+/gu, ' '));
    if (!this.overflow) return text;
    const { visible, bad } = textQuality(text);
    const total = this.overflow.visible + visible;
    if ((this.overflow.bad + bad) / total <= LIMITS.unreadableRatio) {
      // Metin tamponu sınırlıdır. Okunabilirlik bütün sayfada belirlendikten sonra belge sınırı uygulanır.
      budget.check(Math.max(total, REPORT_SOURCE_LIMITS.maxExtractedChars + 1));
    }
    return '';
  }

  run(data, resources, depth, inherited = {}) {
    const lexer = new Lexer(data);
    const operands = [];
    const savedStates = [];
    const marked = [];
    let { font = null, size = 1, leading = 0, ctm = IDENTITY_MATRIX, characterSpace = 0, wordSpace = 0,
      horizontalScale = 1, rise = 0, replacement = null, renderMode = 0 } = inherited;
    const clips = inherited.clips ?? (this.crop ? [{ bounds: this.crop, matrix: IDENTITY_MATRIX }] : []);
    let matrix = IDENTITY_MATRIX;
    let line = IDENTITY_MATRIX;
    let positioned = false;
    let pathDrawn = false;
    const moveTo = (next) => {
      matrix = next;
      line = next;
      positioned = true;
    };
    const show = (bytes) => {
      if (!Buffer.isBuffer(bytes) || !bytes.length) return;
      const [a, b, c, d, x, y] = composeMatrices(ctm, matrix);
      const determinant = a * d - b * c;
      const hidden = marked.some((entry) => entry.hidden) || renderMode === 3 || renderMode === 7
        || !size || !horizontalScale || !determinant || !Number.isFinite(determinant);
      if (!font) {
        if (!hidden) this.append('�');
        return;
      }
      const vertical = font.vertical === true;
      const [axisX, axisY] = vertical ? [c, d] : [a, b];
      const scale = Math.hypot(axisX, axisY);
      const direction = (vertical ? -size : size * horizontalScale) < 0 ? -1 : 1;
      const alongX = direction * axisX / scale;
      const alongY = direction * axisY / scale;
      const threshold = Math.abs(size * (vertical ? 1 : horizontalScale)) * scale * 0.15;
      const lineHeight = Math.abs(size * (vertical ? b * alongX - a * alongY : d * alongX - c * alongY));
      const actual = replacement ?? marked.find((entry) => entry.text !== null);
      const drawn = this.previousDraw;
      const sameDraw = drawn && font === drawn.font && size === drawn.size && rise === drawn.rise && actual === drawn.actual
        && a === drawn.a && b === drawn.b && c === drawn.c && d === drawn.d && horizontalScale === drawn.horizontalScale
        && Math.abs(x - drawn.x) <= 0.25 && Math.abs(y - drawn.y) <= 0.25 && bytes.equals(drawn.bytes);
      const previous = this.textEnd;
      let visible = null;
      let lastEnd = null;
      let advance = 0;
      let script = null;
      for (const glyph of font.decode(bytes)) {
        const step = ((glyph.width / 1000) * size + characterSpace + (glyph.spaceCode ? wordSpace : 0)) * (vertical ? 1 : horizontalScale);
        const baseX = x + advance * axisX;
        const baseY = y + advance * axisY;
        advance += step;
        if (hidden || sameDraw || actual?.text === '' || clips.some((clip) => outsideClip(baseX + rise * c, baseY + rise * d, clip))) continue;
        const rtl = RTL_LETTER.test(glyph.text);
        if (!visible) {
          visible = { x: baseX, y: baseY, baseRise: rise, baseSize: Math.abs(size) };
        }
        if (!lastEnd && previous && (!actual || !actual.used)) {
          // Satır ve sözcük aralıkları, sayfa uzayındaki metin doğrultusuna göre ölçülür.
          const dx = baseX - previous.x;
          const dy = baseY - previous.y;
          if (previous.vertical !== vertical || Math.abs(dy * alongX - dx * alongY) > Math.max(1, lineHeight * 0.4)) this.newline();
          else {
            const gap = dx * alongX + dy * alongY;
            const startGap = (baseX - previous.startX) * alongX + (baseY - previous.startY) * alongY;
            const reversedRtl = !vertical && rtl && previous.rtl && startGap < -threshold;
            const uncertainGap = positioned && (font.uncertainAdvances || previous.uncertainAdvances) && startGap > threshold && gap <= threshold;
            if (reversedRtl) {
              if (-startGap - Math.abs(step) * scale > threshold) this.space();
            } else if (gap > threshold || startGap < -threshold || uncertainGap) {
              this.space();
              if (uncertainGap) this.partial = true;
            }
            if (!vertical && !actual && Math.abs(gap) <= threshold && visible.baseSize <= previous.baseSize) {
              // Ts bütün satıra uygulanabilir; yalnız bitişik taban metnine göre değişen yükselti simgedir.
              visible.baseRise = previous.baseRise;
              visible.baseSize = previous.baseSize;
              const relativeRise = rise - visible.baseRise;
              if (relativeRise) script = relativeRise > 0 ? 'superscript' : 'subscript';
            }
          }
        }
        if (actual) {
          if (!actual.used) this.append(actual.text);
          actual.used = true;
        } else {
          this.append(renderSourceScript(glyph.text, script));
        }
        lastEnd = { x: x + advance * axisX, y: y + advance * axisY, rtl };
      }
      const axis = vertical ? 2 : 0;
      matrix = [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] + advance * matrix[axis], matrix[5] + advance * matrix[axis + 1]];
      if (lastEnd) {
        this.previousDraw = { font, size, rise, a, b, c, d, x, y, bytes, actual, horizontalScale };
        this.textEnd = { ...lastEnd, startX: visible.x, startY: visible.y, baseRise: visible.baseRise,
          baseSize: visible.baseSize, vertical, uncertainAdvances: font.uncertainAdvances };
        positioned = false;
      }
    };
    for (;;) {
      this.state.tokens += 1;
      if (this.state.tokens > LIMITS.maxTokensPerDocument) throw tooComplex();
      if ((this.state.tokens & 0xffff) === 0) this.state.checkpoint();
      const token = lexer.next();
      if (token.t === 'eof') break;
      if (token.t !== 'kw') {
        if (token.t === '[' || token.t === '<<') operands.push(parseObject(lexer, token));
        else if (token.t === 'name') operands.push(new PdfName(token.v));
        else if (token.t === 'num' || token.t === 'str') operands.push(token.v);
        if (operands.length > 64) operands.splice(0, operands.length - 64);
        continue;
      }
      const number = (index) => (Number.isFinite(operands[index]) ? operands[index] : 0);
      switch (token.v) {
        case 'BT':
          moveTo(IDENTITY_MATRIX);
          break;
        case 'q':
          if (savedStates.length >= LIMITS.maxDepth) throw tooComplex();
          savedStates.push({ font, size, leading, ctm, characterSpace, wordSpace, horizontalScale, rise, renderMode });
          break;
        case 'Q':
          if (savedStates.length) ({ font, size, leading, ctm, characterSpace, wordSpace, horizontalScale, rise, renderMode } = savedStates.pop());
          break;
        case 'cm':
          if (isTransformMatrix(operands)) ctm = composeMatrices(ctm, operands);
          break;
        case 'Tf':
          font = operands[0] instanceof PdfName ? this.font(resources, operands[0].v) : null;
          size = number(1);
          break;
        case 'Tc':
          characterSpace = number(0);
          break;
        case 'Tw':
          wordSpace = number(0);
          break;
        case 'Tz':
          horizontalScale = number(0) / 100;
          break;
        case 'Ts':
          rise = number(0);
          break;
        case 'Tr':
          renderMode = number(0);
          break;
        case 'TL':
          leading = number(0);
          break;
        case 'Td':
        case 'TD': {
          const tx = number(0);
          const ty = number(1);
          if (token.v === 'TD') leading = -ty;
          moveTo([line[0], line[1], line[2], line[3], line[4] + tx * line[0] + ty * line[2], line[5] + tx * line[1] + ty * line[3]]);
          break;
        }
        case 'Tm':
          moveTo([number(0), number(1), number(2), number(3), number(4), number(5)]);
          break;
        case 'T*':
          moveTo([line[0], line[1], line[2], line[3], line[4] - leading * line[2], line[5] - leading * line[3]]);
          break;
        case 'Tj':
          show(operands[0]);
          break;
        case "'":
          moveTo([line[0], line[1], line[2], line[3], line[4] - leading * line[2], line[5] - leading * line[3]]);
          show(operands[0]);
          break;
        case '"':
          wordSpace = number(0);
          characterSpace = number(1);
          moveTo([line[0], line[1], line[2], line[3], line[4] - leading * line[2], line[5] - leading * line[3]]);
          show(operands[2]);
          break;
        case 'TJ':
          if (Array.isArray(operands[0])) {
            for (const item of operands[0]) {
              if (typeof item === 'number') {
                const axis = font?.vertical ? 2 : 0;
                const advance = (item / 1000) * size * (axis === 0 ? horizontalScale : 1);
                matrix = [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - advance * matrix[axis], matrix[5] - advance * matrix[axis + 1]];
              } else show(item);
            }
          }
          break;
        case 'BMC':
        case 'BDC': {
          if (marked.length >= LIMITS.maxDepth) throw tooComplex();
          const named = nameOf(operands[1]);
          const property = named ? this.doc.dict(resources?.get('Properties'))?.get(named) : operands[1];
          const text = actualText(this.doc.resolve(this.doc.dict(property)?.get('ActualText')), this.state.checkpoint);
          const layer = nameOf(operands[0]) === 'OC' ? this.state.layerVisibility(property) : true;
          if (layer === null) this.layerUncertain = true;
          marked.push({ text, hidden: layer !== true, used: false });
          break;
        }
        case 'EMC':
          marked.pop();
          break;
        case 'Do': {
          if (marked.some((entry) => entry.hidden)) break;
          const name = operands[0] instanceof PdfName ? operands[0].v : null;
          const object = name ? this.doc.resolve(this.doc.dict(resources?.get('XObject'))?.get(name)) : null;
          if (!(object instanceof PdfStream)) {
            this.skippedForms += 1;
            break;
          }
          const subtype = nameOf(object.dict.get('Subtype'));
          if (object.dict.has('OC')) {
            const layer = this.state.layerVisibility(object.dict.get('OC'));
            if (layer === null) this.layerUncertain = true;
            if (layer !== true) break;
          }
          if (subtype === 'Image') this.state.images += 1;
          else if (subtype === 'Form') {
            if (depth >= LIMITS.maxFormDepth || this.forms >= LIMITS.maxFormsPerPage) throw tooComplex();
            this.forms += 1;
            try {
              const formMatrix = this.doc.resolve(object.dict.get('Matrix'));
              const formCtm = isTransformMatrix(formMatrix) ? composeMatrices(ctm, formMatrix) : ctm;
              const bounds = rectangleOf(this.doc.resolve(object.dict.get('BBox')));
              const inverse = invertMatrix(formCtm);
              if (!bounds || !inverse) throw new NotDecodable();
              this.run(this.doc.decode(object), this.doc.dict(object.dict.get('Resources')) ?? resources, depth + 1,
                { font, size, leading, ctm: formCtm, characterSpace, wordSpace, horizontalScale, rise, renderMode,
                  clips: [...clips, { bounds, matrix: inverse }],
                  replacement: replacement ?? marked.find((entry) => entry.text !== null) });
            } catch (error) {
              if (!(error instanceof NotDecodable)) throw error;
              this.skippedForms += 1;
            }
          }
          break;
        }
        case 'BI':
          if (!marked.some((entry) => entry.hidden)) this.state.images += 1;
          try {
            skipInlineImage(lexer, this.doc, resources);
          } catch (error) {
            if (!(error instanceof NotDecodable)) throw error;
            this.partial = true;
            lexer.pos = lexer.end;
          }
          break;
        case 'l': case 'c': case 'v': case 'y': case 're':
          pathDrawn = true;
          break;
        case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n':
          if (pathDrawn && token.v !== 'n' && !marked.some((entry) => entry.hidden)) this.state.vectorGraphics = true;
          pathDrawn = false;
          break;
        case 'sh':
          if (!marked.some((entry) => entry.hidden)) this.state.vectorGraphics = true;
          break;
        default:
          break;
      }
      operands.length = 0;
    }
  }
}

/** Sayfa metninin okunabilirliği: harf/rakam dışı ikame, denetim ve özel kullanım alanı karakterlerinin oranı. */
function textQuality(text) {
  let visible = 0;
  let bad = 0;
  for (const char of text) {
    if (/\s/u.test(char)) continue;
    visible += 1;
    const code = char.codePointAt(0);
    if (code === 0xfffd || code < 0x20 || (code >= 0xe000 && code <= 0xf8ff) || (code >= 0xf0000)) bad += 1;
  }
  return { visible, bad };
}

/**
 * @param {Buffer} buffer - PDF baytları.
 * @param {{ checkpoint: Function, budget: { add: Function }, pagesLeft: number }} context - Bağlam.
 */
export async function extractPdfSource(buffer, context) {
  try {
    return await extractPdfDocument(buffer, context);
  } catch (error) {
    if (error instanceof NotDecodable) throw corrupt();
    throw error;
  }
}

async function extractPdfDocument(buffer, { checkpoint, budget, pagesLeft }) {
  const headerAt = buffer.subarray(0, 1024).indexOf('%PDF-', 0, 'latin1');
  if (headerAt < 0) throw new ReportSourceError('SOURCE_TYPE_MISMATCH');
  let bytes = buffer;
  if (headerAt > 0) {
    const offset = Number(/startxref\s+(\d+)\s+%%EOF\s*$/u.exec(buffer.latin1Slice(Math.max(0, buffer.length - 4096)))?.[1]);
    const sectionAt = (position) => /^(?:xref\b|\d+\s+\d+\s+obj\b)/u.test(buffer.latin1Slice(position, Math.min(position + 64, buffer.length)));
    if (Number.isSafeInteger(offset) && offset > 0 && offset + headerAt < buffer.length
      && !sectionAt(offset) && sectionAt(offset + headerAt)) bytes = buffer.subarray(headerAt);
  }
  const doc = new PdfDocument(bytes, checkpoint);
  try {
    doc.load();
  } catch (error) {
    if (error instanceof ReportSourceError || error?.name === 'AbortError') throw error;
    if (error instanceof NotDecodable) throw corrupt();
    throw corrupt();
  }
  checkpoint();
  const catalog = doc.dict(doc.trailer.get('Root'));
  const root = catalog ? doc.dict(catalog.get('Pages')) : null;
  if (!root) throw corrupt();
  const pages = [];
  const visited = new Set();
  const declared = doc.resolve(root.get('Count'));
  const limit = Math.min(pagesLeft, REPORT_SOURCE_LIMITS.maxPdfPages);
  const walk = (node, inherited, depth) => {
    if (depth > LIMITS.maxDepth || visited.has(node)) throw corrupt();
    visited.add(node);
    const attributes = {
      resources: node.has('Resources') ? doc.dict(node.get('Resources')) : inherited.resources,
      media: rectangleOf(doc.resolve(node.get('MediaBox')), inherited.media),
      crop: rectangleOf(doc.resolve(node.get('CropBox')), inherited.crop)
    };
    const type = nameOf(doc.resolve(node.get('Type')));
    if (type === 'Pages') {
      const kids = doc.resolve(node.get('Kids'));
      if (!Array.isArray(kids)) throw corrupt();
      for (const kid of kids) {
        const child = doc.dict(kid);
        if (!child) throw corrupt();
        walk(child, attributes, depth + 1);
      }
      return;
    }
    if (type !== 'Page' || depth === 0 || node.has('Kids')) throw corrupt();
    const { resources, media, crop } = attributes;
    const visible = crop && media
      ? [Math.max(crop[0], media[0]), Math.max(crop[1], media[1]), Math.min(crop[2], media[2]), Math.min(crop[3], media[3])]
      : crop ?? media;
    pages.push({ node, resources, crop: visible });
    if (pages.length > limit) {
      throw new ReportSourceError('SOURCE_PAGE_LIMIT', { sayfa: Number.isSafeInteger(declared) && declared > pages.length ? declared : pages.length, kalan: pagesLeft });
    }
  };
  try {
    walk(root, {}, 0);
  } catch (error) {
    if (error instanceof ReportSourceError || error?.name === 'AbortError') throw error;
    throw corrupt();
  }
  if (!pages.length) throw corrupt();
  const state = { tokens: 0, images: 0, vectorGraphics: false, fontCache: new Map(), checkpoint, layerVisibility: visibleLayers(doc, catalog) };
  const sections = [];
  let readablePages = 0;
  let partialPages = 0;
  let uncertainLayers = false;
  let skippedForms = 0;
  const hasExtras = (check) => {
    try {
      return Boolean(check());
    } catch (error) {
      if (!(error instanceof NotDecodable)) throw error;
      return true;
    }
  };
  let extras = Boolean(catalog.get('AcroForm')) || hasExtras(() => doc.dict(catalog.get('Names'))?.get('EmbeddedFiles'));
  for (const [index, page] of pages.entries()) {
    checkpoint();
    const reader = new PageReader(doc, state, page.crop);
    const imagesBefore = state.images;
    let decoded = false;
    try {
      const contents = doc.resolve(page.node.get('Contents'));
      const streams = Array.isArray(contents) ? contents.map((item) => doc.resolve(item))
        : page.node.has('Contents') ? [contents] : [];
      if (streams.some((item) => !(item instanceof PdfStream))) throw new NotDecodable();
      const data = Buffer.concat(streams.flatMap((stream) => [doc.decode(stream), Buffer.from('\n')]));
      reader.run(data, page.resources, 0);
      decoded = true;
    } catch (error) {
      if (error instanceof ReportSourceError || error?.name === 'AbortError') throw error;
      // Çözülemeyen içerik akışı yalnızca o sayfayı okunamaz kılar.
    }
    extras ||= hasExtras(() => {
      const annotations = doc.resolve(page.node.get('Annots'));
      return Array.isArray(annotations) && annotations.some((item) => {
        const subtype = nameOf(doc.dict(item)?.get('Subtype'));
        return subtype && subtype !== 'Link';
      });
    });
    skippedForms += reader.skippedForms;
    uncertainLayers ||= reader.layerUncertain;
    const text = decoded ? reader.finish(budget) : '';
    const { visible, bad } = textQuality(text);
    if (!visible || bad / visible > LIMITS.unreadableRatio) {
      await yieldToEventLoop();
      continue;
    }
    readablePages += 1;
    if (bad || reader.partial || (state.images > imagesBefore && /^\p{Nd}+$/u.test(text))) partialPages += 1;
    const pageNumber = index + 1;
    const lines = text.split('\n').filter((lineText) => lineText.trim()).map((lineText) => ({ text: lineText }));
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      const metin = group.map((line) => line.text).join('\n');
      budget.add(metin);
      sections.push({ icerik: 'metin', konum: { tur: 'sayfa', sayfa: [pageNumber, pageNumber] }, metin });
    }
    await yieldToEventLoop();
  }
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw tooComplex();
  const warnings = [];
  const unreadable = pages.length - readablePages;
  if (unreadable) warnings.push({ kod: 'okunamayan_sayfa', sayi: unreadable });
  if (partialPages) warnings.push({ kod: 'pdf_kismi_metin', sayi: partialPages });
  if (uncertainLayers) warnings.push({ kod: 'pdf_katman_islenmedi' });
  if (skippedForms) warnings.push({ kod: 'pdf_form_islenmedi', sayi: skippedForms });
  if (state.images) warnings.push({ kod: 'gorsel_islenmedi', sayi: state.images });
  if (state.vectorGraphics) warnings.push({ kod: 'pdf_vektor_gorsel_islenmedi' });
  if (extras) warnings.push({ kod: 'pdf_ek_icerik_islenmedi' });
  return {
    dosya_turu: 'pdf',
    bolumler: sections,
    ozet: { sayfa: pages.length, okunan_sayfa: readablePages },
    uyarilar: warnings
  };
}
