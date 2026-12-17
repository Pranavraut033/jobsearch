#!/usr/bin/env node
// Add one employer to a companies file from a careers-page URL on a supported ATS.
//   node add-company.mjs https://job-boards.greenhouse.io/acme --name "Acme GmbH" [--file companies.json]
// Supported URL shapes: Greenhouse, Ashby, Lever (US/EU), Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy, Join.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor, UA } from './sources/ats.mjs';

// Returns { ats, board, region?, host? } or null.
export function detectBoard(input) {
  let u;
  try { u = new URL(input); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const first = u.pathname.split('/').filter(Boolean)[0];
  let m;
  if ((m = host.match(/^([a-z0-9-]+)\.jobs\.personio\.(de|com)$/))) return { ats: 'personio', board: m[1], host };
  if (/(^|\.)greenhouse\.io$/.test(host) && first) return { ats: 'greenhouse', board: first };
  if (host === 'jobs.ashbyhq.com' && first) return { ats: 'ashby', board: first };
  if (/^jobs(\.eu)?\.lever\.co$/.test(host) && first) return { ats: 'lever', board: first, region: host.includes('.eu.') ? 'eu' : null };
  if ((m = host.match(/^([a-z0-9-]+)\.recruitee\.com$/))) return { ats: 'recruitee', board: m[1] };
  if (host === 'apply.workable.com' && first) return { ats: 'workable', board: first };
  if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host) && first) return { ats: 'smartrecruiters', board: first };
  if ((m = host.match(/^([a-z0-9-]+)\.teamtailor\.com$/))) return { ats: 'teamtailor', board: m[1] };
  if ((m = host.match(/^([a-z0-9-]+)\.breezy\.hr$/))) return { ats: 'breezy', board: m[1] };
  if (host === 'join.com' && first === 'companies' && u.pathname.split('/').filter(Boolean)[1]) return { ats: 'join', board: u.pathname.split('/').filter(Boolean)[1] };
  return null;
}

// A company homepage or careers page that is not itself on an ATS: look for a link to one in the page.
export async function findAtsLink(pageUrl, fetchFn = fetch) {
  const res = await fetchFn(pageUrl, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(20000), redirect: 'follow' });
  if (!res.ok) return null;
  const html = await res.text();
  for (const m of html.matchAll(/(?:href|src)=["'](https?:\/\/[^"'#\s]+)["']/gi)) {
    const d = detectBoard(m[1].replace(/&amp;/g, '&'));
    if (d) return { ...d, from: m[1] };
  }
  return null;
}

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: 'string' }, file: { type: 'string', default: path.join(process.cwd(), 'companies.json') } },
  });
  const url = positionals[0];
  if (!url) { console.error('usage: node add-company.mjs <careers-url> [--name "Acme"] [--file companies.json]'); process.exit(1); }
  let d = detectBoard(url);
  if (!d && /^https?:\/\//.test(url)) {
    d = await findAtsLink(url).catch(() => null);
    if (d) console.error(`found a ${d.ats} board linked from that page: ${d.from}`);
  }
  if (!d) { console.error('error: unsupported or unrecognised careers URL (a company homepage works if it links to its job board). Supported: Greenhouse, Ashby, Lever, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy, Join.'); process.exit(1); }
  const jobs = await adapterFor(d.ats)(d);
  if (jobs === null) { console.error(`error: no ${d.ats} board named "${d.board}" answered. Check the URL.`); process.exit(1); }

  const file = existsSync(v.file) ? JSON.parse(readFileSync(v.file, 'utf8')) : { companies: [] };
  const name = v.name ?? d.board.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const dup = file.companies.find((c) => c.ats?.toLowerCase() === d.ats && c.board === d.board);
  if (dup) { console.log(`already listed as "${dup.name}" (${d.ats}/${d.board}); ${jobs.length} open jobs.`); return; }
  file.companies.push({ name, slug: null, ats: d.ats, board: d.board, region: d.region ?? null, ...(d.host ? { host: d.host } : {}), open_jobs: jobs.length });
  writeFileSync(v.file, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`added "${name}" (${d.ats}/${d.board}), ${jobs.length} open jobs -> ${v.file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
