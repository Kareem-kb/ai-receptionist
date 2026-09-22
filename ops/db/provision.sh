#!/usr/bin/env bash
# Provisions ai-mind databases inside the ai-mind-db PostgreSQL container.
#
# Mirrors the release-gate application order:
#   auth shim -> schema files (order declared by config.toml) -> seed.sql
#
# Usage (on the server):
#   ./provision.sh --supabase-dir /opt/ai-mind/db/supabase
#
# Options:
#   --supabase-dir DIR   path to a copy of backend/supabase (required)
#   --databases "a b"    databases to provision (default: "ai_mind ai_mind_dev")
#   --container NAME     postgres container name (default: ai-mind-db)
#   --db-user USER       superuser inside the container (default: postgres)
#
# Safe to re-run: databases that already contain the domain schema are left
# untouched. Drop a database explicitly to re-provision it from scratch.
set -euo pipefail

CONTAINER="ai-mind-db"
DB_USER="postgres"
DATABASES="ai_mind ai_mind_dev"
SUPABASE_DIR=""
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) CONTAINER="$2"; shift 2 ;;
    --db-user) DB_USER="$2"; shift 2 ;;
    --databases) DATABASES="$2"; shift 2 ;;
    --supabase-dir) SUPABASE_DIR="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$SUPABASE_DIR" ]]; then
  echo "--supabase-dir is required (path to a copy of backend/supabase)." >&2
  exit 2
fi

# Schema order comes from config.toml — the declarative source of truth.
SCHEMAS=()
while IFS= read -r line; do
  SCHEMAS+=("$line")
done < <(
  sed -n '/schema_paths/,/\]/p' "$SUPABASE_DIR/config.toml" \
    | grep -o '"\./[^"]*\.sql"' | tr -d '"' | sed 's|^\./||'
)
if [[ ${#SCHEMAS[@]} -eq 0 ]]; then
  echo "config.toml declares no schema_paths." >&2
  exit 1
fi

psql_file() { # psql_file <database> <file>
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$1" -v ON_ERROR_STOP=1 < "$2"
}

psql_sql() { # psql_sql <database> <sql>
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$1" -tAc "$2"
}

database_exists() {
  psql_sql postgres "SELECT 1 FROM pg_database WHERE datname = '$1'" | grep -q 1
}

domain_table_count() {
  psql_sql "$1" "SELECT count(*) FROM pg_tables WHERE schemaname IN ('business','catalog','scheduling','engagement','automation','knowledge','clinical')"
}

for db in $DATABASES; do
  echo "==> $db"
  if ! database_exists "$db"; then
    docker exec -i "$CONTAINER" createdb -U "$DB_USER" "$db"
    echo "    created database"
  fi

  echo "    applying auth shim"
  psql_file "$db" "$SCRIPT_DIR/auth_shim.sql"

  if [[ "$(domain_table_count "$db")" -gt 0 ]]; then
    echo "    domain schema already present — skipping schemas/seed"
    echo "    (drop the database to re-provision from scratch)"
    continue
  fi

  for schema in "${SCHEMAS[@]}"; do
    echo "    applying $schema"
    psql_file "$db" "$SUPABASE_DIR/$schema"
  done

  echo "    applying seed.sql"
  psql_file "$db" "$SUPABASE_DIR/seed.sql"
done

echo
echo "Provisioning complete. Verify with:"
echo "  docker exec -it $CONTAINER psql -U $DB_USER -d ai_mind -c '\\dx'"
echo "  docker exec -it $CONTAINER psql -U $DB_USER -d ai_mind -c 'SELECT count(*) FROM catalog.services;'"
