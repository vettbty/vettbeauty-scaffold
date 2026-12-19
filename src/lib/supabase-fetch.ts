/**
 * fetch() for Supabase, with a time limit and a breaker.
 *
 * WHY. On 2026-12-19 the Supabase project stopped answering: every request
 * waited ~20 s and came back 522. The pages already fall back to the bundled
 * products.json when Supabase fails, but each of ~3,750 pages waited out its
 * own 20 s first, pages passed Next's 60 s export limit, and every production
 * deploy failed from 17:49 UTC on. The live site kept serving the old build, so
 * the day's sale update never appeared.
 *
 * So: give up after FETCH_TIMEOUT_MS, and once a request has failed, fail the
 * rest at once for OPEN_MS rather than queueing thousands more waits. Callers
 * already treat a throw or a non-OK status as "use the bundled JSON".
 */
const FETCH_TIMEOUT_MS = 8_000;
const OPEN_MS = 60_000;
let openUntil = 0;

export async function supabaseFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (Date.now() < openUntil) throw new Error('Supabase unavailable (breaker open)');
  try {
    const res = await fetch(input, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status >= 500) openUntil = Date.now() + OPEN_MS;
    return res;
  } catch (err) {
    openUntil = Date.now() + OPEN_MS;
    throw err;
  }
}
