#!/usr/bin/env bash
# PRICESMART — instalador del HOST del sandbox de homologación (Ubuntu 24.04, arm64 o x86-64). Idempotente: se puede volver a ejecutar y reanuda lo pendiente.
#
# Reutiliza SIN duplicar:
#   · scripts/ci/pricesmart-homologation/provision.mjs (API-26): plan (nginx, systemd, MariaDB, plantilla de entorno, monitoreo), init-secrets, apply, finalize, status,
#     verify-exposure. Toda la lógica de esquema, cuentas de mínimo privilegio, marcadores de aprovisionamiento y comprobaciones previas a exponer vive allí.
#   · El arranque real del runtime (src/instrumentation.ts → homologation/boot.ts) y su compuerta: el sandbox queda con PRICESMART_RUNTIME_MODE=DISABLED.
# Este script SOLO añade lo que es del sistema operativo: paquetes fijados y verificados, usuarios y directorios, la instancia MariaDB dedicada, la compilación aislada,
# la instalación de los archivos generados por `plan`, TLS provisional, firewall, respaldos cifrados, monitoreo y las comprobaciones del host.
#
# Uso (como root):
#   instalar.sh preflight  [opciones]   comprobaciones de solo lectura del host
#   instalar.sh instalar   [opciones]   instala o completa la instalación (idempotente)
#   instalar.sh postcheck               comprobaciones posteriores (salida JSON; código 1 si alguna falla)
#   instalar.sh estado                  fases completadas y estado del aprovisionamiento
#   instalar.sh respaldo                respaldo cifrado con age (exige destinatario configurado)
#   instalar.sh restaurar <archivo.age> --identidad <clave-age>   restaura la base del sandbox desde un respaldo verificado
# Opciones de `instalar` (la primera ejecución las guarda en /etc/pricesmart-sandbox/instalador.conf; después se reutilizan y no pueden cambiarse sin reinstalar):
#   --n <id>              identificador del sandbox [a-z0-9]{1,16} (por defecto sbx1)
#   --hostname <dns>      nombre del sandbox para nginx/TLS (por defecto sandbox-pricesmart.invalid: no resoluble a propósito)
#   --allow <cidr,...>    allowlist del proxy (por defecto 127.0.0.1/32: NADIE de fuera, ni siquiera con el puerto abierto)
#   --ssh-desde <cidr>    origen permitido para SSH en el firewall del host (obligatorio salvo --ci)
#   --club <ref>          referencia SINTÉTICA del club de origen (por defecto CLUB-SINTETICO-01; el valor real depende de PriceSmart)
#   --fuente <dir>        copia del repositorio a instalar (por defecto, el repositorio que contiene este script)
#   --respaldo-destinatario <age1...>   clave PÚBLICA age para cifrar respaldos (la privada nunca debe estar en este servidor)
#   --swap <MB>           crea un archivo de intercambio si el host no tiene (por defecto 2048 si la RAM es < 8 GB; 0 = no crear)
#   --ci                  modo laboratorio de CI: no carga el firewall (solo valida su sintaxis) ni crea swap
set -Eeuo pipefail
umask 077

DIR_SCRIPT="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
# shellcheck source=versiones.env
. "$DIR_SCRIPT/versiones.env"

ROOT=/opt/pricesmart-sandbox; APP=$ROOT/app; SBX=$ROOT/sandbox; HOSTDIR=$ROOT/host
ETC=/etc/pricesmart-sandbox; ESTADO=/var/lib/pricesmart-sandbox-instalador; BUILD=/var/lib/pricesmart-build
RESPALDOS=/var/backups/pricesmart-sandbox; DATADIR=/var/lib/pricesmart-sandbox-mysql; LOGDB=/var/log/pricesmart-sandbox-mysql
U_APP=pricesmart-sandbox; U_BUILD=pricesmart-build; ADMIN_DB=pricesmart_instalador; APP_PORT=3100; DB_PORT=3306
ACK_APROVISIONAR='CONFIRMO-APROVISIONAR-SANDBOX-HOMOLOGACION-AISLADO'

