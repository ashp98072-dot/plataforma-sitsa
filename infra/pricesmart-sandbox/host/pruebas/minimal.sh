#!/usr/bin/env bash
# Dependencias desde una imagen MÍNIMA de Ubuntu 24.04 (contenedor ubuntu:24.04, más pequeño aún que la imagen «Minimal» de Oracle): se ejecuta como root DENTRO
# del contenedor. El contenedor no tiene sistema de inicio: se añade systemd (que la imagen Minimal de Oracle sí trae) y se impide que apt arranque servicios.
set -Eeuo pipefail
printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d; chmod +x /usr/sbin/policy-rc.d
export DEBIAN_FRONTEND=noninteractive
echo "paquetes de la imagen base antes de instalar: $(dpkg-query -W | wc -l)"
apt-get update -q && apt-get install -y -q --no-install-recommends systemd >/dev/null
bash "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/instalar.sh" dependencias
echo "Node: $(node --version) · MariaDB: $(/usr/sbin/mariadbd --version | awk '{print $3}') · nginx: $(nginx -v 2>&1) · rrsync: $(command -v rrsync)"
echo "paquetes después: $(dpkg-query -W | wc -l)"
