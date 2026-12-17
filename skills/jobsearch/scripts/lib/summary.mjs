// One short sentence about the role, taken from the posting text (no AI, no network).
import { toPlain } from './language.mjs';

const ROLE = /(you will|you'll|you’ll|the role|this role|responsible|looking for|join (?:us|our|the)|we are looking|we're looking|as a |as an |your (?:mission|role)|du wirst|deine aufgaben|wir suchen|verantwortlich|als )/i;
const BOILER = /(equal opportunity|all genders|diversity|apply now|bewirb dich|find (?:more )?jobs|cookie|privacy|datenschutz)/i;

export function summarize(raw, max = 200) {
  const p = toPlain(raw).replace(/\s+/g, ' ');
  if (p.length < 60) return null;
  const sentences = p.split(/(?<=[.!?])\s+/).filter((s) => s.length > 40 && s.length < 260 && !BOILER.test(s));
  const pick = sentences.find((s) => ROLE.test(s)) ?? sentences[0] ?? p.slice(0, max);
  return pick.length > max ? `${pick.slice(0, max - 1)}…` : pick;
}
