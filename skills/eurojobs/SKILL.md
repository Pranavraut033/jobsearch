---
name: eurojobs
description: Find IT job postings in Europe. Fetches listings from eurojobs.ai (Lightpanda headless browser or its public API) and from employers' own public job boards (Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio), then finds each job's final posting page on the employer's site or ATS. Use when the user wants to search, list, export or collect job postings, or find the original/apply page of a job they found on eurojobs.ai. No API keys needed.
---

# eurojobs

Scripts live in `scripts/` next to this file (use the "Base directory for this skill" path; call it `$SKILL`). They need Node 18 or newer. Results are written to `./out/` in the current directory as JSON and CSV. Every command is read-only: nothing is applied for, posted, or signed in.

## Pick a mode

| Goal | Command |
|---|---|
| Up to 50 jobs, read by the Lightpanda browser | `node $SKILL/scripts/fetch-jobs.mjs --location berlin --english` |
| More than 50, or `--since`, `--skill` | `node $SKILL/scripts/fetch-jobs.mjs --q python --since 7d --limit 150` (eurojobs JSON API) |
| Straight from employers' own boards (direct links) | `node $SKILL/scripts/fetch-jobs.mjs --ats $SKILL/data/companies.berlin.json --q engineer --location berlin --since 7d` |

`node $SKILL/scripts/fetch-jobs.mjs --help` lists every flag (`--type part_time`, `--remote`, `--country`, `--ats-only ashby,personio`, ...).

Why two sources: eurojobs.ai's robots.txt forbids `?page=`, `?sort=` and `?since=` URLs, so the browser mode reads only the first 50 cards and never pages. Bigger pulls use the site's documented public API (about 1 request per 15 s, per its fair-use note). ATS mode reads each employer's public board directly and filters locally; boards list the whole company, so `--location` matches any office.

## Setup (only for the browser mode)
1. `curl -fsSL https://pkg.lightpanda.io/install.sh | bash` installs Lightpanda to `~/.local/bin` (it is AGPL-3.0, not bundled here). Tell the user before running it.
2. `npm install --prefix $SKILL/scripts puppeteer-core`

API and ATS modes need neither.

## Find the final posting page
eurojobs.ai links go to its own page. To get the employer's page or ATS posting:

1. `node $SKILL/scripts/resolve-links.mjs --in out/<file>.json`
   Matches jobs against the employer's board by the id at the end of the eurojobs URL, else by identical title. Writes `<file>-resolved.json/.csv` and `<file>-todo.json` (jobs still unresolved, with suggested queries).
2. For each job in the todo file, **use your own web search** (no API key, no extra service). Per job, at most 2 or 3 searches:
   - Query with the exact title, the company and the city, e.g. `"Backend Engineer" "Acme GmbH" Berlin`. Also try `<company> careers <title>`.
   - Accept a result only if it names the company AND matches the job title (most title words). Prefer, in order: the employer's own domain, its ATS (greenhouse, lever, ashbyhq, personio, recruitee, workable, smartrecruiters, join.com, teamtailor, myworkdayjobs), then job boards (Indeed, LinkedIn, StepStone, Xing, ...).
   - A careers homepage, a search page or a different company's posting does not count. If nothing credible turns up, leave the job unresolved.
   - Open the page if you can and check it is still live (not "no longer available").
   - Send only the job title, company and city in searches. Never include anything about the user.
3. Write `found.json`: `[{"id": "<job id from the file>", "final_url": "https://...", "candidates": ["optional other urls"]}]`, then run
   `node $SKILL/scripts/resolve-links.mjs --in out/<file>-resolved.json --merge found.json`
   Each URL is classified as `company-ats`, `company-site`, `provider` or `other`.

## Rules
- Never drop a job because of a guess about fit. Filter only on what the user asked for; jobs with unknown contract type, country or date are kept (check the "kept despite unknown data" line).
- Report the link, the date checked (`checked_at`), and whether the page was confirmed open. Listings may have closed since.
- Do not apply, create accounts or contact anyone. The user does that.
- Pages that republish these listings must link to https://eurojobs.ai.
- Do not request eurojobs `/apply/`, `/out/`, `/tailor/`, `/api/` paths other than the documented `/api/v1/jobs`, or `?page=` URLs.

## Refreshing the company list
`data/companies.berlin.json` holds about 500 Berlin employers, 282 with a verified board name (checked 2026-12-17; board names are guesses verified against each ATS, so check a link before relying on it). To build one for another city (about 10 minutes, slow on purpose):
`node $SKILL/scripts/seed-companies.mjs --location munich` writes `./companies.json`. Use `--only Personio` to re-probe a single ATS.
