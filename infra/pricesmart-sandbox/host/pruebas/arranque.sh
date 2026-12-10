#!/usr/bin/env bash
# PRICESMART API-18G — arranque del host: competencia por el cerrojo (H01) y falso positivo del postcheck (H02), sobre systemd REAL.
# SOLO CI (máquinas desechables). Uso: arranque.sh
#
# QUÉ DEMUESTRA Y QUÉ NO. systemd es real (unidades, orden, aserciones, estados `failed`), pero NO se reinicia la máquina: el «arranque» se simula quitando la compuerta de /run
# (que un reinicio vacía), parando la app y lanzando las unidades en UNA transacción (`systemctl start --no-block`). Un reinicio real en Hostinger lo valida Walter después.
#  A. CONTROL: con la configuración ANTERIOR (sin orden ni espera) la carrera reproduce H01 → `cuentas` falla «otra operación … en curso».
#  B. Configuración NUEVA con el mismo escenario → ambas terminan, en orden, y la app arranca.
#  C. Fallo deliberado del bloqueo de cuentas → la app NO arranca (aserción), postcheck NEGATIVO, recuperación sin reset-failed.
#  D. Fallo deliberado de la reconciliación → unidad fallida, indicador EN_CURSO, postcheck NEGATIVO, recuperación.
#  E. Cerrojo retenido por una restauración: sin interbloqueo, la restauración termina, las unidades fallan DENTRO de la espera acotada.
#  F. Guardas estáticas: sin reset-failed, sin prefijo «-» en ExecStart, sin reintentos ilimitados.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:-}; T=$(mktemp -d); N=ci1
SYSD=/etc/systemd/system; CERR=/run/lock/pricesmart-sandbox.lock; COMPUERTA=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas
HOSTSRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CUENTAS_U=pricesmart-sandbox-cuentas.service; IND_U=pricesmart-sandbox-indicador.service
APPDB=sandbox_api02_homolog_$N
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
prop() { systemctl show -p "$2" --value "$1"; }
activa() { systemctl is-active --quiet "$1"; }
limpiar_dropins() { rm -rf "$SYSD/$CUENTAS_U.d/zz-prueba.conf" "$SYSD/$IND_U.d/zz-prueba.conf"; rmdir "$SYSD/$CUENTAS_U.d" "$SYSD/$IND_U.d" 2>/dev/null || true; systemctl daemon-reload; }
trap 'limpiar_dropins; rm -f "$SYSD/pricesmart-prueba-arranque.target"; systemctl daemon-reload; kill "${HOLD_PID:-0}" 2>/dev/null || true' EXIT
# «Arranque» simulado: la compuerta (en /run) no existe, la app y Operaciones están paradas.
simular_arranque() { systemctl stop pricesmart-sandbox pricesmart-sandbox-ops; rm -f "$COMPUERTA"; }
esperar_no_activo() { local u; for u in "$@"; do for _ in $(seq 1 60); do [[ "$(prop "$u" ActiveState)" =~ ^(activating|deactivating)$ ]] || break; sleep 1; done; done; }
# retiene el cerrojo del instalador N segundos, como lo haría una operación en curso (mismo archivo y mismo flock)
retener_cerrojo() { ( exec 9>>"$CERR"; flock 9; printf 'pid %s · prueba-retenedor · desde %s\n' "$$" "$(date -u +%FT%TZ)" > "$CERR.info"; exec sleep "$1" ) & HOLD_PID=$!; sleep 1; }
# Una ÚNICA transacción de systemd, como el arranque real (multi-user.target «quiere» todas las unidades): el orden After=/Before= solo se aplica entre trabajos de la misma transacción.
TARGET=pricesmart-prueba-arranque.target
arranque_en_transaccion() {
  printf '[Unit]\nDescription=Prueba API-18G: arranque en una sola transacción\nWants=%s %s pricesmart-sandbox.service pricesmart-sandbox-ops.service\n' "$CUENTAS_U" "$IND_U" > "$SYSD/$TARGET"
  systemctl daemon-reload; systemctl start --no-block "$TARGET"
}
dropin() { install -d -m 0755 "$SYSD/$1.d"; printf '%b' "$2" > "$SYSD/$1.d/zz-prueba.conf"; systemctl daemon-reload; }
dropin_indicador_lento() {   # el indicador «reconcilia» reteniendo el cerrojo $1 s (imita la operación que ganó la carrera en el VPS real)
  dropin "$IND_U" "[Service]\nExecStart=\nExecStart=/usr/bin/bash -c 'exec 9>>$CERR; flock 9; sleep $1'\n"
}
mono() { prop "$1" "$2"; }

