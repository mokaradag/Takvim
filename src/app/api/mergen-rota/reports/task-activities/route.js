import { queryTaskActivities } from '../../../../../server/reports/taskActivityReport.js';
import { safeErrorResponse } from '../../../../../server/errors.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request) {
  try {
    const input = Object.fromEntries(new URL(request.url).searchParams);
    const data = await queryTaskActivities(input, { signal: request.signal });
    return Response.json(data, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (request.signal?.aborted && (error === request.signal.reason || error?.code === 'ECANCEL')) {
      return new Response(null, { status: 499, headers: { 'cache-control': 'no-store' } });
    }
    return safeErrorResponse(error);
  }
}
