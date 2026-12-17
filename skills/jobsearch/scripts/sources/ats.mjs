// Public job-board adapters (Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio). Each adapter fetches ONE company's board and returns raw-ish jobs:
//   { id, title, location, country, work_mode, employment_type, posted, url, remote, department, _loc }
// `_loc` is every location string we know of (used for filtering, never written out).
// Only public, keyless, documented-or-widely-used JSON/XML endpoints are used. No apply endpoints.

export const UA = 'eurojobs-fetch/1.0 (personal job search script)';

async function get(url, accept = 'application/json') {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(30000) });
  if (res.status === 404) return null; // board does not exist (any more)
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

// Normalise whatever an ATS calls the contract type to one vocabulary.
export function normType(...raw) {
  const s = raw.filter(Boolean).join(' ').toLowerCase().replace(/[^a-z]+/g, ' ');
  if (!s.trim()) return null;
  if (/working student|werkstudent/.test(s)) return 'working_student';
  if (/intern|trainee|praktik/.test(s)) return 'internship';
  if (/apprentice|ausbildung/.test(s)) return 'apprenticeship';
  if (/part ?time|teilzeit/.test(s)) return 'part_time';
  if (/freelance/.test(s)) return 'freelance';
  if (/contract|temporary|fixed term|befristet/.test(s)) return 'contract';
  if (/full ?time|permanent|vollzeit|unbefristet/.test(s)) return 'full_time';
  return null;
}
const iso = (x) => {
  if (x == null || x === '') return null;
  const d = new Date(typeof x === 'string' && /^\d{4}-\d\d-\d\d \d/.test(x) ? x.replace(' UTC', 'Z').replace(' ', 'T') : x);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const mode = (s) => {
  const t = String(s ?? '').toLowerCase();
  return t.includes('remote') ? 'remote' : t.includes('hybrid') ? 'hybrid' : t.includes('site') ? 'onsite' : null;
};

// ---------- XML (Personio) ----------
const unxml = (s) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').trim();
const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? unxml(m[1]) : null;
};

