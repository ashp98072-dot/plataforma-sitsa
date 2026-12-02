#!/usr/bin/env bash
# PRICESMART CIERRE-02C (auditoría H-01/H-02) — INTERRUPCIONES Y RECUPERACIÓN de la actualización de la cuenta de Operaciones, con el INSTALADOR REAL.
# Parte de un servidor YA actualizado desde #709 (actualizacion.sh despues). Cada escenario devuelve la base al estado de #709 (sin cuenta, sin account:ops, CHECK estrecho), produce un estado
# parcial —cortando con SIGKILL el proceso de aprovisionamiento en un punto exacto, o fabricando el estado que dejaría un corte— y ejecuta el instalador real, que debe repararlo o rechazarlo.
# SOLO CI (máquinas desechables). Nunca se debilita una aserción: cada escenario termina comparando EXACTAMENTE privilegios, CHECK, procedencia, datos preexistentes y las demás cuentas.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
N=ci1; SCHEMA=sandbox_api02_homolog_$N; OPSDB=sandbox_api02_homolog_o$N; T_PROV="\`$SCHEMA\`.ps_homolog_provisioning"
REF=$(mktemp -d); LOG=$EV/actualizacion-interrupciones; mkdir -p "$LOG"
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
grants() { sql "SHOW GRANTS FOR '$1'@'127.0.0.1'" | sed "s/IDENTIFIED BY PASSWORD '[^']*'//" | sort; }
cuentas=("sandbox_api02_homolog_$N" "sandbox_api02_homolog_w$N" "sandbox_api02_homolog_m$N" "$OPSDB")
NARROW_LIST="'bootstrap','finalize','account:app','account:worker','account:monitor'"
step_check_names() { sql "SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='$SCHEMA' AND TABLE_NAME='ps_homolog_provisioning' AND CHECK_CLAUSE LIKE '%step%'"; }
check_estado() { local c; c=$(sql "SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='$SCHEMA' AND TABLE_NAME='ps_homolog_provisioning' AND CHECK_CLAUSE LIKE '%step%'"); if [[ -z "$c" ]]; then echo AUSENTE; elif grep -q 'account:ops' <<< "$c"; then echo AMPLIO; else echo ESTRECHO; fi; }
marcador() { sql "SELECT COALESCE((SELECT state FROM $T_PROV WHERE step='account:ops'),'-')"; }
cuenta_ops() { sql "SELECT COUNT(*) FROM mysql.user WHERE User='$OPSDB' AND Host='127.0.0.1'"; }
n_grants_ops() { grants "$OPSDB" | grep -vc 'GRANT USAGE ON \*\.\* TO' || true; }
estrecha() {   # deja SOLO la restricción de #709 (estrecha) en UNA sentencia
  local n; n=$(step_check_names | head -n1)
  if [[ -n "$n" ]]; then sql "ALTER TABLE $T_PROV DROP CONSTRAINT \`$n\`, ADD CONSTRAINT ck_709 CHECK (step IN ($NARROW_LIST))"; else sql "ALTER TABLE $T_PROV ADD CONSTRAINT ck_709 CHECK (step IN ($NARROW_LIST))"; fi
}
reset709() {   # estado de #709: sin cuenta de Operaciones, sin procedencia de la cuenta, CHECK estrecho (los datos del sandbox no se tocan)
  sql "DROP USER IF EXISTS '$OPSDB'@'127.0.0.1'"; sql "DELETE FROM $T_PROV WHERE step='account:ops'"; estrecha
  [[ "$(check_estado)" == ESTRECHO && "$(cuenta_ops)" == 0 && "$(marcador)" == - ]] || mal "no se pudo devolver la base al estado de #709"
}
instalador() { bash "$INST" instalar 2> "$1"; }   # instalador REAL; $1 = registro
corte() {      # corte <punto> <registro>: el proceso de aprovisionamiento muere con SIGKILL en ese punto; el instalador debe fallar
  local rc=0; env PS_HOST_CORTE_ACTUALIZACION="$1" bash "$INST" instalar 2> "$2" || rc=$?
  [[ $rc -ne 0 ]] || mal "el instalador no falló con el corte en «$1»"; grep -q "corte abrupto en «$1»" "$2" || mal "el corte «$1» no se produjo en el punto esperado"
}
verifica_final() {   # comparación EXACTA tras la recuperación
  local etiqueta=$1
  [[ "$(cuenta_ops)" == 1 ]] && ok "[$etiqueta] la cuenta de Operaciones existe" || mal "[$etiqueta] no existe la cuenta de Operaciones"
  [[ "$(marcador)" == COMPLETE ]] && ok "[$etiqueta] procedencia account:ops COMPLETE" || mal "[$etiqueta] marcador account:ops = $(marcador)"
  [[ "$(check_estado)" == AMPLIO ]] && ok "[$etiqueta] CHECK ampliado (admite account:ops)" || mal "[$etiqueta] CHECK = $(check_estado)"
  [[ "$(step_check_names | wc -l)" == 1 ]] && ok "[$etiqueta] exactamente UNA restricción CHECK de step" || mal "[$etiqueta] restricciones CHECK de step duplicadas o ausentes"
  grants "$OPSDB" | diff -q - "$REF/grants-$OPSDB.txt" >/dev/null && ok "[$etiqueta] privilegios de Operaciones EXACTAMENTE iguales a los de la actualización limpia" || { grants "$OPSDB" | diff - "$REF/grants-$OPSDB.txt" >&2 || true; mal "[$etiqueta] privilegios de Operaciones distintos"; }
  local u; for u in "${cuentas[@]:0:3}"; do grants "$u" | diff -q - "$REF/grants-$u.txt" >/dev/null && ok "[$etiqueta] $u: privilegios idénticos antes y después" || mal "[$etiqueta] $u: privilegios alterados"; done
  [[ "$(sql "SELECT CONCAT(valor,'/',(SELECT COUNT(*) FROM \`$SCHEMA\`.canario_actualizacion)) FROM \`$SCHEMA\`.canario_actualizacion WHERE id=1")" == dato-que-debe-sobrevivir/2 ]] && ok "[$etiqueta] datos preexistentes intactos" || mal "[$etiqueta] datos preexistentes alterados"
  [[ "$(sql "SELECT COUNT(*) FROM $T_PROV WHERE state<>'COMPLETE'")" == 0 ]] && ok "[$etiqueta] todos los pasos del aprovisionamiento COMPLETE" || mal "[$etiqueta] pasos sin completar"
  systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "[$etiqueta] ambos procesos activos" || mal "[$etiqueta] un proceso no está activo"
  [[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3101/login)" == 200 ]] && ok "[$etiqueta] Operaciones sirve /login" || mal "[$etiqueta] Operaciones no sirve /login"
  exige_postcheck_limpio "$etiqueta"
}

paso "referencia: privilegios del servidor actualizado desde #709 (instantánea EXACTA, sin contraseñas)"
[[ "$(cuenta_ops)" == 1 && "$(marcador)" == COMPLETE && "$(check_estado)" == AMPLIO ]] || mal "el servidor no está actualizado: ejecutar antes actualizacion.sh despues"
for u in "${cuentas[@]}"; do grants "$u" > "$REF/grants-$u.txt"; [[ -s "$REF/grants-$u.txt" ]] || mal "sin privilegios de $u"; done
[[ "$(n_grants_ops)" -ge 12 ]] && ok "Operaciones tiene $(n_grants_ops) concesiones de referencia" || mal "referencia de Operaciones demasiado pequeña"
instalador "$LOG/sin-cambios.log"; grep -q 'Operaciones: procedencia, cuenta, CHECK y privilegios efectivos verificados (sin cambios)' "$LOG/sin-cambios.log" && ok "estado completo: el instalador lo VERIFICA y no cambia nada (ALREADY_UPGRADED)" || mal "el instalador no verificó el estado completo"
verifica_final sin-cambios

paso "H-02: la modificación del CHECK es atómica — un ADD que falla NO deja al marcador sin restricción"
reset709
n=$(step_check_names | head -n1)
if sql "ALTER TABLE $T_PROV DROP CONSTRAINT \`$n\`, ADD CONSTRAINT ck_sonda CHECK (step IN ('bootstrap'))" 2>/dev/null; then mal "la sonda de atomicidad debía fallar (hay filas finalize)"; fi
[[ "$(check_estado)" == ESTRECHO && "$(step_check_names | head -n1)" == "$n" ]] && ok "tras un ALTER (DROP+ADD) fallido la restricción original sigue intacta: la sentencia es atómica" || mal "el ALTER fallido dejó el marcador sin su restricción original"

paso "cortes REALES (SIGKILL del proceso de aprovisionamiento) en cada punto de la actualización, y recuperación con el instalador real"
declare -A ESPERA=( [antes-alter]="ESTRECHO - 0" [tras-alter]="AMPLIO - 0" [tras-marca]="AMPLIO STARTED 0" [tras-crear-cuenta]="AMPLIO STARTED 1" [tras-grant-parcial]="AMPLIO STARTED 1" [tras-grants]="AMPLIO STARTED 1" [tras-verificacion]="AMPLIO STARTED 1" )
for p in antes-alter tras-alter tras-marca tras-crear-cuenta tras-grant-parcial tras-grants tras-verificacion; do
  paso "corte en «$p»"
  reset709; corte "$p" "$LOG/corte-$p.log"
  read -r e_check e_marca e_cuenta <<< "${ESPERA[$p]}"
  [[ "$(check_estado)" == "$e_check" && "$(marcador)" == "$e_marca" && "$(cuenta_ops)" == "$e_cuenta" ]] && ok "[$p] estado tras el corte: CHECK=$e_check marcador=$e_marca cuenta=$e_cuenta" || mal "[$p] estado tras el corte inesperado: CHECK=$(check_estado) marcador=$(marcador) cuenta=$(cuenta_ops)"
  case "$p" in
    tras-crear-cuenta) [[ "$(n_grants_ops)" == 0 ]] && ok "[$p] la cuenta quedó sin privilegios (estado parcial real)" || mal "[$p] la cuenta ya tenía privilegios" ;;
    tras-grant-parcial) n=$(n_grants_ops); [[ "$n" -gt 0 && "$n" -lt "$(grep -vc 'GRANT USAGE ON \*\.\* TO' "$REF/grants-$OPSDB.txt")" ]] && ok "[$p] privilegios PARCIALES reales ($n concesiones)" || mal "[$p] los privilegios no son parciales ($n)" ;;
    tras-grants|tras-verificacion) grants "$OPSDB" | diff -q - "$REF/grants-$OPSDB.txt" >/dev/null && ok "[$p] privilegios completos pero SIN procedencia COMPLETE" || mal "[$p] privilegios inesperados" ;;
  esac
  instalador "$LOG/recuperacion-$p.log"; grep -q 'actualización: cuenta de Operaciones completada por upgrade-ops' "$LOG/recuperacion-$p.log" && ok "[$p] el instalador detectó y reparó el estado parcial" || mal "[$p] el instalador no reparó el estado"
  verifica_final "recuperado-$p"
done

paso "H-02: restos de la versión anterior de la actualización (DROP del CHECK sin ADD) → el instalador añade la restricción (estado AUSENTE)"
reset709; n=$(step_check_names | head -n1); sql "ALTER TABLE $T_PROV DROP CONSTRAINT \`$n\`"
[[ "$(check_estado)" == AUSENTE ]] && ok "estado fabricado: marcador SIN restricción CHECK de step" || mal "no se pudo fabricar el estado sin CHECK"
instalador "$LOG/recuperacion-check-ausente.log"; grep -q 'CHECK_ABSENT' "$LOG/recuperacion-check-ausente.log" && ok "el instalador reconoció CHECK_ABSENT" || mal "el instalador no reconoció la ausencia del CHECK"
verifica_final recuperado-check-ausente

paso "H-01: cuenta SIN procedencia (huérfana) → el instalador la RECHAZA y no la toca"
reset709
pw=$(openssl rand -hex 24); sql "CREATE USER '$OPSDB'@'127.0.0.1' IDENTIFIED BY '$pw'"; sql "GRANT SELECT ON \`$SCHEMA\`.novalvion_environment TO '$OPSDB'@'127.0.0.1'"
unset pw; grants "$OPSDB" > "$REF/huerfana.txt"
rc=0; instalador "$LOG/huerfana.log" || rc=$?
[[ $rc -ne 0 ]] && ok "el instalador FALLÓ ante una cuenta de Operaciones sin procedencia" || mal "el instalador aceptó una cuenta huérfana"
grep -q 'ORPHAN_ACCOUNT' "$LOG/huerfana.log" && ok "motivo registrado: ORPHAN_ACCOUNT" || mal "no se registró ORPHAN_ACCOUNT"
grants "$OPSDB" | diff -q - "$REF/huerfana.txt" >/dev/null && [[ "$(marcador)" == - && "$(check_estado)" == ESTRECHO ]] && ok "la cuenta huérfana, el marcador y el CHECK NO fueron tocados" || mal "el instalador tocó la cuenta huérfana"
sql "DROP USER '$OPSDB'@'127.0.0.1'"
instalador "$LOG/recuperacion-huerfana.log"; verifica_final recuperado-tras-retirar-huerfana

paso "H-01: estados «COMPLETO» manipulados (procedencia COMPLETE pero cuenta o privilegios distintos) → nunca se aceptan"
sql "REVOKE SELECT ON \`$SCHEMA\`.novalvion_environment FROM '$OPSDB'@'127.0.0.1'"
[[ "$(marcador)" == COMPLETE ]] && ok "fabricado: marcador COMPLETE con un privilegio MENOS" || mal "marcador inesperado"
instalador "$LOG/recuperacion-privilegio-menos.log"; grep -q 'PRIVILEGES_MISMATCH' "$LOG/recuperacion-privilegio-menos.log" && ok "detectado: PRIVILEGES_MISMATCH (falta)" || mal "no se detectó el privilegio faltante"; verifica_final recuperado-privilegio-menos
sql "GRANT DELETE ON \`$SCHEMA\`.auditoria TO '$OPSDB'@'127.0.0.1'"; sql "GRANT PROCESS ON *.* TO '$OPSDB'@'127.0.0.1'"; sql "GRANT SELECT ON \`$SCHEMA\`.tms_clientes TO '$OPSDB'@'127.0.0.1' WITH GRANT OPTION"
instalador "$LOG/recuperacion-privilegios-de-mas.log"; grep -q 'PRIVILEGES_MISMATCH' "$LOG/recuperacion-privilegios-de-mas.log" && ok "detectado: PRIVILEGES_MISMATCH (DELETE, PROCESS global y GRANT OPTION de más)" || mal "no se detectaron los privilegios de más"; verifica_final recuperado-privilegios-de-mas
sql "DROP USER '$OPSDB'@'127.0.0.1'"
instalador "$LOG/recuperacion-cuenta-desaparecida.log"; grep -q 'ACCOUNT_MISSING' "$LOG/recuperacion-cuenta-desaparecida.log" && ok "detectado: ACCOUNT_MISSING con procedencia COMPLETE" || mal "no se detectó la cuenta desaparecida"; verifica_final recuperado-cuenta-desaparecida
sql "UPDATE $T_PROV SET state='FAILED', detail='prueba' WHERE step='account:ops'"
instalador "$LOG/recuperacion-marcador-failed.log"; grep -q 'MARKER_FAILED' "$LOG/recuperacion-marcador-failed.log" && ok "detectado: marcador FAILED" || mal "no se detectó el marcador FAILED"; verifica_final recuperado-marcador-failed

paso "estado final: el instalador sobre el servidor completo no cambia nada"
instalador "$LOG/final.log"; grep -q 'Operaciones: procedencia, cuenta, CHECK y privilegios efectivos verificados (sin cambios)' "$LOG/final.log" && ok "segunda verificación sin cambios" || mal "la ejecución final cambió algo"
verifica_final final
rm -rf "$REF"
