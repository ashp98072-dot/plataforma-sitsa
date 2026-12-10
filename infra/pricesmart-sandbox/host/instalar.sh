#!/usr/bin/env bash
# PRICESMART — instalador del HOST del sandbox de homologación (Ubuntu 24.04, arm64 o x86-64). Idempotente: se puede volver a ejecutar y reanuda lo pendiente.
#
# Reutiliza SIN duplicar:
#   · scripts/ci/pricesmart-homologation/provision.mjs (API-26): plan (nginx, systemd, MariaDB, plantilla de entorno, monitoreo), init-secrets, apply, finalize, status,
#     verify-exposure. Toda la lógica de esquema, cuentas de mínimo privilegio, marcadores de aprovisionamiento y comprobaciones previas a exponer vive allí.
#   · El arranque real del runtime (src/instrumentation.ts → homologation/boot.ts) y su compuerta: el sandbox queda con PRICESMART_RUNTIME_MODE=DISABLED.
# Este script SOLO añade lo que es del sistema operativo: paquetes fijados y verificados, usuarios y directorios, la instancia MariaDB dedicada, la compilación aislada,
# la instalación de los archivos generados por `plan`, TLS provisional, firewall, respaldos cifrados, exportación, monitoreo y las comprobaciones del host.
#
# Uso (como root):
#   instalar.sh preflight  [opciones]   comprobaciones de solo lectura; FALLA si el servidor ya tiene otro uso (aplicaciones, bases, servicios, configuración)
#   instalar.sh instalar   [opciones]   instala o completa la instalación (idempotente)
#   instalar.sh postcheck               comprobaciones posteriores (salida JSON; código 1 si alguna falla)
#   instalar.sh estado                  fases completadas y estado del aprovisionamiento
#   instalar.sh respaldo                respaldo cifrado con age de la base y de las cargas (exige destinatario configurado)
#   instalar.sh verificar-respaldo <archivo.age> --identidad <clave-age> [--servidor-nuevo]   valida un respaldo SIN restaurar nada
#   instalar.sh restaurar <archivo.age> --identidad <clave-age> [--servidor-nuevo]          valida y restaura base y cargas
#   instalar.sh habilitar-exportacion --clave-ssh "<ssh-ed25519 ...>"   cuenta SSH de SOLO LECTURA (rrsync -ro) para copiar los respaldos fuera del servidor
#   instalar.sh bloquear-admin          vuelve a bloquear la cuenta administrativa de MariaDB (lo hace también una unidad al arrancar) y publica la compuerta de arranque seguro
#   instalar.sh actualizar-host         actualiza SOLO scripts del host y unidades systemd de un sandbox ya instalado (sin tocar base, configuración, claves, firewall, respaldos ni app)
#   instalar.sh revertir-host [<captura>]  restaura scripts y unidades a como estaban ANTES de actualizar-host (captura con manifiesto SHA-256); no restaura el servidor
#   instalar.sh compuerta-vigente       solo lectura: ¿la compuerta de arranque sigue siendo válida (cuentas administrativas bloqueadas, sin sesiones)? La ejecutan la app y Operaciones al arrancar
#   instalar.sh desbloquear-firewall    RECUPERACIÓN: retira la tabla de firewall del sandbox (usar desde la consola si SSH quedó bloqueado)
#   instalar.sh reactivar-firewall      vuelve a cargar el firewall del sandbox
#   instalar.sh dependencias            solo instala y verifica los paquetes del sistema (prueba de dependencias sobre una imagen mínima)
# Opciones de `instalar` (la primera ejecución las guarda en /etc/pricesmart-sandbox/instalador.conf; después se reutilizan y no pueden cambiarse sin reinstalar):
#   --n <id>              identificador del sandbox [a-z0-9]{1,16} (por defecto sbx1)
#   --hostname <dns>      nombre del sandbox para nginx/TLS (por defecto sandbox-pricesmart.invalid: no resoluble a propósito)
#   --allow <cidr,...>    allowlist del proxy (por defecto 127.0.0.1/32: NADIE de fuera, ni siquiera con el puerto abierto)
#   --ssh-desde <cidr>    origen IPv4 permitido para SSH en el firewall del host (obligatorio salvo --ci)
#   --club <ref>          referencia SINTÉTICA del club de origen (por defecto CLUB-SINTETICO-01; el valor real depende de PriceSmart)
#   --fuente <dir>        copia del repositorio a instalar (por defecto, el repositorio que contiene este script)
#   --respaldo-destinatario <age1...>   clave PÚBLICA age para cifrar respaldos (la privada nunca debe estar en este servidor)
#   --swap <MB>           crea un archivo de intercambio si el host no tiene (por defecto 2048 si la RAM es < 8 GB; 0 = no crear)
#   --ci                  laboratorio de CI: los hallazgos del preflight son avisos, no se crea swap y el firewall solo se valida (salvo --firewall-real)
#   --firewall-real       con --ci: carga el firewall de verdad (pruebas en una máquina desechable)
set -Eeuo pipefail
umask 077

DIR_SCRIPT="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
# shellcheck source=versiones.env
. "$DIR_SCRIPT/versiones.env"

ROOT=/opt/pricesmart-sandbox; APP=$ROOT/app; SBX=$ROOT/sandbox; HOSTDIR=$ROOT/host
# CIERRE-02B: proceso de OPERACIONES (mismo artefacto $APP; su usuario, su raíz, su cuenta SQL y su puerto, solo loopback; nunca en nginx).
SBX_OPS=$ROOT/operaciones; U_OPS=pricesmart-ops; G_CODIGO=pricesmart-codigo; OPS_PORT=3101
ETC=/etc/pricesmart-sandbox; ESTADO=/var/lib/pricesmart-sandbox-instalador; BUILD=/var/lib/pricesmart-build
RESPALDOS=/var/backups/pricesmart-sandbox; DATADIR=/var/lib/pricesmart-sandbox-mysql; LOGDB=/var/log/pricesmart-sandbox-mysql
U_APP=pricesmart-sandbox; U_BUILD=pricesmart-build; U_EXPORT=pricesmart-export
ADMIN_DB=pricesmart_instalador; RESTAURADOR_DB=pricesmart_restaurador; APP_PORT=3100; DB_PORT=3306
ACK_APROVISIONAR='CONFIRMO-APROVISIONAR-SANDBOX-HOMOLOGACION-AISLADO'
FIREWALL_NFT=/etc/nftables.d/pricesmart-sandbox.nft
MARCA_CUENTAS="$ESTADO/cuentas-desbloqueadas"; MARCA_RESTAURACION="$ESTADO/restauracion-en-curso"
# CIERRE-02C: intención DURADERA de bloquear las cuentas de la app, el worker y Operaciones (se registra ANTES de tocarlas) e indicador PÚBLICO de restauración (de root; lo lee la app).
MARCA_INTENCION="$ESTADO/cuentas-app-bloqueadas"; ESTADO_PUBLICO=/var/lib/pricesmart-sandbox-estado; INDICADOR="$ESTADO_PUBLICO/restauracion"
# API-18G: COMPUERTA de arranque seguro. Archivo de root en /run (tmpfs: desaparece en cada arranque) que solo existe si, en ESTE arranque, se CONFIRMÓ que las cuentas
# administrativas de MariaDB están bloqueadas y sin sesiones. La app y Operaciones llevan AssertPathExists= sobre él: si el bloqueo falló, systemd se niega a arrancarlas.
ARRANQUE_DIR=/run/pricesmart-sandbox-arranque; ARRANQUE_OK="$ARRANQUE_DIR/cuentas-admin-bloqueadas"
UNIDADES_HOST=(pricesmart-sandbox-respaldo.service pricesmart-sandbox-respaldo.timer pricesmart-sandbox-monitoreo.service pricesmart-sandbox-monitoreo.timer pricesmart-sandbox-cuentas.service pricesmart-sandbox-indicador.service)
# Exclusión mutua: instalación, respaldo, restauración y operaciones administrativas comparten UN cerrojo (flock). En /run: tras un reinicio nunca queda tomado.
CERROJO=/run/lock/pricesmart-sandbox.lock
# Contenido EXACTO de un respaldo (formato 2). Cualquier otro miembro, ruta o tipo de archivo se rechaza.
MIEMBROS_RESPALDO=(db.sql uploads.tar uploads.sha256 isolation.json secretos.env worker.secret monitor.secret instalador.conf manifest.json manifest.hmac SHA256SUMS)

log() { printf '[pricesmart-host] %s\n' "$*" >&2; }
fallar() { printf '[pricesmart-host] ERROR: %s\n' "$*" >&2; exit 1; }
hecho() { [[ -f "$ESTADO/fases/$1.ok" ]]; }
marcar() { install -d -m 0700 "$ESTADO/fases"; date -u +%FT%TZ > "$ESTADO/fases/$1.ok"; }
arq() { case "$(uname -m)" in aarch64|arm64) echo arm64 ;; x86_64|amd64) echo x64 ;; *) echo "no-soportada:$(uname -m)" ;; esac; }
exige_root() { [[ $EUID -eq 0 ]] || fallar "ejecutar como root (sudo)"; }
sql_root() { mariadb --protocol=socket --user=root --batch --skip-column-names "$@"; }
mariadb_activa() { command -v mariadb >/dev/null 2>&1 && systemctl is-active --quiet mariadb 2>/dev/null; }

# ------------------------------------------------------------------------------------------------ cuentas administrativas de MariaDB (bloqueadas salvo durante su uso)
# El instalador (provision.mjs) y el restaurador necesitan una cuenta por TCP con contraseña. Ambas quedan BLOQUEADAS: se desbloquean solo mientras se usan y se
# vuelven a bloquear SIEMPRE, verificando el estado final. Una marca en disco registra el desbloqueo: si el proceso muere de forma abrupta (kill -9, corte de energía),
# la siguiente ejecución de este script, el arranque del sistema (unidad pricesmart-sandbox-cuentas.service) o el monitoreo detectan la marca y vuelven a bloquear.
sesiones_admin() { sql_root -e "SELECT ID FROM information_schema.PROCESSLIST WHERE USER IN ('$ADMIN_DB','$RESTAURADOR_DB') AND COMMAND <> 'Killed'"; }
bloquear_cuentas() {
  local cuenta id
  for cuenta in "$ADMIN_DB" "$RESTAURADOR_DB"; do
    [[ -n "$(sql_root -e "SELECT 1 FROM mysql.global_priv WHERE User='$cuenta' AND Host='127.0.0.1'")" ]] || continue
    sql_root -e "ALTER USER '$cuenta'@'127.0.0.1' ACCOUNT LOCK" || return 1
    sql_root -e "SHOW CREATE USER '$cuenta'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK' || return 1
  done
  # Bloquear la cuenta no cierra las sesiones ya abiertas: una restauración o un aprovisionamiento interrumpidos pueden dejar una sesión privilegiada viva en el
  # servidor (p. ej. una consulta larga cuyo cliente murió). Se cierran todas y se verifica que no quede ninguna.
  for id in $(sesiones_admin); do sql_root -e "KILL CONNECTION $id" 2>/dev/null || true; done
  for _ in $(seq 1 20); do [[ -z "$(sesiones_admin)" ]] && break; sleep 0.5; done
  [[ -z "$(sesiones_admin)" ]] || return 1
  rm -f "$MARCA_CUENTAS"
}
recuperar_cuentas() {
  [[ -f "$MARCA_CUENTAS" ]] || return 0
  log "AVISO: una ejecución anterior terminó con una cuenta administrativa desbloqueada; se vuelve a bloquear"
  mariadb_activa || systemctl start mariadb
  bloquear_cuentas || fallar "no se pudo volver a bloquear la cuenta administrativa de MariaDB: revisar de inmediato"
  # G01: la interrupción retiró la compuerta antes de desbloquear. Con el cerrojo (instalar, estado, actualizar-host) y ya verificadas las cuentas se vuelve a publicar; sin el cerrojo
  # (postcheck) no se publica nada.
  if [[ $TENGO_CERROJO -eq 1 ]]; then publicar_arranque_seguro recuperacion || log "AVISO: la compuerta de arranque no se pudo republicar (ver «pricesmart-sandbox bloquear-admin»)"; fi
}

# ------------------------------------------------------------------------------------------------ API-18G: compuerta de arranque seguro
# Se publica SOLO tras VERIFICAR (no se confía en quien llama) que cada cuenta administrativa existente está bloqueada, que no queda la marca de «desbloqueada» y que no hay
# sesiones administrativas. Con el cerrojo tomado. Un fallo al VERIFICAR retira la compuerta (cierra en falso); no poder obtener el cerrojo NO la toca (no prueba nada).
retirar_arranque_seguro() { rm -f -- "$ARRANQUE_OK"; }
admin_bloqueadas_confirmadas() {   # solo lectura (sin cerrojo): ninguna marca de «desbloqueada», cada cuenta administrativa EXISTENTE confirmada como bloqueada y CERO sesiones administrativas
  local c e b ids
  [[ ! -e "$MARCA_CUENTAS" ]] || { log "marca de cuentas desbloqueadas presente"; return 1; }
  for c in "$ADMIN_DB" "$RESTAURADOR_DB"; do
    e=0; cuenta_existe "$c" || e=$?
    if [[ $e -eq 1 ]]; then continue; elif [[ $e -ne 0 ]]; then log "no se pudo confirmar si existe $c"; return 1; fi
    b=0; cuenta_bloqueada "$c" || b=$?
    [[ $b -eq 0 ]] || { log "$c no está confirmada como bloqueada"; return 1; }
  done
  ids=$(sesiones_admin) || { log "no se pudieron consultar las sesiones administrativas"; return 1; }
  [[ -z "$ids" ]] || { log "hay sesiones administrativas abiertas"; return 1; }
}
publicar_arranque_seguro() {   # publicar_arranque_seguro <unidad|instalador|actualizacion|operacion|recuperacion|manual>; con el cerrojo tomado
  local origen=${1:-manual} tmp
  [[ "$origen" =~ ^(unidad|instalador|actualizacion|operacion|recuperacion|manual)$ ]] || origen=manual
  retirar_arranque_seguro   # primero se retira: mientras se verifica, la compuerta no puede estar abierta
  admin_bloqueadas_confirmadas || { log "compuerta de arranque NO publicada"; return 1; }
  install -d -o root -g root -m 0755 "$ARRANQUE_DIR"
  tmp=$(mktemp "$ARRANQUE_DIR/.tmp.XXXXXX")
  printf 'ORIGEN=%s\nGENERADO=%s\nBOOT_ID=%s\n' "$origen" "$(date -u +%FT%TZ)" "$(cat /proc/sys/kernel/random/boot_id)" > "$tmp"
  chown root:root "$tmp"; chmod 0644 "$tmp"; mv -f -- "$tmp" "$ARRANQUE_OK"
}
# VIGENCIA (G01): la compuerta publicada NO basta. Antes de CADA arranque de la app y de Operaciones (ExecStartPre= de solo lectura, SIN cerrojo: no puede interbloquearse con
# `restaurar`) se exige la compuerta del arranque actual Y se vuelve a verificar el estado EFECTIVO de las cuentas. Una compuerta antigua no autoriza nada si hoy hay una cuenta
# desbloqueada, una marca de «desbloqueada» o una sesión administrativa.
compuerta_vigente() { arranque_seguro_valido || { log "sin compuerta de arranque válida de este arranque"; return 1; }; admin_bloqueadas_confirmadas; }
arranque_seguro_valido() {   # solo lectura: de root, sin enlaces, formato exacto y del arranque ACTUAL (la compuerta de otro arranque no vale)
  [[ -f "$ARRANQUE_OK" && ! -L "$ARRANQUE_OK" && "$(stat -c '%u %a' "$ARRANQUE_OK")" == "0 644" ]] || return 1
  local c nl re; nl=$'\n'; c=$(cat "$ARRANQUE_OK"; printf x); c=${c%x}
  re="^ORIGEN=(unidad|instalador|actualizacion|operacion|recuperacion|manual)${nl}GENERADO=[0-9TZ:-]{20}${nl}BOOT_ID=([0-9a-f-]{36})${nl}\$"
  [[ "$c" =~ $re ]] && [[ "${BASH_REMATCH[2]}" == "$(cat /proc/sys/kernel/random/boot_id)" ]]
}
# Resultado de la ÚLTIMA ejecución de una unidad oneshot en este arranque (no basta con `is-enabled`): 0 = se ejecutó y terminó bien; 1 = falló (o su resultado no es «success»);
# 2 = no se ha ejecutado en este arranque (p. ej. recién instalada, sin reiniciar); 3 = ejecutándose ahora.
estado_oneshot() {
  local u=$1 act="" res="" st="" t=0 k v
  while IFS='=' read -r k v || [[ -n "$k" ]]; do
    case $k in ActiveState) act=$v ;; Result) res=$v ;; ExecMainStatus) st=$v ;; ExecMainExitTimestampMonotonic) t=$v ;; esac
  done < <(systemctl show -p ActiveState -p Result -p ExecMainStatus -p ExecMainExitTimestampMonotonic "$u" 2>/dev/null)
  [[ -n "$act" ]] || return 1
  if [[ "$act" == failed || ( -n "$res" && "$res" != success ) ]]; then return 1; fi
  [[ "$act" == activating ]] && return 3
  if [[ "${t:-0}" =~ ^[0-9]+$ && "$t" -gt 0 && "$st" == 0 && "$res" == success ]]; then return 0; fi
  return 2
}

