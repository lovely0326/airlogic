# AirLogic brand profile (v1.0.0)

The one page that says what "AirLogic" looks and sounds like. Humans and Claude read this before building any screen.
Colours live in `palette.json`; components live in `templates/catalog.md`.

## Who it is for
- Phone app: field aircon technicians, one hand, often outdoors and offline.
- Admin website: office staff and managers on a laptop, working through lists, reports and invoices.

## Look
- Calm, businesslike, high contrast. Navy and teal on a light grey page; white cards.
- Navy `#0f2a47`: page headers, job header, main text on light. Logo green `#044332`: the one main action, selected chips, links.
- Status colours are fixed: green = done/OK, amber = in progress/check, red = error/overdue. Always a word AND a colour.
- No other accent colours (no purple, indigo, bright blue, orange). If a screen "needs" one, the screen is wrong, or the palette needs a reviewed change.
- System font. Phone: title 24 bold, row 16 bold, detail 13 grey. Admin: 13 px base, 22 px page title.
- Round corners: cards 12-14, fields 8-12, pills fully round. Phone tap targets 44 px or more.

## Voice
- Plain words a technician uses: "Mark Done", "Close out", "Quotation". No jargon, no exclamation marks.
- Buttons are verbs. Errors say what to do next ("Connect to the internet and tap Sync").
- Singapore/UK spelling is fine; keep it short.

## Rules (the design police enforces the first three)
1. No raw hex colours in code. Use variables (`var(--brand)`, `var(--ds-navy)`).
2. Every colour variable must be in `palette.json`.
3. Only components in `templates/catalog.md`. Need a new one? Add it to the catalog and CSS first.
4. One main action per screen.
5. Never change data, sync, roles, permissions or the database in a style change.
6. Phone changes go to v1.1 (`app-v11/`) and admin changes to `web-v11/` only. `app/` and `web/` are the old versions.
