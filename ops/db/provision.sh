#!/usr/bin/env bash
# Provisions ai-receptionist databases inside the ai-receptionist-db PostgreSQL container.
#
# Mirrors the release-gate application order:
#   auth shim -> schema files (order declared by config.toml) -> seed.sql
#
# Usage (on the server):
#   ./provision.sh --database-dir /opt/ai-receptionist/db/database
#
# Options:
#   --database-dir DIR   path to a copy of backend/database (required)
#   --databases "a b"    databases to provision (default: "ai_receptionist ai_receptionist_dev")
#   --container NAME     postgres container name (default: ai-receptionist-db)
#   --db-user USER       superuser inside the container (default: postgres)
#
# Environment (both optional; the owner link is skipped when either is unset):
#   AI_RECEPTIONIST_OWNER_AUTH_ID    the Supabase Auth UUID of the dashboard owner
#   AI_RECEPTIONIST_OWNER_EMAIL      that user's email address
#
# The owner UUID must be Supabase's real one: the frontend presents a JWT whose
# sub claim is that UUID, and auth.middleware.ts matches it against
# business.people.auth_user_id. A generated UUID signs in but never authorizes.
#
# Safe to re-run: databases that already contain the domain schema are left
# untouched. Drop a database explicitly to re-provision it from scratch.
set -euo pipefail

CONTAINER="ai-receptionist-db"
DB_USER="postgres"
DATABASES="ai_receptionist ai_receptionist_dev"
DATABASE_DIR=""
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) CONTAINER="$2"; shift 2 ;;
    --db-user) DB_USER="$2"; shift 2 ;;
    --databases) DATABASES="$2"; shift 2 ;;
    --database-dir) DATABASE_DIR="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$DATABASE_DIR" ]]; then
  echo "--database-dir is required (path to a copy of backend/database)." >&2
  exit 2
fi

# Schema order comes from config.toml — the declarative source of truth.
SCHEMAS=()
while IFS= read -r line; do
  SCHEMAS+=("$line")
done < <(
  sed -n '/schema_paths/,/\]/p' "$DATABASE_DIR/config.toml" \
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
  psql_sql "$1" "SELECT count(*) FROM pg_tables WHERE schemaname IN ('business','catalog','scheduling','engagement','automation','clinical')"
}

# The dashboard owner cannot be seeded: the UUID belongs to Supabase Auth, and
# business.people.auth_user_id foreign-keys the auth.users mirror. Both inserts
# are guarded so re-running never duplicates a row or fights the single-owner
# unique index. Values are passed as psql variables, never interpolated.
link_owner() { # link_owner <database>
  local db="$1"

  if [[ -z "${AI_RECEPTIONIST_OWNER_AUTH_ID:-}" || -z "${AI_RECEPTIONIST_OWNER_EMAIL:-}" ]]; then
    echo "    AI_RECEPTIONIST_OWNER_AUTH_ID / AI_RECEPTIONIST_OWNER_EMAIL not set — skipping owner link"
    echo "    (nobody can reach the dashboard until an owner is linked)"
    return 0
  fi

  if [[ ! "$AI_RECEPTIONIST_OWNER_AUTH_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
    echo "AI_RECEPTIONIST_OWNER_AUTH_ID must be a UUID, got: $AI_RECEPTIONIST_OWNER_AUTH_ID" >&2
    return 1
  fi

  echo "    linking dashboard owner $AI_RECEPTIONIST_OWNER_EMAIL"
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$db" -v ON_ERROR_STOP=1 \
    -v owner_id="$AI_RECEPTIONIST_OWNER_AUTH_ID" \
    -v owner_email="$AI_RECEPTIONIST_OWNER_EMAIL" >/dev/null <<'SQL'
INSERT INTO auth.users (id, email)
SELECT :'owner_id'::uuid, :'owner_email'
 WHERE NOT EXISTS (
         SELECT 1 FROM auth.users WHERE id = :'owner_id'::uuid
       );

INSERT INTO business.people (
  auth_user_id,
  person_type,
  dashboard_role,
  display_name
)
SELECT :'owner_id'::uuid, 'administrator', 'owner', :'owner_email'
 WHERE NOT EXISTS (
         SELECT 1
           FROM business.people
          WHERE auth_user_id = :'owner_id'::uuid
             OR dashboard_role = 'owner'
       );
SQL

  psql_sql "$db" "SELECT '    owner is now: ' || display_name || ' <' || auth_user_id::text || '>' FROM business.people WHERE dashboard_role = 'owner'"
}

enable_pg_stat_statements() { # enable_pg_stat_statements <database>
  local db="$1"
  # Needs the extensions schema created by schemas/00_extensions.sql, and the
  # library preloaded via shared_preload_libraries in docker-compose.yml.
  if [[ "$(psql_sql "$db" "SELECT count(*) FROM pg_namespace WHERE nspname = 'extensions'")" != "1" ]]; then
    return 0
  fi
  echo "    enabling pg_stat_statements"
  psql_sql "$db" "CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions" >/dev/null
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
  else
    for schema in "${SCHEMAS[@]}"; do
      echo "    applying $schema"
      psql_file "$db" "$DATABASE_DIR/$schema"
    done

    echo "    applying seed.sql"
    psql_file "$db" "$DATABASE_DIR/seed.sql"
  fi

  # Owner link first: it is required for dashboard access, whereas
  # pg_stat_statements is monitoring convenience and must not block it.
  link_owner "$db"
  enable_pg_stat_statements "$db"
done

echo
echo "Provisioning complete. Verify with:"
echo "  docker exec -it $CONTAINER psql -U $DB_USER -d ai_receptionist -c '\\dx'"
echo "  docker exec -it $CONTAINER psql -U $DB_USER -d ai_receptionist -c 'SELECT count(*) FROM catalog.services;'"
