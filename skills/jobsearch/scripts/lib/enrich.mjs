// Adds text-derived columns to jobs that survived every filter: language fit, summary, work-permit signals, years asked.
// Everything here only LABELS jobs.
import { jsonLdPosting, smartrecruitersDescription } from '../sources/ats.mjs';
import { cacheGet, cacheSet, sleep } from './common.mjs';
import { analyzeLanguage, languageFit } from './language.mjs';
import { visaSignals } from './signals.mjs';
import { yearsRequired } from './seniority.mjs';
import { summarize } from './summary.mjs';

// Some boards list jobs without text: SmartRecruiters, Join, Breezy. One request per posting, cached for a day,
// only for jobs that survived every filter. Join also gives the posting date, which its list lacks.
export async function loadMissingDescriptions(jobs, warnings = []) {
  const need = jobs.filter((j) => !j._desc && ['ats:smartrecruiters', 'ats:join', 'ats:breezy'].includes(j.source));
  if (need.length) console.error(`[text] reading ${need.length} postings one by one (${[...new Set(need.map((j) => j.source.slice(4)))].join(', ')})`);
  for (const j of need) {
    const [, board, pid] = j.id.split(':');
    const name = `desc-${j.source.slice(4)}-${board}-${pid}`;
    try {
      let hit = cacheGet(name, 24 * 3600 * 1000);
      if (!hit) {
        hit = j.source === 'ats:smartrecruiters' ? { text: await smartrecruitersDescription(board, pid) } : await jsonLdPosting(j.url);
        if (hit?.text) cacheSet(name, hit);
        await sleep(400);
      }
      j._desc = hit?.text ?? null;
      if (hit?.posted && !j.posted) j.posted = hit.posted;
      if (hit?.employment_type && !j.employment_type) j.employment_type = hit.employment_type;
    } catch (e) { warnings.push(`${j.company}: no text (${e.message})`); }
  }
}

export function enrichJob(j, { myGerman, details }) {
  if (details) {
    const v = visaSignals(j._desc);
    j.summary = summarize(j._desc);
    j.years_required = yearsRequired(j._desc);
    if (!j.visa_sponsorship || j.visa_sponsorship === 'unknown') j.visa_sponsorship = v.visa_sponsorship;
    j.work_auth_note = v.work_auth_note;
  }
  if (myGerman) {
    const a = analyzeLanguage(j._desc);
    Object.assign(j, {
      german_need: a.german_need, german_level: a.german_level, other_languages: a.other_languages.join(', ') || null,
      posting_language: a.posting_language, language_evidence: a.evidence, language_confidence: a.confidence, working_language: a.working_language,
    });
    j.language_fit = languageFit(a, myGerman);
  }
}
