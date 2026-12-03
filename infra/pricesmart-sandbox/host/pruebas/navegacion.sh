#!/usr/bin/env bash
# PRICESMART CIERRE-02C — navegación REAL de Operaciones en el host (systemd, usuarios y permisos reales) y separación de sesiones y credenciales en ambos sentidos.
# Datos COMPLETAMENTE FICTICIOS (empresa «kt-monaco», un administrador interno ficticio con contraseña generada aquí). SOLO CI (máquinas desechables).
#  1. login → selector de empresa → /e/<slug> → bandeja (página y API) → «Reconocer»: 404 con indicador LIBRE; 409 con EN_CURSO (la operación autorizada responde y la restauración la bloquea).
#  2. sin sesión no hay acceso; rutas M2M y de administración → 404 en Operaciones; el proceso M2M no inicia sesión ni acepta la cookie de Operaciones; Operaciones no acepta credenciales M2M.
#  3. carga SIMULTÁNEA de ambos procesos durante 25 s: RAM y CPU de cada proceso, de MariaDB y del sistema completo.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
N=ci1; SCHEMA=sandbox_api02_homolog_$N; ETC=/etc/pricesmart-sandbox; PUB=/var/lib/pricesmart-sandbox-estado; IND=$PUB/restauracion
OPS=http://127.0.0.1:3101; M2M=http://127.0.0.1:3100; SLUG=kt-monaco; USR=navegante.ficticio; T=$(mktemp -d)
PW="NAV-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
sql() { mariadb --protocol=socket -uroot -N "$SCHEMA" -e "$1"; }
codigo() { curl -s -o "${2:-/dev/null}" -w '%{http_code}' --max-time 30 "${@:3}" "$1"; }

paso "datos ficticios: empresa y administrador interno (contraseña generada, nunca registrada)"
read -r SAL HASH < <(PW="$PW" node -e "const c=require('crypto');const s=c.randomBytes(32).toString('hex');console.log(s,c.scryptSync(process.env.PW,s,64).toString('hex'))")
sql "DELETE FROM usuarios WHERE username='$USR'"; sql "DELETE FROM empresas WHERE slug='$SLUG'"
sql "INSERT INTO empresas (codigo, nombre, slug, activa, modulos_json, creado_en) VALUES ('KT','Empresa Ficticia Navegación','$SLUG',1,'[\"rrhh\",\"tms\",\"flota\"]',NOW())"
sql "INSERT INTO usuarios (username, password_hash, salt, nombre, rol_global) VALUES ('$USR','$HASH','$SAL','Navegante Ficticio','Admin')"
EMP=$(sql "SELECT id FROM empresas WHERE slug='$SLUG'"); [[ "$EMP" =~ ^[0-9]+$ ]] && ok "empresa ficticia creada (id $EMP)" || mal "no se creó la empresa"
[[ "$(sql 'SELECT COUNT(*) FROM usuarios')" -ge 1 ]] || mal "sin usuarios"

