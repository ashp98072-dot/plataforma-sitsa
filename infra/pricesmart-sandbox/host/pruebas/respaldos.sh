#!/usr/bin/env bash
# Respaldos y restauración (CI). Uso: respaldos.sh <clave-age-privada>
# Cubre: base + cargas, restauración verificada, respaldo corrupto, procedencia, contenido malicioso (SQL, rutas, enlaces, miembros extra), otra instalación,
# y restauración INTERRUMPIDA (kill -9 a mitad de la importación) con recuperación.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; PUB=$(cat /etc/pricesmart-sandbox/respaldo.recipients)
SCHEMA=$(sed -n 's/^N=//p' /etc/pricesmart-sandbox/instalador.conf); SCHEMA="sandbox_api02_homolog_$SCHEMA"
T=$(mktemp -d)
canario() { mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM \`$SCHEMA\`.ps_homolog_provisioning"; }
huella_cargas() { ( cd "$SBX" && find uploads -type f -print0 | sort -z | xargs -0 -r sha256sum ) | sha256sum | cut -d' ' -f1; }
rechazado() {   # rechazado <archivo> <texto esperado> <etiqueta>: la verificación debe fallar con ese motivo y sin tocar la app ni la base
  local antes; antes=$(canario)
  if bash "$INST" verificar-respaldo "$1" --identidad "$KEY" 2> "$T/err.txt"; then mal "$3: se aceptó"; fi
  grep -q "$2" "$T/err.txt" || { cat "$T/err.txt" >&2; mal "$3: motivo inesperado"; }
  if bash "$INST" restaurar "$1" --identidad "$KEY" 2>/dev/null; then mal "$3: se restauró"; fi
  systemctl is-active --quiet pricesmart-sandbox && [[ "$(canario)" == "$antes" && ! -e "$ESTADO/restauracion-en-curso" ]] || mal "$3: la app o la base se vieron afectadas"
  ok "$3: rechazado («$2») sin detener la app ni tocar la base"
}
# Reempaqueta un respaldo válido modificado: $1 = respaldo original, $2 = función que modifica $T/r (desempaquetado), $3 = salida; $4=1 recalcula HMAC con la clave del servidor
reempaquetar() {
  rm -rf "$T/r"; mkdir -p "$T/r"; age -d -i "$KEY" "$1" | tar -xf - -C "$T/r"; "$2" "$T/r"
  ( cd "$T/r" && sha256sum -- db.sql uploads.tar uploads.sha256 isolation.json secretos.env worker.secret monitor.secret instalador.conf manifest.json > SHA256SUMS )
  if [[ "${4:-0}" == 1 ]]; then openssl dgst -sha256 -mac HMAC -macopt "hexkey:$(cat /etc/pricesmart-sandbox/respaldo-procedencia.key)" -r "$T/r/SHA256SUMS" | cut -d' ' -f1 > "$T/r/manifest.hmac"; fi
  local extra=(); [[ -e "$T/r/EXTRA" ]] && extra=(EXTRA)
  tar -C "$T/r" -cf - db.sql uploads.tar uploads.sha256 isolation.json secretos.env worker.secret monitor.secret instalador.conf manifest.json manifest.hmac SHA256SUMS "${extra[@]}" | age -r "$PUB" -o "$3"
  ( cd "$(dirname "$3")" && sha256sum "$(basename "$3")" > "$3.sha256" )
}

paso "cargas de prueba (archivos, subcarpeta y nombre con espacio)"
runuser -u pricesmart-sandbox -- bash -c "umask 077; mkdir -p '$SBX/uploads/empresa1/doc'; echo hola > '$SBX/uploads/empresa1/a.txt'; head -c 200000 /dev/urandom > '$SBX/uploads/empresa1/doc/b.bin'; echo x > '$SBX/uploads/con espacio.txt'"
H0=$(huella_cargas); C0=$(canario)

paso "respaldo y verificación"
R=$(bash "$INST" respaldo); cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"
age -d -i "$KEY" "$R" | tar -tvf - > "$EV/respaldo-contenido.txt"
bash "$INST" verificar-respaldo "$R" --identidad "$KEY" && ok "respaldo válido (integridad, procedencia, identidad, contenido)"
systemctl is-active --quiet pricesmart-sandbox && ok "la app se reanudó tras el respaldo" || mal "la app quedó detenida tras el respaldo"

paso "la unidad de respaldo programada funciona por systemd (con su endurecimiento)"
N0=$(find "$RESPALDOS" -maxdepth 1 -name 'sandbox-*.tar.age' | wc -l)
sleep 1; systemctl start pricesmart-sandbox-respaldo.service
[[ "$(find "$RESPALDOS" -maxdepth 1 -name 'sandbox-*.tar.age' | wc -l)" -gt "$N0" ]] && ok "pricesmart-sandbox-respaldo.service generó un respaldo" || mal "la unidad de respaldo no generó nada"
systemctl is-active --quiet pricesmart-sandbox && ok "la app se reanudó tras el respaldo programado" || mal "la app quedó detenida tras el respaldo programado"

paso "daño controlado y restauración completa (base + cargas)"
rm -f "$SBX/uploads/empresa1/a.txt"; echo alterado >> "$SBX/uploads/empresa1/doc/b.bin"; runuser -u pricesmart-sandbox -- touch "$SBX/uploads/intruso.txt"
mariadb --protocol=socket -uroot -e "DELETE FROM \`$SCHEMA\`.ps_homolog_provisioning WHERE step='finalize'"
[[ "$(postcheck_fallas || true)" != 0 ]] && ok "el postcheck detecta el daño" || mal "el postcheck no detectó el daño"
bash "$INST" restaurar "$R" --identidad "$KEY"
[[ "$(huella_cargas)" == "$H0" ]] && ok "cargas restauradas exactamente (incluido el archivo con espacio; el intruso se retiró)" || mal "las cargas no coinciden tras restaurar"
[[ "$(canario)" == "$C0" ]] && ok "base restaurada" || mal "la base no coincide"
[[ "$(stat -c '%U %a' "$SBX/uploads/empresa1/doc/b.bin")" == "pricesmart-sandbox 600" ]] && ok "permisos de las cargas 0600 del usuario de la app" || mal "permisos de las cargas incorrectos"
exige_postcheck_limpio "tras restaurar"

paso "respaldos corruptos o manipulados"
cp "$R" "$T/corrupto.tar.age"; ( cd "$T" && sha256sum corrupto.tar.age > corrupto.tar.age.sha256 )
printf '\xff\xff\xff\xff' | dd of="$T/corrupto.tar.age" bs=1 seek=3000 conv=notrunc status=none
rechazado "$T/corrupto.tar.age" "suma del archivo cifrado no coincide" "respaldo corrupto (suma original)"
( cd "$T" && sha256sum corrupto.tar.age > corrupto.tar.age.sha256 )
rechazado "$T/corrupto.tar.age" "no se pudo descifrar" "respaldo corrupto (suma recalculada: falla el cifrado autenticado)"
sql_extra() { echo "GRANT ALL PRIVILEGES ON *.* TO 'intruso'@'%';" >> "$1/db.sql"; }
reempaquetar "$R" sql_extra "$T/sin-procedencia.tar.age" 0
rechazado "$T/sin-procedencia.tar.age" "procedencia NO verificada" "contenido alterado sin la clave de procedencia"
reempaquetar "$R" sql_extra "$T/sql-malicioso.tar.age" 1
rechazado "$T/sql-malicioso.tar.age" "volcado de la base no es válido" "volcado con GRANT (aun con la clave de procedencia)"
# Inserta la línea «\! touch /tmp/pwned» (comando de sistema del cliente mariadb). La barra se genera con %c 92 para no depender de escapes.
cmd_cliente() {
  awk 'NR==5 { printf "%c! touch /tmp/pwned\n", 92 } 1' "$1/db.sql" > "$1/db.tmp" && mv "$1/db.tmp" "$1/db.sql"
  grep -qP '^\x5c! touch /tmp/pwned$' "$1/db.sql" || mal "la prueba no insertó el comando del cliente"
}
reempaquetar "$R" cmd_cliente "$T/comando.tar.age" 1
rechazado "$T/comando.tar.age" "volcado de la base no es válido" "volcado con comando del cliente (\\!)"
ruta_mala() { ( cd "$1" && mkdir -p w/uploads && echo x > w/evil && tar -C w -cf uploads.tar --transform 's,^evil,uploads/../../evil,' uploads evil && rm -rf w ); }
reempaquetar "$R" ruta_mala "$T/ruta.tar.age" 1
rechazado "$T/ruta.tar.age" "cargas del respaldo no son válidas" "cargas con ruta que escapa del directorio"
enlace() { ( cd "$1" && mkdir -p w/uploads && ln -s /etc/shadow w/uploads/sombra && tar -C w -cf uploads.tar uploads && rm -rf w ); }
reempaquetar "$R" enlace "$T/enlace.tar.age" 1
rechazado "$T/enlace.tar.age" "cargas del respaldo no son válidas" "cargas con enlace simbólico"
miembro_extra() { echo intruso > "$1/EXTRA"; }
reempaquetar "$R" miembro_extra "$T/extra.tar.age" 1
rechazado "$T/extra.tar.age" "no tiene exactamente los archivos esperados" "miembro inesperado en el paquete"
otra() { sed -i 's/"id":"homolog-/"id":"homolog-x/' "$1/isolation.json"; }
reempaquetar "$R" otra "$T/otra.tar.age" 1
rechazado "$T/otra.tar.age" "otra instalación" "respaldo de otra instalación"
[[ ! -e /tmp/pwned ]] && ok "ningún comando del volcado se ejecutó" || mal "se ejecutó un comando del volcado"

paso "restauración INTERRUMPIDA (kill -9 a mitad de la importación) y recuperación"
PS_HOST_PAUSA_RESTAURACION=25 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/interrumpida.log" 2>&1 &
PID=$!
for _ in $(seq 1 60); do [[ -e "$ESTADO/restauracion-en-curso" && -e "$ESTADO/cuentas-desbloqueadas" ]] && break; sleep 1; done
[[ -e "$ESTADO/restauracion-en-curso" ]] || { cat "$T/interrumpida.log" >&2; mal "la restauración no llegó a la importación"; }
kill -9 -- "-$PID" 2>/dev/null || kill -9 "$PID"; sleep 2
[[ -e "$ESTADO/restauracion-en-curso" ]] && ok "tras el kill -9 queda la marca de restauración incompleta" || mal "no quedó marca"
systemctl is-active --quiet pricesmart-sandbox && mal "la app arrancó con una restauración incompleta" || ok "la app permanece detenida"
systemctl start pricesmart-sandbox || true; sleep 2
systemctl is-active --quiet pricesmart-sandbox && mal "systemd arrancó la app con la restauración incompleta" || ok "systemd se niega a arrancar la app (ConditionPathExists)"
if bash "$INST" instalar 2> "$T/reinstalar.log"; then mal "instalar arrancó la app con una restauración pendiente"; fi
grep -q "restauración incompleta" "$T/reinstalar.log" && ok "instalar se niega a arrancar la app con la restauración pendiente" || mal "motivo inesperado al reinstalar"
[[ "$(mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER IN ('pricesmart_instalador','pricesmart_restaurador')")" == 0 ]] \
  && ok "tras la interrupción no queda ninguna sesión administrativa privilegiada abierta" || mal "quedó una sesión administrativa abierta tras la interrupción"
mariadb --protocol=socket -uroot -N -e "SHOW CREATE USER 'pricesmart_restaurador'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK' && ok "la cuenta de restauración quedó bloqueada tras la interrupción" || mal "la cuenta de restauración quedó desbloqueada"
bash "$INST" restaurar "$R" --identidad "$KEY"
[[ "$(huella_cargas)" == "$H0" && "$(canario)" == "$C0" ]] && ok "la restauración repetida completó base y cargas" || mal "la recuperación no dejó el estado esperado"
exige_postcheck_limpio "tras recuperar la restauración interrumpida"

paso "restauración con una aplicación que NO responde: error explícito, nunca éxito silencioso"
install -d /etc/systemd/system/pricesmart-sandbox.service.d
printf '[Service]\nExecStart=\nExecStart=/usr/bin/sleep infinity\n' > /etc/systemd/system/pricesmart-sandbox.service.d/99-prueba-sin-respuesta.conf
systemctl daemon-reload
if PS_HOST_ESPERA_APP_S=8 bash "$INST" restaurar "$R" --identidad "$KEY" 2> "$EV/restaurar-sin-respuesta.log"; then mal "restaurar terminó con éxito aunque la aplicación no respondía"; fi
grep -q "la aplicación NO respondió en 8 s" "$EV/restaurar-sin-respuesta.log" && ok "restaurar devuelve error explícito si la aplicación no responde al agotar los intentos" || { cat "$EV/restaurar-sin-respuesta.log" >&2; mal "mensaje inesperado"; }
rm -f /etc/systemd/system/pricesmart-sandbox.service.d/99-prueba-sin-respuesta.conf; systemctl daemon-reload; systemctl restart pricesmart-sandbox
for _ in $(seq 1 60); do curl -fsS -o /dev/null http://127.0.0.1:3100/login 2>/dev/null && break; sleep 2; done
exige_postcheck_limpio "tras retirar la simulación de aplicación sin respuesta"
rm -rf "$T"
