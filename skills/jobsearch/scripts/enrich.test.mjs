import assert from 'node:assert/strict';
import test from 'node:test';
import { applyFilters, makeJob } from './lib/common.mjs';
import { analyzeLanguage } from './lib/language.mjs';
import { compileQuery, fold } from './lib/query.mjs';
import { seniorityFromTitle, yearsRequired } from './lib/seniority.mjs';
import { visaSignals } from './lib/signals.mjs';
import { summarize } from './lib/summary.mjs';

const hay = (s) => fold(s);
test('query: AND, OR, phrase, prefix, folding', () => {
  const m = (q, h, o) => compileQuery(q, o).match(hay(h));
  assert.ok(m('social media', 'Social-Media Manager (m/w/d)'));
  assert.ok(!m('social media', 'Media Buyer'));
  assert.ok(m('growth|community', 'Community Manager'));
  assert.ok(m('engineer', 'Software Engineering Lead'));
  assert.ok(!m('"intern"', 'International Sales'));
  assert.ok(m('"intern"', 'Marketing Intern (m/f/d)'));
  assert.ok(m('', 'anything'));
  assert.ok(m('werkstudent', 'Werkstudent Marketing'));
  assert.ok(m('manager', 'Brand Manager für Köln') && m('fuer koeln'.replace('ue', 'u').replace('oe', 'o'), 'Brand Manager für Köln'));
});
test('query: pipes inside quotes stay literal and --expand adds equivalents, short ones exact', () => {
  assert.deepEqual(compileQuery('"a|b" c|d').terms, ['"a b" c', 'd']);
  const e = compileQuery('social media', { expand: true });
  assert.ok(e.terms.includes('community manager'));
  const seo = compileQuery('seo', { expand: true });
  assert.ok(seo.match(hay('SEA Manager')) && !seo.match(hay('Search Lead')));
});
test('applyFilters: exclude, level keeps unknown, text search', () => {
  const jobs = [
    makeJob({ id: '1', title: 'Senior Growth Manager', department: 'Marketing' }),
    makeJob({ id: '2', title: 'Growth Intern', department: 'Marketing' }),
    makeJob({ id: '3', title: 'Growth Manager', department: 'Marketing' }),
    makeJob({ id: '4', title: 'Product Lead', department: 'Product', _desc: 'You will run influencer campaigns for us every single day of the week.' }),
  ];
  assert.deepEqual(applyFilters(jobs, { q: 'growth', exclude: 'intern' }).kept.map((j) => j.id), ['1', '3']);
  // exclude reads the title only: department "Engineering" must not hide a marketing role
  const eng = [makeJob({ id: '5', title: 'Werkstudent Content & Brand', department: 'Engineering' })];
  assert.equal(applyFilters(eng, { q: 'content', exclude: 'engineer' }).kept.length, 1);
  assert.equal(applyFilters([makeJob({ id: '6', title: 'Backend Engineer', department: 'Marketing' })], { q: 'backend|marketing', exclude: 'engineer' }).kept.length, 0);
  const lv = applyFilters(jobs, { q: 'growth', level: 'senior' });
  assert.deepEqual(lv.kept.map((j) => j.id), ['1', '3']);
  assert.equal(lv.unknown.level, 1);
  assert.equal(applyFilters(jobs, { q: 'influencer' }).kept.length, 0);
  assert.equal(applyFilters(jobs, { q: 'influencer', in: 'text' }).kept.length, 1);
});
test('seniority from the title, EN and DE', () => {
  const t = seniorityFromTitle;
  assert.equal(t('Senior Social Media Manager'), 'senior');
  assert.equal(t('Junior Marketing Manager (m/w/d)'), 'junior');
  assert.equal(t('Werkstudent Social Media'), 'working_student');
  assert.equal(t('Praktikum Content Management'), 'intern');
  assert.equal(t('Head of Growth'), 'head');
  assert.equal(t('Teamleiter:in Digital Marketing'), 'lead');
  assert.equal(t('Leiter Marketing'), 'head');
  assert.equal(t('VP Marketing'), 'vp');
  assert.equal(t('Marketing Manager'), null);
});
test('years of experience asked', () => {
  assert.equal(yearsRequired('You bring 3+ years of experience in growth marketing, and more.'), 3);
  assert.equal(yearsRequired('Du hast mindestens 5 Jahre Berufserfahrung im Marketing und Spaß am Team.'), 5);
  assert.equal(yearsRequired('2-4 years experience with paid social campaigns across several platforms.'), 2);
  assert.equal(yearsRequired('No numbers in this text at all, just a long sentence about the team and role.'), null);
});
test('work-permit signals', () => {
  const pad = ' We are a growing team building great products for customers across Europe every day of the year. ';
  assert.equal(visaSignals(`We offer visa sponsorship and relocation support.${pad}`).visa_sponsorship, 'yes');
  assert.equal(visaSignals(`Unfortunately we are unable to sponsor visas.${pad}`).visa_sponsorship, 'no');
  assert.equal(visaSignals(`You must have the right to work in the EU.${pad}`).visa_sponsorship, 'requires_existing');
  assert.equal(visaSignals(`Nothing about permits here.${pad}`).visa_sponsorship, 'unknown');
  assert.equal(visaSignals('short').visa_sponsorship, null);
});
test('summary picks a role sentence and clips', () => {
  const s = summarize('About us: we are a company. You will own the growth channels of our product and work with the founders every day. Apply now and join our diverse team of people.');
  assert.match(s, /You will own the growth channels/);
  assert.ok(summarize('x'.repeat(30)) === null);
});
test('language: confidence and working language', () => {
  const pad = ' We are a growing team and you will work with our customers every day and with the rest of the company to grow the business. '.repeat(6);
  assert.equal(analyzeLanguage(`Fluent German (C1) is required.${pad}`).confidence, 'high');
  assert.equal(analyzeLanguage(`Our working language is English.${pad}`).working_language, 'english');
  assert.equal(analyzeLanguage(`Arbeitssprache ist Deutsch.${pad}`).working_language, 'german');
  assert.equal(analyzeLanguage('too short').confidence, 'low');
});
