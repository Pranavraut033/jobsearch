// Memory between runs: `--name <search>` remembers which jobs a search already showed, so the next run can say what is new.
// Stored in the cache folder (~/.cache/jobsearch/seen-<name>.json). Contains job ids and dates only.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cacheDir, cacheGet, cacheSet, today } from './common.mjs';

const fileFor = (name) => `seen-${String(name).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`;

export function loadSeen(name) {
  return cacheGet(fileFor(name), Infinity) ?? { created: today(), runs: 0, ids: {} };
}

// Marks each job with first_seen and is_new (true when this search never showed it). Does not save.
export function applyState(jobs, seen) {
  for (const j of jobs) {
    const first = seen.ids[j.id];
    j.first_seen = first ?? today();
    j.is_new = !first;
  }
}

// Remember the jobs that were actually shown (not those cut by --limit or a filter).
export function saveSeen(name, seen, shown) {
  for (const j of shown) seen.ids[j.id] ??= today();
  seen.runs += 1;
  seen.last_run = today();
  cacheSet(fileFor(name), seen);
}

export const seenPath = (name) => path.join(cacheDir(), `${fileFor(name)}.json`);

// URLs (one per line, CSV, JSON or any text) to leave out, e.g. jobs already tracked elsewhere.
const normUrl = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch { return String(u).toLowerCase(); }
};
export function loadSkipUrls(file) {
  if (!existsSync(file)) throw new Error(`--skip-urls file not found: ${file}`);
  const text = readFileSync(file, 'utf8');
  return new Set([...text.matchAll(/https?:\/\/[^\s"',;<>)\]]+/g)].map((m) => normUrl(m[0])));
}
// A job is skipped when its link, its employer link (final_url) or any link it is also listed under is in the file.
export const isSkipped = (j, skip) => [j.url, j.final_url, ...String(j.also_on ?? '').match(/https?:\/\/[^\s;]+/g) ?? []].some((u) => u && skip.has(normUrl(u)));
