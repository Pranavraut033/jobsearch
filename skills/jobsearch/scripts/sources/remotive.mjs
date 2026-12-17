// PRIMARY source (remote jobs only): Remotive public API, no key.
// Its README asks for at most ~4 calls a day (blocks above 2 a minute), jobs are delayed 24 h,
// and requires linking back to the Remotive job URL and naming Remotive as the source.
// The public feed is only a small sample of Remotive's jobs; treat it as a bonus, not a full search.
// Do not pass these jobs on to other job sites. We cache every query for 6 hours so repeat runs never call again.
import { cacheGet, cacheSet, makeJob, UA } from '../lib/common.mjs';
import { normType } from './ats.mjs';

const API = 'https://remotive.com/api/remote-jobs';
const TTL = 6 * 60 * 60 * 1000;

export const mapRemotive = (j) => makeJob({
  id: `remotive:${j.id}`,
  title: j.title,
  company: j.company_name,
  location: j.candidate_required_location ?? null,
  work_mode: 'remote',
  employment_type: normType(j.job_type),
  department: j.category ?? null,
  salary: j.salary || null,
  posted: j.publication_date ? new Date(`${j.publication_date.replace(/Z$/, '')}Z`).toISOString() : null,
  url: j.url,
  source: 'remotive',
  _loc: j.candidate_required_location ?? '',
  _text: `${j.title ?? ''} ${j.category ?? ''}`,
  remote: true,
  _desc: j.description ?? null,
});

export async function fetchRemotive(o) {
  // Checked 2026-12-17: the public endpoint ignores `search` and `category` and returns the same small
  // sample (12 jobs), so we never send them: one cached call serves every query, and --q is applied locally.
  const u = new URL(API);
  const name = `remotive-${Buffer.from(u.search).toString('hex').slice(0, 40) || 'all'}`;
  let body = o.noCache ? null : cacheGet(name, TTL);
  if (!body) {
    console.error(`[remotive] GET ${u.pathname}${u.search}`);
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) throw new Error('Remotive blocked the request (HTTP 429): its limit is about 4 calls a day.');
    if (!res.ok) throw new Error(`Remotive HTTP ${res.status}`);
    body = await res.json();
    cacheSet(name, body);
  } else console.error('[remotive] using cached response (max one call per 6 h per query)');
  return { jobs: (body.jobs ?? []).map(mapRemotive), stats: {}, warnings: [] };
}
