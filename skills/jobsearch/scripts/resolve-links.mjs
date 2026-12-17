#!/usr/bin/env node
// Find the final posting page (the employer's own page or its ATS) for jobs found on a job board.
// No API keys: the script does what it can offline, and the agent's own web search does the rest.
//
//   Step 1  (this script)   board match: if the employer has a verified board in companies.json,
//                           read that board and match the job by the id at the end of the posting URL
//                           (when it has one), else by identical title. Writes <in>-resolved.json/.csv plus
//                           <in>-todo.json listing the jobs still unresolved with suggested queries.
//   Step 2  (the agent)     searches the web for each todo job (see SKILL.md), writes found.json:
//                           [{ "id": "...", "final_url": "https://..." }]
//   Step 3  (this script)   --merge found.json  adds those links, classifying each URL.
//
// Jobs are never dropped. Added columns: final_url, final_kind, match, candidates.
//
// usage:
//   node resolve-links.mjs --in out/jobs-....json [--companies companies.json]
//   node resolve-links.mjs --in out/jobs-....json --merge found.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor } from './sources/ats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- text helpers ----------
const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const TITLE_NOISE = new Set(['m', 'f', 'd', 'w', 'x', 'gn', 'mwd', 'wmd', 'fmd', 'fmx', 'all', 'genders', 'und', 'and', 'the', 'for', 'der', 'die', 'das', 'at', 'in', 'of', 'to', 'with']);
const COMPANY_NOISE = new Set(['gmbh', 'ag', 'se', 'kg', 'ug', 'mbh', 'co', 'inc', 'ltd', 'llc', 'bv', 'sa', 'sarl', 'international', 'germany', 'deutschland', 'group', 'the', 'and', 'jobs']);
export const titleTokens = (t) => words(t).filter((w) => !TITLE_NOISE.has(w) && w.length > 1);
export const companyTokens = (n) => words(n).filter((w) => !COMPANY_NOISE.has(w) && w.length > 2);

// ---------- URL classes ----------
const ATS_HOSTS = ['greenhouse.io', 'lever.co', 'ashbyhq.com', 'personio.de', 'personio.com', 'recruitee.com', 'workable.com', 'smartrecruiters.com', 'join.com', 'teamtailor.com', 'myworkdayjobs.com', 'breezy.hr', 'bamboohr.com', 'rippling.com', 'jobvite.com', 'icims.com', 'successfactors.com', 'softgarden.io', 'workday.com'];
const PROVIDER_HOSTS = ['indeed.', 'linkedin.', 'stepstone.', 'xing.', 'glassdoor.', 'monster.', 'jobijoba.', 'jooble.', 'adzuna.', 'careerjet.', 'talent.com', 'dreamworkhq.', 'jaabz.', 'freehire.', 'jobspree.', 'haystackapp.', 'eurojobs.ai', 'welcometothejungle.', 'wellfound.', 'kununu.', 'joblift.', 'jobrapido.', 'meinestadt.', 'arbeitsagentur.', 'germantechjobs.', 'berlinstartupjobs.', 'builtin.', 'ziprecruiter.', 'jobted.', 'trovit.', 'whatjobs.', 'learn4good.', 'jobsora.', 'simplyhired.', 'lensa.'];
const hostIs = (host, list) => list.some((h) => host === h || host.endsWith(`.${h}`) || (h.endsWith('.') && host.includes(h)));

// 'company-ats' (employer's applicant system), 'company-site' (employer's own domain),
// 'provider' (job board / aggregator), or 'other'.
export function classifyUrl(url, company) {
  let u;
  try { u = new URL(url); } catch { return 'other'; }
  const host = fold(u.hostname).replace(/^www\./, '');
  if (hostIs(host, ATS_HOSTS)) return 'company-ats';
  if (hostIs(host, PROVIDER_HOSTS)) return 'provider';
  const flat = host.replace(/[^a-z0-9]/g, '');
  return companyTokens(company).some((c) => flat.includes(c)) ? 'company-site' : 'other';
}

// ---------- board match ----------
const lastSeg = (u) => String(u ?? '').split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop().toLowerCase();
const slugTail = (u) => (String(u ?? '').match(/-([0-9a-z]{4,})$/i)?.[1] ?? '').toLowerCase().replace(/^(?!.*\d).*$/, ''); // must contain a digit (an id, not a city)
const normTitle = (t) => titleTokens(t).join(' ');

export function matchOnBoard(job, boardJobs) {
  const tail = slugTail(job.url);
  if (tail) {
    const byId = boardJobs.find((b) => lastSeg(b.url) === tail || String(b.id).toLowerCase() === tail);
    if (byId) return { job: byId, how: 'id' };
  }
  const t = normTitle(job.title);
  const same = boardJobs.filter((b) => normTitle(b.title) === t);
  if (same.length === 1) return { job: same[0], how: 'title' };
  return null;
}

// Searches the agent should run for one job, best first.
export const suggestedQueries = (job) => {
  const city = String(job.location ?? '').split(',')[0].trim();
  return [
    `"${job.title}" "${job.company}" ${city}`.trim(),
    `${job.company} careers ${job.title}`,
    `site:${fold(job.company).replace(/[^a-z0-9]/g, '')}.jobs.personio.de OR site:job-boards.greenhouse.io OR site:jobs.ashbyhq.com OR site:jobs.lever.co "${job.title}"`,
  ];
};

