#!/usr/bin/env bash
# PRICESMART CIERRE-02C — indicador de restauración, bloqueo de las cuentas de ejecución, interrupciones, reconciliación, systemd y flock REALES, durabilidad de MariaDB.
# SOLO CI (máquinas desechables). Uso: indicador.sh <clave-age-privada>
#  1. Estado inicial: indicador LIBRE de root (lo lee la app como su usuario), directorio privado 0700, cuentas desbloqueadas (control positivo: SÍ se conectan).
#  2. Restauración pausada: EN_CURSO, intención, marca, procesos detenidos, TRES cuentas bloqueadas, CERO sesiones y conexión RECHAZADA «account is locked»; systemd y flock sin interbloqueo.
#  3. SIGKILL en CADA punto (tras cada publicación, bloqueo, verificación, importación, desbloqueo y retirada de marcas): estado exacto y reconciliación REAL (unidad de systemd).
#  4. Estados inconsistentes fabricados a mano: la reconciliación NUNCA publica LIBRE.
#  5. Durabilidad efectiva de MariaDB (y la rama de sync_binlog con un servidor simulado).
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
KEY=${1:?clave age}; T=$(mktemp -d); N=ci1; ETC=/etc/pricesmart-sandbox
PUB=/var/lib/pricesmart-sandbox-estado; IND=$PUB/restauracion
APPDB=sandbox_api02_homolog_$N; WORKERDB=sandbox_api02_homolog_w$N; OPSDB=sandbox_api02_homolog_o$N
CUENTAS=("$APPDB" "$WORKERDB" "$OPSDB"); GEN_PREV=0
clave() { case "$1" in "$APPDB") sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env" ;; "$WORKERDB") cat "$ETC/worker.secret" ;; "$OPSDB") sed -n 's/^DB_PASSWORD=//p' "$ETC/operaciones-secretos.env" ;; esac; }
conecta_cuenta() { MYSQL_PWD="$(clave "$1")" mariadb --protocol=tcp --host=127.0.0.1 --port=3306 --user="$1" -e 'SELECT 1' 2>&1; }
bloqueada() { mariadb --protocol=socket -uroot -N -e "SHOW CREATE USER '$1'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK'; }
estado_ind() { sed -n 's/^ESTADO=//p' "$IND" 2>/dev/null; }
gen_ind() { sed -n 's/^GENERACION=//p' "$IND" 2>/dev/null; }
sesiones() { mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER IN ('$APPDB','$WORKERDB','$OPSDB')"; }
activa() { systemctl is-active --quiet "$1"; }
lector_app() {   # el MISMO lector de la app (TypeScript), ejecutado como el usuario del proceso de Operaciones
  ( cd / && runuser -u pricesmart-ops -- node --experimental-strip-types --no-warnings -e "import('file:///opt/pricesmart-sandbox/app/src/lib/integrations/pricesmart/operacion/indicador-restauracion.ts').then((m) => console.log(JSON.stringify(m.leerIndicadorRestauracion())))" 2>/dev/null )
}
hay() { [[ -e "$1" ]] && echo 1 || echo 0; }
sube() { local g; g=$(gen_ind); [[ "$g" =~ ^[0-9]+$ && "$g" -ge "$GEN_PREV" ]] || mal "la generación no es monótona ($GEN_PREV → $g)"; GEN_PREV=$g; }
# verifica el estado EXACTO: <indicador> <intención 0/1> <marca 0/1> <cuentas: todas|ninguna> <procesos: si|no> <etiqueta>
exacto() {
  local ind=$1 int=$2 mar=$3 cue=$4 app=$5 et=$6 c n=0
  [[ "$(estado_ind)" == "$ind" ]] || mal "$et: indicador $(estado_ind) ≠ $ind"
  [[ "$(hay "$ESTADO/cuentas-app-bloqueadas")" == "$int" ]] || mal "$et: intención ≠ $int"
  [[ "$(hay "$ESTADO/restauracion-en-curso")" == "$mar" ]] || mal "$et: marca ≠ $mar"
  for c in "${CUENTAS[@]}"; do bloqueada "$c" && n=$((n+1)); done
  if [[ "$cue" == todas ]]; then [[ $n -eq 3 ]] || mal "$et: cuentas bloqueadas $n ≠ 3"; else [[ $n -eq 0 ]] || mal "$et: cuentas bloqueadas $n ≠ 0"; fi
  if [[ "$app" == si ]]; then activa pricesmart-sandbox && activa pricesmart-sandbox-ops || mal "$et: los procesos deberían estar activos"; else activa pricesmart-sandbox && mal "$et: la app M2M sigue activa"; activa pricesmart-sandbox-ops && mal "$et: Operaciones sigue activa"; fi
  [[ "$(stat -c '%a %U' "$ESTADO")" == "700 root" ]] || mal "$et: el directorio privado ya no es 0700 root"
  [[ "$(stat -c '%u %a' "$PUB")" == "0 755" && "$(stat -c '%u %a %h' "$IND")" == "0 644 1" ]] || mal "$et: permisos del indicador"
  lector_app | grep -q "\"estado\":\"$ind\"" || mal "$et: el lector de la app no ve $ind ($(lector_app))"
  sube; ok "$et: indicador=$ind intención=$int marca=$mar cuentas=$cue procesos=$app (generación $(gen_ind))"
}
reconciliar_unidad() { systemctl start pricesmart-sandbox-indicador.service 2>"$T/unidad.err" || return 1; }

R=$(bash "$INST" respaldo); cp "$R" "$R.sha256" "$T/"; R="$T/$(basename "$R")"

paso "1. estado inicial"
exacto LIBRE 0 0 ninguna si "estado inicial"
lector_app | grep -q '"generacion"' && ok "el lector de la app (como pricesmart-ops) lee el indicador de root" || mal "la app no lee el indicador"
for c in "${CUENTAS[@]}"; do conecta_cuenta "$c" >/dev/null && ok "control positivo: $c SÍ se conecta cuando está desbloqueada" || mal "$c no se conecta ni desbloqueada (la prueba de rechazo no sería concluyente)"; done
systemctl is-enabled --quiet pricesmart-sandbox-indicador.service && ok "unidad de reconciliación habilitada" || mal "unidad de reconciliación no habilitada"
systemctl show -p Before --value pricesmart-sandbox-indicador.service | grep -q 'pricesmart-sandbox.service' && systemctl show -p Before --value pricesmart-sandbox-indicador.service | grep -q 'pricesmart-sandbox-ops.service' && ok "la unidad se ordena Before= de ambos procesos" || mal "orden de la unidad"
for u in pricesmart-sandbox pricesmart-sandbox-ops; do systemctl show -p Wants -p Requires -p Requisite -p BindsTo -p PartOf --value "$u" | grep -q 'pricesmart-sandbox-indicador' && mal "$u depende de la unidad de reconciliación (riesgo de interbloqueo)"; done; ok "ni la app ni Operaciones REQUIEREN la reconciliación (sin Wants/Requires/Requisite/BindsTo; el After= es solo el orden inverso de Before=)"
# API-18G G01: el ÚNICO ExecStartPre permitido es la comprobación de vigencia de la compuerta (solo lectura, sin cerrojo): nada que tome el cerrojo ni dependa de la reconciliación.
systemctl cat pricesmart-sandbox pricesmart-sandbox-ops | grep '^ExecStartPre=' | grep -vqE '^ExecStartPre=\+/usr/bin/bash /opt/pricesmart-sandbox/host/instalar\.sh compuerta-vigente$' && mal "una unidad tiene un ExecStartPre distinto de compuerta-vigente" || ok "los únicos ExecStartPre de las unidades de los procesos son la comprobación de vigencia (solo lectura, sin cerrojo)"

paso "5. durabilidad efectiva de MariaDB"
mariadb --protocol=socket -uroot -e 'SELECT @@innodb_flush_log_at_trx_commit AS flush_log_at_trx_commit, @@innodb_doublewrite AS doublewrite, @@log_bin AS log_bin, @@sync_binlog AS sync_binlog, @@innodb_flush_method AS flush_method' | tee "$EV/durabilidad-mariadb.txt" >&2
PC=$(bash "$INST" postcheck 2>/dev/null || true); grep -q '"id":"MARIADB_DURABILIDAD","ok":true' <<< "$PC" && ok "postcheck: MARIADB_DURABILIDAD" || mal "MARIADB_DURABILIDAD no pasa"
mariadb --protocol=socket -uroot -e 'SET GLOBAL innodb_flush_log_at_trx_commit = 2'
PC=$(bash "$INST" postcheck 2>/dev/null || true); grep -q '"id":"MARIADB_DURABILIDAD","ok":false' <<< "$PC" && ok "con flush_log_at_trx_commit=2 el postcheck LO DETECTA" || { mariadb --protocol=socket -uroot -e 'SET GLOBAL innodb_flush_log_at_trx_commit = 1'; mal "no detecta una durabilidad débil"; }
mariadb --protocol=socket -uroot -e 'SET GLOBAL innodb_flush_log_at_trx_commit = 1'
FN=$(sed -n '/^durabilidad_mariadb() {/,/^}/p' "$INST")
dur() { ( sql_root() { echo "$1"; }; eval "$FN"; durabilidad_mariadb ) 2>/dev/null; }
sql_stub() { ( eval "sql_root() { echo '$1'; }"; eval "$FN"; durabilidad_mariadb ) 2>/dev/null; }
sql_stub '1 1 0 0 O_DIRECT' && ok "sin binlog: sync_binlog no se exige" || mal "sin binlog debería pasar"
sql_stub '1 ON 1 1 O_DIRECT' && ok "con binlog y sync_binlog=1: pasa" || mal "con binlog y sync_binlog=1 debería pasar"
sql_stub '1 1 1 0 O_DIRECT' && mal "con binlog y sync_binlog=0 debería FALLAR" || ok "con binlog y sync_binlog=0: FALLA"
sql_stub '2 1 0 0 O_DIRECT' && mal "flush_log_at_trx_commit=2 debería fallar" || ok "flush_log_at_trx_commit=2: FALLA"
sql_stub '1 0 0 0 O_DIRECT' && mal "sin doublewrite debería fallar" || ok "doublewrite desactivado: FALLA"
unset -f dur

paso "2. restauración pausada: cuentas bloqueadas, cero sesiones, rechazo REAL, systemd y flock sin interbloqueo"
G0=$(gen_ind)
PS_HOST_PAUSA_RESTAURACION=130 setsid bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/pausada.log" 2>&1 &
PID=$!
for _ in $(seq 1 90); do [[ -e "$ESTADO/restauracion-en-curso" && -e "$ESTADO/cuentas-desbloqueadas" ]] && break; sleep 1; done
[[ -e "$ESTADO/restauracion-en-curso" ]] || { cat "$T/pausada.log" >&2; mal "la restauración no llegó a la importación"; }
exacto EN_CURSO 1 1 todas no "durante la importación (pausada)"
[[ "$(gen_ind)" -gt "$G0" ]] && ok "la generación avanzó (restauración en curso: $G0 → $(gen_ind))" || mal "la generación no avanzó"
[[ "$(sesiones)" == 0 ]] && ok "CERO sesiones de las tres cuentas durante la importación" || mal "hay sesiones de las cuentas de ejecución"
for c in "${CUENTAS[@]}"; do
  if out=$(conecta_cuenta "$c"); then mal "$c PUDO conectarse durante la importación"; fi
  grep -qi 'account is locked' <<< "$out" && ok "$c: conexión RECHAZADA («account is locked») durante la importación" || { echo "$out" >&2; mal "$c: rechazada por otro motivo"; }
done
# repetido: cada 5 s durante la pausa no se abre ninguna sesión de las tres cuentas
for _ in 1 2 3; do for c in "${CUENTAS[@]}"; do conecta_cuenta "$c" >/dev/null 2>&1 && mal "$c se conectó en una repetición"; done; sleep 2; done; [[ "$(sesiones)" == 0 ]] && ok "sin sesiones nuevas tras repetir los intentos" || mal "aparecieron sesiones"
mariadb --protocol=socket -uroot -N -e "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='pricesmart_restaurador'" | grep -qx '[1-9]' && ok "la única conexión de escritura es la de la cuenta de restauración" || ok "la cuenta de restauración aún no abrió su sesión (pausa previa a la importación)"
# H16 con systemd y flock REALES, con el cerrojo tomado por la restauración
t0=$(date +%s); G1=$(gen_ind)
if PS_HOST_ESPERA_CERROJO=3 bash "$INST" reconciliar-indicador 2> "$T/rec.err"; then mal "la reconciliación se ejecutó con otra operación en curso"; fi
t1=$(date +%s); grep -q 'otra operación del sandbox está en curso' "$T/rec.err" && [[ $((t1 - t0)) -le 12 ]] && ok "reconciliar-indicador directo: espera acotada (≤ 12 s) y rechazo sin publicar" || { cat "$T/rec.err" >&2; mal "reconciliación directa"; }
t0=$(date +%s); if timeout 150 systemctl start pricesmart-sandbox-indicador.service 2> "$T/unidad.err"; then mal "la unidad de reconciliación terminó bien con la restauración en curso"; fi
t1=$(date +%s); [[ $((t1 - t0)) -ge 75 && $((t1 - t0)) -le 130 ]] && ok "la unidad real de systemd esperó el cerrojo $((t1 - t0)) s (≈90, API-18G) y FALLÓ sin publicar: sin interbloqueo" || mal "tiempo anómalo de la unidad de reconciliación: $((t1 - t0)) s"
[[ "$(gen_ind)" == "$G1" && "$(estado_ind)" == EN_CURSO ]] && ok "el indicador no cambió durante los intentos de reconciliar" || mal "la reconciliación tocó el indicador"
for u in pricesmart-sandbox pricesmart-sandbox-ops; do
  t0=$(date +%s); timeout 60 systemctl start "$u" 2>/dev/null || true; t1=$(date +%s)
  [[ $((t1 - t0)) -le 20 ]] && ! activa "$u" && systemctl show -p ConditionResult --value "$u" | grep -qx no && ok "systemctl start $u con el cerrojo tomado: vuelve en $((t1 - t0)) s, sin arrancar (ConditionPathExists) y sin interbloqueo" || mal "$u: arranque anómalo durante la restauración"
done
wait "$PID" && ok "la restauración pausada terminó bien" || { cat "$T/pausada.log" >&2; mal "la restauración pausada falló"; }
# API-18G (H02): la prueba de arriba hizo FALLAR a propósito la unidad de reconciliación (cerrojo retenido). El postcheck ya no lo pasa por alto: la unidad se recupera
# volviéndola a ejecutar con el cerrojo libre (una ejecución correcta sustituye el estado fallido; no se usa reset-failed).
[[ "$(postcheck_fallas || true)" != 0 ]] && ok "el postcheck detecta la unidad de reconciliación fallida (ya no basta con que esté habilitada)" || mal "el postcheck no detectó la unidad fallida"
reconciliar_unidad && ok "relanzada con el cerrojo libre, la unidad termina bien y sustituye el estado fallido" || { cat "$T/unidad.err" >&2; mal "la unidad no se recuperó"; }
exacto LIBRE 0 0 ninguna si "tras la restauración completa"
for c in "${CUENTAS[@]}"; do conecta_cuenta "$c" >/dev/null && ok "$c vuelve a conectarse tras desbloquearse" || mal "$c no se conecta tras la restauración"; done
exige_postcheck_limpio "tras la restauración pausada"

paso "3. SIGKILL en cada punto de restaurar y reconciliación real con la unidad de systemd"
# <punto> <indicador> <intención> <marca> <cuentas> <procesos> | tras reconciliar: <indicador> <intención> <marca> <cuentas> <procesos>
cortes=(
  "tras-en-curso|EN_CURSO 0 0 ninguna si|LIBRE 0 0 ninguna si"
  "tras-intencion|EN_CURSO 1 0 ninguna si|LIBRE 0 0 ninguna si"
  "tras-marca|EN_CURSO 1 1 ninguna si|EN_CURSO 1 1 todas no"
  "tras-parada|EN_CURSO 1 1 ninguna no|EN_CURSO 1 1 todas no"
  "tras-bloqueo|EN_CURSO 1 1 todas no|EN_CURSO 1 1 todas no"
  "tras-verificacion|EN_CURSO 1 1 todas no|EN_CURSO 1 1 todas no"
  "tras-importacion|EN_CURSO 1 1 todas no|EN_CURSO 1 1 todas no"
  "tras-desbloqueo|EN_CURSO 1 1 ninguna no|EN_CURSO 1 1 todas no"
  "tras-retirar-intencion|EN_CURSO 0 1 ninguna no|EN_CURSO 0 1 ninguna no"
  "tras-retirar-marca|EN_CURSO 0 0 ninguna no|LIBRE 0 0 ninguna no"
  "tras-libre|LIBRE 0 0 ninguna no|LIBRE 0 0 ninguna no"
)
for fila in "${cortes[@]}"; do
  IFS='|' read -r punto antes despues <<< "$fila"
  # cada corte parte de un servidor sano (restauración completa previa): el estado inicial de cada fila es LIBRE, sin marcas ni cuentas bloqueadas
  bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/previa-$punto.log" 2>&1 || { cat "$T/previa-$punto.log" >&2; mal "$punto: la restauración previa falló"; }
  exacto LIBRE 0 0 ninguna si "partida limpia antes del corte «$punto»"
  rc=0; PS_HOST_PUNTO_CORTE=$punto bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/corte-$punto.log" 2>&1 || rc=$?
  [[ $rc -eq 137 ]] || { cat "$T/corte-$punto.log" >&2; mal "$punto: se esperaba el corte (SIGKILL, 137), salió $rc"; }
  # shellcheck disable=SC2086
  exacto $antes "tras el SIGKILL en «$punto»"
  # la reconciliación REAL (unidad de systemd, con el cerrojo ya libre tras el kill)
  reconciliar_unidad || { cat "$T/unidad.err" >&2; mal "$punto: la unidad de reconciliación falló"; }
  # shellcheck disable=SC2086
  exacto $despues "tras reconciliar «$punto»"
  if [[ "$despues" == LIBRE* && "$despues" == *' no' ]]; then
    systemctl start pricesmart-sandbox pricesmart-sandbox-ops; for _ in $(seq 1 60); do curl -fsS -o /dev/null http://127.0.0.1:3100/login 2>/dev/null && break; sleep 2; done
    activa pricesmart-sandbox && activa pricesmart-sandbox-ops && ok "$punto: restauración ya completa; los procesos arrancan con LIBRE" || mal "$punto: los procesos no arrancan"
  fi
done
paso "tras la cadena de cortes: una restauración COMPLETA desde el estado más degradado lo recupera todo"
bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/final.log" 2>&1 || { cat "$T/final.log" >&2; mal "la restauración final falló"; }
exacto LIBRE 0 0 ninguna si "restauración completa tras la cadena de cortes"
exige_postcheck_limpio "tras la cadena de cortes"

paso "reinicio simulado (daemon-reexec) con la restauración incompleta: sigue bloqueado y la reconciliación no publica LIBRE"
rc=0; PS_HOST_PUNTO_CORTE=tras-bloqueo bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/reexec.log" 2>&1 || rc=$?; [[ $rc -eq 137 ]] || mal "no se produjo el corte previo al reinicio"
systemctl daemon-reexec; reconciliar_unidad || mal "la unidad falló tras daemon-reexec"
systemctl start pricesmart-sandbox 2>/dev/null || true; sleep 2; activa pricesmart-sandbox && mal "arrancó con la restauración incompleta tras daemon-reexec"
exacto EN_CURSO 1 1 todas no "tras daemon-reexec y reconciliación"
bash "$INST" restaurar "$R" --identidad "$KEY" > "$T/reexec2.log" 2>&1 || mal "no se pudo completar la restauración"; exacto LIBRE 0 0 ninguna si "recuperado"

paso "4. estados inconsistentes fabricados: la reconciliación NUNCA publica LIBRE"
nolibre() { local et=$1; if bash "$INST" reconciliar-indicador > "$T/inc.log" 2>&1; then mal "$et: la reconciliación terminó bien"; fi; [[ "$(estado_ind)" == EN_CURSO ]] && ok "$et: rechazada; el indicador queda EN_CURSO" || { cat "$T/inc.log" >&2; mal "$et: el indicador no quedó EN_CURSO ($(estado_ind))"; }; }
restablecer() { bash "$INST" reconciliar-indicador > "$T/ok.log" 2>&1 || { cat "$T/ok.log" >&2; mal "no se pudo reconciliar tras corregir"; }; [[ "$(estado_ind)" == LIBRE ]] || mal "no volvió a LIBRE"; sube; }
chmod 0755 "$ESTADO"; nolibre "directorio privado con permisos 0755"; chmod 0700 "$ESTADO"; restablecer; ok "corregido el directorio privado → LIBRE"
mariadb --protocol=socket -uroot -e "ALTER USER '$OPSDB'@'127.0.0.1' ACCOUNT LOCK"; nolibre "cuenta de Operaciones bloqueada sin restauración"; mariadb --protocol=socket -uroot -e "ALTER USER '$OPSDB'@'127.0.0.1' ACCOUNT UNLOCK"; restablecer
date -u +%FT%TZ > "$ESTADO/cuentas-app-bloqueadas"; mariadb --protocol=socket -uroot -e "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT LOCK"; nolibre "intención con cuentas bloqueadas y sin marca de restauración"
mariadb --protocol=socket -uroot -e "ALTER USER '$APPDB'@'127.0.0.1' ACCOUNT UNLOCK"; restablecer; [[ ! -e "$ESTADO/cuentas-app-bloqueadas" ]] && ok "intención huérfana con cuentas desbloqueadas: se retira y queda LIBRE" || mal "la intención huérfana no se retiró"
# Un indicador corrupto o sustituido pierde su generación: la reconciliación la rederiva del reloj (la compuerta de la app compara IGUALDAD, no orden), así que aquí no se exige monotonía.
printf 'basura\n' > "$IND"; lector_app | grep -q INCIERTO && ok "indicador corrupto: la app lo ve INCIERTO (escrituras bloqueadas)" || mal "la app aceptó un indicador corrupto"; GEN_PREV=0; restablecer
chmod 0666 "$IND"; lector_app | grep -q INCIERTO && ok "indicador escribible por otros: INCIERTO" || mal "la app aceptó un indicador abierto"; restablecer
rm -f "$IND"; ln -s /etc/hostname "$IND"; lector_app | grep -q INCIERTO && ok "indicador convertido en enlace simbólico: INCIERTO" || mal "la app siguió un enlace"; GEN_PREV=0; restablecer; [[ ! -L "$IND" ]] && ok "la reconciliación sustituyó el enlace por un archivo de root" || mal "el enlace sigue"
mv "$PUB" "$PUB.real"; ln -s "$PUB.real" "$PUB"; lector_app | grep -q INCIERTO && ok "directorio del indicador sustituido por un enlace: INCIERTO" || mal "la app aceptó un directorio enlazado"
if bash "$INST" reconciliar-indicador > "$T/enlace.log" 2>&1; then mal "se publicó con el directorio del indicador convertido en enlace"; fi; ok "con el directorio enlazado la reconciliación FALLA (no publica)"
rm -f "$PUB"; mv "$PUB.real" "$PUB"; restablecer
mariadb --protocol=socket -uroot -e 'SET GLOBAL read_only = 0' >/dev/null 2>&1 || true
paso "4b. F717-01: un fallo SQL, una cuenta ausente o una respuesta inesperada NO son «desbloqueada» ni «sin sesiones»"
# (a) ayudantes REALES del instalador con un sql_root simulado: tres estados (sí / no / desconocido) y nunca «desconocido = no bloqueada/sin sesiones»
# shellcheck disable=SC2034  # las usan los ayudantes del instalador evaluados abajo
SCHEMA=a WORKER_DB=w OPS_DB=o
for fn in cuenta_existe definicion_usuario_completa cuenta_bloqueada cuenta_confirmada_desbloqueada cuenta_confirmada_bloqueada sesiones_runtime sin_sesiones_runtime; do eval "$(sed -n "/^$fn() {/,/^}/p" "$INST")"; done
eval "$(grep -E '^(cuenta_confirmada_desbloqueada|cuenta_confirmada_bloqueada)\(\) \{.*\}$' "$INST")"
codigo() { local r=0; "$@" >/dev/null 2>&1 || r=$?; echo "$r"; }
sim() { MODO=$1 SAL=$2; }   # sql_root simulado: <ok|err> <salida>
sql_root() { [[ "$MODO" == err ]] && return 1; [[ -n "$SAL" ]] && printf '%s\n' "$SAL"; return 0; }
espera() { [[ "$1" == "$2" ]] && ok "$3" || mal "$3 (código $1, se esperaba $2)"; }
sim ok 1; espera "$(codigo cuenta_existe x)" 0 "cuenta_existe: COUNT=1 → existe"
sim ok 0; espera "$(codigo cuenta_existe x)" 1 "cuenta_existe: COUNT=0 → ausente CONFIRMADA"
sim err ''; espera "$(codigo cuenta_existe x)" 2 "cuenta_existe: fallo SQL → DESCONOCIDA (no «ausente»)"
sim ok ''; espera "$(codigo cuenta_existe x)" 2 "cuenta_existe: respuesta vacía → DESCONOCIDA"
sim ok 'basura'; espera "$(codigo cuenta_existe x)" 2 "cuenta_existe: respuesta inesperada → DESCONOCIDA"
CAB='CREATE USER `x`@`127.0.0.1`'   # F717-01B: la cabecera EXACTA (cuenta y host entre backticks)
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 0 "cuenta_bloqueada: bloqueada confirmada"
sim ok "$CAB IDENTIFIED VIA mysql_native_password USING '*ABC' ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 0 "cuenta_bloqueada: bloqueada confirmada (forma VIA … USING)"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' REQUIRE NONE PASSWORD EXPIRE DEFAULT ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 0 "cuenta_bloqueada: bloqueada confirmada con más cláusulas"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC'"; espera "$(codigo cuenta_bloqueada x)" 1 "cuenta_bloqueada: desbloqueada CONFIRMADA (definición exacta y completa sin ACCOUNT LOCK)"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT UNLOCK"; espera "$(codigo cuenta_bloqueada x)" 1 "cuenta_bloqueada: ACCOUNT UNLOCK explícito → desbloqueada"
sim ok "$CAB"; espera "$(codigo cuenta_bloqueada x)" 1 "cuenta_bloqueada: cuenta sin cláusulas, definición completa → desbloqueada"
# F717-01B (negativas): todo lo que NO sea exactamente la definición completa de esa cuenta y host es DESCONOCIDO (2), aunque diga ACCOUNT LOCK
sim ok 'CREATE USER `y`@`127.0.0.1` IDENTIFIED BY PASSWORD '"'*ABC'"' ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: definición de OTRA cuenta (aunque diga ACCOUNT LOCK) → DESCONOCIDA"
sim ok 'CREATE USER `xx`@`127.0.0.1` ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: cuenta con el mismo prefijo (xx) → DESCONOCIDA"
sim ok 'CREATE USER `x`@`%` ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: OTRO host (%) → DESCONOCIDA"
sim ok 'CREATE USER `x`@`localhost` ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: OTRO host (localhost) → DESCONOCIDA"
sim ok 'CREATE USER `x`@`127.0.0.10` ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: host con el mismo prefijo (127.0.0.10) → DESCONOCIDA"
sim ok 'CREATE USER x@127.0.0.1 ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: sin backticks → DESCONOCIDA"
sim ok "CREATE USER 'x'@'127.0.0.1' ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: comillas simples en vez de backticks → DESCONOCIDA"
sim ok 'CREATE USER `x`@`127.0.0.1`ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: sin separación tras el host → DESCONOCIDA"
sim ok " $CAB ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: texto previo a la definición → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*AB"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: literal sin cerrar (truncada) → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: termina en IDENTIFIED BY (truncada) → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT LO"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: ACCOUNT LO (truncada; NO es «desbloqueada») → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: termina en ACCOUNT (truncada) → DESCONOCIDA"
sim ok "$CAB IDENTIFIED VIA"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: termina en VIA (truncada) → DESCONOCIDA"
sim ok 'CREATE USER `x`@`127.0.0.1'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: cabecera truncada → DESCONOCIDA"
sim ok 'CREATE USER'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: solo «CREATE USER» → DESCONOCIDA"
sim ok "$CAB ACCOUNT LOCK"$'\n'"$CAB ACCOUNT LOCK"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: varias líneas (aunque repetidas) → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC'"$'\n''CREATE USER `y`@`127.0.0.1` ACCOUNT LOCK'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: respuesta ambigua (dos cuentas) → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT LOCK"$'\r'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: retorno de carro → DESCONOCIDA"
sim ok "$CAB IDENTIFIED BY PASSWORD '*ABC' ACCOUNT LOCK; DROP USER y"; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: cláusulas desconocidas / sentencia añadida → DESCONOCIDA"
sim ok 'CREATE USER x IDENTIFIED BY'; espera "$(codigo cuenta_bloqueada x)" 2 "F717-01B: la forma antigua (sin cabecera exacta) → DESCONOCIDA"
sim err ''; espera "$(codigo cuenta_bloqueada x)" 2 "cuenta_bloqueada: fallo de SHOW CREATE USER → DESCONOCIDA (no «desbloqueada»)"
sim ok ''; espera "$(codigo cuenta_bloqueada x)" 2 "cuenta_bloqueada: respuesta vacía → DESCONOCIDA"
sim ok 'ERROR basura'; espera "$(codigo cuenta_bloqueada x)" 2 "cuenta_bloqueada: respuesta inesperada → DESCONOCIDA"
sim err ''; espera "$(codigo cuenta_confirmada_desbloqueada x)" 1 "fallo SQL: la cuenta NO está confirmada desbloqueada"
sim ok 0; espera "$(codigo cuenta_confirmada_desbloqueada x)" 1 "cuenta ausente: NO está confirmada desbloqueada"
sim err ''; espera "$(codigo sesiones_runtime)" 1 "sesiones_runtime: fallo de la consulta → error (no «cero sesiones»)"
sim ok '12x'; espera "$(codigo sesiones_runtime)" 1 "sesiones_runtime: ID no numérico → error"
sim ok ''; espera "$(codigo sesiones_runtime)" 0 "sesiones_runtime: vacío correcto → cero sesiones"
sim err ''; espera "$(codigo sin_sesiones_runtime)" 1 "sin_sesiones_runtime: con la consulta fallando NO afirma cero sesiones"
sim ok ''; espera "$(codigo sin_sesiones_runtime)" 0 "sin_sesiones_runtime: cero CONFIRMADO"
unset -f sql_root sim codigo espera
# (b) reconciliación REAL con un cliente mariadb interpuesto: con la intención presente y cuentas desbloqueadas, un estado incierto NO retira la intención ni publica LIBRE
SH="$T/shim"; mkdir -p "$SH"; REAL_MARIADB=$(command -v mariadb)
cat > "$SH/mariadb" <<SHIM
#!/usr/bin/env bash
case "\$*" in
  *"SHOW CREATE USER"*) a="\$*"; u=\${a#*USER \'}; u=\${u%%\'*}; B=\$'\\x60'
    case "\${PS_SHIM:-}" in
      show-error) echo "ERROR 2013: conexión perdida" >&2; exit 1 ;; show-basura) echo "basura"; exit 0 ;;
      # F717-01B: definiciones que dicen ACCOUNT LOCK pero NO son exactamente las de la cuenta y host pedidos o están incompletas: deben tratarse como INCIERTAS
      show-otra) echo "CREATE USER \${B}otra\${B}@\${B}127.0.0.1\${B} IDENTIFIED BY PASSWORD '*AB' ACCOUNT LOCK"; exit 0 ;;
      show-otro-host) echo "CREATE USER \${B}\$u\${B}@\${B}%\${B} IDENTIFIED BY PASSWORD '*AB' ACCOUNT LOCK"; exit 0 ;;
      show-truncada) echo "CREATE USER \${B}\$u\${B}@\${B}127.0.0.1\${B} IDENTIFIED BY PASSWORD '*AB' ACCOUNT LO"; exit 0 ;;
      show-incompleta) echo "CREATE USER \${B}\$u\${B}@\${B}127.0.0.1\${B} IDENTIFIED BY"; exit 0 ;;
      show-multilinea) printf '%s\n%s\n' "CREATE USER \${B}\$u\${B}@\${B}127.0.0.1\${B} ACCOUNT LOCK" "CREATE USER \${B}\$u\${B}@\${B}127.0.0.1\${B} ACCOUNT LOCK"; exit 0 ;;
    esac ;;
  *"FROM mysql.global_priv"*) case "\${PS_SHIM:-}" in ausente) echo 0; exit 0 ;; count-error) echo "ERROR 2006" >&2; exit 1 ;; count-basura) echo "x"; exit 0 ;; esac ;;
