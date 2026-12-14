#!/usr/bin/env bash
# MIL-ACEL-07 (F7) — recorrido reproducible desde la interfaz: reutiliza el laboratorio y el reporte APROBADO que deja el recorrido F6 y genera el borrador de factura. Datos SINTÉTICOS.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export REP_ARNES_DESTRUCTIVO=SI; [ -n "${REP_DB_PORT:-}" ] || export REP_DB_SOCKET="${REP_DB_SOCKET:-/tmp/mdb.sock}"
bash scripts/ci/rep-sem/recorrido-f6.sh --salida=/tmp/f6-previo --detener=aprobado >/dev/null
node scripts/ci/rep-sem/capturas-f7.mjs "$@"
