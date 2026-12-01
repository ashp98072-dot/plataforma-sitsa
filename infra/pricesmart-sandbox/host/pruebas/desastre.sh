#!/usr/bin/env bash
# Recuperación ante DESASTRE (CI, máquina desechable): respaldo exportado por SSH de solo lectura + clave age + clave HMAC custodiadas FUERA del sandbox →
# desinstalación COMPLETA (servicios, datos, configuración, secretos, usuarios, firewall) → instalación NUEVA (secretos nuevos) → restauración con --servidor-nuevo.
# Verifica datos, cargas, identidad y permisos, y que sin la clave custodiada, sin --servidor-nuevo o con otra clave age NO se restaura nada.
# Uso: desastre.sh <clave-age-privada> <cidr-ssh>
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; SSH_DESDE=${2:?cidr ssh}; PUB=$(age-keygen -y "$KEY")
SCHEMA=sandbox_api02_homolog_ci1
EXT=$(mktemp -d /root/custodia-externa.XXXXXX)   # «fuera» del sandbox: ninguna ruta que el instalador cree o borre
sqlr() { mariadb --protocol=socket -uroot -N -e "$1"; }
huella_cargas() { ( cd "$SBX" && find uploads -type f -print0 | sort -z | xargs -0 -r sha256sum ) | sha256sum | cut -d' ' -f1; }
canario() { sqlr "SELECT v FROM \`$SCHEMA\`.dr_canario WHERE id = 1" 2>/dev/null || true; }

paso "datos y cargas de referencia antes del desastre"
sqlr "CREATE TABLE IF NOT EXISTS \`$SCHEMA\`.dr_canario (id INT PRIMARY KEY, v VARCHAR(60)) ENGINE=InnoDB; REPLACE INTO \`$SCHEMA\`.dr_canario VALUES (1, 'antes-del-desastre')"
runuser -u pricesmart-sandbox -- bash -c "umask 077; echo 'carga previa al desastre' > '$SBX/uploads/desastre.txt'"
H0=$(huella_cargas); P0=$(sqlr "SELECT COUNT(*) FROM \`$SCHEMA\`.ps_homolog_provisioning")
[[ "$(canario)" == antes-del-desastre ]] && ok "canario y cargas de referencia creados"