// ---------- adapters ----------
const ADAPTERS = {
  async ashby(b) {
    const res = await get(`https://api.ashbyhq.com/posting-api/job-board/${b.board}`);
    if (!res) return null;
    return ((await res.json()).jobs ?? []).filter((j) => j.isListed !== false).map((j) => ({
      id: j.id,
      title: j.title,
      location: j.location ?? null,
      country: j.address?.postalAddress?.addressCountry ?? null,
      work_mode: j.isRemote ? 'remote' : mode(j.workplaceType),
      remote: !!j.isRemote || /remote/i.test(j.workplaceType ?? ''),
      employment_type: normType(j.employmentType),
      posted: iso(j.publishedAt),
      url: j.jobUrl,
      department: j.department ?? j.team ?? null,
      _loc: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean).join(' | '),
      _desc: b.withDesc ? (j.descriptionPlain ?? j.descriptionHtml ?? null) : undefined,
    }));
  },

  async greenhouse(b) {
    const res = await get(`https://boards-api.greenhouse.io/v1/boards/${b.board}/jobs${b.withDesc ? '?content=true' : ''}`);
    if (!res) return null;
    return ((await res.json()).jobs ?? []).map((j) => ({
      id: String(j.id),
      title: j.title,
      location: j.location?.name ?? null,
      country: null,
      work_mode: mode(j.location?.name),
      remote: /remote/i.test(j.location?.name ?? ''),
      employment_type: null, // not in the list endpoint
      posted: iso(j.first_published ?? j.updated_at),
      url: j.absolute_url,
      department: null,
      _loc: j.location?.name ?? '',
      _desc: b.withDesc ? (j.content ?? null) : undefined,
    }));
  },

  async lever(b) {
    const host = b.region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co';
    const res = await get(`https://${host}/v0/postings/${b.board}?mode=json`);
    if (!res) return null;
    return ((await res.json()) ?? []).map((j) => ({
      id: j.id,
      title: j.text,
      location: j.categories?.location ?? null,
      country: j.country ?? null,
      work_mode: mode(j.workplaceType),
      remote: /remote/i.test(j.workplaceType ?? ''),
      employment_type: normType(j.categories?.commitment),
      posted: iso(j.createdAt),
      url: j.hostedUrl,
      department: j.categories?.department ?? j.categories?.team ?? null,
      _loc: [j.categories?.location, ...(j.categories?.allLocations ?? [])].filter(Boolean).join(' | '),
      _desc: b.withDesc ? [j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}\n${l.content}`), j.additionalPlain].filter(Boolean).join('\n') : undefined,
    }));
  },

  async recruitee(b) {
    const res = await get(`https://${b.board}.recruitee.com/api/offers/`);
    if (!res) return null;
    return ((await res.json()).offers ?? []).filter((j) => j.status === 'published').map((j) => ({
      id: String(j.id),
      title: j.title,
      location: j.location ?? j.city ?? null,
      country: j.country_code ?? null,
      work_mode: j.remote ? 'remote' : null,
      remote: !!j.remote,
      employment_type: normType(j.employment_type_code),
      posted: iso(j.published_at ?? j.created_at),
      url: j.careers_url,
      department: j.department ?? null,
      _loc: [j.location, j.city, j.country].filter(Boolean).join(' | '),
      _desc: b.withDesc ? `${j.description ?? ''}\n${j.requirements ?? ''}` : undefined,
    }));
  },

  async workable(b) {
    const res = await get(`https://apply.workable.com/api/v1/widget/accounts/${b.board}${b.withDesc ? '?details=true' : ''}`);
    if (!res) return null;
    return ((await res.json()).jobs ?? []).map((j) => ({
      id: j.shortcode,
      title: j.title,
      location: [j.city, j.country].filter(Boolean).join(', ') || null,
      country: (j.locations?.[0]?.countryCode ?? null),
      work_mode: j.telecommuting ? 'remote' : null,
      remote: !!j.telecommuting,
      employment_type: normType(j.employment_type),
      posted: iso(j.published_on ?? j.created_at),
      url: j.url ?? j.shortlink,
      department: j.department ?? null,
      _loc: [j.city, j.state, j.country, ...(j.locations ?? []).map((l) => `${l.city ?? ''} ${l.country ?? ''}`)].filter(Boolean).join(' | '),
      _desc: b.withDesc ? (j.description ?? null) : undefined,
    }));
  },

  async smartrecruiters(b) {
    const out = [];
    for (let offset = 0; ; offset += 100) {
      const res = await get(`https://api.smartrecruiters.com/v1/companies/${b.board}/postings?limit=100&offset=${offset}`);
      if (!res) return offset === 0 ? null : out;
      const body = await res.json();
      for (const j of body.content ?? []) {
        const l = j.location ?? {};
        out.push({
          id: String(j.id),
          title: j.name,
          location: l.fullLocation ?? ([l.city, l.country?.toUpperCase()].filter(Boolean).join(', ') || null),
          country: l.country ? l.country.toUpperCase() : null,
          work_mode: l.remote ? 'remote' : l.hybrid ? 'hybrid' : null,
          remote: !!l.remote,
          employment_type: normType(j.typeOfEmployment?.label, j.typeOfEmployment?.id),
          posted: iso(j.releasedDate),
          url: `https://jobs.smartrecruiters.com/${j.company?.identifier ?? b.board}/${j.id}`,
          department: j.department?.label ?? j.function?.label ?? null,
          _loc: [l.fullLocation, l.city, l.country].filter(Boolean).join(' | '),
        });
      }
      if (!body.content?.length || offset + 100 >= (body.totalFound ?? 0)) return out;
      await new Promise((r) => setTimeout(r, 500));
    }
  },

  async personio(b) {
    const hosts = b.host ? [b.host] : [`${b.board}.jobs.personio.de`, `${b.board}.jobs.personio.com`];
    for (const h of hosts) {
      const res = await get(`https://${h}/xml`, 'application/xml');
      if (!res) continue;
      const xml = await res.text();
      if (!xml.includes('<workzag-jobs')) continue;
      return [...xml.matchAll(/<position>([\s\S]*?)<\/position>/g)].map(([, p]) => {
        const office = tag(p, 'office');
        const extra = [...p.matchAll(/<additionalOffices>([\s\S]*?)<\/additionalOffices>/g)].flatMap(([, x]) => [...x.matchAll(/<office>([\s\S]*?)<\/office>/g)].map((m) => unxml(m[1])));
        return {
          id: tag(p, 'id'),
          title: tag(p, 'name'),
          location: office,
          country: null,
          work_mode: mode(office),
          remote: /remote/i.test(office ?? ''),
          employment_type: normType(tag(p, 'schedule'), tag(p, 'employmentType')),
          posted: iso(tag(p, 'createdAt')),
          url: tag(p, 'applyUrl')?.replace(/\?.*$/, '') ?? null,
          department: tag(p, 'department'),
          _loc: [office, ...extra].filter(Boolean).join(' | '),
          _desc: b.withDesc ? [...p.matchAll(/<jobDescription>([\s\S]*?)<\/jobDescription>/g)].map(([, d]) => `${tag(d, 'name') ?? ''}\n${tag(d, 'value') ?? ''}`).join('\n') : undefined,
        };
      });
    }
    return null;
  },
};

export const SUPPORTED = Object.keys(ADAPTERS);
export const adapterFor = (atsName) => ADAPTERS[String(atsName ?? '').toLowerCase().replace(/[^a-z]/g, '')];

// SmartRecruiters' list has no text: one request per posting (only used for the jobs that survived every filter).
export async function smartrecruitersDescription(board, postingId) {
  const res = await get(`https://api.smartrecruiters.com/v1/companies/${board}/postings/${postingId}`);
  if (!res) return null;
  const sections = (await res.json()).jobAd?.sections ?? {};
  return Object.values(sections).map((x) => `${x.title ?? ''}\n${x.text ?? ''}`).join('\n');
}
