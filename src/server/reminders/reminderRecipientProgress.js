import 'server-only';
import { createHash } from 'node:crypto';
import { resolveReminderRecipients } from '../../domain/reminders/reminderRecipients.js';

const RAW_PROGRESS = 'delivery1';
const DATED_PROGRESS = 'delivery2';
const NO_ACCEPTANCE_DATE = '0000-00-00';
export const MAX_REMINDER_RECIPIENTS = 325;

export function orderAndFingerprintRecipients(recipients) {
  recipients.sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(recipients.map((email) => email.toLowerCase()))).digest('hex');
}

function unpackStates(value, length) {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== Math.ceil(length / 4) || bytes.toString('base64url') !== value) return null;
  return Array.from({ length }, (_, i) => String((bytes[i >> 2] >> (2 * (i % 4))) & 3));
}

function readDatedProgress(fingerprint, [day, acceptedText, lengthText, packed], recipientCount) {
  const accepted = Number(acceptedText);
  const length = Number(lengthText);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{3}$/.test(acceptedText)
      || !/^\d{3}$/.test(lengthText) || length < 1 || length > MAX_REMINDER_RECIPIENTS) return null;
  const states = unpackStates(packed, length);
  if (!states) return null;
  const acceptedInEnvelope = states.filter((state) => state === '2').length;
  const auditedCount = Number.isInteger(recipientCount) && recipientCount <= MAX_REMINDER_RECIPIENTS ? recipientCount : 0;
  if (accepted > Math.max(acceptedInEnvelope, auditedCount)) return null;
  return { fingerprint, states, daily: { day, accepted } };
}

export function readRecipientProgress(value, recipientCount = 0) {
  if (!value) return null;
  const [version, fingerprint, ...fields] = value.split(':');
  if (!/^[a-f0-9]{64}$/.test(fingerprint || '')) return null;
  if (version === DATED_PROGRESS && fields.length === 4) return readDatedProgress(fingerprint, fields, recipientCount);
  const [raw] = fields;
  if (version !== RAW_PROGRESS || fields.length !== 1 || !/^[0-3]+$/.test(raw)) return null;
  const progress = { fingerprint, states: Array.from(raw), daily: null };
  return progress;
}

export function fullyAcceptedRecipientProgress(progress, recipientCount) {
  return Boolean(progress && recipientCount >= progress.states.length
    && progress.states.every((state) => state === '2'));
}

export function countRemainingReminderRecipients(digest, recipientCount, rows) {
  const progress = readRecipientProgress(digest, recipientCount);
  if (!progress) return null;
  const { recipients } = resolveReminderRecipients(rows);
  if (!recipients.length && fullyAcceptedRecipientProgress(progress, recipientCount)) return 0;
  if (!recipientCount && progress.states.every((state) => state === '0')) return recipients.length;
  if (progress.states.length !== recipients.length || progress.fingerprint !== orderAndFingerprintRecipients(recipients)) return null;
  return progress.states.filter((state) => state === '0').length;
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
