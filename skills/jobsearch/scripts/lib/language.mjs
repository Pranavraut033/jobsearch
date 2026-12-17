// Language check for a posting: what language is the ad written in, and how much German does it ask for?
// Pure text rules, no network. Nothing here drops a job: it only labels it (see `languageFit`).
//
//   posting_language   en | de | unknown
//   german_need        none | bonus | basic | working | strong | required_unspecified | ad_in_german | unknown
//   german_level       explicit CEFR code found next to "German" (A1..C2) or null
//   other_languages    other languages the ad seems to require (French, Dutch, ...)
//   evidence           the sentence the decision rests on
//   confidence         high | low (low: short text, German ad without a level, unclear wording)
//   working_language   english | german | null when the ad says which language the team works in

export const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const rank = (c) => CEFR.indexOf(String(c).toUpperCase()) + 1;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };
export function toPlain(html) {
  return String(html ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>') // Greenhouse double-escapes its HTML
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div|li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#?[a-z0-9]+);/gi, (m, e) => ENTITIES[e.toLowerCase()] ?? m)
    .replace(/[ \t\r\f\v ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim();
}

const DE_WORDS = new Set('und der die das mit für von ist wir sie ein eine im zu den auf bei als oder du dein deine deiner unser unsere werden haben nicht auch sich es aus nach über dich uns dir bist hast wirst'.split(' '));
const EN_WORDS = new Set('and the of to a in for with you we our is are will be your on as or an that this have by from at who what it'.split(' '));
export function detectLanguage(text) {
  const words = String(text ?? '').slice(0, 4000).toLowerCase().match(/[a-zäöüß]+/g) ?? [];
  if (words.length < 40) return 'unknown';
  let de = 0;
  let en = 0;
  for (const w of words) { if (DE_WORDS.has(w)) de += 1; if (EN_WORDS.has(w)) en += 1; }
  if (de + en < 8) return 'unknown';
  return de > en * 1.2 ? 'de' : 'en';
}

// "German" as a language. Not Germany, not "German Telekom", not "deutschen Medienlandschaft".
const GERMAN = /\b(?:german(?!y)|deutsch(?:kenntnis\w*|sprachig\w*|e[rn]?\s+sprach\w*|e\s+sprache)|deutsch(?![a-zäöüß]))/i;
const NOT_A_REQUIREMENT = /(find (?:more )?(?:english[- ]speaking )?jobs in germany|language (?:learning|courses|classes|reimbursement|budget)|learning budget|german (?:courses|classes|lessons)|deutschlandticket)/i;
const BONUS = /\b(?:(?:a|is|are|be|ein|big|strong|real|huge)\s+plus|plus point|bonus|nice[- ]to[- ]have|advantage|advantageous|beneficial|desirable|preferred|a plus|great if|would be great|wünschenswert|von vorteil|vorteilhaft|idealerweise|ideally|gerne|not required|not necessary|nicht erforderlich|nicht notwendig|no german|keine deutsch)\b/i;
const STRONG = /\b(?:c1|c2|native|mother tongue|muttersprach\w*|fluent|fluency|fließend\w*|fliessend\w*|verhandlungssicher\w*|business[- ]fluent|excellent|exzellent\w*|ausgezeichnet\w*|perfect|professional|very good|sehr gut\w*|fundiert\w*|stilsicher\w*|proficient|proficiency|advanced|first[- ]language)\b/i;
const MID = /\b(?:b2|working (?:level|knowledge|proficiency)|good|solid|intermediate|gut(?:e|es|en)?|arbeitsniveau|mid[- ]level)\b/i;
const LOW = /\b(?:a1|a2|b1|basic|basics|grundkenntnis\w*|conversational|beginner|anfänger\w*|rudimentary|some german|etwas deutsch)\b/i;
// "German-speaking market" is about customers, not about the candidate.
const MARKET_ONLY = /(?:market|region|countries|country|customers|clients|companies|firms|area|world|states)\b/i;
const SKILL_WORDS = /(?:skills?|speaker|speak|spoken|written|fluent|proficien|level|kenntnis|sprach|sprich|communicat|kommuniz|write|writing|native|c1|c2|b1|b2|a2|required|must|both|and english|und englisch)/i;

const LANGS = ['French', 'Dutch', 'Italian', 'Spanish', 'Portuguese', 'Polish', 'Turkish', 'Arabic', 'Japanese', 'Czech', 'Swedish', 'Danish', 'Norwegian', 'Finnish', 'Hungarian', 'Romanian', 'Russian', 'Ukrainian', 'Hindi', 'Mandarin', 'Chinese', 'Korean'];
const OTHER = new RegExp(`\\b(${LANGS.join('|')})(?:-speaking)?\\b`, 'i');
const OTHER_NEED = /(?:native|fluent|fluency|required|mandatory|must|c1|c2|proficien|speaking (?:team|candidate)|-speaking|muttersprach|fließend|verhandlungssicher|essential)/i;

function segments(text) {
  const segs = [];
  for (const line of text.split('\n')) {
    for (const s of line.split(/(?<=[.!?;])\s+|\s[-–•·|]\s|\s•\s/)) {
      const t = s.trim();
      if (t) segs.push(t);
    }
  }
  return segs;
}

// Level named for German inside one segment. The CEFR code closest after the word "German" wins ("Deutsch C2, Englisch B2").
const windowAround = (seg) => {
  const gi = Math.max(0, seg.search(GERMAN));
  return seg.slice(Math.max(0, gi - 70), gi + 110);
};
function levelOf(seg) {
  const gi = seg.search(GERMAN);
  const after = [...seg.slice(gi).matchAll(/\b([abc][12])\b/gi)].find((m) => m.index < 45);
  const before = [...seg.slice(0, gi).matchAll(/\b([abc][12])\b/gi)].reverse().find((m) => gi - m.index < 30);
  const code = (after ?? before)?.[1]?.toUpperCase();
  if (code && rank(code)) return { need: rank(code) >= 5 ? 'strong' : rank(code) === 4 ? 'working' : 'basic', cefr: code };
  // Words right next to "German" describe German ("German at a working level and fluent English" -> working).
  const gm = seg.match(GERMAN);
  const tail = seg.slice(gi + (gm?.[0].length ?? 0), gi + 45).split(/\b(?:english|englisch)\b|\s(?:and|und|&)\s/i)[0];
  const head = seg.slice(Math.max(0, gi - 35), gi).split(/\b(?:english|englisch)\b/i).pop();
  const near = `${head} ${tail}`;
  for (const [re, need] of [[STRONG, 'strong'], [LOW, 'basic'], [MID, 'working']]) if (re.test(near)) return { need, cefr: null };
  if (STRONG.test(seg)) return { need: 'strong', cefr: null };
  if (LOW.test(seg)) return { need: 'basic', cefr: null };
  if (MID.test(seg)) return { need: 'working', cefr: null };
  return null;
}

const SEVERITY = { none: 0, bonus: 1, basic: 2, working: 3, required_unspecified: 4, strong: 5 };

const WORK_EN = /(working language (?:is|will be) english|english (?:is )?(?:our |the )?(?:working|company|corporate|office|team) language|english[- ]speaking (?:team|environment|workplace|company)|(?:team|company) (?:communicat\w+|works?) (?:is |in )?english|we speak english|arbeitssprache (?:ist )?englisch|no german (?:is )?(?:required|needed)|german (?:is )?not (?:required|needed))/i;
const WORK_DE = /(working language (?:is|will be) german|arbeitssprache (?:ist )?deutsch|(?:team|unternehmens)sprache (?:ist )?deutsch)/i;
export function workingLanguage(text) {
  if (WORK_EN.test(text)) return 'english';
  if (WORK_DE.test(text)) return 'german';
  return null;
}

export function analyzeLanguage(raw) {
  const text = toPlain(raw);
  if (text.length < 80) return { posting_language: 'unknown', german_need: 'unknown', german_level: null, other_languages: [], evidence: null, confidence: 'low', working_language: null };
  const posting_language = detectLanguage(text);
  const segs = segments(text);
  let best = { need: 'none', cefr: null, evidence: null };
  const other = new Set();
  let marketMention = null;
  for (const [i, seg] of segs.entries()) {
    if (NOT_A_REQUIREMENT.test(seg)) continue;
    const ctx = i > 0 && /:\s*$/.test(segs[i - 1]) ? `${segs[i - 1]} ${seg}` : seg; // "It is great if you have: - German"
    if (GERMAN.test(seg)) {
      let found;
      const win = windowAround(seg);
      const lead = i > 0 && /:\s*$/.test(segs[i - 1]) ? `${segs[i - 1]} ` : '';
      if (BONUS.test(win) || (lead && BONUS.test(lead))) found = { need: 'bonus', cefr: levelOf(seg)?.cefr ?? null };
      else if (levelOf(win) ?? levelOf(seg)) found = levelOf(win) ?? levelOf(seg);
      else if (MARKET_ONLY.test(win) && !SKILL_WORDS.test(win)) { marketMention ??= seg; continue; }
      else if (SKILL_WORDS.test(win) || /\b(?:and|und)\s+(?:english|englisch)|(?:english|englisch)\s+(?:and|und)/i.test(win)) found = { need: 'required_unspecified', cefr: null };
      else { marketMention ??= seg; continue; }
      if (SEVERITY[found.need] > SEVERITY[best.need]) best = { ...found, evidence: win.trim() };
    }
    const o = seg.match(OTHER);
    if (o && OTHER_NEED.test(seg) && !BONUS.test(ctx) && !GERMAN.test(seg)) other.add(o[1][0].toUpperCase() + o[1].slice(1).toLowerCase());
  }
  let german_need = best.need;
  let evidence = best.evidence;
  if (german_need === 'none' && posting_language === 'de') german_need = 'ad_in_german';
  if (german_need === 'none' && marketMention) evidence = `German market mentioned: ${marketMention}`;
  if (evidence && evidence.length > 220) evidence = `${evidence.slice(0, 217)}...`;
  const high = ['strong', 'working', 'basic', 'bonus'].includes(german_need) || (german_need === 'none' && text.length >= 600 && posting_language === 'en' && !marketMention);
  return { posting_language, german_need, german_level: best.cefr, other_languages: [...other], evidence, confidence: high ? 'high' : 'low', working_language: workingLanguage(text) };
}

// How well does a posting fit someone with `myLevel` German (A1..C2)?  Labels only, never a reason to hide a job.
//   fits     nothing asked, a bonus, or a level at or below yours
//   stretch  one CEFR step above yours (B2 for a B1 speaker)
//   no       two or more steps above (C1/C2/fluent/native for B1)
//   check    the ad does not say (German-language ad, "German and English", no description, another language needed)
export function languageFit(a, myLevel = 'B1') {
  const me = rank(myLevel);
  if (!me) throw new Error(`--my-german must be one of ${CEFR.join(', ')}`);
  const need = a.german_need;
  let fit;
  if (need === 'none' || need === 'bonus') fit = 'fits';
  else if (need === 'unknown' || need === 'ad_in_german' || need === 'required_unspecified') fit = 'check';
  else {
    const want = a.german_level ? rank(a.german_level) : need === 'basic' ? 3 : need === 'working' ? 4 : 5;
    fit = want <= me ? 'fits' : want === me + 1 ? 'stretch' : 'no';
  }
  if (a.other_languages?.length && (fit === 'fits' || fit === 'stretch')) fit = 'check';
  return fit;
}

export const FIT_ORDER = { fits: 0, stretch: 1, check: 2, no: 3 };
