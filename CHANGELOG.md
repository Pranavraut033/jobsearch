# Changelog

## 3.0.0 (2026-12-17)

Search
- Query language: `--q "a|b"` (OR), spaces (AND), `"quoted phrase"`; `--exclude`; `--expand` (EN+DE equivalents from `data/synonyms.json`); `--in text` to search descriptions.
- `--level` (seniority from the title, EN+DE; unknown is kept) and `years_required`.
- `--summary`: a short `summary`, `work_auth_note` and `visa_sponsorship` label (labels only, never a verdict on anyone's permit).
- Language check: `language_confidence` and `working_language` added to `--my-german`.

Sources and speed
- New employer-board adapters: Teamtailor (RSS), Breezy (JSON), Join (public company pages). Workday is not supported.
- Boards are cached for 1 hour and read in parallel, one polite lane per ATS vendor.
- `find-boards.mjs` fills in missing boards for listed employers; `discover-companies.mjs` finds employers and boards from Arbeitnow, anywhere in Germany. `add-company.mjs` knows the new vendors.
- `--companies` takes a file, a folder or a comma list; by default all `data/companies.*.json` are used.

Run features
- `--verify` (open/closed/unknown), `--name` + `--only-new` (what is new since this search last ran), `--skip-urls`, `--resolve` (employer's own page from a known board), `--format json,csv,md,html,pdf`.

Packaging
- CI on Node 18, 20 and 22; author metadata.

## 2.0.0
Generic employer-board search with Arbeitnow and Remotive; eurojobs.ai secondary; `--my-german` language labels.
