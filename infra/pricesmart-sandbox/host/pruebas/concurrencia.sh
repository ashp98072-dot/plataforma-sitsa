#!/usr/bin/env bash
# Exclusión mutua (flock) y arranque condicionado: mientras una restauración REAL está en curso (pausada a mitad, con la cuenta de restauración desbloqueada),
# ninguna otra operación incompatible puede ejecutarse, el postcheck y el monitoreo no interfieren, y systemd se niega a arrancar la aplicación.
# Uso: concurrencia.sh <clave-age-privada>
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; T=$(mktemp -d)
bloqueada() { mariadb --protocol=socket -uroot -N -e "SHOW CREATE USER '$1'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK'; }
R=$(bash "$INST" respaldo); cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"

paso "restauración real en curso (pausada a mitad)"
PS_HOST_PAUSA_RESTAURACION=60 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/restaurar.log" 2>&1 &
PID=$!
for _ in $(seq 1 60); do [[ -e "$ESTADO/restauracion-en-curso" && -e "$ESTADO/cuentas-desbloqueadas" ]] && break; sleep 1; done
[[ -e "$ESTADO/restauracion-en-curso" ]] || { cat "$T/restaurar.log" >&2; mal "la restauración no llegó a la pausa"; }
grep -q 'restaurar' /run/lock/pricesmart-sandbox.lock.info && ok "el cerrojo lo tiene la restauración ($(cat /run/lock/pricesmart-sandbox.lock.info))" || mal "sin información del cerrojo"

paso "operaciones incompatibles: se niegan de inmediato y no tocan nada"
for op in "instalar" "respaldo" "restaurar $R --identidad $KEY" "estado" "bloquear-admin" "reactivar-firewall" "habilitar-exportacion --clave-ssh x"; do
  # shellcheck disable=SC2086
  if bash "$INST" $op 2> "$T/op.err"; then mal "«$op» se ejecutó con otra operación en curso"; fi
  grep -q 'otra operación del sandbox está en curso' "$T/op.err" || { cat "$T/op.err" >&2; mal "«$op»: motivo inesperado"; }
  ok "«${op%% *}» rechazada: otra operación en curso"
done
bloqueada pricesmart_restaurador && mal "una operación rechazada bloqueó la cuenta en uso" || ok "la cuenta de restauración en uso no fue alterada por los intentos rechazados"

paso "solo lectura durante la operación: el postcheck informa y NO interfiere; el monitoreo no alerta por lo legítimo"
bash "$INST" postcheck > "$T/pc.json" 2>/dev/null || true
grep -q '"id":"SIN_OPERACION_EN_CURSO","ok":false' "$T/pc.json" && ok "postcheck: SIN_OPERACION_EN_CURSO=false" || mal "el postcheck no informó la operación en curso"
bloqueada pricesmart_restaurador && mal "el postcheck bloqueó la cuenta de una operación en curso" || ok "el postcheck no bloqueó la cuenta en uso"
systemctl start pricesmart-sandbox-monitoreo.service || true
journalctl -u pricesmart-sandbox-monitoreo.service -o cat --no-pager | grep '"alertas"' | tail -1 > "$T/mon.json"
grep -q '"operacion_en_curso":true' "$T/mon.json" && ! grep -qE 'cuenta_desbloqueada|marca_cuentas|restauracion_incompleta' "$T/mon.json" && ok "monitoreo: operación en curso detectada, sin alertas falsas" || { cat "$T/mon.json" >&2; mal "monitoreo inesperado"; }

paso "systemd no arranca la aplicación con la marca de restauración presente"
systemctl start pricesmart-sandbox || true; sleep 2
systemctl is-active --quiet pricesmart-sandbox && mal "systemd arrancó la app con la restauración incompleta" || ok "systemd se negó (ConditionPathExists=!…restauracion-en-curso)"
systemctl show -p ConditionResult --value pricesmart-sandbox | grep -qx no && ok "ConditionResult=no" || mal "ConditionResult inesperado"

paso "la restauración termina, libera el cerrojo y todo queda limpio"
wait "$PID" && ok "la restauración pausada terminó bien" || { cat "$T/restaurar.log" >&2; mal "la restauración falló"; }
operacion() { [[ -e /run/lock/pricesmart-sandbox.lock ]] && ! flock -n /run/lock/pricesmart-sandbox.lock true; }
operacion && mal "el cerrojo sigue tomado" || ok "cerrojo liberado"
exige_postcheck_limpio "tras la restauración concurrente"
paso "tras un REINICIO la marca persiste en disco y systemd vuelve a evaluar la condición (equivalente sin reiniciar: daemon-reexec)"
touch "$ESTADO/restauracion-en-curso"; systemctl stop pricesmart-sandbox; systemctl daemon-reexec
systemctl start pricesmart-sandbox || true; sleep 2
systemctl is-active --quiet pricesmart-sandbox && mal "arrancó tras daemon-reexec con la marca" || ok "tras daemon-reexec systemd sigue negándose a arrancar la app"
rm -f "$ESTADO/restauracion-en-curso"; systemctl start pricesmart-sandbox
systemctl is-active --quiet pricesmart-sandbox && ok "sin la marca la app arranca normalmente" || mal "la app no arrancó sin la marca"
rm -rf "$T"
