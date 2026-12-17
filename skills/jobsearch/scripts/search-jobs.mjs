#!/usr/bin/env node
// Search job postings across sources and write one de-duplicated JSON + CSV.
//
//   PRIMARY    ats        employers' own public boards (Ashby, Greenhouse, Lever, Recruitee, Workable,
//                         SmartRecruiters, Personio, Teamtailor, Breezy, Join) from companies files
//              arbeitnow  Arbeitnow job board (Germany), free public API
//              remotive   Remotive (remote jobs only), free public API, cached 6 h
//   SECONDARY  eurojobs   eurojobs.ai via the Lightpanda browser or its API (opt-in)
//
// No API keys. Nothing is dropped because of a guess about fit: only your flags filter, and jobs whose
// country / type / date is unknown are kept. Duplicates across sources are merged, keeping the most
// authoritative source (employer board first) and listing the others in `also_on`.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyFilters, dedupe, DETAIL_FIELDS, FIELDS, LANG_FIELDS, RESOLVE_FIELDS, SINCE_DAYS, STATE_FIELDS, today, VERIFY_FIELDS, writeOutputs } from './lib/common.mjs';
import { writeDigest } from './lib/digest.mjs';
import { enrichJob, loadMissingDescriptions } from './lib/enrich.mjs';
import { CEFR, FIT_ORDER } from './lib/language.mjs';
import { resolveOnBoards } from './lib/resolve.mjs';
import { applyState, isSkipped, loadSeen, loadSkipUrls, saveSeen, seenPath } from './lib/state.mjs';
import { verifyJobs } from './lib/verify.mjs';
import { fetchArbeitnow } from './sources/arbeitnow.mjs';
import { SUPPORTED } from './sources/ats.mjs';
import { fetchEmployers, loadCompanies } from './sources/employers.mjs';
import { fetchEurojobs } from './sources/eurojobs.mjs';
import { fetchRemotive } from './sources/remotive.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = { ats: 'employer boards', arbeitnow: 'Arbeitnow', remotive: 'Remotive', eurojobs: 'eurojobs.ai' };
const ATTRIBUTION = {
  arbeitnow: 'Arbeitnow (https://www.arbeitnow.com): link back when you republish.',
  remotive: 'Remotive (https://remotive.com): jobs delayed 24 h; link to the Remotive URL, do not pass them to other job sites.',
  eurojobs: 'eurojobs.ai (https://eurojobs.ai): link back when you republish.',
};

const HELP = `Usage: node search-jobs.mjs [options]

Search (applied to every source; unknown country/type/date is KEPT)
  --q <query>           title / department / tags. Words = AND, | = OR, "quoted" = whole phrase.
                        e.g. --q "social media|growth marketing|community manager"
  --exclude <query>     same syntax; drop jobs whose TITLE matches (with --in text: or the text), e.g. --exclude "intern|werkstudent"
  --expand              also match equivalents (EN+DE, data/synonyms.json); prints what it used
  --in <title|text>     where --q looks (default title; text = also the description)
  --level <list>        junior,mid,senior,lead,head,director,vp,c_level,intern,working_student (unknown is kept)
  --location <city>     matches any office/location text; "remote" = remote roles
  --country <CC>        country code (de, nl, ...)
  --remote              remote roles only (also adds the Remotive source)
  --type <t>            full_time | part_time | contract | internship | working_student | apprenticeship | freelance
  --since <24h|3d|7d|30d>  posted within window
  --limit <n>           max jobs written (default 200)

Sources
  --source <list>       comma list of: ${Object.keys(SOURCES).join(', ')}
                        default: ats,arbeitnow  (+ remotive with --remote). eurojobs is secondary: opt-in.
  --companies <file>    employer list for ats: a file, a folder of companies.*.json, or a comma list (default: bundled data/)
  --ats-only <list>     e.g. ashby,personio  (supported: ${SUPPORTED.join(', ')})
  --ats-delay <sec>     seconds between boards (default 0.5)
  --arbeitnow-pages <n> pages of up to 300 jobs to read (default 5; 40 with --since, which stops once a page is older than the window.
                        The feed is only roughly newest-first: use 40 to read everything, about 8000 jobs)
  --no-cache            ignore the local cache (Remotive allows ~4 calls a day: use sparingly)

Details (adds columns from the posting text; reads descriptions)
  --summary             summary, work_auth_note, years_required, visa_sponsorship (yes/no/requires_existing/unknown)

Language (labels every job, never hides one unless you ask with --language-fit)
  --my-german <A1..C2>  your German level. Reads each posting's text and adds columns:
                        language_fit = fits | stretch | check | no, german_need, german_level, other_languages,
                        posting_language, language_evidence. Sorted fits first. Costs extra requests
                        (Greenhouse/Workable boards send full text, SmartRecruiters one request per job).
  --language-fit <list> keep only these labels, e.g. fits,stretch,check  (check = the ad does not say, so it is kept)

Checks, memory, links
  --verify              check each listed job is still open (adds open_status, verified_at; employer boards
                        count as open when read in this run). Nothing is dropped unless --hide-closed.
  --hide-closed         with --verify: leave out jobs found closed
  --name <search>       remember this search: adds first_seen / is_new (stored in ~/.cache/jobsearch)
  --only-new            with --name: only jobs this search has not shown before
  --skip-urls <file>    leave out jobs whose URL appears in this file (text, CSV or JSON; e.g. jobs you already track)
  --resolve             for job-board rows, find the employer's own posting on a known board (final_url, final_kind, match)

eurojobs only
  --eurojobs-mode <browser|api>   browser = Lightpanda, first 50 results. api = more, 1 request / 15 s
  --english --visa --salary --relocation --role <r> --level <l> --skill <s>
  --lightpanda <path> --port <n> --delay <sec>

Output
  --format <list>       json, csv, md, html, pdf (default json,csv). md/html/pdf = readable digest grouped by
                        language fit or source. pdf needs Chrome, Chromium or Edge (CHROME_PATH to point at one).
  --out <dir>           output folder (default ./out in the current directory)
  -h, --help
`;

