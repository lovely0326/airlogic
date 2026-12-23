# Template catalog (v1.0.0)

Copy a template, change the text and data, keep the classes. Do not invent new classes or colours.
Each template file shows the exact markup; the CSS already exists in the file named under "Styles".

| id | Surface | Use it for | Template file | Styles |
|----|---------|-----------|---------------|--------|
| P1 page-header | phone | Top of every tab/page | `phone-page-header.html` | `app-v11/airlogic-ds.css` `.pg-hd` |
| P2 job-header | phone | Navy detail header (client + key facts) | `phone-job-header.html` | `.jd-hd` |
| P3 action-row | phone | 3 equal buttons under a header | `phone-action-row.html` | `.jd-actions` `.jd-act` |
| P4 list-row | phone | Equipment/unit/job rows with status + action | `phone-list-row.html` | `.jd-ucard` |
| P5 bottom-bar | phone | The ONE main action, fixed above the tab bar | `phone-bottom-bar.html` | `.jd-bar` |
| P6 notice | phone | Empty / offline / info message | `phone-notice.html` | `.notice` |
| A1 toolbar | admin | Search + filters + one primary button above a table | `admin-toolbar.html` | `web-v11/airlogic-ds.css` `.eqr-tools` `.ds-btn` |
| A2 status-badge | admin | Status in tables and cards | `admin-status-badge.html` | `.ds-badge` |
| A3 row-menu | admin | "..." actions menu for secondary actions | `admin-row-menu.html` | `.ds-menu` `.ds-menu-list` |
| A4 filter-bar | admin | Search + filters above any list (Invoices, Assigned Jobs) | `admin-filter-bar.html` | `web-v12/airlogic-ds.css` `.ds-filterbar` `.ds-search` `.ds-field` `.ds-count` |
| A5 status-chips | admin | Status counts that filter a list (Visits). Replaces summary cards | `admin-status-chips.html` | `.ds-chips` `.ds-chip` |
| B1 brand-lockup | phone + admin | The AirLogic name block in every header: logo + AirLogic + version, nothing else | `brand-lockup.html` | `design/brand/brand-lockup.css`, copied into every `airlogic-ds.css` by `scripts/sync-brand.sh` |

How to choose: find the row whose "Use it for" matches. If none does, stop and ask; do not improvise a look.
Worked examples of whole screens are in `design/examples/`.
