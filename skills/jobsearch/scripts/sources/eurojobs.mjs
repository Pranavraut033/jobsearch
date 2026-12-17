// SECONDARY source (opt-in: --source eurojobs): eurojobs.ai, an aggregator of employer boards.
// Browser mode reads the server-rendered /jobs page with the Lightpanda headless browser (max 50 cards,
// because its robots.txt disallows ?page= ?sort= ?since=). API mode uses its documented keyless JSON API
// (https://eurojobs.ai/docs/api): fair use is a few requests a minute, link back to https://eurojobs.ai.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeJob, sleep, UA } from '../lib/common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'https://eurojobs.ai';
const INSTALL_HINT = 'curl -fsSL https://pkg.lightpanda.io/install.sh | bash   (or set LIGHTPANDA_DIR to install elsewhere)';

function findBinary(explicit) {
  if (explicit) return explicit; // explicit path: no silent fallback
  const candidates = [process.env.LIGHTPANDA_BIN, path.join(os.homedir(), '.local', 'bin', 'lightpanda')].filter(Boolean);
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

function buildHtmlUrl(o) {
  const loc = o.location && o.location !== 'remote' ? o.location : null;
  const u = new URL(loc ? `/jobs/locations/${encodeURIComponent(loc)}` : '/jobs', BASE);
  const set = (k, val) => val && u.searchParams.set(k, val);
  set('q', o.q);
  set('country', o.country?.toLowerCase());
  set('mode', o.remote || o.location === 'remote' ? 'remote' : null);
  set('role', o.role);
  set('level', o.level);
  set('type', o.type);
  if (o.salary) u.searchParams.set('salary', '1');
  if (o.visa) u.searchParams.set('visa', '1');
  if (o.english) u.searchParams.set('english', '1');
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
      posted: time?.getAttribute('datetime') ?? null,
    };
  }).filter(Boolean);
  return { noMatches: false, cards };
}

async function viaBrowser(o) {
  let puppeteer;
  try {
    ({ default: puppeteer } = await import('puppeteer-core'));
  } catch {
    throw new Error(`eurojobs browser mode needs puppeteer-core. Run: npm install --prefix "${path.join(HERE, '..')}" puppeteer-core\n(API mode needs no install: add --eurojobs-mode api)`);
  }
  const bin = findBinary(o.lightpanda);
  const port = Number.parseInt(o.port ?? '9222', 10);
  const url = buildHtmlUrl(o);
  const child = spawn(bin, ['serve', '--obey-robots', '--host', '127.0.0.1', '--port', String(port)], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, LIGHTPANDA_DISABLE_TELEMETRY: 'true' },
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  const spawnFailed = new Promise((_, reject) => child.once('error', (e) => reject(
    e.code === 'ENOENT' ? new Error(`Lightpanda binary not found (${bin}). Install it:\n  ${INSTALL_HINT}`) : e,
  )));
  const stop = () => { if (!child.killed) child.kill('SIGTERM'); };
  process.once('SIGINT', () => { stop(); process.exit(130); });

  let browser;
  try {
    await Promise.race([waitForPort(port, 10000), spawnFailed]);
    browser = await puppeteer.connect({ browserWSEndpoint: `ws://127.0.0.1:${port}` });
    const page = await (await browser.createBrowserContext()).newPage();
    console.error(`[eurojobs/lightpanda] GET ${url}`);
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('article', { timeout: 15000 }).catch(() => {});
    const { cards, noMatches } = await page.evaluate(extractCards);
    if (noMatches) return [];
    if (!cards.length) throw new Error(`0 job cards found at ${url} and no "no jobs" notice: the page layout probably changed.${stderr ? `\nLightpanda stderr:\n${stderr}` : ''}`);
    return cards.map((c) => makeJob({
      id: `eurojobs:${c.id}`,
      title: c.title,
      company: c.company,
      company_slug: c.company_slug,
      location: c.location,
      seniority: c.seniority,
      posted: Number.isNaN(Date.parse(c.posted)) ? c.posted : new Date(c.posted).toISOString(),
      url: new URL(c.href, BASE).href,
      source: 'eurojobs',
      _prefiltered: true,
      remote: /remote/i.test(c.location ?? ''),
    }));
  } finally {
    await browser?.disconnect().catch(() => {});
    stop();
  }
}

async function viaApi(o) {
  const delayMs = Math.max(0, Number.parseFloat(o.delay ?? '15') || 0) * 1000;
  const want = o.limit ?? 100;
  const jobs = [];
  for (let page = 1; jobs.length < want; page += 1) {
    const u = new URL('/api/v1/jobs', BASE);
    const set = (k, val) => val && u.searchParams.set(k, val);
    set('q', o.q);
    set('location', o.location);
    set('country', o.country?.toUpperCase());
    if (o.remote) u.searchParams.set('remote', 'true');
    set('type', o.type);
    if (o.english) u.searchParams.set('english', '1');
    if (o.visa) u.searchParams.set('visa', '1');
    if (o.salary) u.searchParams.set('salary', '1');
    if (o.relocation) u.searchParams.set('relocation', '1');
    set('since', o.since);
    for (const s of o.skill ?? []) u.searchParams.append('skill', s);
    u.searchParams.set('per_page', String(Math.min(100, want)));
    u.searchParams.set('page', String(page));
    console.error(`[eurojobs/api] GET ${u.pathname}${u.search}`);
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) throw new Error('rate limited by eurojobs.ai (HTTP 429). Wait a few minutes or raise --delay.');
    if (!res.ok) throw new Error(`eurojobs API HTTP ${res.status}`);
    const body = await res.json();
    for (const j of body.data ?? []) {
      jobs.push(makeJob({
        id: `eurojobs:${j.id}`,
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
        source: 'eurojobs',
        _prefiltered: true,
        remote: Boolean(j.remote),
      }));
    }
    if (!body.data?.length || jobs.length >= (body.meta?.total ?? Infinity)) break;
    if (jobs.length < want) await sleep(delayMs);
  }
  return jobs.slice(0, want);
}

// o.mode: 'browser' | 'api' | undefined (browser up to 50 results and no API-only filters)
export async function fetchEurojobs(o) {
  const apiOnly = o.since || o.skill?.length || o.relocation || (o.limit ?? 50) > 50;
  const browserOnly = o.role || o.level;
  const mode = o.mode ?? (apiOnly ? 'api' : 'browser');
  if (mode === 'api' && browserOnly) throw new Error('--role/--level only work in eurojobs browser mode (max 50 results).');
  if (mode === 'browser' && apiOnly) throw new Error('--since, --skill, --relocation or more than 50 results need --eurojobs-mode api.');
  const jobs = mode === 'api' ? await viaApi(o) : await viaBrowser(o);
  return { jobs, stats: { mode }, warnings: [] };
}
