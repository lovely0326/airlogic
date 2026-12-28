# Design system changelog

Versioning: MAJOR = a palette or component change that alters how screens look; MINOR = a new template or token; PATCH = fixes and docs.
Change `design/VERSION`, add a line here, in the same commit as the change.

## 1.1.0 - 2026-12-22
- Added `field-entry` palette group: gold (#C9A227), darkred (#7A1F2B), tiffany (#0ABFB8) and their light/dark variants — matches reference/mockup/aircon-service-ui.html.
- CSS variables: --gold, --gold-lt, --darkred, --tiffany, --tiffany-lt, --tiffany-dk, --tiffany-line, --ds-black.
- Design: gold header border, Noto Sans JP + Inter fonts, gold active-nav, gold Save button, uppercase labels.

## 1.0.0 - 2026-12-22
- First versioned release: `palette.json`, `brand-profile.md`, template catalog (6 phone + 3 admin), worked examples, `apply-template` skill.
- Design check now also fails colour VARIABLES that are not in the palette, and covers the admin site (`web-v11/`).
- Removed purple (`--ds-purple`, `#5b3fd0`): not an AirLogic colour. Quotation button is navy.
- Hooks: pre-push blocks new violations by default; `scripts/setup-hooks.sh` enables hooks; commit-msg hook made executable; GitHub workflow `Design check` runs the same test.
- Known old code (reported, not blocked): 320 raw colours in the phone app, 984 in the admin site, 5 + 9 off-palette variables (job-card stripe colours, admin dark header tints).

## 2026-12-23: blue added to the status palette
- `info` #1d4ed8 and `info-soft` #e8eefc, for the Pending quotation badge and Unpaid invoice badge (Billing). Both values were already used by older admin pills; now they are named and shared (`.ds-badge.info`).

## 2026-12-28: Motion & Interaction system
- New `design/MOTION.md`: duration and easing tokens, states, skeleton, busy/saved/refused buttons, screen and page transitions, reduced motion. Tokens added to both shared stylesheets. Flat-surface clean-up (no card shadows, no gradients).