esac
exec "$REAL_MARIADB" "\$@"
SHIM
chmod 0755 "$SH/mariadb"
for caso in show-error show-basura show-otra show-otro-host show-truncada show-incompleta show-multilinea ausente count-error count-basura; do
  date -u +%FT%TZ > "$ESTADO/cuentas-app-bloqueadas"
  if PATH="$SH:$PATH" PS_SHIM=$caso bash "$INST" reconciliar-indicador > "$T/inc-$caso.log" 2>&1; then mal "F717-01 «$caso»: la reconciliación terminó bien con un estado incierto"; fi
  [[ -e "$ESTADO/cuentas-app-bloqueadas" ]] && ok "F717-01 «$caso»: la marca de intención NO se retiró" || mal "F717-01 «$caso»: se retiró la marca de intención con un estado incierto"
  [[ "$(estado_ind)" == EN_CURSO ]] && ok "F717-01 «$caso»: el indicador quedó EN_CURSO (no se publicó LIBRE)" || { cat "$T/inc-$caso.log" >&2; mal "F717-01 «$caso»: se publicó LIBRE con un estado incierto"; }
done
rm -f "$ESTADO/cuentas-app-bloqueadas"; GEN_PREV=0; restablecer; ok "sin el cliente interpuesto la reconciliación vuelve a LIBRE"
exige_postcheck_limpio "tras los estados inconsistentes"
rm -rf "$T"
