import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { toHtml, toMarkdown, writeDigest } from './lib/digest.mjs';
import { resolveOnBoards } from './lib/resolve.mjs';
import { applyState, isSkipped, loadSeen, loadSkipUrls, saveSeen } from './lib/state.mjs';
import { findAtsLink } from './add-company.mjs';
import { checkUrl, verifyJobs } from './lib/verify.mjs';
import { adapterFor } from './sources/ats.mjs';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'js-test-'));
const job = (o = {}) => ({ id: 'arbeitnow:a', title: 'Growth Manager', company: 'Acme', location: 'Berlin', url: 'https://www.arbeitnow.com/jobs/a', source: 'arbeitnow', posted: '2026-12-10T00:00:00Z', ...o });

test('state: second run marks the same job as not new', () => {
  process.env.JOBSEARCH_CACHE = tmp();
  const a = [job(), job({ id: 'arbeitnow:b' })];
  let seen = loadSeen('x');
  applyState(a, seen);
  assert.deepEqual(a.map((j) => j.is_new), [true, true]);
  saveSeen('x', seen, [a[0]]); // only the first was shown
  seen = loadSeen('x');
  const b = [job(), job({ id: 'arbeitnow:b' })];
  applyState(b, seen);
  assert.deepEqual(b.map((j) => j.is_new), [false, true]);
  assert.equal(seen.runs, 1);
});

test('skip-urls: any text format, ignores www, query and trailing slash', () => {
  const f = path.join(tmp(), 'tracked.csv');
  writeFileSync(f, 'id,url\n1,"https://arbeitnow.com/jobs/a/?utm=x"\n');
  const skip = loadSkipUrls(f);
  assert.equal(isSkipped(job(), skip), true);
  assert.equal(isSkipped(job({ url: 'https://www.arbeitnow.com/jobs/other' }), skip), false);
  assert.throws(() => loadSkipUrls('/nonexistent/file.txt'));
});

const fakeFetch = (status, body = '<html>ok</html>') => async () => new Response(body, { status, headers: { 'content-type': 'text/html' } });

test('verify: 404 closed, notice closed, 200 open, 500 unknown, employer boards open', async () => {
  assert.equal(await checkUrl('https://x.test/a', fakeFetch(404)), 'closed');
  assert.equal(await checkUrl('https://x.test/a', fakeFetch(410)), 'closed');
  assert.equal(await checkUrl('https://x.test/a', fakeFetch(200, '<p>Diese Stelle ist leider nicht mehr verfügbar</p>')), 'closed');
  assert.equal(await checkUrl('https://x.test/a', fakeFetch(200, '<script>var s="no longer available"</script><p>Apply</p>')), 'open');
  assert.equal(await checkUrl('https://x.test/a', fakeFetch(500)), 'unknown');
  const jobs = [job({ source: 'ats:greenhouse' }), job({ id: 'b' })];
  const counts = await verifyJobs(jobs, { delayMs: 0, fetchFn: fakeFetch(404) });
  assert.deepEqual(counts, { open: 1, closed: 1, unknown: 0 });
  assert.equal(jobs[0].verified_at.length, 10);
});

test('digest: groups by language fit, markdown and html', () => {
  const jobs = [job({ language_fit: 'fits', summary: 'Own paid social.' }), job({ id: 'c', title: 'CRM', language_fit: 'check', language_evidence: 'Deutsch sehr gut' })];
  const md = toMarkdown(jobs, { checked_at: '2026-12-17' });
  assert.match(md, /## German is not a problem \(nothing asked, a bonus, or at your level\) \(1\)/);
  assert.match(md, /\[Growth Manager\]\(https:\/\/www\.arbeitnow\.com\/jobs\/a\)/);
  assert.match(md, /German: Deutsch sehr gut/);
  assert.match(toHtml([job({ title: '<b>x</b>' })], { checked_at: '2026-12-17' }), /&lt;b&gt;x&lt;\/b&gt;/);
  const base = path.join(tmp(), 'd');
  const r = writeDigest(base, jobs, { checked_at: '2026-12-17' }, ['md', 'html']);
  assert.equal(r.files.length, 2);
  assert.match(readFileSync(`${base}.html`, 'utf8'), /<h2>/);
});

test('resolve: board rows get final_url when the title matches on the employer board', async () => {
  process.env.JOBSEARCH_CACHE = tmp();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jobs: [{ id: 7, title: 'Growth Manager (m/w/d)', location: { name: 'Berlin' }, absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7', updated_at: '2026-12-01T00:00:00Z' }] }), { status: 200 });
  try {
    const jobs = [job(), job({ id: 'x', company: 'Other GmbH', title: 'Something else' }), job({ id: 'ats:y', source: 'ats:lever', url: 'https://jobs.lever.co/a/1' })];
    const stats = await resolveOnBoards(jobs, [{ name: 'Acme GmbH', ats: 'Greenhouse', board: 'acme' }]);
    assert.equal(jobs[0].final_url, 'https://job-boards.greenhouse.io/acme/jobs/7');
    assert.equal(jobs[0].match, 'board-title');
    assert.equal(jobs[1].final_url, null);
    assert.equal(jobs[2].match, 'ats-mode');
    assert.deepEqual(stats, { already_direct: 1, matched_on_board: 1, unresolved: 1 });
  } finally { globalThis.fetch = realFetch; }
});

test('skip-urls also matches the other places a job is listed', () => {
  const f = path.join(tmp(), 'tracked.txt');
  writeFileSync(f, 'https://jobs.lever.co/acme/123\n');
  const skip = loadSkipUrls(f);
  assert.equal(isSkipped(job({ also_on: 'arbeitnow: https://www.arbeitnow.com/jobs/a ; ats:lever: https://jobs.lever.co/acme/123/' }), skip), true);
  assert.equal(isSkipped(job({ final_url: 'https://jobs.lever.co/acme/123' }), skip), true);
});

test('company homepage: finds the ATS link in the page', async () => {
  const page = async () => new Response('<a href="/jobs">Jobs</a><a href="https://boards.greenhouse.io/acme">Careers</a><a href="https://example.com">x</a>', { status: 200 });
  assert.deepEqual(await findAtsLink('https://acme.test', page), { ats: 'greenhouse', board: 'acme', from: 'https://boards.greenhouse.io/acme' });
  assert.equal(await findAtsLink('https://acme.test', async () => new Response('<p>nothing</p>', { status: 200 })), null);
});

test('join: hitting the page limit is flagged', async () => {
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => new Response(`<script type="application/ld+json">{"@type":"Organization"}</script><a href="https://join.com/companies/acme/${++n}-job"><span>Job ${n}</span></a>`, { status: 200 });
  try {
    const jobs = await adapterFor('join')({ board: 'acme', maxPages: 2 });
    assert.equal(jobs.length, 2);
    assert.equal(jobs.truncated, true);
  } finally { globalThis.fetch = realFetch; }
});