# ------------------------------------------------------------------------------------------------ CIERRE-02C: indicador de restauración y bloqueo de las cuentas de ejecución
# La app NO puede leer el directorio privado (root 0700, que se MANTIENE). Root publica un indicador POSITIVO en un directorio propio (root:root 0755): `ESTADO=LIBRE|EN_CURSO` y
# `GENERACION=<n>`. La fuente de verdad sigue siendo la marca privada de restauración; el indicador nunca es una entrada de la reconciliación (solo se reutiliza su generación).
# Toda publicación es atómica (archivo temporal + rename) y DURADERA (fsync del archivo y del directorio) y se hace con el cerrojo tomado.
cuentas_runtime() { printf '%s\n' "$SCHEMA" "$WORKER_DB" "$OPS_DB"; }
# SOLO CI: PS_HOST_PUNTO_CORTE=<punto> simula un SIGKILL en ese punto EXACTO de `restaurar` (sin trampas de salida, como un corte real). Inerte si no se define.
punto_corte() { if [[ "${PS_HOST_PUNTO_CORTE:-}" == "$1" ]]; then log "PRUEBA: corte abrupto en «$1»"; kill -9 $$; fi; return 0; }
clave_cuenta() {   # contraseña real de cada cuenta de ejecución (solo para PROBAR que no puede conectarse mientras está bloqueada)
  case "$1" in
    "$SCHEMA") sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env" ;;
    "$WORKER_DB") cat "$ETC/worker.secret" ;;
    "$OPS_DB") sed -n 's/^DB_PASSWORD=//p' "$ETC/operaciones-secretos.env" ;;
  esac
}
sync_ruta() { sync -- "$@"; }
marca_durable() { install -d -m 0700 "$ESTADO"; date -u +%FT%TZ > "$1"; sync_ruta "$1"; sync_ruta "$ESTADO"; }   # el directorio privado conserva 0700
marca_retirar_durable() { rm -f -- "$1"; sync_ruta "$ESTADO"; }
estado_privado_ok() { [[ ! -L "$ESTADO" && "$(stat -c '%a %U' "$ESTADO" 2>/dev/null)" == "700 root" ]]; }
indicador_generacion() { local g=0 l=""; if [[ -f "$INDICADOR" && ! -L "$INDICADOR" ]]; then l=$(sed -n 's/^GENERACION=\([0-9]\{1,12\}\)$/\1/p' "$INDICADOR" | head -n1); [[ -n "$l" ]] && g=$l; fi; echo "$g"; }
indicador_valido() {   # indicador_valido <LIBRE|EN_CURSO|ANY>: dueño, permisos, enlaces y formato EXACTO (las mismas reglas que el lector de la app)
  local want=${1:-ANY} c nl re; nl=$'\n'; re="^ESTADO=(LIBRE|EN_CURSO)${nl}GENERACION=[0-9]{1,12}\$"
  [[ ! -L "$ESTADO_PUBLICO" && ! -L "$INDICADOR" && -f "$INDICADOR" ]] || return 1
  [[ "$(stat -c '%u %a' "$ESTADO_PUBLICO")" == "0 755" && "$(stat -c '%u %a %h' "$INDICADOR")" == "0 644 1" ]] || return 1
  c=$(cat "$INDICADOR"); [[ "$c" =~ $re ]] || return 1
  [[ "$want" == ANY || "$c" == "ESTADO=$want"$'\n'* ]]
}
publicar_indicador() {   # publicar_indicador <LIBRE|EN_CURSO>
  local estado=$1 prev gen now tmp
  [[ "$estado" == LIBRE || "$estado" == EN_CURSO ]] || fallar "estado de indicador inválido"
  [[ ! -L "$ESTADO_PUBLICO" ]] || fallar "el directorio del indicador es un enlace simbólico"
  install -d -o root -g root -m 0755 "$ESTADO_PUBLICO"
  prev=$(indicador_generacion); now=$(date +%s); gen=$(( prev + 1 )); (( gen < now )) && gen=$now
  tmp="$ESTADO_PUBLICO/.nuevo"; rm -f -- "$tmp"
  ( umask 022; printf 'ESTADO=%s\nGENERACION=%s\n' "$estado" "$gen" > "$tmp" ); chown root:root "$tmp"; chmod 0644 "$tmp"
  sync_ruta "$tmp"; mv -f -- "$tmp" "$INDICADOR"; sync_ruta "$ESTADO_PUBLICO"
  indicador_valido "$estado" && [[ "$(indicador_generacion)" == "$gen" ]] || fallar "el indicador publicado no pasa la verificación"
  log "indicador de restauración: $estado (generación $gen)"
}
# F717-01: el estado de una cuenta o de las sesiones tiene TRES valores y el tercero (fallo SQL, respuesta inesperada) NUNCA se lee como «desbloqueada»,
# «ausente» ni «sin sesiones». Códigos: 0 = confirmado sí, 1 = confirmado no, 2 = DESCONOCIDO. Quien decide con ellos trata el 2 como incierto.
cuenta_existe() {   # 0 = existe, 1 = ausente (confirmado por un COUNT exacto), 2 = desconocido
  local out; out=$(sql_root -e "SELECT COUNT(*) FROM mysql.global_priv WHERE User='$1' AND Host='127.0.0.1'") || return 2
  case "$out" in 0) return 1 ;; 1) return 0 ;; *) return 2 ;; esac
}
# F717-01B: la definición debe ser EXACTAMENTE la de la cuenta y el host pedidos y estar COMPLETA. Una sola línea que comience por CREATE USER `<cuenta>`@`127.0.0.1` (backticks exactos), seguida de fin de línea o de un espacio,
# y cuyas cláusulas (tras quitar los literales entre comillas) sean todas conocidas, con las comillas balanceadas y sin terminar en una palabra que exige un complemento (p. ej. «ACCOUNT LO», «IDENTIFIED BY», una cadena sin cerrar).
# Cualquier otra cosa (otra cuenta, otro host, truncada, varias líneas, vacía, comillas distintas) es DESCONOCIDA (2): se mantiene la denegación y no se retiran las marcas.
definicion_usuario_completa() {   # <definición> <cuenta>; 0 = es la definición completa de `cuenta`@`127.0.0.1`
  local out=$1 cab rest sin tok prev="" toks=()
  cab="CREATE USER \`$2\`@\`127.0.0.1\`"
  [[ -n "$out" && "$out" != *$'\n'* && "$out" != *$'\r'* ]] || return 1
  [[ "$out" == "$cab" || "$out" == "$cab "* ]] || return 1
  rest=${out#"$cab"}
  sin=$(sed "s/'[^']*'/Q/g" <<< "$rest")
  [[ "$sin" != *"'"* && "$sin" != *'`'* && "$sin" != *'"'* ]] || return 1
  read -ra toks <<< "$sin"; for tok in "${toks[@]}"; do
    case "$tok" in
      IDENTIFIED|BY|PASSWORD|VIA|USING|OR|REQUIRE|NONE|SSL|X509|CIPHER|ISSUER|SUBJECT|AND|WITH|MAX_*|EXPIRE|NEVER|DEFAULT|INTERVAL|DAY|ACCOUNT|LOCK|UNLOCK|COMMENT|ATTRIBUTE|FAILED_LOGIN_ATTEMPTS|PASSWORD_LOCK_TIME|UNLIMITED|Q|[0-9]*) ;;
      *) { [[ "$prev" == VIA || "$prev" == OR ]] && [[ "$tok" =~ ^[a-z0-9_]+$ ]]; } || return 1 ;;   # nombre de plugin de autenticación (solo tras VIA/OR)
    esac
    prev=$tok
  done
  case "$prev" in IDENTIFIED|BY|VIA|USING|OR|REQUIRE|WITH|ACCOUNT|EXPIRE|PASSWORD|INTERVAL|CIPHER|ISSUER|SUBJECT|AND|COMMENT|ATTRIBUTE) return 1 ;; esac   # termina en una palabra que exige un complemento: truncada
  return 0
}
cuenta_bloqueada() {   # 0 = bloqueada, 1 = desbloqueada (definición EXACTA y completa de esa cuenta SIN ACCOUNT LOCK), 2 = desconocido (fallo o definición que no es, exactamente y completa, la de esa cuenta y host)
  local out; out=$(sql_root -e "SHOW CREATE USER '$1'@'127.0.0.1'") || return 2
  definicion_usuario_completa "$out" "$1" || return 2
  if [[ " $out " == *" ACCOUNT LOCK "* ]]; then return 0; fi
  return 1
}
cuenta_confirmada_desbloqueada() { local e=0 b=0; cuenta_existe "$1" || e=$?; [[ $e -eq 0 ]] || return 1; cuenta_bloqueada "$1" || b=$?; [[ $b -eq 1 ]]; }
cuenta_confirmada_bloqueada() { local e=0 b=0; cuenta_existe "$1" || e=$?; [[ $e -eq 0 ]] || return 1; cuenta_bloqueada "$1" || b=$?; [[ $b -eq 0 ]]; }
bloquear_cuentas_runtime() { local c; for c in $(cuentas_runtime); do cuenta_existe "$c" || return 1; sql_root -e "ALTER USER '$c'@'127.0.0.1' ACCOUNT LOCK" || return 1; cuenta_confirmada_bloqueada "$c" || return 1; done; }
desbloquear_cuentas_runtime() { local c; for c in $(cuentas_runtime); do cuenta_existe "$c" || return 1; sql_root -e "ALTER USER '$c'@'127.0.0.1' ACCOUNT UNLOCK" || return 1; cuenta_confirmada_desbloqueada "$c" || return 1; done; }
sesiones_runtime() {   # imprime los ID (uno por línea). Código 0 = consulta correcta (vacío = CERO sesiones); código 1 = fallo o respuesta inesperada (NO es «sin sesiones»)
  local out id; out=$(sql_root -e "SELECT ID FROM information_schema.PROCESSLIST WHERE USER IN ('$SCHEMA','$WORKER_DB','$OPS_DB') AND COMMAND <> 'Killed'") || return 1
  for id in $out; do [[ "$id" =~ ^[0-9]+$ ]] || return 1; done
  printf '%s
' $out
}
sin_sesiones_runtime() {   # cierra las sesiones que queden (una consulta en curso se revierte; un COMMIT ya iniciado termina atómicamente) y exige CERO CONFIRMADO
  local id ids; ids=$(sesiones_runtime) || return 1
  for id in $ids; do sql_root -e "KILL CONNECTION $id" 2>/dev/null || true; done
  for _ in $(seq 1 "${PS_HOST_ESPERA_SESIONES_S:-30}"); do ids=$(sesiones_runtime) || return 1; [[ -z "$ids" ]] && return 0; sleep 1; done
  ids=$(sesiones_runtime) || return 1; [[ -z "$ids" ]]
}
cuentas_inalcanzables() {   # PRUEBA REAL: cada cuenta intenta conectarse por TCP con su contraseña y debe ser rechazada POR ESTAR BLOQUEADA (no por otro motivo)
  local c err
  for c in $(cuentas_runtime); do
    cuenta_bloqueada "$c" || return 1
    if err=$(MYSQL_PWD="$(clave_cuenta "$c")" mariadb --protocol=tcp --host=127.0.0.1 --port="$DB_PORT" --user="$c" -e 'SELECT 1' 2>&1 >/dev/null); then return 1; fi
    grep -qi 'account is locked' <<< "$err" || return 1
  done
}
reconciliar_indicador() {   # con el cerrojo tomado. NUNCA publica LIBRE con una restauración incompleta ni con un estado inconsistente.
  local motivo="" c locked=0
  estado_privado_ok || motivo+="directorio-privado "
  mariadb_activa || motivo+="mariadb-inactiva "
  if [[ -z "$motivo" ]]; then
    if [[ -e "$MARCA_RESTAURACION" ]]; then
      publicar_indicador EN_CURSO
      systemctl stop pricesmart-sandbox pricesmart-sandbox-ops 2>/dev/null || true   # restauración incompleta: ningún proceso debe seguir escribiendo
      [[ -e "$MARCA_INTENCION" ]] && { bloquear_cuentas_runtime || fallar "restauración incompleta: no se pudieron bloquear las cuentas de ejecución"; }
      log "restauración incompleta pendiente: indicador EN_CURSO; repetir «restaurar»"; return 0
    fi
    # F717-01: cada cuenta debe estar CONFIRMADA (existente y con estado de bloqueo leído). Ausente o desconocida = incierto: no se retira la intención ni se publica LIBRE.
    local e b
    for c in $(cuentas_runtime); do
      e=0; cuenta_existe "$c" || e=$?
      if [[ $e -eq 1 ]]; then motivo+="cuenta-ausente:$c "; continue; elif [[ $e -ne 0 ]]; then motivo+="cuenta-desconocida:$c "; continue; fi
      b=0; cuenta_bloqueada "$c" || b=$?
      if [[ $b -eq 0 ]]; then locked=1; elif [[ $b -ne 1 ]]; then motivo+="bloqueo-desconocido:$c "; fi
    done
    [[ -e "$MARCA_INTENCION" ]] && { [[ -n "$motivo" ]] || { [[ $locked -eq 0 ]] && marca_retirar_durable "$MARCA_INTENCION" || motivo+="intención-con-cuentas-bloqueadas "; }; }   # intención sin restauración: nunca se llegó a bloquear
    [[ -z "$motivo" && $locked -eq 1 ]] && motivo+="cuentas-bloqueadas-sin-restauración "
  fi
  if [[ -n "$motivo" ]]; then indicador_valido EN_CURSO || publicar_indicador EN_CURSO || true; fallar "estado inconsistente ($motivo): indicador EN_CURSO, no se publica LIBRE"; fi
  publicar_indicador LIBRE
}
indicador_coherente() {   # solo lectura (postcheck y monitoreo)
  indicador_valido ANY || return 1
  estado_privado_ok || return 1
  if [[ -e "$MARCA_RESTAURACION" ]]; then indicador_valido EN_CURSO; return; fi
  [[ ! -e "$MARCA_INTENCION" ]] && indicador_valido LIBRE || return 1
  local c; for c in $(cuentas_runtime); do cuenta_confirmada_desbloqueada "$c" || return 1; done
}
durabilidad_mariadb() {   # configuración EFECTIVA del servidor: commit duradero y, si hay binlog, sync_binlog=1
  local f dw lb sb fm; read -r f dw lb sb fm <<< "$(sql_root -e 'SELECT @@innodb_flush_log_at_trx_commit, @@innodb_doublewrite, @@log_bin, @@sync_binlog, @@innodb_flush_method')"
  printf 'durabilidad: innodb_flush_log_at_trx_commit=%s innodb_doublewrite=%s log_bin=%s sync_binlog=%s innodb_flush_method=%s\n' "$f" "$dw" "$lb" "$sb" "$fm" >&2
  [[ "$f" == 1 ]] || return 1; [[ "$dw" == 1 || "$dw" == ON || "$dw" == fast ]] || return 1
  if [[ "$lb" == 1 ]]; then [[ "$sb" == 1 ]] || return 1; fi
}
LIMPIAR=(); REANUDAR_APP=0; TENGO_CERROJO=0
al_salir() {   # trampa EXIT: nunca deja una cuenta desbloqueada, ni temporales con datos descifrados, ni la app detenida por un respaldo, aunque el script termine por error o señal
  local rc=$?
  # Solo el proceso que TIENE el cerrojo actúa sobre las cuentas: un comando rechazado por estar otra operación en curso no debe bloquear la cuenta que esa
  # operación usa legítimamente (defecto encontrado por la prueba de concurrencia del CI).
  if [[ $TENGO_CERROJO -eq 1 && -f "$MARCA_CUENTAS" ]] && mariadb_activa; then bloquear_cuentas || log "ERROR CRÍTICO: la cuenta administrativa podría haber quedado desbloqueada"; fi
  local t; for t in "${LIMPIAR[@]}"; do [[ -n "$t" && "$t" != / ]] && rm -rf -- "$t"; done
  if [[ $REANUDAR_APP -eq 1 ]]; then systemctl start pricesmart-sandbox || true; fi
  exit "$rc"
}
trap al_salir EXIT
trap 'exit 130' INT TERM HUP
con_cuenta_desbloqueada() {   # con_cuenta_desbloqueada <cuenta> <comando...>
  local cuenta=$1; shift
  # G01: la compuerta se RETIRA ANTES de desbloquear (una interrupción abrupta, que no ejecuta la trampa, la deja retirada) y se REPUBLICA solo tras bloquear y VERIFICAR.
  # No toma el cerrojo (ya lo tiene el proceso): sin adquisiciones anidadas.
  retirar_arranque_seguro
  install -d -m 0700 "$ESTADO"; : > "$MARCA_CUENTAS"
  sql_root -e "ALTER USER '$cuenta'@'127.0.0.1' ACCOUNT UNLOCK"
  local rc=0; "$@" || rc=$?
  bloquear_cuentas || fallar "la cuenta $cuenta NO quedó bloqueada tras su uso: revisar de inmediato"
  publicar_arranque_seguro operacion || log "AVISO: la compuerta de arranque no se pudo republicar tras usar $cuenta: la app no podrá arrancar hasta «pricesmart-sandbox bloquear-admin»"
  return "$rc"
}
con_admin_desbloqueada() { con_cuenta_desbloqueada "$ADMIN_DB" "$@"; }