exige_postcheck_limpio "estado de partida"
[[ -f "$COMPUERTA" ]] && ok "la compuerta de arranque existe tras la instalación" || mal "no existe la compuerta de arranque"

paso "F. guardas estáticas (no ocultar errores)"
if grep -hvE '^[[:space:]]*#' "$HOSTSRC/systemd"/pricesmart-sandbox-{cuentas,indicador}.service | grep -nE 'reset-failed|ExecStart=-|Restart=|--ignore|\|\| true'; then mal "las unidades de arranque ocultan errores o reintentan"; fi
if grep -n 'reset-failed' "$INST"; then mal "el instalador usa reset-failed"; fi
grep -qx 'AssertPathExists=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas' <(systemctl cat pricesmart-sandbox) && grep -qx 'AssertPathExists=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas' <(systemctl cat pricesmart-sandbox-ops) && ok "la app y Operaciones llevan la aserción de arranque seguro" || mal "falta la aserción"
systemctl show -p After --value "$IND_U" | tr ' ' '\n' | grep -qx "$CUENTAS_U" && ok "indicador va DESPUÉS de cuentas" || mal "sin orden indicador→cuentas"
systemctl show -p After --value pricesmart-sandbox-respaldo.service | tr ' ' '\n' | grep -qx "$IND_U" && ok "respaldo va DESPUÉS de cuentas e indicador" || mal "respaldo sin orden"
for u in "$CUENTAS_U" "$IND_U"; do systemctl show -p Requires -p RequiredBy --value "$u" | tr ' ' '\n' | grep -E '^pricesmart-sandbox(-ops)?\.service$' && mal "$u es dependencia dura de la app"; done || true
ok "ninguna unidad de arranque es Requires= de la app (no hay interbloqueo con restaurar)"
systemd-analyze verify "$SYSD/$CUENTAS_U" "$SYSD/$IND_U" "$SYSD/pricesmart-sandbox-respaldo.service" 2> "$T/verify.err" || { cat "$T/verify.err" >&2; mal "systemd-analyze verify rechazó las unidades"; }
! grep -E "$CUENTAS_U|$IND_U" "$T/verify.err" && ok "systemd-analyze verify sin observaciones sobre las unidades de arranque" || { cat "$T/verify.err" >&2; mal "observaciones de systemd-analyze"; }

paso "A. CONTROL — configuración ANTERIOR (cuentas SIN espera de cerrojo): cualquier operación que tenga el cerrojo la hace fallar (H01)"
# En el VPS real esa operación era la reconciliación del indicador, que ganó la carrera. Aquí el cerrojo lo retiene una operación equivalente (mismo archivo y mismo flock).
simular_arranque
dropin "$CUENTAS_U" "[Service]\nEnvironment=PS_HOST_ESPERA_CERROJO=0\n"
retener_cerrojo 6
if systemctl start "$CUENTAS_U" 2> "$T/h01.err"; then mal "CONTROL: cuentas terminó bien con el cerrojo retenido y espera 0: la prueba no distingue lo corregido"; fi
journalctl -u "$CUENTAS_U" -o cat --no-pager --since "-2min" > "$EV/h01-control-cuentas.log" 2>&1 || true
[[ "$(prop "$CUENTAS_U" ActiveState)" == failed ]] && grep -q 'otra operación del sandbox está en curso' "$EV/h01-control-cuentas.log" && ok "CONTROL: sin espera, cuentas FALLA con «otra operación … en curso» (el estado exacto de H01)" || { cat "$EV/h01-control-cuentas.log" >&2; mal "el control no reprodujo H01"; }
arranque_en_transaccion
sleep 3
activa pricesmart-sandbox && mal "CONTROL: la app arrancó sin la compuerta" || ok "CONTROL: con cuentas fallida la app NO arranca (aserción de la compuerta)"
wait "$HOLD_PID" 2>/dev/null || true
esperar_no_activo "$CUENTAS_U" "$IND_U"
limpiar_dropins
# Recuperación SIN reset-failed: una ejecución correcta limpia el estado fallido por sí sola.
systemctl start "$CUENTAS_U"; [[ "$(prop "$CUENTAS_U" ActiveState)" != failed && "$(prop "$CUENTAS_U" Result)" == success ]] && ok "una ejecución correcta de cuentas sustituye el estado fallido (sin reset-failed)" || mal "cuentas no se recuperó"
systemctl start "$IND_U" pricesmart-sandbox pricesmart-sandbox-ops
exige_postcheck_limpio "tras el control"

