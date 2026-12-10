#!/usr/bin/env bash
# PRICESMART API-18G — ACTUALIZACIÓN PUNTUAL del host sobre un VPS ya instalado con el instalador CONGELADO (SHA b0b59eb…): sin reinstalar ni tocar base, configuración, firewall, claves,
# respaldos ni la aplicación compilada, y sin reiniciar la app. SOLO CI (máquinas desechables).
#   actualizar-host.sh antes     → instantánea de lo que NO debe cambiar (tras instalar con el instalador antiguo)
#   actualizar-host.sh negativo  → rechazo de «actualizar-host» con restauración pendiente (sin efectos)
#   actualizar-host.sh despues   → compara con la instantánea y verifica unidades, compuerta, postcheck e idempotencia
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
N=ci1; SCHEMA=sandbox_api02_homolog_$N; SNAP=${SNAP:-/var/tmp/actualizar-host-snap}; ETC=/etc/pricesmart-sandbox
sql() { mariadb --protocol=socket -uroot -N -e "$1"; }
hashes() { find "$@" -type f -print0 2>/dev/null | sort -z | xargs -0 -r sha256sum; }   # solo huellas: nunca el contenido de los secretos
tablas() { sql "SELECT table_name FROM information_schema.tables WHERE table_schema='$SCHEMA' ORDER BY 1" | while read -r t; do printf '%s %s\n' "$t" "$(sql "CHECKSUM TABLE \`$SCHEMA\`.\`$t\`" | awk '{print $2}')"; done; }
mainpid() { systemctl show -p MainPID --value "$1"; }
foto() {   # foto <directorio>
  local d=$1; mkdir -p "$d"; chmod 0700 "$d"
  hashes "$ETC" > "$d/etc.sha"; hashes "$RESPALDOS" > "$d/respaldos.sha"; hashes /etc/nftables.d > "$d/firewall-archivo.sha"
  nft list table inet pricesmart_sandbox > "$d/firewall-cargado.txt" 2>&1 || true
  tablas > "$d/tablas.sha"; sql "SELECT * FROM \`$SCHEMA\`.canario_host ORDER BY id" > "$d/canario.txt"
  cat "$ESTADO/app.sha" > "$d/app.sha"; hashes /opt/pricesmart-sandbox/app/.next/BUILD_ID > "$d/build.sha" 2>/dev/null || true
  { mainpid pricesmart-sandbox; mainpid pricesmart-sandbox-ops; } > "$d/pids.txt"
  sql "SELECT User,Host FROM mysql.user WHERE User LIKE 'pricesmart%' OR User LIKE 'sandbox_api02%' ORDER BY 1,2" > "$d/cuentas.txt"
  for c in pricesmart_instalador pricesmart_restaurador; do sql "SHOW CREATE USER '$c'@'127.0.0.1'" | grep -c 'ACCOUNT LOCK'; done > "$d/bloqueos.txt"
  huella_host > "$d/host.sha"   # lo ÚNICO que «actualizar-host» y «revertir-host» pueden cambiar (se compara aparte, no en «despues»)
}
huella_host() {   # scripts del host, unidades, drop-ins, enlace y habilitación de las unidades del host
  hashes /opt/pricesmart-sandbox/host /etc/systemd/system/pricesmart-sandbox*.service /etc/systemd/system/pricesmart-sandbox*.timer /etc/systemd/system/pricesmart-sandbox*.service.d
  readlink /usr/local/sbin/pricesmart-sandbox || echo sin-enlace
  for u in respaldo.timer monitoreo.timer cuentas.service indicador.service; do printf '%s %s\n' "$u" "$(systemctl is-enabled "pricesmart-sandbox-$u" 2>&1 || true)"; done
}
RESPALDOS=/var/backups/pricesmart-sandbox
case "${1:-}" in
antes)
  paso "instalación ANTERIOR (SHA congelado): sin compuerta de arranque ni orden entre unidades"
  [[ -e /run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas ]] && mal "la instalación antigua ya tenía compuerta" || ok "sin compuerta (instalación antigua)"
  [[ -e /etc/systemd/system/pricesmart-sandbox.service.d/20-arranque-seguro.conf ]] && mal "la instalación antigua ya tenía aserción" || ok "sin aserción de arranque (instalación antigua)"
  systemctl show -p After --value pricesmart-sandbox-indicador.service | tr ' ' '\n' | grep -qx pricesmart-sandbox-cuentas.service && mal "el indicador antiguo ya estaba ordenado" || ok "indicador SIN orden respecto a cuentas (H01 posible en la instalación antigua)"
  sql "CREATE TABLE IF NOT EXISTS \`$SCHEMA\`.canario_host (id INT PRIMARY KEY, valor VARCHAR(80) NOT NULL)"
  sql "REPLACE INTO \`$SCHEMA\`.canario_host VALUES (1,'dato-que-debe-sobrevivir'),(2,'otro-dato')"
  bash "$INST" respaldo > /dev/null 2>&1 || mal "no se pudo crear un respaldo previo"
  foto "$SNAP/antes"; ok "instantánea guardada ($(wc -l < "$SNAP/antes/etc.sha") archivos de configuración, $(wc -l < "$SNAP/antes/respaldos.sha") de respaldos, $(wc -l < "$SNAP/antes/tablas.sha") tablas)"
  ;;
negativo)
  # (El rechazo «desde la copia instalada» solo es posible tras actualizar: la copia instalada ANTIGUA no conoce el comando. Se prueba en «despues».)
  paso "«actualizar-host» se rechaza con una restauración incompleta pendiente"
  touch "$ESTADO/restauracion-en-curso"
  if bash "$INST" actualizar-host 2> "$SNAP/neg2.err"; then rm -f "$ESTADO/restauracion-en-curso"; mal "actualizó con una restauración pendiente"; fi
  rm -f "$ESTADO/restauracion-en-curso"
  grep -q 'restauración incompleta' "$SNAP/neg2.err" && ok "rechazado con restauración pendiente" || mal "motivo inesperado"
  foto "$SNAP/tras-negativos"; diff -r "$SNAP/antes" "$SNAP/tras-negativos" > /dev/null || { diff -r "$SNAP/antes" "$SNAP/tras-negativos" >&2 || true; mal "un rechazo modificó el servidor"; }
  ok "los rechazos no cambiaron nada (config, claves, respaldos, firewall, tablas, procesos)"
  ;;
despues)
  paso "ACTUALIZACIÓN PUNTUAL con la copia NUEVA"
  bash "$INST" actualizar-host 2> "$EV/actualizar-host.log" || { cat "$EV/actualizar-host.log" >&2; mal "actualizar-host falló"; }
  grep -q 'host actualizado' "$EV/actualizar-host.log" && ok "actualizar-host terminó" || mal "sin confirmación"
  foto "$SNAP/despues"
  for f in etc.sha respaldos.sha firewall-archivo.sha firewall-cargado.txt tablas.sha canario.txt app.sha build.sha cuentas.txt bloqueos.txt; do
    cmp -s "$SNAP/antes/$f" "$SNAP/despues/$f" && ok "sin cambios: $f" || { diff "$SNAP/antes/$f" "$SNAP/despues/$f" >&2 || true; mal "CAMBIÓ $f"; }
  done
  cmp -s "$SNAP/antes/pids.txt" "$SNAP/despues/pids.txt" && ok "la app y Operaciones NO se reiniciaron (mismos PID)" || mal "se reiniciaron procesos"
  [[ "$(sed -n 2p "$SNAP/despues/canario.txt")" == $'2\totro-dato' ]] && ok "los datos canario sobreviven" || mal "canario alterado"
  systemd-analyze verify /etc/systemd/system/pricesmart-sandbox-cuentas.service /etc/systemd/system/pricesmart-sandbox-indicador.service > /dev/null 2>&1 && ok "systemd-analyze verify de las unidades nuevas" || mal "verify falló"
  systemctl show -p After --value pricesmart-sandbox-indicador.service | tr ' ' '\n' | grep -qx pricesmart-sandbox-cuentas.service && ok "indicador ordenado DESPUÉS de cuentas" || mal "sin orden"
  grep -qx 'AssertPathExists=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas' <(systemctl cat pricesmart-sandbox) && ok "aserción de arranque instalada" || mal "falta la aserción"
  cmp -s /opt/pricesmart-sandbox/host/instalar.sh "$INST" && ok "los scripts del host instalados son los nuevos" || mal "el host conserva scripts antiguos"
  [[ -f /run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas ]] && grep -qx 'ORIGEN=actualizacion' /run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas && ok "compuerta publicada (ORIGEN=actualizacion)" || mal "sin compuerta"
  bash "$INST" postcheck > "$EV/postcheck-actualizado-host.json" || { cat "$EV/postcheck-actualizado-host.json" >&2; mal "postcheck con fallas tras actualizar"; }
  grep -q '"fallas":0,' "$EV/postcheck-actualizado-host.json" && ok "postcheck: fallas=0 (avisos: $(sed -n 's/.*"avisos":\[\(.*\)\]}/\1/p' "$EV/postcheck-actualizado-host.json"))" || mal "fallas"
  paso "«actualizar-host» se rechaza desde la copia ya instalada (hay que usar la copia NUEVA del repositorio)"
  if bash /opt/pricesmart-sandbox/host/instalar.sh actualizar-host 2> "$SNAP/neg1.err"; then mal "se ejecutó desde la copia instalada"; fi
  grep -q 'copia NUEVA' "$SNAP/neg1.err" && ok "rechazado desde la copia instalada" || { cat "$SNAP/neg1.err" >&2; mal "motivo inesperado"; }
  paso "idempotencia: segunda ejecución sin cambios"
  bash "$INST" actualizar-host 2> "$EV/actualizar-host-2.log" || { cat "$EV/actualizar-host-2.log" >&2; mal "la segunda ejecución falló"; }
  foto "$SNAP/despues2"; diff -r "$SNAP/despues" "$SNAP/despues2" > /dev/null && ok "segunda ejecución idempotente" || { diff -r "$SNAP/despues" "$SNAP/despues2" >&2 || true; mal "la segunda ejecución cambió el servidor"; }
  paso "arranque simulado tras actualizar (la compuerta y las unidades actúan sin ayuda del instalador)"
  systemctl stop pricesmart-sandbox pricesmart-sandbox-ops; rm -f /run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas
  systemctl start --no-block pricesmart-sandbox-indicador.service pricesmart-sandbox-cuentas.service pricesmart-sandbox pricesmart-sandbox-ops
  for _ in $(seq 1 90); do systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && break; sleep 1; done
  systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "la app y Operaciones arrancan tras cuentas e indicador" || mal "no arrancaron"
  exige_postcheck_limpio "tras el arranque simulado del host actualizado"
  [[ "$(cat /opt/pricesmart-sandbox/sandbox/killswitch)" == OFF ]] && grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' "$ETC/runtime.env" && ok "runtime DISABLED y killswitch OFF" || mal "runtime o killswitch cambiaron"
  ;;
foto) foto "${2:?directorio}" ;;   # lo usa revertir-host.sh
huella) huella_host ;;
*) echo "uso: actualizar-host.sh antes|negativo|despues|foto <dir>|huella" >&2; exit 2 ;;
esac