paso "respaldo y EXPORTACIÓN a la custodia externa (SSH de solo lectura); claves age y HMAC custodiadas fuera"
R=$(bash "$INST" respaldo)
ssh-keygen -q -t ed25519 -N '' -C custodia -f "$EXT/ssh"
bash "$INST" habilitar-exportacion --clave-ssh "$(cat "$EXT/ssh.pub")"
rsync -a -e "ssh -i $EXT/ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes" pricesmart-export@127.0.0.1: "$EXT/respaldos/"
cp /etc/pricesmart-sandbox/respaldo-procedencia.key "$EXT/procedencia.key"; cp "$KEY" "$EXT/age.key"; chmod 0600 "$EXT"/*.key
B="$EXT/respaldos/$(basename "$R")"
[[ -f "$B" && -f "$B.sha256" ]] && ok "respaldo exportado a la custodia externa con su suma" || mal "no se exportó el respaldo"
sha256sum "$B" | cut -d' ' -f1 > "$EV/desastre-respaldo.sha256"

paso "DESASTRE: desinstalación COMPLETA del sandbox"
systemctl disable --now pricesmart-sandbox pricesmart-sandbox-ops pricesmart-sandbox-monitoreo.timer pricesmart-sandbox-respaldo.timer pricesmart-sandbox-cuentas.service pricesmart-sandbox-firewall.service >/dev/null 2>&1 || true
nft delete table inet pricesmart_sandbox 2>/dev/null || true
rm -rf /etc/systemd/system/pricesmart-sandbox* /etc/systemd/system/pricesmart-sandbox.service.d /etc/systemd/system/pricesmart-sandbox-ops.service.d; systemctl daemon-reload
systemctl stop mariadb
rm -rf /var/lib/pricesmart-sandbox-mysql /var/lib/pricesmart-sandbox-mysql-archivos /var/log/pricesmart-sandbox-mysql /etc/mysql/mariadb.conf.d/90-pricesmart-sandbox.cnf
rm -f /etc/nginx/sites-enabled/pricesmart-sandbox.conf /etc/nginx/sites-available/pricesmart-sandbox.conf /etc/nginx/pricesmart-sandbox-proxy.conf; systemctl reload nginx || true
rm -rf /etc/pricesmart-sandbox /opt/pricesmart-sandbox /var/lib/pricesmart-sandbox-instalador /var/lib/pricesmart-build "$RESPALDOS" /etc/nftables.d/pricesmart-sandbox.nft /usr/local/sbin/pricesmart-sandbox
for u in pricesmart-export pricesmart-sandbox pricesmart-ops pricesmart-build; do userdel -r "$u" >/dev/null 2>&1 || userdel "$u" >/dev/null 2>&1 || true; done
for g in pricesmart-export pricesmart-sandbox pricesmart-ops pricesmart-codigo pricesmart-build; do groupdel "$g" >/dev/null 2>&1 || true; done
for p in /etc/pricesmart-sandbox /opt/pricesmart-sandbox /var/lib/pricesmart-sandbox-mysql "$RESPALDOS"; do [[ -e "$p" ]] && mal "quedó $p tras desinstalar"; done
id pricesmart-sandbox >/dev/null 2>&1 && mal "quedó el usuario de la aplicación"
id pricesmart-ops >/dev/null 2>&1 && mal "quedó el usuario de Operaciones"
[[ -f "$B" && -f "$EXT/procedencia.key" && -f "$EXT/age.key" ]] && ok "desinstalación completa; solo queda la custodia externa" || mal "la custodia externa se perdió"

paso "instalación NUEVA (secretos nuevos)"
bash "$INST" instalar --ci --firewall-real --ssh-desde "$SSH_DESDE" --n ci1 --hostname sandbox-ci.invalid --allow 127.0.0.1/32 --respaldo-destinatario "$PUB" 2> "$EV/desastre-instalacion.log"
exige_postcheck_limpio "instalación nueva"
[[ -z "$(sqlr "SHOW TABLES FROM \`$SCHEMA\` LIKE 'dr_canario'")" && ! -e "$SBX/uploads/desastre.txt" ]] && ok "la instalación nueva NO tiene los datos ni las cargas" || mal "la instalación nueva ya tenía los datos"
ISO_NUEVA=$(sha256sum "$SBX/isolation.json" | cut -d' ' -f1)
age -d -i "$EXT/age.key" "$B" | tar -xOf - isolation.json | sha256sum | cut -d' ' -f1 | grep -qvx "$ISO_NUEVA" && ok "secretos de la instalación nueva distintos de los del respaldo (isolation.json distinto)" || mal "isolation.json idéntico: la prueba no representa una instalación nueva"

paso "pruebas NEGATIVAS: nada se restaura sin la custodia completa"
negativo() {   # negativo <texto esperado> <etiqueta> <args de restaurar...>
  local esperado=$1 etiqueta=$2; shift 2
  if bash "$INST" restaurar "$B" "$@" 2> "$EV/desastre-neg.err"; then mal "$etiqueta: se restauró"; fi
  grep -q "$esperado" "$EV/desastre-neg.err" || { cat "$EV/desastre-neg.err" >&2; mal "$etiqueta: motivo inesperado"; }
  systemctl is-active --quiet pricesmart-sandbox && [[ -z "$(canario)" && ! -e "$ESTADO/restauracion-en-curso" ]] || mal "$etiqueta: la app o la base se vieron afectadas"
  ok "$etiqueta: rechazado («$esperado») sin tocar la app ni la base"
}
negativo "procedencia NO verificada" "sin la clave HMAC custodiada (clave del servidor nuevo)" --identidad "$EXT/age.key" --servidor-nuevo
negativo "otra instalación" "sin --servidor-nuevo (isolation.json de la instalación nueva)" --identidad "$EXT/age.key" --clave-procedencia "$EXT/procedencia.key"
age-keygen -o "$EXT/otra.key" 2>/dev/null
negativo "no se pudo descifrar" "con otra clave age" --identidad "$EXT/otra.key" --servidor-nuevo --clave-procedencia "$EXT/procedencia.key"
openssl rand -hex 32 > "$EXT/otra-procedencia.key"
negativo "procedencia NO verificada" "con otra clave HMAC" --identidad "$EXT/age.key" --servidor-nuevo --clave-procedencia "$EXT/otra-procedencia.key"

paso "RECUPERACIÓN: respaldo exportado + clave age + clave HMAC custodiadas"
bash "$INST" restaurar "$B" --identidad "$EXT/age.key" --servidor-nuevo --clave-procedencia "$EXT/procedencia.key"
[[ "$(canario)" == antes-del-desastre ]] && ok "datos recuperados (canario)" || mal "el canario no se recuperó"
[[ "$(sqlr "SELECT COUNT(*) FROM \`$SCHEMA\`.ps_homolog_provisioning")" == "$P0" ]] && ok "marcadores de aprovisionamiento recuperados" || mal "marcadores distintos"
[[ "$(huella_cargas)" == "$H0" ]] && ok "cargas recuperadas exactamente" || mal "las cargas no coinciden"
[[ -z "$(find "$SBX/uploads" ! -user pricesmart-sandbox -print -quit)" && -z "$(find "$SBX/uploads" -type f ! -perm 0600 -print -quit)" && -z "$(find "$SBX/uploads" -type d ! -perm 0700 -print -quit)" ]] \
  && ok "permisos de las cargas: dueño pricesmart-sandbox, archivos 0600, directorios 0700" || mal "permisos de las cargas incorrectos"
[[ "$(sha256sum "$SBX/isolation.json" | cut -d' ' -f1)" == "$ISO_NUEVA" ]] && ok "identidad: se conservan los secretos NUEVOS (no se reintroducen los del respaldo)" || mal "la restauración cambió isolation.json"
grep -qx 'SANDBOX_ID=homolog-ci1' /etc/pricesmart-sandbox/runtime.env && grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' /etc/pricesmart-sandbox/runtime.env && [[ "$(cat "$SBX/killswitch")" == OFF ]] \
  && ok "identidad del sandbox homolog-ci1; runtime DISABLED; interruptor OFF" || mal "identidad o modo inesperados"
[[ "$(stat -c '%a %U' /etc/pricesmart-sandbox/runtime.env)" == "600 root" && "$(stat -c '%a %U' /etc/pricesmart-sandbox/respaldo-procedencia.key)" == "600 root" ]] && ok "permisos de secretos 0600 root" || mal "permisos de secretos incorrectos"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3100/api/integrations/pricesmart/v1/orders || true)
[[ "$code" == 503 ]] && ok "la app responde 503 DISABLED tras la recuperación" || mal "respuesta inesperada $code"
exige_postcheck_limpio "tras la recuperación ante desastre"
rm -rf "$EXT"
