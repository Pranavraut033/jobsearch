---
name: jobsearch
description: Search job postings across reputable sources and export them as JSON/CSV. Primary sources are employers' own public job boards (Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy, Join), Arbeitnow and Remotive; eurojobs.ai is an optional secondary source. Supports OR/exclude queries, German-level fit labels, open checks, new-since-last-run, and a Markdown/PDF digest. Also finds each job's final posting page on the employer's site or ATS using the agent's own web search. Use when the user wants to find, list, collect or export job postings, track a company's openings, or locate the original apply page of a job. No API keys needed.
---

# jobsearch

Scripts live in `scripts/` next to this file (use the "Base directory for this skill" path; call it `$SKILL`). Node 18+ is the only requirement. Results go to `./out/` in the current directory as JSON and CSV. Everything is read-only: nothing is applied for, posted, or signed in.

## Sources (ranked)
| Rank | Source | What it is |
|---|---|---|
| 1 | `ats` | Employers' own public boards, from a companies file. Direct links, most authoritative. Bundled: `data/companies.berlin.json` (about 350 Berlin employers with a board); every `data/companies.*.json` you add is read too. Supported vendors: Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy, Join. Workday is not supported. |
| 2 | `arbeitnow` | Arbeitnow job board (Germany), free public API, newest first. |
| 3 | `remotive` | Remote jobs only; its API allows about 4 calls a day, so results are cached for 6 h. Added by `--remote`. The public feed is only a small sample (about 12 jobs, checked 2026-12-17) and ignores search; `--q` is applied locally. |
| 4 | `eurojobs` | eurojobs.ai, an aggregator. Secondary, opt-in with `--source eurojobs`. |

Indeed, LinkedIn, StepStone and Xing have no public API and forbid scraping: never scrape them. Use web search for them (see below).

## Search
```bash
node $SKILL/scripts/search-jobs.mjs --location berlin --q engineer --since 7d
node $SKILL/scripts/search-jobs.mjs --location berlin --type part_time
node $SKILL/scripts/search-jobs.mjs --remote --q python --limit 100
node $SKILL/scripts/search-jobs.mjs --source ats --ats-only ashby,personio --q "data engineer"
```
Query syntax: words = AND, `|` = OR, `"quoted"` = phrase, `--exclude "intern|werkstudent"`, `--expand` adds EN+DE equivalents, `--in text` searches descriptions. Useful extras: `--level`, `--summary` (summary + work-permit wording), `--verify` (open/closed/unknown), `--name <search> --only-new` (what is new since this search last ran), `--skip-urls <file>` (leave out what the user already tracks), `--resolve`, `verify-open.mjs --in <file>` (open check on an existing results file), `--format md,pdf` (readable digest). Before drafting applications, check the user's own tracker for duplicates; the script cannot see it, so pass an export with `--skip-urls` if one exists.

`--help` lists everything. Filters run locally on every source, and **jobs with unknown country, contract type or date are kept** (the run prints how many), never dropped on a guess. Duplicates across sources are merged: the employer-board copy wins and the others are listed in `also_on`.

Notes: `--location` matches any office of a job. Remotive jobs are remote and often limited to a region, so `--location berlin --remote` only keeps those whose text mentions Berlin. Greenhouse does not publish contract types, so `--type` keeps all Greenhouse jobs.

## Add or discover employers
- One company: `node $SKILL/scripts/add-company.mjs <careers-url> --name "Acme" --file companies.json`, then `--companies companies.json` when searching. Works for Greenhouse, Ashby, Lever, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy and Join URLs, or a company homepage that links to its job board; the board is verified before it is saved.
- Missing boards for employers already listed: `node $SKILL/scripts/find-boards.mjs --only join,teamtailor` (slow, about 2 requests per second at most; guesses from company names).
- Employers anywhere in Germany, from what Arbeitnow currently advertises: `node $SKILL/scripts/discover-companies.mjs --from arbeitnow --file $SKILL/data/companies.de.json` (slow: about 20 s per company with no board; resumable; `--limit` to cap; a board counts only if it has a job in Germany). Not bundled: the result is a name-based guess list, so look it over (check `open_jobs` and `germany_jobs`) before relying on it.
- Bulk discovery for a city via eurojobs (optional): `node $SKILL/scripts/seed-from-eurojobs.mjs --location munich` (about 10 minutes; reads eurojobs.ai's API slowly and guesses board names, so spot-check links).

## Secondary source: eurojobs.ai
`--source eurojobs` reads eurojobs.ai. Browser mode uses the [Lightpanda](https://github.com/lightpanda-io/browser) headless browser and returns the first 50 results only (the site's robots.txt forbids paging). `--eurojobs-mode api` uses its public API for more (1 request per 15 s). Browser setup: `curl -fsSL https://pkg.lightpanda.io/install.sh | bash` (AGPL-3.0, tell the user before installing) and `npm install --prefix $SKILL/scripts puppeteer-core`. Eurojobs-only flags: `--english --visa --salary --relocation --role --level --skill`.

## Find the final posting page
Results from Arbeitnow, Remotive and eurojobs link to those sites. To reach the employer's own page or ATS:
1. `node $SKILL/scripts/resolve-links.mjs --in out/<file>.json` marks jobs that already link to an employer board, matches others to the employer's board (by id at the end of the URL, else identical title), and writes `<file>-resolved.json/.csv` plus `<file>-todo.json` with suggested queries for the rest.
2. For each job in the todo file, **use your own web search** (no API key). At most 2 or 3 searches per job:
   - Query the exact title, company and city, e.g. `"Backend Engineer" "Acme GmbH" Berlin`; also `<company> careers <title>`.
   - Accept a result only if it names the company AND matches the job title. Prefer the employer's domain, then its ATS (greenhouse, lever, ashbyhq, personio, recruitee, workable, smartrecruiters, join.com, teamtailor, myworkdayjobs), then big boards (Indeed, LinkedIn, StepStone, Xing).
   - A careers homepage, a search page or another company's posting does not count. If nothing credible turns up, leave it unresolved.
   - Open the page if you can and check it is still live.
   - Searches contain only the job title, company and city. Never anything about the user.
3. Write `found.json`: `[{"id": "<job id>", "final_url": "https://...", "candidates": ["optional"]}]`, then
   `node $SKILL/scripts/resolve-links.mjs --in out/<file>-resolved.json --merge found.json`. Each URL is classified `company-ats`, `company-site`, `provider` or `other`.

## Rules
- Filter only on what the user asked for. Report the link, the date checked (`checked_at`) and whether the page was confirmed open.
- Do not apply, create accounts, sign in or contact anyone; the user does that.
- Keep source terms: link back to Arbeitnow, Remotive and eurojobs.ai when listing their jobs; do not pass Remotive jobs on to other job sites; never request eurojobs `/apply/`, `/out/`, `/tailor/` or `?page=` URLs.

## Language fit

If the user's German is limited, add `--my-german <A1..C2>`: every job gets `language_fit` (fits / stretch / check / no) plus the sentence it is based on, sorted best first. Never hide jobs unasked: `check` means the ad does not say (often a German-language ad), so keep those and tell the user. `--language-fit fits,stretch,check` filters only when the user asks.

