// Offline part of "find the employer's own posting page": for jobs from a job board, look up the company's
// verified board and match the job there by id or identical title. The web-search part stays an agent workflow.
import { cacheGet, cacheSet, sleep } from './common.mjs';
import { adapterFor } from '../sources/ats.mjs';
import { companyTokens, matchOnBoard } from '../resolve-links.mjs';

const nameKey = (n) => companyTokens(n).join(' ');

// Sets final_url, final_kind, match on every job. Never drops one. Returns counts.
export async function resolveOnBoards(jobs, companies, { noCache = false } = {}) {
  const bySlug = new Map();
  for (const c of companies) {
    if (!c.board || !adapterFor(c.ats)) continue;
    if (c.slug) bySlug.set(c.slug, c);
    if (nameKey(c.name)) bySlug.set(`name:${nameKey(c.name)}`, c);
  }
  const boards = new Map();
  const stats = { already_direct: 0, matched_on_board: 0, unresolved: 0 };
  for (const job of jobs) {
    job.final_url ??= null; job.final_kind ??= null; job.match ??= null;
    if (String(job.source ?? '').startsWith('ats:')) {
      Object.assign(job, { final_url: job.url, final_kind: 'company-ats', match: 'ats-mode' });
      stats.already_direct += 1;
      continue;
    }
    const b = (job.company_slug && bySlug.get(job.company_slug)) || bySlug.get(`name:${nameKey(job.company)}`);
    if (b) {
      const k = `board-${String(b.ats).toLowerCase()}-${b.board}`;
      if (!boards.has(k)) {
        let list = noCache ? null : cacheGet(k, 3600000)?.list ?? null;
        if (!list) {
          try { list = (await adapterFor(b.ats)(b)) ?? []; cacheSet(k, { list }); } catch { list = []; }
          await sleep(500);
        }
        boards.set(k, list);
      }
      const m = matchOnBoard(job, boards.get(k));
      if (m) {
        Object.assign(job, { final_url: m.job.url, final_kind: 'company-ats', match: `board-${m.how}` });
        stats.matched_on_board += 1;
        continue;
      }
    }
    stats.unresolved += 1;
  }
  return stats;
}
