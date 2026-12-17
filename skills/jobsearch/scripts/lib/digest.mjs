// A readable digest of a search: Markdown, HTML (print-ready) and PDF (via a locally installed Chrome/Chromium/Edge).
// No npm dependency. If no browser is found the HTML is still written and the notice says how to print it.
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FIT_TITLE = {
  fits: 'German is not a problem (nothing asked, a bonus, or at your level)',
  stretch: 'German is one level above yours',
  check: 'The ad does not say: read it',
  no: 'Asks for much more German than you have',
};
const FIT_ORDER = ['fits', 'stretch', 'check', 'no'];

export function groupJobs(jobs) {
  if (jobs.some((j) => j.language_fit)) {
    return FIT_ORDER.map((k) => ({ title: FIT_TITLE[k], jobs: jobs.filter((j) => j.language_fit === k) })).filter((g) => g.jobs.length);
  }
  const by = new Map();
  for (const j of jobs) { const k = j.source.split(':')[0]; by.set(k, [...(by.get(k) ?? []), j]); }
  return [...by.entries()].map(([k, list]) => ({ title: k === 'ats' ? 'Employer job boards' : k, jobs: list }));
}

const posted = (j) => (j.posted ? String(j.posted).slice(0, 10) : 'date unknown');
const notes = (j) => [
  j.language_evidence ? `German: ${j.language_evidence}` : null,
  j.work_auth_note ? `Permit: ${j.work_auth_note}` : null,
  j.years_required ? `${j.years_required}+ years asked` : null,
  j.open_status && j.open_status !== 'open' ? `Status: ${j.open_status}` : null,
  j.is_new === true ? 'New in this search' : null,
].filter(Boolean);

export function toMarkdown(jobs, meta) {
  const lines = [`# Job digest, ${meta.checked_at}`, '', `${jobs.length} jobs. Checked ${meta.checked_at}${jobs.some((j) => j.open_status) ? ` (open status checked ${meta.checked_at})` : '; confirm each is still open before applying'}.`, ''];
  for (const g of groupJobs(jobs)) {
    lines.push(`## ${g.title} (${g.jobs.length})`, '');
    for (const j of g.jobs) {
      lines.push(`- **[${j.title}](${j.url})**, ${j.company}${j.location ? `, ${j.location}` : ''} (${posted(j)}${j.open_status ? `, ${j.open_status}` : ''})`);
      if (j.summary) lines.push(`  ${j.summary}`);
      for (const n of notes(j)) lines.push(`  ${n}`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

const CSS = `body{font:11pt/1.4 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:46em;margin:2em auto;padding:0 1em;color:#1a1a1a}
h1{font-size:20pt;margin:0 0 .2em}h2{font-size:13pt;margin:1.6em 0 .5em;border-bottom:1px solid #ccc;padding-bottom:.2em;break-after:avoid}
.job{margin:.7em 0;break-inside:avoid}.job a{font-weight:600;color:#0b4f9c;text-decoration:none}.meta{color:#555;font-size:10pt}
.note{font-size:10pt;color:#333}p.intro{color:#555;font-size:10pt}@page{size:A4;margin:16mm}`;

export function toHtml(jobs, meta) {
  const parts = [`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Job digest ${esc(meta.checked_at)}</title><style>${CSS}</style></head><body>`,
    `<h1>Job digest, ${esc(meta.checked_at)}</h1><p class="intro">${jobs.length} jobs. ${jobs.some((j) => j.open_status) ? 'Open status checked on the date above.' : 'Confirm each is still open before applying.'}</p>`];
  for (const g of groupJobs(jobs)) {
    parts.push(`<h2>${esc(g.title)} (${g.jobs.length})</h2>`);
    for (const j of g.jobs) {
      parts.push(`<div class="job"><a href="${esc(j.url)}">${esc(j.title)}</a><div class="meta">${esc(j.company)}${j.location ? `, ${esc(j.location)}` : ''} &middot; ${esc(posted(j))}${j.open_status ? ` &middot; ${esc(j.open_status)}` : ''}</div>`);
      if (j.summary) parts.push(`<div class="note">${esc(j.summary)}</div>`);
      for (const n of notes(j)) parts.push(`<div class="note">${esc(n)}</div>`);
      parts.push('</div>');
    }
  }
  parts.push('</body></html>');
  return parts.join('\n');
}

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
export const findChrome = () => process.env.CHROME_PATH || CHROME_PATHS.find((p) => existsSync(p)) || null;

// Writes <base>.md / .html / .pdf as asked. Returns { files, notice }.
export function writeDigest(base, jobs, meta, formats) {
  const files = [];
  let notice = null;
  if (formats.includes('md')) { writeFileSync(`${base}.md`, toMarkdown(jobs, meta)); files.push(`${base}.md`); }
  if (formats.includes('html') || formats.includes('pdf')) { writeFileSync(`${base}.html`, toHtml(jobs, meta)); files.push(`${base}.html`); }
  if (formats.includes('pdf')) {
    const chrome = findChrome();
    if (!chrome) notice = `no Chrome, Chromium or Edge found for the PDF: open ${base}.html in a browser and print to PDF (or set CHROME_PATH).`;
    else {
      const r = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${base}.pdf`, pathToFileURL(`${base}.html`).href], { timeout: 60000, stdio: 'ignore' });
      if (existsSync(`${base}.pdf`)) files.push(`${base}.pdf`);
      else notice = `PDF could not be made (${r.error?.message ?? `browser exit ${r.status}`}): open ${base}.html in a browser and print to PDF.`;
    }
  }
  return { files, notice };
}
