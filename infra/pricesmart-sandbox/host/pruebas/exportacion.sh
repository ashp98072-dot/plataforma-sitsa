#!/usr/bin/env bash
# Exportación de respaldos fuera del servidor sin servicios de pago: cuenta SSH de SOLO LECTURA (rrsync -ro). Se prueba por SSH real (loopback) con una clave nueva.
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
T=$(mktemp -d); chmod 0755 "$T"
ssh-keygen -q -t ed25519 -N '' -C prueba-export -f "$T/clave"
bash "$INST" habilitar-exportacion --clave-ssh "$(cat "$T/clave.pub")"
SSH=(ssh -i "$T/clave" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes)
mkdir -p "$T/copia"
rsync -a -e "${SSH[*]}" pricesmart-export@127.0.0.1: "$T/copia/" && ok "copia de los respaldos por rsync con la cuenta de exportación" || mal "no se pudo copiar"
ls "$T/copia"/*.tar.age >/dev/null 2>&1 && ok "los respaldos cifrados llegaron a la copia" || mal "la copia no contiene respaldos"
( cd "$T/copia" && for s in *.sha256; do sha256sum -c --quiet "$s"; done ) && ok "sumas SHA-256 verificadas en la copia" || mal "sumas no coinciden en la copia"
compgen -G "$T/copia/.stage*" >/dev/null && mal "se exportó un directorio temporal" || ok "no se exportaron directorios temporales"
echo x > "$T/intento.txt"
rsync -a -e "${SSH[*]}" "$T/intento.txt" pricesmart-export@127.0.0.1: 2>/dev/null && mal "la cuenta de exportación pudo ESCRIBIR" || ok "escritura rechazada (solo lectura)"
"${SSH[@]}" pricesmart-export@127.0.0.1 id 2>/dev/null && mal "la cuenta de exportación obtuvo una shell" || ok "shell rechazada (solo rrsync)"
timeout 10 "${SSH[@]}" -W 127.0.0.1:3306 pricesmart-export@127.0.0.1 </dev/null >/dev/null 2>&1 && mal "reenvío de puertos permitido" || ok "reenvío de puertos rechazado (restrict)"
rsync -a -e "${SSH[*]}" pricesmart-export@127.0.0.1:/etc/ "$T/etc/" 2>/dev/null && [[ -e "$T/etc/shadow" ]] && mal "se leyó fuera del directorio de respaldos" || ok "lectura fuera del directorio de respaldos rechazada"
rm -rf "$T"
