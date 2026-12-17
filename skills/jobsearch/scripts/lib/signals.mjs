// Work-permit / relocation signals in a posting. Labels only: never a reason to hide a job.
//   visa_sponsorship: yes | no | requires_existing | unknown
import { toPlain } from './language.mjs';

const NO = /(no visa sponsorship|not (?:able|in a position) to (?:offer |provide )?(?:visa )?sponsor\w*|unable to sponsor|cannot sponsor|can't sponsor|do(?:es)? not (?:offer |provide )?(?:visa )?sponsor\w*|without (?:the need for )?(?:visa )?sponsorship|keine visa\S*|kein visa\S*|keine arbeitsgenehmigung)/i;
const EXISTING = /((?:must|need to|have to|should)\s+(?:already\s+)?(?:have|hold|possess)\s+(?:the\s+)?(?:legal\s+)?(?:right|permission|authori[sz]ation|work (?:permit|authori[sz]ation))\s*(?:to work)?[^.;]{0,60}|(?:valid\s+)?work (?:permit|authori[sz]ation) (?:is )?required[^.;]{0,50}|right to work in (?:the )?(?:eu|european union|germany)[^.;]{0,40}|eu (?:citizen\w*|work permit)[^.;]{0,50}|(?:gültige\w*\s+)?arbeitserlaubnis[^.;]{0,50}|aufenthaltstitel[^.;]{0,50}|arbeitsgenehmigung[^.;]{0,50}|eu-?staatsbürger\w*[^.;]{0,40})/i;
const YES = /(visa sponsorship (?:is )?(?:available|provided|offered|possible)|we (?:can |will |do )?(?:sponsor|support)(?: your)? (?:a )?(?:visa|work permit|relocation|blue card)[^.;]{0,50}|(?:we )?offer (?:visa|relocation)[^.;]{0,50}|relocation (?:support|package|assistance|budget|bonus|help)[^.;]{0,40}|blue card[^.;]{0,50}|visa (?:support|assistance)[^.;]{0,40}|visum\S* ?(?:sponsoring|unterstützung)[^.;]{0,40}|umzugs\w* ?(?:unterstützung|hilfe|pauschale)[^.;]{0,40}|we hire (?:internationally|worldwide|from abroad)[^.;]{0,40})/i;

export function visaSignals(raw) {
  const t = toPlain(raw).replace(/\s+/g, ' ');
  if (t.length < 80) return { visa_sponsorship: null, work_auth_note: null };
  const clip = (m) => m[0].trim().slice(0, 140);
  let m;
  if ((m = t.match(NO))) return { visa_sponsorship: 'no', work_auth_note: clip(m) };
  if ((m = t.match(YES))) return { visa_sponsorship: 'yes', work_auth_note: clip(m) };
  if ((m = t.match(EXISTING))) return { visa_sponsorship: 'requires_existing', work_auth_note: clip(m) };
  return { visa_sponsorship: 'unknown', work_auth_note: null };
}
