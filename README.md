# jobsearch: Claude Code plugin

Search job postings from reputable sources and find each job's final posting page. No API keys.

| Rank | Source | Notes |
|---|---|---|
| 1 | **Employers' own boards**: Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio | Direct links. Bundled list of about 280 Berlin employers; add your own with one command. |
| 2 | **Arbeitnow** | German job board, free public API. |
| 3 | **Remotive** | Remote jobs, free public API (cached; about 4 calls a day). Its public feed is a small sample (about 12 jobs) and ignores search, so `--q` is applied locally. |
| 4 | eurojobs.ai | Optional secondary aggregator (`--source eurojobs`), via the [Lightpanda](https://github.com/lightpanda-io/browser) headless browser or its API. |

Indeed, LinkedIn, StepStone and Xing have no public API and forbid scraping, so they are never scraped. The agent can still find them through its own web search when resolving a job's final page.

Output is JSON and CSV in `./out/`. Duplicates across sources are merged, keeping the employer-board copy. Nothing is applied for, posted or signed in.

## Install

In Claude Code:

```
/plugin marketplace add Pranavraut033/jobsearch
/plugin install jobsearch@jobsearch
```

Then ask, for example: "find part-time developer jobs in Berlin from the last 7 days", or "find the employer's own page for these jobs". The skill is `jobsearch`. Requires Node 18+.

## Use the scripts directly

```bash
node skills/jobsearch/scripts/search-jobs.mjs --location berlin --q engineer --since 7d
node skills/jobsearch/scripts/search-jobs.mjs --remote --q python
node skills/jobsearch/scripts/search-jobs.mjs --source eurojobs --location berlin --english   # secondary
node skills/jobsearch/scripts/add-company.mjs https://job-boards.greenhouse.io/acme --name "Acme"
node skills/jobsearch/scripts/resolve-links.mjs --in out/jobs-....json
node skills/jobsearch/scripts/search-jobs.mjs --help
```

Tests: `node --test skills/jobsearch/scripts/*.test.mjs`

## How filtering works
Filters (`--q`, `--location`, `--country`, `--type`, `--since`, `--remote`) run locally on every source. A job whose country, contract type or date is unknown is **kept** and counted, not dropped on a guess. Boards list a whole company, so `--location` matches any of a job's offices.

## Be a good citizen
- Employer boards are polled one at a time, 0.5 s apart. Arbeitnow pages are cached for an hour, Remotive responses for 6 hours.
- Link back to Arbeitnow, Remotive and eurojobs.ai wherever you republish their listings. Remotive asks that its jobs are not passed on to other job sites.
- eurojobs.ai's robots.txt disallows `?page=`, `?sort=`, `?since=`, `/apply/` and more; the scripts never request them.
- Lightpanda is AGPL-3.0 and is not bundled.
- `skills/jobsearch/data/companies.berlin.json` lists Berlin employers collected from the eurojobs.ai public API on 2026-12-17, with board names verified against each ATS. Board names are guesses from company names, so check a link before relying on it.
- Listings go stale. Confirm a job is still open before applying.

## License
MIT. See [LICENSE](LICENSE). Not affiliated with any job board or ATS vendor.

## Language check (`--my-german`)

```bash
node skills/jobsearch/scripts/search-jobs.mjs --q "social media" --location berlin --my-german B1
```

Reads each posting's text and adds `language_fit`, `german_need`, `german_level`, `other_languages`, `posting_language` and `language_evidence` columns, sorted with the best fits first. Labels: `fits` (nothing asked, a bonus, or a level at or below yours), `stretch` (one CEFR step above), `no` (two or more above), `check` (the ad does not say: German-language ad, "German and English", no text, another language needed). Nothing is hidden unless you add `--language-fit fits,stretch,check`. It is a text heuristic: confirm on the posting. Costs extra requests: Greenhouse and Workable boards send full text, SmartRecruiters needs one request per surviving job.

