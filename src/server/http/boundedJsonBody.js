import 'server-only';
import { ServerPersistenceError } from '../errors.js';

export async function readBoundedJsonBody(request, { maxBytes, sizeMessage, invalidMessage, signal }) {
  signal?.throwIfAborted();
  const tooLarge = () => new ServerPersistenceError('MUTATION_FAILED', sizeMessage, { status: 413 });
  if (Number(request.headers?.get?.('content-length')) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  // Gövdesiz istek isteğe bağlı veri taşır. Boş JSON akışı geçersizdir.
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks, total)));
  } catch {
    throw new ServerPersistenceError('MUTATION_FAILED', invalidMessage, { status: 400 });
  }
}
