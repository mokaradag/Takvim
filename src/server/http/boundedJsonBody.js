import 'server-only';
import { ServerPersistenceError } from '../errors.js';

export async function readBoundedJsonBody(request, { maxBytes, sizeMessage, invalidMessage }) {
  const tooLarge = () => new ServerPersistenceError('MUTATION_FAILED', sizeMessage, { status: 413 });
  if (Number(request.headers?.get?.('content-length')) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  // Gövdesiz istek isteğe bağlı veri taşır. Boş JSON akışı geçersizdir.
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  } catch {
    throw new ServerPersistenceError('MUTATION_FAILED', invalidMessage, { status: 400 });
  }
}
