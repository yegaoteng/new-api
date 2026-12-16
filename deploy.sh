#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
W=(npx wrangler)
[ -d node_modules ] || npm install --silent

DBJSON=$("${W[@]}" d1 create xfan-db --json 2>/dev/null || "${W[@]}" d1 list --json)
DBID=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const a=Array.isArray(j)?j:[j];const d=a.find(x=>x.name==="xfan-db"||x.database_name==="xfan-db")||a[0];process.stdout.write(String(d.uuid||d.id||d.database_id||""))})' <<<"$DBJSON")
[ -n "$DBID" ] || { echo "d1 id missing"; exit 1; }
sed -i "s|database_id = \".*\"|database_id = \"$DBID\"|" wrangler.toml
"${W[@]}" d1 execute xfan-db --remote --file=./schema.sql
"${W[@]}" d1 execute xfan-db --remote --command "ALTER TABLE mods ADD COLUMN environment TEXT NOT NULL DEFAULT 'both'" >/dev/null 2>&1 || true

if [ ! -f .secrets ]; then
  printf 'SESSION_SECRET=%s\nMASTER_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .secrets
fi
. ./.secrets

OUT=$("${W[@]}" deploy 2>&1)
echo "$OUT"
SITE=$(printf '%s' "$OUT" | grep -oE 'https://prism\.[a-zA-Z0-9._-]+\.workers\.dev' | head -n1 || true)
if [ -n "$SITE" ]; then
  sed -i "s|BASE_URL = \".*\"|BASE_URL = \"$SITE\"|" wrangler.toml
fi

put_secret() { printf '%s' "$2" | "${W[@]}" secret put "$1" >/dev/null 2>&1 || true; }
put_secret SESSION_SECRET "$SESSION_SECRET"
put_secret MASTER_KEY "$MASTER_KEY"
put_secret AUTH_CLIENT_SECRET "${AUTH_CLIENT_SECRET:-}"
put_secret LITTLESKIN_CLIENT_SECRET "${LITTLESKIN_CLIENT_SECRET:-}"
put_secret BREVO_API_KEY "${BREVO_API_KEY:-}"
if [ -n "${NEON_DATABASE_URL:-}" ]; then put_secret NEON_DATABASE_URL "$NEON_DATABASE_URL"; fi
put_secret CURSEFORGE_API_KEY "${CURSEFORGE_API_KEY:-}"
put_secret ADMIN_IDS "${ADMIN_IDS:-}"

"${W[@]}" deploy