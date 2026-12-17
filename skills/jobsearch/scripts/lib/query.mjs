// Query language for --q and --exclude.
//   a b        AND (every word)
//   a|b        OR  (either side; each side may itself be several words)
//   "a b"      whole-word phrase ("intern" does not match "international")
//   word       matches at the START of a word: "engineer" matches engineers / engineering
// Everything is folded (case, accents, umlauts, hyphens), so "social-media" equals "social media".
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SYNONYMS_FILE = path.join(HERE, '..', '..', 'data', 'synonyms.json');

export const fold = (s) =>
  String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss')
    .replace(/[-_/–—]+/g, ' ').replace(/[^a-z0-9+#&. ]+/g, ' ').replace(/\s+/g, ' ').trim();

// "social media|growth marketing" -> [[social, media], [growth, marketing]]; terms are { text, exact }.
export function parseQuery(q) {
  const groups = [];
  for (const part of String(q ?? '').split(/\|(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const terms = [];
    for (const m of part.matchAll(/"([^"]+)"|(\S+)/g)) {
      const text = fold(m[1] ?? m[2]);
      if (text) terms.push({ text, exact: m[1] != null });
    }
    if (terms.length) groups.push(terms);
  }
  return groups;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRe = (t) => new RegExp(`(?:^| )${escapeRe(t.text)}${t.exact ? '(?: |$)' : ''}`);

// Equivalent terms (EN + DE). Each line of synonyms.json is a list of interchangeable phrases.
export function loadSynonyms(file = SYNONYMS_FILE) {
  try { return JSON.parse(readFileSync(file, 'utf8')).groups.map((g) => g.map(fold)); } catch { return []; }
}

// Adds a group per synonym: ["social media"] with expand -> also "community manager", "social media manager", ...
export function expandGroups(groups, synonyms = loadSynonyms()) {
  const out = groups.map((g) => g);
  const have = new Set(groups.map((g) => g.map((t) => t.text).join(' ')));
  for (const g of groups) {
    const phrase = g.map((t) => t.text).join(' ');
    for (const syn of synonyms) {
      if (!syn.includes(phrase)) continue;
      for (const alt of syn) {
        if (have.has(alt)) continue;
        have.add(alt);
        out.push(parseQuery(alt)[0].map((t) => (t.text.length <= 3 ? { ...t, exact: true } : t))); // "sea" must not match "search"
      }
    }
  }
  return out;
}

// -> { match(hay), terms } ; hay must already be folded. No query = matches everything.
export function compileQuery(q, { expand = false, synonyms } = {}) {
  let groups = parseQuery(q);
  if (expand && groups.length) groups = expandGroups(groups, synonyms);
  const res = groups.map((g) => g.map(termRe));
  return {
    empty: !groups.length,
    terms: groups.map((g) => g.map((t) => (t.exact ? `"${t.text}"` : t.text)).join(' ')),
    match: (hay) => !res.length || res.some((g) => g.every((r) => r.test(hay))),
  };
}
