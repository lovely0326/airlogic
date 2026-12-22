---
name: apply-template
description: Build or change an AirLogic screen (phone app v1.1 or admin v1.1) by copying a template from design/templates instead of inventing markup or colours. Use for any new screen, list, header, button row, badge or menu.
---

# apply-template (AirLogic design police)

Goal: every screen looks the same because it is copied from the catalog, not drawn fresh.

## Steps
1. Read `design/brand-profile.md` (look, voice, rules) and `design/palette.json` (the only allowed colours).
2. Read `design/templates/catalog.md`. Pick the template row whose "Use it for" matches the request. Read the matching file in `design/templates/` and the matching example in `design/examples/README.md`.
3. If NO template fits: stop and ask the user. Do not create a new look, colour or class. If they approve a new component, add it to the CSS, the catalog, a template file and `design/CHANGELOG.md` (bump `design/VERSION`) first, then use it.
4. Copy the template markup. Change only text and data. Keep the classes exactly. Put any new style in the design CSS file (`app-v11/airlogic-ds.css` or `web-v11/airlogic-ds.css`) using existing variables; never raw hex, never inline colour.
5. Version rule: phone work goes in `app-v11/`, admin work in `web-v11/`. Never touch `app/` or `web/` (old versions). For phone changes bump the `CACHE` name in `app-v11/sw.js`; admin: `web-v11/sw.js`.
6. Do not change data, sync, roles, permissions or the database in a style/layout change. Ask first.
7. Run `sh scripts/design-check.sh --new-only`. It must print OK. Fix every finding in YOUR lines (raw hex, colour not in palette, unknown component). Never edit `palette.json` to make a failure go away unless the user approved a new colour.
8. Look at the screen (screenshot) before reporting. Say plainly if tests used fake data.

## Hard no
Purple, indigo, bright blue or orange accents; a second primary button on one screen; status shown by colour alone; new class prefixes.
