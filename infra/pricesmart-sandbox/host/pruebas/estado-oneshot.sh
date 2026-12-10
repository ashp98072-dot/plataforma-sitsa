#!/usr/bin/env bash
# PRICESMART API-18G (H02) — lógica de estado_oneshot (clasificación de la última ejecución de una unidad oneshot) contra salidas de `systemctl show` SIMULADAS.
# No necesita root ni systemd: se puede ejecutar en cualquier máquina. Las pruebas con systemd real están en arranque.sh.
set -Eeuo pipefail
INST="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/instalar.sh"
FALLOS=0
# shellcheck disable=SC1090
eval "$(sed -n '/^estado_oneshot() {/,/^}/p' "$INST")"
SALIDA=""
systemctl() { [[ "$1" == show ]] && printf '%s\n' "$SALIDA"; }
caso() {   # caso <esperado> <descripción> <ActiveState> <Result> <ExecMainStatus> <ExitTimestampMonotonic>
  local esp=$1 desc=$2 rc=0
  SALIDA=$(printf 'ActiveState=%s\nResult=%s\nExecMainStatus=%s\nExecMainExitTimestampMonotonic=%s\n' "$3" "$4" "$5" "$6")
  estado_oneshot x.service || rc=$?
  if [[ $rc -eq $esp ]]; then printf 'OK   %s (rc=%s)\n' "$desc" "$rc"; else printf 'FALLA %s: esperado %s, obtenido %s\n' "$desc" "$esp" "$rc"; FALLOS=$((FALLOS+1)); fi
}
caso 0 "ejecutada y terminada bien en este arranque"                    inactive success   0 123456789
caso 1 "FALLIDA (el caso H01: systemctl --failed la mostraba)"          failed   exit-code 1 123456789
caso 1 "resultado distinto de success aunque ya no esté en failed"      inactive exit-code 1 123456789
caso 1 "timeout"                                                         failed   timeout   0 123456789
caso 2 "habilitada pero NUNCA ejecutada en este arranque (is-enabled bastaba)" inactive success 0 0
caso 3 "ejecutándose ahora"                                              activating success 0 0
SALIDA=""; rc=0; estado_oneshot x.service || rc=$?
if [[ $rc -eq 1 ]]; then echo "OK   sin respuesta de systemd = falla (no se aprueba por omisión)"; else echo "FALLA sin respuesta de systemd debería fallar"; FALLOS=$((FALLOS+1)); fi
[[ $FALLOS -eq 0 ]] || { echo "estado_oneshot: $FALLOS fallas" >&2; exit 1; }
echo "estado_oneshot: todos los casos correctos"
