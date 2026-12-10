#!/usr/bin/env bash
# PRICESMART API-18G (G01) — VIGENCIA de la compuerta de arranque seguro. Una compuerta publicada antes NO debe autorizar un arranque inseguro después.
# SOLO CI (máquinas desechables). Uso: compuerta.sh <clave-age-privada>
#  a. Compuerta + cuentas bloqueadas: vigente y la app arranca.
#  b. Compuerta ANTIGUA con una cuenta desbloqueada a mano: el arranque se NIEGA (ExecStartPre de solo lectura), aunque el archivo exista.
#  c. Marca de «desbloqueada» presente / sesión administrativa existente / fallo de consulta: ningún arranque, y se recupera con `bloquear-admin`.
#  d. Operación que desbloquea (restauración): la compuerta desaparece mientras dura y se republica (ORIGEN=operacion) tras bloquear y verificar.
#  e. Interrupción ABRUPTA (SIGKILL) con la cuenta desbloqueada: sin compuerta, sin arranque; recuperación con el cerrojo (estado) y repetición de la restauración.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; T=$(mktemp -d); ETC=/etc/pricesmart-sandbox
COMPUERTA=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
activa() { systemctl is-active --quiet "$1"; }
bloqueada() { sql "SHOW CREATE USER '$1'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK'; }
hay_compuerta() { [[ -e "$COMPUERTA" ]]; }
# systemd limita los arranques rápidos de una unidad (StartLimitBurst=5 en 10 s, por defecto; «start-limit-hit»): la prueba espacia sus intentos para medir la compuerta y no ese límite
# (el límite no se desactiva ni se reinicia con reset-failed).
espacia() { sleep 11; }
arranca_app() { espacia; systemctl restart pricesmart-sandbox pricesmart-sandbox-ops; }
niega_arranque() { # niega_arranque <etiqueta>: tras pedir el arranque la app NO queda activa (una condición no cumplida devuelve 0 pero no arranca: se mide el resultado, no el código)
  espacia; systemctl restart pricesmart-sandbox 2> "$T/arr.err" || true; sleep 1
  if activa pricesmart-sandbox; then mal "$1: la app ARRANCÓ"; fi
  ok "$1: la app NO arrancó"
}
trap 'rm -rf "$T"; kill "${SES_PID:-0}" 2>/dev/null || true' EXIT

paso "a. estado de partida: compuerta vigente, cuentas bloqueadas, la app arranca"
exige_postcheck_limpio "estado de partida"
bash "$INST" compuerta-vigente 2>/dev/null && ok "compuerta-vigente: vigente" || mal "compuerta-vigente falló en el estado normal"
arranca_app; activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "la app y Operaciones arrancan con la compuerta vigente" || mal "no arrancan"

paso "b. compuerta ANTIGUA + cuenta administrativa desbloqueada a mano → el arranque se niega"
sql "ALTER USER 'pricesmart_restaurador'@'127.0.0.1' ACCOUNT UNLOCK"
hay_compuerta && ok "el archivo de compuerta sigue existiendo (es la compuerta antigua)" || mal "la compuerta no existe: la prueba no es la que se quería"
bash "$INST" compuerta-vigente 2> "$T/cv.err" && mal "compuerta-vigente aprobó con una cuenta desbloqueada"; grep -q 'no está confirmada como bloqueada' "$T/cv.err" && ok "compuerta-vigente: rechazada («no está confirmada como bloqueada»)" || { cat "$T/cv.err" >&2; mal "motivo inesperado"; }
niega_arranque "b"
journalctl -u pricesmart-sandbox -o cat --no-pager --since "-1min" | grep -q 'compuerta' && ok "el motivo consta en el journal de la unidad" || ok "AVISO: el journal no mostró el motivo (el rechazo sí ocurrió)"
bash "$INST" postcheck > "$EV/postcheck-compuerta-antigua.json" 2>/dev/null && mal "el postcheck aprobó con una cuenta desbloqueada"
grep -q '"id":"CUENTAS_ADMIN_BLOQUEADAS","ok":false' "$EV/postcheck-compuerta-antigua.json" && ok "postcheck: CUENTAS_ADMIN_BLOQUEADAS=false" || mal "el postcheck no lo detectó"
bash "$INST" bloquear-admin 2>/dev/null && ok "bloquear-admin: vuelve a bloquear y republica" || mal "bloquear-admin falló"
arranca_app; activa pricesmart-sandbox && ok "tras recuperar, la app arranca (sin reset-failed)" || mal "no arranca tras recuperar"

paso "c1. marca de «cuenta desbloqueada» presente → no vigente"
touch "$ESTADO/cuentas-desbloqueadas"
bash "$INST" compuerta-vigente 2>/dev/null && { rm -f "$ESTADO/cuentas-desbloqueadas"; mal "aprobó con la marca presente"; }; ok "compuerta-vigente rechazada con la marca"
niega_arranque "c1"
bash "$INST" bloquear-admin 2>/dev/null; [[ ! -e "$ESTADO/cuentas-desbloqueadas" ]] && ok "bloquear-admin retiró la marca" || mal "la marca sigue"
arranca_app

paso "c2. sesión administrativa EXISTENTE con la cuenta ya bloqueada → no vigente; bloquear-admin la cierra"
sql "ALTER USER 'pricesmart_restaurador'@'127.0.0.1' ACCOUNT UNLOCK"
( MYSQL_PWD="$(cat "$ETC/restaurador.secret")" setsid mariadb --protocol=tcp -h127.0.0.1 -upricesmart_restaurador -N -e "SELECT SLEEP(300)" >/dev/null 2>&1 & echo $! > "$T/ses.pid" )
SES_PID=$(cat "$T/ses.pid")
for _ in $(seq 1 20); do [[ "$(sql "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'")" == 1 ]] && break; sleep 0.5; done
sql "ALTER USER 'pricesmart_restaurador'@'127.0.0.1' ACCOUNT LOCK"
bloqueada pricesmart_restaurador && [[ "$(sql "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'")" == 1 ]] && ok "cuenta bloqueada pero con una sesión viva (el riesgo real)" || mal "no se montó la sesión"
bash "$INST" compuerta-vigente 2> "$T/cv2.err" && mal "aprobó con una sesión administrativa abierta"; grep -q 'sesiones administrativas abiertas' "$T/cv2.err" && ok "compuerta-vigente: rechazada por sesión abierta" || { cat "$T/cv2.err" >&2; mal "motivo inesperado"; }
niega_arranque "c2"
bash "$INST" bloquear-admin 2>/dev/null && [[ "$(sql "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'")" == 0 ]] && ok "bloquear-admin cerró la sesión y republicó" || mal "no cerró la sesión"
arranca_app

paso "c3. fallos de consulta: con el cliente SQL fallando nunca se aprueba ni se publica"
SH="$T/shim"; mkdir -p "$SH"; REAL=$(command -v mariadb)
cat > "$SH/mariadb" <<SHIM
#!/usr/bin/env bash
case "\$*" in *"SHOW CREATE USER"*|*"FROM mysql.global_priv"*|*"PROCESSLIST"*) echo "ERROR 2013: conexión perdida" >&2; exit 1 ;; esac
exec "$REAL" "\$@"
SHIM
chmod 0755 "$SH/mariadb"
PATH="$SH:$PATH" bash "$INST" compuerta-vigente 2>/dev/null && mal "compuerta-vigente aprobó con la consulta fallando"; ok "compuerta-vigente: con la consulta fallando NO aprueba"
PATH="$SH:$PATH" bash "$INST" bloquear-admin 2>/dev/null && mal "bloquear-admin tuvo éxito con la consulta fallando"
hay_compuerta && mal "quedó una compuerta con la consulta fallando" || ok "bloquear-admin con la consulta fallando: sin compuerta (cierra en falso)"
niega_arranque "c3"
bash "$INST" bloquear-admin 2>/dev/null && hay_compuerta && ok "sin el fallo, bloquear-admin republica" || mal "no se recuperó"
arranca_app; exige_postcheck_limpio "tras los fallos de consulta"

espacia; R=$(bash "$INST" respaldo 2> "$T/respaldo.err") || { cat "$T/respaldo.err" >&2; journalctl -u pricesmart-sandbox -o cat --no-pager -n 40 >&2 || true; ls -l /run/pricesmart-sandbox-arranque >&2 || true; bash "$INST" compuerta-vigente >&2 || true; mal "el respaldo falló (diagnóstico arriba)"; }
cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"
paso "d. operación que desbloquea (restauración pausada): la compuerta desaparece mientras dura y se republica tras verificar"
hay_compuerta || mal "sin compuerta de partida"
PS_HOST_PAUSA_RESTAURACION=20 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/rest.log" 2>&1 &
RPID=$!
for _ in $(seq 1 60); do [[ -e "$ESTADO/cuentas-desbloqueadas" ]] && break; sleep 1; done
[[ -e "$ESTADO/cuentas-desbloqueadas" ]] || { cat "$T/rest.log" >&2; mal "la restauración no llegó a desbloquear"; }
hay_compuerta && mal "la compuerta SIGUE publicada con la cuenta de restauración desbloqueada" || ok "con la cuenta desbloqueada NO hay compuerta"
bash "$INST" compuerta-vigente 2>/dev/null && mal "vigente durante la operación"; ok "compuerta-vigente niega durante la operación"
wait "$RPID" && ok "la restauración terminó bien" || { cat "$T/rest.log" >&2; mal "la restauración falló"; }
hay_compuerta && grep -qx 'ORIGEN=operacion' "$COMPUERTA" && ok "compuerta republicada tras bloquear y verificar (ORIGEN=operacion)" || mal "no se republicó"
activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "la restauración dejó la app y Operaciones arrancadas (sin interbloqueo)" || mal "la app no quedó activa tras restaurar"
exige_postcheck_limpio "tras la restauración con compuerta"

paso "e. interrupción ABRUPTA (SIGKILL) con la cuenta desbloqueada"
PS_HOST_PAUSA_RESTAURACION=60 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/rest2.log" 2>&1 &
RPID=$!
for _ in $(seq 1 60); do [[ -e "$ESTADO/cuentas-desbloqueadas" ]] && break; sleep 1; done
kill -9 -- "-$RPID" 2>/dev/null || kill -9 "$RPID"; wait "$RPID" 2>/dev/null || true
sleep 1
[[ -e "$ESTADO/cuentas-desbloqueadas" ]] && ! bloqueada pricesmart_restaurador && ok "tras el SIGKILL: marca presente y cuenta DESBLOQUEADA (la trampa no corrió)" || mal "no se reprodujo el estado interrumpido"
hay_compuerta && mal "el SIGKILL dejó la compuerta publicada" || ok "la compuerta NO existe (se retiró antes de desbloquear)"
niega_arranque "e"
bash "$INST" estado 2> "$T/estado.err" || true
bloqueada pricesmart_restaurador && [[ ! -e "$ESTADO/cuentas-desbloqueadas" ]] && ok "la siguiente operación con cerrojo (estado) volvió a bloquear y retiró la marca" || mal "no se recuperó"
hay_compuerta && grep -Eqx 'ORIGEN=(recuperacion|operacion)' "$COMPUERTA" && ok "compuerta republicada por la recuperación con cerrojo ($(sed -n 's/^ORIGEN=//p' "$COMPUERTA"))" || mal "la recuperación con cerrojo no republicó la compuerta"
[[ -e "$ESTADO/restauracion-en-curso" ]] && ok "la restauración quedó incompleta (marca presente): la app no arranca por su condición propia" || ok "sin marca de restauración"
espacia; bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/rest3.log" 2>&1 && ok "repetir «restaurar» completa la recuperación" || { cat "$T/rest3.log" >&2; mal "no se completó"; }
hay_compuerta && activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "compuerta publicada y app arrancada tras recuperar" || mal "estado final inesperado"
exige_postcheck_limpio "tras la interrupción abrupta y su recuperación"