const { values: v } = parseArgs({
  options: {
    q: { type: 'string' }, location: { type: 'string' }, country: { type: 'string' }, remote: { type: 'boolean' },
    type: { type: 'string' }, since: { type: 'string' }, limit: { type: 'string' },
    source: { type: 'string' }, companies: { type: 'string', default: path.join(HERE, '..', 'data') },
    'ats-only': { type: 'string' }, 'ats-delay': { type: 'string', default: '0.5' },
    'arbeitnow-pages': { type: 'string' }, 'no-cache': { type: 'boolean' },
    'eurojobs-mode': { type: 'string' }, english: { type: 'boolean' }, visa: { type: 'boolean' }, salary: { type: 'boolean' },
    relocation: { type: 'boolean' }, role: { type: 'string' }, level: { type: 'string' }, skill: { type: 'string', multiple: true },
    exclude: { type: 'string' }, expand: { type: 'boolean' }, in: { type: 'string' }, summary: { type: 'boolean' },
    verify: { type: 'boolean' }, 'hide-closed': { type: 'boolean' }, name: { type: 'string' }, 'only-new': { type: 'boolean' }, 'skip-urls': { type: 'string' }, resolve: { type: 'boolean' }, format: { type: 'string' },
    'my-german': { type: 'string' }, 'language-fit': { type: 'string' },
    lightpanda: { type: 'string' }, port: { type: 'string', default: '9222' }, delay: { type: 'string', default: '15' },
    out: { type: 'string', default: path.join(process.cwd(), 'out') },
    help: { type: 'boolean', short: 'h' },
  },
});
const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
if (v.help) { console.log(HELP); process.exit(0); }

const limit = v.limit ? Number.parseInt(v.limit, 10) : 200;
if (!Number.isInteger(limit) || limit < 1) die('--limit must be a positive integer');
if (v.since && !SINCE_DAYS[v.since]) die('--since must be one of 24h, 3d, 7d, 30d');
const chosen = (v.source ? v.source.split(',') : ['ats', 'arbeitnow', ...(v.remote ? ['remotive'] : [])]).map((s) => s.trim().toLowerCase()).filter(Boolean);
const bad = chosen.filter((s) => !SOURCES[s]);
if (bad.length) die(`unknown source: ${bad.join(', ')} (choose from ${Object.keys(SOURCES).join(', ')})`);
const eurojobsOnly = ['english', 'visa', 'salary', 'relocation', 'role', 'level'].filter((k) => v[k]);
if (v.skill?.length) eurojobsOnly.push('skill');
if (eurojobsOnly.length && !chosen.includes('eurojobs')) die(`--${eurojobsOnly.join(', --')} only works with --source eurojobs`);

const myGerman = v['my-german']?.toUpperCase();
if (v['my-german'] && !CEFR.includes(myGerman)) die(`--my-german must be one of ${CEFR.join(', ')}`);
const fitKeep = v['language-fit']?.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
if (fitKeep && !myGerman) die('--language-fit needs --my-german');
if (fitKeep?.some((f) => !(f in FIT_ORDER))) die(`--language-fit labels: ${Object.keys(FIT_ORDER).join(', ')}`);

