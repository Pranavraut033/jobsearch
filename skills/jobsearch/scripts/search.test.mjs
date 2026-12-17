import assert from 'node:assert/strict';
import test from 'node:test';
import { detectBoard } from './add-company.mjs';
import { applyFilters, dedupe, makeJob } from './lib/common.mjs';
import { mapArbeitnow } from './sources/arbeitnow.mjs';
import { mapRemotive } from './sources/remotive.mjs';

const job = (p) => makeJob({ id: p.id ?? Math.random().toString(), source: 'ats:ashby', ...p });

test('filters keep unknown country/type/date instead of dropping', () => {
  const jobs = [
    job({ title: 'Backend Engineer', location: 'Berlin, Germany', employment_type: 'part_time', posted: new Date().toISOString(), country: 'DE' }),
    job({ title: 'Backend Engineer', location: 'Berlin', employment_type: null, posted: null, country: null }),
    job({ title: 'Backend Engineer', location: 'Berlin', employment_type: 'full_time', posted: new Date().toISOString() }),
    job({ title: 'Cook', location: 'Berlin', employment_type: 'part_time' }),
    job({ title: 'Backend Engineer', location: 'Paris', employment_type: 'part_time' }),
  ];
  const { kept, unknown } = applyFilters(jobs, { q: 'backend', location: 'berlin', type: 'part_time', since: '7d' });
  assert.equal(kept.length, 2);
  assert.equal(unknown.type, 1);
  assert.equal(unknown.posted, 1);
});

test('remote filter and source-side filtering flags', () => {
  const jobs = [job({ title: 'A', remote: true }), job({ title: 'B', remote: false }), job({ title: 'C', remote: false, _prefiltered: true })];
  assert.deepEqual(applyFilters(jobs, { remote: true }).kept.map((j) => j.title), ['A', 'C']);
  assert.equal(applyFilters([job({ title: 'Python Dev', _skipQ: true })], { q: 'rust' }).kept.length, 1);
});

test('rejects a bad --since', () => {
  assert.throws(() => applyFilters([], { since: '2d' }), /--since/);
});

test('dedupe keeps the employer board and lists the other source in also_on', () => {
  const a = job({ id: 'arbeitnow:x', source: 'arbeitnow', company: 'Acme GmbH', title: 'Backend Engineer (m/f/d)', url: 'https://arbeitnow/x' });
  const b = job({ id: 'ashby:acme:1', source: 'ats:ashby', company: 'Acme', title: 'Backend Engineer', url: 'https://jobs.ashbyhq.com/acme/1' });
  const c = job({ id: 'arbeitnow:y', source: 'arbeitnow', company: 'Other', title: 'Backend Engineer', url: 'https://arbeitnow/y' });
  const out = dedupe([a, b, c]);
  assert.equal(out.length, 2);
  const kept = out.find((j) => j.company === 'Acme');
  assert.equal(kept.source, 'ats:ashby');
  assert.match(kept.also_on, /arbeitnow: https:\/\/arbeitnow\/x/);
});

test('mapArbeitnow reads the slug city and epoch date', () => {
  const j = mapArbeitnow({ slug: 'dev-munich', company_name: 'X', title: 'Dev', remote: false, url: 'u', tags: ['Eng'], job_types: ['Part Time'], location: 'Remote', created_at: 1797500423 });
  assert.equal(j.employment_type, 'part_time');
  assert.match(j._loc, /munich/);
  assert.match(j.posted, /^20\d\d-/);
});

test('mapRemotive maps type and keeps jobs remote', () => {
  const j = mapRemotive({ id: 7, title: 'T', company_name: 'C', job_type: 'part_time', publication_date: '2026-12-11T10:00:00', candidate_required_location: 'Worldwide', url: 'https://remotive.com/x' });
  assert.equal(j.employment_type, 'part_time');
  assert.equal(j.remote, true);
  assert.notEqual(j._skipQ, true); // the API ignores search, so --q must be applied locally
  assert.equal(applyFilters([j], { q: 'rust' }).kept.length, 0);
});

test('detectBoard recognises the supported careers URLs', () => {
  assert.deepEqual(detectBoard('https://job-boards.eu.greenhouse.io/ionos/jobs/1'), { ats: 'greenhouse', board: 'ionos' });
  assert.deepEqual(detectBoard('https://jobs.ashbyhq.com/clickhouse'), { ats: 'ashby', board: 'clickhouse' });
  assert.equal(detectBoard('https://jobs.eu.lever.co/unzer').region, 'eu');
  assert.equal(detectBoard('https://liveeo-gmbh.jobs.personio.de/job/1').board, 'liveeo-gmbh');
  assert.equal(detectBoard('https://example.com/careers'), null);
});
