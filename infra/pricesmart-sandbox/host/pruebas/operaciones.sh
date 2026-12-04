#!/usr/bin/env bash
# PRICESMART CIERRE-02B — proceso de OPERACIONES en el host REAL del CI (systemd, usuarios y permisos reales). SOLO máquinas desechables del CI.
#  · el mismo artefacto (/opt/pricesmart-sandbox/app) con su propio usuario, unidad, entorno, raíz, cuenta SQL y puerto; solo loopback; nunca en nginx;
#  · ningún proceso lee los secretos ni la raíz del otro; el proceso de Operaciones no atiende la API M2M;
#  · RAM y CPU de ambos procesos (reposo y tras una ráfaga).
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
ETC=/etc/pricesmart-sandbox; APP=/opt/pricesmart-sandbox/app; OPS=/opt/pricesmart-sandbox/operaciones; N=ci1

paso "unidad, usuario y rol del proceso de Operaciones"
systemctl is-active --quiet pricesmart-sandbox-ops && ok "pricesmart-sandbox-ops activo" || mal "pricesmart-sandbox-ops inactivo"
[[ "$(systemctl show -p User --value pricesmart-sandbox-ops)" == pricesmart-ops ]] && ok "usuario propio (pricesmart-ops)" || mal "usuario del proceso de Operaciones incorrecto"
id -nG pricesmart-ops | tr ' ' '\n' | grep -qx pricesmart-sandbox && mal "pricesmart-ops pertenece al grupo de la app M2M" || ok "pricesmart-ops NO pertenece al grupo de la app M2M"
PID_OPS=$(systemctl show -p MainPID --value pricesmart-sandbox-ops); PID_M2M=$(systemctl show -p MainPID --value pricesmart-sandbox)
tr '\0' '\n' < "/proc/$PID_OPS/environ" | grep -qx 'NOVALVION_PROCESS_ROLE=OPERACIONES' && ok "rol OPERACIONES en el proceso" || mal "el proceso no tiene el rol de Operaciones"
tr '\0' '\n' < "/proc/$PID_OPS/environ" | grep -qE '^(PS_HOMOLOG_|PRICESMART_LAB_)' && mal "variables del worker o del laboratorio en el proceso de Operaciones" || ok "sin variables del worker ni del laboratorio"
tr '\0' '\n' < "/proc/$PID_M2M/environ" | grep -q '^NOVALVION_PROCESS_ROLE=' && mal "el proceso M2M tiene un rol" || ok "el proceso M2M conserva el rol GENERAL"

paso "red: solo loopback y fuera de nginx"
ss -ltnH 'sport = :3101' | awk '{print $4}' | grep -qv '^127.0.0.1:' && mal "3101 escucha fuera de loopback" || ok "3101 solo en 127.0.0.1"
grep -q ':3101' /etc/nginx/sites-available/pricesmart-sandbox.conf && mal "nginx publica el proceso de Operaciones" || ok "nginx no publica 3101"
for ns in ext-ok ext-no; do
  ip netns list | grep -qw "$ns" || continue
  for dst in 10.201.0.1 10.200.0.1; do conecta "$ns" "$dst" 3101 && mal "$ns alcanza 3101 en $dst"; done
  ok "$ns no alcanza 3101"
done