if (v.in && !['title', 'text'].includes(v.in)) die('--in must be title or text');
if (v['only-new'] && !v.name) die('--only-new needs --name <search>');
if (v['hide-closed'] && !v.verify) die('--hide-closed needs --verify');
const formats = (v.format ?? 'json,csv').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const badFmt = formats.filter((f) => !['json', 'csv', 'md', 'html', 'pdf'].includes(f));
if (badFmt.length || !formats.length) die('--format: choose from json, csv, md, html, pdf');
let skipUrls = null;
try { skipUrls = v['skip-urls'] ? loadSkipUrls(v['skip-urls']) : null; } catch (e) { die(e.message); }
const needText = Boolean(myGerman || v.summary || v.in === 'text');
const base = { q: v.q, exclude: v.exclude, expand: v.expand, in: v.in, level: v.level, location: v.location, country: v.country, remote: v.remote, type: v.type, since: v.since };
if (v.expand && v.q) {
  const { compileQuery } = await import('./lib/query.mjs');
  console.error(`[query] with --expand: ${compileQuery(v.q, { expand: true }).terms.join(' | ')}`);
}
const RUN = {
  ats: () => fetchEmployers({ withDesc: needText, noCache: v['no-cache'], companies: v.companies, atsOnly: v['ats-only'], atsDelayMs: Number.parseFloat(v['ats-delay']) * 1000 }),
  arbeitnow: () => fetchArbeitnow({ arbeitnowPages: v['arbeitnow-pages'] ?? (v.since ? '40' : '5'), sinceDays: SINCE_DAYS[v.since], noCache: v['no-cache'] }),
  remotive: () => fetchRemotive({ q: v.q, noCache: v['no-cache'] }),
  eurojobs: () => fetchEurojobs({
    ...base, limit, mode: v['eurojobs-mode'], english: v.english, visa: v.visa, salary: v.salary, relocation: v.relocation,
    role: v.role, level: v.level, skill: v.skill, lightpanda: v.lightpanda, port: v.port, delay: v.delay,
  }),
};

const all = [];
const perSource = {};
const warnings = [];
const failures = [];
const unknownTotal = { country: 0, type: 0, posted: 0, level: 0 };
for (const s of chosen) {
  try {
    const { jobs, stats, warnings: w } = await RUN[s]();
    const { kept, unknown } = applyFilters(jobs, base);
    for (const k of Object.keys(unknownTotal)) unknownTotal[k] += unknown[k];
    perSource[s] = { read: jobs.length, matched: kept.length, ...stats };
    warnings.push(...(w ?? []));
    all.push(...kept);
  } catch (e) {
    failures.push(`${s}: ${e.message}`);
    console.error(`[${s}] failed: ${e.message}`);
  }
}
if (failures.length === chosen.length) die(`every source failed:\n  ${failures.join('\n  ')}`);

let unique = dedupe(all).sort((a, b) => (Date.parse(b.posted) || 0) - (Date.parse(a.posted) || 0));
let fitCounts = null;
if (needText) {
  await loadMissingDescriptions(unique, warnings);
  const details = Boolean(v.summary || myGerman);
  if (myGerman) fitCounts = { fits: 0, stretch: 0, check: 0, no: 0 };
  for (const j of unique) {
    enrichJob(j, { myGerman, details });
    if (fitCounts) fitCounts[j.language_fit] += 1;
  }
}
if (myGerman) {
  if (fitKeep) unique = unique.filter((j) => fitKeep.includes(j.language_fit));
  unique.sort((a, b) => FIT_ORDER[a.language_fit] - FIT_ORDER[b.language_fit] || (Date.parse(b.posted) || 0) - (Date.parse(a.posted) || 0));
}
const dropped = { skip_urls: 0, not_new: 0, closed: 0 };
if (skipUrls) { const n = unique.length; unique = unique.filter((j) => !isSkipped(j, skipUrls)); dropped.skip_urls = n - unique.length; }
const seen = v.name ? loadSeen(v.name) : null;
if (seen) {
  applyState(unique, seen);
  if (v['only-new']) { const n = unique.length; unique = unique.filter((j) => j.is_new); dropped.not_new = n - unique.length; }
}
unique = unique.slice(0, limit);
let resolveStats = null;
if (v.resolve && unique.length) {
  let companies = [];
  try { companies = loadCompanies(v.companies); } catch (e) { warnings.push(`--resolve: ${e.message}`); }
  console.error('[resolve] matching job-board rows against employer boards');
  resolveStats = await resolveOnBoards(unique, companies, { noCache: v['no-cache'] });
  if (skipUrls) { const n = unique.length; unique = unique.filter((j) => !isSkipped(j, skipUrls)); dropped.skip_urls += n - unique.length; } // employer links found just now
}
let verifyCounts = null;
if (v.verify && unique.length) {
  console.error(`[verify] checking ${unique.length} postings`);
  verifyCounts = await verifyJobs(unique);
  if (v['hide-closed']) { const n = unique.length; unique = unique.filter((j) => j.open_status !== 'closed'); dropped.closed = n - unique.length; }
}
if (warnings.length) console.error(`[warn] ${warnings.length} issues, e.g.:\n  ${warnings.slice(0, 5).join('\n  ')}`);
if (!unique.length) {
  const why = Object.entries(dropped).filter(([, n]) => n).map(([k, n]) => `${k.replace('_', ' ')} ${n}`).join(', ');
  console.log(`0 jobs to show${why ? ` (left out: ${why})` : ''}. ${why ? '' : 'Try fewer filters or more sources.'}`);
  if (seen && !v['only-new']) saveSeen(v.name, seen, unique);
  process.exit(0);
}

