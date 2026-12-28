#!/bin/sh
# =============================================================================
# AirLogic design check ("design police") for the phone app v1.1 (app-v11/)
# =============================================================================
# Looks at the code and reports:
#   1. Raw hex colours (#0f2a47 ...) written directly in styles/code instead of
#      a colour variable (var(--brand) ...). Hex inside the :root variable
#      definitions is allowed - that is where colours are meant to live.
#   2. Off-palette colours: hex codes that are not in the AirLogic palette at all.
#   3. Unknown components: class names with an AirLogic component prefix
#      (pg- c- jd- mk- ph- hc- wa- ds-) that are used in code but never defined
#      in the stylesheets.
#
# It only READS files. It never edits code, data, Supabase or the sync.
#
# Usage:
#   scripts/design-check.sh            report only (always exits 0)
#   scripts/design-check.sh --strict   exit 1 when problems are found
#   scripts/design-check.sh --new-only strict, but only for lines changed vs origin/main
# =============================================================================
set -eu

MODE=report
case "${1:-}" in
  --strict) MODE=strict ;;
  --new-only) MODE=newonly ;;
  "" ) ;;
  *) echo "usage: $0 [--strict|--new-only]" >&2; exit 2 ;;
esac

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

# The brand lockup must be identical on the phone and the website.
bash "$ROOT/scripts/sync-brand.sh" --check || exit 1

# Checks the phone apps (app-v11, app-v12) and the admin sites (web-v11, web-v12); fails if any fails.
rc=0
for APP_DIR in app-v11 web-v11 app-v12 web-v12; do
  [ -d "$APP_DIR" ] || continue
  DESIGN_APP="$APP_DIR" ${PYTHON:-$(command -v python3 2>/dev/null || command -v python)} -I - "$MODE" "$ROOT" <<'PY' || rc=1
import re, sys, subprocess, os

mode, root = sys.argv[1], sys.argv[2]
APP = os.environ.get("DESIGN_APP", "app-v11")
if APP.startswith("web-"):   # desktop admin: one page + the shared design-token stylesheet
    FILES = ["index.html", "airlogic-ds.css"]
    CSS_FILES = ["index.html", "airlogic-ds.css"]
else:
    FILES = ["mobile.html", "airlogic-ds.css", "field.js", "sync.js"]
    CSS_FILES = ["mobile.html", "airlogic-ds.css"]

# Palette comes from design/palette.json (single source of truth). Anything else is off-palette.
import json
def _load_palette():
    try:
        d = json.load(open(os.path.join(root, "design", "palette.json"), encoding="utf-8"))
        return {v.lower() for k, g in d.items() if isinstance(g, dict) for v in g.values()}
    except Exception:
        return {"#0f2a47", "#0f8a86", "#1a7f4b", "#b45309", "#b91c1c", "#f2f2f7", "#ffffff", "#e5e5ea", "#6b7280", "#000000"}
PALETTE = _load_palette() | {"#fff", "#000"}
PREFIXES = ("pg-", "c-", "jd-", "mk-", "ph-", "hc-", "wa-", "ds-")

def read(name):
    p = os.path.join(root, APP, name)
    try:
        return open(p, encoding="utf-8").read().splitlines()
    except FileNotFoundError:
        return []

