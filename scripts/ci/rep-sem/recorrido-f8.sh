#!/usr/bin/env bash
# MIL-CONSOL-17 P0-A — Recorrido ÚNICO integrado REP-SEM + MILENIUM en UNA base desechable con el perfil `rep-sem-integrado-ci` (solo GitHub Actions + MariaDB 11.8.9 desechable):
# laboratorio → instalación integrada verificada → F4/F6 (reporte aprobado) → preparación contable → capturas-f8 (factura → certificación simulada → vencimiento → cobro → conciliación → Mayor →
# desconciliación → reversión del cobro → anulación fiscal simulada → refacturación). Datos SINTÉTICOS.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export REP_ARNES_DESTRUCTIVO=SI
LAB=/tmp/rep-lab; mkdir -p "$LAB"
node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --perfil=integrado --salida="$LAB"
node scripts/ci/rep-sem/instalar-integrado.mjs --lab="$LAB/laboratorio-f2.json"
python3 - <<'PY'
import json
j=json.load(open('/tmp/rep-lab/laboratorio-f2.json'))
open('/tmp/rep-lab/lab.env','w').write("".join(f"export {k}='{v}'\n" for k,v in j['env'].items()))
PY
rm -rf .next/dev
( source "$LAB/lab.env"; nohup npx next dev --webpack -p 3111 -H 127.0.0.1 > "$LAB/next.log" 2>&1 & echo $! > "$LAB/next.pid" )
for i in $(seq 1 90); do code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 120 -X POST http://127.0.0.1:3111/api/auth/login -H 'content-type: application/json' -d '{"username":"x","password":"y"}' || true); [ "$code" = 401 ] && break; sleep 2; done
node scripts/ci/rep-sem/capturas-f4.mjs --salida=/tmp/f4-previo >/dev/null 2>&1 || true
node scripts/ci/rep-sem/capturas-f6.mjs --salida=/tmp/f6-previo --detener=aprobado >/dev/null
( source "$LAB/lab.env"; REP_INT_PREPARAR="$LAB/laboratorio-f2.json" npx vitest run src/lib/contabilidad/consolidacion/preparar-rep-sem-integrado.db.test.ts --no-file-parallelism )
node scripts/ci/rep-sem/capturas-f8.mjs "$@"