const meta = {
  checked_at: today(),
  sources: perSource,
  failed_sources: failures,
  attribution: chosen.filter((s) => ATTRIBUTION[s]).map((s) => ATTRIBUTION[s]),
  kept_with_unknown: unknownTotal,
  count: unique.length,
  ...(v.verify ? { verify: { counts: verifyCounts, note: 'Employer boards: listed on the board when read in this run. Other rows: one request to the posting page; unknown = could not tell.' } } : {}),
  ...(resolveStats ? { resolve: resolveStats } : {}),
  ...(v.name ? { search_name: v.name, new_count: unique.filter((j) => j.is_new).length } : {}),
  ...(Object.values(dropped).some(Boolean) ? { left_out: dropped } : {}),
  ...(myGerman ? { my_german: myGerman, language_fit_counts_before_limit: fitCounts, language_fit_filter: fitKeep ?? null, language_note: 'fits = nothing asked, a bonus, or a level at or below yours; stretch = one CEFR step above; no = two or more steps above; check = the ad does not say (German-language ad, "German and English", no text, another language needed). Read the posting to confirm.' } : {}),
  note: 'Listings may have closed since checked_at. Confirm each job is still open before applying.',
};
const fields = [...FIELDS, ...(v.summary || myGerman ? DETAIL_FIELDS : []), ...(myGerman ? LANG_FIELDS : []), ...(v.verify ? VERIFY_FIELDS : []), ...(v.name ? STATE_FIELDS : []), ...(v.resolve ? RESOLVE_FIELDS : [])];
const out = writeOutputs(v.out, chosen.join('+'), meta, unique, fields, { json: formats.includes('json'), csv: formats.includes('csv') });
if (seen) saveSeen(v.name, seen, unique);
const bySrc = Object.entries(unique.reduce((a, j) => ({ ...a, [j.source.split(':')[0]]: (a[j.source.split(':')[0]] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ');
console.log(`${unique.length} jobs (${bySrc})`);
const written = [...(formats.includes('json') ? [`${out}.json`] : []), ...(formats.includes('csv') ? [`${out}.csv`] : [])];
const digest = writeDigest(out, unique, meta, formats);
console.log([...written, ...digest.files].join('\n'));
if (digest.notice) console.log(`notice: ${digest.notice}`);
if (verifyCounts) console.log(`open check: open ${verifyCounts.open}, closed ${verifyCounts.closed}, unknown ${verifyCounts.unknown}${dropped.closed ? ` (${dropped.closed} closed left out)` : ''}`);
if (resolveStats) console.log(`own posting page: ${resolveStats.already_direct} already direct, ${resolveStats.matched_on_board} matched on an employer board, ${resolveStats.unresolved} not found offline`);
if (seen) console.log(`search "${v.name}": ${meta.new_count} new of ${unique.length} shown (memory: ${seenPath(v.name)})`);
if (dropped.skip_urls) console.log(`left out: ${dropped.skip_urls} already in --skip-urls`);
if (fitCounts) console.log(`German ${myGerman}: fits ${fitCounts.fits}, stretch ${fitCounts.stretch}, check ${fitCounts.check} (ad does not say), no ${fitCounts.no}${fitKeep ? `; kept only ${fitKeep.join(',')}` : '; nothing hidden'}`);
if (Object.values(unknownTotal).some(Boolean)) console.log(`kept despite unknown data: country ${unknownTotal.country}, type ${unknownTotal.type}, date ${unknownTotal.posted}${v.level ? `, seniority ${unknownTotal.level}` : ''} (rows with empty cells)`);
if (failures.length) console.log(`sources that failed: ${failures.join(' | ')}`);
for (const a of meta.attribution) console.log(`Source: ${a}`);
