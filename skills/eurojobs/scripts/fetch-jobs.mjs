#!/usr/bin/env node
// Fetch job postings from https://eurojobs.ai
//
// Two modes (chosen automatically, see README.md):
//   browser  Lightpanda headless browser reads the server-rendered /jobs page (max 50 cards,
//            because eurojobs.ai robots.txt disallows ?page= ?sort= ?since= URLs).
//   ats      Public job-board APIs of individual employers (Ashby, Greenhouse, Lever, Recruitee,
//            Workable, Personio), read from companies.json (see seed-companies.mjs). Filters run here.
//   api      Official keyless JSON API https://eurojobs.ai/api/v1/jobs (docs: /docs/api),
//            paged, rate-limited, used for anything bigger than 50 results.
//
// Nothing is filtered by "fit": every result matching YOUR flags is kept.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor, SUPPORTED } from './ats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'https://eurojobs.ai';
const UA = 'eurojobs-fetch/1.0 (personal job search script)';
const INSTALL_HINT = 'curl -fsSL https://pkg.lightpanda.io/install.sh | bash   (or set LIGHTPANDA_DIR to install elsewhere)';

const HELP = `Usage: node fetch-jobs.mjs [options]

Search
  --q <text>            free-text search (title, skill, company)
  --location <slug>     city slug (berlin, munich, ...) or "remote"
  --country <CC>        country code (de, nl, ...)
  --remote              remote roles only
  --type <t>            full_time | part_time | contract | fixed_term | internship |
                        working_student | apprenticeship | freelance
  --english             English-speaking roles only
  --visa                visa sponsorship offered
  --salary              salary stated
  --role <r>            backend | frontend | fullstack | mobile | data | devops | ...   (browser mode only)
  --level <l>           junior | mid | senior | lead | manager | ...                    (browser mode only)
  --skill <s>           skill, repeatable                                               (api mode only)
  --relocation          mentions relocation support                                     (api mode only)
  --since <24h|3d|7d|30d>  posted within window                                         (api mode only)

ATS mode (employers' own public job boards, see companies.json)
  --ats <file>          companies.json from seed-companies.mjs; checks every company with a verified board
                        (filters --q --location --country --remote --type --since run locally; --q needs
                        every word in title/department; jobs with unknown country/type/date are KEPT)
  --ats-only <list>     comma list, e.g. ashby,greenhouse   (supported: ${SUPPORTED.join(', ')})
  --ats-delay <sec>     seconds between boards (default 0.5)

Output / behaviour
  --limit <n>           max jobs (default 50)
  --api                 force the JSON API (needed for more than 50 results)
  --all                 API mode, every match (hard cap --limit, default 2000)
  --out <dir>           output folder (default ./out in the current directory)
  --lightpanda <path>   binary (default: $LIGHTPANDA_BIN, ~/.local/bin/lightpanda, then PATH)
  --port <n>            Lightpanda CDP port (default 9222)
  --delay <sec>         seconds between API requests (default 15, be polite)
  -h, --help
`;

