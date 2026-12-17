import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyUrl, matchOnBoard, suggestedQueries } from './resolve-links.mjs';

test('classifyUrl separates ATS, providers, employer sites and others', () => {
  assert.equal(classifyUrl('https://job-boards.greenhouse.io/x/jobs/1', 'X GmbH'), 'company-ats');
  assert.equal(classifyUrl('https://acme.jobs.personio.de/job/9', 'Acme'), 'company-ats');
  assert.equal(classifyUrl('https://de.indeed.com/viewjob?jk=1', 'Acme'), 'provider');
  assert.equal(classifyUrl('https://careers.bonial.com/jobs/1', 'Bonial International GmbH'), 'company-site');
  assert.equal(classifyUrl('https://example.org/a', 'Bonial'), 'other');
  assert.equal(classifyUrl('not a url', 'Bonial'), 'other');
});

test('matchOnBoard prefers the id at the end of the eurojobs slug, then an unambiguous title', () => {
  const board = [
    { id: '2938190', title: 'Senior AI Sales Manager (*gn)', url: 'https://vier.jobs.personio.de/job/2938190' },
    { id: '1', title: 'Backend Engineer', url: 'https://x.jobs.personio.de/job/1' },
  ];
  const byId = matchOnBoard({ title: 'whatever', url: 'https://eurojobs.ai/jobs/companies/vier/senior-ai-sales-manager-2938190' }, board);
  assert.equal(byId?.how, 'id');
  const byTitle = matchOnBoard({ title: 'Backend Engineer (m/f/d)', url: 'https://eurojobs.ai/jobs/companies/x/backend-engineer-berlin' }, board);
  assert.equal(byTitle?.how, 'title');
  assert.equal(matchOnBoard({ title: 'Cook', url: 'https://eurojobs.ai/jobs/companies/x/cook' }, board), null);
});

test('two identical titles on a board are not guessed', () => {
  const board = [
    { id: 'a', title: 'Engineer', url: 'https://x/a' },
    { id: 'b', title: 'Engineer', url: 'https://x/b' },
  ];
  assert.equal(matchOnBoard({ title: 'Engineer', url: 'https://eurojobs.ai/x/engineer' }, board), null);
});

test('suggestedQueries mention title and company', () => {
  const q = suggestedQueries({ title: 'DevOps Engineer', company: 'Qorelo', location: 'Berlin, Germany' });
  assert.match(q[0], /DevOps Engineer/);
  assert.match(q[0], /Qorelo/);
});
