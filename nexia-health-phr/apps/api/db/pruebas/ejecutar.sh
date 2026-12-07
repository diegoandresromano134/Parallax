#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Crea una base efímera, aplica migraciones + semillas y corre las pruebas SQL.
# Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres bash db/pruebas/ejecutar.sh
#      (con docker compose: PGPASSWORD=nexia bash db/pruebas/ejecutar.sh)
# Requiere psql y un usuario con permiso para crear bases y roles.
# -----------------------------------------------------------------------------
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${NEXIA_DB_PRUEBAS:-nexia_pruebas}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

dropdb --if-exists "$BASE" >/dev/null
createdb "$BASE"

for archivo in "$DIR"/migraciones/*.sql "$DIR"/semillas/*.sql "$DIR"/semillas/desarrollo/*.sql; do
  echo "▸ $(basename "$archivo")"
  "${PSQL[@]}" -1 -d "$BASE" -f "$archivo"
done

echo "▸ pruebas"
"${PSQL[@]}" -o /dev/null -d "$BASE" -f "$DIR/pruebas/modulo_a.prueba.sql" 2>&1 | sed 's/^psql:[^ ]* WARNING:  //'

if [[ "${NEXIA_CONSERVAR_DB:-0}" != "1" ]]; then
  dropdb "$BASE"
fi
