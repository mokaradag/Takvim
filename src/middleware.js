import { NextResponse } from 'next/server.js';
import { RUNTIME_FEATURES_COOKIE, STUDIO_FEATURE_COOKIE } from './lib/runtimeFeatures.js';
import { PUBLIC_BASE_PATH } from './lib/publicPath.js';

export function middleware(request) {
  const response = NextResponse.next();
  const pathname = request.nextUrl.pathname;
  if (pathname !== '/' && pathname !== PUBLIC_BASE_PATH && pathname !== `${PUBLIC_BASE_PATH}/`) return response;
  const enabled = /^(1|true|yes|evet)$/i.test(String(process.env.MERGEN_ROTA_AI_ENABLED || '').trim());
  const studioEnabled = enabled && /^(1|true|yes|evet)$/i.test(String(process.env.MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED || '').trim());
  const cookieOptions = {
    path: '/', sameSite: 'lax', secure: request.nextUrl.protocol === 'https:'
  };
  response.cookies.set(RUNTIME_FEATURES_COOKIE, enabled ? 'enabled' : 'disabled', cookieOptions);
  response.cookies.set(STUDIO_FEATURE_COOKIE, studioEnabled ? 'enabled' : 'disabled', cookieOptions);
  return response;
}

export const config = { matcher: ['/((?!api|_next|auth|.*\\..*).*)'] };
