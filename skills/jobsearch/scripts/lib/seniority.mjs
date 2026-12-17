// Seniority from the job title (English + German), and years of experience asked for in the text.
// Returns null when the title says nothing: a missing label is never a reason to drop a job.
import { toPlain } from './language.mjs';

export const LEVELS = ['working_student', 'intern', 'junior', 'mid', 'senior', 'lead', 'head', 'director', 'vp', 'c_level'];

const RULES = [
  ['working_student', /\b(werkstudent\w*|working student|student assistant|studentische\w*)\b/i],
  ['intern', /\b(intern|internship|praktik\w*|trainee|ausbildung|azubi|apprentice\w*|dual student\w*|dualstudent\w*)\b/i],
  ['c_level', /\b(ceo|cto|cfo|coo|cmo|cpo|chief|geschäftsführ\w*)\b/i],
  ['vp', /\b(vp|vice president|svp|evp)\b/i],
  ['director', /\b(director|direktor\w*|bereichsleit\w*)\b/i],
  ['head', /\b(head of|head,|leiter\w*|leitung|abteilungsleit\w*)\b/i],
  ['lead', /\b(team ?lead\w*|teamleit\w*|lead|principal|staff|group manager)\b/i],
  ['senior', /\b(senior|sr\.?|erfahren\w*|expert)\b/i],
  ['junior', /\b(junior|jr\.?|entry[- ]level|berufseinsteiger\w*|einsteiger\w*|graduate|nachwuchs\w*)\b/i],
  ['mid', /\b(mid[- ]level|mid|intermediate)\b/i],
];

// "Teamleiter" is a lead, not a head; "Team Lead, Growth" before "Head" rules are why lead sits above senior but below head.
export function seniorityFromTitle(title) {
  const t = String(title ?? '');
  for (const [name, re] of RULES) {
    if (name === 'head' && /\bteamleit\w*|team ?lead\w*/i.test(t)) continue;
    if (re.test(t)) return name;
  }
  return null;
}

// "3+ years", "mindestens 5 Jahre Berufserfahrung", "2-4 years": the lowest number is the minimum.
export function yearsRequired(text) {
  const t = toPlain(text);
  const found = [];
  for (const m of t.matchAll(/(\d{1,2})\s*(?:\+|-\s*\d{1,2}|to\s*\d{1,2}|bis\s*\d{1,2})?\s*(?:years?|yrs|jahre\w*)(?:'|’)?\s*(?:of\s+)?(?:\w+\s+){0,3}?(?:experience|erfahrung|berufserfahrung|relevant|in)/gi)) found.push(Number(m[1]));
  for (const m of t.matchAll(/(?:mindestens|min\.?|at least|minimum(?: of)?)\s*(\d{1,2})\s*(?:years?|jahre\w*)/gi)) found.push(Number(m[1]));
  const ok = found.filter((n) => n >= 1 && n <= 20);
  return ok.length ? Math.min(...ok) : null;
}