paso "rutas: Operaciones sin API M2M; el proceso M2M sin cambios"
[[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3101/login)" == 200 ]] && ok "Operaciones sirve /login" || mal "Operaciones no sirve /login"
for r in "POST /api/integrations/pricesmart/v1/orders" "GET /api/integrations/pricesmart/v1/orders/PSX" "GET /api/admin/pricesmart/readiness" "POST /api/auth/cambiar-password"; do
  set -- $r; c=$(curl -s -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:3101$2"); [[ "$c" == 404 ]] || mal "Operaciones: $r → $c (se esperaba 404)"
done; ok "Operaciones: rutas M2M, administración y cambio de contraseña → 404"
[[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3100/api/integrations/pricesmart/v1/orders)" == 503 ]] && ok "M2M sigue en 503 DISABLED" || mal "el proceso M2M cambió"

paso "separación de archivos y secretos (usuarios reales)"
puede() { runuser -u "$1" -- test "$2" "$3" 2>/dev/null; }
for f in "$ETC/runtime.env" "$ETC/secretos.env" "$ETC/operaciones.env" "$ETC/operaciones-secretos.env" "$ETC/worker.secret"; do
  puede pricesmart-ops -r "$f" && mal "pricesmart-ops puede leer $f"; puede pricesmart-sandbox -r "$f" && mal "pricesmart-sandbox puede leer $f"
done; ok "ningún proceso lee los entornos ni los secretos (0600 root)"
puede pricesmart-ops -x /opt/pricesmart-sandbox/sandbox && mal "Operaciones entra en la raíz del proceso M2M (cargas, interruptor)" || ok "Operaciones no entra en la raíz M2M"
puede pricesmart-sandbox -x "$OPS" && mal "el proceso M2M entra en la raíz de Operaciones" || ok "M2M no entra en la raíz de Operaciones"
puede pricesmart-ops -r "$APP/package.json" && ok "Operaciones lee el artefacto compartido" || mal "Operaciones no puede leer el artefacto"
runuser -u pricesmart-ops -- find "$APP" -type d -writable -print -quit 2>/dev/null | grep -q . && mal "Operaciones puede escribir en el artefacto" || ok "nadie escribe en el artefacto"

paso "cuentas SQL: Operaciones sin datos M2M; M2M sin identidades"
g_ops=$(mariadb --protocol=socket -uroot -N -e "SHOW GRANTS FOR 'sandbox_api02_homolog_o$N'@'127.0.0.1'")
grep -qE 'ps_api01_|ps_api11_|ps_api18_|ps_api12_tms_mapping|ps_homolog_provisioning|ALL PRIVILEGES|GRANT OPTION|DELETE' <<< "$g_ops" && mal "la cuenta de Operaciones tiene privilegios de más" || ok "cuenta de Operaciones: sin órdenes, credenciales M2M ni privilegios amplios"
g_app=$(mariadb --protocol=socket -uroot -N -e "SHOW GRANTS FOR 'sandbox_api02_homolog_$N'@'127.0.0.1'")
grep -qE '[.].?(usuarios|empresas|usuario_empresa|usuario_modulo).? TO ' <<< "$g_app" && mal "la cuenta M2M lee identidades del personal" || ok "cuenta M2M sin identidades ni hashes"

paso "RAM y CPU de ambos procesos"
mem() { systemctl show -p "$2" --value "$1"; }
cpu() { systemctl show -p CPUUsageNSec --value "$1"; }
sleep 10
R_M2M=$(mem pricesmart-sandbox MemoryCurrent); R_OPS=$(mem pricesmart-sandbox-ops MemoryCurrent); C0_M2M=$(cpu pricesmart-sandbox); C0_OPS=$(cpu pricesmart-sandbox-ops)
seq 1 200 | xargs -P 8 -I{} curl -s -o /dev/null http://127.0.0.1:3100/login; seq 1 200 | xargs -P 8 -I{} curl -s -o /dev/null http://127.0.0.1:3101/login
P_M2M=$(mem pricesmart-sandbox MemoryPeak); P_OPS=$(mem pricesmart-sandbox-ops MemoryPeak); C1_M2M=$(cpu pricesmart-sandbox); C1_OPS=$(cpu pricesmart-sandbox-ops)
printf '{"m2m":{"reposo_bytes":%s,"pico_bytes":%s,"cpu_rafaga_ms":%s},"operaciones":{"reposo_bytes":%s,"pico_bytes":%s,"cpu_rafaga_ms":%s}}\n' \
  "$R_M2M" "$P_M2M" "$(( (C1_M2M - C0_M2M) / 1000000 ))" "$R_OPS" "$P_OPS" "$(( (C1_OPS - C0_OPS) / 1000000 ))" | tee "$EV/recursos-procesos.json" >&2
systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "ambos procesos activos tras la ráfaga" || mal "un proceso cayó tras la ráfaga"
exige_postcheck_limpio "proceso de Operaciones"
