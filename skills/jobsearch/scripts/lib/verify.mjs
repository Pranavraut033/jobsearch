// Is the posting still open? Checked only for the jobs about to be shown.
//  - Employer boards (ats:*): the job was listed on the board when this run read it (cache: at most 1 h old) -> open.
//  - Everything else: one GET of the posting page. 404/410 = closed. 200 with a "no longer available" notice = closed.
//    Anything unclear (timeouts, 403, 5xx, redirect to a search page) = unknown. Nothing is ever dropped here.
import { sleep, today, UA } from './common.mjs';

const CLOSED_TEXT = /(no longer (available|accepting|open)|has (been )?(closed|filled|expired)|position (is )?(closed|filled)|job (is )?(closed|expired|no longer)|nicht mehr (verf[uü]gbar|aktiv|ausgeschrieben)|stelle (wurde )?(bereits )?besetzt|anzeige (ist )?abgelaufen|diese stelle ist (leider )?nicht mehr)/i;

export async function checkUrl(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (res.status === 404 || res.status === 410) return 'closed';
    if (!res.ok) return 'unknown';
    const ctype = res.headers?.get?.('content-type') ?? 'text/html';
    if (!/html/i.test(ctype)) return 'open';
    const html = (await res.text()).slice(0, 400000);
    return CLOSED_TEXT.test(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')) ? 'closed' : 'open';
  } catch { return 'unknown'; }
}

export async function verifyJobs(jobs, { delayMs = 600, fetchFn = fetch } = {}) {
  const counts = { open: 0, closed: 0, unknown: 0 };
  const lastHit = new Map();
  for (const j of jobs) {
    if (String(j.source ?? '').startsWith('ats:')) j.open_status = 'open';
    else {
      let host = '';
      try { host = new URL(j.url).hostname; } catch { /* checked below */ }
      const wait = delayMs - (Date.now() - (lastHit.get(host) ?? 0));
      if (wait > 0) await sleep(wait);
      j.open_status = j.url ? await checkUrl(j.url, fetchFn) : 'unknown';
      lastHit.set(host, Date.now());
    }
    j.verified_at = today();
    counts[j.open_status] += 1;
  }
  return counts;
}
