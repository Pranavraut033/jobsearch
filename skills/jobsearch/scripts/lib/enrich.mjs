// Adds text-derived columns to jobs that survived every filter: language fit, summary, work-permit signals, years asked.
// Everything here only LABELS jobs.
import { smartrecruitersDescription } from '../sources/ats.mjs';
import { cacheGet, cacheSet, sleep } from './common.mjs';
import { analyzeLanguage, languageFit } from './language.mjs';
import { visaSignals } from './signals.mjs';
import { yearsRequired } from './seniority.mjs';
import { summarize } from './summary.mjs';

// SmartRecruiters' list has no text: one request per posting, cached for a day, only for surviving jobs.
export async function loadMissingDescriptions(jobs, warnings = []) {
  const need = jobs.filter((j) => !j._desc && j.source === 'ats:smartrecruiters');
  if (need.length) console.error(`[text] reading ${need.length} SmartRecruiters postings one by one`);
  for (const j of need) {
    const [, board, pid] = j.id.split(':');
    const name = `sr-desc-${board}-${pid}`;
    try {
      j._desc = cacheGet(name, 24 * 3600 * 1000) ?? null;
      if (!j._desc) {
        j._desc = await smartrecruitersDescription(board, pid);
        if (j._desc) cacheSet(name, j._desc);
        await sleep(400);
      }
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