// ---------- io ----------
const csvCell = (x) => (x == null ? '' : /[",\n\r]/.test(String(x)) ? `"${String(x).replaceAll('"', '""')}"` : String(x));
function writeOut(base, meta, jobs) {
  writeFileSync(`${base}.json`, `${JSON.stringify({ meta, jobs }, null, 2)}\n`);
  const cols = [...new Set(jobs.flatMap((j) => Object.keys(j)))];
  writeFileSync(`${base}.csv`, `${[cols.join(','), ...jobs.map((j) => cols.map((c) => csvCell(j[c])).join(','))].join('\n')}\n`);
}
const ensureCols = (j) => { j.final_url ??= null; j.final_kind ??= null; j.match ??= null; j.candidates ??= null; };

async function main() {
  const { values: v } = parseArgs({
    options: {
      in: { type: 'string' },
      companies: { type: 'string', default: path.join(HERE, '..', 'data', 'companies.berlin.json') },
      merge: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
  if (v.help || !v.in) {
    console.log('usage:\n  node resolve-links.mjs --in out/jobs-....json [--companies companies.json]\n  node resolve-links.mjs --in out/jobs-....json --merge found.json');
    process.exit(v.help ? 0 : 1);
  }
  if (!existsSync(v.in)) die(`not found: ${v.in}`);
  const input = JSON.parse(readFileSync(v.in, 'utf8'));
  const jobs = input.jobs ?? input;
  const base = v.out ?? v.in.replace(/(-resolved)?\.json$/, '-resolved');

  // ---- merge mode ----
  if (v.merge) {
    if (!existsSync(v.merge)) die(`not found: ${v.merge}`);
    const found = JSON.parse(readFileSync(v.merge, 'utf8'));
    const byId = new Map(jobs.map((j) => [String(j.id), j]));
    let added = 0;
    const unknown = [];
    for (const f of found) {
      const j = byId.get(String(f.id));
      if (!j) { unknown.push(f.id); continue; }
      if (!f.final_url || !/^https?:\/\//.test(f.final_url)) continue;
      ensureCols(j);
      j.final_url = f.final_url;
      j.final_kind = classifyUrl(f.final_url, j.company);
      j.match = 'agent-search';
      j.candidates = Array.isArray(f.candidates) ? f.candidates.join(' ; ') : (f.candidates ?? null);
      added += 1;
    }
    const meta = { ...(input.meta ?? {}), merged: { at: new Date().toISOString().slice(0, 10), added, unknown_ids: unknown } };
    writeOut(base, meta, jobs);
    console.log(`merged ${added} links${unknown.length ? `, ${unknown.length} ids not found: ${unknown.slice(0, 5).join(', ')}` : ''}`);
    console.log(`${base}.json\n${base}.csv`);
    return;
  }

  // ---- board-match mode ----
  const boardsBySlug = new Map();
  const nameKey = (n) => companyTokens(n).join(' ');
  if (existsSync(v.companies)) {
    for (const c of JSON.parse(readFileSync(v.companies, 'utf8')).companies) {
      if (!c.board || !adapterFor(c.ats)) continue;
      if (c.slug) boardsBySlug.set(c.slug, c);
      if (nameKey(c.name)) boardsBySlug.set(`name:${nameKey(c.name)}`, c);
    }
  } else console.error(`[resolve] ${v.companies} not found: board matching skipped.`);
  const boardCache = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stats = { already_direct: 0, matched_on_board: 0, todo: 0 };
  const todo = [];

  for (const job of jobs) {
    ensureCols(job);
    if (String(job.source ?? '').startsWith('ats:')) { // already the employer's own page
      job.final_url = job.url; job.final_kind = 'company-ats'; job.match = 'ats-mode';
      stats.already_direct += 1;
      continue;
    }
    const b = (job.company_slug && boardsBySlug.get(job.company_slug)) || boardsBySlug.get(`name:${nameKey(job.company)}`);
    if (b) {
      const k = `${b.ats}:${b.board}`;
      if (!boardCache.has(k)) {
        try { boardCache.set(k, (await adapterFor(b.ats)(b)) ?? []); } catch { boardCache.set(k, []); }
        await sleep(500);
      }
      const m = matchOnBoard(job, boardCache.get(k));
      if (m) {
        job.final_url = m.job.url; job.final_kind = 'company-ats'; job.match = `board-${m.how}`;
        stats.matched_on_board += 1;
        continue;
      }
    }
    stats.todo += 1;
    todo.push({ id: job.id, title: job.title, company: job.company, location: job.location, eurojobs_url: job.url, queries: suggestedQueries(job) });
  }

  const meta = { ...(input.meta ?? {}), resolved: { at: new Date().toISOString().slice(0, 10), ...stats, note: 'Confirm each page is still open before applying.' } };
  writeOut(base, meta, jobs);
  writeFileSync(`${base}-todo.json`, `${JSON.stringify(todo, null, 2)}\n`);
  console.log(`${jobs.length} jobs: ${stats.already_direct} already direct, ${stats.matched_on_board} matched on employer board, ${stats.todo} left for web search`);
  console.log(`${base}.json\n${base}.csv\n${base}-todo.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
