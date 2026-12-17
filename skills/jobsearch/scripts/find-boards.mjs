#!/usr/bin/env node
// Fill in missing job boards for employers already in a companies file (those with a known or unknown ATS but no `board`).
//   node find-boards.mjs [--file ../data/companies.berlin.json] [--only join,teamtailor] [--limit 40] [--dry-run]
// Tries name-based slug variants (without GmbH/AG, with/without hyphens, -de, -germany). Slow on purpose: about 1 request per 0.5 s.
// Matches are guesses by name; check `open_jobs` and the board's first job if the company name is common.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor } from './sources/ats.mjs';
import { findBoard, POPULARITY } from './lib/probe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: v } = parseArgs({ options: {
  file: { type: 'string', default: path.join(HERE, '..', 'data', 'companies.berlin.json') },
  only: { type: 'string' }, limit: { type: 'string' }, 'dry-run': { type: 'boolean' }, delay: { type: 'string', default: '0.5' },
} });
const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z]/g, '');
const only = v.only?.split(',').map(norm);
const file = JSON.parse(readFileSync(v.file, 'utf8'));
const todo = file.companies.filter((c) => !c.board && (!only || only.includes(norm(c.ats))) && (!c.ats || adapterFor(norm(c.ats))))
  .slice(0, v.limit ? Number(v.limit) : undefined);
console.error(`[find-boards] ${todo.length} employers without a board in ${v.file}`);
let found = 0;
for (const [i, c] of todo.entries()) {
  const atsList = c.ats && adapterFor(norm(c.ats)) ? [norm(c.ats)] : POPULARITY; // trust a known ATS, else try them all
  const hit = await findBoard(c.name, { atsList, delayMs: Number(v.delay) * 1000 });
  if (hit) {
    Object.assign(c, { ats: hit.ats, board: hit.board, open_jobs: hit.open_jobs, board_checked_at: new Date().toISOString().slice(0, 10) });
    found += 1;
    console.error(`  + ${c.name}: ${hit.ats}/${hit.board} (${hit.open_jobs} jobs)`);
  }
  if ((i + 1) % 20 === 0) console.error(`[find-boards] ${i + 1}/${todo.length}, ${found} found`);
}
if (!v['dry-run']) writeFileSync(v.file, `${JSON.stringify(file, null, 2)}\n`);
console.log(`${found} of ${todo.length} boards found${v['dry-run'] ? ' (dry run, nothing written)' : ` -> ${v.file}`}`);
