// PRIMARY source: Arbeitnow job board (Germany-focused), free public API, no key.
// Terms (from the API's own response): free public API, don't abuse it, link back to arbeitnow.com.
// Jobs are listed newest first, 100-300 per page. No server-side filters, so filtering is local.
import { cacheGet, cacheSet, makeJob, sleep, UA } from '../lib/common.mjs';
import { normType } from './ats.mjs';

const API = 'https://www.arbeitnow.com/api/job-board-api';
const TTL = 60 * 60 * 1000; // the site refreshes hourly

export const mapArbeitnow = (j) => {
  const tags = Array.isArray(j.tags) ? j.tags : [];
  const types = Array.isArray(j.job_types) ? j.job_types : [];
  return makeJob({
    id: `arbeitnow:${j.slug}`,
    title: j.title,
    company: j.company_name,
    location: j.location ?? null,
    work_mode: j.remote ? 'remote' : null,
    employment_type: normType(...types),
    department: tags.join(', ') || null,
    posted: j.created_at ? new Date(Number(j.created_at) * 1000).toISOString() : null,
    url: j.url,
    source: 'arbeitnow',
    // The slug ends with the city even when `location` says "Remote".
    _loc: [j.location, String(j.slug ?? '').replace(/-/g, ' ')].filter(Boolean).join(' | '),
    _text: `${j.title ?? ''} ${tags.join(' ')}`,
    remote: Boolean(j.remote),
    _desc: j.description ?? null,
  });
};

export async function fetchArbeitnow(o) {
  const maxPages = Math.max(1, Number.parseInt(o.arbeitnowPages ?? '5', 10));
  const cutoff = o.sinceDays ? Date.now() - o.sinceDays * 86400000 : null;
  const jobs = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const name = `arbeitnow-p${page}`;
    let body = o.noCache ? null : cacheGet(name, TTL);
    if (!body) {
      console.error(`[arbeitnow] GET ${API}?page=${page}`);
      const res = await fetch(`${API}?page=${page}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (res.status === 429) throw new Error('Arbeitnow rate limit (HTTP 429). Try again later.');
      if (!res.ok) throw new Error(`Arbeitnow HTTP ${res.status}`);
      body = await res.json();
      cacheSet(name, body);
      await sleep(2000);
    }
    const batch = (body.data ?? []).map(mapArbeitnow);
    jobs.push(...batch);
    const oldest = Math.min(...batch.map((j) => Date.parse(j.posted) || Infinity));
    if (!batch.length || !body.links?.next || (cutoff && oldest < cutoff)) break;
  }
  return { jobs, stats: { pages_read: Math.min(maxPages, Math.ceil(jobs.length / 100) || 1) }, warnings: [] };
}