paso "A2. misma situación con la configuración NUEVA: cuentas ESPERA el cerrojo (acotado) y termina bien"
simular_arranque
retener_cerrojo 6
systemctl start "$CUENTAS_U" && ok "cuentas esperó a que se liberara el cerrojo y terminó bien (espera acotada de 90 s)" || { journalctl -u "$CUENTAS_U" -o cat --no-pager -n 20 >&2; mal "cuentas falló pese a la espera"; }
wait "$HOLD_PID" 2>/dev/null || true
systemctl start "$IND_U" pricesmart-sandbox pricesmart-sandbox-ops
exige_postcheck_limpio "tras la espera del cerrojo"

paso "B. configuración NUEVA — mismo escenario (el indicador retiene el cerrojo 6 s) → orden determinista, ambas terminan, la app arranca"
simular_arranque
dropin_indicador_lento 6
arranque_en_transaccion
for _ in $(seq 1 90); do activa pricesmart-sandbox && activa pricesmart-sandbox-ops && break; sleep 1; done
activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "app y Operaciones arrancaron tras cuentas e indicador" || { journalctl -u "$CUENTAS_U" -u "$IND_U" -o cat --no-pager -n 40 >&2; mal "no arrancaron"; }
for u in "$CUENTAS_U" "$IND_U"; do [[ "$(prop "$u" Result)" == success && "$(prop "$u" ActiveState)" != failed ]] && ok "$u terminó correctamente" || mal "$u no terminó bien"; done
C_EXIT=$(mono "$CUENTAS_U" ExecMainExitTimestampMonotonic); I_START=$(mono "$IND_U" ExecMainStartTimestampMonotonic); I_EXIT=$(mono "$IND_U" ExecMainExitTimestampMonotonic)
A_ACT=$(mono pricesmart-sandbox ActiveEnterTimestampMonotonic); O_ACT=$(mono pricesmart-sandbox-ops ActiveEnterTimestampMonotonic)
printf 'cuentas_fin=%s indicador_inicio=%s indicador_fin=%s app_activa=%s ops_activa=%s (µs monotónicos)\n' "$C_EXIT" "$I_START" "$I_EXIT" "$A_ACT" "$O_ACT" | tee "$EV/arranque-orden.txt" >&2
[[ "$I_START" -ge "$C_EXIT" ]] && ok "indicador empezó DESPUÉS de que cuentas terminó" || { systemctl show -p After -p Before "$CUENTAS_U" "$IND_U" >&2; mal "indicador empezó antes de que cuentas terminara"; }
[[ "$A_ACT" -ge "$I_EXIT" && "$O_ACT" -ge "$I_EXIT" ]] && ok "app y Operaciones se activaron DESPUÉS de cuentas e indicador" || mal "la app arrancó antes de terminar las unidades de arranque"
limpiar_dropins
[[ -f "$COMPUERTA" ]] && grep -qx 'ORIGEN=unidad' "$COMPUERTA" && ok "la compuerta la publicó la unidad (ORIGEN=unidad)" || mal "la compuerta no la publicó la unidad"
systemctl start "$IND_U"
exige_postcheck_limpio "tras el arranque simulado"
bash "$INST" postcheck > "$T/pc-ok.json" 2>/dev/null || true
grep -q '"id":"BLOQUEO_CUENTAS_UNIDAD_EJECUCION","ok":true}' "$T/pc-ok.json" && ! grep -q 'NO_EJECUTADA_EN_ESTE_ARRANQUE' "$T/pc-ok.json" && ok "el postcheck acredita la EJECUCIÓN de la unidad (no solo que esté habilitada)" || mal "el postcheck no acredita la ejecución"