# Toma el cerrojo para TODO el proceso (descriptor 9, heredado por sus hijos: si el script muere, un hijo vivo lo sigue reteniendo hasta terminar). Sin espera:
# si otra operación está en curso, se detiene con un mensaje claro y no toca nada. PS_HOST_ESPERA_CERROJO=<s> permite esperar (p. ej. temporizadores).
tomar_cerrojo() {
  install -d -m 0755 /run/lock
  exec 9>>"$CERROJO"
  local espera=${PS_HOST_ESPERA_CERROJO:-0}; [[ "$espera" =~ ^[0-9]{1,4}$ ]] || espera=0
  flock -w "$espera" 9 || fallar "otra operación del sandbox está en curso ($(cat "$CERROJO.info" 2>/dev/null || echo desconocida)); no se hizo nada"
  TENGO_CERROJO=1
  printf 'pid %s · %s · desde %s\n' "$$" "$1" "$(date -u +%FT%TZ)" > "$CERROJO.info"
}
# ¿Hay una operación en curso? (para comandos de solo lectura, que NO toman el cerrojo: postcheck, verificar-respaldo, monitoreo).
operacion_en_curso() { [[ -e "$CERROJO" ]] && ! flock -n "$CERROJO" true; }

# ------------------------------------------------------------------------------------------------ configuración persistente
N=""; HOSTNAME_SBX=""; ALLOW=""; SSH_DESDE=""; CLUB=""; FUENTE=""; DESTINATARIO=""; SWAP_MB=""; CI=0; FIREWALL_REAL=0
leer_opciones() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --n) N="$2"; shift 2 ;; --hostname) HOSTNAME_SBX="$2"; shift 2 ;; --allow) ALLOW="$2"; shift 2 ;; --ssh-desde) SSH_DESDE="$2"; shift 2 ;;
      --club) CLUB="$2"; shift 2 ;; --fuente) FUENTE="$2"; shift 2 ;; --respaldo-destinatario) DESTINATARIO="$2"; shift 2 ;; --swap) SWAP_MB="$2"; shift 2 ;;
      --ci) CI=1; shift ;; --firewall-real) FIREWALL_REAL=1; shift ;; *) fallar "opción desconocida: $1" ;;
    esac
  done
}
cargar_config() {
  local f="$ETC/instalador.conf"
  if [[ -f "$f" ]]; then
    local gN gH gA gS gC gCI gFR
    gN=$(sed -n 's/^N=//p' "$f"); gH=$(sed -n 's/^HOSTNAME_SBX=//p' "$f"); gA=$(sed -n 's/^ALLOW=//p' "$f"); gS=$(sed -n 's/^SSH_DESDE=//p' "$f"); gC=$(sed -n 's/^CLUB=//p' "$f")
    gCI=$(sed -n 's/^CI=//p' "$f"); gFR=$(sed -n 's/^FIREWALL_REAL=//p' "$f")
    for par in "N:$gN" "HOSTNAME_SBX:$gH" "ALLOW:$gA" "SSH_DESDE:$gS" "CLUB:$gC"; do
      local k=${par%%:*} v=${par#*:}; local actual=${!k}
      [[ -z "$actual" || "$actual" == "$v" ]] || fallar "$k ya instalado como «$v»; no se cambia en una reinstalación (ver procedimiento)"
      printf -v "$k" '%s' "$v"
    done
    [[ "$gCI" == "1" ]] && CI=1
    [[ "$gFR" == "1" ]] && FIREWALL_REAL=1
  fi
  N=${N:-sbx1}; HOSTNAME_SBX=${HOSTNAME_SBX:-sandbox-pricesmart.invalid}; ALLOW=${ALLOW:-127.0.0.1/32}; CLUB=${CLUB:-CLUB-SINTETICO-01}
  FUENTE=${FUENTE:-$(cd "$DIR_SCRIPT/../../.." && pwd)}
  FUENTE=$(readlink -f "$FUENTE")
  [[ "$N" =~ ^[a-z0-9]{1,16}$ ]] || fallar "--n inválido"
  [[ "$HOSTNAME_SBX" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ ]] || fallar "--hostname inválido"
  [[ "$ALLOW" =~ ^[0-9a-fA-F:./,]+$ ]] || fallar "--allow inválido"
  [[ "$CLUB" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$ ]] || fallar "--club inválido"
  if [[ $CI -eq 0 || $FIREWALL_REAL -eq 1 ]]; then [[ "$SSH_DESDE" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || fallar "--ssh-desde <cidr IPv4> es obligatorio (origen permitido para SSH)"; fi
  SCHEMA="sandbox_api02_homolog_$N"; SANDBOX_ID="homolog-$N"; WORKER_DB="sandbox_api02_homolog_w$N"; OPS_DB="sandbox_api02_homolog_o$N"
}
guardar_config() {
  install -d -m 0750 "$ETC"
  [[ -f "$ETC/instalador.conf" ]] && return 0
  printf 'N=%s\nHOSTNAME_SBX=%s\nALLOW=%s\nSSH_DESDE=%s\nCLUB=%s\nCI=%s\nFIREWALL_REAL=%s\n' "$N" "$HOSTNAME_SBX" "$ALLOW" "$SSH_DESDE" "$CLUB" "$CI" "$FIREWALL_REAL" > "$ETC/instalador.conf"
  chmod 0600 "$ETC/instalador.conf"
}

# ------------------------------------------------------------------------------------------------ preflight (solo lectura)
# Sockets TCP en escucha como «direccion:puerto» (con ss si existe; si no, /proc/net/tcp*: la imagen mínima puede no traer iproute2 antes de instalar).
puertos_escucha() {
  if command -v ss >/dev/null 2>&1; then ss -ltnH | awk '{print $4}'; return; fi
  # Conversión hexadecimal sin strtonum (Ubuntu usa mawk, no gawk).
  local hx='function h(s,  i,v){v=0;s=toupper(s);for(i=1;i<=length(s);i++)v=v*16+index("0123456789ABCDEF",substr(s,i,1))-1;return v}'
  awk "$hx"' NR>1 && $4=="0A" { split($2,a,":"); printf "%d.%d.%d.%d:%d\n", h(substr(a[1],7,2)), h(substr(a[1],5,2)), h(substr(a[1],3,2)), h(substr(a[1],1,2)), h(a[2]) }' /proc/net/tcp 2>/dev/null || true
  awk "$hx"' NR>1 && $4=="0A" { split($2,a,":"); printf "[v6]:%d\n", h(a[2]) }' /proc/net/tcp6 2>/dev/null || true
}
propio() { [[ -f "$ETC/instalador.conf" ]]; }   # el host ya tiene ESTA instalación (reejecución)
no_empaquetado() { ! dpkg -S "$1" >/dev/null 2>&1; }   # archivo que ningún paquete instaló (configuración agregada a mano o por otra aplicación)

# Lista de indicios de que el servidor YA tiene otro uso. El instalador cambia servicios globales (nginx, MariaDB, firewall): en un servidor compartido no se instala.
hallazgos_servidor() {
  local h=() p f
  for f in /home/*/domains /usr/local/lsws /etc/hostinger /var/lib/mysql/u[0-9]*_* /etc/cpanel /usr/local/cpanel /etc/plesk /usr/local/psa /opt/bitnami; do [[ -e $f ]] && h+=("hosting o panel: $f"); done
  for p in apache2 lighttpd caddy httpd postgresql mysql-server mongodb-org redis-server docker-ce docker.io containerd podman php-fpm tomcat9 nodejs; do
    dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' && h+=("paquete de servicio instalado: $p")
  done
  dpkg-query -W -f='${binary:Package} ${Status}\n' 'php*-fpm' 'postgresql-*' 2>/dev/null | grep -q 'install ok installed' && h+=("paquetes php-fpm o postgresql instalados")
  local permitidos='^(0\.0\.0\.0|\[::\]|\*|\[v6\]):22$|^127\.0\.0\.5[34](%lo)?:53$|^\[::1\]:'
  propio && permitidos+='|^127\.0\.0\.1:('"$DB_PORT"'|'"$APP_PORT"')$|^(0\.0\.0\.0|\[::\]|\*|\[v6\]):(80|443)$'
  while read -r p; do [[ -z "$p" || "$p" =~ $permitidos ]] || h+=("puerto en escucha: $p"); done < <(puertos_escucha | sort -u)
  if [[ -d /etc/nginx ]]; then
    for f in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*; do
      [[ -e "$f" ]] || continue
      case "$(basename "$f")" in default|pricesmart-sandbox.conf) continue ;; esac
      h+=("sitio o configuración de nginx existente: $f")
    done
  fi
  if [[ -d /var/www ]]; then for f in /var/www/*; do [[ -e "$f" && "$f" != /var/www/html ]] && h+=("contenido web existente: $f"); done; fi
  if [[ -d /var/www/html ]] && find /var/www/html -mindepth 1 ! -name 'index.nginx-debian.html' ! -name 'index.html' -print -quit | grep -q .; then h+=("contenido web existente en /var/www/html"); fi
  if [[ -d /var/lib/mysql && -n "$(find /var/lib/mysql -mindepth 1 -maxdepth 1 -type d ! -name mysql ! -name performance_schema ! -name sys ! -name '#*' 2>/dev/null)" ]]; then h+=("bases de datos existentes en /var/lib/mysql"); fi
  for f in /etc/mysql/conf.d/* /etc/mysql/mariadb.conf.d/*; do
    [[ -f "$f" ]] || continue; [[ "$(basename "$f")" == 90-pricesmart-sandbox.cnf ]] && continue
    no_empaquetado "$f" && h+=("configuración de MariaDB/MySQL agregada: $f")
  done
  for f in /etc/systemd/system/*.service; do
    [[ -f "$f" && ! -L "$f" ]] || continue
    case "$(basename "$f")" in pricesmart-sandbox*.service|snap.*) continue ;; esac
    no_empaquetado "$f" && h+=("servicio systemd propio de otra aplicación: $f")
  done
  for f in /etc/cron.d/*; do [[ -f "$f" ]] && no_empaquetado "$f" && h+=("tarea cron agregada: $f"); done
  if pgrep -x node >/dev/null 2>&1 &&! systemctl is-active --quiet pricesmart-sandbox 2>/dev/null; then h+=("procesos node en ejecución"); fi
  printf '%s\n' "${h[@]}"
}

preflight() {
  local ok=1
  . /etc/os-release 2>/dev/null || true
  [[ "${ID:-}" == ubuntu && "${VERSION_CODENAME:-}" == "$PS_HOST_UBUNTU_CODENAME" ]] || { log "FALLA: se requiere Ubuntu 24.04 ($PS_HOST_UBUNTU_CODENAME); encontrado ${PRETTY_NAME:-desconocido}"; ok=0; }
  [[ "$(arq)" == arm64 || "$(arq)" == x64 ]] || { log "FALLA: arquitectura $(arq)"; ok=0; }
  [[ -d /run/systemd/system ]] || { log "FALLA: systemd no es el sistema de inicio"; ok=0; }
  local mem_mb disco_mb cpus
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo); cpus=$(nproc); disco_mb=$(df -Pm / | awk 'NR==2 {print $4}')
  (( mem_mb >= 3500 )) || { log "FALLA: memoria ${mem_mb} MB (< 3500)"; ok=0; }
  (( disco_mb >= 15000 )) || { log "FALLA: disco libre ${disco_mb} MB (< 15000)"; ok=0; }
  local hallazgos; hallazgos=$(hallazgos_servidor)
  if [[ -n "$hallazgos" ]]; then
    if [[ $CI -eq 1 ]]; then log "AVISO (CI, máquina desechable): el servidor tiene otros usos; en un servidor real esto FALLA:"; while read -r l; do log "  · $l"; done <<< "$hallazgos"
    else log "FALLA: el servidor ya tiene otro uso; el sandbox exige una máquina DEDICADA (no se reemplazan servicios globales):"; while read -r l; do log "  · $l"; done <<< "$hallazgos"; ok=0; fi
  fi
  if (( mem_mb < 8000 )) && [[ -z "$(swapon --noheadings 2>/dev/null || true)" ]]; then log "AVISO: sin swap: se recomienda --swap 2048 (la compilación de Next.js usa >2 GB en picos)"; fi
  log "host: $(arq), ${cpus} CPU ($(lscpu 2>/dev/null | sed -n 's/^Model name: *//p' | head -n1)), ${mem_mb} MB RAM, ${disco_mb} MB libres, ${PRETTY_NAME:-?}"
  [[ $ok -eq 1 ]] || fallar "preflight con fallas: no se instala nada"
  log "preflight correcto"
}

# ------------------------------------------------------------------------------------------------ fases de instalación
fase_swap() {
  [[ $CI -eq 1 ]] && return 0
  local mem_mb; mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  local mb=${SWAP_MB:-$(( mem_mb < 8000 ? 2048 : 0 ))}
  [[ "$mb" =~ ^[0-9]+$ ]] || fallar "--swap inválido"
  (( mb > 0 )) || return 0
  [[ -n "$(swapon --noheadings 2>/dev/null)" ]] && return 0
  log "creando /swap-pricesmart (${mb} MB)"
  fallocate -l "${mb}M" /swap-pricesmart; chmod 0600 /swap-pricesmart; mkswap /swap-pricesmart >/dev/null; swapon /swap-pricesmart
  grep -q '^/swap-pricesmart ' /etc/fstab || echo '/swap-pricesmart none swap sw 0 0' >> /etc/fstab
}

# Herramientas que usa este script (además de las de coreutils). `dependencias` las verifica tras instalar los paquetes, incluso en una imagen mínima.
HERRAMIENTAS=(flock curl gpg nginx nft age openssl xz rsync rrsync ss lscpu runuser useradd groupadd systemd-run systemctl fallocate mkswap swapon git tar sha256sum awk sed find pgrep dpkg python3 ssh-keygen mariadb mariadb-dump mariadb-install-db node npm)

fase_paquetes() {
  hecho paquetes && return 0
  log "paquetes del sistema"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  # Lista completa desde una imagen mínima: no se da por supuesta ninguna herramienta preinstalada.
  apt-get install -y -q --no-install-recommends ca-certificates curl gnupg nginx nftables age openssl xz-utils rsync python3 iproute2 procps util-linux passwd \
    git time openssh-client >/dev/null
  # MariaDB EXACTA desde el repositorio oficial archivado de la versión, con la huella de la clave fijada.
  local tmp; tmp=$(mktemp -d)
  curl -fsSL https://mariadb.org/mariadb_release_signing_key.pgp -o "$tmp/mariadb.asc"
  gpg --show-keys --with-colons "$tmp/mariadb.asc" | awk -F: '$1=="fpr"{print $10}' | grep -qx "$PS_HOST_MARIADB_KEY_FPR" || fallar "la huella de la clave de MariaDB no coincide"
  install -d -m 0755 /etc/apt/keyrings; install -m 0644 "$tmp/mariadb.asc" /etc/apt/keyrings/mariadb.asc
  local deb_arch; deb_arch=$(dpkg --print-architecture)
  echo "deb [arch=$deb_arch signed-by=/etc/apt/keyrings/mariadb.asc] https://archive.mariadb.org/mariadb-${PS_HOST_MARIADB_VERSION}/repo/ubuntu ${PS_HOST_UBUNTU_CODENAME} main" > /etc/apt/sources.list.d/mariadb-pricesmart.list
  apt-get update -q
  local v; v=$(apt-cache madison mariadb-server | awk '{print $3}' | grep -F "1:${PS_HOST_MARIADB_VERSION}" | head -n1)
  [[ -n "$v" ]] || fallar "MariaDB ${PS_HOST_MARIADB_VERSION} no disponible para $deb_arch en el repositorio oficial"
  apt-get install -y -q --no-install-recommends "mariadb-server=$v" "mariadb-client=$v" "mariadb-server-core=$v" "mariadb-client-core=$v" >/dev/null
  apt-mark hold mariadb-server mariadb-client mariadb-server-core mariadb-client-core >/dev/null
  /usr/sbin/mariadbd --version | grep -q " Ver ${PS_HOST_MARIADB_VERSION}-MariaDB" || fallar "versión de mariadbd inesperada"
  # Node.js oficial verificado por SHA-256 fijado.
  local a sha nombre; a=$(arq); [[ $a == arm64 ]] && sha=$PS_HOST_NODE_SHA256_ARM64 || sha=$PS_HOST_NODE_SHA256_X64
  nombre="node-${PS_HOST_NODE_VERSION}-linux-${a}"
  if [[ ! -x "/opt/$nombre/bin/node" ]]; then
    curl -fsSL "https://nodejs.org/dist/${PS_HOST_NODE_VERSION}/${nombre}.tar.xz" -o "$tmp/node.tar.xz"
    echo "$sha  $tmp/node.tar.xz" | sha256sum -c --quiet - || fallar "SHA-256 de Node.js no coincide"
    tar -xJf "$tmp/node.tar.xz" -C /opt; chown -R root:root "/opt/$nombre"; chmod -R go-w "/opt/$nombre"
  fi
  for b in node npm npx; do ln -sfn "/opt/$nombre/bin/$b" "/usr/bin/$b"; done
  [[ "$(/usr/bin/node --version)" == "$PS_HOST_NODE_VERSION" ]] || fallar "versión de Node inesperada"
  rm -rf "$tmp"
  marcar paquetes
}
verificar_herramientas() {
  local faltan=() h; for h in "${HERRAMIENTAS[@]}"; do command -v "$h" >/dev/null 2>&1 || faltan+=("$h"); done
  [[ ${#faltan[@]} -eq 0 ]] || fallar "faltan herramientas tras instalar los paquetes: ${faltan[*]}"
  log "herramientas verificadas: ${#HERRAMIENTAS[@]}"
}

fase_usuarios() {
  log "usuarios y directorios"
  getent group "$U_APP" >/dev/null || groupadd --system "$U_APP"
  id "$U_APP" >/dev/null 2>&1 || useradd --system --gid "$U_APP" --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "$U_APP"
  id "$U_BUILD" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$BUILD" --create-home --shell /usr/sbin/nologin "$U_BUILD"
  getent group "$U_EXPORT" >/dev/null || groupadd --system "$U_EXPORT"
  # CIERRE-02B: usuario propio del proceso de Operaciones y grupo SOLO de lectura del código (ambos procesos leen $APP; ninguno lee la raíz del otro).
  getent group "$U_OPS" >/dev/null || groupadd --system "$U_OPS"
  id "$U_OPS" >/dev/null 2>&1 || useradd --system --gid "$U_OPS" --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "$U_OPS"
  getent group "$G_CODIGO" >/dev/null || groupadd --system "$G_CODIGO"
  usermod -aG "$G_CODIGO" "$U_APP"; usermod -aG "$G_CODIGO" "$U_OPS"
  id -nG "$U_OPS" | tr ' ' '\n' | grep -qx "$U_APP" && fallar "el usuario de Operaciones no puede pertenecer al grupo de la aplicación M2M"
  install -d -o root -g "$G_CODIGO" -m 0750 "$ROOT" "$APP"
  install -d -o root -g "$U_APP" -m 0750 "$SBX"
  install -d -o root -g "$U_OPS" -m 0750 "$SBX_OPS"; install -d -o "$U_OPS" -g "$U_OPS" -m 0700 "$SBX_OPS/uploads"
  install -d -o root -g root -m 0755 "$HOSTDIR"
  install -d -o "$U_APP" -g "$U_APP" -m 0700 "$SBX/uploads"
  install -d -o root -g root -m 0750 "$ETC"; install -d -o root -g root -m 0700 "$ETC/tls" "$ESTADO"
  install -d -o root -g "$U_EXPORT" -m 0750 "$RESPALDOS"
  install -d -o "$U_BUILD" -g "$U_BUILD" -m 0700 "$BUILD"
  rsync -a --delete "$DIR_SCRIPT/" "$HOSTDIR/"; chown -R root:root "$HOSTDIR"; chmod -R go-w "$HOSTDIR"; chmod 0755 "$HOSTDIR/instalar.sh"
  ln -sfn "$HOSTDIR/instalar.sh" /usr/local/sbin/pricesmart-sandbox
  # Clave de PROCEDENCIA de los respaldos (HMAC): prueba que un respaldo lo generó este servidor. Debe guardarse fuera, junto a la clave privada age.
  [[ -s "$ETC/respaldo-procedencia.key" ]] || { openssl rand -hex 32 > "$ETC/respaldo-procedencia.key"; chmod 0600 "$ETC/respaldo-procedencia.key"; }
}

fase_mariadb() {
  log "MariaDB dedicada (solo loopback)"
  install -d -o mysql -g mysql -m 0750 "$LOGDB"
  # secure-file-priv apunta a un directorio VACÍO de root (MariaDB no admite «NULL»): ninguna cuenta tiene FILE y mysql no puede escribir ahí.
  install -d -o root -g mysql -m 0750 "$DATADIR-archivos"
  local plan cambio=0; plan=$(generar_plan)
  cmp -s "$plan/mariadb-pricesmart-sandbox.cnf" /etc/mysql/mariadb.conf.d/90-pricesmart-sandbox.cnf || cambio=1
  install -m 0644 "$plan/mariadb-pricesmart-sandbox.cnf" /etc/mysql/mariadb.conf.d/90-pricesmart-sandbox.cnf
  if [[ ! -d "$DATADIR/mysql" ]]; then
    systemctl stop mariadb 2>/dev/null || true
    install -d -o mysql -g mysql -m 0700 "$DATADIR"
    mariadb-install-db --user=mysql --datadir="$DATADIR" --auth-root-authentication-method=socket --skip-test-db >/dev/null
    # Identidad de ESTA instancia de datos (MariaDB no tiene server_uuid): nace con el directorio de datos; si se recrea, cambia.
    install -d -m 0700 "$ESTADO"; cat /proc/sys/kernel/random/uuid > "$ESTADO/instancia-db.id"
  fi
  [[ -s "$ESTADO/instancia-db.id" ]] || { install -d -m 0700 "$ESTADO"; cat /proc/sys/kernel/random/uuid > "$ESTADO/instancia-db.id"; }
  systemctl enable mariadb >/dev/null
  if [[ $cambio -eq 1 ]] || ! systemctl is-active --quiet mariadb; then systemctl restart mariadb; fi
  [[ "$(sql_root -e 'SELECT @@datadir')" == "$DATADIR/" ]] || fallar "MariaDB no usa el directorio de datos dedicado"
  recuperar_cuentas
  # Cuenta ADMINISTRATIVA del aprovisionamiento (solo 127.0.0.1): la exige provision.mjs. Nace y queda BLOQUEADA.
  if [[ ! -s "$ETC/instalador-admin.secret" ]]; then openssl rand -hex 32 > "$ETC/instalador-admin.secret"; chmod 0600 "$ETC/instalador-admin.secret"; fi
  local pw; pw=$(cat "$ETC/instalador-admin.secret")
  sql_root -e "CREATE USER IF NOT EXISTS '$ADMIN_DB'@'127.0.0.1' IDENTIFIED BY '$pw' ACCOUNT LOCK; ALTER USER '$ADMIN_DB'@'127.0.0.1' IDENTIFIED BY '$pw' ACCOUNT LOCK; GRANT ALL PRIVILEGES ON *.* TO '$ADMIN_DB'@'127.0.0.1' WITH GRANT OPTION;"
  # Cuenta de RESTAURACIÓN: solo el esquema del sandbox (sin GRANT OPTION ni privilegios globales) + SET USER (conservar el DEFINER de los disparadores). Bloqueada.
  if [[ ! -s "$ETC/restaurador.secret" ]]; then openssl rand -hex 32 > "$ETC/restaurador.secret"; chmod 0600 "$ETC/restaurador.secret"; fi
  pw=$(cat "$ETC/restaurador.secret")
  sql_root -e "CREATE USER IF NOT EXISTS '$RESTAURADOR_DB'@'127.0.0.1' IDENTIFIED BY '$pw' ACCOUNT LOCK; ALTER USER '$RESTAURADOR_DB'@'127.0.0.1' IDENTIFIED BY '$pw' ACCOUNT LOCK;
    GRANT ALL PRIVILEGES ON \`$SCHEMA\`.* TO '$RESTAURADOR_DB'@'127.0.0.1'; GRANT SET USER ON *.* TO '$RESTAURADOR_DB'@'127.0.0.1';"
  bloquear_cuentas || fallar "no se pudieron bloquear las cuentas administrativas"
}

# Archivos de `provision.mjs plan` (regenerados en cada ejecución, deterministas) en $ETC/plan.
generar_plan() {
  local tmp; tmp=$(mktemp -d); rmdir "$tmp"
  ( cd "$FUENTE" && env -i PATH=/usr/bin:/bin HOME=/nonexistent /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs plan --n "$N" --out "$tmp" --hostname "$HOSTNAME_SBX" \
      --cert "$ETC/tls/fullchain.pem" --key "$ETC/tls/privkey.pem" --allow "$ALLOW" --app-port "$APP_PORT" --db-port "$DB_PORT" ) >/dev/null
  install -d -m 0750 "$ETC/plan"; rsync -a --delete "$tmp/" "$ETC/plan/"; rm -rf "$tmp"; chmod 0640 "$ETC/plan"/*
  echo "$ETC/plan"
}

fase_app() {
  local sha=""; sha=$(git -c safe.directory="*" -C "$FUENTE" rev-parse HEAD 2>/dev/null || echo "sin-git")
  if [[ -f "$ESTADO/app.sha" && "$(cat "$ESTADO/app.sha")" == "$sha" && "$sha" != "sin-git" && -f "$APP/.next/BUILD_ID" ]]; then log "aplicación ya compilada para $sha"; return 0; fi
  log "compilación aislada de la aplicación ($sha) como $U_BUILD"
  rm -rf "$BUILD/src"; install -d -o "$U_BUILD" -g "$U_BUILD" -m 0700 "$BUILD/src"
  if [[ "$sha" != "sin-git" ]]; then git -c safe.directory="*" -C "$FUENTE" archive --format=tar HEAD | runuser -u "$U_BUILD" -- tar -xf - -C "$BUILD/src"
  else rsync -a --exclude node_modules --exclude .git --exclude .next --exclude '.env*' "$FUENTE/" "$BUILD/src/"; chown -R "$U_BUILD:$U_BUILD" "$BUILD/src"; fi
  find "$BUILD/src" -maxdepth 1 -name '.env*' ! -name '.env.example' -delete
  # Entorno LIMPIO: ninguna variable de base, sandbox o producción llega a la compilación. Límite de recursos opcional (CI: emula 1 OCPU / 6 GB).
  local limite=(); [[ -n "${PS_HOST_BUILD_LIMITS:-}" ]] && read -r -a limite <<< "$PS_HOST_BUILD_LIMITS"
  # Heap de V8 para la compilación: con el valor por omisión (~2 GB en un host de 6 GB) la verificación de tipos de Next.js se queda sin memoria (medido en CI, x86-64 y ARM64).
  local heap=${PS_HOST_BUILD_HEAP_MB:-4096}; [[ "$heap" =~ ^[0-9]{4,5}$ ]] || fallar "PS_HOST_BUILD_HEAP_MB inválido"
  local envlimpio=(env -i PATH=/usr/bin:/bin HOME="$BUILD" NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--max-old-space-size=$heap" npm_config_cache="$BUILD/.npm" npm_config_update_notifier=false)
  local medir=(); [[ -x /usr/bin/time ]] && medir=(/usr/bin/time -f '%e s, pico %M KB' -o "$BUILD/medida-npm-ci.txt")
  ( cd "$BUILD/src" && systemd-run --quiet --wait --pipe --collect --uid="$U_BUILD" --gid="$U_BUILD" --working-directory="$BUILD/src" "${limite[@]/#/-p}" \
      "${envlimpio[@]}" "${medir[@]}" /usr/bin/npm ci --include=dev --no-audit --no-fund --loglevel=error ) >&2
  [[ -x /usr/bin/time ]] && medir=(/usr/bin/time -f '%e s, pico %M KB' -o "$BUILD/medida-next-build.txt")
  ( cd "$BUILD/src" && systemd-run --quiet --wait --pipe --collect --uid="$U_BUILD" --gid="$U_BUILD" --working-directory="$BUILD/src" "${limite[@]/#/-p}" \
      "${envlimpio[@]}" "${medir[@]}" /usr/bin/node node_modules/next/dist/bin/next build ) >&2
  cp -f "$BUILD"/medida-*.txt "$ESTADO/" 2>/dev/null || true
  rsync -a --delete --exclude '.env*' --exclude '.next/cache' "$BUILD/src/" "$APP/"
  endurecer_app
  echo "$sha" > "$ESTADO/app.sha"
}

# Código publicado: de root, legible por el grupo de la app, sin escritura para nadie más. Se reaplica tras el aprovisionamiento porque provision.mjs (root) puede
# dejar temporales de herramientas (p. ej. node_modules/.vite-temp, creado con permisos amplios: detectado en el CI del host).
endurecer_app() {
  rm -rf "$APP/node_modules/.vite-temp" "$APP/node_modules/.cache"
  chown -R root:"$G_CODIGO" "$APP"; chmod -R u=rwX,g=rX,o= "$APP"   # CIERRE-02B: legible por ambos procesos (grupo de código), escribible por nadie
}

provision() {   # provision.mjs con un entorno MÍNIMO (sin marcas de producción ni de laboratorio)
  local cmd=$1; shift
  ( cd "$APP" && env -i PATH=/usr/bin:/bin HOME=/nonexistent PS_HOMOLOG_ADMIN_USER="$ADMIN_DB" PS_HOMOLOG_ADMIN_PASSWORD="$(cat "$ETC/instalador-admin.secret")" \
      PS_HOMOLOG_PROVISION_ACK="$ACK_APROVISIONAR" PS_HOMOLOG_APP_PASSWORD="${PS_APP_PW:-}" PS_HOMOLOG_WORKER_PASSWORD="${PS_WORKER_PW:-}" PS_HOMOLOG_MONITOR_PASSWORD="${PS_MONITOR_PW:-}" PS_HOMOLOG_OPS_PASSWORD="${PS_OPS_PW:-}" PS_HOMOLOG_CORTE_ACTUALIZACION="${PS_HOST_CORTE_ACTUALIZACION:-}" \
      /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs "$cmd" --n "$N" --db-port "$DB_PORT" "$@" )
}
estado_aprov() { provision status | /usr/bin/node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).state))"; }

fase_aprovisionar() {
  log "aprovisionamiento del esquema y de las cuentas de mínimo privilegio (provision.mjs)"
  if [[ ! -f "$ETC/secretos.env" ]]; then
    ( cd "$APP" && env -i PATH=/usr/bin:/bin HOME=/nonexistent /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs init-secrets --n "$N" --root "$SBX" --out-env "$ETC/secretos.env" --db-port "$DB_PORT" ) >/dev/null
    chown root:"$U_APP" "$SBX/isolation.json"; chmod 0640 "$SBX/isolation.json"
  fi
  for s in worker monitor; do [[ -s "$ETC/$s.secret" ]] || { openssl rand -hex 24 > "$ETC/$s.secret"; chmod 0600 "$ETC/$s.secret"; }; done
  # CIERRE-02B: secretos y manifiesto PROPIOS del proceso de Operaciones (su contraseña SQL y un AUTH_SECRET distinto del proceso M2M).
  if [[ ! -f "$ETC/operaciones-secretos.env" ]]; then
    ( cd "$APP" && env -i PATH=/usr/bin:/bin HOME=/nonexistent /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs init-ops-secrets --n "$N" --root "$SBX_OPS" --out-env "$ETC/operaciones-secretos.env" --db-port "$DB_PORT" ) >/dev/null
    chown root:"$U_OPS" "$SBX_OPS/isolation.json"; chmod 0640 "$SBX_OPS/isolation.json"; chown "$U_OPS:$U_OPS" "$SBX_OPS/uploads"; chmod 0700 "$SBX_OPS/uploads"
  fi
  PS_APP_PW=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env"); PS_WORKER_PW=$(cat "$ETC/worker.secret"); PS_MONITOR_PW=$(cat "$ETC/monitor.secret"); PS_OPS_PW=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/operaciones-secretos.env")
  local st; st=$(con_admin_desbloqueada estado_aprov)
  log "estado del aprovisionamiento: $st"
  case "$st" in
    COMPLETE)
      # Actualización desde una instalación de #709 (tres cuentas) o recuperación de una actualización interrumpida. NO se decide por «la cuenta existe»: upgrade-ops evalúa JUNTOS procedencia (account:ops),
      # cuenta, CHECK del marcador y privilegios EFECTIVOS exactos, repara lo que falte y rechaza una cuenta sin procedencia. Es idempotente: sin nada que reparar devuelve ALREADY_UPGRADED.
      local up est
      up=$(con_admin_desbloqueada provision upgrade-ops) || fallar "upgrade-ops falló: la cuenta de Operaciones o el CHECK del marcador quedaron sin completar (se puede reintentar; una cuenta sin procedencia no se toca)"
      est=$(printf '%s' "$up" | /usr/bin/node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log(r.state+' '+(r.reasons||[]).join(','))})") || fallar "respuesta ilegible de upgrade-ops"
      if [[ "$est" == ALREADY_UPGRADED* ]]; then log "Operaciones: procedencia, cuenta, CHECK y privilegios efectivos verificados (sin cambios)"
      else log "actualización: cuenta de Operaciones completada por upgrade-ops (${est#UPGRADED })"; fi ;;
    ABSENT) con_admin_desbloqueada provision apply --execute >/dev/null; con_admin_desbloqueada provision finalize --root "$SBX" --secrets-env "$ETC/secretos.env" >/dev/null ;;
    APPLIED) con_admin_desbloqueada provision finalize --root "$SBX" --secrets-env "$ETC/secretos.env" >/dev/null ;;
    *) fallar "aprovisionamiento en estado $st: requiere recuperación manual (ver docs: «Instalación incompleta»); no se destruye nada automáticamente" ;;
  esac
  st=$(con_admin_desbloqueada estado_aprov); [[ "$st" == COMPLETE ]] || fallar "el aprovisionamiento terminó en $st"
  [[ "$(sql_root -e "SELECT COUNT(*) FROM mysql.user WHERE User = 'sandbox_api02_homolog_o$N' AND Host = '127.0.0.1'")" == 1 ]] || fallar "falta la cuenta SQL de Operaciones tras el aprovisionamiento o la actualización"
  unset PS_APP_PW PS_WORKER_PW PS_MONITOR_PW PS_OPS_PW
  endurecer_app
}

fase_entorno() {
  log "entorno de ejecución (runtime.env 0600, PRICESMART_RUNTIME_MODE=DISABLED)"
  local plan=$ETC/plan tmp; tmp=$(mktemp)
  local dbpw auth portal worker
  dbpw=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env"); auth=$(sed -n 's/^AUTH_SECRET=//p' "$ETC/secretos.env"); portal=$(sed -n 's/^PORTAL_CREDENTIALS_KEY=//p' "$ETC/secretos.env"); worker=$(cat "$ETC/worker.secret")
  awk -v dbpw="$dbpw" -v auth="$auth" -v portal="$portal" -v worker="$worker" -v club="$CLUB" '
    NR==1 && /^#/ { print "# PRICESMART — entorno del sandbox generado por instalar.sh (0600 root). NO versionar ni copiar."; next }
    /^DB_PASSWORD=/ { print "DB_PASSWORD=" dbpw; next } /^AUTH_SECRET=/ { print "AUTH_SECRET=" auth; next } /^PORTAL_CREDENTIALS_KEY=/ { print "PORTAL_CREDENTIALS_KEY=" portal; next }
    /^PS_HOMOLOG_WORKER_PASSWORD=/ { print "PS_HOMOLOG_WORKER_PASSWORD=" worker; next } /^PRICESMART_ORIGIN_CLUB=/ { print "PRICESMART_ORIGIN_CLUB=" club; next } { print }' "$plan/runtime.env.template" > "$tmp"
  grep -q '^PRICESMART_RUNTIME_MODE=DISABLED$' "$tmp" || fallar "la plantilla no nace en DISABLED"
  grep -q '^PRICESMART_RATIFIED_DECISIONS=$' "$tmp" || fallar "la plantilla declara decisiones ratificadas"
  if grep -vE '^#' "$tmp" | grep -q '<'; then fallar "quedan marcadores <...> sin reemplazar en runtime.env"; fi
  install -o root -g root -m 0600 "$tmp" "$ETC/runtime.env"; rm -f "$tmp"
  # CIERRE-02B: entorno del proceso de Operaciones (0600 root; lo lee systemd). Sin variables del worker, del runtime habilitado ni del laboratorio.
  local otmp; otmp=$(mktemp); local odb oauth oportal
  odb=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/operaciones-secretos.env"); oauth=$(sed -n 's/^AUTH_SECRET=//p' "$ETC/operaciones-secretos.env"); oportal=$(sed -n 's/^PORTAL_CREDENTIALS_KEY=//p' "$ETC/operaciones-secretos.env")
  [[ "$oauth" != "$auth" ]] || fallar "el proceso de Operaciones debe tener un AUTH_SECRET distinto del proceso M2M"
  awk -v dbpw="$odb" -v auth="$oauth" -v portal="$oportal" '
    NR==1 && /^#/ { print "# PRICESMART CIERRE-02B — entorno del proceso de Operaciones generado por instalar.sh (0600 root). NO versionar ni copiar."; next }
    /^DB_PASSWORD=/ { print "DB_PASSWORD=" dbpw; next } /^AUTH_SECRET=/ { print "AUTH_SECRET=" auth; next } /^PORTAL_CREDENTIALS_KEY=/ { print "PORTAL_CREDENTIALS_KEY=" portal; next } { print }' "$plan/operaciones.env.template" > "$otmp"
  if grep -vE '^#' "$otmp" | grep -q '<'; then fallar "quedan marcadores <...> sin reemplazar en operaciones.env"; fi
  install -o root -g root -m 0600 "$otmp" "$ETC/operaciones.env"; rm -f "$otmp"
  # Interruptor de emergencia: nace en OFF (el runtime solo opera con «ON» y además sigue en DISABLED).
  [[ -f "$SBX/killswitch" ]] || { echo OFF > "$SBX/killswitch"; chown root:"$U_APP" "$SBX/killswitch"; chmod 0640 "$SBX/killswitch"; }
}

fase_tls() {
  [[ -s "$ETC/tls/fullchain.pem" && -s "$ETC/tls/privkey.pem" ]] && return 0
  log "certificado PROVISIONAL autofirmado para $HOSTNAME_SBX (30 días; reemplazar por el definitivo antes de exponer)"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 -subj "/CN=$HOSTNAME_SBX" -addext "subjectAltName=DNS:$HOSTNAME_SBX" \
    -keyout "$ETC/tls/privkey.pem" -out "$ETC/tls/fullchain.pem" 2>/dev/null
  chmod 0600 "$ETC/tls/privkey.pem"; chmod 0644 "$ETC/tls/fullchain.pem"; touch "$ETC/tls/AUTOFIRMADO"
}

# Unidades del HOST (no las de la app: esas las genera el plan) y su compuerta de arranque. Compartida por «instalar» y «actualizar-host»: una sola definición.
instalar_unidades_host() {
  local u d
  for u in "${UNIDADES_HOST[@]}"; do install -m 0644 "$HOSTDIR/systemd/$u" "/etc/systemd/system/$u"; done
  # API-18G: sin la compuerta (cuentas administrativas CONFIRMADAS como bloqueadas en este arranque) systemd se niega a arrancar la app y Operaciones. Es una aserción, no una
  # dependencia (Requires=): una dependencia haría que `restaurar` (que tiene el cerrojo) arrancando la app lanzara la unidad de cuentas, que espera el mismo cerrojo.
  for d in pricesmart-sandbox pricesmart-sandbox-ops; do
    install -d -m 0755 "/etc/systemd/system/$d.service.d"
    printf '[Unit]\n# Lo instala instalar.sh (API-18G): sin la compuerta de arranque seguro no se inicia (ver pricesmart-sandbox-cuentas.service).\nAssertPathExists=%s\n[Service]\n# G01: vigencia. Verificación de SOLO LECTURA y SIN cerrojo del estado efectivo de las cuentas administrativas, como root (+), en cada arranque.\nExecStartPre=+/usr/bin/bash %s/instalar.sh compuerta-vigente\n' "$ARRANQUE_OK" "$HOSTDIR" \
      > "/etc/systemd/system/$d.service.d/20-arranque-seguro.conf"
    chmod 0644 "/etc/systemd/system/$d.service.d/20-arranque-seguro.conf"
  done
  systemctl daemon-reload
  systemctl enable pricesmart-sandbox-cuentas.service >/dev/null
  systemctl enable pricesmart-sandbox-indicador.service >/dev/null   # CIERRE-02C: reconcilia el indicador al arrancar (sin ExecStartPre: evita el interbloqueo con el cerrojo)
}

fase_servicios() {
  log "servicios (systemd, nginx, respaldo, monitoreo y bloqueo de cuentas al arrancar)"
  [[ -f "$MARCA_RESTAURACION" ]] && fallar "hay una restauración incompleta ($MARCA_RESTAURACION): ejecutar de nuevo «restaurar» antes de arrancar la aplicación"
  local plan=$ETC/plan
  install -m 0644 "$plan/pricesmart-sandbox.service" /etc/systemd/system/pricesmart-sandbox.service
  install -m 0644 "$plan/pricesmart-sandbox-ops.service" /etc/systemd/system/pricesmart-sandbox-ops.service   # CIERRE-02B: proceso de Operaciones
  # systemd NO arranca la aplicación mientras exista la marca de restauración incompleta: lo evalúa en cada intento de arranque, también tras reiniciar el servidor.
  install -d -m 0755 /etc/systemd/system/pricesmart-sandbox.service.d
  printf '[Unit]\n# Lo instala instalar.sh: sin aplicación mientras haya una restauración incompleta (volver a ejecutar «restaurar»).\nConditionPathExists=!%s\n' "$MARCA_RESTAURACION" \
    > /etc/systemd/system/pricesmart-sandbox.service.d/10-restauracion-incompleta.conf
  chmod 0644 /etc/systemd/system/pricesmart-sandbox.service.d/10-restauracion-incompleta.conf
  # CIERRE-02B: la misma condición para el proceso de Operaciones (tampoco arranca con una restauración incompleta).
  install -d -m 0755 /etc/systemd/system/pricesmart-sandbox-ops.service.d
  install -m 0644 /etc/systemd/system/pricesmart-sandbox.service.d/10-restauracion-incompleta.conf /etc/systemd/system/pricesmart-sandbox-ops.service.d/10-restauracion-incompleta.conf
  install -m 0644 "$plan/nginx-pricesmart-sandbox.conf" /etc/nginx/sites-available/pricesmart-sandbox.conf
  install -m 0644 "$plan/pricesmart-sandbox-proxy.conf" /etc/nginx/pricesmart-sandbox-proxy.conf
  ln -sfn /etc/nginx/sites-available/pricesmart-sandbox.conf /etc/nginx/sites-enabled/pricesmart-sandbox.conf
  # Solo se retira el sitio POR OMISIÓN del paquete (el preflight ya rechazó servidores con otros sitios): nunca un sitio ajeno.
  [[ -L /etc/nginx/sites-enabled/default && "$(readlink -f /etc/nginx/sites-enabled/default)" == /etc/nginx/sites-available/default ]] && rm -f /etc/nginx/sites-enabled/default
  nginx -t -q || fallar "configuración de nginx inválida"
  instalar_unidades_host
  systemctl enable --now nginx >/dev/null; systemctl reload nginx
  reconciliar_indicador   # ya con el cerrojo de esta operación (llamada directa, sin proceso hijo)
  # API-18G: la app y Operaciones NO se (re)inician sin la compuerta; aquí se verifica y se publica (con el cerrojo de esta operación). Si falla, la instalación se detiene.
  publicar_arranque_seguro instalador || fallar "las cuentas administrativas no están confirmadas como bloqueadas: no se inicia la aplicación (ver «pricesmart-sandbox bloquear-admin»)"
  systemctl enable pricesmart-sandbox >/dev/null; systemctl restart pricesmart-sandbox
  systemctl enable pricesmart-sandbox-ops >/dev/null; systemctl restart pricesmart-sandbox-ops
  systemctl enable --now pricesmart-sandbox-monitoreo.timer >/dev/null
  if [[ -s "$ETC/respaldo.recipients" ]]; then systemctl enable --now pricesmart-sandbox-respaldo.timer >/dev/null; else log "AVISO: sin destinatario age (--respaldo-destinatario): respaldo automático NO activado"; fi
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$APP_PORT/login" 2>/dev/null && break; sleep 2; done
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$OPS_PORT/login" 2>/dev/null && break; sleep 2; done
}

# Firewall: tabla PROPIA (inet pricesmart_sandbox) cargada por su PROPIA unidad (pricesmart-sandbox-firewall.service). No se usa nftables.service porque el
# /etc/nftables.conf de Ubuntu empieza con «flush ruleset» y borraría reglas ajenas (p. ej. las iptables que traen las imágenes de Oracle); esta tabla nunca vacía otras.
fase_firewall() {
  install -d -m 0755 /etc/nftables.d
  sed -e "s#@SSH_DESDE@#${SSH_DESDE:-127.0.0.1/32}#g" "$HOSTDIR/nftables-sandbox.nft.in" > "$FIREWALL_NFT.nuevo"; chmod 0644 "$FIREWALL_NFT.nuevo"
  nft -c -f "$FIREWALL_NFT.nuevo" || fallar "reglas de firewall inválidas"
  mv -f "$FIREWALL_NFT.nuevo" "$FIREWALL_NFT"
  install -m 0644 "$HOSTDIR/systemd/pricesmart-sandbox-firewall.service" /etc/systemd/system/pricesmart-sandbox-firewall.service; systemctl daemon-reload
  if [[ $CI -eq 1 && $FIREWALL_REAL -eq 0 ]]; then log "CI: firewall validado (nft -c), NO cargado"; return 0; fi
  systemctl enable pricesmart-sandbox-firewall.service >/dev/null; systemctl restart pricesmart-sandbox-firewall.service
  nft list table inet pricesmart_sandbox >/dev/null || fallar "el firewall no quedó cargado"
  log "firewall cargado: entrada solo SSH desde $SSH_DESDE; 80/443/$APP_PORT/$DB_PORT inaccesibles desde fuera. Recuperación: «instalar.sh desbloquear-firewall» desde la consola"
}
desbloquear_firewall() {
  exige_root
  systemctl disable --now pricesmart-sandbox-firewall.service >/dev/null 2>&1 || true
  nft delete table inet pricesmart_sandbox 2>/dev/null || true
  log "firewall del sandbox RETIRADO (solo quedan las reglas ajenas, si las hay). Corregir --ssh-desde y ejecutar «reactivar-firewall»"
}
reactivar_firewall() { exige_root; cargar_config; [[ -f "$FIREWALL_NFT" ]] || fallar "no hay reglas instaladas"; systemctl enable pricesmart-sandbox-firewall.service >/dev/null; systemctl restart pricesmart-sandbox-firewall.service; log "firewall del sandbox cargado"; }

instalar() {
  exige_root; cargar_config
  [[ -f "$FUENTE/package.json" && -f "$FUENTE/scripts/ci/pricesmart-homologation/provision.mjs" ]] || fallar "--fuente debe ser una copia del repositorio (no se encontró provision.mjs en $FUENTE)"
  mariadb_activa && recuperar_cuentas
  preflight; guardar_config
  [[ -n "$DESTINATARIO" ]] && { [[ "$DESTINATARIO" =~ ^age1[0-9a-z]{58}$ ]] || fallar "destinatario age inválido"; echo "$DESTINATARIO" > "$ETC/respaldo.recipients"; chmod 0644 "$ETC/respaldo.recipients"; }
  fase_swap; fase_paquetes; verificar_herramientas; fase_usuarios; fase_tls; fase_mariadb; fase_app; fase_aprovisionar; fase_entorno; fase_servicios; fase_firewall
  marcar instalacion
  log "instalación completa. Siguiente paso: instalar.sh postcheck"
}

# ------------------------------------------------------------------------------------------------ postcheck (JSON)
# El código publicado no es escribible por el runtime: ni bits de escritura de grupo/otros (salvo enlaces), ni escritura efectiva del usuario de la app en ningún directorio.
app_sin_escritura() {
  local malos; malos=$(find "$APP" ! -type l \( -perm /o+w -o -perm /g+w \) -print 2>/dev/null | head -n 5)
  local escribibles; escribibles=$(runuser -u "$U_APP" -- find "$APP" -type d -writable -print 2>/dev/null | head -n 5)
  [[ -z "$malos" && -z "$escribibles" ]] && return 0
  log "APP_SIN_ESCRITURA_RUNTIME: permisos de escritura de grupo/otros: ${malos:-ninguno}; directorios escribibles por $U_APP: ${escribibles:-ninguno}"
  return 1
}
cuentas_bloqueadas() {
  [[ ! -f "$MARCA_CUENTAS" ]] || { log "marca de cuentas desbloqueadas presente"; return 1; }
  local c; for c in "$ADMIN_DB" "$RESTAURADOR_DB"; do sql_root -e "SHOW CREATE USER '$c'@'127.0.0.1'" | grep -q 'ACCOUNT LOCK' || { log "$c no está bloqueada"; return 1; }; done
}
# Ninguna unidad de seguridad en estado «failed» (lo que muestra `systemctl --failed`). Monitoreo y respaldo se excluyen a propósito: el monitoreo FALLA por diseño ante una alerta
# y el respaldo tiene su propio seguimiento; aquí solo están las que protegen el arranque.
unidades_seguridad_sin_fallo() {
  local u malas=()
  for u in pricesmart-sandbox-cuentas pricesmart-sandbox-indicador pricesmart-sandbox pricesmart-sandbox-ops pricesmart-sandbox-firewall; do
    systemctl is-failed --quiet "$u.service" && malas+=("$u")
  done
  [[ ${#malas[@]} -eq 0 ]] || { log "unidades de seguridad en estado failed: ${malas[*]}"; return 1; }
}
postcheck() {
  exige_root; cargar_config
  # Con otra operación en curso (que puede tener una cuenta desbloqueada legítimamente) el postcheck NO toca nada: solo informa.
  if mariadb_activa && ! operacion_en_curso; then recuperar_cuentas; fi
  local res=() fallas=0 avisos=()
  # Cada comprobación: salida descartada; su diagnóstico (stderr, sin secretos) solo se muestra si falla.
  chk() { local id=$1; shift; local err; err=$(mktemp); if "$@" >/dev/null 2>"$err"; then res+=("{\"id\":\"$id\",\"ok\":true}"); else res+=("{\"id\":\"$id\",\"ok\":false}"); fallas=$((fallas+1)); log "FALLA $id"; head -c 800 "$err" >&2 || true; fi; rm -f "$err"; }
  # API-18G (H02): `is-enabled` solo prueba que la unidad está HABILITADA, no que SE EJECUTÓ ni que TERMINÓ BIEN. Cada unidad de seguridad se comprueba por separado:
  # habilitada · sin fallo · última ejecución correcta en este arranque · y el ESTADO EFECTIVO que debía producir (no se confía en el estado de la unidad).
  chk_oneshot() {   # chk_oneshot <ID> <unidad>: 0 = ejecución correcta; 2 = aún no ejecutada en este arranque (AVISO: no es un éxito verificado, pero tampoco una falla); resto = falla
    local id=$1 u=$2 rc=0; estado_oneshot "$u" || rc=$?
    case $rc in
      0) res+=("{\"id\":\"$id\",\"ok\":true}") ;;
      2) res+=("{\"id\":\"$id\",\"ok\":true,\"aviso\":\"NO_EJECUTADA_EN_ESTE_ARRANQUE\"}"); avisos+=("\"$id\""); log "AVISO $id: $u no se ha ejecutado en este arranque (el estado efectivo se verifica aparte; la ejecución real queda pendiente de un reinicio)" ;;
      *) res+=("{\"id\":\"$id\",\"ok\":false}"); fallas=$((fallas+1)); log "FALLA $id: $u falló o sigue ejecutándose (rc=$rc): $(systemctl show -p ActiveState -p Result -p ExecMainStatus "$u" 2>&1 | tr '\n' ' ')" ;;
    esac
  }
  chk MARIADB_VERSION_EXACTA bash -c "/usr/sbin/mariadbd --version | grep -q ' Ver ${PS_HOST_MARIADB_VERSION}-MariaDB'"
  chk MARIADB_SOLO_LOOPBACK bash -c "ss -ltnH 'sport = :$DB_PORT' | awk '{print \$4}' | grep -qv '^127.0.0.1:' && exit 1; ss -ltnH 'sport = :$DB_PORT' | grep -q '127.0.0.1:$DB_PORT'"
  chk MARIADB_DATADIR_DEDICADO bash -c "[[ \"\$(mariadb --protocol=socket -uroot -N -e 'SELECT @@datadir')\" == '$DATADIR/' ]]"
  chk APROVISIONAMIENTO_COMPLETO bash -c "mariadb --protocol=socket -uroot -N -e \"SELECT COUNT(*) FROM \\\`$SCHEMA\\\`.ps_homolog_provisioning WHERE state <> 'COMPLETE'\" | grep -qx 0 && mariadb --protocol=socket -uroot -N -e \"SELECT COUNT(*) FROM \\\`$SCHEMA\\\`.ps_homolog_provisioning WHERE step IN ('bootstrap','finalize') AND state='COMPLETE'\" | grep -qx 2"
  chk SIN_OPERACION_EN_CURSO bash -c "! { [[ -e '$CERROJO' ]] && ! flock -n '$CERROJO' true; }"
  chk CUENTAS_ADMIN_BLOQUEADAS cuentas_bloqueadas
  chk SIN_SESIONES_ADMIN_ABIERTAS bash -c "[[ -z \"\$(mariadb --protocol=socket -uroot -N -e \"SELECT ID FROM information_schema.PROCESSLIST WHERE USER IN ('$ADMIN_DB','$RESTAURADOR_DB')\")\" ]]"
  chk ARRANQUE_BLOQUEADO_SI_RESTAURACION_PENDIENTE bash -c "systemctl cat pricesmart-sandbox | grep -qx 'ConditionPathExists=!$MARCA_RESTAURACION'"
  chk SIN_RESTAURACION_PENDIENTE test ! -e "$MARCA_RESTAURACION"
  chk NODE_VERSION_FIJADA bash -c "[[ \"\$(/usr/bin/node --version)\" == '$PS_HOST_NODE_VERSION' ]]"
  chk SERVICIO_APP_ACTIVO systemctl is-active --quiet pricesmart-sandbox
  chk SERVICIO_APP_NO_ROOT bash -c "[[ \"\$(systemctl show -p User --value pricesmart-sandbox)\" == '$U_APP' ]]"
  chk INDICADOR_RESTAURACION_COHERENTE indicador_coherente
  chk DIRECTORIO_PRIVADO_0700 estado_privado_ok
  chk INDICADOR_UNIDAD_HABILITADA systemctl is-enabled --quiet pricesmart-sandbox-indicador.service
  chk_oneshot INDICADOR_UNIDAD_EJECUCION pricesmart-sandbox-indicador.service
  chk UNIDADES_SEGURIDAD_SIN_FALLO unidades_seguridad_sin_fallo
  chk ARRANQUE_SEGURO_COMPUERTA_VALIDA arranque_seguro_valido
  chk ARRANQUE_SEGURO_APP_CONDICIONADA bash -c "systemctl cat pricesmart-sandbox | grep -qx 'AssertPathExists=$ARRANQUE_OK' && systemctl cat pricesmart-sandbox-ops | grep -qx 'AssertPathExists=$ARRANQUE_OK'"
  chk COMPUERTA_NO_VIGENTE_SI_CUENTA_DESBLOQUEADA bash -c "! [[ -e '$ARRANQUE_OK' ]] || [[ ! -e '$MARCA_CUENTAS' ]]"
  chk ARRANQUE_SEGURO_VERIFICA_VIGENCIA bash -c "systemctl cat pricesmart-sandbox | grep -qx 'ExecStartPre=+/usr/bin/bash $HOSTDIR/instalar.sh compuerta-vigente' && systemctl cat pricesmart-sandbox-ops | grep -qx 'ExecStartPre=+/usr/bin/bash $HOSTDIR/instalar.sh compuerta-vigente'"
  chk ACTUALIZACION_HOST_SIN_PENDIENTES test ! -e "$HOST_ACT_ENCURSO"
  chk ORDEN_ARRANQUE_CUENTAS_ANTES_QUE_INDICADOR bash -c "systemctl show -p After --value pricesmart-sandbox-indicador.service | tr ' ' '\n' | grep -qx pricesmart-sandbox-cuentas.service"
  chk MARIADB_DURABILIDAD durabilidad_mariadb
  chk OPS_SERVICIO_ACTIVO systemctl is-active --quiet pricesmart-sandbox-ops
  chk OPS_USUARIO_PROPIO bash -c "[[ \"\$(systemctl show -p User --value pricesmart-sandbox-ops)\" == '$U_OPS' ]] && ! id -nG '$U_OPS' | tr ' ' '\\n' | grep -qx '$U_APP'"
  chk OPS_ROL_EN_LA_UNIDAD bash -c "systemctl show -p Environment --value pricesmart-sandbox-ops | tr ' ' '\\n' | grep -qx 'NOVALVION_PROCESS_ROLE=OPERACIONES'"
  chk OPS_SOLO_LOOPBACK bash -c "ss -ltnH 'sport = :$OPS_PORT' | grep -q '127.0.0.1:$OPS_PORT' && ! ss -ltnH 'sport = :$OPS_PORT' | awk '{print \$4}' | grep -qv '^127.0.0.1:'"
  chk OPS_SIN_API_M2M bash -c "[[ \"\$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:$OPS_PORT/api/integrations/pricesmart/v1/orders)\" == 404 ]]"
  chk OPS_FUERA_DE_NGINX bash -c "! grep -q ':$OPS_PORT' /etc/nginx/sites-available/pricesmart-sandbox.conf"
  chk OPS_ENTORNO_0600_ROOT bash -c "[[ \"\$(stat -c '%a %U' $ETC/operaciones.env)\" == '600 root' ]]"
  chk M2M_SIN_IDENTIDADES bash -c "! mariadb --protocol=socket -uroot -N -e \"SHOW GRANTS FOR '$SCHEMA'@'127.0.0.1'\" | grep -qE '[.].?(usuarios|empresas|usuario_empresa|usuario_modulo).? TO '"
  chk APP_SOLO_LOOPBACK bash -c "ss -ltnH 'sport = :$APP_PORT' | grep -q '127.0.0.1:$APP_PORT' && ! ss -ltnH 'sport = :$APP_PORT' | awk '{print \$4}' | grep -qv '^127.0.0.1:'"
  chk RUNTIME_DISABLED_503 bash -c "curl -s -o /tmp/ps-resp.json -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:$APP_PORT/api/integrations/pricesmart/v1/orders | grep -qx 503 && grep -q '\"code\":\"DISABLED\"' /tmp/ps-resp.json"
  chk ENTORNO_0600_ROOT bash -c "[[ \"\$(stat -c '%a %U' $ETC/runtime.env)\" == '600 root' ]]"
  chk ENTORNO_MODO_DISABLED bash -c "grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' $ETC/runtime.env && grep -qx 'PRICESMART_RATIFIED_DECISIONS=' $ETC/runtime.env"
  chk SIN_ENV_EN_APP bash -c "! ls -A $APP | grep -qE '^\\.env'"
  chk APP_SIN_ESCRITURA_RUNTIME app_sin_escritura
  chk KILLSWITCH_OFF bash -c "[[ \"\$(cat $SBX/killswitch)\" == OFF ]]"
  chk NGINX_ACTIVO systemctl is-active --quiet nginx
  chk PROXY_SOLO_3_RUTAS bash -c "[[ \"\$(curl -sk -o /dev/null -w '%{http_code}' --resolve $HOSTNAME_SBX:443:127.0.0.1 https://$HOSTNAME_SBX/login)\" =~ ^(403|404)$ ]]"
  chk FIREWALL_VALIDO bash -c "nft -c -f $FIREWALL_NFT"
  if [[ $CI -eq 0 || $FIREWALL_REAL -eq 1 ]]; then
    chk FIREWALL_CARGADO bash -c "nft list table inet pricesmart_sandbox"
    chk FIREWALL_PERSISTENTE systemctl is-enabled --quiet pricesmart-sandbox-firewall.service
    chk FIREWALL_UNIDAD_ACTIVA systemctl is-active --quiet pricesmart-sandbox-firewall.service
  fi
  chk BLOQUEO_CUENTAS_UNIDAD_HABILITADA systemctl is-enabled --quiet pricesmart-sandbox-cuentas.service
  chk_oneshot BLOQUEO_CUENTAS_UNIDAD_EJECUCION pricesmart-sandbox-cuentas.service
  chk MONITOREO_PROGRAMADO systemctl is-enabled --quiet pricesmart-sandbox-monitoreo.timer
  chk MONITOREO_TIMER_ACTIVO systemctl is-active --quiet pricesmart-sandbox-monitoreo.timer
  if [[ -s "$ETC/respaldo.recipients" ]]; then
    chk RESPALDO_PROGRAMADO systemctl is-enabled --quiet pricesmart-sandbox-respaldo.timer
    chk RESPALDO_TIMER_ACTIVO systemctl is-active --quiet pricesmart-sandbox-respaldo.timer
  fi
  chk VERIFY_EXPOSURE bash -c "cd $APP && env -i PATH=/usr/bin:/bin /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs verify-exposure --dir $ETC/plan --env-file $ETC/runtime.env --killswitch $SBX/killswitch --cert $ETC/tls/fullchain.pem --key $ETC/tls/privkey.pem --hostname $HOSTNAME_SBX > $ESTADO/verify-exposure.json"
  local autofirmado=false; [[ -f "$ETC/tls/AUTOFIRMADO" ]] && autofirmado=true
  local IFS=,; printf '{"arquitectura":"%s","sandbox":"%s","tlsAutofirmado":%s,"fallas":%d,"comprobaciones":[%s],"avisos":[%s]}\n' "$(arq)" "$SANDBOX_ID" "$autofirmado" "$fallas" "${res[*]}" "${avisos[*]:-}"
  [[ $fallas -eq 0 ]]
}

estado() {
  exige_root; cargar_config
  ls -1 "$ESTADO/fases" 2>/dev/null | sed 's/\.ok$//' | sed 's/^/fase completa: /' >&2 || true
  [[ -f "$ESTADO/app.sha" ]] && log "aplicación: $(cat "$ESTADO/app.sha")"
  [[ -f "$MARCA_RESTAURACION" ]] && log "ATENCIÓN: restauración incompleta pendiente"
  if mariadb_activa && [[ -f "$ETC/instalador-admin.secret" && -d "$APP/node_modules" ]]; then recuperar_cuentas; con_admin_desbloqueada provision status; fi
}

# ------------------------------------------------------------------------------------------------ respaldo (cifrado age + procedencia HMAC; la clave privada NUNCA vive en el servidor)
hmac_de() { openssl dgst -sha256 -mac HMAC -macopt "hexkey:$(cat "$1")" -r "$2" | cut -d' ' -f1; }
huella_servidor() { sha256sum /etc/machine-id | cut -d' ' -f1; }
instancia_db() { cat "$ESTADO/instancia-db.id"; }

respaldo() {
  exige_root; cargar_config
  [[ -s "$ETC/respaldo.recipients" ]] || fallar "sin destinatario age en $ETC/respaldo.recipients: no se generan respaldos sin cifrar"
  [[ -f "$MARCA_RESTAURACION" ]] && fallar "hay una restauración incompleta: no se respalda un estado a medias"
  # Las cargas solo pueden contener archivos y directorios: un enlace o archivo especial es un error (no se sigue ni se copia).
  if find "$SBX/uploads" ! -type f ! -type d -print -quit | grep -q .; then fallar "hay enlaces o archivos especiales en $SBX/uploads: revisar antes de respaldar"; fi
  local stage; stage=$(mktemp -d "$RESPALDOS/.stage.XXXXXX"); LIMPIAR+=("$stage")
  # Consistencia base/cargas: la aplicación se detiene durante el respaldo (sandbox, sin tráfico real) y se reanuda SIEMPRE (también si algo falla: trampa EXIT).
  if systemctl is-active --quiet pricesmart-sandbox; then REANUDAR_APP=1; systemctl stop pricesmart-sandbox; fi
  # Sin CREATE DATABASE ni USE: el volcado solo puede restaurarse dentro del esquema elegido por la restauración.
  mariadb-dump --protocol=socket --user=root --single-transaction --skip-lock-tables --routines --triggers --hex-blob --no-create-db "$SCHEMA" > "$stage/db.sql"
  ( cd "$SBX" && find uploads -type f -print0 | sort -z | xargs -0 -r sha256sum ) > "$stage/uploads.sha256"
  tar --numeric-owner --owner=0 --group=0 --no-acls --no-xattrs -C "$SBX" -cf "$stage/uploads.tar" uploads
  cp "$SBX/isolation.json" "$stage/"; cp "$ETC/secretos.env" "$ETC/worker.secret" "$ETC/monitor.secret" "$ETC/instalador.conf" "$stage/"
  local uuid; uuid=$(instancia_db)
  printf '{"formato":2,"sandbox":"%s","esquema":"%s","datadir":"%s","servidor_uuid":"%s","huella_maquina":"%s","app_sha":"%s","creado":"%s","archivos_cargas":%d}\n' \
    "$SANDBOX_ID" "$SCHEMA" "$DATADIR/" "$uuid" "$(huella_servidor)" "$(cat "$ESTADO/app.sha" 2>/dev/null || echo desconocido)" "$(date -u +%FT%TZ)" "$(wc -l < "$stage/uploads.sha256")" > "$stage/manifest.json"
  # Procedencia: SHA256SUMS cubre TODOS los archivos (incluido el manifiesto) y el HMAC con la clave de este servidor cubre SHA256SUMS. Sin la clave no se puede
  # alterar ningún archivo y recalcular las sumas sin que la restauración lo detecte.
  ( cd "$stage" && sha256sum -- db.sql uploads.tar uploads.sha256 isolation.json secretos.env worker.secret monitor.secret instalador.conf manifest.json > SHA256SUMS )
  hmac_de "$ETC/respaldo-procedencia.key" "$stage/SHA256SUMS" > "$stage/manifest.hmac"
  local out; out="$RESPALDOS/sandbox-$SANDBOX_ID-$(date -u +%Y%m%dT%H%M%SZ).tar.age"
  tar --numeric-owner --owner=0 --group=0 -C "$stage" -cf - "${MIEMBROS_RESPALDO[@]}" | age -R "$ETC/respaldo.recipients" -o "$out.partial"
  mv -f "$out.partial" "$out"; ( cd "$RESPALDOS" && sha256sum "$(basename "$out")" > "$out.sha256" )
  chgrp "$U_EXPORT" "$out" "$out.sha256"; chmod 0640 "$out" "$out.sha256"
  # Retención: 14 respaldos.
  ls -1t "$RESPALDOS"/sandbox-*.tar.age 2>/dev/null | tail -n +15 | while read -r v; do rm -f -- "$v" "$v.sha256"; done
  rm -rf "$stage"
  if [[ $REANUDAR_APP -eq 1 ]]; then systemctl start pricesmart-sandbox; REANUDAR_APP=0; fi
  log "respaldo: $out"; echo "$out"
}

# ------------------------------------------------------------------------------------------------ verificación y restauración
# Rechaza cualquier sentencia que no sea propia de un volcado de datos de UN esquema: cambios de cuentas, privilegios, otras bases, archivos o comandos del cliente.
validar_volcado() {
  local f=$1
  head -n 3 "$f" | grep -qE '^-- MariaDB dump' || { log "el volcado no tiene la cabecera de mariadb-dump"; return 1; }
  tail -n 1 "$f" | grep -qE '^-- Dump completed' || { log "el volcado está truncado (sin «Dump completed»)"; return 1; }
  local prohibido='^[[:space:]]*\\|^[[:space:]]*(USE|SOURCE|SYSTEM|CONNECT|DELIMITER[[:space:]]+[^;$])\b|\b(CREATE|DROP|ALTER|RENAME)[[:space:]]+(DATABASE|SCHEMA|USER|ROLE|SERVER)\b|\b(GRANT|REVOKE|SET[[:space:]]+PASSWORD|INSTALL[[:space:]]+(PLUGIN|SONAME)|LOAD[[:space:]]+(DATA|XML)|INTO[[:space:]]+(OUTFILE|DUMPFILE)|LOAD_FILE|SHUTDOWN|KILL|FLUSH|PURGE|CHANGE[[:space:]]+MASTER)\b|`mysql`\.|\bmysql\.(user|global_priv|db|tables_priv)\b'
  local hits; hits=$(grep -nEi "$prohibido" "$f" | grep -vE '^[0-9]+:/\*![0-9]+ (SET|DEFINER)' | grep -viE "^[0-9]+:(INSERT INTO|-- )" | head -n 3 || true)
  [[ -z "$hits" ]] || { log "sentencias no permitidas en el volcado: $(printf '%s' "$hits" | cut -c1-160 | tr '\n' ' ')"; return 1; }
}
# Lista del tar de cargas: solo archivos y directorios bajo uploads/, sin rutas absolutas ni «..», y exactamente los archivos declarados en uploads.sha256.
validar_cargas() {
  local d=$1 lista; lista=$(tar -tvf "$d/uploads.tar")
  if awk '{print substr($1,1,1)}' <<< "$lista" | grep -qv '^[d-]$'; then log "el tar de cargas contiene enlaces o archivos especiales"; return 1; fi
  local nombres; nombres=$(tar -tf "$d/uploads.tar")
  if grep -qvE '^uploads(/|$)' <<< "$nombres" || grep -qE '(^|/)\.\.(/|$)|^/' <<< "$nombres"; then log "rutas no permitidas en el tar de cargas"; return 1; fi
  diff <(grep -vE '/$' <<< "$nombres" | grep -v '^uploads$' | sort) <(cut -c67- "$d/uploads.sha256" | sort) >/dev/null || { log "el tar de cargas no coincide con uploads.sha256"; return 1; }
}

# Descifra en un directorio privado, inspecciona el tar ANTES de extraer (solo los miembros esperados, archivos regulares, sin rutas) y valida integridad,
# procedencia (HMAC con la clave de este servidor), identidad (sandbox, esquema, datadir, servidor) y contenido (volcado y cargas). No toca la base ni las cargas.
preparar_respaldo() {   # preparar_respaldo <archivo> <identidad> <servidor_nuevo> <dir_destino>
  local archivo=$1 identidad=$2 nuevo=$3 d=$4
  [[ -f "$archivo" && -f "$identidad" ]] || fallar "uso: <archivo.age> --identidad <clave-age>"
  [[ -f "$archivo.sha256" ]] || fallar "falta $archivo.sha256: no se restaura un respaldo sin su suma"
  ( cd "$(dirname "$archivo")" && sha256sum -c --quiet "$(basename "$archivo").sha256" ) || fallar "la suma del archivo cifrado no coincide (respaldo dañado o alterado)"
  age -d -i "$identidad" -o "$d/paquete.tar" "$archivo" || fallar "no se pudo descifrar el respaldo (clave incorrecta o archivo dañado)"
  local lista; lista=$(tar -tvf "$d/paquete.tar") || fallar "el paquete del respaldo no es un tar válido"
  if awk '{print substr($1,1,1)}' <<< "$lista" | grep -qv '^-$'; then fallar "el respaldo contiene directorios, enlaces o archivos especiales"; fi
  local esperados; esperados=$(printf '%s\n' "${MIEMBROS_RESPALDO[@]}" | sort)
  [[ "$(tar -tf "$d/paquete.tar" | sort)" == "$esperados" ]] || fallar "el respaldo no tiene exactamente los archivos esperados"
  install -d -m 0700 "$d/x"
  tar --no-same-owner --no-same-permissions -xf "$d/paquete.tar" -C "$d/x" -- "${MIEMBROS_RESPALDO[@]}"
  rm -f "$d/paquete.tar"
  [[ -s "$CLAVE_PROCEDENCIA" ]] || fallar "no existe la clave de procedencia $CLAVE_PROCEDENCIA"
  [[ "$(hmac_de "$CLAVE_PROCEDENCIA" "$d/x/SHA256SUMS")" == "$(cat "$d/x/manifest.hmac")" ]] || fallar "procedencia NO verificada: el respaldo no fue generado con la clave de procedencia indicada"
  [[ "$(awk '{print $2}' "$d/x/SHA256SUMS" | sort)" == "$(printf '%s\n' "${MIEMBROS_RESPALDO[@]}" | grep -vxE 'SHA256SUMS|manifest.hmac' | sort)" ]] || fallar "SHA256SUMS no cubre exactamente los archivos del respaldo"
  ( cd "$d/x" && sha256sum -c --quiet SHA256SUMS ) || fallar "el contenido del respaldo no supera la verificación SHA-256"
  local m; m=$(cat "$d/x/manifest.json")
  [[ "$m" == *"\"formato\":2,"* && "$m" == *"\"sandbox\":\"$SANDBOX_ID\""* && "$m" == *"\"esquema\":\"$SCHEMA\""* && "$m" == *"\"datadir\":\"$DATADIR/\""* ]] || fallar "el respaldo es de otro sandbox, esquema o directorio de datos"
  if [[ "$nuevo" == 1 ]]; then
    # Instalación nueva (desastre): sus secretos son NUEVOS, así que isolation.json difiere; se exige la MISMA identidad del sandbox (id y base) que el respaldo.
    /usr/bin/node -e 'const f=(p)=>JSON.parse(require("fs").readFileSync(p,"utf8")); const a=f(process.argv[1]), b=f(process.argv[2]); const k=(x)=>JSON.stringify([x.environment,x.id,x.database]); process.exit(k(a)===k(b)?0:1)' \
      "$d/x/isolation.json" "$SBX/isolation.json" || fallar "el respaldo pertenece a otra instalación (otro sandbox o base en isolation.json)"
  else
    cmp -s "$d/x/isolation.json" "$SBX/isolation.json" || fallar "el respaldo pertenece a otra instalación (isolation.json distinto)"
  fi
  [[ "$(sql_root -e 'SELECT @@datadir')" == "$DATADIR/" ]] || fallar "la MariaDB activa no usa el directorio de datos del sandbox"
  if [[ "$nuevo" != 1 ]]; then
    [[ "$m" == *"\"servidor_uuid\":\"$(instancia_db)\""* && "$m" == *"\"huella_maquina\":\"$(huella_servidor)\""* ]] || fallar "el respaldo se generó en OTRO servidor; para recuperación tras reinstalar use --servidor-nuevo"
  fi
  validar_volcado "$d/x/db.sql" || fallar "el volcado de la base no es válido"
  validar_cargas "$d/x" || fallar "las cargas del respaldo no son válidas"
}

leer_args_respaldo() {   # deja ARCHIVO, IDENTIDAD, NUEVO, CLAVE_PROCEDENCIA (por defecto la de este servidor; tras un desastre, la custodiada fuera)
  ARCHIVO=${1:-}; shift || true; IDENTIDAD=""; NUEVO=0; CLAVE_PROCEDENCIA="$ETC/respaldo-procedencia.key"
  while [[ $# -gt 0 ]]; do case "$1" in
    --identidad) IDENTIDAD=$2; shift 2 ;; --servidor-nuevo) NUEVO=1; shift ;; --clave-procedencia) CLAVE_PROCEDENCIA=$2; shift 2 ;;
    *) fallar "opción desconocida: $1" ;; esac; done
}

verificar_respaldo() {
  exige_root; cargar_config; leer_args_respaldo "$@"
  local d; d=$(mktemp -d); LIMPIAR+=("$d")
  preparar_respaldo "$ARCHIVO" "$IDENTIDAD" "$NUEVO" "$d"
  log "respaldo VÁLIDO: integridad, procedencia, identidad y contenido verificados ($(cat "$d/x/manifest.json"))"
}

# Espera a que la aplicación responda en loopback. Devuelve error (no éxito silencioso) si se agota el plazo: PS_HOST_ESPERA_APP_S segundos (por omisión 120).
esperar_app() {
  local plazo=${PS_HOST_ESPERA_APP_S:-120}; [[ "$plazo" =~ ^[0-9]{1,4}$ ]] || plazo=120
  local fin=$(( SECONDS + plazo ))
  while (( SECONDS < fin )); do curl -fsS -m 5 -o /dev/null "http://127.0.0.1:$APP_PORT/login" 2>/dev/null && return 0; sleep 2; done
  return 1
}

privilegios_cuentas() { local c; for c in "$SCHEMA" "sandbox_api02_homolog_w$N" "sandbox_api02_homolog_m$N" "sandbox_api02_homolog_o$N"; do sql_root -e "SHOW GRANTS FOR '$c'@'127.0.0.1'" | sort; done; }

restaurar() {
  exige_root; cargar_config; leer_args_respaldo "$@"
  recuperar_cuentas
  local d; d=$(mktemp -d); LIMPIAR+=("$d")
  preparar_respaldo "$ARCHIVO" "$IDENTIDAD" "$NUEVO" "$d"   # TODA la validación ocurre antes de detener nada
  local grants_antes; grants_antes=$(privilegios_cuentas)
  log "respaldo válido; deteniendo la aplicación y restaurando $SCHEMA y las cargas"
  # CIERRE-02C — orden (cada paso es DURADERO antes del siguiente): indicador EN_CURSO → intención de bloquear → marca de restauración → detener ambos procesos → bloquear las
  # cuentas de la app, el worker y Operaciones → cero sesiones → PRUEBA de que ninguna puede conectarse. Nada de esto toca los permisos 0700 del directorio privado.
  publicar_indicador EN_CURSO; punto_corte tras-en-curso
  marca_durable "$MARCA_INTENCION"; punto_corte tras-intencion
  marca_durable "$MARCA_RESTAURACION"; punto_corte tras-marca
  systemctl stop pricesmart-sandbox pricesmart-sandbox-ops   # CIERRE-02B: ningún proceso escribe durante la importación
  punto_corte tras-parada
  bloquear_cuentas_runtime || fallar "no se pudieron bloquear las cuentas de ejecución (la marca de restauración incompleta permanece: volver a ejecutar «restaurar»)"
  punto_corte tras-bloqueo
  sin_sesiones_runtime || fallar "quedan sesiones de las cuentas de ejecución: no se importa nada (la marca de restauración incompleta permanece)"
  cuentas_inalcanzables || fallar "una cuenta de ejecución PUDO conectarse estando bloqueada: no se importa nada (la marca de restauración incompleta permanece)"
  punto_corte tras-verificacion
  # Base: cuenta de restauración (solo el esquema + SET USER), cliente en modo --sandbox (sin comandos de sistema ni de archivos), sobre el esquema explícito.
  # PS_HOST_PAUSA_RESTAURACION: SOLO para la prueba de interrupción del CI (pausa con la cuenta ya desbloqueada); inerte si no se define.
  restaurar_db() { if [[ "${PS_HOST_PAUSA_RESTAURACION:-}" =~ ^[0-9]{1,3}$ ]]; then sleep "$PS_HOST_PAUSA_RESTAURACION"; fi; MYSQL_PWD="$(cat "$ETC/restaurador.secret")" mariadb --sandbox --protocol=tcp --host=127.0.0.1 --port="$DB_PORT" --user="$RESTAURADOR_DB" --batch "$SCHEMA" < "$d/x/db.sql"; }
  con_cuenta_desbloqueada "$RESTAURADOR_DB" restaurar_db || fallar "falló la importación de la base (la marca de restauración incompleta permanece: volver a ejecutar «restaurar»)"
  [[ "$(privilegios_cuentas)" == "$grants_antes" ]] || fallar "los privilegios de las cuentas cambiaron durante la restauración: revisar"
  # Cargas: se extraen en privado, se verifican contra uploads.sha256 y solo entonces reemplazan a las actuales.
  install -d -m 0700 "$d/cargas"
  tar --no-same-owner --no-same-permissions -xf "$d/x/uploads.tar" -C "$d/cargas"
  if [[ -s "$d/x/uploads.sha256" ]]; then ( cd "$d/cargas" && sha256sum -c --quiet "$d/x/uploads.sha256" ) || fallar "las cargas extraídas no coinciden con su manifiesto"; fi
  rsync -a --delete "$d/cargas/uploads/" "$SBX/uploads/"
  chown -R "$U_APP:$U_APP" "$SBX/uploads"; find "$SBX/uploads" -type d -exec chmod 0700 {} +; find "$SBX/uploads" -type f -exec chmod 0600 {} +
  sync -f -- "$SBX/uploads"   # las cargas son duraderas ANTES de retirar la marca
  punto_corte tras-importacion
  # Tras la importación: las tres cuentas SIGUEN bloqueadas, sin sesiones y sin poder conectarse (nada pudo escribir durante la importación).
  sin_sesiones_runtime || fallar "aparecieron sesiones de las cuentas de ejecución durante la importación: revisar (la marca permanece)"
  cuentas_inalcanzables || fallar "las cuentas de ejecución dejaron de estar bloqueadas durante la importación: revisar (la marca permanece)"
  desbloquear_cuentas_runtime || fallar "no se pudieron desbloquear las cuentas de ejecución (la marca permanece: volver a ejecutar «restaurar»)"
  punto_corte tras-desbloqueo
  marca_retirar_durable "$MARCA_INTENCION"; punto_corte tras-retirar-intencion
  marca_retirar_durable "$MARCA_RESTAURACION"; punto_corte tras-retirar-marca
  publicar_indicador LIBRE   # solo aquí: base, cargas y cuentas completas; nunca en una ruta de error
  punto_corte tras-libre
  systemctl start pricesmart-sandbox pricesmart-sandbox-ops
  esperar_app || fallar "la base y las cargas se restauraron, pero la aplicación NO respondió en ${PS_HOST_ESPERA_APP_S:-120} s: revisar «journalctl -u pricesmart-sandbox» y ejecutar postcheck antes de darla por recuperada"
  log "restauración terminada y aplicación disponible; ejecutar instalar.sh postcheck"
}

# ------------------------------------------------------------------------------------------------ exportación de respaldos fuera del servidor (sin servicios de pago)
# Cuenta SSH dedicada que SOLO puede LEER el directorio de respaldos (rrsync -ro, «restrict»: sin shell, sin reenvíos, sin pty). El propietario copia desde su equipo:
#   rsync -av -e ssh pricesmart-export@<servidor>: ./respaldos-sandbox/
# Los respaldos viajan ya cifrados con age; el firewall solo admite SSH desde --ssh-desde.
habilitar_exportacion() {
  exige_root; cargar_config
  local clave=""; while [[ $# -gt 0 ]]; do case "$1" in --clave-ssh) clave=$2; shift 2 ;; *) fallar "opción desconocida: $1" ;; esac; done
  [[ "$clave" =~ ^ssh-ed25519\ [A-Za-z0-9+/]{68}(=){0,2}(\ [A-Za-z0-9@._-]{1,64})?$ ]] || fallar "--clave-ssh debe ser una clave PÚBLICA ssh-ed25519"
  command -v rrsync >/dev/null || fallar "falta rrsync (paquete rsync)"
  getent group "$U_EXPORT" >/dev/null || groupadd --system "$U_EXPORT"
  id "$U_EXPORT" >/dev/null 2>&1 || useradd --system --gid "$U_EXPORT" --home-dir "/var/lib/$U_EXPORT" --create-home --shell /bin/sh "$U_EXPORT"
  usermod -p '*' "$U_EXPORT"   # sin contraseña válida (solo clave); no «passwd -l», que sin PAM también impediría la clave
  install -d -o root -g "$U_EXPORT" -m 0750 "/var/lib/$U_EXPORT/.ssh"
  printf 'restrict,command="%s -ro %s/" %s\n' "$(command -v rrsync)" "$RESPALDOS" "$clave" > "/var/lib/$U_EXPORT/.ssh/authorized_keys"
  chown root:"$U_EXPORT" "/var/lib/$U_EXPORT/.ssh/authorized_keys"; chmod 0640 "/var/lib/$U_EXPORT/.ssh/authorized_keys"
  chgrp "$U_EXPORT" "$RESPALDOS" "$RESPALDOS"/*.age "$RESPALDOS"/*.sha256 2>/dev/null || true; chmod 0750 "$RESPALDOS"; chmod 0640 "$RESPALDOS"/*.age "$RESPALDOS"/*.sha256 2>/dev/null || true
  log "exportación habilitada (solo lectura) para la clave indicada: rsync -av -e ssh $U_EXPORT@<servidor>: ./respaldos-sandbox/"
}

dependencias() { exige_root; fase_paquetes; verificar_herramientas; }

# ------------------------------------------------------------------------------------------------ API-18G: actualización y reversión PUNTUALES del host
# Alcance (lo único que se captura, se cambia y se revierte): los scripts de $HOSTDIR, las unidades systemd del host, los drop-ins de la compuerta y el enlace
# /usr/local/sbin/pricesmart-sandbox. NUNCA: base de datos, /etc/pricesmart-sandbox (configuración, secretos y claves), firewall, respaldos ni la aplicación compilada.
HOST_PREVIO="$ESTADO/host-previo"; HOST_ACT_ENCURSO="$ESTADO/host-actualizacion-en-curso"; ENLACE_HOST=/usr/local/sbin/pricesmart-sandbox
rutas_host_afectadas() {   # rutas ABSOLUTAS, fuera de $HOSTDIR, que la actualización puede crear o cambiar
  local u d
  for u in "${UNIDADES_HOST[@]}"; do echo "/etc/systemd/system/$u"; done
  for d in pricesmart-sandbox pricesmart-sandbox-ops; do echo "/etc/systemd/system/$d.service.d/20-arranque-seguro.conf"; done
}
ruta_viva() { case "$1" in host/*) echo "$HOSTDIR/${1#host/}" ;; *) echo "/$1" ;; esac; }   # ruta dentro de la captura → ruta real
host_ya_actualizado() {   # 0 si los scripts y unidades instalados ya son los de esta copia del repositorio
  local f u
  diff -rq "$DIR_SCRIPT" "$HOSTDIR" >/dev/null 2>&1 || return 1
  for u in "${UNIDADES_HOST[@]}"; do cmp -s "$DIR_SCRIPT/systemd/$u" "/etc/systemd/system/$u" || return 1; done
  for f in pricesmart-sandbox pricesmart-sandbox-ops; do [[ -f "/etc/systemd/system/$f.service.d/20-arranque-seguro.conf" ]] || return 1; done
}
capturar_host() {   # captura ATÓMICA (se arma en un directorio temporal y se renombra al final) con manifiesto SHA-256
  local ts dest tmp r
  ts=$(date -u +%Y%m%dT%H%M%SZ); while [[ -e "$HOST_PREVIO/$ts" ]]; do sleep 1; ts=$(date -u +%Y%m%dT%H%M%SZ); done   # nombre único (resolución de 1 s)
  dest="$HOST_PREVIO/$ts"; tmp="$HOST_PREVIO/.tmp-$ts"
  install -d -m 0700 "$HOST_PREVIO"; rm -rf -- "$tmp"; install -d -m 0700 "$tmp/host"; chmod 0700 "$tmp"   # install -d no aplica -m a los directorios intermedios
  rsync -a "$HOSTDIR/" "$tmp/host/"
  : > "$tmp/ausentes.txt"
  while read -r r; do
    if [[ -e "$r" ]]; then install -D -m 0644 "$r" "$tmp${r}"; else printf '%s\n' "${r#/}" >> "$tmp/ausentes.txt"; fi
  done < <(rutas_host_afectadas)
  readlink "$ENLACE_HOST" > "$tmp/enlace.txt" 2>/dev/null || : > "$tmp/enlace.txt"
  ( cd "$tmp" && { find host etc -type f -print0 2>/dev/null || true; } | sort -z | xargs -0 -r sha256sum > manifiesto.sha256 )
  [[ -s "$tmp/manifiesto.sha256" ]] || { rm -rf -- "$tmp"; fallar "la captura previa quedó vacía: no se actualiza"; }
  ( cd "$tmp" && sha256sum -c --quiet manifiesto.sha256 ) || { rm -rf -- "$tmp"; fallar "la captura previa no verifica: no se actualiza"; }
  sync -- "$tmp" 2>/dev/null || true; mv -- "$tmp" "$dest"; sync_ruta "$HOST_PREVIO"
  log "captura previa: $dest ($(wc -l < "$dest/manifiesto.sha256") archivos, manifiesto SHA-256)"
}
actualizar_host() {
  exige_root; cargar_config
  hecho instalacion || fallar "no hay una instalación completa de este sandbox: «actualizar-host» solo actualiza un host ya instalado"
  [[ "$DIR_SCRIPT" != "$(readlink -f "$HOSTDIR")" ]] || fallar "ejecutar el instalador de la copia NUEVA del repositorio (no el instalado en $HOSTDIR)"
  [[ -f "$DIR_SCRIPT/systemd/pricesmart-sandbox-cuentas.service" && -f "$DIR_SCRIPT/versiones.env" ]] || fallar "la copia del repositorio no contiene el instalador del host"
  [[ ! -e "$MARCA_RESTAURACION" ]] || fallar "hay una restauración incompleta: ejecutar de nuevo «restaurar» antes de actualizar"
  mariadb_activa || fallar "MariaDB no está activa"
  recuperar_cuentas
  # Captura SOLO si hay algo que cambiar y no hay una actualización a medias (si la hay, la captura de esa ejecución ya existe y el estado vivo es mixto: no se vuelve a capturar).
  if [[ -e "$HOST_ACT_ENCURSO" ]]; then log "AVISO: una actualización anterior quedó a medias: se completa (la captura previa de esa ejecución se conserva; «revertir-host» la restaura)"
  elif host_ya_actualizado; then log "el host ya tiene esta versión: sin captura nueva (se verifican la compuerta y el indicador)"
  else capturar_host; : > "$HOST_ACT_ENCURSO"; sync_ruta "$ESTADO"; fi
  punto_corte act-capturado
  log "actualización del host: scripts y unidades (base, configuración, claves, firewall, respaldos y aplicación NO se tocan)"
  rsync -a --delete "$DIR_SCRIPT/" "$HOSTDIR/"; chown -R root:root "$HOSTDIR"; chmod -R go-w "$HOSTDIR"; chmod 0755 "$HOSTDIR/instalar.sh"
  ln -sfn "$HOSTDIR/instalar.sh" "$ENLACE_HOST"
  punto_corte act-hostdir
  instalar_unidades_host
  punto_corte act-unidades
  reconciliar_indicador
  publicar_arranque_seguro actualizacion || fallar "las cuentas administrativas no están confirmadas como bloqueadas: ejecutar «pricesmart-sandbox bloquear-admin» y revisar"
  rm -f -- "$HOST_ACT_ENCURSO"; sync_ruta "$ESTADO"
  log "host actualizado. La app y Operaciones siguen como estaban (sin reinicio). Siguiente paso: instalar.sh postcheck"
}
revertir_host() {   # revertir_host [<captura>]: restaura scripts y unidades a su estado PREVIO a «actualizar-host». Con el cerrojo; sin tocar nada más.
  exige_root; cargar_config
  hecho instalacion || fallar "no hay una instalación completa de este sandbox"
  local nombre=${1:-} cap p sha vivo n=0 ausentes=() r
  if [[ -n "$nombre" ]]; then [[ "$nombre" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || fallar "nombre de captura inválido"; cap="$HOST_PREVIO/$nombre"
  else cap=$(find "$HOST_PREVIO" -mindepth 1 -maxdepth 1 -type d -name '2*' 2>/dev/null | sort | tail -n 1); fi
  [[ -n "$cap" && -d "$cap" ]] || fallar "no hay captura previa en $HOST_PREVIO: nada que revertir"
  [[ ! -L "$cap" && "$(stat -c '%u %a' "$cap")" == "0 700" ]] || fallar "la captura $cap no es de root con permisos 0700: no se usa"
  ( cd "$cap" && sha256sum -c --quiet manifiesto.sha256 ) || fallar "la captura $cap NO coincide con su manifiesto SHA-256 (alterada o dañada): no se revierte nada"
  log "reversión puntual desde $cap (solo scripts y unidades del host)"
  : > "$HOST_ACT_ENCURSO"; sync_ruta "$ESTADO"
  rsync -a --delete "$cap/host/" "$HOSTDIR/"; chown -R root:root "$HOSTDIR"; chmod -R go-w "$HOSTDIR"
  punto_corte rev-hostdir
  while read -r r; do
    if grep -qxF "${r#/}" "$cap/ausentes.txt"; then rm -f -- "$r"; else install -D -m 0644 "$cap${r}" "$r"; fi
  done < <(rutas_host_afectadas)
  if [[ -s "$cap/enlace.txt" ]]; then ln -sfn "$(cat "$cap/enlace.txt")" "$ENLACE_HOST"; else rm -f -- "$ENLACE_HOST"; fi
  systemctl daemon-reload
  retirar_arranque_seguro   # las unidades anteriores no usan la compuerta
  # Validación posterior: cada archivo capturado, byte a byte (SHA-256), y nada de más en $HOSTDIR ni en las rutas afectadas.
  while read -r sha p; do
    vivo=$(ruta_viva "$p"); [[ -f "$vivo" && "$(sha256sum "$vivo" | cut -d' ' -f1)" == "$sha" ]] || fallar "validación posterior: $vivo no coincide con la captura"
    n=$((n+1))
  done < "$cap/manifiesto.sha256"
  mapfile -t ausentes < "$cap/ausentes.txt"
  for r in "${ausentes[@]}"; do [[ -z "$r" || ! -e "/$r" ]] || fallar "validación posterior: /$r debería estar ausente"; done
  [[ "$(find "$HOSTDIR" -type f | wc -l)" == "$(grep -c ' host/' "$cap/manifiesto.sha256")" ]] || fallar "validación posterior: $HOSTDIR tiene archivos que la captura no tiene"
  rm -f -- "$HOST_ACT_ENCURSO"; sync_ruta "$ESTADO"
  log "reversión completa: $n archivos verificados contra el manifiesto. La app y Operaciones siguen como estaban (sin reinicio). Siguiente paso: postcheck de la versión anterior"
}

cmd=${1:-}; shift || true
# Toman el cerrojo todas las operaciones que modifican el sandbox. NO lo toman: preflight, postcheck y verificar-respaldo (solo lectura) ni desbloquear-firewall,
# que es la vía de EMERGENCIA desde la consola y debe funcionar aunque otra operación haya quedado colgada.
case "$cmd" in instalar|estado|respaldo|restaurar|habilitar-exportacion|bloquear-admin|reactivar-firewall|dependencias|reconciliar-indicador|actualizar-host|revertir-host) exige_root; tomar_cerrojo "$cmd" ;; esac
case "$cmd" in
  preflight) leer_opciones "$@"; exige_root; cargar_config; preflight ;;
  instalar) leer_opciones "$@"; instalar ;;
  postcheck) leer_opciones "$@"; postcheck ;;
  estado) estado ;;
  respaldo) respaldo ;;
  verificar-respaldo) verificar_respaldo "$@" ;;
  restaurar) restaurar "$@" ;;
  habilitar-exportacion) habilitar_exportacion "$@" ;;
  bloquear-admin)   # API-18G: la compuerta de arranque se retira ANTES de intentar y solo se publica si el bloqueo queda VERIFICADO (cierra en falso)
    retirar_arranque_seguro
    mariadb_activa || fallar "MariaDB no está activa"
    : > "$MARCA_CUENTAS"
    bloquear_cuentas || fallar "no se pudo bloquear o quedan sesiones administrativas abiertas"
    publicar_arranque_seguro "${PS_HOST_ORIGEN_ARRANQUE:-manual}" || fallar "el bloqueo no quedó verificado: la aplicación no podrá arrancar"
    log "cuentas administrativas bloqueadas y sin sesiones abiertas (compuerta de arranque publicada)" ;;
  actualizar-host) actualizar_host ;;
  revertir-host) revertir_host "$@"; exit $? ;;   # `exit` ya leído: el rsync reemplaza este archivo (rename), pero el shell no debe seguir leyéndolo
  compuerta-vigente) exige_root; cargar_config; compuerta_vigente ;;
  desbloquear-firewall) desbloquear_firewall ;;
  reactivar-firewall) reactivar_firewall ;;
  dependencias) dependencias ;;
  reconciliar-indicador) cargar_config; reconciliar_indicador ;;
  indicador-coherente) exige_root; cargar_config; indicador_coherente ;;
  *) sed -n '2,37p' "$0" >&2; exit 2 ;;
esac
