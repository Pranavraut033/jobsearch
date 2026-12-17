import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeLanguage, languageFit } from './lib/language.mjs';

const pad = ' We are a growing team and you will work with our customers every day and with the rest of the company to grow the business. ';
const need = (t) => analyzeLanguage(t + pad);
const fit = (t, me = 'B1') => languageFit(need(t), me);

test('English ad without a German line fits', () => {
  assert.equal(need('You will own our growth channels.').german_need, 'none');
  assert.equal(fit('You will own our growth channels.'), 'fits');
});
test('German as a bonus fits, also under a "great if" heading', () => {
  assert.equal(need('Fluent English: German is a strong plus.').german_need, 'bonus');
  assert.equal(need("IT'S GREAT IF YOU HAVE: - German language skills - Experience with CRM").german_need, 'bonus');
});
test('"plus" as a conjunction is not a bonus', () => {
  assert.equal(need('German native-level with excellent writing plus English proficiency at B2.').german_need, 'strong');
});
test('CEFR level next to German is read', () => {
  const a = need('Deutsch auf C2-Niveau, Englisch auf B2-Niveau.');
  assert.deepEqual([a.german_need, a.german_level], ['strong', 'C2']);
  assert.equal(fit('German B2 required.'), 'stretch');
  assert.equal(fit('German B1 required.'), 'fits');
  assert.equal(fit('Fluent German is required.'), 'no');
});
test('words next to German describe German, not English', () => {
  assert.equal(need('German at a working level and fluent English').german_need, 'working');
});
test('"German and English" without a level needs a check', () => {
  assert.equal(fit('Strong communication skills in German and English.'), 'check');
});
test('German ad without a stated level needs a check; empty text is unknown', () => {
  const de = 'Du wirst unser Team unterstützen und mit den Kunden arbeiten. Wir bieten dir ein tolles Umfeld und die Möglichkeit, dich weiterzuentwickeln, und du bist bei uns Teil von einem Team. '.repeat(3);
  assert.equal(analyzeLanguage(de).german_need, 'ad_in_german');
  assert.equal(languageFit(analyzeLanguage(de)), 'check');
  assert.equal(languageFit(analyzeLanguage('')), 'check');
});
test('benefits and country names are not requirements', () => {
  assert.equal(need('We offer a German language learning budget and a Deutschlandticket. We operate in Germany.').german_need, 'none');
});
test('another required language is flagged', () => {
  const a = need('You are a native French speaker. German is a plus.');
  assert.deepEqual(a.other_languages, ['French']);
  assert.equal(languageFit(a), 'check');
});
