#!/usr/bin/env bash
# Builds the site: copies app/ to dist/ and writes config.js
# from GitHub Actions secrets (keeps Supabase values out of git).
set -euo pipefail
: "${SUPABASE_URL:?Set SUPABASE_URL in GitHub Actions secrets}"
: "${SUPABASE_ANON_KEY:?Set SUPABASE_ANON_KEY in GitHub Actions secrets}"
rm -rf dist && mkdir dist
# Mobile app → dist root
cp -r app/. dist/
# Desktop site → dist/admin
mkdir -p dist/admin && cp -r airlogic/app/. dist/admin/
# Root redirect to mobile app
printf '<meta http-equiv="refresh" content="0;url=mobile.html">\n' > dist/index.html
# Inject Supabase config (shared by both apps)
printf 'window.AIRLOGIC_CONFIG = { supabaseUrl: "%s", supabaseAnonKey: "%s" };\n' \
  "$SUPABASE_URL" "$SUPABASE_ANON_KEY" > dist/config.js
cp dist/config.js dist/admin/config.js
