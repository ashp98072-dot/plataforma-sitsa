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

paso "sesión privilegiada abierta (cliente muerto con consulta en curso) → el bloqueo la cierra"
mariadb --protocol=socket -uroot -e "ALTER USER 'pricesmart_restaurador'@'127.0.0.1' ACCOUNT UNLOCK"; : > "$ESTADO/cuentas-desbloqueadas"
( MYSQL_PWD="$(cat /etc/pricesmart-sandbox/restaurador.secret)" setsid mariadb --protocol=tcp -h127.0.0.1 -upricesmart_restaurador -N -e "SELECT SLEEP(600)" >/dev/null 2>&1 & echo $! > /tmp/cliente-colgado.pid )
for _ in $(seq 1 20); do [[ "$(mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'")" == 1 ]] && break; sleep 0.5; done
kill -9 "$(cat /tmp/cliente-colgado.pid)" 2>/dev/null || true; sleep 1
if [[ "$(mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'")" == 1 ]]; then ok "con el cliente muerto la sesión privilegiada SIGUE abierta en el servidor (riesgo reproducido)"
else ok "AVISO: el servidor cerró solo la sesión del cliente muerto (no se reprodujo la sesión colgada)"; fi
[[ "$(postcheck_fallas || true)" == 0 ]] && ok "postcheck recupera: bloquea la cuenta y CIERRA la sesión" || mal "el postcheck no recuperó la sesión abierta"
[[ "$(mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER IN ('pricesmart_instalador','pricesmart_restaurador')")" == 0 ]] && ok "ninguna sesión administrativa abierta" || mal "quedó una sesión administrativa abierta"
