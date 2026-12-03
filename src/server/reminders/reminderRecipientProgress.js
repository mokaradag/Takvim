import 'server-only';
import { createHash } from 'node:crypto';

const RAW_PROGRESS = 'delivery1';
const DATED_PROGRESS = 'delivery2';
const NO_ACCEPTANCE_DATE = '0000-00-00';

export function orderAndFingerprintRecipients(recipients) {
  recipients.sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(recipients.map((email) => email.toLowerCase()))).digest('hex');
}

function unpackStates(value, length) {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== Math.ceil(length / 4) || bytes.toString('base64url') !== value) return null;
  return Array.from({ length }, (_, i) => String((bytes[i >> 2] >> (2 * (i % 4))) & 3));
}

function readDatedProgress(fingerprint, [day, acceptedText, lengthText, packed]) {
  const accepted = Number(acceptedText);
  const length = Number(lengthText);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{3}$/.test(acceptedText)
      || !/^\d{3}$/.test(lengthText) || length < 1 || length > 325 || accepted > length) return null;
  const states = unpackStates(packed, length);
  if (!states || accepted > states.filter((state) => state === '2').length) return null;
  return { fingerprint, states, daily: { day, accepted } };
}

export function readRecipientProgress(value) {
  if (!value) return null;
  const [version, fingerprint, ...fields] = value.split(':');
  if (!/^[a-f0-9]{64}$/.test(fingerprint || '')) return null;
  if (version === DATED_PROGRESS && fields.length === 4) return readDatedProgress(fingerprint, fields);
  const [raw] = fields;
  if (version !== RAW_PROGRESS || fields.length !== 1 || !/^[0-3]+$/.test(raw)) return null;
  const progress = { fingerprint, states: Array.from(raw), daily: null };
  return progress;
}

export function writeRecipientProgress(fingerprint, states, daily) {
  if (!daily) return [RAW_PROGRESS, fingerprint, states.join('')].join(':');
  // Durumları ikişer bit olarak sakla. Tarih bilgisi mevcut 400 karakterlik
  // alanı veya önceki alıcı sınırını büyütmez.
  const bytes = Buffer.alloc(Math.ceil(states.length / 4));
  for (const [i, state] of states.entries()) bytes[i >> 2] |= Number(state) << (2 * (i % 4));
  return [
    DATED_PROGRESS, fingerprint, daily.day || NO_ACCEPTANCE_DATE,
    String(daily.accepted).padStart(3, '0'), String(states.length).padStart(3, '0'), bytes.toString('base64url')
  ].join(':');
}
