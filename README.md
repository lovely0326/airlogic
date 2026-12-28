# AirLogic

## 🔗 Live Apps

VERSION 1.2

📱 Mobile Field Entry: https://lovely0326.github.io/airlogic/v1.2/mobile.html

🖥️ Desktop Website : https://lovely0326.github.io/airlogic/admin-v12/

---

Odoo modules for **Standard Airlogic** (aircon service management):
field service, dispatch, parts/consumables purchasing, and subscription
billing. Odoo 19.0, Enterprise.

The history of the 3 modules below comes from an earlier shared repository.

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
enforces the KCC-1.0 commit-message standard (already proven against this project's own commits).

**Standard grammar:**

```
<type>[!](<scope>): <subject>[ (<task-id>)]
```

- `type` — feat|fix|refactor|perf|docs|style|test|build|ci|chore|revert
- `subject` — imperative, ≤72 chars total on the line
- `task-id` — required for feat/fix, e.g. `AIR-T70`; optional otherwise