paso "1. navegación real: login → selector → bandeja (página y API)"
JAR="$T/ops.jar"
# la cookie se reenvía a mano: la bandera Secure (NODE_ENV=production) impediría a algunas versiones de curl enviarla por http a loopback
galleta() { awk '$6 == "sitsa_session" {print $6 "=" $7}' "$JAR" | tail -n1; }
c=$(codigo "$OPS/login" "$T/login.html"); [[ "$c" == 200 ]] && ok "GET /login → 200" || mal "GET /login → $c"
c=$(curl -s -o "$T/l.json" -w '%{http_code}' -c "$JAR" -H 'content-type: application/json' -d "{\"username\":\"$USR\",\"password\":\"$PW\"}" "$OPS/api/auth/login"); [[ "$c" == 200 ]] && ok "POST /api/auth/login con credenciales válidas → 200 (cookie de sesión)" || { cat "$T/l.json" >&2; mal "login → $c"; }
grep -q sitsa_session "$JAR" && ok "se emitió la cookie de sesión de Operaciones" || mal "sin cookie de sesión"
c=$(curl -s -o "$T/m.json" -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/auth/me"); [[ "$c" == 200 ]] && grep -q "$USR" "$T/m.json" && ok "GET /api/auth/me → 200 con la sesión" || mal "me → $c"
c=$(curl -s -o "$T/s.json" -w '%{http_code}' -H "cookie: $(galleta)" -c "$JAR" -H 'content-type: application/json' -d "{\"empresaId\":$EMP}" "$OPS/api/auth/select-empresa"); [[ "$c" == 200 ]] && ok "POST /api/auth/select-empresa → 200" || { cat "$T/s.json" >&2; mal "select-empresa → $c"; }
c=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "cookie: $(galleta)" "$OPS/e/$SLUG"); [[ "$c" == 30?\ *"/e/$SLUG/tms/solicitudes-clientes" ]] && ok "GET /e/$SLUG → redirige a la bandeja" || mal "/e/$SLUG → $c"
c=$(curl -s -o "$T/b.html" -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/e/$SLUG/tms/solicitudes-clientes"); [[ "$c" == 200 ]] && ok "GET la página de la bandeja → 200" || mal "bandeja → $c"
c=$(curl -s -o "$T/k.json" -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart"); [[ "$c" == 200 ]] && grep -q '"enabled":true' "$T/k.json" && ok "GET API de la bandeja → 200 con la bandeja HABILITADA (compuerta de proceso y de base verificadas)" || { cat "$T/k.json" >&2; mal "API de la bandeja → $c"; }
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes"); [[ "$c" == 200 ]] && ok "GET listado de solicitudes (solo lectura) → 200" || mal "listado → $c"
ID=00000000000000000000000000000001
c=$(curl -s -o "$T/r.json" -w '%{http_code}' -H "cookie: $(galleta)" -H 'content-type: application/json' -d "{\"id\":\"$ID\"}" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart/reconocer"); [[ "$c" == 404 ]] && ok "«Reconocer» con indicador LIBRE llega a la lógica (vinculación inexistente → 404)" || { cat "$T/r.json" >&2; mal "reconocer (LIBRE) → $c"; }
c=$(curl -s -o "$T/x.json" -w '%{http_code}' -H "cookie: $(galleta)" -H 'content-type: application/json' -d '{"id":"zz"}' "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart/reconocer"); [[ "$c" == 400 ]] && ok "entrada inválida → 400" || mal "entrada inválida → $c"
# con una restauración en curso la acción autorizada se BLOQUEA (409) y la lectura sigue disponible
cp -p "$IND" "$T/ind.bak"; G=$(sed -n 's/^GENERACION=//p' "$IND"); printf 'ESTADO=EN_CURSO\nGENERACION=%s\n' "$((G + 1))" > "$IND.tmp"; chmod 0644 "$IND.tmp"; mv -f "$IND.tmp" "$IND"
c=$(curl -s -o "$T/r2.json" -w '%{http_code}' -H "cookie: $(galleta)" -H 'content-type: application/json' -d "{\"id\":\"$ID\"}" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart/reconocer"); [[ "$c" == 409 ]] && grep -q 'operación administrativa' "$T/r2.json" && ok "«Reconocer» con indicador EN_CURSO → 409 (bloqueada)" || { cat "$T/r2.json" >&2; mal "reconocer (EN_CURSO) → $c"; }
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart"); [[ "$c" == 200 ]] && ok "con EN_CURSO la lectura de la bandeja sigue disponible" || mal "lectura con EN_CURSO → $c"
printf 'ESTADO=LIBRE\nGENERACION=%s\n' "$((G + 2))" > "$IND.tmp"; chmod 0644 "$IND.tmp"; mv -f "$IND.tmp" "$IND"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" -H 'content-type: application/json' -d "{\"id\":\"$ID\"}" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart/reconocer"); [[ "$c" == 404 ]] && ok "al volver a LIBRE la acción vuelve a la lógica normal" || mal "reconocer tras LIBRE → $c"

paso "2. separación de sesiones y credenciales en ambos sentidos; sin sesión no hay acceso"
for r in "GET /api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart" "POST /api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart/reconocer" "GET /api/empresas/$SLUG/tms/solicitudes-clientes"; do
  set -- $r; c=$(curl -s -o /dev/null -w '%{http_code}' -X "$1" -H 'content-type: application/json' -d '{}' "$OPS$2"); [[ "$c" == 401 || "$c" == 403 || "$c" == 307 || "$c" == 302 ]] && ok "sin sesión: $r → $c" || mal "sin sesión: $r → $c"
done
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" -X POST -H 'content-type: application/json' -d '{}' "$OPS/api/integrations/pricesmart/v1/orders"); [[ "$c" == 404 ]] && ok "con sesión válida, la API M2M en Operaciones → 404" || mal "M2M en Operaciones → $c"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/admin/pricesmart/readiness"); [[ "$c" == 404 ]] && ok "con sesión válida, administración PriceSmart en Operaciones → 404" || mal "readiness en Operaciones → $c"
# M2M → no inicia sesión, no acepta la cookie de Operaciones
c=$(curl -s -o /dev/null -w '%{http_code}' -c "$T/m2m.jar" -H 'content-type: application/json' -d "{\"username\":\"$USR\",\"password\":\"$PW\"}" "$M2M/api/auth/login"); [[ "$c" != 200 ]] && ! grep -q sitsa_session "$T/m2m.jar" 2>/dev/null && ok "el proceso M2M NO inicia sesión con las credenciales del personal (→ $c, sin cookie)" || mal "el proceso M2M inició sesión ($c)"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$M2M/api/auth/me"); [[ "$c" != 200 ]] && ok "la cookie de Operaciones no abre el proceso M2M (→ $c)" || mal "el proceso M2M aceptó la cookie de Operaciones"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$M2M/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart"); [[ "$c" != 200 ]] && ok "la cookie de Operaciones no abre la bandeja del proceso M2M (→ $c)" || mal "bandeja abierta en el proceso M2M"
# Operaciones → no acepta credenciales M2M como si fueran de personal; contraseña errónea → 401; una cookie manipulada no abre nada
c=$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d "{\"username\":\"$USR\",\"password\":\"incorrecta\"}" "$OPS/api/auth/login"); [[ "$c" == 401 ]] && ok "contraseña errónea → 401" || mal "contraseña errónea → $c"
CLAVE_M2M=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env")
c=$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d "{\"username\":\"sandbox_api02_homolog_$N\",\"password\":\"$CLAVE_M2M\"}" "$OPS/api/auth/login"); [[ "$c" == 401 ]] && ok "las credenciales de la cuenta M2M no inician sesión en Operaciones → 401" || mal "credenciales M2M en Operaciones → $c"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: sitsa_session=eyJhbGciOiJIUzI1NiJ9.e30.firma-falsa" "$OPS/api/auth/me"); [[ "$c" != 200 ]] && ok "una cookie falsificada no abre sesión (→ $c)" || mal "cookie falsificada aceptada"
# la ÚNICA cookie válida del otro proceso se fabrica con el AUTH_SECRET del otro: no coinciden
[[ "$(sed -n 's/^AUTH_SECRET=//p' "$ETC/secretos.env" 2>/dev/null)" != "$(sed -n 's/^AUTH_SECRET=//p' "$ETC/operaciones-secretos.env" 2>/dev/null)" ]] && ok "cada proceso firma sesiones con su propio AUTH_SECRET" || mal "AUTH_SECRET compartido entre procesos"
# multiempresa: otra empresa no es accesible para esta sesión (no está asignada)
sql "INSERT INTO empresas (codigo, nombre, slug, activa, modulos_json, creado_en) VALUES ('K2','Otra Empresa Ficticia','otra-empresa-nav',1,'[\"tms\"]',NOW())"
E2=$(sql "SELECT id FROM empresas WHERE slug='otra-empresa-nav'")
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/empresas/otra-empresa-nav/tms/solicitudes-clientes/pricesmart"); [[ "$c" == 403 || "$c" == 404 ]] && ok "la sesión de la empresa A no abre la bandeja de la empresa B (→ $c)" || mal "fuga entre empresas: bandeja de otra empresa → $c"
sql "DELETE FROM empresas WHERE id=$E2"

paso "3. carga SIMULTÁNEA de ambos procesos (25 s): RAM y CPU de cada proceso, de MariaDB y del sistema completo"
mem() { systemctl show -p "$2" --value "$1"; }; cpu() { systemctl show -p CPUUsageNSec --value "$1"; }
rss_maria() { ps -C mariadbd -o rss= 2>/dev/null | awk '{s+=$1} END{print s*1024+0}'; }
stat_cpu() { awk '/^cpu /{t=0; for(i=2;i<=NF;i++)t+=$i; print t, $5+$6}' /proc/stat; }
num() { if [[ "${1:-}" =~ ^[0-9]+$ && ${#1} -lt 19 ]]; then echo "$1"; else echo 0; fi; }
DUR=25; NCPU=$(nproc)
sleep 5
A0=$(mem pricesmart-sandbox MemoryCurrent); O0=$(mem pricesmart-sandbox-ops MemoryCurrent); C0A=$(cpu pricesmart-sandbox); C0O=$(cpu pricesmart-sandbox-ops); C0M=$(num "$(cpu mariadb 2>/dev/null)")
read -r ST0 ID0 < <(stat_cpu); DISP0=$(free -b | awk '/^Mem:/{print $3}'); SW0=$(free -b | awk '/^Swap:/{print $3}')
FIN=$(( $(date +%s) + DUR )); : > "$T/errores"; : > "$T/total"
carga_m2m() { while (( $(date +%s) < FIN )); do curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 -X POST -H 'content-type: application/json' -d '{}' "$M2M/api/integrations/pricesmart/v1/orders"; done; }
carga_ops() { while (( $(date +%s) < FIN )); do curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 -H "cookie: $(galleta)" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart"; curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 -H "cookie: $(galleta)" "$OPS/e/$SLUG/tms/solicitudes-clientes"; done; }
export -f carga_m2m carga_ops galleta; export FIN M2M OPS JAR SLUG
for _ in 1 2 3 4; do carga_m2m >> "$T/m2m.codigos" & done
for _ in 1 2 3 4; do carga_ops >> "$T/ops.codigos" & done
wait
A1=$(mem pricesmart-sandbox MemoryCurrent); O1=$(mem pricesmart-sandbox-ops MemoryCurrent); PA=$(mem pricesmart-sandbox MemoryPeak); PO=$(mem pricesmart-sandbox-ops MemoryPeak)
C1A=$(cpu pricesmart-sandbox); C1O=$(cpu pricesmart-sandbox-ops); C1M=$(num "$(cpu mariadb 2>/dev/null)")
read -r ST1 ID1 < <(stat_cpu); DISP1=$(free -b | awk '/^Mem:/{print $3}'); SW1=$(free -b | awk '/^Swap:/{print $3}'); MAR=$(rss_maria); TOT=$(free -b | awk '/^Mem:/{print $2}'); AVL=$(free -b | awk '/^Mem:/{print $7}')
NM=$(wc -l < "$T/m2m.codigos"); NO=$(wc -l < "$T/ops.codigos")
BM=$(grep -vc '^503$' "$T/m2m.codigos" || true); BO=$(grep -vc '^200$' "$T/ops.codigos" || true)
(( NM > 20 && NO > 20 )) && ok "ambos procesos atendieron la carga simultánea (M2M $NM, Operaciones $NO peticiones en ${DUR} s)" || mal "carga insuficiente (M2M $NM, Operaciones $NO)"
[[ "$BM" == 0 ]] && ok "M2M: todas las respuestas 503 DISABLED bajo carga" || mal "M2M: $BM respuestas inesperadas bajo carga"
[[ "$BO" == 0 ]] && ok "Operaciones: todas las respuestas 200 bajo carga" || mal "Operaciones: $BO respuestas distintas de 200 bajo carga"
pct() { awk -v a="$1" -v b="$2" -v d="$DUR" -v n="$NCPU" 'BEGIN{printf "%.1f", (b-a)/1e9/d*100/n}'; }
UTIL=$(awk -v t0="$ST0" -v t1="$ST1" -v i0="$ID0" -v i1="$ID1" 'BEGIN{printf "%.1f", (1-((i1-i0)/(t1-t0)))*100}')
printf '{"duracion_s":%s,"nucleos":%s,"peticiones":{"m2m":%s,"operaciones":%s},"m2m":{"reposo_bytes":%s,"final_bytes":%s,"pico_bytes":%s,"cpu_pct_del_total":%s},"operaciones":{"reposo_bytes":%s,"final_bytes":%s,"pico_bytes":%s,"cpu_pct_del_total":%s},"mariadb":{"rss_bytes":%s,"cpu_pct_del_total":%s},"sistema":{"cpu_utilizacion_pct":%s,"memoria_total_bytes":%s,"memoria_usada_antes_bytes":%s,"memoria_usada_despues_bytes":%s,"memoria_disponible_bytes":%s,"swap_usada_antes_bytes":%s,"swap_usada_despues_bytes":%s}}\n' \
  "$DUR" "$NCPU" "$NM" "$NO" "$A0" "$A1" "$PA" "$(pct "$C0A" "$C1A")" "$O0" "$O1" "$PO" "$(pct "$C0O" "$C1O")" "$MAR" "$(pct "$C0M" "$C1M")" "$UTIL" "$TOT" "$DISP0" "$DISP1" "$AVL" "$SW0" "$SW1" | tee "$EV/carga-simultanea.json" >&2
systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "ambos procesos siguen activos tras la carga simultánea" || mal "un proceso cayó bajo la carga"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "cookie: $(galleta)" "$OPS/api/empresas/$SLUG/tms/solicitudes-clientes/pricesmart"); [[ "$c" == 200 ]] && ok "la bandeja responde tras la carga" || mal "la bandeja no responde tras la carga ($c)"

paso "limpieza de los datos ficticios"
sql "DELETE FROM usuarios WHERE username='$USR'"; sql "DELETE FROM empresas WHERE slug='$SLUG'"; ok "datos ficticios retirados"
exige_postcheck_limpio "navegación de Operaciones"
rm -rf "$T"