paso "C. fallo deliberado del bloqueo de cuentas — la app NO arranca y el postcheck lo DETECTA"
simular_arranque
dropin "$CUENTAS_U" "[Service]\nEnvironment=PS_HOST_ESPERA_CERROJO=3\n"
retener_cerrojo 12
arranque_en_transaccion
sleep 6
esperar_no_activo "$CUENTAS_U" "$IND_U" pricesmart-sandbox pricesmart-sandbox-ops
[[ "$(prop "$CUENTAS_U" ActiveState)" == failed ]] && ok "cuentas quedó FAILED (cerrojo retenido más que la espera acotada)" || { systemctl status "$CUENTAS_U" --no-pager >&2 || true; mal "cuentas no falló"; }
journalctl -u "$CUENTAS_U" -o cat --no-pager --since "-2min" | grep -q 'otra operación del sandbox está en curso' && ok "mensaje claro y sin tocar nada" || mal "mensaje esperado ausente"
[[ ! -e "$COMPUERTA" ]] && ok "sin compuerta (cierra en falso)" || mal "la compuerta existe a pesar del fallo"
if activa pricesmart-sandbox || activa pricesmart-sandbox-ops; then mal "LA APP ARRANCÓ con el bloqueo de cuentas fallido (condición insegura)"; fi
ok "la app y Operaciones NO arrancaron"
[[ "$(prop pricesmart-sandbox AssertResult)" == no ]] && ok "AssertResult=no: systemd rechazó el arranque por la aserción" || mal "AssertResult inesperado: $(prop pricesmart-sandbox AssertResult)"
if systemctl start pricesmart-sandbox 2> "$T/start.err"; then mal "systemctl start de la app tuvo éxito sin la compuerta"; fi
ok "systemctl start de la app falla sin la compuerta"
kill "$HOLD_PID" 2>/dev/null || true; wait "$HOLD_PID" 2>/dev/null || true
paso "C. postcheck NEGATIVO: unidad de seguridad fallida con is-enabled verdadero (el falso positivo de H02)"
systemctl is-enabled --quiet "$CUENTAS_U" && ok "la unidad sigue HABILITADA (lo único que comprobaba el postcheck anterior)" || mal "la unidad no está habilitada"
if bash "$INST" postcheck > "$EV/postcheck-negativo-cuentas-fallida.json" 2> "$T/pc.err"; then mal "EL POSTCHECK APROBÓ con la unidad de cuentas fallida (falso positivo H02)"; fi
for id in BLOQUEO_CUENTAS_UNIDAD_EJECUCION UNIDADES_SEGURIDAD_SIN_FALLO ARRANQUE_SEGURO_COMPUERTA_VALIDA SERVICIO_APP_ACTIVO; do
  grep -q "\"id\":\"$id\",\"ok\":false" "$EV/postcheck-negativo-cuentas-fallida.json" && ok "postcheck: $id=false" || { cat "$EV/postcheck-negativo-cuentas-fallida.json" >&2; mal "el postcheck no marcó $id"; }
done
grep -q '"id":"BLOQUEO_CUENTAS_UNIDAD_HABILITADA","ok":true' "$EV/postcheck-negativo-cuentas-fallida.json" && ok "y BLOQUEO_CUENTAS_UNIDAD_HABILITADA=true: ya no basta para aprobar" || mal "comprobación de habilitada ausente"
paso "C. recuperación: se corrige la causa y se vuelve a ejecutar la unidad (sin reset-failed ni prefijos que ignoren errores)"
limpiar_dropins
systemctl start "$CUENTAS_U" && [[ -f "$COMPUERTA" ]] && ok "cuentas se ejecutó bien y publicó la compuerta" || mal "no se recuperó"
systemctl start "$IND_U" pricesmart-sandbox pricesmart-sandbox-ops
exige_postcheck_limpio "tras recuperar el bloqueo de cuentas"

