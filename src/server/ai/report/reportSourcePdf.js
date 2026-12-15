import 'server-only';
import { inflateSync } from 'node:zlib';
import { hasRenderableReportText } from '../../../domain/ai/report/reportRichText.js';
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
  maxFilters: 8,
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
  constructor(buffer, position = 0, end = buffer.length, countToken = null) {
    this.buf = buffer;
    this.pos = position;
    this.end = end;
    this.countToken = countToken;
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
    this.countToken?.();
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
      if (b === 0x0d) {
        if (buf[this.pos] === 0x0a) this.pos += 1;
        bytes.push(0x0a);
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
        if (next.t === ']') return list;
        if (next.t === 'eof') throw new NotDecodable();
        if (list.length >= LIMITS.maxObjects) throw tooComplex();
        list.push(parseObject(lexer, next, depth + 1));
      }
    }
    case '<<': {
      const dict = new Map();
      for (;;) {
        const key = lexer.next();
        if (key.t === '>>') return dict;
        if (key.t === 'eof') throw new NotDecodable();
        if (dict.size >= LIMITS.maxObjects) throw tooComplex();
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

function asciiHex(data, limit, checkpoint) {
  const out = new PdfBytes(Math.min(Math.ceil(data.length / 2), limit));
  let high = -1;
  const push = (byte) => {
    if (out.length >= limit) throw tooComplex();
    out.push(byte);
  };
  for (let index = 0; index < data.length; index += 1) {
    if ((index & 0x0fff) === 0) checkpoint();
    const byte = data[index];
    if (isWhite(byte)) continue;
    if (byte === 0x3e) {
      if (high >= 0) push(high * 16);
      return out.result();
    }
    const nibble = hexValue(byte);
    if (nibble < 0) throw new NotDecodable();
    if (high < 0) high = nibble;
    else {
      push(high * 16 + nibble);
      high = -1;
    }
  }
  throw new NotDecodable();
}

function ascii85(data, limit, checkpoint) {
  const out = new PdfBytes(limit);
  let value = 0;
  let count = 0;
  const write = (number, bytes) => {
    if (number > 0xffffffff) throw new NotDecodable();
    if (out.length + bytes > limit) throw tooComplex();
    for (let i = 0; i < bytes; i += 1) out.push((number >>> (24 - 8 * i)) & 0xff);
  };
  for (let index = 0; index < data.length; index += 1) {
    if ((index & 0x0fff) === 0) checkpoint();
    const byte = data[index];
    if (isWhite(byte)) continue;
    if (byte === 0x7e) {
      if (data[index + 1] !== 0x3e || count === 1) throw new NotDecodable();
      if (count > 1) {
        for (let padding = count; padding < 5; padding += 1) value = value * 85 + 84;
        write(value, count - 1);
      }
      return out.result();
    }
    if (byte === 0x7a && count === 0) write(0, 4);
    else {
      if (byte < 0x21 || byte > 0x75) throw new NotDecodable();
      value = value * 85 + byte - 33;
      count += 1;
      if (count === 5) {
        write(value, 4);
        value = 0;
        count = 0;
      }
    }
  }
  throw new NotDecodable();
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
    let tokens = 0;
    this.countToken = () => {
      tokens += 1;
      if (tokens > LIMITS.maxTokensPerDocument) throw tooComplex();
      if ((tokens & 0x0fff) === 0) this.checkpoint();
    };
  }

  lexer(data, position = 0, end = data.length) {
    return new Lexer(data, position, end, this.countToken);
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
        if (error?.name === 'AbortError' || (error instanceof ReportSourceError && error.code !== 'SOURCE_CORRUPT')) throw error;
        ok = false;
      }
    }
    if (!ok || !this.trailer.get('Root')) this.scan();
    if (this.trailer.get('Encrypt') != null) throw new ReportSourceError('SOURCE_ENCRYPTED_PDF');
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
    const lexer = this.lexer(this.buf, offset);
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
      if (trailer.get('Encrypt') != null) throw new ReportSourceError('SOURCE_ENCRYPTED_PDF');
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
    const entries = new Map();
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
        if (entries.size >= LIMITS.maxObjects || entries.has(num)) throw corrupt();
        if (type === 1) {
          if (!Number.isSafeInteger(second) || !Number.isInteger(third) || third > 65535) throw corrupt();
          entries.set(num, { type: 1, offset: second, gen: third });
        } else if (type === 2) {
          if (!Number.isSafeInteger(second) || !Number.isSafeInteger(third)) throw corrupt();
          entries.set(num, { type: 2, stream: second, index: third, gen: 0 });
        } else entries.set(num, { type: 0 });
      }
    }
    for (const [num, entry] of entries) {
      const existing = this.entries.get(num);
      if (existing && (tableOffset === null || existing.tableOffset !== tableOffset || (entry.type === 0 && existing.type !== 0))) continue;
      if (existing) this.cache.delete(num);
      this.setEntry(num, entry);
    }
  }

  /** Bozuk çapraz başvuruda nesne başlıkları ve son sürüm kuyruğu dosya taranarak bulunur. */
  scan() {
    const trustedEntries = this.entries;
    const trustedTrailer = this.trailer;
    this.entries = new Map();
    this.cache = new Map();
    this.objectStreams = new Map();
    this.trailer = new Map(trustedTrailer);
    const text = this.buf.latin1Slice();
    const pattern = /(?:^|\s)(\d{1,10})\s+(\d{1,5})\s+obj\b/gu;
    let match;
    let count = 0;
    const scanned = new Map();
    while ((match = pattern.exec(text))) {
      count += 1;
      if (count > LIMITS.maxObjects) throw tooComplex();
      if ((count & 0x0fff) === 0) this.checkpoint();
      const offset = match.index + match[0].indexOf(match[1]);
      scanned.set(Number(match[1]), { type: 1, offset, gen: Number(match[2]) });
    }
    const trailers = [];
    for (const found of text.matchAll(/trailer\s*<</gu)) {
      if (trailers.length >= LIMITS.maxXrefSections) throw tooComplex();
      const lexer = this.lexer(this.buf, found.index + 7);
      try {
        const dict = parseObject(lexer);
        if (dict instanceof Map) trailers.push({ offset: found.index, dict });
      } catch (error) {
        if (!(error instanceof NotDecodable)) throw error;
      }
    }
    for (const [num, entry] of trustedEntries) this.setEntry(num, entry);
    // Akış sözlükleri fiziksel konumdan okunur; güvenilir girdiler tarama ile değiştirilemez.
    const objectStreams = [];
    for (const [num, entry] of scanned) {
      this.checkpoint();
      if (trustedEntries.get(num)?.type === 0) continue;
      let object;
      try {
        object = this.parseIndirect(entry.offset, { num, gen: entry.gen });
      } catch (error) {
        if (error instanceof NotDecodable || (error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT')) continue;
        throw error;
      }
      if (!(object instanceof PdfStream)) continue;
      const type = nameOf(object.dict.get('Type'));
      if (type === 'XRef') {
        if (trailers.length >= LIMITS.maxXrefSections) throw tooComplex();
        trailers.push({ offset: entry.offset, dict: object.dict, stream: object });
      } else if (type === 'ObjStm') {
        objectStreams.push({ num, entry, stream: object });
      }
    }
    trailers.sort((a, b) => b.offset - a.offset);
    for (const { dict, stream } of trailers) {
      if (dict.get('Encrypt') != null) throw new ReportSourceError('SOURCE_ENCRYPTED_PDF');
      for (const [key, value] of dict) if (!this.trailer.has(key)) this.trailer.set(key, value);
      if (stream) {
        try {
          this.readXrefStream(stream, null);
        } catch (error) {
          if (!(error instanceof NotDecodable) && !(error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT')) throw error;
        }
      }
    }
    const authoritative = new Set(this.entries.keys());
    for (const [num, entry] of scanned) {
      if (!this.entries.has(num)) this.setEntry(num, entry);
    }
    objectStreams.sort((first, second) => first.entry.offset - second.entry.offset);
    for (const { num, entry, stream } of objectStreams) {
      if (this.entries.get(num)?.offset !== entry.offset) continue;
      try {
        const offsets = this.objectStreamOffsets(num, stream);
        for (const [index, contained] of offsets.nums.entries()) {
          if (authoritative.has(contained)) continue;
          const current = this.entries.get(contained);
          if (!current || current.recoveredAt < entry.offset || (current.type === 1 && current.offset < entry.offset)) {
            this.cache.delete(contained);
            this.setEntry(contained, { type: 2, stream: num, index, gen: 0, recoveredAt: entry.offset });
          }
        }
      } catch (error) {
        if (!(error instanceof NotDecodable) && !(error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT')) throw error;
      }
    }
    if (!this.trailer.get('Root')) {
      for (const num of this.entries.keys()) {
        let object;
        try {
          object = this.getObject(num);
        } catch (error) {
          if (!(error instanceof NotDecodable) && !(error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT')) throw error;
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
    const lexer = this.lexer(this.buf, offset);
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
      } catch (error) {
        if (!(error instanceof NotDecodable) && !(error instanceof ReportSourceError && error.code === 'SOURCE_CORRUPT')) throw error;
        length = null;
      }
    }
    let end = -1;
    if (Number.isSafeInteger(length) && length >= 0 && start + length <= this.buf.length) {
      const after = this.lexer(this.buf, start + length);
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
    const lexer = this.lexer(data, 0, first);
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
        value = parseObject(this.lexer(offsets.data, offset));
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
    if (stream.dict.get('F') != null) throw new NotDecodable();
    let data = stream.data;
    const filterValue = this.resolve(stream.dict.get('Filter'));
    const filters = Array.isArray(filterValue) ? filterValue : filterValue == null ? [] : [filterValue];
    if (filters.length > LIMITS.maxFilters) throw tooComplex();
    const params = [].concat(this.resolve(stream.dict.get('DecodeParms')) ?? []);
    const remaining = () => Math.min(LIMITS.maxStreamBytes, LIMITS.maxDecodedBytes - this.decoded);
    const charge = () => {
      this.decoded += data.length;
      if (this.decoded > LIMITS.maxDecodedBytes) throw tooComplex();
    };
    filters.forEach((filter, index) => {
      this.checkpoint();
      const parms = this.dict(params[index]) ?? new Map();
      switch (nameOf(this.resolve(filter))) {
        case 'FlateDecode':
        case 'Fl': {
          try {
            data = inflateSync(data, { maxOutputLength: Math.max(1, remaining()) });
          } catch (error) {
            if (error?.code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) throw tooComplex();
            throw new NotDecodable();
          }
          charge();
          data = applyPredictor(data, parms);
          return;
          break;
        }
        case 'ASCIIHexDecode':
        case 'AHx':
          data = asciiHex(data, remaining(), this.checkpoint);
          break;
        case 'ASCII85Decode':
        case 'A85':
          data = ascii85(data, remaining(), this.checkpoint);
          break;
        case 'LZWDecode':
        case 'LZW':
          data = lzw(data, parms.get('EarlyChange') === 0 ? 0 : 1, remaining(), this.checkpoint);
          charge();
          data = applyPredictor(data, parms);
          return;
        case 'RunLengthDecode':
        case 'RL':
          data = runLength(data, remaining());
          break;
        default:
          // Görüntü süzgeçleri (DCT, JPX, CCITT, JBIG2) ve şifre süzgeci metin taşımaz ya da desteklenmez.
          throw new NotDecodable();
      }
      charge();
    });
    if (!filters.length) charge();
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
const GLYPH_ACCENTS = new Map([['acute', '́'], ['grave', '̀'], ['circumflex', '̂'], ['tilde', '̃'],
  ['macron', '̄'], ['breve', '̆'], ['dotaccent', '̇'], ['dieresis', '̈'], ['ring', '̊'],
  ['hungarumlaut', '̋'], ['caron', '̌'], ['cedilla', '̧'], ['ogonek', '̨'], ['commaaccent', '̦']]);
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
  const accent = GLYPH_ACCENTS.get(base.slice(1));
  if (/^[A-Za-z]/u.test(base) && accent) return (base[0] + accent).normalize('NFC');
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
  table[0x7f] = '•';
  // PDF WinAnsi, Windows-1252 aralığındaki tanımsız kodları da madde işaretiyle gösterir.
  WIN_ANSI_HIGH.forEach((code, index) => { table[0x80 + index] = code ? String.fromCharCode(code) : '•'; });
  for (let code = 0xa0; code <= 0xff; code += 1) table[code] = String.fromCharCode(code);
  table[0xad] = '-';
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

function parseToUnicode(data, doc, { maps = new Map(), spaces = [], entries = 0, unsupportedBase = false } = {}) {
  const charge = (count) => {
    entries += count;
    if (entries > LIMITS.maxCMapEntries) throw tooComplex();
  };
  const put = (length, code, text) => {
    if (!maps.has(length)) maps.set(length, new Map());
    maps.get(length).set(code, text);
  };
  const lexer = doc.lexer(data);
  const operands = [];
  let tokens = 0;
  for (;;) {
    if ((tokens++ & 0x0fff) === 0) doc.checkpoint();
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
      } else if (token.v === 'usecmap') {
        unsupportedBase = true;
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
            if ((offset & 0x0fff) === 0) doc.checkpoint();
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
  return { maps, spaces, entries, unsupportedBase };
}

function readToUnicode(doc, stream, visited = new Set()) {
  if (visited.has(stream) || visited.size >= LIMITS.maxFormDepth) throw corrupt();
  visited.add(stream);
  const parent = doc.resolve(stream.dict.get('UseCMap'));
  const base = parent instanceof PdfStream ? readToUnicode(doc, parent, visited) : { unsupportedBase: parent instanceof PdfName };
  return parseToUnicode(doc.decode(stream), doc, base);
}

function cidMetrics(doc, source, stride) {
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
        for (let item = 0; item < count; item += 1) {
          widths.set(first + item, second.slice(item * stride, (item + 1) * stride).map((value) => doc.resolve(value)));
        }
      }
      index += 2;
    } else {
      const metrics = list.slice(index + 2, index + 2 + stride).map((value) => doc.resolve(value));
      if (Number.isInteger(first) && Number.isInteger(second) && first >= 0 && first <= second && second <= 65535) {
        assigned += second - first + 1;
        if (assigned > 65536) throw tooComplex();
        for (let cid = first; cid <= second; cid += 1) widths.set(cid, metrics);
      }
      index += 2 + stride;
    }
  }
  return widths;
}

class PdfFont {
  constructor(doc, fontDict) {
    const subtype = nameOf(doc.resolve(fontDict.get('Subtype')));
    this.composite = subtype === 'Type0';
    this.type3 = subtype === 'Type3';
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
      this.vertical = encoding?.endsWith('-V') || (encodingValue instanceof PdfStream && doc.resolve(encodingValue.dict.get('WMode')) === 1);
      this.uncertainAdvances = !this.identity;
      this.unsupportedMapping = this.toUnicode?.unsupportedBase || (!this.toUnicode && Boolean(encoding) && !this.identity);
      const descendant = doc.dict([].concat(doc.resolve(fontDict.get('DescendantFonts')) ?? [])[0]);
      if (this.vertical) {
        const defaults = doc.resolve(descendant?.get('DW2'));
        const advance = Array.isArray(defaults) ? doc.resolve(defaults[1]) : null;
        this.defaultWidth = Number.isFinite(advance) ? advance : -1000;
        const defaultOriginY = Array.isArray(defaults) ? doc.resolve(defaults[0]) : null;
        this.defaultOriginY = Number.isFinite(defaultOriginY) ? defaultOriginY : 880;
        const defaultHorizontal = doc.resolve(descendant?.get('DW'));
        this.defaultOriginX = Number.isFinite(defaultHorizontal) ? defaultHorizontal / 2 : 500;
        if (this.identity) this.horizontalMetrics = cidMetrics(doc, descendant?.get('W'), 1);
      } else {
        const advance = doc.resolve(descendant?.get('DW'));
        this.defaultWidth = Number.isFinite(advance) ? advance : 1000;
      }
      if (this.identity) this.cidMetrics = cidMetrics(doc, descendant?.get(this.vertical ? 'W2' : 'W'), this.vertical ? 3 : 1);
    } else {
      const encoding = doc.resolve(fontDict.get('Encoding'));
      const encodingDict = encoding instanceof Map ? encoding : null;
      const baseFont = nameOf(doc.resolve(fontDict.get('BaseFont')))?.replace(/^[A-Z]{6}\+/u, '');
      const symbolic = baseFont === 'Symbol' || baseFont === 'ZapfDingbats';
      const defaultEncoding = symbolic ? `${baseFont}Encoding` : (subtype === 'Type1' ? 'StandardEncoding' : 'WinAnsiEncoding');
      const declared = nameOf(encoding) ?? nameOf(doc.resolve(encodingDict?.get('BaseEncoding')));
      const encodingName = baseFont === 'ZapfDingbats' && declared === 'WinAnsiEncoding' ? defaultEncoding : declared ?? defaultEncoding;
      const firstChar = doc.resolve(fontDict.get('FirstChar'));
      const widths = doc.resolve(fontDict.get('Widths'));
      const explicitWidths = Number.isInteger(firstChar) && Array.isArray(widths);
      const descriptor = doc.dict(fontDict.get('FontDescriptor'));
      const flags = doc.resolve(descriptor?.get('Flags'));
      const embeddedSymbol = !symbolic && !declared && Number.isInteger(flags) && Boolean(flags & 4)
        && ['FontFile', 'FontFile2', 'FontFile3'].some((key) => descriptor.has(key));
      this.table = embeddedSymbol ? [] : baseEncoding(encodingName);
      this.blankSpace = !descriptor && !encodingDict?.has('Differences') && this.table[0x20] === ' ';
      this.unsupportedMapping = embeddedSymbol;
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
      const scale = subtype === 'Type3' && Array.isArray(matrix) ? doc.resolve(matrix[0]) : null;
      this.widthScale = Number.isFinite(scale) ? scale * 1000 : 1;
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
      if (text === null && !this.composite) text = this.toUnicode?.maps.get(2)?.get(code) ?? null;
      if (text === null) text = this.composite ? '�' : (this.table[code] ?? '�');
      const [cidWidth, originX, originY] = this.cidMetrics?.get(code) ?? [];
      const width = this.composite ? cidWidth : this.widths.get(code);
      const horizontalWidth = this.horizontalMetrics?.get(code)?.[0];
      yield {
        text,
        width: Number.isFinite(width) ? width * (this.widthScale ?? 1) : this.defaultWidth,
        originX: this.vertical ? (Number.isFinite(originX) ? originX : Number.isFinite(horizontalWidth) ? horizontalWidth / 2 : this.defaultOriginX) : 0,
        originY: this.vertical ? (Number.isFinite(originY) ? originY : this.defaultOriginY) : 0,
        spaceCode: length === 1 && code === 0x20,
        blank: this.blankSpace && length === 1 && code === 0x20 && text === ' '
      };
    }
  }
}

// ------------------------------------------------------------------ içerik yorumlayıcısı

const IDENTITY_MATRIX = Object.freeze([1, 0, 0, 1, 0, 0]);

function isTransformMatrix(values) {
  return Array.isArray(values) && values.length === 6 && values.every(Number.isFinite);
}

function resolveCoordinates(doc, reference, length) {
  const values = doc.resolve(reference);
  return Array.isArray(values) && values.length === length ? values.map((value) => doc.resolve(value)) : null;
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

function clipPoint(x, y, { matrix: [a, b, c, d, e, f] }) {
  return [a * x + c * y + e, b * x + d * y + f];
}

function outsideBounds(x, y, [left, bottom, right, top]) {
  return left >= right || bottom >= top || x < left || x > right || y < bottom || y > top;
}

function outsideClip(x, y, { bounds, regions, parity }) {
  if (!regions) return outsideBounds(x, y, bounds);
  const winding = regions.reduce((sum, region) => sum + (outsideBounds(x, y, region.bounds) ? 0 : region.winding), 0);
  return parity ? Math.abs(winding) % 2 === 0 : winding === 0;
}

function intersectsBounds([x, y], [endX, endY], [left, bottom, right, top]) {
  if (left >= right || bottom >= top) return false;
  let start = 0;
  let end = 1;
  for (const [origin, destination, low, high] of [[x, endX, left, right], [y, endY, bottom, top]]) {
    const step = destination - origin;
    if (!step) {
      if (origin < low || origin > high) return false;
      continue;
    }
    const first = (low - origin) / step;
    const last = (high - origin) / step;
    start = Math.max(start, Math.min(first, last));
    end = Math.min(end, Math.max(first, last));
  }
  return start < end;
}

function intersectsClip(origin, end, { bounds, regions }) {
  return regions ? regions.some((region) => intersectsBounds(origin, end, region.bounds)) : intersectsBounds(origin, end, bounds);
}

function rectangularPath(points) {
  if (points.length === 5 && points[0].every((value, index) => value === points.at(-1)[index])) points = points.slice(0, 4);
  if (points.length !== 4) return null;
  const edges = points.map(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return (x === nextX) === (y === nextY) ? null : x === nextX ? 'vertical' : 'horizontal';
  });
  if (edges.some((edge, index) => !edge || edge === edges[(index + 1) % edges.length])) return null;
  const [first, , third] = points;
  if (first[0] === third[0] || first[1] === third[1]) return null;
  const winding = points.reduce((area, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return area + x * nextY - nextX * y;
  }, 0);
  return { bounds: rectangleOf([...first, ...third]), winding: Math.sign(winding) };
}

function inlineJpegEnd(bytes, position, end, checkpoint) {
  if (bytes[position] !== 0xff || bytes[position + 1] !== 0xd8) throw new NotDecodable();
  position += 2;
  let scan = false;
  let checkedAt = position;
  while (position < end) {
    if (position - checkedAt >= 4096) {
      checkpoint();
      checkedAt = position;
    }
    if (bytes[position++] !== 0xff) {
      if (!scan) throw new NotDecodable();
      continue;
    }
    while (position < end && bytes[position] === 0xff) {
      position += 1;
      if (position - checkedAt >= 4096) {
        checkpoint();
        checkedAt = position;
      }
    }
    const marker = bytes[position++];
    if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) return position;
    if (marker == null || marker === 0 || marker === 0xd8 || position + 2 > end) break;
    const length = bytes.readUInt16BE(position);
    if (length < 2 || position + length > end) break;
    position += length;
    scan = marker === 0xda;
  }
  throw new NotDecodable();
}

function pageBackground(path, matrix, crop) {
  if (!path || !crop || matrix[1] !== 0 || matrix[2] !== 0) return false;
  const [left, bottom, right, top] = path;
  const [a, , , d, x, y] = matrix;
  const bounds = rectangleOf([a * left + x, d * bottom + y, a * right + x, d * top + y]);
  return bounds?.every((value, index) => Math.abs(value - crop[index]) < 0.01);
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
  if (filter == null || (Array.isArray(filter) && filter.length === 0)) {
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
    } else if (outer === 'DCT' || outer === 'DCTDecode') {
      position = inlineJpegEnd(buf, position, lexer.end, doc.checkpoint);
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
  const base = defaults?.has('BaseState') ? nameOf(doc.resolve(defaults.get('BaseState'))) : 'ON';
  const changes = new Map();
  for (const [key, visible] of [['ON', true], ['OFF', false]]) {
    const values = doc.resolve(defaults?.get(key));
    if (Array.isArray(values)) for (const item of values) {
      const layer = doc.dict(item);
      if (layer) changes.set(layer, visible);
    }
  }
  const viewLayers = new Set();
  let uncertainView = false;
  if (defaults?.has('AS')) {
    const rules = doc.resolve(defaults.get('AS'));
    if (!Array.isArray(rules)) uncertainView = true;
    else for (const item of rules) {
      const rule = doc.dict(item);
      const event = nameOf(doc.resolve(rule?.get('Event')));
      if (event === 'Print' || event === 'Export') continue;
      const groups = doc.resolve(rule?.get('OCGs'));
      if (!Array.isArray(groups)) uncertainView = true;
      else for (const group of groups) {
        const layer = doc.dict(group);
        if (layer) viewLayers.add(layer);
        else uncertainView = true;
      }
    }
  }
  return (value) => {
    const layer = doc.dict(value);
    if (nameOf(layer?.get('Type')) !== 'OCG' || !defaults || uncertainView || viewLayers.has(layer)) return null;
    return changes.get(layer) ?? (base === 'ON' ? true : base === 'OFF' ? false : null);
  };
}

const PDF_DOC_ACCENTS = '˘ˇˆ˙˝˛˚˜';
const PDF_DOC_SYMBOLS = '•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž�';
const RTL_WORD_PUNCTUATION = /^[׳״]$/u;
const COMBINING_GLYPH = /^\p{M}+$/u;
const CURRENCY_CODES = new Set(['TL', ...Intl.supportedValuesOf('currency')]);
const isCurrencyLabel = (text) => CURRENCY_CODES.has(text) || /^\p{Sc}$/u.test(text);
const RTL_LETTER = /(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

function actualText(bytes, checkpoint) {
  if (!Buffer.isBuffer(bytes)) return null;
  const unicode = bytes[0] === 0xfe && bytes[1] === 0xff ? utf16be(bytes.subarray(2))
    : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3).toString('utf8') : null;
  if (unicode !== null) {
    // eslint-disable-next-line no-control-regex -- PDF dil değiştirme dizisi iki kaçış karakteri arasında yer alır.
    return cleanExtractedText(unicode.replace(/\u001b[a-z]{2}(?:[A-Z]{2})?\u001b/gu, ''), false, true);
  }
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
  return cleanExtractedText(parts.join(''), false, true);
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
    this.trailing = [];
    this.trailingLength = 0;
    this.lastCharacter = '';
    this.pendingScript = null;
    this.linesSeen = new Map();
    this.encodingUnsupported = false;
    this.clipUnsupported = false;
    this.inlineUnsupported = false;
    this.textEnd = null;
    this.previousDraw = null;
    this.textRevision = 0;
    this.layerUncertain = false;
    this.partial = false;
    this.overflow = null;
  }

  font(reference) {
    const key = reference instanceof PdfRef ? `${reference.num}:${reference.gen}` : reference;
    if (key && this.state.fontCache.has(key)) return this.state.fontCache.get(key);
    const dict = this.doc.dict(reference);
    if (!dict) return null;
    const font = new PdfFont(this.doc, dict);
    if (key) this.state.fontCache.set(key, font);
    return font;
  }

  newline() {
    this.flushScript();
    if (this.lastCharacter && this.lastCharacter !== '\n') this.append('\n');
  }

  space() {
    this.flushScript();
    if (this.lastCharacter && !/\s/u.test(this.lastCharacter)) this.append(' ');
  }

  flushScript() {
    if (!this.pendingScript) return;
    const { kind, parts } = this.pendingScript;
    this.pendingScript = null;
    this.append(renderSourceScript(parts.join(''), kind));
  }

  appendScript(text, script) {
    this.textRevision += 1;
    if (this.pendingScript?.kind !== script) {
      this.flushScript();
      this.pendingScript = { kind: script, parts: [], length: 0 };
    }
    this.pendingScript.length += codePointLength(text);
    if (this.pendingScript.length > REPORT_SOURCE_LIMITS.maxExtractedChars) throw tooComplex();
    this.pendingScript.parts.push(text);
  }

  append(text) {
    if (!text) return;
    this.textRevision += 1;
    this.lastCharacter = text.at(-1);
    let end = text.length;
    while (end > 0 && /\s/u.test(text[end - 1])) end -= 1;
    const tail = text.slice(end);
    const body = text.slice(0, end);
    const limit = REPORT_SOURCE_LIMITS.maxExtractedChars;
    if (body) {
      if (this.parts.length && this.trailingLength) {
        if (this.trailingLength > limit) {
          const retained = this.parts.join('');
          const quality = textQuality(retained);
          this.overflow ??= { visible: 0, bad: 0, renderable: false };
          this.overflow.visible += quality.visible;
          this.overflow.bad += quality.bad;
          this.overflow.renderable ||= hasRenderableReportText(retained);
          this.parts = [];
        } else {
          this.parts.push(this.trailing.join(''));
          this.pendingChars += this.trailingLength;
        }
      }
      this.trailing = [];
      this.trailingLength = 0;
      this.parts.push(body);
      this.pendingChars += body.length;
    }
    if (tail) {
      if (this.trailingLength + tail.length <= limit) this.trailing.push(tail);
      this.trailingLength = Math.min(limit + 1, this.trailingLength + tail.length);
    }
    if (this.pendingChars < 1024) return;
    this.state.checkpoint();
    const cleaned = cleanExtractedText(this.parts.join(''), false, true);
    const length = codePointLength(cleaned.trim());
    if (this.overflow || length > REPORT_SOURCE_LIMITS.maxExtractedChars) {
      const { visible, bad } = textQuality(cleaned);
      this.overflow ??= { visible: 0, bad: 0, renderable: false };
      this.overflow.renderable ||= hasRenderableReportText(cleaned);
      this.overflow.visible += visible;
      this.overflow.bad += bad;
      this.parts = [];
    } else {
      this.parts = [cleaned];
    }
    this.pendingChars = 0;
  }

  finish(budget) {
    this.flushScript();
    const text = cleanExtractedText(this.parts.join(''), true, true);
    if (!this.overflow) return text;
    const { visible, bad } = textQuality(text);
    const total = this.overflow.visible + visible;
    if ((this.overflow.renderable || hasRenderableReportText(text)) && (this.overflow.bad + bad) / total <= LIMITS.unreadableRatio) {
      // Metin tamponu sınırlıdır. Okunabilirlik bütün sayfada belirlendikten sonra belge sınırı uygulanır.
      budget.check(Math.max(total, REPORT_SOURCE_LIMITS.maxExtractedChars + 1));
    }
    return '';
  }

  run(data, resources, depth, inherited = {}) {
    const lexer = this.doc.lexer(data);
    const operands = [];
    const savedStates = [];
    const marked = [];
    let { font = null, size = 1, leading = 0, ctm = IDENTITY_MATRIX, characterSpace = 0, wordSpace = 0,
      horizontalScale = 1, rise = 0, replacement = null, renderMode = 0, unknownClip = false,
      fillAlpha = 1, strokeAlpha = 1, defaultOpacity = true } = inherited;
    let clips = inherited.clips ?? (this.crop ? [{ bounds: this.crop, matrix: IDENTITY_MATRIX }] : []);
    let whiteFill = false;
    let matrix = IDENTITY_MATRIX;
    let line = IDENTITY_MATRIX;
    let positioned = false;
    let pathDrawn = false;
    let pathRectangle = null;
    let pathRegions = [];
    let polygon = [];
    let curved = false;
    let pathBounds = null;
    let pathStart = null;
    let pathDirection = null;
    let pathStroke = false;
    let pathFill = false;
    let clipOnPaint = null;
    let clipMatrix = null;
    let textClip = false;
    const pathPoint = (x, y) => {
      if (!pathDrawn) clipMatrix = ctm;
      pathDrawn = true;
      curved ||= clipMatrix !== ctm;
      const [a, b, c, d, ox, oy] = ctm;
      const point = [a * x + c * y + ox, b * x + d * y + oy];
      if (point.some((value) => !Number.isFinite(value))) {
        curved = true;
        return;
      }
      if (!pathStart) pathStart = point;
      else if (!pathFill || !pathStroke) {
        const delta = [point[0] - pathStart[0], point[1] - pathStart[1]];
        if (delta[0] || delta[1]) {
          pathStroke = true;
          if (!pathDirection) pathDirection = delta;
          else pathFill ||= pathDirection[0] * delta[1] !== pathDirection[1] * delta[0];
        }
      }
      if (!pathBounds) pathBounds = [...point, ...point];
      else {
        pathBounds[0] = Math.min(pathBounds[0], point[0]);
        pathBounds[1] = Math.min(pathBounds[1], point[1]);
        pathBounds[2] = Math.max(pathBounds[2], point[0]);
        pathBounds[3] = Math.max(pathBounds[3], point[1]);
      }
    };
    const closePolygon = () => {
      if (!polygon.length) return;
      const rectangle = rectangularPath(polygon);
      if (rectangle && pathRegions.length < LIMITS.maxDepth) pathRegions.push(rectangle);
      else curved = true;
      polygon = [];
    };
    const moveTo = (next) => {
      matrix = next;
      line = next;
      positioned = true;
    };
    const activeReplacement = () => replacement ?? marked.find((entry) => entry.text !== null);
    const show = (bytes) => {
      if (!Buffer.isBuffer(bytes) || !bytes.length) return;
      const [a, b, c, d, x, y] = composeMatrices(ctm, matrix);
      const determinant = a * d - b * c;
      const hiddenLayer = marked.some((entry) => entry.hidden);
      const hasGeometry = Boolean(size && horizontalScale && determinant && Number.isFinite(determinant));
      const canClipText = !font?.type3 && !hiddenLayer && hasGeometry && renderMode >= 4 && renderMode <= 7;
      const paintMode = font?.type3 && renderMode !== 3 ? 0 : renderMode % 4;
      const visiblePaint = (paintMode !== 1 && paintMode !== 3 && fillAlpha > 0)
        || (paintMode !== 0 && paintMode !== 3 && strokeAlpha > 0);
      const hidden = hiddenLayer || !visiblePaint || unknownClip || !hasGeometry;
      const actual = activeReplacement();
      if (!font) {
        textClip ||= canClipText;
        if (actual) actual.incomplete = true;
        else if (!hidden) this.append('�');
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
      if (!hiddenLayer && unknownClip && visiblePaint) this.clipUnsupported = true;
      const reversed = !actual && marked.some((entry) => entry.reversed);
      const drawn = this.previousDraw;
      const samePosition = drawn && font === drawn.font && size === drawn.size && rise === drawn.rise && actual === drawn.actual
        && a === drawn.a && b === drawn.b && c === drawn.c && d === drawn.d && horizontalScale === drawn.horizontalScale
        && characterSpace === drawn.characterSpace && wordSpace === drawn.wordSpace
        && Math.abs(x - drawn.x) <= 0.25 && Math.abs(y - drawn.y) <= 0.25 && bytes.equals(drawn.bytes);
      const clippingAt = (glyph, baseX, baseY, step, currentClips) => {
        const inkOriginX = baseX - glyph.originX * size * a / 1000 + (rise - glyph.originY * size / 1000) * c;
        const inkOriginY = baseY - glyph.originX * size * b / 1000 + (rise - glyph.originY * size / 1000) * d;
        let clipped = false;
        let uncertain = false;
        for (const clip of currentClips) {
          const origin = clipPoint(inkOriginX, inkOriginY, clip);
          const end = clipPoint(inkOriginX + step * axisX, inkOriginY + step * axisY, clip);
          const originOutside = outsideClip(...origin, clip);
          if (originOutside) {
            clipped = true;
            uncertain ||= intersectsClip(origin, end, clip);
            if (!uncertain) break;
          } else if (outsideClip(...end, clip)) uncertain = true;
        }
        return { clipped, uncertain };
      };
      const advanceFor = (glyph) => ((glyph.width / 1000) * size + characterSpace + (glyph.spaceCode ? wordSpace : 0)) * (vertical ? 1 : horizontalScale);
      let sameDraw = samePosition && clips === drawn.clips && x === drawn.x && y === drawn.y;
      if (!sameDraw && samePosition && !hidden && !actual && reversed === drawn.reversed) {
        let grows = false;
        let shrinks = false;
        let offset = 0;
        let checked = 0;
        for (const glyph of font.decode(bytes)) {
          if ((checked++ & 0x0fff) === 0) this.state.checkpoint();
          const step = advanceFor(glyph);
          const { clipped: earlier } = clippingAt(glyph, drawn.x + offset * axisX, drawn.y + offset * axisY, step, drawn.clips);
          const { clipped: later } = clippingAt(glyph, x + offset * axisX, y + offset * axisY, step, clips);
          grows ||= earlier && !later;
          shrinks ||= !earlier && later;
          if (grows && shrinks) break;
          offset += step;
        }
        sameDraw = !grows;
        if (grows && !shrinks && drawn.before && drawn.revision === this.textRevision) {
          // Daha geniş yeniden çizim, önceki eksik metnin yerini aynı sırada alır.
          const { parts, partsLength, trailing, trailingLength, lastCharacter, pendingChars, textEnd } = drawn.before;
          parts.length = partsLength;
          trailing.length = trailingLength;
          Object.assign(this, { parts, trailing, trailingLength: drawn.before.trailingChars, lastCharacter, pendingChars, textEnd,
            pendingScript: null, overflow: null });
          if (drawn.lineKey !== null) this.linesSeen.delete(drawn.lineKey);
        }
      }
      const previous = this.textEnd;
      const before = !sameDraw && !hidden && !actual && !this.pendingScript && !this.overflow && clips.length
        ? { parts: this.parts, partsLength: this.parts.length, trailing: this.trailing, trailingLength: this.trailing.length,
          trailingChars: this.trailingLength, lastCharacter: this.lastCharacter, pendingChars: this.pendingChars, textEnd: previous }
        : null;
      let hadClippedGlyph = false;
      let visible = null;
      let lastEnd = null;
      let advance = 0;
      let script = null;
      let clippedGap = false;
      const scriptedText = [];
      let glyphCount = 0;
      for (const glyph of font.decode(bytes)) {
        if ((glyphCount++ & 0x0fff) === 0) this.state.checkpoint();
        textClip ||= canClipText && !glyph.blank;
        const step = advanceFor(glyph);
        const baseX = x + advance * axisX;
        const baseY = y + advance * axisY;
        advance += step;
        if (sameDraw || actual?.text === '') continue;
        if (hidden) {
          if (actual) actual.incomplete = true;
          continue;
        }
        const { clipped, uncertain } = clippingAt(glyph, baseX, baseY, step, clips);
        if (uncertain && hasRenderableReportText(actual?.text ?? glyph.text)) this.partial = true;
        if (actual && (clipped || uncertain)) actual.incomplete = true;
        if (clipped) {
          hadClippedGlyph = true;
          clippedGap ||= Boolean(lastEnd);
          continue;
        }
        if (clippedGap && !actual) {
          this.partial = true;
          if (script || reversed) scriptedText.push(' ');
          else this.space();
          clippedGap = false;
        }
        if (font.unsupportedMapping && glyph.text === '�' && !actual) this.encodingUnsupported = true;
        const combining = !actual && COMBINING_GLYPH.test(glyph.text) && Boolean(lastEnd?.rtl ?? previous?.rtl);
        if (combining && !lastEnd) {
          this.append(glyph.text);
          continue;
        }
        const rtl = combining || RTL_LETTER.test(actual?.text ?? glyph.text)
          || (RTL_WORD_PUNCTUATION.test(glyph.text) && Boolean(lastEnd?.rtl ?? previous?.rtl));
        if (!visible) {
          visible = { x: baseX, y: baseY, baseRise: rise, baseSize: Math.abs(size), baseHeight: lineHeight, baseX, baseY };
        }
        if (!lastEnd && previous && (!actual || !actual.visible)) {
          // Satır ve sözcük aralıkları, sayfa uzayındaki metin doğrultusuna göre ölçülür.
          const dx = baseX - previous.x;
          const dy = baseY - previous.y;
          const axisChanged = previous.vertical !== vertical || previous.alongX * alongX + previous.alongY * alongY < 0.99;
          const lineOffset = (baseY - previous.baseY) * alongX - (baseX - previous.baseX) * alongY;
          const actualGap = dx * alongX + dy * alongY;
          const lineThreshold = Math.max(1, previous.baseHeight * 0.4);
          const adjacent = Math.abs(actualGap) <= Math.max(threshold, previous.baseHeight * 0.2);
          const smallShift = !axisChanged && !vertical && !actual && adjacent
            && visible.baseHeight < previous.baseHeight * 0.85 && Math.abs(lineOffset) > 0.5
            && Math.abs(lineOffset) <= previous.baseHeight * 0.8;
          const currency = smallShift && bytes.length <= 8 && isCurrencyLabel(Array.from(font.decode(bytes), (item) => item.text).join(''));
          if (axisChanged || (Math.abs(lineOffset) > lineThreshold && !smallShift)) {
            if (!axisChanged && !vertical && Math.abs(alongY) < 0.01) {
              const key = Math.round(baseY * 2);
              const lineStart = this.linesSeen.get(key);
              if (lineStart !== undefined && Math.abs(lineStart - baseX) > previous.baseHeight * 2) this.partial = true;
            }
            this.newline();
          }
          else {
            const startGap = (baseX - previous.startX) * alongX + (baseY - previous.startY) * alongY;
            const reversedRtl = !vertical && rtl && previous.rtl && startGap < -threshold;
            const uncertainGap = positioned && (font.uncertainAdvances || previous.uncertainAdvances) && startGap > threshold && actualGap <= threshold;
            if (reversedRtl) {
              let runWidth = 0;
              let count = 0;
              for (const item of font.decode(bytes)) {
                if ((count++ & 0x0fff) === 0) this.state.checkpoint();
                runWidth += advanceFor(item);
              }
              if (-startGap - Math.abs(runWidth) * scale > threshold) this.space();
            } else if (currency || (!smallShift && !(actual && previous.actual) && (actualGap > threshold || startGap < -threshold || uncertainGap))) {
              this.space();
              if (uncertainGap) this.partial = true;
            }
            if (!vertical && !actual && !currency && adjacent && visible.baseSize <= previous.baseSize) {
              visible.baseRise = previous.baseRise;
              visible.baseSize = previous.baseSize;
              visible.baseHeight = previous.baseHeight;
              visible.baseX = previous.baseX;
              visible.baseY = previous.baseY;
              const relativeRise = rise - visible.baseRise;
              if (relativeRise || smallShift) script = (relativeRise || lineOffset) > 0 ? 'superscript' : 'subscript';
            }
          }
        }
        if (actual) {
          this.flushScript();
          actual.visible = true;
        } else if (script || reversed) {
          if (scriptedText.length >= REPORT_SOURCE_LIMITS.maxExtractedChars) throw tooComplex();
          scriptedText.push(glyph.text);
        } else {
          this.flushScript();
          this.append(glyph.text);
        }
        lastEnd = { x: x + advance * axisX, y: y + advance * axisY, rtl };
      }
      if (scriptedText.length) {
        if (reversed) scriptedText.reverse();
        if (script) this.appendScript(scriptedText.join(''), script);
        else {
          this.flushScript();
          this.append(scriptedText.join(''));
        }
      }
      const axis = vertical ? 2 : 0;
      matrix = [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] + advance * matrix[axis], matrix[5] + advance * matrix[axis + 1]];
      if (lastEnd) {
        let lineKey = null;
        if (!vertical && Math.abs(alongY) < 0.01 && this.linesSeen.size < REPORT_SOURCE_LIMITS.maxExtractedChars) {
          const key = Math.round(visible.baseY * 2);
          if (!this.linesSeen.has(key)) {
            this.linesSeen.set(key, visible.x);
            lineKey = key;
          }
        }
        this.previousDraw = { font, size, rise, a, b, c, d, x, y, bytes, actual, horizontalScale, clips, characterSpace, wordSpace,
          reversed, before: hadClippedGlyph ? before : null, revision: this.textRevision, lineKey };
        this.textEnd = { ...lastEnd, startX: visible.x, startY: visible.y, baseRise: visible.baseRise,
          baseSize: visible.baseSize, baseHeight: visible.baseHeight, baseX: visible.baseX, baseY: visible.baseY,
          alongX, alongY, vertical, actual: Boolean(actual), uncertainAdvances: font.uncertainAdvances };
        positioned = false;
      }
    };
    for (;;) {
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
          textClip = false;
          break;
        case 'ET':
          if (textClip) {
            // Gliflerin anahatları çözümlenemediğinde sonraki metnin görünürlüğü doğrulanamaz.
            unknownClip = true;
            this.partial = true;
            this.clipUnsupported = true;
          }
          textClip = false;
          break;
        case 'q':
          if (savedStates.length >= LIMITS.maxDepth) throw tooComplex();
          savedStates.push({ font, size, leading, ctm, characterSpace, wordSpace, horizontalScale, rise, renderMode, clips, unknownClip, whiteFill,
            defaultOpacity, fillAlpha, strokeAlpha });
          break;
        case 'Q':
          if (savedStates.length) ({ font, size, leading, ctm, characterSpace, wordSpace, horizontalScale, rise, renderMode, clips, unknownClip, whiteFill,
            defaultOpacity, fillAlpha, strokeAlpha } = savedStates.pop());
          break;
        case 'cm':
          if (isTransformMatrix(operands)) ctm = composeMatrices(ctm, operands);
          break;
        case 'Tf':
          font = operands[0] instanceof PdfName ? this.font(this.doc.dict(resources?.get('Font'))?.get(operands[0].v)) : null;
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
          const tag = nameOf(operands[0]);
          const layer = tag === 'OC' ? this.state.layerVisibility(property) : true;
          if (layer === null) this.layerUncertain = true;
          marked.push({ text, hidden: layer !== true, visible: false, incomplete: false, reversed: tag === 'ReversedChars' });
          break;
        }
        case 'EMC': {
          const entry = marked.pop();
          if (entry?.visible) {
            if (entry.incomplete) {
              this.partial = true;
              this.space();
            } else this.append(entry.text);
          }
          break;
        }
        case 'Do': {
          if (unknownClip || marked.some((entry) => entry.hidden)) break;
          const name = operands[0] instanceof PdfName ? operands[0].v : null;
          const object = name ? this.doc.resolve(this.doc.dict(resources?.get('XObject'))?.get(name)) : null;
          if (!(object instanceof PdfStream)) {
            this.skippedForms += 1;
            break;
          }
          const subtype = nameOf(this.doc.resolve(object.dict.get('Subtype')));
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
              const formMatrix = resolveCoordinates(this.doc, object.dict.get('Matrix'), 6);
              const formCtm = isTransformMatrix(formMatrix) ? composeMatrices(ctm, formMatrix) : ctm;
              const bounds = rectangleOf(resolveCoordinates(this.doc, object.dict.get('BBox'), 4));
              const inverse = invertMatrix(formCtm);
              if (!bounds || !inverse) throw new NotDecodable();
              this.run(this.doc.decode(object), this.doc.dict(object.dict.get('Resources')) ?? resources, depth + 1,
                { font, size, leading, ctm: formCtm, characterSpace, wordSpace, horizontalScale, rise, renderMode,
                  clips: [...clips, { bounds, matrix: inverse }], unknownClip, fillAlpha, strokeAlpha, defaultOpacity,
                  replacement: activeReplacement() });
            } catch (error) {
              if (!(error instanceof NotDecodable)) throw error;
              this.skippedForms += 1;
              const actual = activeReplacement();
              if (actual) actual.incomplete = true;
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
            this.inlineUnsupported = true;
            lexer.pos = lexer.end;
          }
          break;
        case 'g':
          whiteFill = operands.length === 1 && operands[0] === 1;
          break;
        case 'rg':
          whiteFill = operands.length === 3 && operands.every((value) => value === 1);
          break;
        case 'k':
          whiteFill = operands.length === 4 && operands.every((value) => value === 0);
          break;
        case 'cs': case 'sc': case 'scn':
          whiteFill = false;
          break;
        case 'gs': {
          defaultOpacity = false;
          const graphicsState = this.doc.dict(this.doc.dict(resources?.get('ExtGState'))?.get(nameOf(operands[0])));
          const fill = this.doc.resolve(graphicsState?.get('ca'));
          const stroke = this.doc.resolve(graphicsState?.get('CA'));
          if (Number.isFinite(fill) && fill >= 0 && fill <= 1) fillAlpha = fill;
          if (Number.isFinite(stroke) && stroke >= 0 && stroke <= 1) strokeAlpha = stroke;
          const fontSetting = this.doc.resolve(graphicsState?.get('Font'));
          if (Array.isArray(fontSetting) && fontSetting.length === 2) {
            const fontSize = this.doc.resolve(fontSetting[1]);
            if (Number.isFinite(fontSize)) {
              font = this.font(fontSetting[0]);
              size = fontSize;
            }
          }
          break;
        }
        case 're':
          if (operands.length === 4 && operands.every(Number.isFinite)) {
            const [x, y, width, height] = operands;
            closePolygon();
            pathStart = pathDirection = null;
            const bounds = rectangleOf([x, y, x + width, y + height]);
            if (!pathDrawn) pathRectangle = bounds;
            else pathRectangle = null;
            if (pathRegions.length < LIMITS.maxDepth) pathRegions.push({ bounds, winding: Math.sign(width * height) });
            else curved = true;
            pathPoint(x, y);
            pathPoint(x + width, y);
            pathPoint(x, y + height);
            pathPoint(x + width, y + height);
            pathStart = pathDirection = null;
          }
          break;
        case 'm': case 'l':
          if (token.v === 'm') {
            closePolygon();
            pathStart = pathDirection = null;
          }
          if (operands.length === 2 && operands.every(Number.isFinite)) {
            pathPoint(...operands);
            if (polygon.length < 6) polygon.push(operands.slice());
            else curved = true;
          }
          pathRectangle = null;
          break;
        case 'h':
          closePolygon();
          break;
        case 'c': case 'v': case 'y':
          curved = true;
          for (let index = 0; index + 1 < operands.length; index += 2) pathPoint(number(index), number(index + 1));
          pathRectangle = null;
          break;
        case 'W': case 'W*':
          clipOnPaint = token.v;
          break;
        case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n': {
          const background = !this.parts.length && !unknownClip && !clipOnPaint && defaultOpacity && whiteFill
            && ['f', 'F', 'f*'].includes(token.v) && pageBackground(pathRectangle, clipMatrix, this.crop)
            && clips.every((clip) => [this.crop[0], this.crop[2]].every((x) => [this.crop[1], this.crop[3]]
              .every((y) => !outsideClip(...clipPoint(x, y, clip), clip))));
          const isFill = ['f', 'F', 'f*', 'B', 'B*', 'b', 'b*'].includes(token.v);
          const isStroke = ['S', 's', 'B', 'B*', 'b', 'b*'].includes(token.v);
          const visibleLayer = !marked.some((entry) => entry.hidden);
          if (pathDrawn && token.v !== 'n' && !background && visibleLayer) this.state.vectorGraphics = true;
          const actual = activeReplacement();
          if (actual && pathBounds && !clipOnPaint && (isFill || isStroke)) {
            const visible = !unknownClip && visibleLayer && ((isFill && pathFill && fillAlpha > 0) || (isStroke && pathStroke && strokeAlpha > 0))
              && clips.every((clip) => (!clip.regions || clip.regions.length === 1)
                && [pathBounds[0], pathBounds[2]].every((x) => [pathBounds[1], pathBounds[3]]
                  .every((y) => !outsideClip(...clipPoint(x, y, clip), clip))));
            if (visible) {
              if (!actual.visible && this.textEnd && !this.textEnd.actual) this.newline();
              this.flushScript();
              actual.visible = true;
              this.textEnd = null;
            } else actual.incomplete = true;
          }
          if (clipOnPaint) {
            const inverse = clipMatrix && invertMatrix(clipMatrix);
            closePolygon();
            if (!curved && inverse && clips.length < LIMITS.maxDepth) {
              clips = [...clips, { regions: pathRegions, matrix: inverse, parity: clipOnPaint === 'W*' }];
            } else {
              this.partial = true;
              unknownClip = true;
            }
          }
          clipOnPaint = null;
          pathDrawn = false;
          pathRectangle = null;
          pathRegions = [];
          polygon = [];
          curved = false;
          pathBounds = null;
          pathStart = pathDirection = null;
          pathStroke = pathFill = false;
          clipMatrix = null;
          break;
        }
        case 'sh':
          if (!marked.some((entry) => entry.hidden)) this.state.vectorGraphics = true;
          break;
        default:
          break;
      }
      operands.length = 0;
    }
    if (marked.some(({ visible }) => visible)) this.partial = true;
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
      resources: doc.dict(node.get('Resources')) ?? inherited.resources,
      media: rectangleOf(resolveCoordinates(doc, node.get('MediaBox'), 4), inherited.media),
      crop: rectangleOf(resolveCoordinates(doc, node.get('CropBox'), 4), inherited.crop)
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
    const unit = doc.resolve(node.get('UserUnit')) ?? 1;
    if (!Number.isFinite(unit) || unit <= 0) throw corrupt();
    const cropInPoints = visible?.map((coordinate) => coordinate * unit);
    if (cropInPoints && !cropInPoints.every(Number.isFinite)) throw corrupt();
    pages.push({ node, resources, crop: cropInPoints, unit });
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
  const state = { images: 0, vectorGraphics: false, fontCache: new Map(), checkpoint, layerVisibility: visibleLayers(doc, catalog) };
  const sections = [];
  // 4I-E4B inceleme dizini: her sayfanın çıkarım durumu (kapsam seçimi ve önizleme; modele gönderilmez).
  const pageStates = [];
  let readablePages = 0;
  let partialPages = 0;
  let uncertainLayers = false;
  let skippedForms = 0;
  const incomplete = new Set();
  const hasExtras = (check) => {
    try {
      return Boolean(check());
    } catch (error) {
      if (!(error instanceof NotDecodable)) throw error;
      return true;
    }
  };
  const seenAttachmentNodes = new Set();
  const hasAttachments = (reference, depth = 0) => {
    if (reference == null) return false;
    const node = doc.dict(reference);
    if (!node || seenAttachmentNodes.has(node) || depth > LIMITS.maxDepth) return true;
    seenAttachmentNodes.add(node);
    if (node.has('Names')) {
      const entries = doc.resolve(node.get('Names'));
      if (!Array.isArray(entries) || entries.length) return true;
    }
    if (!node.has('Kids')) return false;
    const children = doc.resolve(node.get('Kids'));
    return !Array.isArray(children) || children.some((child) => hasAttachments(child, depth + 1));
  };
  const hasAssociatedFiles = (node) => hasExtras(() => {
    if (!node.has('AF')) return false;
    const entries = doc.resolve(node.get('AF'));
    return !Array.isArray(entries) || entries.length > 0;
  });
  let extras = hasAssociatedFiles(catalog) || hasExtras(() => {
    const reference = catalog.get('AcroForm');
    if (reference == null) return false;
    const fields = doc.resolve(doc.dict(reference)?.get('Fields'));
    return !Array.isArray(fields) || fields.length > 0;
  }) || hasExtras(() => hasAttachments(doc.dict(catalog.get('Names'))?.get('EmbeddedFiles')));
  for (const [index, page] of pages.entries()) {
    checkpoint();
    const reader = new PageReader(doc, state, page.crop);
    const imagesBefore = state.images;
    let decoded = false;
    try {
      const contents = doc.resolve(page.node.get('Contents'));
      const streams = Array.isArray(contents) ? contents.map((item) => doc.resolve(item))
        : contents != null ? [contents] : [];
      if (streams.some((item) => !(item instanceof PdfStream))) throw new NotDecodable();
      const data = Buffer.concat(streams.flatMap((stream) => [doc.decode(stream), Buffer.from('\n')]));
      reader.run(data, page.resources, 0, { ctm: [page.unit, 0, 0, page.unit, 0, 0] });
      decoded = true;
    } catch (error) {
      if (error instanceof ReportSourceError || error?.name === 'AbortError') throw error;
      // Çözülemeyen içerik akışı yalnızca o sayfayı okunamaz kılar.
    }
    extras ||= hasAssociatedFiles(page.node) || hasExtras(() => {
      const annotations = doc.resolve(page.node.get('Annots'));
      return Array.isArray(annotations) && annotations.some((item) => {
        const annotation = doc.dict(item);
        const subtype = nameOf(doc.resolve(annotation?.get('Subtype')));
        return subtype && (subtype !== 'Link' || Boolean(actualText(doc.resolve(annotation.get('Contents')), checkpoint)?.trim()) || annotation.has('AP'));
      });
    });
    skippedForms += reader.skippedForms;
    uncertainLayers ||= reader.layerUncertain;
    const text = decoded ? reader.finish(budget) : '';
    if (reader.encodingUnsupported) incomplete.add('SOURCE_PDF_UNSUPPORTED_ENCODING');
    if (reader.clipUnsupported) incomplete.add('SOURCE_PDF_UNSUPPORTED_CLIP');
    if (reader.inlineUnsupported) incomplete.add('SOURCE_PDF_UNSUPPORTED_INLINE_IMAGE');
    const { visible, bad } = textQuality(text);
    if (!visible || !hasRenderableReportText(text) || bad / visible > LIMITS.unreadableRatio) {
      pageStates.push('metinsiz');
      await yieldToEventLoop();
      continue;
    }
    readablePages += 1;
    const partial = Boolean(bad || reader.partial || reader.layerUncertain || reader.skippedForms || (state.images > imagesBefore && /^\p{Nd}+$/u.test(text)));
    if (partial) partialPages += 1;
    pageStates.push(partial ? 'kismi' : 'okundu');
    const pageNumber = index + 1;
    const lines = text.split('\n').filter(hasRenderableReportText).map((lineText) => ({ text: lineText }));
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      const metin = group.map((line) => line.text).join('\n');
      budget.add(metin);
      sections.push({ icerik: 'metin', konum: { tur: 'sayfa', sayfa: [pageNumber, pageNumber] }, metin });
    }
    await yieldToEventLoop();
  }
  if (!sections.length) throw new ReportSourceError(incomplete.values().next().value ?? 'SOURCE_NO_TEXT');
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
    uyarilar: warnings,
    dizin: Object.freeze({ sayfalar: Object.freeze(pageStates) })
  };
}
