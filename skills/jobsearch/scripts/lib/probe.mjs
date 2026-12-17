// Finding a company's public job board from its name: slug variants + trying each ATS in turn.
// A board counts as found only when the ATS answers for that slug. Vendors that answer 200 for any slug
// (SmartRecruiters, Workable, Join) must also list at least one job. A name match is still a guess: the
// output keeps `open_jobs` so a person can spot a wrong company with the same name.
import { adapterFor } from '../sources/ats.mjs';
import { sleep } from './common.mjs';

const LEGAL = /\b(gmbh|ag|se|ug|kg|ohg|gbr|inc|ltd|llc|limited|co|corp|corporation|plc|bv|nv|sa|sas|srl|ab|as|oy|holding|group|germany|deutschland|berlin|europe)\b/g;

export function slugVariants(name) {
  const base = String(name).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/\(.*?\)/g, ' ');
  const words = (s) => s.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const full = words(base);
  const bare = words(base.replace(LEGAL, ' '));
  const out = [];
  for (const w of [bare, full]) {
    if (!w.length) continue;
    out.push(w.join(''), w.join('-'));
  }
  if (bare.length) out.push(`${bare.join('')}-de`, `${bare.join('')}-germany`, `${bare.join('')}de`);
  return [...new Set(out)].filter((s) => s.length >= 2);
}

// Vendors that answer for any slug: need at least one job to count.
const NEEDS_JOBS = new Set(['smartrecruiters', 'workable', 'join']);
// Rough order of how many German employers use each, so the usual hit comes first.
export const POPULARITY = ['personio', 'greenhouse', 'join', 'lever', 'ashby', 'smartrecruiters', 'recruitee', 'workable', 'teamtailor', 'breezy'];

export async function tryBoard(ats, slug, { delayMs = 500 } = {}) {
  const key = String(ats).toLowerCase().replace(/[^a-z]/g, '');
  const adapter = adapterFor(key);
  if (!adapter) return null;
  try {
    const jobs = await adapter({ board: slug, ats: key, withDesc: false });
    if (jobs === null || jobs === undefined) return null;
    if (NEEDS_JOBS.has(key) && !jobs.length) return null;
    const de = /germany|deutschland|\bde\b|berlin|m[uü]nchen|munich|hamburg|k[oö]ln|cologne|frankfurt|stuttgart|d[uü]sseldorf|leipzig|dresden|hannover|n[uü]rnberg|bremen|dortmund|essen|bonn/i;
    return { ats: key, board: slug, open_jobs: jobs.length, germany_jobs: jobs.filter((j) => de.test(`${j.location ?? ''} ${j._loc ?? ''} ${j.country ?? ''}`)).length };
  } catch { return null; } finally { await sleep(delayMs); }
}

// Try the given ATS list (default: all, by popularity) for each slug variant. First hit wins.
export async function findBoard(name, { atsList = POPULARITY, delayMs = 500, maxSlugs = 6, requireGermany = false, slugs = slugVariants(name).slice(0, maxSlugs) } = {}) {
  for (const ats of atsList) {
    for (const slug of slugs) {
      const hit = await tryBoard(ats, slug, { delayMs });
      if (hit && (!requireGermany || hit.germany_jobs > 0)) return hit; // a board with no German job is probably another company with the same name
    }
  }
  return null;
}
