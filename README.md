# jobsearch

[![test](https://github.com/Pranavraut033/jobsearch/actions/workflows/test.yml/badge.svg)](https://github.com/Pranavraut033/jobsearch/actions/workflows/test.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![version](https://img.shields.io/badge/version-3.0.0-informational.svg)](CHANGELOG.md)

A Claude Code plugin and command-line tool for people job hunting in Germany. It searches employers' own job boards, Arbeitnow and Remotive with no API keys, and labels every posting by how much German it asks for, so nothing is hidden on a guess.

![A digest page: jobs grouped by German fit, with summary and open status](docs/digest.png)

## Features

- **Direct links:** reads the public boards of about 350 Berlin employers on 10 applicant systems, plus Arbeitnow and Remotive. Duplicates are merged and the employer's own copy wins.
- **Query language:** `a b` = AND, `a|b` = OR, `"phrase"`, `--exclude`, `--expand` (EN and DE equivalents), `--level`.
- **German-fit labels:** with `--my-german B1` each job is `fits`, `stretch`, `check` or `no`, with the sentence it is based on.
- **Summary and permit wording:** a short summary and any visa or work-permit phrases found in the ad.
- **Open check and memory:** `--verify` checks postings are still open. `--name x --only-new` shows only what is new since the last run.
- **Digest output:** JSON, CSV, Markdown, HTML or PDF.
- **Own-page lookup:** finds the employer's own posting for job-board rows.

Unknown country, contract type or date is **kept** and counted, never dropped on a guess. Heuristics only label. A filter flag hides anything.

## Sources

| Rank | Source | Notes |
|---|---|---|
| 1 | Employers' boards: Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, Breezy, Join | Direct links. Workday is not supported. |
| 2 | [Arbeitnow](https://www.arbeitnow.com) | German job board, free public API. |
| 3 | [Remotive](https://remotive.com) | Remote jobs. The public feed is a small sample (about 12 jobs) and ignores search, so `--q` is applied locally. |
| 4 | eurojobs.ai | Optional (`--source eurojobs`), via [Lightpanda](https://github.com/lightpanda-io/browser) or its API. |

Indeed, LinkedIn, StepStone and Xing have no public API and forbid scraping, so they are never scraped. Nothing is applied for, posted or signed in.

## Prerequisites

- Node.js 18 or newer
- Optional: Chrome, Chromium or Edge for `--format pdf`
- Optional: Lightpanda (AGPL-3.0, not bundled) for the eurojobs.ai source

## Install

As a Claude Code plugin:

```text
/plugin marketplace add Pranavraut033/jobsearch
/plugin install jobsearch@jobsearch
```

Then ask, for example: "find part-time developer jobs in Berlin from the last 7 days". The skill is `jobsearch`.

Or use the scripts directly:

```bash
git clone https://github.com/Pranavraut033/jobsearch.git
cd jobsearch
node skills/jobsearch/scripts/search-jobs.mjs --help
```

## Usage

Results go to `./out/`. The examples use `S=skills/jobsearch/scripts`.

```bash
S=skills/jobsearch/scripts
node $S/search-jobs.mjs --location berlin --q engineer --since 7d
node $S/search-jobs.mjs --remote --q python
node $S/search-jobs.mjs --q "social media|growth marketing" --exclude "intern|werkstudent" --expand --location berlin
```

**Language fit.** Reads each posting's text and adds `language_fit`, `german_need`, `german_level`, `other_languages`, `posting_language` and `language_evidence`, best fits first.

```bash
node $S/search-jobs.mjs --q "social media" --location berlin --my-german B1
node $S/search-jobs.mjs --q "social media" --location berlin --my-german B1 --language-fit fits,stretch,check
```

| Label | Meaning |
|---|---|
| `fits` | Nothing asked, a bonus, or a level at or below yours |
| `stretch` | One CEFR step above yours |
| `no` | Two or more steps above |
| `check` | The ad does not say (German-language ad, "German and English", no text) |

It is a text heuristic: confirm on the posting. Greenhouse and Workable boards send full text. SmartRecruiters, Join and Breezy need one request per surviving job.

**Everything together.**

```bash
node $S/search-jobs.mjs --location berlin --since 30d \
  --q "social media|growth marketing|community manager" --exclude "intern|werkstudent" --expand \
  --my-german B1 --language-fit fits,stretch,check --summary \
  --verify --name my-search --only-new --format md,pdf
```

| Flag | What it does |
|---|---|
| `--q`, `--exclude`, `--expand`, `--in text` | Query syntax above. `--exclude` matches the title only. `--in text` also searches descriptions |
| `--level junior,mid` | Seniority from the title (unknown is kept) |
| `--summary` | Short summary, work-permit wording, years asked |
| `--verify` | Open check. `--hide-closed` leaves closed ones out |
| `--name x`, `--only-new` | Remembers what the search showed and shows only new jobs |
| `--skip-urls file` | Leaves out URLs you already track elsewhere |
| `--resolve` | Employer's own page for job-board rows when the employer's board is known |
| `--format md,pdf` | `json`, `csv`, `md`, `html`, `pdf` (default `json,csv`) |

**More employers and final links.**

```bash
node $S/add-company.mjs https://job-boards.greenhouse.io/acme --name "Acme"   # or a company homepage
node $S/find-boards.mjs --only join,teamtailor
node $S/discover-companies.mjs --from arbeitnow --location munich --limit 50 --file ./companies.munich.json
node $S/verify-open.mjs --in out/jobs-....json
node $S/resolve-links.mjs --in out/jobs-....json
```

`discover-companies.mjs` is slow (about 20 s per company with no board) and its matches are guesses from company names, so look the file over. Board names in the bundled Berlin list are guesses too: check a link before relying on it.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `--companies <file\|folder\|list>` | bundled `data/` | Employer lists. Every `companies.*.json` in a folder is read |
| `--out <dir>` | `./out` | Output folder |
| `--no-cache` | off | Ignore the cache (Remotive allows about 4 calls a day) |
| `--ats-delay <sec>` | `0.5` | Pause between boards of one vendor |
| `--arbeitnow-pages <n>` | 5, or 40 with `--since` | Arbeitnow pages to read (up to 300 jobs each) |
| `JOBSEARCH_CACHE` | `~/.cache/jobsearch` | Cache and `--name` memory folder |
| `CHROME_PATH` | auto-detected | Browser used for `--format pdf` |

## Layout

```text
.claude-plugin/          plugin and marketplace manifests
skills/jobsearch/
  SKILL.md               instructions for the agent
  data/                  companies.berlin.json, synonyms.json
  scripts/               search-jobs.mjs and helpers, sources/, lib/, *.test.mjs
```

## Be a good citizen

- Boards are read one at a time per vendor (different vendors in parallel), 0.5 s apart, and cached for an hour. Join's company pages are read 5 jobs per page with a pause. Its sitemap is not used.
- Link back to Arbeitnow, Remotive and eurojobs.ai wherever you republish their listings. Remotive asks that its jobs are not passed on to other job sites.
- eurojobs.ai's robots.txt disallows `?page=`, `?sort=`, `?since=`, `/apply/` and more. The scripts never request them.
- Listings go stale. Confirm a job is still open before applying.

## Contributing

Issues and pull requests are welcome. Run the tests before sending a change:

```bash
node --test skills/jobsearch/scripts/*.test.mjs
```

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT. See [LICENSE](LICENSE). Not affiliated with any job board or ATS vendor.
