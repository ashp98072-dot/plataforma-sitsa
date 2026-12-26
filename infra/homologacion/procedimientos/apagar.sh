#!/usr/bin/env bash
# APAGADO ORDENADO de la homologación (plantilla; se ejecuta con sudo en el servidor de homologación, nunca en producción).
# Deja el servidor «cerrado»: sin servicio web, sin proxy y sin base de datos expuesta. NO borra datos ni respaldos.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "ejecute con sudo"; exit 1; }
echo "1) cerrar el acceso HTTPS"; rm -f /etc/nginx/conf.d/hom.conf /etc/nginx/sites-enabled/hom.conf; nginx -t && systemctl reload nginx
echo "2) detener la aplicación y el servicio verificador"; systemctl stop hom-web.service || true; systemctl disable hom-web.service || true; systemctl stop hom-verificador.service || true; systemctl disable hom-verificador.service || true
echo "3) respaldo final (solo datos sintéticos) y detención de la base"
if systemctl is-active --quiet hom-mariadb.service; then
  install -d -m 0700 -o hom-respaldo -g hom-respaldo /var/backups/hom
  sudo -u hom-respaldo node /opt/hom/app/scripts/hostinger/homologacion-servidor.mjs respaldar || echo "AVISO: respaldo final no realizado"
  systemctl stop hom-mariadb.service
fi
echo "4) mantener el bloqueo de salida del SO activo (hom_salida) hasta el retiro definitivo"
nft list table inet hom_salida >/dev/null
echo "Homologación APAGADA. Los datos y respaldos siguen en /var/lib/hom-mysql y /var/backups/hom."
