import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { detectBoard } from './add-company.mjs';
import { slugVariants } from './lib/probe.mjs';
import { adapterFor, jsonLdPosting, SUPPORTED } from './sources/ats.mjs';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const respond = (routes) => {
  globalThis.fetch = async (url) => {
    const body = Object.entries(routes).find(([k]) => String(url).includes(k))?.[1];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  };
};

const RSS = `<?xml version="1.0"?><rss xmlns:tt="http://teamtailor.com/locations"><channel>
<item><guid>g1</guid><title>Growth Manager</title><description><![CDATA[<p>Own paid social. German is a plus.</p>]]></description>
<pubDate>Tue, 15 Dec 2026 09:00:00 +0000</pubDate><link>https://acme.teamtailor.com/jobs/123-growth-manager</link>
<remoteStatus>hybrid</remoteStatus><tt:department>Marketing</tt:department>
<tt:locations><tt:location><tt:name>HQ</tt:name><tt:city>Berlin</tt:city><tt:country>Germany</tt:country></tt:location></tt:locations></item></channel></rss>`;

test('teamtailor RSS is parsed', async () => {
  respond({ 'acme.teamtailor.com/jobs.rss': RSS });
  const [j] = await adapterFor('teamtailor')({ board: 'acme', withDesc: true });
  assert.equal(j.id, '123');
  assert.equal(j.title, 'Growth Manager');
  assert.equal(j.work_mode, 'hybrid');
  assert.equal(j.department, 'Marketing');
  assert.match(j._loc, /Berlin/);
  assert.match(j._desc, /paid social/);
  assert.equal(adapterFor('teamtailor') && await adapterFor('teamtailor')({ board: 'nope' }), null);
});

test('breezy JSON is parsed and has no list text', async () => {
  respond({ 'acme.breezy.hr/json': [{ id: 'abc', name: 'CRM Manager', type: { id: 'fullTime', name: 'Full-Time' }, location: { city: 'Berlin', country: { id: 'DE', name: 'Germany' }, is_remote: false }, published_date: '2026-12-01T10:00:00Z', url: 'https://acme.breezy.hr/p/abc-crm', department: 'Growth' }] });
  const [j] = await adapterFor('breezy')({ board: 'acme', withDesc: true });
  assert.equal(j.id, 'abc');
  assert.equal(j.employment_type, 'full_time');
  assert.equal(j.country, 'DE');
  assert.equal(j._desc, undefined);
});

const JOIN_LIST = `<script type="application/ld+json">{"@type":"Organization","name":"Acme"}</script>
<a href="https://join.com/companies/acme/111-social-media-manager"><div><span>Social Media Manager</span><span>Berlin</span><span>Full-time</span><span>Marketing</span></div></a>`;

test('join company page lists jobs; unknown company is null', async () => {
  respond({ 'join.com/companies/acme?page=2': '<html></html>', 'join.com/companies/acme': JOIN_LIST });
  const jobs = await adapterFor('join')({ board: 'acme', maxPages: 2 });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, '111');
  assert.equal(jobs[0].posted, null);
  respond({});
  assert.equal(await adapterFor('join')({ board: 'ghost' }), null);
});

test('job page JSON-LD gives text and date', async () => {
  respond({ '/p/abc': `<script type="application/ld+json">{"@type":"JobPosting","title":"CRM Manager","description":"<p>Build lifecycle.</p>","datePosted":"2026-12-01","employmentType":"FULL_TIME"}</script>` });
  const r = await jsonLdPosting('https://acme.breezy.hr/p/abc');
  assert.match(r.text, /lifecycle/);
  assert.equal(r.posted.slice(0, 10), '2026-12-01');
  assert.equal(r.employment_type, 'full_time');
});

test('board URLs are recognised', () => {
  assert.deepEqual(detectBoard('https://acme.teamtailor.com/jobs'), { ats: 'teamtailor', board: 'acme' });
  assert.deepEqual(detectBoard('https://acme.breezy.hr/'), { ats: 'breezy', board: 'acme' });
  assert.deepEqual(detectBoard('https://join.com/companies/ionos'), { ats: 'join', board: 'ionos' });
  assert.ok(['teamtailor', 'breezy', 'join'].every((a) => SUPPORTED.includes(a)));
});

test('slug variants drop legal forms and try hyphen forms', () => {
  assert.deepEqual(slugVariants('Ionos SE').slice(0, 3), ['ionos', 'ionosse', 'ionos-se']);
  assert.ok(slugVariants('Müller & Söhne GmbH').includes('mueller-and-soehne'));
});
