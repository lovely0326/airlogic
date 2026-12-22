# Worked examples (AI follows examples better than descriptions)

Each example shows a real request, the templates used, and the finished markup. Copy the pattern.

## Example 1 - Phone: "add a Quotes list screen"
Templates: P1 page-header, P4 list-row (one per quote), P6 notice (when empty), P5 bottom-bar ("New Quotation").
```html
<div class="pg-hd"><div class="title">Quotes</div><div class="pg-sub">3 this week</div></div>
<div class="jd-ucard"><div class="jd-urow"><button class="jd-unit-row" type="button"><b>Katipunan Bookshop Cafe</b><span>SV-2026-518 · Saved</span></button></div></div>
<div class="jd-bar"><button class="btn teal jd-bar-main" type="button">New Quotation</button></div>
```
Why it is right: navy header, rows with title 16 bold and detail 13 grey, status as a WORD, one teal main action, zero new colours or classes.

## Example 2 - Phone: "make Quotation stand out on the job screen"
Wrong: give it a new accent colour (this is how purple got in; the design check now rejects it).
Right: keep it in the action row (P3) as the navy `.jd-act-q`. Emphasis comes from position and fill, not a new colour.

## Example 3 - Admin: "add a Contracts registry page"
Templates: A1 toolbar (search + status filter + one `+ Add Contract`), table rows clickable for the main action, A3 row-menu for Edit/Decommission, A2 status-badge for status.
```html
<div class="eqr-tools"><input class="eqr-input" type="search" placeholder="Search contracts"><button class="ds-btn primary eqr-add" type="button">+ Add Contract</button></div>
<span class="ds-badge ok">Active</span>
```
Why it is right: one primary button, secondary actions behind "...", status badge uses `ok` / `warn` / `bad` only.

## Counter-examples the design police rejects
- `style="color:#2563eb"` or `border-left:5px solid #4f46e5` - raw hex.
- `--ds-accent2: #7c3aed;` - a colour variable that is not in `palette.json`.
- `<div class="c-fancy-card">` - a component prefix (`pg- c- jd- mk- ph- hc- wa- ds-`) with no CSS behind it.
