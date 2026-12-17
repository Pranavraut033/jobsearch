// PRIMARY source: employers' own public job boards (Ashby, Greenhouse, Lever, Recruitee, Workable,
// SmartRecruiters, Personio). The company list is a JSON file: see data/companies.berlin.json,
// add-company.mjs to add one, seed-from-eurojobs.mjs to bulk-discover.
import { existsSync, readFileSync } from 'node:fs';
import { makeJob, sleep } from '../lib/common.mjs';
import { adapterFor, SUPPORTED } from './ats.mjs';

const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z]/g, '');

export async function fetchEmployers(o) {
  if (!existsSync(o.companies)) throw new Error(`companies file not found: ${o.companies}`);
  const only = o.atsOnly?.split(',').map(norm).filter(Boolean);
  const seen = new Set();
  const boards = [];
  for (const c of JSON.parse(readFileSync(o.companies, 'utf8')).companies) {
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
  for (const [i, b] of boards.entries()) {
    try {
      const list = await adapterFor(b.ats)({ ...b, withDesc: o.withDesc });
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
      }
    } catch (e) {
      failed.push(`${b.name} (${b.ats}/${b.board}): ${e.message}`);
    }
    if ((i + 1) % 25 === 0 || i + 1 === boards.length) console.error(`[ats] ${i + 1}/${boards.length} boards, ${jobs.length} jobs read`);
    if (i + 1 < boards.length) await sleep(o.atsDelayMs ?? 500);
  }
  return { jobs, stats: { boards_checked: boards.length, boards_failed: failed.length }, warnings: failed.slice(0, 10) };
}
