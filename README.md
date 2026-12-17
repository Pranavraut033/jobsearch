# eurojobs: Claude Code plugin

Find IT jobs in Europe from inside Claude Code. No API keys.

- **eurojobs.ai** via the [Lightpanda](https://github.com/lightpanda-io/browser) headless browser (first 50 results), or its documented public JSON API for bigger pulls.
- **Employers' own public job boards**: Ashby, Greenhouse, Lever, Recruitee, Workable, SmartRecruiters and Personio. Direct links, no aggregator in between.
- **Final posting page**: matches a eurojobs job to the employer's board; for the rest the agent uses its own web search (no search API key) and the script merges the links.

Output is JSON and CSV in `./out/`. Nothing is applied for, posted or signed in.

## Install

In Claude Code:

```
/plugin marketplace add Pranavraut033/eurojobs-plugin
/plugin install eurojobs@eurojobs-plugin
```

Then ask, for example: "find part-time developer jobs in Berlin from the last 7 days" or "find the employer's page for these jobs". The skill is `eurojobs`.

Requires Node 18+. Only the Lightpanda browser mode needs extra setup (see [SKILL.md](skills/eurojobs/SKILL.md)).

## Use the scripts directly

```bash
node skills/eurojobs/scripts/fetch-jobs.mjs --help
node skills/eurojobs/scripts/fetch-jobs.mjs --ats skills/eurojobs/data/companies.berlin.json --q engineer --location berlin
node skills/eurojobs/scripts/resolve-links.mjs --in out/jobs-....json
```

Tests: `node --test skills/eurojobs/scripts/resolve-links.test.mjs`

## Be a good citizen
- eurojobs.ai's robots.txt disallows `?page=`, `?sort=`, `?since=`, `/apply/` and others. The scripts never request them. Pulls above 50 results use its public API at about one request per 15 seconds, as its docs ask.
- Employer boards are polled at 0.5 s intervals, one board at a time.
- Anything that republishes listings must link back to https://eurojobs.ai.
- `skills/eurojobs/data/companies.berlin.json` is a list of Berlin employers collected from the eurojobs.ai public API on 2026-12-17, with board names verified against each ATS. Names are guessed from company names, so a board could belong to a different company with a similar name. Check a link before relying on it.
- Lightpanda is AGPL-3.0 and is not bundled; the install script downloads it from its own release page.
- Listings go stale. Confirm a job is still open before applying.

## License
MIT. See [LICENSE](LICENSE). Not affiliated with eurojobs.ai, Lightpanda or any ATS vendor.
