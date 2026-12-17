// Shared pieces for all sources: record shape, local filters, de-duplication, cache, output.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toPlain } from './language.mjs';
import { compileQuery, fold as qfold } from './query.mjs';
import { seniorityFromTitle } from './seniority.mjs';

export const UA = 'jobsearch-plugin/1.0 (personal job search script)';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const today = () => new Date().toISOString().slice(0, 10);

// Output columns. Sources may also set `_loc`, `_text` and `remote` (used for filtering, never written).
export const FIELDS = [
  'id', 'title', 'company', 'company_slug', 'location', 'country', 'work_mode', 'seniority',
  'employment_type', 'department', 'salary', 'visa_sponsorship', 'english_speaking', 'posted', 'last_verified_at',
  'url', 'source', 'checked_at', 'also_on',
];
// Added when --my-german is used.
export const LANG_FIELDS = ['language_fit', 'german_need', 'german_level', 'language_confidence', 'working_language', 'other_languages', 'posting_language', 'language_evidence'];
export const DETAIL_FIELDS = ['summary', 'work_auth_note', 'years_required'];
export const VERIFY_FIELDS = ['open_status', 'verified_at'];
export const STATE_FIELDS = ['first_seen', 'is_new'];
export const RESOLVE_FIELDS = ['final_url', 'final_kind', 'match'];
export const makeJob = (p) => ({ ...Object.fromEntries(FIELDS.map((f) => [f, null])), checked_at: today(), ...p });

// Lower number = more authoritative source. Used to pick which duplicate to keep.
export const SOURCE_RANK = (source) => (String(source).startsWith('ats:') ? 0 : source === 'arbeitnow' ? 1 : source === 'remotive' ? 2 : 3);

// ---------- filters ----------
export const SINCE_DAYS = { '24h': 1, '3d': 3, '7d': 7, '30d': 30 };
const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Filters run locally on every source. A job with UNKNOWN country/type/date is kept (never dropped on a guess)
// and counted in `unknown` so the caller can say so.
export function applyFilters(jobs, f) {
  if (f.since && !SINCE_DAYS[f.since]) throw new Error('--since must be one of 24h, 3d, 7d, 30d');
  const include = compileQuery(f.q, { expand: f.expand });
  const exclude = compileQuery(f.exclude);
  const levels = f.level ? String(f.level).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : null;
  const locWant = f.location && f.location !== 'remote' ? fold(f.location).replace(/-/g, ' ') : null;
  const wantRemote = Boolean(f.remote || f.location === 'remote');
  const cc = f.country?.toUpperCase();
  const countryName = cc ? fold(new Intl.DisplayNames('en', { type: 'region' }).of(cc)) : null;
  const cutoff = f.since ? Date.now() - SINCE_DAYS[f.since] * 86400000 : null;
  const unknown = { country: 0, type: 0, posted: 0, level: 0 };
  const kept = [];
  for (const j of jobs) {
    if (j._prefiltered) { kept.push(j); continue; } // the source already applied these filters server-side
    const base = j._text ?? `${j.title ?? ''} ${j.department ?? ''}`;
    const hay = qfold(f.in === 'text' && j._desc ? `${base} ${toPlain(j._desc)}` : base);
    if (!j._skipQ && !include.match(hay)) continue; // _skipQ: source searched the full text server-side
    // --exclude looks at the title only (plus the text with --in text): a department like "Engineering" must not hide a marketing role.
    if (!exclude.empty && exclude.match(qfold(f.in === 'text' && j._desc ? `${j.title ?? ''} ${toPlain(j._desc)}` : (j.title ?? '')))) continue;
    j.seniority ??= seniorityFromTitle(j.title);
    if (levels) {
      if (j.seniority && !levels.includes(String(j.seniority).toLowerCase().replace(/[- ]/g, '_'))) continue;
      if (!j.seniority) unknown.level += 1;
    }
    if (wantRemote && !j.remote) continue;
    const loc = fold(j._loc ?? j.location).replace(/-/g, ' ');
    if (locWant && loc && !loc.includes(locWant)) continue;
    if (cc) {
      const known = fold(j.country);
      if (known) {
        if (known !== cc.toLowerCase() && known !== countryName) continue;
      } else if (!loc.includes(countryName)) unknown.country += 1;
    }
    if (f.type) {
      if (j.employment_type && j.employment_type !== f.type) continue;
      if (!j.employment_type) unknown.type += 1;
    }
    if (cutoff) {
      if (j.posted && Date.parse(j.posted) < cutoff) continue;
      if (!j.posted) unknown.posted += 1;
    }
    kept.push(j);
  }
  return { kept, unknown };
}

// ---------- de-duplication ----------
const NOISE = new Set(['m', 'f', 'd', 'w', 'x', 'gn', 'mwd', 'wmd', 'fmd', 'fmx', 'all', 'genders', 'gmbh', 'ag', 'se', 'kg', 'inc', 'ltd', 'llc']);
const key = (j) => `${fold(j.company).split(/[^a-z0-9]+/).filter((w) => w && !NOISE.has(w)).join(' ')}|${fold(j.title).split(/[^a-z0-9]+/).filter((w) => w && !NOISE.has(w)).join(' ')}`;

// Same id, or same company + title: keep the most authoritative source, list the others in `also_on`.
export function dedupe(jobs) {
  const byId = new Map();
  for (const j of jobs) if (!byId.has(j.id)) byId.set(j.id, j);
  const groups = new Map();
  for (const j of byId.values()) {
    const k = key(j);
    if (!k.startsWith('|') && !k.endsWith('|')) {
      const g = groups.get(k) ?? [];
      g.push(j);
      groups.set(k, g);
    } else groups.set(`${k}#${j.id}`, [j]);
  }
  const out = [];
  for (const g of groups.values()) {
    g.sort((a, b) => SOURCE_RANK(a.source) - SOURCE_RANK(b.source) || (Date.parse(b.posted) || 0) - (Date.parse(a.posted) || 0));
    const [best, ...rest] = g;
    if (rest.length) best.also_on = rest.map((r) => `${r.source}: ${r.url}`).join(' ; ');
    out.push(best);
  }
  return out;
}

// ---------- cache (polite to small public APIs) ----------
export const cacheDir = () => process.env.JOBSEARCH_CACHE || path.join(os.homedir(), '.cache', 'jobsearch');
export function cacheGet(name, ttlMs) {
  const f = path.join(cacheDir(), `${name}.json`);
  if (!existsSync(f) || Date.now() - statSync(f).mtimeMs > ttlMs) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}
export function cacheSet(name, data) {
  mkdirSync(cacheDir(), { recursive: true });
  writeFileSync(path.join(cacheDir(), `${name}.json`), JSON.stringify(data));
}

// ---------- output ----------
const csvCell = (x) => {
  if (x == null) return '';
  const s = String(x);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export function writeOutputs(dir, label, meta, jobs, fields = FIELDS, { json = true, csv = true } = {}) {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const base = path.join(dir, `jobs-${stamp}-${label}`);
  const rows = jobs.map((j) => Object.fromEntries(fields.map((f) => [f, j[f] ?? null])));
  if (json) writeFileSync(`${base}.json`, `${JSON.stringify({ meta, jobs: rows }, null, 2)}\n`);
  if (csv) writeFileSync(`${base}.csv`, `${[fields.join(','), ...rows.map((r) => fields.map((f) => csvCell(r[f])).join(','))].join('\n')}\n`);
  return base;
}
