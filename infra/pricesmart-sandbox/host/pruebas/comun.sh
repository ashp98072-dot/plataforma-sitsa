#!/usr/bin/env bash
# Utilidades de las pruebas del instalador del host (SOLO CI, máquinas desechables). Nunca se ejecutan en un servidor real.
set -Eeuo pipefail
INST="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/instalar.sh"
EV=${EV:-/tmp/evidencias}; mkdir -p "$EV"
# shellcheck disable=SC2034  # variables que usan los scripts que cargan este archivo
SBX=/opt/pricesmart-sandbox/sandbox; RESPALDOS=/var/backups/pricesmart-sandbox; ESTADO=/var/lib/pricesmart-sandbox-instalador
paso() { printf '\n=== %s\n' "$*" >&2; }
ok() { printf 'OK   %s\n' "$*" | tee -a "$EV/resultados.txt" >&2; }
mal() { printf 'FALLA %s\n' "$*" | tee -a "$EV/resultados.txt" >&2; exit 1; }
# Conexión TCP desde un espacio de red: 0 = conecta, 1 = no conecta (en 3 s).
conecta() { ip netns exec "$1" timeout 3 bash -c "</dev/tcp/$2/$3" >/dev/null 2>&1; }
postcheck_fallas() { bash "$INST" postcheck 2>/dev/null | sed -n 's/.*"fallas":\([0-9]*\).*/\1/p'; }
exige_postcheck_limpio() { local f; f=$(postcheck_fallas || true); [[ "$f" == 0 ]] || mal "postcheck con fallas=${f:-?} ($1)"; ok "postcheck sin fallas ($1)"; }
