#!/usr/bin/env bash
# RETORNO a «sin homologación» (plantilla; sudo, solo en el servidor de homologación). Elimina el servicio, el proxy y el bloqueo, y deja los datos cifrados/retenidos o los destruye
# SOLO si se pasa --destruir-datos (confirmación explícita). No toca producción, DNS, certificados de otros sitios ni respaldos de producción.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "ejecute con sudo"; exit 1; }
DESTRUIR=no; [ "${1:-}" = "--destruir-datos" ] && DESTRUIR=si
bash "$(dirname "$0")/apagar.sh"
echo "5) retirar unidades y plantillas instaladas"
rm -f /etc/systemd/system/hom-web.service /etc/systemd/system/hom-verificador.service; rm -rf /etc/systemd/system/hom-mariadb.service.d; systemctl daemon-reload
rm -f /etc/hom/hom-web.env; rm -rf /etc/hom-verificador
nft delete table inet hom_salida 2>/dev/null || true
if [ "$DESTRUIR" = si ]; then
  echo "6) DESTRUCCIÓN confirmada de los datos de homologación (solo sintéticos)"
  rm -rf /var/lib/hom-mysql /var/lib/hom-web /var/log/hom-web /etc/hom-secretos
  echo "   los respaldos en /var/backups/hom NO se borran con este script: elimínelos manualmente tras revisar su retención"
else
  echo "6) datos conservados (use --destruir-datos para eliminarlos)"
fi
echo "Retorno completado. Producción no fue modificada."
