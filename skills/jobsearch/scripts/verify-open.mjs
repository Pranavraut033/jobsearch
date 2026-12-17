#!/usr/bin/env node
// Check whether the jobs in a results file are still open, without searching again.
//   node verify-open.mjs --in out/jobs-....json [--hide-closed]
// Adds open_status (open | closed | unknown) and verified_at. Employer-board rows are not re-read: run search-jobs.mjs --verify
// for those (it reads the board fresh). Other rows get one request each to their posting page, 0.6 s apart per host.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { verifyJobs } from './lib/verify.mjs';

const { values: v } = parseArgs({ options: { in: { type: 'string' }, 'hide-closed': { type: 'boolean' }, out: { type: 'string' } } });
if (!v.in || !existsSync(v.in)) { console.error('usage: node verify-open.mjs --in out/jobs-....json [--hide-closed] [--out file.json]'); process.exit(1); }
const input = JSON.parse(readFileSync(v.in, 'utf8'));
const jobs = input.jobs ?? input;
const web = jobs.filter((j) => !String(j.source ?? '').startsWith('ats:'));
const counts = await verifyJobs(web);
for (const j of jobs) { j.open_status ??= 'unknown'; j.verified_at ??= null; } // employer-board rows: not checked here
const kept = v['hide-closed'] ? jobs.filter((j) => j.open_status !== 'closed') : jobs;
const out = v.out ?? v.in.replace(/\.json$/, '-verified.json');
writeFileSync(out, `${JSON.stringify({ meta: { ...(input.meta ?? {}), verified: { counts, employer_board_rows_not_checked: jobs.length - web.length } }, jobs: kept }, null, 2)}\n`);
console.log(`checked ${web.length} postings: open ${counts.open}, closed ${counts.closed}, unknown ${counts.unknown}${v['hide-closed'] ? `; ${jobs.length - kept.length} closed left out` : ''}\n${out}`);
