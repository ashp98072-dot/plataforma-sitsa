#!/usr/bin/env bash
# PRICESMART API-18G (G02) — una reconciliación FALLIDA del indicador NO autoriza operaciones inseguras. La compuerta de arranque prueba solo «cuentas administrativas bloqueadas»; la
# seguridad de las ESCRITURAS la da el indicador positivo de root (solo `LIBRE` las permite). Sin nuevas dependencias de systemd (evita interbloqueos con «restaurar»).
# SOLO CI (máquinas desechables). Uso: reconciliacion-fallida.sh <clave-age-privada>
#  1. Estado inconsistente real (cuenta de ejecución bloqueada sin restauración): la unidad FALLA, el indicador queda EN_CURSO, el lector de la app lo ve y la cuenta rechaza la conexión.
#  2. Fallo de consulta SQL durante la reconciliación estando LIBRE: no queda LIBRE (pasa a EN_CURSO: cierra en falso).
#  3. Indicador ausente o corrupto + reconciliación fallida: el lector ve INCIERTO/EN_CURSO, nunca LIBRE.
#  4. Restauración interrumpida (SIGKILL) SIN reconciliar: el indicador ya es EN_CURSO (se publica antes de tocar nada); la app y Operaciones se niegan a arrancar; repetir «restaurar» → LIBRE.
#  5. La compuerta puede estar publicada con el indicador EN_CURSO (es lo esperado: prueban cosas distintas) y el runtime M2M sigue DISABLED con el interruptor OFF.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; T=$(mktemp -d); N=ci1; ETC=/etc/pricesmart-sandbox; PUB=/var/lib/pricesmart-sandbox-estado; IND=$PUB/restauracion
APPDB=sandbox_api02_homolog_$N; COMPUERTA=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas
trap 'rm -rf "$T"' EXIT
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
estado_ind() { sed -n 's/^ESTADO=//p' "$IND" 2>/dev/null; }
activa() { systemctl is-active --quiet "$1"; }
lector_app() { ( cd / && runuser -u pricesmart-ops -- node --experimental-strip-types --no-warnings -e "import('file:///opt/pricesmart-sandbox/app/src/lib/integrations/pricesmart/operacion/indicador-restauracion.ts').then((m) => console.log(JSON.stringify(m.leerIndicadorRestauracion())))" 2>/dev/null ); }
ve() { local et=$1 esperado=$2 v; v=$(lector_app); [[ "$v" == *"\"estado\":\"$esperado\""* ]] || mal "$et: el lector de la app ve «$v», esperado $esperado"; [[ "$esperado" != LIBRE ]] && ok "$et: la app ve $esperado → ESCRITURA_BLOQUEADA (solo LIBRE autoriza escribir)" || ok "$et: la app ve LIBRE"; }
reconciliar_unidad() { systemctl start pricesmart-sandbox-indicador.service 2> "$T/unidad.err"; }
SH="$T/shim"; mkdir -p "$SH"; REAL=$(command -v mariadb)
cat > "$SH/mariadb" <<SHIM
#!/usr/bin/env bash
case "\$*" in *"SHOW CREATE USER"*|*"FROM mysql.global_priv"*) echo "ERROR 2013: conexión perdida" >&2; exit 1 ;; esac
exec "$REAL" "\$@"
SHIM
chmod 0755 "$SH/mariadb"
restablecer() { sql "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT UNLOCK" >/dev/null 2>&1 || true; reconciliar_unidad || { cat "$T/unidad.err" >&2; mal "no se pudo restablecer el estado normal"; }; [[ "$(estado_ind)" == LIBRE ]] || mal "no se restableció LIBRE"; }

paso "0. partida: LIBRE, compuerta publicada, runtime DISABLED, interruptor OFF"
exige_postcheck_limpio "partida"; ve "partida" LIBRE
[[ -e "$COMPUERTA" ]] && ok "compuerta publicada" || mal "sin compuerta"
[[ "$(cat /opt/pricesmart-sandbox/sandbox/killswitch)" == OFF ]] && grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' "$ETC/runtime.env" && ok "runtime DISABLED y killswitch OFF" || mal "runtime o killswitch distintos"

