#!/usr/bin/env node
// Discover employers (and their public job boards) from companies that currently advertise on Arbeitnow.
//   node discover-companies.mjs [--location munich] [--pages 10] [--file ../data/companies.de.json] [--limit 100]
// For each company name not yet in any data/companies.*.json it tries name-based board slugs on every supported
// ATS (most common first) and stops at the first board that answers. Polite: about 2 requests per second at most; a company with no board costs up to ~20 s.
// A board counts only if at least one of its jobs is in Germany (else it is probably another company with the same name).
// Matches are guesses by name; `open_jobs` and `germany_jobs` are stored so a wrong match can be spotted. Resumable: rerun it and it
// skips companies already tried (stored as `tried` entries with no board).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fetchArbeitnow } from './sources/arbeitnow.mjs';
import { loadCompanies } from './sources/employers.mjs';
import { findBoard, slugVariants } from './lib/probe.mjs';
import { fold } from './lib/query.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, '..', 'data');
const { values: v } = parseArgs({ options: {
  from: { type: 'string', default: 'arbeitnow' },
  location: { type: 'string' }, pages: { type: 'string', default: '10' },
  file: { type: 'string', default: path.join(DATA, 'companies.de.json') },
  limit: { type: 'string' }, delay: { type: 'string', default: '0.5' }, slugs: { type: 'string', default: '4' },
} });
if (v.from !== 'arbeitnow') { console.error('error: only --from arbeitnow is supported'); process.exit(1); }

const key = (name) => slugVariants(name)[0] ?? fold(name);
const known = new Set();
for (const c of loadCompanies(DATA)) known.add(key(c.name));
const out = existsSync(v.file) ? JSON.parse(readFileSync(v.file, 'utf8')) : { seeded_from: 'https://www.arbeitnow.com', location: v.location ?? 'germany', companies: [] };
for (const c of out.companies) known.add(key(c.name));

const { jobs } = await fetchArbeitnow({ arbeitnowPages: v.pages });
const here = (j) => !v.location || fold(`${j.location ?? ''} ${j._loc ?? ''}`).includes(fold(v.location));
const counts = new Map();
for (const j of jobs.filter(here)) if (j.company) counts.set(j.company, (counts.get(j.company) ?? 0) + 1);
const names = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).filter((n) => !known.has(key(n)))
  .slice(0, v.limit ? Number(v.limit) : undefined);
console.error(`[discover] ${jobs.length} Arbeitnow jobs, ${counts.size} companies, ${names.length} new to probe`);

let found = 0;
const boardKey = (c) => `${c.ats}:${c.board}`;
for (const [i, name] of names.entries()) {
  const hit = await findBoard(name, { delayMs: Number(v.delay) * 1000, maxSlugs: Number(v.slugs), requireGermany: true });
  const entry = { name, slug: null, ats: hit?.ats ?? null, board: hit?.board ?? null, region: null, open_jobs: hit?.open_jobs ?? null, germany_jobs: hit?.germany_jobs ?? null, arbeitnow_jobs: counts.get(name), board_checked_at: new Date().toISOString().slice(0, 10) };
  if (hit && out.companies.some((c) => c.board && boardKey(c) === `${hit.ats}:${hit.board}`)) entry.board = entry.ats = null; // same board already listed under another spelling
  out.companies.push(entry);
  if (hit) { found += 1; console.error(`  + ${name}: ${hit.ats}/${hit.board} (${hit.open_jobs} jobs, ${hit.germany_jobs} in Germany)`); }
  if ((i + 1) % 10 === 0) { console.error(`[discover] ${i + 1}/${names.length}, ${found} boards found`); writeFileSync(v.file, `${JSON.stringify(out, null, 2)}\n`); }
}
writeFileSync(v.file, `${JSON.stringify(out, null, 2)}\n`);
console.log(`${found} boards found for ${names.length} companies -> ${v.file}`);
