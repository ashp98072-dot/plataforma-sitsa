#!/usr/bin/env bash
# MIL-ACEL-HOSTINGER-03 P0-B — REPORTES SEMANALES acreditados DENTRO del artefacto de homologación servido con `next start` (NODE_ENV=production, perfil homologacion-servidor).
# Reutiliza SIN CAMBIOS los recorridos REP-SEM (capturas-f4/f6/f7/f8, preparar-rep-sem-integrado): solo cambia el destino (hom_sintetico, cuenta hom_app ya endurecida) y el servidor.
#   fase f7: reporte APROBADO (F3–F6 en navegador) → borrador de factura (F7)
#   fase f8: reporte APROBADO → factura → certificación simulada → CxC → cobro → conciliación → Mayor → reversión → anulación fiscal simulada → refacturación (F8) + controles Q0 / sin duplicados
# Precondiciones (las ejecuta el workflow): instalar → sembrar (laboratorio-f2 --perfil=homologacion) → sellar → endurecer → probar-aislamiento. Datos SINTÉTICOS.
set -euo pipefail
cd "$(dirname "$0")/../../.."
FASE="${1:?fase f7|f8}"; LAB=/tmp/rep-lab; SAL="${2:-artifacts/evidencia-hom-$FASE}"; mkdir -p "$SAL"
export REP_ARNES_DESTRUCTIVO=SI REP_DB_HOST=127.0.0.1 REP_DB_PORT="${REP_DB_PORT:-3418}" REP_LAB_SIN_TLS=SI
export PW_NODE_MODULES="${PW_NODE_MODULES:-$RUNNER_TEMP/pw/node_modules/}"
trap 'node scripts/ci/hostinger/servir-homologacion.mjs --detener --salida="$LAB" || true' EXIT
node scripts/ci/hostinger/servir-homologacion.mjs --dir="$RUNNER_TEMP/hom" --puerto=3111 --lab="$LAB/laboratorio-f2.json" --salida="$LAB"
node scripts/ci/rep-sem/capturas-f4.mjs --salida=/tmp/f4-previo >/dev/null 2>&1 || true
node scripts/ci/rep-sem/capturas-f6.mjs --salida=/tmp/f6-previo --detener=aprobado >/dev/null
# En el perfil de homologación la emisión de una factura CERTIFICADA genera su partida de laboratorio: exige el plan de cuentas y los roles del laboratorio (como F8).
REP_INT_PREPARAR="$LAB/laboratorio-f2.json" npx vitest run src/lib/contabilidad/consolidacion/preparar-rep-sem-integrado.db.test.ts --no-file-parallelism
if [ "$FASE" = f7 ]; then
  node scripts/ci/rep-sem/capturas-f7.mjs --salida="$SAL"
else
  node scripts/ci/rep-sem/capturas-f8.mjs --salida="$SAL"
  node scripts/ci/hostinger/controles-reportes-fondos.mjs --db-port="$REP_DB_PORT" --solo-reportes
fi
# El servidor SIGUE verificando su perfil durante todo el recorrido: si se hubiera invalidado, habría terminado con código 78.
! grep -q "PERFIL INVALIDADO\|PERFIL RECHAZADO" "$LAB/next.log" || { echo "El perfil se invalidó durante el recorrido"; tail -20 "$LAB/next.log"; exit 1; }
echo "REP-SEM $FASE acreditado en el artefacto de homologación"
