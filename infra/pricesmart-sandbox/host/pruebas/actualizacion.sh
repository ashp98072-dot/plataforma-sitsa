#!/usr/bin/env bash
# PRICESMART CIERRE-02C — ACTUALIZACIÓN desde una instalación EXISTENTE de #709 (instalada con el instalador real de `main`) al instalador actual.
# Una instalación limpia no demuestra compatibilidad de actualización: aquí la base ya existe, con el CHECK de `ps_homolog_provisioning` SIN `account:ops` y SIN cuenta de Operaciones.
#   actualizacion.sh antes     → instantánea de la instalación antigua (grants de las cuentas existentes, CHECK, canarios)
#   actualizacion.sh despues   → verifica la instalación actualizada frente a la instantánea
# SOLO CI (máquinas desechables).
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
N=ci1; SCHEMA=sandbox_api02_homolog_$N; SNAP=${SNAP:-/var/tmp/actualizacion-snap}
APPDB=$SCHEMA; WORKERDB=sandbox_api02_homolog_w$N; MONDB=sandbox_api02_homolog_m$N; OPSDB=sandbox_api02_homolog_o$N
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
grants() { sql "SHOW GRANTS FOR '$1'@'127.0.0.1'" | sed "s/IDENTIFIED BY PASSWORD '[^']*'//" | sort; }
check_clause() { sql "SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='$SCHEMA' AND TABLE_NAME='ps_homolog_provisioning'"; }

case "${1:-}" in
antes)
  paso "instalación ANTIGUA (#709): sin cuenta de Operaciones, CHECK sin account:ops, sin unidad de Operaciones ni indicador"
  mkdir -p "$SNAP"; chmod 0700 "$SNAP"
  [[ "$(sql "SELECT COUNT(*) FROM mysql.user WHERE User='$OPSDB'")" == 0 ]] && ok "la instalación antigua no tiene cuenta de Operaciones" || mal "la instalación antigua ya tenía cuenta de Operaciones (no es una instalación de #709)"
  check_clause | grep -q 'account:ops' && mal "el CHECK antiguo ya incluye account:ops" || ok "CHECK antiguo sin account:ops (el caso real de actualización)"
  [[ -e /etc/systemd/system/pricesmart-sandbox-ops.service ]] && mal "la instalación antigua ya tenía unidad de Operaciones"
  [[ -e /var/lib/pricesmart-sandbox-estado/restauracion ]] && mal "la instalación antigua ya tenía indicador" || ok "sin indicador ni unidad de Operaciones"
  # canarios: datos que la actualización NO debe tocar
  sql "CREATE TABLE IF NOT EXISTS \`$SCHEMA\`.canario_actualizacion (id INT PRIMARY KEY, valor VARCHAR(80) NOT NULL)"
  sql "REPLACE INTO \`$SCHEMA\`.canario_actualizacion VALUES (1, 'dato-que-debe-sobrevivir'), (2, 'otro-dato')"
  sql "SELECT step, state FROM \`$SCHEMA\`.ps_homolog_provisioning ORDER BY step" > "$SNAP/provision-antes.txt"
  for u in "$APPDB" "$WORKERDB" "$MONDB"; do grants "$u" > "$SNAP/grants-$u.txt"; [[ -s "$SNAP/grants-$u.txt" ]] || mal "sin privilegios de $u"; done
  grep -q COMPLETE "$SNAP/provision-antes.txt" && ok "aprovisionamiento antiguo COMPLETO: $(tr '\n\t' ' ;' < "$SNAP/provision-antes.txt")" || mal "el aprovisionamiento antiguo no está completo"
  sql "SELECT COUNT(*) FROM \`$SCHEMA\`.usuarios" > "$SNAP/usuarios-antes.txt" 2>/dev/null || echo 0 > "$SNAP/usuarios-antes.txt"
  ok "instantánea de la instalación antigua guardada"
  ;;
