# AirLogic v1.1 design system (Template C)

One look for the whole phone app. The styles live in `airlogic-ds.css`; the base colors are the `:root` variables in `mobile.html`. Change a style there once and every screen follows.

## Colors
- Navy `#0f2a47` (`--brand`): page headers, job header, text on light.
- Logo green `#044332` (`--accent`): main buttons, selected chips, links.
- Green `#1a7f4b`: done / OK. Amber `#b45309`: check / in progress. Red `#b91c1c`: error.
- Background `#f2f2f7`, cards white, lines `#e5e5ea`, secondary text `#6b7280`.

## Type and spacing
- System font. Page title 24 px bold on navy. Row title 16 px bold. Detail 13 px grey. Labels 11-12 px caps.
- Radius 14 px (cards), 10-12 px (fields), pills fully round. Tap targets 44 px or more (36 px only for small secondary buttons).

## Components
- **Page header** `.pg-hd`: navy band, title and one grey line.
- **Today summary** `.c-hero`: date, greeting, three counts in one row.
- **Job card** `.job-card`: client, status pill, location, date, progress bar.
- **Job header** `.jd-hd`: navy, client and key details; quick buttons `.jd-q` (Call, Directions, History).
- **Equipment rows** `.jd-ucard`: name, status text, `Mark Done` pill; filters `.jd-filter` (All, Pending, Completed).
- **Action bar** `.jd-bar`: fixed above the tab bar (New Job, Close out). Small `+ Add` sits in the Equipment heading.
- **Readings form** `.mk`: teal section band `.ph-title`, shaded sub-band `.ph-zone`, tight rows, number fields with unit only, save status `.mk-st` top right, step buttons `.ph-dot` (done green, current ringed, not done outlined).
- **History** `.hx`: fixed header, segmented tabs `.hx-tabs` (Equipment, Visits), one-row client selector `.hx-client`, search `.hx-search` with filter button `.hx-filter`, then only `.hx-list` scrolls. Location groups `.hx-grp`, compact rows `.hx-row`, count pills `.hx-count` / `.hx-badge`. Comparison rows `.wa-cmp` (previous → this visit, orange if changed).
- **Tab bar** `nav.bottom`: Jobs, Review (senior only), Units, History, More.

## Rules for any new screen
1. Navy page header, then content on the grey background.
2. One main action per screen, in the bottom bar, in teal.
3. Status is always a word plus a color, never color alone.
4. Lists use the same row: title 16 px, detail 13 px, chevron or status on the right.
5. No reference text beside inputs; keep spacing tight; keep taps at 44 px.
6. Do not change data, sync, roles or the database in a style change.
7. No raw hex colours in new code. Use the colour variables (`var(--brand)`, `var(--accent)` ...) so one change in `:root` updates every screen.
8. Only use components listed above. If a new one is really needed, define it in `airlogic-ds.css` and add it to this file first.

## The design check ("design police")
- Palette: `design/palette.json` is the only list of allowed colours. Brand rules: `design/brand-profile.md`. Components to copy: `design/templates/catalog.md` (use the `apply-template` skill). Version: `design/VERSION`, history in `design/CHANGELOG.md`.
- `scripts/design-check.sh` reads `app-v11/` and `web-v11/` and reports: raw hex colours, colour variables outside the palette, unknown components. It changes nothing.
- **Blocks by default for new code**: `.githooks/pre-push` stops a push if lines you added or changed break rule 7 or 8. GitHub runs the same test (workflow "Design check"), so `--no-verify` does not get around it.
- Report only (rare): `AIRLOGIC_DESIGN_REPORT=1 git push`.
- Turn hooks on once per computer: `sh scripts/setup-hooks.sh`.
- Old code (about 320 raw colours in the phone app, about 980 in the admin site) is reported, not blocked, and is converted in separate approved steps.

## Job Details actions and Quotation (added 21 Dec 2026)
- **Action row** `.jd-actions` under the job header: `+ Add Job`, `Equipment`, `Quotation` (navy), three equal buttons.
- **Quotation saved bar** `.jd-qbar`: green when saved, submitted or approved; amber when returned. Shows the total and opens the quotation.
- **Quotation page**: `.q-hd` header, `.q-client`, `.q-types`, `.q-items` rows (`.q-row`: select, `.q-qty` stepper, `.q-amt`, `.q-del`), `.q-sum` (total in green), `.q-bar` Save button. Maths in `quote-calc.js`; prices and rules come from Settings > Configuration, never from the code.