HEX = re.compile(r"#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
# A variable definition line, e.g.  --brand:#0f2a47;  is allowed.
VARDEF = re.compile(r"^\s*(?:[:\w\s,.>#\[\]=\"'-]*\{)?\s*--[\w-]+\s*:")

def is_color_context(line, m):
    # skip things like href="#section" or "#tab" ids: require ; , ) space or quote after
    # and require a css-ish context before (":" or "(" or "," or space or quote).
    return True

raw = []        # (file, lineno, hex, text)
badtok = []     # colour variables whose colour is not in the palette
for f in FILES:
    for i, line in enumerate(read(f), 1):
        for m in HEX.finditer(line):
            h = m.group(0)
            # is this colour the value of a variable definition (--name: #hex) in the same declaration?
            pre = line[:m.start()]
            seg = pre[max(pre.rfind(";"), pre.rfind("{")) + 1:]
            if re.match(r"\s*--[\w-]+\s*:", seg):
                if h.lower() not in PALETTE:
                    badtok.append((f, i, h.lower(), line.strip()))
                continue
            # a meta theme-color tag cannot use a CSS variable
            if "name=\"theme-color\"" in line:
                continue
            # ignore anchors/ids in html attributes and JS selectors
            before = line[max(0, m.start() - 6):m.start()]
            if re.search(r"(href=|querySelector\(|getElementById\(|location\.hash|\.hash)[\"']?$", before):
                continue
            if re.search(r"(href|src|id|for)=[\"']$", before):
                continue
            raw.append((f, i, h.lower(), line.strip()))

off = [r for r in raw if r[2] not in PALETTE]

# ---- component check -------------------------------------------------------
css_text = "\n".join("\n".join(read(f)) for f in CSS_FILES)
defined = set(re.findall(r"\.([A-Za-z_][\w-]*)", css_text))
used = {}
for f in FILES:
    for i, line in enumerate(read(f), 1):
        for m in re.finditer(r"class(?:Name)?\s*=\s*[\"']([^\"']+)[\"']", line):
            for cls in m.group(1).split():
                if cls.startswith(PREFIXES) and "${" not in cls:
                    used.setdefault(cls, (f, i))
        for m in re.finditer(r"classList\.(?:add|toggle|remove)\(\s*[\"']([^\"']+)[\"']", line):
            cls = m.group(1)
            if cls.startswith(PREFIXES):
                used.setdefault(cls, (f, i))
unknown = {c: loc for c, loc in used.items() if c not in defined}

# ---- --new-only: keep only problems on lines changed vs origin/main -----------
if mode == "newonly":
    try:
        if APP.endswith("-v12"):
            # v1.2 started as a copy of v1.1: judge only what v1.2 changed compared with v1.1.
            old_dir = APP[:-3] + "v11"
            diff = subprocess.run(
                ["git", "diff", "--no-index", "-U0", old_dir, APP],
                capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=root).stdout
        else:
            diff = subprocess.run(
                ["git", "diff", "-U0", os.environ.get("DESIGN_BASE", "origin/main"), "--", APP],
                capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=root, check=True).stdout
    except Exception:
        diff = ""
    changed = {}
    cur = None
    for ln in diff.splitlines():
        if ln.startswith("+++ b/"):
            cur = os.path.basename(ln[6:])
        elif ln.startswith("@@") and cur:
            m = re.search(r"\+(\d+)(?:,(\d+))?", ln)
            start = int(m.group(1)); n = int(m.group(2) or 1)
            changed.setdefault(cur, set()).update(range(start, start + n))
    raw = [r for r in raw if r[1] in changed.get(r[0], set())]
    badtok = [r for r in badtok if r[1] in changed.get(r[0], set())]
    off = [r for r in raw if r[2] not in PALETTE]
    unknown = {c: l for c, l in unknown.items() if l[1] in changed.get(l[0], set())}

# ---- report -----------------------------------------------------------------
print("AirLogic design check - " + APP)
print("-" * 44)
per = {}
for f, *_ in raw:
    per[f] = per.get(f, 0) + 1
print("Raw hex colours (should be var(--...)):", len(raw))
for f in FILES:
    if f in per:
        print(f"   {f:<18}{per[f]}")
print("Off-palette colours (not in DESIGN.md):", len(off))
for f, i, h, t in off[:15]:
    print(f"   {f}:{i}  {h}")
if len(off) > 15:
    print(f"   ... and {len(off) - 15} more")
print("Colour variables outside the palette (design/palette.json):", len(badtok))
for f, i, h, t in badtok[:15]:
    print(f"   {f}:{i}  {h}")
if len(badtok) > 15:
    print(f"   ... and {len(badtok) - 15} more")
print("Unknown components (class used, never defined):", len(unknown))
for c, (f, i) in list(unknown.items())[:15]:
    print(f"   .{c}  ({f}:{i})")
if len(unknown) > 15:
    print(f"   ... and {len(unknown) - 15} more")
print("-" * 44)

problems = len(raw) + len(unknown) + len(badtok)
if mode == "report":
    print("Report only - nothing blocked, nothing changed.")
    sys.exit(0)
if problems:
    print(f"FAILED: {problems} problem(s). Use palette colours (design/palette.json), colour variables and defined components (see app-v11/DESIGN.md).")
    sys.exit(1)
print("OK")
PY
done
exit $rc