paso "1. estado inconsistente REAL: cuenta de ejecución bloqueada sin restauración → la reconciliación FALLA y deja EN_CURSO"
sql "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT LOCK"
if reconciliar_unidad; then mal "la unidad tuvo éxito con un estado inconsistente"; fi
[[ "$(systemctl show -p Result --value pricesmart-sandbox-indicador.service)" != success ]] && ok "la unidad del indicador FALLÓ (Result=$(systemctl show -p Result --value pricesmart-sandbox-indicador.service))" || mal "la unidad no falló"
[[ "$(estado_ind)" == EN_CURSO ]] && ok "el indicador quedó EN_CURSO" || mal "indicador: $(estado_ind)"
ve "reconciliación fallida" EN_CURSO
[[ -e "$COMPUERTA" ]] && ok "la compuerta SIGUE publicada (solo prueba las cuentas administrativas: es independiente del indicador)" || ok "la compuerta no está publicada"
MYSQL_PWD="$(sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env")" mariadb --protocol=tcp --host=127.0.0.1 --user="$APPDB" -e 'SELECT 1' 2> "$T/lock.err" && mal "la cuenta bloqueada se conectó"; grep -qi 'locked' "$T/lock.err" && ok "la cuenta de ejecución RECHAZA la conexión («account is locked»): la app no puede escribir" || { cat "$T/lock.err" >&2; mal "rechazo inesperado"; }
bash "$INST" postcheck > "$T/pc1.json" 2>/dev/null || true
grep -q '"id":"INDICADOR_RESTAURACION_COHERENTE","ok":false' "$T/pc1.json" && ok "postcheck: INDICADOR_RESTAURACION_COHERENTE=false (el operador lo ve)" || mal "el postcheck no lo detectó"
restablecer; ve "recuperado" LIBRE; exige_postcheck_limpio "tras recuperar el caso 1"

paso "2. fallo de CONSULTA SQL durante la reconciliación estando LIBRE → no queda LIBRE"
PATH="$SH:$PATH" bash "$INST" reconciliar-indicador 2> "$T/f2.err" && mal "la reconciliación tuvo éxito con la consulta fallando"
grep -q 'estado inconsistente' "$T/f2.err" && ok "reconciliación fallida por la consulta (cuenta-desconocida)" || { cat "$T/f2.err" >&2; mal "motivo inesperado"; }
[[ "$(estado_ind)" == EN_CURSO ]] && ok "el indicador pasó de LIBRE a EN_CURSO (cierra en falso)" || mal "indicador: $(estado_ind)"
ve "consulta fallida" EN_CURSO
restablecer; ve "recuperado" LIBRE

paso "3. indicador AUSENTE o CORRUPTO + reconciliación fallida → INCIERTO o EN_CURSO, nunca LIBRE"
rm -f "$IND"; ve "indicador ausente" INCIERTO
PATH="$SH:$PATH" bash "$INST" reconciliar-indicador 2>/dev/null && mal "tuvo éxito con la consulta fallando"
[[ "$(estado_ind)" == EN_CURSO ]] && ok "la reconciliación fallida publicó EN_CURSO (no LIBRE)" || mal "indicador: $(estado_ind)"
printf 'basura\n' > "$IND"; ve "indicador corrupto" INCIERTO
restablecer; ve "recuperado" LIBRE

sleep 11; R=$(bash "$INST" respaldo 2> "$T/respaldo.err") || { cat "$T/respaldo.err" >&2; journalctl -u pricesmart-sandbox -o cat --no-pager -n 40 >&2 || true; ls -l /run/pricesmart-sandbox-arranque >&2 || true; bash "$INST" compuerta-vigente >&2 || true; mal "el respaldo falló (diagnóstico arriba)"; }
cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"
paso "4. restauración interrumpida (SIGKILL) SIN reconciliar: EN_CURSO desde antes de tocar nada; la app y Operaciones se niegan a arrancar"
rc=0; PS_HOST_PUNTO_CORTE=tras-bloqueo bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/corte.log" 2>&1 || rc=$?
[[ $rc -eq 137 ]] && ok "restauración cortada con SIGKILL tras bloquear las cuentas" || { cat "$T/corte.log" >&2; mal "no se cortó (rc=$rc)"; }
ve "interrumpida, sin reconciliar" EN_CURSO
[[ -e "$ESTADO/restauracion-en-curso" ]] && ok "marca de restauración incompleta presente" || mal "sin marca"
sleep 11; systemctl restart pricesmart-sandbox pricesmart-sandbox-ops 2>/dev/null || true; sleep 2   # espaciado: StartLimitBurst de systemd
{ activa pricesmart-sandbox || activa pricesmart-sandbox-ops; } && mal "la app u Operaciones arrancaron con una restauración incompleta" || ok "la app y Operaciones NO arrancan (condición de la marca de restauración incompleta)"
sleep 11; bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/fin.log" 2>&1 || { cat "$T/fin.log" >&2; mal "repetir «restaurar» falló"; }
ve "restauración completada" LIBRE; activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "la app y Operaciones arrancaron tras completar" || mal "no arrancaron"

paso "5. el runtime M2M y el interruptor no cambiaron en ningún caso"
[[ "$(cat /opt/pricesmart-sandbox/sandbox/killswitch)" == OFF ]] && grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' "$ETC/runtime.env" && ok "runtime DISABLED y killswitch OFF" || mal "cambiaron"
exige_postcheck_limpio "final"
