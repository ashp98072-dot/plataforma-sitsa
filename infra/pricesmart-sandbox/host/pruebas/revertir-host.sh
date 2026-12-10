#!/usr/bin/env bash
# PRICESMART API-18G (G03) — REVERSIÓN PUNTUAL del host (scripts y unidades) tras «actualizar-host», sin restaurar el VPS ni tocar base, configuración, claves, firewall, respaldos ni la
# aplicación compilada. SOLO CI (máquinas desechables). Se ejecuta DESPUÉS de actualizar-host.sh (estado: actualizado desde el SHA congelado, con una captura previa).
# Uso: revertir-host.sh
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
SNAP=${SNAP:-/var/tmp/actualizar-host-snap}; AH="$(dirname "${BASH_SOURCE[0]}")/actualizar-host.sh"; PREVIO="$ESTADO/host-previo"; HOST=/opt/pricesmart-sandbox/host; ETC=/etc/pricesmart-sandbox
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
foto() { bash "$AH" foto "$1" > /dev/null; }
sin_host() { diff -r --exclude=host.sha --exclude=pids.txt "$1" "$2"; }   # TODO salvo lo que la operación puede cambiar (host.sha) y los PID (comprobados aparte)
capturas() { find "$PREVIO" -mindepth 1 -maxdepth 1 -type d -name '2*' | sort; }
estado_viejo() {   # el host quedó EXACTAMENTE como la instalación del SHA congelado (huella tomada tras instalar con él)
  bash "$AH" huella > "$T/h.now"; cmp -s "$SNAP/antes/host.sha" "$T/h.now" || { diff "$SNAP/antes/host.sha" "$T/h.now" >&2 || true; mal "$1: el host NO quedó como el SHA congelado"; }
  ok "$1: scripts, unidades, drop-ins, enlace y habilitación IDÉNTICOS a la instalación del SHA congelado"
  [[ ! -e /etc/systemd/system/pricesmart-sandbox.service.d/20-arranque-seguro.conf && ! -e /etc/systemd/system/pricesmart-sandbox-ops.service.d/20-arranque-seguro.conf ]] && ok "$1: sin drop-ins de la compuerta" || mal "$1: quedan drop-ins"
  [[ ! -e /run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas ]] && ok "$1: sin compuerta publicada (las unidades anteriores no la usan)" || mal "$1: compuerta presente"
  [[ ! -e "$ESTADO/host-actualizacion-en-curso" ]] && ok "$1: sin marca de actualización pendiente" || mal "$1: marca pendiente"
  systemctl show -p After --value pricesmart-sandbox-indicador.service | tr ' ' '\n' | grep -qx pricesmart-sandbox-cuentas.service && mal "$1: el indicador conserva el orden nuevo" || ok "$1: orden de unidades anterior"
  bash "$OLD_INST" postcheck > "$EV/postcheck-revertido-$2.json" 2>/dev/null || true
  grep -q '"fallas":0,' "$EV/postcheck-revertido-$2.json" && ok "$1: el postcheck del SHA congelado da fallas=0" || { cat "$EV/postcheck-revertido-$2.json" >&2; mal "$1: el postcheck del SHA congelado falla"; }
}
estado_nuevo() {
  bash "$INST" postcheck > "$EV/postcheck-$2.json" 2>/dev/null || true
  grep -q '"fallas":0,' "$EV/postcheck-$2.json" && ok "$1: postcheck nuevo fallas=0" || { cat "$EV/postcheck-$2.json" >&2; mal "$1: postcheck nuevo con fallas"; }
  grep -qx 'AssertPathExists=/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas' <(systemctl cat pricesmart-sandbox) && ok "$1: aserción de la compuerta instalada" || mal "$1: falta la aserción"
}
OLD_INST=${OLD_INST:?OLD_INST}
bash "$AH" huella > "$T/h.ini"; ! cmp -s "$T/h.ini" "$SNAP/antes/host.sha" || mal "el punto de partida no está actualizado"
estado_nuevo "partida (actualizado)" partida
mapfile -t CAPS < <(capturas); [[ ${#CAPS[@]} -eq 1 ]] && ok "hay exactamente una captura previa (${CAPS[0]##*/})" || mal "capturas inesperadas: ${#CAPS[@]}"
CAP=${CAPS[0]}
[[ "$(stat -c '%U %a' "$CAP")" == "root 700" ]] && ok "la captura es de root y 0700" || mal "permisos de la captura"
( cd "$CAP" && sha256sum -c --quiet manifiesto.sha256 ) && ok "el manifiesto SHA-256 de la captura verifica ($(wc -l < "$CAP/manifiesto.sha256") archivos)" || mal "manifiesto inválido"
grep -qx 'etc/systemd/system/pricesmart-sandbox.service.d/20-arranque-seguro.conf' "$CAP/ausentes.txt" && ok "la captura anota los drop-ins que NO existían" || mal "ausentes.txt incompleto"
[[ -z "$(find "$CAP" -type f | grep -E 'runtime\.env|\.secret|\.key|secretos' || true)" ]] && ok "la captura NO contiene configuración, claves ni secretos" || mal "la captura contiene configuración o secretos"
foto "$SNAP/pre-revertir"

paso "1. rechazos sin efectos: nombre inválido, captura inexistente, manifiesto ALTERADO, captura con permisos laxos"
for nombre in 'no-valido' 20000101T000000Z; do
  if bash "$HOST/instalar.sh" revertir-host "$nombre" 2> "$T/neg.err"; then mal "revirtió con «$nombre»"; fi
  grep -Eq 'inválido|nada que revertir' "$T/neg.err" && ok "rechazado: «$nombre»" || { cat "$T/neg.err" >&2; mal "motivo inesperado para $nombre"; }
done
FALSA="$PREVIO/20991231T235959Z"; cp -a "$CAP" "$FALSA"; echo "# alterado" >> "$FALSA/host/instalar.sh"
if bash "$HOST/instalar.sh" revertir-host 20991231T235959Z 2> "$T/neg2.err"; then rm -rf "$FALSA"; mal "revirtió con un manifiesto alterado"; fi
grep -q 'NO coincide con su manifiesto' "$T/neg2.err" && ok "captura alterada: rechazada ANTES de cambiar nada" || { cat "$T/neg2.err" >&2; mal "motivo inesperado (alterada)"; }
cp -a "$CAP/." "$FALSA/"; chmod 0755 "$FALSA"   # contenido ÍNTEGRO, solo permisos laxos
if bash "$HOST/instalar.sh" revertir-host 20991231T235959Z 2> "$T/neg3.err"; then rm -rf "$FALSA"; mal "revirtió con permisos laxos"; fi
grep -q 'permisos 0700' "$T/neg3.err" && ok "captura con permisos laxos: rechazada" || { cat "$T/neg3.err" >&2; mal "motivo inesperado (permisos)"; }
rm -rf "$FALSA"
foto "$SNAP/tras-rechazos-revertir"; sin_host "$SNAP/pre-revertir" "$SNAP/tras-rechazos-revertir" >/dev/null && ok "los rechazos no cambiaron nada" || mal "un rechazo cambió el servidor"
[[ ! -e "$FALSA" ]] && ok "sin restos de la captura falsa"

paso "2. REVERSIÓN puntual (desde la copia instalada: es la que cambia durante la operación)"
bash "$HOST/instalar.sh" revertir-host 2> "$EV/revertir-host.log" || { cat "$EV/revertir-host.log" >&2; mal "revertir-host falló"; }
grep -q 'reversión completa' "$EV/revertir-host.log" && ok "revertir-host terminó ($(sed -n 's/.*reversión completa: \([0-9]*\) archivos.*/\1/p' "$EV/revertir-host.log") archivos verificados)" || mal "sin confirmación"
estado_viejo "tras revertir" revertido
foto "$SNAP/post-revertir"; sin_host "$SNAP/pre-revertir" "$SNAP/post-revertir" > /dev/null && ok "SIN CAMBIOS: configuración, claves, respaldos, firewall, base, aplicación compilada y cuentas" || { sin_host "$SNAP/pre-revertir" "$SNAP/post-revertir" >&2 || true; mal "la reversión tocó algo más que el host"; }
cmp -s "$SNAP/pre-revertir/pids.txt" "$SNAP/post-revertir/pids.txt" && ok "la app y Operaciones NO se reiniciaron" || mal "se reiniciaron procesos"
[[ "$(cat /opt/pricesmart-sandbox/sandbox/killswitch)" == OFF ]] && grep -qx 'PRICESMART_RUNTIME_MODE=DISABLED' "$ETC/runtime.env" && ok "runtime DISABLED y killswitch OFF" || mal "runtime o killswitch cambiaron"
systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "la app y Operaciones siguen activas" || mal "la app dejó de estar activa"
bash "$HOST/instalar.sh" revertir-host > /dev/null 2>&1 && mal "«revertir-host» existe en el host ya revertido" || ok "el host revertido ya no conoce «revertir-host» (es el instalador anterior)"

paso "3. ida y vuelta: volver a actualizar desde el árbol nuevo (nueva captura del estado anterior)"
bash "$INST" actualizar-host 2> "$EV/actualizar-host-3.log" || { cat "$EV/actualizar-host-3.log" >&2; mal "la nueva actualización falló"; }
mapfile -t CAPS < <(capturas); [[ ${#CAPS[@]} -eq 2 ]] && ok "hay dos capturas (una por actualización)" || mal "capturas: ${#CAPS[@]}"
estado_nuevo "tras volver a actualizar" reactualizado
foto "$SNAP/post-reactualizar"; sin_host "$SNAP/pre-revertir" "$SNAP/post-reactualizar" > /dev/null && ok "la nueva actualización tampoco tocó nada más" || mal "la reactualización cambió algo más"

paso "4. actualización A MEDIAS (SIGKILL tras copiar los scripts, antes de las unidades) y reversión desde el estado mixto"
bash "$INST" revertir-host 2> "$T/r1.err" || { cat "$T/r1.err" >&2; mal "no se pudo revertir para preparar el caso"; }
rc=0; PS_HOST_PUNTO_CORTE=act-hostdir bash "$INST" actualizar-host 2> "$T/a1.err" || rc=$?
[[ $rc -eq 137 ]] && ok "actualización interrumpida (SIGKILL) tras copiar los scripts" || { cat "$T/a1.err" >&2; mal "no se cortó (rc=$rc)"; }
[[ -e "$ESTADO/host-actualizacion-en-curso" ]] && ok "queda la marca de actualización a medias" || mal "sin marca"
cmp -s "$INST" "$HOST/instalar.sh" && ok "estado mixto: scripts nuevos con unidades anteriores" || mal "no es mixto"
[[ ! -e /etc/systemd/system/pricesmart-sandbox.service.d/20-arranque-seguro.conf ]] && ok "las unidades siguen siendo las anteriores" || mal "las unidades ya eran nuevas"
bash "$HOST/instalar.sh" postcheck > "$T/pc-mixto.json" 2>/dev/null || true
grep -q '"id":"ACTUALIZACION_HOST_SIN_PENDIENTES","ok":false' "$T/pc-mixto.json" && ok "postcheck: ACTUALIZACION_HOST_SIN_PENDIENTES=false (lo detecta)" || mal "el postcheck no detectó la actualización a medias"
bash "$HOST/instalar.sh" revertir-host 2> "$T/r2.err" || { cat "$T/r2.err" >&2; mal "no se pudo revertir desde el estado mixto"; }
estado_viejo "revertido desde el estado mixto" revertido-mixto
foto "$SNAP/post-mixto"; sin_host "$SNAP/pre-revertir" "$SNAP/post-mixto" > /dev/null && ok "nada más cambió" || mal "la reversión desde el estado mixto cambió algo más"

paso "5. actualización a medias (SIGKILL tras instalar las unidades, antes de reconciliar) y COMPLETARLA volviendo a ejecutar"
rc=0; PS_HOST_PUNTO_CORTE=act-unidades bash "$INST" actualizar-host 2> "$T/a2.err" || rc=$?
[[ $rc -eq 137 && -e "$ESTADO/host-actualizacion-en-curso" ]] && ok "interrumpida tras las unidades; marca presente" || { cat "$T/a2.err" >&2; mal "no se cortó (rc=$rc)"; }
N0=$(capturas | wc -l)
bash "$INST" actualizar-host 2> "$T/a3.err" || { cat "$T/a3.err" >&2; mal "no se pudo completar la actualización"; }
grep -q 'quedó a medias: se completa' "$T/a3.err" && ok "volver a ejecutar completa la actualización a medias" || mal "no reconoció la actualización a medias"
[[ "$(capturas | wc -l)" == "$N0" ]] && ok "no se tomó una captura nueva del estado mixto (la previa de esa ejecución se conserva)" || mal "se capturó el estado mixto"
[[ ! -e "$ESTADO/host-actualizacion-en-curso" ]] && ok "marca retirada" || mal "marca pendiente"
estado_nuevo "actualización completada" completada

paso "6. reversión INTERRUMPIDA (SIGKILL tras restaurar los scripts, antes de las unidades) y repetición"
rc=0; PS_HOST_PUNTO_CORTE=rev-hostdir bash "$HOST/instalar.sh" revertir-host 2> "$T/r3.err" || rc=$?
[[ $rc -eq 137 && -e "$ESTADO/host-actualizacion-en-curso" ]] && ok "reversión interrumpida; marca presente" || { cat "$T/r3.err" >&2; mal "no se cortó (rc=$rc)"; }
bash "$INST" revertir-host 2> "$T/r4.err" || { cat "$T/r4.err" >&2; mal "repetir la reversión desde el árbol nuevo falló"; }
estado_viejo "reversión repetida" revertido-repetido
foto "$SNAP/post-repetida"; sin_host "$SNAP/pre-revertir" "$SNAP/post-repetida" > /dev/null && ok "nada más cambió" || mal "cambió algo más"

paso "7. estado final: ACTUALIZADO, arrancable y con la reversión disponible"
bash "$INST" actualizar-host 2> "$T/final.err" || { cat "$T/final.err" >&2; mal "la actualización final falló"; }
estado_nuevo "final" final
sleep 11; systemctl restart pricesmart-sandbox pricesmart-sandbox-ops   # espaciado: StartLimitBurst de systemd
for _ in $(seq 1 60); do systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && break; sleep 1; done
systemctl is-active --quiet pricesmart-sandbox && systemctl is-active --quiet pricesmart-sandbox-ops && ok "la app y Operaciones arrancan con la compuerta vigente" || mal "no arrancan"
exige_postcheck_limpio "final tras reversión y actualización"
