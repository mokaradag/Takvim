import { SPEECH_INPUT, SPEECH_MAX_BYTES } from '../../../../../../domain/ai/speechInput.js';
import { transcribeSpeech } from '../../../../../../server/ai/assistant/speechTranscription.js';
import { aiErrorResponse, aiJson, assertSameOriginAiRequest, readBinaryBody } from '../../../../../../server/ai/aiRouteSupport.js';
import { withRouteObservability } from '../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Sesle yazma: gövdedeki tek WAV kaydını metne çevirir. Yalnızca aynı kaynaktan kabul edilir. Gövde, oturum
 * doğrulandıktan sonra ve sınırlı okunur. Yanıt yalnızca metindir; istemci bağlantıyı keserse çeviri iptal edilir.
 */
export const POST = withRouteObservability('ai.api.assistant.transcription', async (request) => {
  try {
    assertSameOriginAiRequest(request);
    const text = await transcribeSpeech({
      readBody: (signal) => readBinaryBody(request, { mediaType: SPEECH_INPUT.mediaType, maxBytes: SPEECH_MAX_BYTES, signal }),
      signal: request.signal
    });
    return aiJson({ text });
  } catch (error) {
    return aiErrorResponse(error);
  }
});
