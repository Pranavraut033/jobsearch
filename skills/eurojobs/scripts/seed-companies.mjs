#!/usr/bin/env node
// Build companies.json for the ATS mode from eurojobs.ai.
//   Step 1 (collect): page the official eurojobs API for a location, group jobs by employer,
//                     keep the ATS eurojobs says each employer uses (source_ats).
//   Step 2 (probe):   for ATSs with a public JSON API, try likely board names and keep the first
//                     one that answers with a valid board. Unverified employers stay in the file
//                     with board=null (nothing is dropped).
//
// usage: node seed-companies.mjs [--location berlin] [--delay 15] [--no-probe] [--out companies.json]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UA = 'eurojobs-fetch/1.0 (personal job search script)';
const { values: v } = parseArgs({
  options: {
    location: { type: 'string', default: 'berlin' },
    delay: { type: 'string', default: '15' },
    'probe-delay': { type: 'string', default: '1' },
    'no-probe': { type: 'boolean' },
    only: { type: 'string' }, // probe only this ATS (e.g. Personio) and keep the other records of the existing --out file
    out: { type: 'string', default: path.join(process.cwd(), 'companies.json') },
  },
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error(...a);

// ---------- step 1: collect ----------
const cache = path.join(process.cwd(), `.seed-cache-${v.location}.json`);
let employers;
if (existsSync(cache)) {
  employers = JSON.parse(readFileSync(cache, 'utf8'));
  log(`[seed] using cached collect step (${Object.keys(employers).length} employers); delete ${path.basename(cache)} to refetch`);
} else {
  employers = {};
  let page = 1;
  let seen = 0;
  for (;;) {
    const u = new URL('https://eurojobs.ai/api/v1/jobs');
    u.searchParams.set('location', v.location);
    u.searchParams.set('per_page', '100');
    u.searchParams.set('page', String(page));
    log(`[api] GET ${u.pathname}${u.search}`);
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`eurojobs API HTTP ${res.status} on page ${page}`);
    const body = await res.json();
    for (const j of body.data ?? []) {
      const key = j.company_slug ?? j.company_name;
      const e = (employers[key] ??= { name: j.company_name, slug: j.company_slug ?? null, ats: j.source_ats ?? null, jobs: 0 });
      e.jobs += 1;
      seen += 1;
    }
    if (!body.data?.length || seen >= body.meta.total) break;
    page += 1;
    await sleep(Number.parseFloat(v.delay) * 1000);
  }
  writeFileSync(cache, JSON.stringify(employers));
  log(`[seed] collected ${Object.keys(employers).length} employers from ${seen} jobs`);
}

// ---------- step 2: probe ----------
const normAts = (s) => (s ?? '').toLowerCase().replace(/[^a-z]/g, '');
// Each probe returns the number of jobs (>=0) if the board exists, or null.
const getText = async (url) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/xml' }, signal: AbortSignal.timeout(15000), redirect: 'manual' });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
};
const getJson = async (url, init) => {
  try {
    const r = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...init?.headers }, signal: AbortSignal.timeout(15000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
};
const PROBES = {
  greenhouse: async (b) => { const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${b}/jobs`); return d?.jobs ? d.jobs.length : null; },
  lever: async (b) => { const d = await getJson(`https://api.lever.co/v0/postings/${b}?mode=json`); return Array.isArray(d) ? d.length : null; },
  leverEu: async (b) => { const d = await getJson(`https://api.eu.lever.co/v0/postings/${b}?mode=json`); return Array.isArray(d) ? d.length : null; },
  ashby: async (b) => { const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${b}`); return d?.jobs ? d.jobs.length : null; },
  smartrecruiters: async (b) => { const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${b}/postings?limit=1`); return d && d.totalFound > 0 ? d.totalFound : null; }, // SmartRecruiters answers 200 with 0 results for ANY name, so 0 is not proof the board exists,
  recruitee: async (b) => { const d = await getJson(`https://${b}.recruitee.com/api/offers/`); return d?.offers ? d.offers.length : null; },
  personio: async (b) => {
    for (const host of [`${b}.jobs.personio.de`, `${b}.jobs.personio.com`]) {
      const x = await getText(`https://${host}/xml`);
      if (x?.includes('<workzag-jobs')) return { n: (x.match(/<position>/g) ?? []).length, host };
    }
    return null;
  },
  workable: async (b) => { const d = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${b}`); return d?.jobs ? d.jobs.length : null; },
};
const ATS_TO_PROBES = {
  greenhouse: ['greenhouse'],
  lever: ['lever', 'leverEu'],
  ashby: ['ashby'],
  smartrecruiters: ['smartrecruiters'],
  recruitee: ['recruitee'],
  workable: ['workable'],
  personio: ['personio'],
};
const STOP = new Set(['gmbh', 'ag', 'se', 'kg', 'ug', 'mbh', 'co', 'inc', 'ltd', 'llc', 'bv', 'sa', 'sarl', 'international', 'germany', 'deutschland', 'group']);
function candidates(e) {
  const out = new Set();
  const add = (s) => s && s.length > 1 && out.add(s);
  const slug = e.slug ?? '';
  add(slug);
  const parts = slug.split('-').filter(Boolean);
  const core = parts.filter((p) => !STOP.has(p));
  add(core.join('-'));
  add(core.join(''));
  add(parts.join(''));
  add(core[0]);
  const nm = (e.name ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((p) => p && !STOP.has(p));
  add(nm.join('-'));
  add(nm.join(''));
  return [...out];
}

const list = Object.values(employers).sort((a, b) => b.jobs - a.jobs);
const atsCounts = {};
for (const e of list) atsCounts[e.ats ?? 'unknown'] = (atsCounts[e.ats ?? 'unknown'] ?? 0) + 1;
log('[seed] ATS per employer:', JSON.stringify(atsCounts));

const result = [];
let verified = 0;
const only = v.only ? normAts(v.only) : null;
const existing = new Map();
if (only && existsSync(v.out)) for (const c of JSON.parse(readFileSync(v.out, 'utf8')).companies) existing.set(c.slug ?? c.name, c);
if (!v['no-probe']) {
  const delay = Number.parseFloat(v['probe-delay']) * 1000;
  for (const [i, e] of list.entries()) {
    if (only && normAts(e.ats) !== only && existing.has(e.slug ?? e.name)) {
      const old = existing.get(e.slug ?? e.name);
      result.push(old);
      if (old.board) verified += 1;
      continue;
    }
    const probes = ATS_TO_PROBES[normAts(e.ats)];
    const rec = { name: e.name, slug: e.slug, ats: e.ats, board: null, region: null, open_jobs: null, eurojobs_berlin_jobs: e.jobs };
    if (probes) {
      outer: for (const c of candidates(e)) {
        for (const p of probes) {
          const r = await PROBES[p](c);
          await sleep(delay);
          if (r !== null) {
            rec.board = c;
            rec.region = p === 'leverEu' ? 'eu' : null;
            rec.open_jobs = typeof r === 'object' ? r.n : r;
            if (typeof r === 'object') rec.host = r.host;
            verified += 1;
            break outer;
          }
        }
      }
    }
    result.push(rec);
    if ((i + 1) % 25 === 0) log(`[probe] ${i + 1}/${list.length}, verified ${verified}`);
  }
} else {
  for (const e of list) result.push({ name: e.name, slug: e.slug, ats: e.ats, board: null, region: null, open_jobs: null, eurojobs_berlin_jobs: e.jobs });
}

writeFileSync(v.out, `${JSON.stringify({ seeded_from: 'https://eurojobs.ai', location: v.location, checked_at: new Date().toISOString().slice(0, 10), companies: result }, null, 2)}\n`);
console.log(`${result.length} employers, ${verified} boards verified -> ${v.out}`);
