# Design system changelog

Versioning: MAJOR = a palette or component change that alters how screens look; MINOR = a new template or token; PATCH = fixes and docs.
Change `design/VERSION`, add a line here, in the same commit as the change.

## 1.0.0 - 2026-12-22
- First versioned release: `palette.json`, `brand-profile.md`, template catalog (6 phone + 3 admin), worked examples, `apply-template` skill.
- Design check now also fails colour VARIABLES that are not in the palette, and covers the admin site (`web-v11/`).
- Removed purple (`--ds-purple`, `#5b3fd0`): not an AirLogic colour. Quotation button is navy.
- Hooks: pre-push blocks new violations by default; `scripts/setup-hooks.sh` enables hooks; commit-msg hook made executable; GitHub workflow `Design check` runs the same test.
- Known old code (reported, not blocked): 320 raw colours in the phone app, 984 in the admin site, 5 + 9 off-palette variables (job-card stripe colours, admin dark header tints).
