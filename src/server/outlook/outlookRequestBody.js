import 'server-only';
import { readBoundedJsonBody } from '../http/boundedJsonBody.js';

export const OUTLOOK_BODY_LIMIT = 8192;

export function readOutlookRequestBody(request) {
  return readBoundedJsonBody(request, {
    maxBytes: OUTLOOK_BODY_LIMIT,
    sizeMessage: 'Outlook görev seçimi çok büyük.',
    invalidMessage: 'Geçerli bir görev seçimi gereklidir.'
  });
}