paso "D. fallo deliberado de la reconciliación (cuenta de ejecución bloqueada SIN restauración ni intención = estado inconsistente)"
sql "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT LOCK"
if systemctl start "$IND_U" 2> "$T/ind.err"; then mal "la reconciliación aceptó un estado inconsistente"; fi
[[ "$(prop "$IND_U" ActiveState)" == failed ]] && ok "indicador quedó FAILED" || mal "el indicador no falló"
sed -n 's/^ESTADO=//p' /var/lib/pricesmart-sandbox-estado/restauracion | grep -qx EN_CURSO && ok "el indicador público quedó EN_CURSO (nunca LIBRE con un estado inconsistente)" || mal "el indicador no quedó EN_CURSO"
if bash "$INST" postcheck > "$EV/postcheck-negativo-reconciliacion-fallida.json" 2>/dev/null; then mal "EL POSTCHECK APROBÓ con la reconciliación fallida"; fi
for id in INDICADOR_UNIDAD_EJECUCION UNIDADES_SEGURIDAD_SIN_FALLO INDICADOR_RESTAURACION_COHERENTE; do
  grep -q "\"id\":\"$id\",\"ok\":false" "$EV/postcheck-negativo-reconciliacion-fallida.json" && ok "postcheck: $id=false" || { cat "$EV/postcheck-negativo-reconciliacion-fallida.json" >&2; mal "el postcheck no marcó $id"; }
done
sql "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT UNLOCK"
systemctl start "$IND_U" && ok "corregida la causa, la reconciliación termina bien (sin reset-failed)" || mal "no se recuperó"
exige_postcheck_limpio "tras recuperar la reconciliación"

paso "E. restauración que retiene el cerrojo mientras las unidades de arranque esperan: sin interbloqueo, con espera acotada"
if [[ -n "$KEY" ]]; then
  R=$(bash "$INST" respaldo); cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"
  dropin "$CUENTAS_U" "[Service]\nEnvironment=PS_HOST_ESPERA_CERROJO=8\n"; dropin "$IND_U" "[Service]\nEnvironment=PS_HOST_ESPERA_CERROJO=8\n"
  PS_HOST_PAUSA_RESTAURACION=15 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/restaurar.log" 2>&1 &
  RPID=$!
  for _ in $(seq 1 60); do [[ -e "$ESTADO/restauracion-en-curso" ]] && break; sleep 1; done
  [[ -e "$ESTADO/restauracion-en-curso" ]] || { cat "$T/restaurar.log" >&2; mal "la restauración no llegó a la pausa"; }
  INI=$(date +%s)
  systemctl start --no-block "$CUENTAS_U" "$IND_U" || true
  if wait "$RPID"; then ok "la restauración TERMINÓ (no quedó bloqueada por las unidades de arranque)"; else cat "$T/restaurar.log" >&2; mal "la restauración falló"; fi
  DUR=$(( $(date +%s) - INI )); echo "restauración con unidades de arranque en espera: ${DUR}s" | tee "$EV/restauracion-con-unidades-en-espera.txt" >&2
  [[ "$DUR" -le 120 ]] && ok "terminó en ${DUR}s (acotado: pausa 15 s + espera de unidades 8 s + margen)" || mal "tardó ${DUR}s: posible interbloqueo"
  esperar_no_activo "$CUENTAS_U" "$IND_U"
  limpiar_dropins
  systemctl start "$CUENTAS_U" "$IND_U" && ok "con el cerrojo libre, las unidades terminan bien al relanzarlas" || mal "las unidades no terminaron"
  systemctl start pricesmart-sandbox pricesmart-sandbox-ops
  exige_postcheck_limpio "tras la restauración con unidades en espera"
else
  echo "AVISO: sin clave age: se omite el escenario E (restauración)" >&2
fi
limpiar_dropins
rm -rf "$T"
