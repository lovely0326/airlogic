# AirLogic security (AL-T45)

Scope: v1.2 phone app (`app-v12/`) and website (`web-v12/`). v1.0 and v1.1 untouched.

## Done in code (live after deploy)
- Content Security Policy on every v1.2 page: scripts, styles, images and connections only from the app itself and the Supabase project (plus EmailJS for the website). Objects, foreign base URLs and foreign form targets are blocked.
- Libraries are self-hosted (`vendor/`): supabase-js 2.45.4 and @emailjs/browser 4.4.1. No third-party CDN is loaded, so a hijacked CDN cannot inject code.
- `referrer: no-referrer` and `robots: noindex`.
- Sign-in lockout on both apps: 5 wrong tries, then a wait that doubles from 30 s up to 15 min. Client-side only (a speed bump); server limits are listed below.
- Sessions: separate storage keys for website and phone, local-only sign-out, phone session survives refresh and hard refresh.
- XSS review: every interpolated text goes through `esc()`. No secrets in the repo: only the public publishable key is in `config.js`; `service_role` is read from the server environment only.

## Audit findings (need decisions)
1. **Policy `signed_in_all`** (`for all to authenticated using (true)`) exists on about 22 tables, including `profiles`. Any signed-in user can read, change or delete everything, and can raise their own `profiles.role`.
   - Proposed fix 1: `migration/schema/050_profile_role_guard.sql` (trigger blocks non-managers changing role/active). **Not run. Needs explicit approval.**
   - Fix 2 (larger phase): per-role RLS policies, tested per role.
2. Whether anonymous access from `002_test_open_access.sql` is really removed on the live DB could not be checked (the SQL connector refused). Run `scripts/security-audit.sql` in the Supabase SQL editor and share the output.
3. Public sign-ups appear enabled. They cannot be switched off until manager "create user" moves to an Edge Function.

## Supabase dashboard settings (cannot be set from code)
Password minimum 12 and leaked-password protection; CAPTCHA / attack protection; MFA for managers; confirm email; tighter auth rate limits; redirect URLs limited to lovely0326.github.io; backups / PITR; sign-ups off after item 3.

## Limits
GitHub Pages cannot send HTTP headers, so `frame-ancestors` (clickjacking) and HSTS cannot be set here. The client lockout can be bypassed by clearing storage; real protection is the server-side rate limit and CAPTCHA above.