despues)
  paso "instalación ACTUALIZADA: cuenta de Operaciones creada, CHECK ampliado, nada preexistente alterado"
  [[ "$(sql "SELECT COUNT(*) FROM mysql.user WHERE User='$OPSDB'")" == 1 ]] && ok "la cuenta de Operaciones existe tras la actualización" || mal "no existe la cuenta de Operaciones"
  check_clause | grep -q 'account:ops' && ok "el CHECK de ps_homolog_provisioning incluye account:ops" || mal "el CHECK no se amplió"
  sql "SELECT state FROM \`$SCHEMA\`.ps_homolog_provisioning WHERE step='account:ops'" | grep -qx COMPLETE && ok "account:ops COMPLETE en el registro de procedencia" || mal "account:ops no está COMPLETE"
  [[ "$(sql "SELECT COUNT(*) FROM \`$SCHEMA\`.ps_homolog_provisioning WHERE state<>'COMPLETE'")" == 0 ]] && ok "todos los pasos del aprovisionamiento COMPLETE" || mal "hay pasos sin completar"
  [[ "$(sql "SELECT valor FROM \`$SCHEMA\`.canario_actualizacion WHERE id=1")" == dato-que-debe-sobrevivir && "$(sql "SELECT COUNT(*) FROM \`$SCHEMA\`.canario_actualizacion")" == 2 ]] && ok "los datos preexistentes (canario) sobreviven intactos" || mal "la actualización alteró datos preexistentes"
  for u in "$APPDB" "$WORKERDB" "$MONDB"; do
    if [[ "$u" == "$APPDB" ]] ; then
      # la cuenta M2M conserva sus privilegios de siempre (solo se admite ALGO MÁS si el esquema nuevo añade tablas; nunca menos y nunca identidades)
      grants "$u" > "$SNAP/grants-$u.despues.txt"; comm -23 "$SNAP/grants-$u.txt" "$SNAP/grants-$u.despues.txt" | grep -q . && { comm -23 "$SNAP/grants-$u.txt" "$SNAP/grants-$u.despues.txt" >&2; mal "$u perdió privilegios con la actualización"; }
      ok "$u conserva TODOS sus privilegios anteriores"
      grep -qE '[.].?(usuarios|empresas|usuario_empresa|usuario_modulo).? TO ' "$SNAP/grants-$u.despues.txt" && mal "$u ganó acceso a identidades" || ok "$u sin identidades del personal tras la actualización"
    else
      grants "$u" | diff -q - "$SNAP/grants-$u.txt" >/dev/null && ok "$u: privilegios IDÉNTICOS antes y después" || { grants "$u" | diff - "$SNAP/grants-$u.txt" >&2 || true; mal "$u: privilegios alterados por la actualización"; }
    fi
  done
  g_ops=$(sql "SHOW GRANTS FOR '$OPSDB'@'127.0.0.1'")
  grep -qE 'ps_api01_|ps_api11_|ps_api18_|ps_api12_tms_mapping|ps_homolog_provisioning|ALL PRIVILEGES|GRANT OPTION|DELETE' <<< "$g_ops" && mal "la cuenta de Operaciones creada en la actualización tiene privilegios de más" || ok "cuenta de Operaciones (creada en la actualización): sin órdenes, credenciales M2M ni privilegios amplios"
  [[ "$(sql "SELECT COUNT(*) FROM \`$SCHEMA\`.usuarios")" == "$(cat "$SNAP/usuarios-antes.txt")" ]] && ok "la tabla de usuarios no cambió" || mal "la actualización alteró usuarios"
  systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "ambos procesos activos tras la actualización" || mal "un proceso no está activo tras la actualización"
  systemctl is-enabled --quiet pricesmart-sandbox-indicador.service && ok "unidad de reconciliación instalada y habilitada" || mal "unidad de reconciliación ausente"
  [[ "$(sed -n 's/^ESTADO=//p' /var/lib/pricesmart-sandbox-estado/restauracion)" == LIBRE ]] && ok "indicador LIBRE publicado por la actualización" || mal "indicador ausente o no LIBRE"
  [[ "$(stat -c '%a %U' /var/lib/pricesmart-sandbox-instalador)" == "700 root" ]] && ok "directorio privado 0700 root" || mal "directorio privado alterado"
  [[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3101/login)" == 200 ]] && ok "Operaciones sirve /login tras la actualización" || mal "Operaciones no sirve /login"
  [[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:3100/api/integrations/pricesmart/v1/orders)" == 503 ]] && ok "M2M sigue en 503 DISABLED" || mal "el proceso M2M cambió"
  exige_postcheck_limpio "tras la actualización desde #709"
  ;;
*) echo "uso: actualizacion.sh antes|despues" >&2; exit 2 ;;
esac
