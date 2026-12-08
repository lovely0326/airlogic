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
mkdir -p dist/admin && cp -r web/. dist/admin/
# Root redirect to mobile app
printf '<meta http-equiv="refresh" content="0;url=mobile.html">\n' > dist/index.html
# Inject config (shared by both apps). EmailJS vars are optional — omit if not set.
EMAILJS_BLOCK=""
if [ -n "${EMAILJS_PUBLIC_KEY:-}" ] && [ -n "${EMAILJS_SERVICE_ID:-}" ] && [ -n "${EMAILJS_TEMPLATE_ID:-}" ]; then
  EMAILJS_BLOCK=", emailjs: { publicKey: \"$EMAILJS_PUBLIC_KEY\", serviceId: \"$EMAILJS_SERVICE_ID\", templateId: \"$EMAILJS_TEMPLATE_ID\" }"
fi
printf 'window.AIRLOGIC_CONFIG = { supabaseUrl: "%s", supabaseAnonKey: "%s"%s };\n' \
  "$SUPABASE_URL" "$SUPABASE_ANON_KEY" "$EMAILJS_BLOCK" > dist/config.js
cp dist/config.js dist/admin/config.js
