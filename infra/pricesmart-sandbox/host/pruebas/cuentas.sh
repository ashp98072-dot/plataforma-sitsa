#!/usr/bin/env bash
# Cuentas administrativas de MariaDB: tras una interrupción abrupta (estado que deja un kill -9 a mitad de uso: marca presente y cuenta desbloqueada) se vuelven
# a bloquear por TRES vías: la unidad de arranque, el monitoreo (alerta) y cualquier ejecución posterior del instalador.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
bloqueada() { mariadb --protocol=socket -uroot -N -e "SHOW CREATE USER '$1'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK'; }
interrumpir() { : > "$ESTADO/cuentas-desbloqueadas"; mariadb --protocol=socket -uroot -e "ALTER USER '$1'@'127.0.0.1' ACCOUNT UNLOCK"; bloqueada "$1" && mal "no se pudo simular la interrupción"; true; }

for c in pricesmart_instalador pricesmart_restaurador; do bloqueada "$c" && ok "$c bloqueada tras la instalación" || mal "$c no está bloqueada"; done

paso "interrupción → arranque del sistema (pricesmart-sandbox-cuentas.service)"
interrumpir pricesmart_instalador
systemctl start pricesmart-sandbox-cuentas.service
bloqueada pricesmart_instalador && [[ ! -e "$ESTADO/cuentas-desbloqueadas" ]] && ok "la unidad de arranque volvió a bloquear y retiró la marca" || mal "la unidad de arranque no bloqueó"

paso "interrupción → el monitoreo alerta"
interrumpir pricesmart_restaurador
if systemctl start pricesmart-sandbox-monitoreo.service; then mal "el monitoreo no alertó con una cuenta desbloqueada"; fi
journalctl -u pricesmart-sandbox-monitoreo.service -o cat --no-pager | grep '"alertas"' | tail -1 | tee "$EV/monitoreo-alerta-cuenta.json" | grep -q 'cuenta_desbloqueada:pricesmart_restaurador' && ok "el monitoreo alertó cuenta_desbloqueada y marca_cuentas_desbloqueadas" || mal "alerta esperada ausente"

paso "→ la siguiente ejecución del instalador (postcheck) bloquea y queda limpia"
exige_postcheck_limpio "tras recuperar las cuentas"
bloqueada pricesmart_restaurador && ok "pricesmart_restaurador bloqueada de nuevo" || mal "sigue desbloqueada"
systemctl start pricesmart-sandbox-monitoreo.service && ok "monitoreo sin alertas tras la recuperación" || mal "el monitoreo sigue alertando"
