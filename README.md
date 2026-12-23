# AirLogic

## 🔗 Live Apps

VERSION 1.2
📱 Mobile Field Entry: https://lovely0326.github.io/airlogic/v1.2/mobile.html

🖥️ Desktop Website : https://lovely0326.github.io/airlogic/admin-v12/

VERSION 1.1

📱 Mobile Field Entry: https://lovely0326.github.io/airlogic/v1.1/mobile.html

🖥️ Desktop Website : https://lovely0326.github.io/airlogic/admin-v11/

VERSION
| App | URL |
|---|---|
| 📱 Mobile Field Entry | [lovely0326.github.io/airlogic/mobile.html](https://lovely0326.github.io/airlogic/mobile.html) |
| 🖥️ Desktop Website | [lovely0326.github.io/airlogic/admin/](https://lovely0326.github.io/airlogic/admin/) |

---

Odoo modules for **Standard Airlogic** (aircon service management):
field service, dispatch, parts/consumables purchasing, and subscription
billing. Odoo 19.0, Enterprise.

Extracted from `kinjoheika/philjapagency` (which now serves the unrelated
Kiroku/KTC platform only) with full commit history for the 3 modules below
preserved via `git filter-repo`. Anything Kiroku-specific was deliberately
left behind, including its own commit history for shared infra files prior
to this split.

## Modules

- **`airlogic_core`** ("Inventory") — clients, equipment, service visits,
  the 4 role groups (Technician / Operations Officer / Manager /
  Accounting).
- **`airlogic_field_service`** ("Field Service") — the technician-facing
  mobile app, PDF reports, parts/consumables requests, subscription
  contracts.
- **`airlogic_dispatch`** ("Dispatch") — zones and the 6-rule dispatch
  cascade.

## New contributor / new session onboarding

**Enable the commit-message hook first, before authoring any commit:**

```bash
cd /path/to/airlogic
git config core.hooksPath .githooks
```

This activates [`.githooks/commit-msg`](.githooks/commit-msg), which
enforces the KCC-1.0 commit-message standard (carried over unchanged from
`philjapagency`, already proven against this project's own commits).

**Standard grammar:**

```
<type>[!](<scope>): <subject>[ (<task-id>)]
```

- `type` — feat|fix|refactor|perf|docs|style|test|build|ci|chore|revert
- `subject` — imperative, ≤72 chars total on the line
- `task-id` — required for feat/fix, e.g. `AIR-T70`; optional otherwise
