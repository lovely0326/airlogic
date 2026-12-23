#!/usr/bin/env bash
# Builds the site: copies app/ to dist/ and writes config.js
# from GitHub Actions secrets (keeps Supabase values out of git).
set -euo pipefail
: "${SUPABASE_URL:?Set SUPABASE_URL in GitHub Actions secrets}"
: "${SUPABASE_ANON_KEY:?Set SUPABASE_ANON_KEY in GitHub Actions secrets}"
rm -rf dist && mkdir dist
# Mobile app → dist root
cp -r app/. dist/
# Phone app v1.1 (adds New Service Job; the stable app stays at the root) → dist/v1.1
mkdir -p dist/v1.1 && cp -r app-v11/. dist/v1.1/
# Desktop site → dist/admin
mkdir -p dist/admin && cp -r web/. dist/admin/
# Desktop site v1.1 (new navigation, redesigned pages; the stable admin stays at /admin) → dist/admin-v11
mkdir -p dist/admin-v11 && cp -r web-v11/. dist/admin-v11/
# Phone app v1.2 (copy of v1.1 to build on; v1.1 stays as it is) → dist/v1.2
mkdir -p dist/v1.2 && cp -r app-v12/. dist/v1.2/
# Desktop site v1.2 → dist/admin-v12
mkdir -p dist/admin-v12 && cp -r web-v12/. dist/admin-v12/
# Root redirect to mobile app
printf '<meta http-equiv="refresh" content="0;url=mobile.html">\n' > dist/index.html
# Inject Supabase + EmailJS config (shared by both apps)
EMAILJS_BLOCK=""
if [ -n "${EMAILJS_PUBLIC_KEY:-}" ] && [ -n "${EMAILJS_SERVICE_ID:-}" ] && [ -n "${EMAILJS_TEMPLATE_ID:-}" ]; then
  EMAILJS_BLOCK=", emailjs: { publicKey: \"$EMAILJS_PUBLIC_KEY\", serviceId: \"$EMAILJS_SERVICE_ID\", templateId: \"$EMAILJS_TEMPLATE_ID\" }"
fi
printf 'window.AIRLOGIC_CONFIG = { supabaseUrl: "%s", supabaseAnonKey: "%s"%s };\n' \
  "$SUPABASE_URL" "$SUPABASE_ANON_KEY" "$EMAILJS_BLOCK" > dist/config.js
cp dist/config.js dist/admin/config.js
cp dist/config.js dist/v1.1/config.js
cp dist/config.js dist/admin-v11/config.js
cp dist/config.js dist/v1.2/config.js
cp dist/config.js dist/admin-v12/config.js
