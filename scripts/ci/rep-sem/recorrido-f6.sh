#!/usr/bin/env bash
# REP-SEM-06 (F6) — recorrido reproducible: recrea el laboratorio desechable (datos SINTÉTICOS), levanta la app en 127.0.0.1:3111 y graba las capturas con Chrome real.
# Requiere: MariaDB local en REP_DB_SOCKET, Playwright en /opt/npm-tools y google-chrome. Nunca usa una base real.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export REP_ARNES_DESTRUCTIVO=SI; [ -n "${REP_DB_PORT:-}" ] || export REP_DB_SOCKET="${REP_DB_SOCKET:-/tmp/mdb.sock}"
LAB=/tmp/rep-lab; mkdir -p "$LAB"
[ -f "$LAB/next.pid" ] && kill "$(cat "$LAB/next.pid")" 2>/dev/null || true
pkill -f "next dev --webpack -p 3111" 2>/dev/null || true
[ -f "$LAB/laboratorio-f2.json" ] && node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=eliminar --salida="$LAB" || true
node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --salida="$LAB"
python3 - <<'PY'
import json
j=json.load(open('/tmp/rep-lab/laboratorio-f2.json'))
open('/tmp/rep-lab/lab.env','w').write("".join(f"export {k}='{v}'\n" for k,v in j['env'].items()))
PY
rm -rf .next/dev
( source "$LAB/lab.env"; nohup npx next dev --webpack -p 3111 -H 127.0.0.1 > "$LAB/next.log" 2>&1 & echo $! > "$LAB/next.pid" )
for i in $(seq 1 60); do code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 120 -X POST http://127.0.0.1:3111/api/auth/login -H 'content-type: application/json' -d '{"username":"x","password":"y"}' || true); [ "$code" = 401 ] && break; sleep 2; done
node scripts/ci/rep-sem/capturas-f4.mjs --salida=/tmp/f4-previo >/dev/null 2>&1 || true   # prepara el estado (tarifas adoptadas, líneas calculadas y una ajustada) con el mismo flujo ya acreditado
node scripts/ci/rep-sem/capturas-f6.mjs "$@"