const { values: v } = parseArgs({
  options: {
    q: { type: 'string' },
    location: { type: 'string' },
    country: { type: 'string' },
    remote: { type: 'boolean' },
    type: { type: 'string' },
    english: { type: 'boolean' },
    visa: { type: 'boolean' },
    salary: { type: 'boolean' },
    role: { type: 'string' },
    level: { type: 'string' },
    skill: { type: 'string', multiple: true },
    relocation: { type: 'boolean' },
    since: { type: 'string' },
    limit: { type: 'string' },
    api: { type: 'boolean' },
    all: { type: 'boolean' },
    out: { type: 'string', default: path.join(process.cwd(), 'out') },
    lightpanda: { type: 'string' },
    port: { type: 'string', default: '9222' },
    delay: { type: 'string', default: '15' },
    ats: { type: 'string' },
    'ats-only': { type: 'string' },
    'ats-delay': { type: 'string', default: '0.5' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (v.help) {
  console.log(HELP);
  process.exit(0);
}

const die = (msg) => {
  console.error(`error: ${msg}`);
  process.exit(1);
};

// ---------- mode selection ----------
const useAts = Boolean(v.ats);
const limit = v.limit ? Number.parseInt(v.limit, 10) : useAts || v.all ? 2000 : 50;
if (!Number.isInteger(limit) || limit < 1) die('--limit must be a positive integer');
const apiOnly = v.since || v.skill?.length || v.relocation;
const browserOnly = v.role || v.level;
const useApi = !useAts && Boolean(v.api || v.all || apiOnly || limit > 50);
const MODE = useAts ? 'ats' : useApi ? 'api' : 'lightpanda-html';
if (useAts) {
  const bad = ['api', 'all', 'role', 'level', 'relocation', 'english', 'visa', 'salary'].filter((k) => v[k]);
  if (v.skill?.length) bad.push('skill');
  if (bad.length) die(`--${bad.join(', --')} not available in --ats mode (employer boards don't expose them).`);
}
if (useApi && browserOnly) die('--role/--level only work in browser mode (max 50 results). Drop them or lower --limit.');
if (!useApi && !useAts && v.since) die('--since needs --api or --ats mode');

// ---------- schema ----------
const today = new Date().toISOString().slice(0, 10);
const FIELDS = [
  'id', 'title', 'company', 'company_slug', 'location', 'country', 'work_mode', 'seniority',
  'employment_type', 'department', 'salary', 'visa_sponsorship', 'english_speaking', 'posted', 'last_verified_at',
  'url', 'source', 'checked_at',
];
const abs = (href) => (href ? new URL(href, BASE).href : null);
const blank = () => Object.fromEntries(FIELDS.map((f) => [f, null]));

// ---------- browser mode (Lightpanda) ----------
function findBinary() {
  if (v.lightpanda) return v.lightpanda; // explicit path: no silent fallback
  const candidates = [process.env.LIGHTPANDA_BIN, path.join(HERE, 'bin', 'lightpanda'), path.join(os.homedir(), '.local', 'bin', 'lightpanda')].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return 'lightpanda'; // PATH
}

function waitForPort(port, ms) {
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(); });
      s.once('error', () => {
        s.destroy();
        if (Date.now() > deadline) reject(new Error(`Lightpanda did not open port ${port}`));
        else setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

function buildHtmlUrl() {
  const loc = v.location && v.location !== 'remote' ? v.location : null;
  const u = new URL(loc ? `/jobs/locations/${encodeURIComponent(loc)}` : '/jobs', BASE);
  const set = (k, val) => val && u.searchParams.set(k, val);
  set('q', v.q);
  set('country', v.country?.toLowerCase());
  set('mode', v.remote || v.location === 'remote' ? 'remote' : null);
  set('role', v.role);
  set('level', v.level);
  set('type', v.type);
  if (v.salary) u.searchParams.set('salary', '1');
  if (v.visa) u.searchParams.set('visa', '1');
  if (v.english) u.searchParams.set('english', '1');
  return u.href;
}

// Runs inside the page: one object per job card.
function extractCards() {
  // An empty search still renders ~5 unrelated "nearest match" cards. Don't return those.
  const noMatches = [...document.querySelectorAll('main h1, main h2, main h3, main p')]
    .some((e) => /^(No jobs|Nearest match)/i.test(e.textContent.trim()));
  if (noMatches) return { noMatches: true, cards: [] };
  const cards = [...document.querySelectorAll('article')].map((art) => {
    const a = art.querySelector('a[data-job-id]');
    if (!a) return null;
    const companyLink = [...art.querySelectorAll('a[href^="/jobs/companies/"]')].find((x) => x !== a && x.pathname.split('/').length === 4);
    const meta = [...art.querySelectorAll('p')].find((p) => p !== companyLink?.parentElement && p.querySelector('span'));
    const spans = meta ? [...meta.children].map((s) => s.textContent.trim().replace(/^·\s*/, '')).filter(Boolean) : [];
    const time = art.querySelector('time');
    return {
      id: a.dataset.jobId,
      title: a.textContent.trim(),
      href: a.getAttribute('href'),
      company: companyLink?.textContent.trim() ?? null,
      company_slug: a.dataset.employer ?? null,
      location: spans[0] ?? null,
      seniority: spans[1] ?? null,
      posted: time?.getAttribute('datetime') ?? null, // e.g. "Wed Dec 16 2026 09:46:07 GMT+0000 (...)"
    };
  }).filter(Boolean);
  return { noMatches: false, cards };
}

async function fetchViaBrowser() {
  let puppeteer;
  try {
    ({ default: puppeteer } = await import('puppeteer-core'));
  } catch {
    throw new Error(`browser mode needs puppeteer-core. Run: npm install --prefix "${HERE}" puppeteer-core\n(the --ats and --api modes need no install)`);
  }
  const bin = findBinary();
  const port = Number.parseInt(v.port, 10);
  const url = buildHtmlUrl();

  const child = spawn(bin, ['serve', '--obey-robots', '--host', '127.0.0.1', '--port', String(port)], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, LIGHTPANDA_DISABLE_TELEMETRY: 'true' },
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  const spawnFailed = new Promise((_, reject) => child.once('error', (e) => reject(
    e.code === 'ENOENT'
      ? new Error(`Lightpanda binary not found (${bin}). Install it:\n  ${INSTALL_HINT}`)
      : e,
  )));
  const stop = () => { if (!child.killed) child.kill('SIGTERM'); };
  process.once('SIGINT', () => { stop(); process.exit(130); });

  let browser;
  try {
    await Promise.race([waitForPort(port, 10000), spawnFailed]);
    browser = await puppeteer.connect({ browserWSEndpoint: `ws://127.0.0.1:${port}` });
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    console.error(`[lightpanda] GET ${url}`);
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('article', { timeout: 15000 }).catch(() => {});
    const { cards, noMatches } = await page.evaluate(extractCards);
    if (noMatches) return [];
    if (!cards.length) {
      throw new Error(
        `0 job cards found at ${url} and no "no jobs" notice either: the page layout probably changed (selector drift).` +
          (stderr ? `\nLightpanda stderr:\n${stderr}` : ''),
      );
    }
    return cards.slice(0, Math.min(limit, 50)).map((c) => ({
      ...blank(),
      id: c.id,
      title: c.title,
      company: c.company,
      company_slug: c.company_slug,
      location: c.location,
      seniority: c.seniority,
      posted: Number.isNaN(Date.parse(c.posted)) ? c.posted : new Date(c.posted).toISOString(),
      url: abs(c.href),
      source: 'lightpanda-html',
      checked_at: today,
    }));
  } finally {
    await browser?.disconnect().catch(() => {});
    stop();
  }
}

// ---------- api mode ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchViaApi() {
  const delayMs = Math.max(0, Number.parseFloat(v.delay) || 0) * 1000;
  const perPage = Math.min(100, limit);
  const jobs = [];
  let page = 1;
  let total = null;
  while (jobs.length < limit) {
    const u = new URL('/api/v1/jobs', BASE);
    const set = (k, val) => val && u.searchParams.set(k, val);
    set('q', v.q);
    set('location', v.location);
    set('country', v.country?.toUpperCase());
    if (v.remote) u.searchParams.set('remote', 'true');
    set('type', v.type); // accepted by the API, not listed in its docs
    if (v.english) u.searchParams.set('english', '1');
    if (v.visa) u.searchParams.set('visa', '1');
    if (v.salary) u.searchParams.set('salary', '1');
    if (v.relocation) u.searchParams.set('relocation', '1');
    set('since', v.since);
    for (const s of v.skill ?? []) u.searchParams.append('skill', s);
    u.searchParams.set('per_page', String(perPage));
    u.searchParams.set('page', String(page));

    console.error(`[api] GET ${u.pathname}${u.search}`);
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.status === 429) die('rate limited by eurojobs.ai (HTTP 429). Wait a few minutes or raise --delay.');
    if (!res.ok) die(`API returned HTTP ${res.status}`);
    const body = await res.json();
    total = body.meta?.total ?? total;
    for (const j of body.data ?? []) {
      jobs.push({
        ...blank(),
        id: String(j.id),
        title: j.title,
        company: j.company_name,
        company_slug: j.company_slug ?? null,
        location: j.location,
        country: j.country,
        work_mode: j.work_mode,
        seniority: j.seniority,
        employment_type: j.employment_type ?? null,
        salary: j.salary == null ? null : typeof j.salary === 'object' ? JSON.stringify(j.salary) : String(j.salary),
        visa_sponsorship: j.visa_sponsorship,
        english_speaking: j.english_speaking,
        posted: j.posted_at,
        last_verified_at: j.last_verified_at,
        url: j.url, // apply_url deliberately dropped: /apply/ is disallowed by robots.txt
        source: 'api',
        checked_at: today,
      });
    }
    if (!body.data?.length || jobs.length >= (total ?? Infinity)) break;
    page += 1;
    if (jobs.length < limit) await sleep(delayMs);
  }
  return { jobs: jobs.slice(0, limit), total };
}

// ---------- ats mode ----------
const SINCE_DAYS = { '24h': 1, '3d': 3, '7d': 7, '30d': 30 };

async function fetchViaAts() {
  if (v.since && !SINCE_DAYS[v.since]) die('--since must be one of 24h, 3d, 7d, 30d');
  if (!existsSync(v.ats)) die(`companies file not found: ${v.ats} (create it with: node seed-companies.mjs)`);
  const only = v['ats-only']?.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z]/g, '');

  const seenBoards = new Set();
  const boards = [];
  for (const c of JSON.parse(readFileSync(v.ats, 'utf8')).companies) {
    const ats = norm(c.ats);
    if (!c.board || !adapterFor(ats) || (only && !only.includes(ats))) continue;
    const key = `${ats}:${c.board}:${c.region ?? ''}`;
    if (seenBoards.has(key)) continue; // two eurojobs employers can share one board
    seenBoards.add(key);
    boards.push({ ...c, ats });
  }
  if (!boards.length) die('no companies with a verified board for the chosen ATSs.');

  const terms = (v.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const locWant = v.location && v.location !== 'remote' ? v.location.toLowerCase().replace(/-/g, ' ') : null;
  const wantRemote = v.remote || v.location === 'remote';
  const cc = v.country?.toUpperCase();
  const countryName = cc ? new Intl.DisplayNames('en', { type: 'region' }).of(cc)?.toLowerCase() : null;
  const cutoff = v.since ? Date.now() - SINCE_DAYS[v.since] * 86400000 : null;
  const unknown = { country: 0, type: 0, posted: 0 };
  const delayMs = Math.max(0, Number.parseFloat(v['ats-delay']) || 0) * 1000;

  const kept = [];
  const failed = [];
  let fetched = 0;
  for (const [i, b] of boards.entries()) {
    let list;
    try {
      list = await adapterFor(b.ats)(b);
    } catch (e) {
      failed.push(`${b.name} (${b.ats}/${b.board}): ${e.message}`);
      list = null;
    }
    if (list === null) {
      if (!failed.some((f) => f.startsWith(b.name))) failed.push(`${b.name} (${b.ats}/${b.board}): board not found`);
    } else {
      fetched += list.length;
      for (const j of list) {
        const hay = `${j.title ?? ''} ${j.department ?? ''}`.toLowerCase();
        if (terms.some((t) => !hay.includes(t))) continue;
        if (wantRemote && !j.remote) continue;
        if (locWant && j._loc && !j._loc.toLowerCase().replace(/-/g, ' ').includes(locWant)) continue;
        if (cc) {
          const known = j.country?.toLowerCase();
          if (known) {
            if (known !== cc.toLowerCase() && known !== countryName) continue;
          } else if (!j._loc.toLowerCase().includes(countryName)) unknown.country += 1;
        }
        if (v.type) {
          if (j.employment_type && j.employment_type !== v.type) continue;
          if (!j.employment_type) unknown.type += 1;
        }
        if (cutoff) {
          if (j.posted && Date.parse(j.posted) < cutoff) continue;
          if (!j.posted) unknown.posted += 1;
        }
        kept.push({
          ...blank(),
          id: `${b.ats}:${b.board}:${j.id}`,
          title: j.title,
          company: b.name,
          company_slug: b.slug,
          location: j.location,
          country: j.country,
          work_mode: j.work_mode,
          employment_type: j.employment_type,
          department: j.department,
          posted: j.posted,
          url: j.url,
          source: `ats:${b.ats}`,
          checked_at: today,
        });
      }
    }
    if ((i + 1) % 20 === 0 || i + 1 === boards.length) console.error(`[ats] ${i + 1}/${boards.length} boards, ${fetched} jobs read, ${kept.length} kept`);
    if (i + 1 < boards.length) await sleep(delayMs);
  }
  kept.sort((a, b) => (Date.parse(b.posted) || 0) - (Date.parse(a.posted) || 0));
  return { jobs: kept.slice(0, limit), stats: { boards_checked: boards.length, boards_failed: failed, jobs_read: fetched, matched: kept.length, kept_with_unknown: unknown } };
}

// ---------- output ----------
const csvCell = (x) => {
  if (x == null) return '';
  const s = String(x);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

function write(jobs, total, extra = {}) {
  const seen = new Set();
  const unique = jobs.filter((j) => (seen.has(j.id) ? false : seen.add(j.id)));
  mkdirSync(v.out, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const base = path.join(v.out, `jobs-${stamp}-${MODE === 'lightpanda-html' ? 'html' : MODE}`);
  const meta = {
    source: useAts ? `employer job boards (${SUPPORTED.join(', ')}); company list seeded from https://eurojobs.ai` : 'https://eurojobs.ai',
    checked_at: today,
    mode: MODE,
    matches_reported_by_site: total,
    ...extra,
    count: unique.length,
    note: 'Listings may have closed since checked_at. Confirm each job is still open before applying.',
  };
  writeFileSync(`${base}.json`, `${JSON.stringify({ meta, jobs: unique }, null, 2)}\n`);
  writeFileSync(`${base}.csv`, `${[FIELDS.join(','), ...unique.map((j) => FIELDS.map((f) => csvCell(j[f])).join(','))].join('\n')}\n`);
  console.log(`${unique.length} jobs (${meta.mode}${total ? `, ${total} total matches on site` : ''})`);
  console.log(`${base}.json`);
  console.log(`${base}.csv`);
  console.log(useAts ? 'Company list seeded from https://eurojobs.ai' : 'Source: https://eurojobs.ai');
}

function noResults() {
  console.log(`0 jobs match this search ${useAts ? 'on the checked employer boards' : 'on eurojobs.ai'} (nothing written). Try fewer filters.`);
  process.exit(0);
}

try {
  if (useAts) {
    const { jobs, stats } = await fetchViaAts();
    const { boards_failed: failed, ...rest } = stats;
    if (failed.length) console.error(`[ats] ${failed.length} boards failed or vanished:\n  ${failed.slice(0, 10).join('\n  ')}${failed.length > 10 ? '\n  ...' : ''}`);
    if (!jobs.length) noResults();
    write(jobs, null, { ...rest, boards_failed: failed.length });
    const u = rest.kept_with_unknown;
    if (u.country || u.type || u.posted) console.log(`kept despite unknown data: country ${u.country}, type ${u.type}, date ${u.posted} (rows with empty cells)`);
  } else if (useApi) {
    const { jobs, total } = await fetchViaApi();
    if (!jobs.length) noResults();
    write(jobs, total);
  } else {
    const jobs = await fetchViaBrowser();
    if (!jobs.length) noResults();
    write(jobs, null);
  }
} catch (e) {
  die(e.message);
}
