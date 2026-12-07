#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Pruebas SQL: migra una base plantilla y corre cada *.prueba.sql en una copia
# aislada de esa plantilla (CREATE DATABASE ... TEMPLATE).
# Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres bash db/pruebas/ejecutar.sh
#      (con docker compose: PGPASSWORD=nexia bash db/pruebas/ejecutar.sh)
# Requiere psql y un usuario con permiso para crear bases y roles.
# -----------------------------------------------------------------------------
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${NEXIA_DB_PRUEBAS:-nexia_pruebas}"
PLANTILLA="${BASE}_plantilla"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

dropdb --if-exists "$PLANTILLA" >/dev/null 2>&1
createdb "$PLANTILLA"
for archivo in "$DIR"/migraciones/*.sql "$DIR"/semillas/*.sql "$DIR"/semillas/desarrollo/*.sql; do
  "${PSQL[@]}" -1 -d "$PLANTILLA" -f "$archivo"
done
echo "▸ base plantilla migrada"

estado=0
for prueba in "$DIR"/pruebas/*.prueba.sql; do
  copia="${BASE}_$(basename "$prueba" .prueba.sql)"
  dropdb --if-exists "$copia" >/dev/null 2>&1
  createdb -T "$PLANTILLA" "$copia"
  echo "▸ $(basename "$prueba")"
  if ! "${PSQL[@]}" -o /dev/null -d "$copia" -f "$prueba" 2>&1 | sed 's/^psql:[^ ]* WARNING:  /  /'; then
    estado=1
  fi
  [[ "${NEXIA_CONSERVAR_DB:-0}" == "1" ]] || dropdb "$copia"
done

dropdb "$PLANTILLA"
exit $estado
