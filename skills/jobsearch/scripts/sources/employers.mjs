// PRIMARY source: employers' own public job boards (Ashby, Greenhouse, Lever, Recruitee, Workable,
// SmartRecruiters, Personio, Teamtailor, Breezy, Join). The company list is JSON: data/companies.*.json,
// add-company.mjs to add one, discover-companies.mjs / find-boards.mjs to find more boards.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { cacheGet, cacheSet, makeJob, sleep } from '../lib/common.mjs';
import { adapterFor, SUPPORTED } from './ats.mjs';

const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z]/g, '');
const TTL = 60 * 60 * 1000; // boards change slowly; one read per hour is plenty

// A companies option may be a file, a directory of *.json, or a comma list of both.
export function loadCompanies(spec) {
  const files = [];
  for (const part of String(spec).split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!existsSync(part)) throw new Error(`companies file not found: ${part}`);
    if (statSync(part).isDirectory()) files.push(...readdirSync(part).filter((f) => /^companies\..*\.json$/.test(f)).sort().map((f) => path.join(part, f)));
    else files.push(part);
  }
  return files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).companies ?? []);
}

async function readBoard(b, o) {
  const key = `board-${b.ats}-${b.board}${b.region ? `-${b.region}` : ''}`;
  if (!o.noCache) {
    const hit = cacheGet(`${key}-desc`, TTL) ?? (o.withDesc ? null : cacheGet(key, TTL));
    if (hit) return { list: hit.list, cached: true, truncated: hit.truncated };
  }
  const list = await adapterFor(b.ats)({ ...b, withDesc: o.withDesc });
  const truncated = Boolean(list?.truncated);
  if (list !== null) cacheSet(o.withDesc ? `${key}-desc` : key, { list, truncated });
  return { list, cached: false, truncated };
}

export async function fetchEmployers(o) {
  const only = o.atsOnly?.split(',').map(norm).filter(Boolean);
  const seen = new Set();
  const boards = [];
  for (const c of loadCompanies(o.companies)) {
    const ats = norm(c.ats);
    if (!c.board || !adapterFor(ats) || (only && !only.includes(ats))) continue;
    const k = `${ats}:${c.board}:${c.region ?? ''}`;
    if (seen.has(k)) continue; // two entries can share one board
    seen.add(k);
    boards.push({ ...c, ats });
  }
  if (!boards.length) throw new Error(`no companies with a verified board for ${only?.join(',') ?? SUPPORTED.join(',')}`);

  const jobs = [];
  const failed = [];
  let done = 0;
  let fromCache = 0;
  // One polite lane per ATS host: boards of the same vendor are read one at a time, different vendors in parallel.
  const lanes = new Map();
  for (const b of boards) lanes.set(b.ats, [...(lanes.get(b.ats) ?? []), b]);
  await Promise.all([...lanes.values()].map(async (lane) => {
    for (const b of lane) {
      try {
        const { list, cached, truncated } = await readBoard(b, o);
        if (truncated) failed.push(`${b.name} (${b.ats}/${b.board}): only the first ${list.length} jobs were read (page limit)`);
        if (cached) fromCache += 1;
        if (list === null) failed.push(`${b.name} (${b.ats}/${b.board}): board not found`);
        else {
          for (const j of list) {
            jobs.push(makeJob({
              id: `${b.ats}:${b.board}:${j.id}`,
              title: j.title,
              company: b.name,
              company_slug: b.slug ?? null,
              location: j.location,
              country: j.country,
              work_mode: j.work_mode,
              employment_type: j.employment_type,
              department: j.department,
              posted: j.posted,
              url: j.url,
              source: `ats:${b.ats}`,
              _loc: j._loc,
              remote: j.remote,
              ...(j._desc ? { _desc: j._desc } : {}),
            }));
          }
          if (!cached) await sleep(o.atsDelayMs ?? 500);
        }
      } catch (e) {
        failed.push(`${b.name} (${b.ats}/${b.board}): ${e.message}`);
        await sleep(o.atsDelayMs ?? 500);
      }
      done += 1;
      if (done % 50 === 0 || done === boards.length) console.error(`[ats] ${done}/${boards.length} boards, ${jobs.length} jobs read${fromCache ? ` (${fromCache} from cache)` : ''}`);
    }
  }));
  return { jobs, stats: { boards_checked: boards.length, boards_failed: failed.length, boards_from_cache: fromCache }, warnings: failed.slice(0, 10) };
}