log() { printf '[pricesmart-host] %s\n' "$*" >&2; }
fallar() { printf '[pricesmart-host] ERROR: %s\n' "$*" >&2; exit 1; }
hecho() { [[ -f "$ESTADO/fases/$1.ok" ]]; }
marcar() { install -d -m 0700 "$ESTADO/fases"; date -u +%FT%TZ > "$ESTADO/fases/$1.ok"; }
arq() { case "$(uname -m)" in aarch64|arm64) echo arm64 ;; x86_64|amd64) echo x64 ;; *) echo "no-soportada:$(uname -m)" ;; esac; }
exige_root() { [[ $EUID -eq 0 ]] || fallar "ejecutar como root (sudo)"; }
sql_root() { mariadb --protocol=socket --user=root --batch --skip-column-names "$@"; }

# ------------------------------------------------------------------------------------------------ configuración persistente
N=""; HOSTNAME_SBX=""; ALLOW=""; SSH_DESDE=""; CLUB=""; FUENTE=""; DESTINATARIO=""; SWAP_MB=""; CI=0
leer_opciones() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --n) N="$2"; shift 2 ;; --hostname) HOSTNAME_SBX="$2"; shift 2 ;; --allow) ALLOW="$2"; shift 2 ;; --ssh-desde) SSH_DESDE="$2"; shift 2 ;;
      --club) CLUB="$2"; shift 2 ;; --fuente) FUENTE="$2"; shift 2 ;; --respaldo-destinatario) DESTINATARIO="$2"; shift 2 ;; --swap) SWAP_MB="$2"; shift 2 ;;
      --ci) CI=1; shift ;; *) fallar "opción desconocida: $1" ;;
    esac
  done
}
cargar_config() {
  local f="$ETC/instalador.conf"
  if [[ -f "$f" ]]; then
    local gN gH gA gS gC gCI
    gN=$(sed -n 's/^N=//p' "$f"); gH=$(sed -n 's/^HOSTNAME_SBX=//p' "$f"); gA=$(sed -n 's/^ALLOW=//p' "$f"); gS=$(sed -n 's/^SSH_DESDE=//p' "$f"); gC=$(sed -n 's/^CLUB=//p' "$f"); gCI=$(sed -n 's/^CI=//p' "$f")
    for par in "N:$gN" "HOSTNAME_SBX:$gH" "ALLOW:$gA" "SSH_DESDE:$gS" "CLUB:$gC"; do
      local k=${par%%:*} v=${par#*:}; local actual=${!k}
      [[ -z "$actual" || "$actual" == "$v" ]] || fallar "$k ya instalado como «$v»; no se cambia en una reinstalación (ver procedimiento)"
      printf -v "$k" '%s' "$v"
    done
    [[ $CI -eq 1 || "$gCI" != "1" ]] || CI=1
  fi
  N=${N:-sbx1}; HOSTNAME_SBX=${HOSTNAME_SBX:-sandbox-pricesmart.invalid}; ALLOW=${ALLOW:-127.0.0.1/32}; CLUB=${CLUB:-CLUB-SINTETICO-01}
  FUENTE=${FUENTE:-$(cd "$DIR_SCRIPT/../../.." && pwd)}
  FUENTE=$(readlink -f "$FUENTE")
  [[ "$N" =~ ^[a-z0-9]{1,16}$ ]] || fallar "--n inválido"
  [[ "$HOSTNAME_SBX" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ ]] || fallar "--hostname inválido"
  [[ "$ALLOW" =~ ^[0-9a-fA-F:./,]+$ ]] || fallar "--allow inválido"
  [[ "$CLUB" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$ ]] || fallar "--club inválido"
  if [[ $CI -eq 0 ]]; then [[ "$SSH_DESDE" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || fallar "--ssh-desde <cidr IPv4> es obligatorio (origen permitido para SSH)"; fi
  SCHEMA="sandbox_api02_homolog_$N"; SANDBOX_ID="homolog-$N"
}
guardar_config() {
  install -d -m 0750 "$ETC"
  [[ -f "$ETC/instalador.conf" ]] && return 0
  printf 'N=%s\nHOSTNAME_SBX=%s\nALLOW=%s\nSSH_DESDE=%s\nCLUB=%s\nCI=%s\n' "$N" "$HOSTNAME_SBX" "$ALLOW" "$SSH_DESDE" "$CLUB" "$CI" > "$ETC/instalador.conf"
  chmod 0600 "$ETC/instalador.conf"
}

# ------------------------------------------------------------------------------------------------ preflight (solo lectura)
preflight() {
  local ok=1 nota
  . /etc/os-release 2>/dev/null || true
  [[ "${ID:-}" == ubuntu && "${VERSION_CODENAME:-}" == "$PS_HOST_UBUNTU_CODENAME" ]] || { log "FALLA: se requiere Ubuntu 24.04 ($PS_HOST_UBUNTU_CODENAME); encontrado ${PRETTY_NAME:-desconocido}"; ok=0; }
  [[ "$(arq)" == arm64 || "$(arq)" == x64 ]] || { log "FALLA: arquitectura $(arq)"; ok=0; }
  [[ -d /run/systemd/system ]] || { log "FALLA: systemd no es el sistema de inicio"; ok=0; }
  local mem_mb disco_mb cpus
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo); cpus=$(nproc); disco_mb=$(df -Pm / | awk 'NR==2 {print $4}')
  (( mem_mb >= 3500 )) || { log "FALLA: memoria ${mem_mb} MB (< 3500)"; ok=0; }
  (( disco_mb >= 15000 )) || { log "FALLA: disco libre ${disco_mb} MB (< 15000)"; ok=0; }
  # Nunca sobre producción ni sobre el hosting compartido: el host debe ser exclusivo.
  for marca in /home/*/domains /usr/local/lsws /etc/hostinger /var/lib/mysql/u[0-9]*_*; do [[ -e $marca ]] && { log "FALLA: indicio de hosting compartido o de producción ($marca)"; ok=0; }; done
  if ss -ltnH "sport = :$DB_PORT" 2>/dev/null | grep -q . && ! systemctl is-active --quiet mariadb 2>/dev/null; then log "FALLA: el puerto $DB_PORT está ocupado por otro proceso"; ok=0; fi
  # Bases de datos (directorios) en la instancia por omisión distintas de las del sistema ⇒ la máquina ya tiene otro uso.
  if [[ -d /var/lib/mysql && -n "$(find /var/lib/mysql -mindepth 1 -maxdepth 1 -type d ! -name mysql ! -name performance_schema ! -name sys ! -name '#*' 2>/dev/null)" ]]; then
    log "FALLA: /var/lib/mysql contiene bases de otro uso; el sandbox exige una instancia dedicada"; ok=0
  fi
  if dpkg -s nodejs >/dev/null 2>&1; then log "FALLA: el paquete nodejs del sistema está instalado (versión no compatible y conflicto con /usr/bin/node)"; ok=0; fi
  if (( mem_mb < 8000 )) && [[ -z "$(swapon --noheadings 2>/dev/null)" ]]; then nota="sin swap: se recomienda --swap 2048 (la compilación de Next.js usa >2 GB en picos)"; log "AVISO: $nota"; fi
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

fase_paquetes() {
  hecho paquetes && return 0
  log "paquetes del sistema"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q --no-install-recommends ca-certificates curl gnupg nginx nftables age openssl xz-utils rsync iproute2 time >/dev/null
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

fase_usuarios() {
  log "usuarios y directorios"
  getent group "$U_APP" >/dev/null || groupadd --system "$U_APP"
  id "$U_APP" >/dev/null 2>&1 || useradd --system --gid "$U_APP" --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "$U_APP"
  id "$U_BUILD" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$BUILD" --create-home --shell /usr/sbin/nologin "$U_BUILD"
  install -d -o root -g "$U_APP" -m 0750 "$ROOT" "$APP" "$SBX"
  install -d -o root -g root -m 0755 "$HOSTDIR"
  install -d -o "$U_APP" -g "$U_APP" -m 0700 "$SBX/uploads"
  install -d -o root -g root -m 0750 "$ETC"; install -d -o root -g root -m 0700 "$ETC/tls" "$ESTADO" "$RESPALDOS"
  install -d -o "$U_BUILD" -g "$U_BUILD" -m 0700 "$BUILD"
  rsync -a --delete "$DIR_SCRIPT/" "$HOSTDIR/"; chown -R root:root "$HOSTDIR"; chmod -R go-w "$HOSTDIR"
  ln -sfn "$HOSTDIR/instalar.sh" /usr/local/sbin/pricesmart-sandbox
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
  fi
  systemctl enable mariadb >/dev/null
  if [[ $cambio -eq 1 ]] || ! systemctl is-active --quiet mariadb; then systemctl restart mariadb; fi
  [[ "$(sql_root -e 'SELECT @@datadir')" == "$DATADIR/" ]] || fallar "MariaDB no usa el directorio de datos dedicado"
  # Cuenta ADMINISTRATIVA del aprovisionamiento (solo 127.0.0.1). Queda BLOQUEADA salvo durante el aprovisionamiento.
  if [[ ! -s "$ETC/instalador-admin.secret" ]]; then openssl rand -hex 32 > "$ETC/instalador-admin.secret"; chmod 0600 "$ETC/instalador-admin.secret"; fi
  local pw; pw=$(cat "$ETC/instalador-admin.secret")
  sql_root -e "CREATE USER IF NOT EXISTS '$ADMIN_DB'@'127.0.0.1' IDENTIFIED BY '$pw' ACCOUNT LOCK; ALTER USER '$ADMIN_DB'@'127.0.0.1' IDENTIFIED BY '$pw'; GRANT ALL PRIVILEGES ON *.* TO '$ADMIN_DB'@'127.0.0.1' WITH GRANT OPTION;"
  sql_root -e "ALTER USER '$ADMIN_DB'@'127.0.0.1' ACCOUNT LOCK"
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
  # Publicación: código de root, legible por el grupo de la aplicación, sin escritura para el runtime.
  cp -f "$BUILD"/medida-*.txt "$ESTADO/" 2>/dev/null || true
  rsync -a --delete --exclude '.env*' --exclude '.next/cache' "$BUILD/src/" "$APP/"
  endurecer_app
  echo "$sha" > "$ESTADO/app.sha"
}

# Código publicado: de root, legible por el grupo de la app, sin escritura para nadie más. Se reaplica tras el aprovisionamiento porque provision.mjs (root) puede
# dejar temporales de herramientas (p. ej. node_modules/.vite-temp, creado con permisos amplios: detectado en el CI del host).
endurecer_app() {
  rm -rf "$APP/node_modules/.vite-temp" "$APP/node_modules/.cache"
  chown -R root:"$U_APP" "$APP"; chmod -R u=rwX,g=rX,o= "$APP"
}

con_admin_desbloqueada() {   # ejecuta "$@" con la cuenta administrativa desbloqueada y la vuelve a bloquear SIEMPRE
  sql_root -e "ALTER USER '$ADMIN_DB'@'127.0.0.1' ACCOUNT UNLOCK"
  local rc=0; "$@" || rc=$?
  sql_root -e "ALTER USER '$ADMIN_DB'@'127.0.0.1' ACCOUNT LOCK" || true
  return $rc
}
provision() {   # provision.mjs con un entorno MÍNIMO (sin marcas de producción ni de laboratorio)
  local cmd=$1; shift
  ( cd "$APP" && env -i PATH=/usr/bin:/bin HOME=/nonexistent PS_HOMOLOG_ADMIN_USER="$ADMIN_DB" PS_HOMOLOG_ADMIN_PASSWORD="$(cat "$ETC/instalador-admin.secret")" \
      PS_HOMOLOG_PROVISION_ACK="$ACK_APROVISIONAR" PS_HOMOLOG_APP_PASSWORD="${PS_APP_PW:-}" PS_HOMOLOG_WORKER_PASSWORD="${PS_WORKER_PW:-}" PS_HOMOLOG_MONITOR_PASSWORD="${PS_MONITOR_PW:-}" \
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
  PS_APP_PW=$(sed -n 's/^DB_PASSWORD=//p' "$ETC/secretos.env"); PS_WORKER_PW=$(cat "$ETC/worker.secret"); PS_MONITOR_PW=$(cat "$ETC/monitor.secret")
  local st; st=$(con_admin_desbloqueada estado_aprov)
  log "estado del aprovisionamiento: $st"
  case "$st" in
    COMPLETE) ;;
    ABSENT) con_admin_desbloqueada provision apply --execute >/dev/null; con_admin_desbloqueada provision finalize --root "$SBX" --secrets-env "$ETC/secretos.env" >/dev/null ;;
    APPLIED) con_admin_desbloqueada provision finalize --root "$SBX" --secrets-env "$ETC/secretos.env" >/dev/null ;;
    *) fallar "aprovisionamiento en estado $st: requiere recuperación manual (ver docs: «Instalación incompleta»); no se destruye nada automáticamente" ;;
  esac
  st=$(con_admin_desbloqueada estado_aprov); [[ "$st" == COMPLETE ]] || fallar "el aprovisionamiento terminó en $st"
  unset PS_APP_PW PS_WORKER_PW PS_MONITOR_PW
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

fase_servicios() {
  log "servicios (systemd, nginx, respaldo y monitoreo)"
  local plan=$ETC/plan
  install -m 0644 "$plan/pricesmart-sandbox.service" /etc/systemd/system/pricesmart-sandbox.service
  install -m 0644 "$plan/nginx-pricesmart-sandbox.conf" /etc/nginx/sites-available/pricesmart-sandbox.conf
  install -m 0644 "$plan/pricesmart-sandbox-proxy.conf" /etc/nginx/pricesmart-sandbox-proxy.conf
  ln -sfn /etc/nginx/sites-available/pricesmart-sandbox.conf /etc/nginx/sites-enabled/pricesmart-sandbox.conf
  rm -f /etc/nginx/sites-enabled/default
  nginx -t -q || fallar "configuración de nginx inválida"
  for u in pricesmart-sandbox-respaldo.service pricesmart-sandbox-respaldo.timer pricesmart-sandbox-monitoreo.service pricesmart-sandbox-monitoreo.timer; do install -m 0644 "$HOSTDIR/systemd/$u" "/etc/systemd/system/$u"; done
  systemctl daemon-reload
  systemctl enable --now nginx >/dev/null; systemctl reload nginx
  systemctl enable pricesmart-sandbox >/dev/null; systemctl restart pricesmart-sandbox
  systemctl enable --now pricesmart-sandbox-monitoreo.timer >/dev/null
  if [[ -s "$ETC/respaldo.recipients" ]]; then systemctl enable --now pricesmart-sandbox-respaldo.timer >/dev/null; else log "AVISO: sin destinatario age (--respaldo-destinatario): respaldo automático NO activado"; fi
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$APP_PORT/login" 2>/dev/null && break; sleep 2; done
}

fase_firewall() {
  local f=/etc/nftables.d/pricesmart-sandbox.nft
  install -d -m 0755 /etc/nftables.d
  sed -e "s#@SSH_DESDE@#${SSH_DESDE:-127.0.0.1/32}#g" "$HOSTDIR/nftables-sandbox.nft.in" > "$f.nuevo"; chmod 0644 "$f.nuevo"
  nft -c -f "$f.nuevo" || fallar "reglas de firewall inválidas"
  mv -f "$f.nuevo" "$f"
  if [[ $CI -eq 1 ]]; then log "CI: firewall validado (nft -c), NO cargado"; return 0; fi
  grep -q 'include "/etc/nftables.d/pricesmart-sandbox.nft"' /etc/nftables.conf || echo 'include "/etc/nftables.d/pricesmart-sandbox.nft"' >> /etc/nftables.conf
  nft -f "$f"; systemctl enable nftables >/dev/null
  log "firewall cargado: entrada solo SSH desde $SSH_DESDE; 80/443 CERRADOS (se abren solo con la aprobación de exposición)"
}

instalar() {
  exige_root; cargar_config
  [[ -f "$FUENTE/package.json" && -f "$FUENTE/scripts/ci/pricesmart-homologation/provision.mjs" ]] || fallar "--fuente debe ser una copia del repositorio (no se encontró provision.mjs en $FUENTE)"
  preflight; guardar_config
  [[ -n "$DESTINATARIO" ]] && { [[ "$DESTINATARIO" =~ ^age1[0-9a-z]{58}$ ]] || fallar "destinatario age inválido"; echo "$DESTINATARIO" > "$ETC/respaldo.recipients"; chmod 0644 "$ETC/respaldo.recipients"; }
  fase_swap; fase_paquetes; fase_usuarios; fase_tls; fase_mariadb; fase_app; fase_aprovisionar; fase_entorno; fase_servicios; fase_firewall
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
postcheck() {
  exige_root; cargar_config
  local res=() fallas=0
  # Cada comprobación: salida descartada; su diagnóstico (stderr, sin secretos) solo se muestra si falla.
  chk() { local id=$1; shift; local err; err=$(mktemp); if "$@" >/dev/null 2>"$err"; then res+=("{\"id\":\"$id\",\"ok\":true}"); else res+=("{\"id\":\"$id\",\"ok\":false}"); fallas=$((fallas+1)); log "FALLA $id"; head -c 800 "$err" >&2 || true; fi; rm -f "$err"; }
  chk MARIADB_VERSION_EXACTA bash -c "/usr/sbin/mariadbd --version | grep -q ' Ver ${PS_HOST_MARIADB_VERSION}-MariaDB'"
  chk MARIADB_SOLO_LOOPBACK bash -c "ss -ltnH 'sport = :$DB_PORT' | awk '{print \$4}' | grep -qv '^127.0.0.1:' && exit 1; ss -ltnH 'sport = :$DB_PORT' | grep -q '127.0.0.1:$DB_PORT'"
  chk MARIADB_DATADIR_DEDICADO bash -c "[[ \"\$(mariadb --protocol=socket -uroot -N -e 'SELECT @@datadir')\" == '$DATADIR/' ]]"
  chk APROVISIONAMIENTO_COMPLETO bash -c "mariadb --protocol=socket -uroot -N -e \"SELECT COUNT(*) FROM \\\`$SCHEMA\\\`.ps_homolog_provisioning WHERE state <> 'COMPLETE'\" | grep -qx 0 && mariadb --protocol=socket -uroot -N -e \"SELECT COUNT(*) FROM \\\`$SCHEMA\\\`.ps_homolog_provisioning WHERE step IN ('bootstrap','finalize') AND state='COMPLETE'\" | grep -qx 2"
  chk CUENTA_ADMIN_BLOQUEADA bash -c "mariadb --protocol=socket -uroot -N -e \"SHOW CREATE USER '$ADMIN_DB'@'127.0.0.1'\" | grep -q 'ACCOUNT LOCK'"
  chk NODE_VERSION_FIJADA bash -c "[[ \"\$(/usr/bin/node --version)\" == '$PS_HOST_NODE_VERSION' ]]"
  chk SERVICIO_APP_ACTIVO systemctl is-active --quiet pricesmart-sandbox
  chk SERVICIO_APP_NO_ROOT bash -c "[[ \"\$(systemctl show -p User --value pricesmart-sandbox)\" == '$U_APP' ]]"
  chk APP_SOLO_LOOPBACK bash -c "ss -ltnH 'sport = :$APP_PORT' | grep -q '127.0.0.1:$APP_PORT' && ! ss -ltnH 'sport = :$APP_PORT' | awk '{print \$4}' | grep -qv '^127.0.0.1:'"
  chk RUNTIME_DISABLED_503 bash -c "curl -s -o /tmp/ps-resp.json -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:$APP_PORT/api/integrations/pricesmart/v1/orders | grep -qx 503 && grep -q '\"code\":\"DISABLED\"' /tmp/ps-resp.json"
  chk ENTORNO_0600_ROOT bash -c "[[ \"\$(stat -c '%a %U' $ETC/runtime.env)\" == '600 root' ]]"
  chk ENTORNO_MODO_DISABLED bash -c "grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' $ETC/runtime.env && grep -qx 'PRICESMART_RATIFIED_DECISIONS=' $ETC/runtime.env"
  chk SIN_ENV_EN_APP bash -c "! ls -A $APP | grep -qE '^\\.env'"
  chk APP_SIN_ESCRITURA_RUNTIME app_sin_escritura
  chk KILLSWITCH_OFF bash -c "[[ \"\$(cat $SBX/killswitch)\" == OFF ]]"
  chk NGINX_ACTIVO systemctl is-active --quiet nginx
  chk PROXY_SOLO_3_RUTAS bash -c "[[ \"\$(curl -sk -o /dev/null -w '%{http_code}' --resolve $HOSTNAME_SBX:443:127.0.0.1 https://$HOSTNAME_SBX/login)\" =~ ^(403|404)$ ]]"
  chk FIREWALL_VALIDO bash -c "nft -c -f /etc/nftables.d/pricesmart-sandbox.nft"
  if [[ $CI -eq 0 ]]; then chk FIREWALL_CARGADO bash -c "nft list table inet pricesmart_sandbox"; fi
  chk MONITOREO_PROGRAMADO systemctl is-enabled --quiet pricesmart-sandbox-monitoreo.timer
  chk VERIFY_EXPOSURE bash -c "cd $APP && env -i PATH=/usr/bin:/bin /usr/bin/node scripts/ci/pricesmart-homologation/provision.mjs verify-exposure --dir $ETC/plan --env-file $ETC/runtime.env --killswitch $SBX/killswitch --cert $ETC/tls/fullchain.pem --key $ETC/tls/privkey.pem --hostname $HOSTNAME_SBX > $ESTADO/verify-exposure.json"
  local autofirmado=false; [[ -f "$ETC/tls/AUTOFIRMADO" ]] && autofirmado=true
  local IFS=,; printf '{"arquitectura":"%s","sandbox":"%s","tlsAutofirmado":%s,"fallas":%d,"comprobaciones":[%s]}\n' "$(arq)" "$SANDBOX_ID" "$autofirmado" "$fallas" "${res[*]}"
  [[ $fallas -eq 0 ]]
}

estado() {
  exige_root; cargar_config
  ls -1 "$ESTADO/fases" 2>/dev/null | sed 's/\.ok$//' | sed 's/^/fase completa: /' >&2 || true
  [[ -f "$ESTADO/app.sha" ]] && log "aplicación: $(cat "$ESTADO/app.sha")"
  if systemctl is-active --quiet mariadb && [[ -f "$ETC/instalador-admin.secret" && -d "$APP/node_modules" ]]; then con_admin_desbloqueada provision status; fi
}

# ------------------------------------------------------------------------------------------------ respaldo y restauración (cifrado age; la clave privada NUNCA vive en el servidor)
respaldo() {
  exige_root; cargar_config
  [[ -s "$ETC/respaldo.recipients" ]] || fallar "sin destinatario age en $ETC/respaldo.recipients: no se generan respaldos sin cifrar"
  local stage; stage=$(mktemp -d "$RESPALDOS/.stage.XXXXXX"); trap 'rm -rf "$stage"' RETURN
  mariadb-dump --protocol=socket --user=root --single-transaction --skip-lock-tables --routines --triggers --hex-blob --databases "$SCHEMA" > "$stage/db.sql"
  cp "$SBX/isolation.json" "$stage/"; cp "$ETC/secretos.env" "$ETC/worker.secret" "$ETC/monitor.secret" "$ETC/instalador.conf" "$stage/"
  cp "$ESTADO/app.sha" "$stage/" 2>/dev/null || true
  ( cd "$stage" && sha256sum -- * > SHA256SUMS )
  local out; out="$RESPALDOS/sandbox-$SANDBOX_ID-$(date -u +%Y%m%dT%H%M%SZ).tar.age"
  tar -C "$stage" -cf - . | age -R "$ETC/respaldo.recipients" -o "$out.partial"; mv -f "$out.partial" "$out"; sha256sum "$out" > "$out.sha256"
  # Retención: 14 respaldos.
  ls -1t "$RESPALDOS"/sandbox-*.tar.age 2>/dev/null | tail -n +15 | while read -r v; do rm -f -- "$v" "$v.sha256"; done
  log "respaldo: $out"; echo "$out"
}

restaurar() {
  exige_root; cargar_config
  local archivo=${1:-}; shift || true; local identidad=""
  while [[ $# -gt 0 ]]; do case "$1" in --identidad) identidad=$2; shift 2 ;; *) fallar "opción desconocida: $1" ;; esac; done
  [[ -f "$archivo" && -f "$identidad" ]] || fallar "uso: restaurar <archivo.age> --identidad <clave-age>"
  [[ -f "$archivo.sha256" ]] && { sha256sum -c --quiet "$archivo.sha256" || fallar "suma del archivo cifrado no coincide"; }
  local stage; stage=$(mktemp -d); trap 'rm -rf "$stage"' RETURN
  age -d -i "$identidad" "$archivo" | tar -C "$stage" -xf -
  ( cd "$stage" && sha256sum -c --quiet SHA256SUMS ) || fallar "el contenido del respaldo no supera la verificación SHA-256"
  # Solo se restaura sobre el MISMO sandbox (mismo manifiesto): nunca sobre otra instalación ni producción.
  cmp -s "$stage/isolation.json" "$SBX/isolation.json" || fallar "el respaldo pertenece a otra instalación (isolation.json distinto)"
  grep -q "^CREATE DATABASE.*\`$SCHEMA\`" "$stage/db.sql" || fallar "el volcado no corresponde al esquema $SCHEMA"
  log "deteniendo la aplicación y restaurando $SCHEMA"
  systemctl stop pricesmart-sandbox
  sql_root < "$stage/db.sql"
  systemctl start pricesmart-sandbox
  log "restauración terminada; ejecutar instalar.sh postcheck"
}

cmd=${1:-}; shift || true
case "$cmd" in
  preflight) leer_opciones "$@"; exige_root; cargar_config; preflight ;;
  instalar) leer_opciones "$@"; instalar ;;
  postcheck) leer_opciones "$@"; postcheck ;;
  estado) estado ;;
  respaldo) respaldo ;;
  restaurar) restaurar "$@" ;;
  *) sed -n '2,30p' "$0" >&2; exit 2 ;;
esac
