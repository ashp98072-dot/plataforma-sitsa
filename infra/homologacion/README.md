# Plantillas de infraestructura — servidor de homologación (MIL-ACEL-HOSTINGER-03 P0-C)

**Plantillas verificables. NO se ejecutan en ningún servidor real desde este repositorio** (no se contrató ni se desplegó nada). El CI las comprueba en una máquina desechable
(`.github/workflows/hostinger-homologacion.yml`, job `infra-plantillas`): sintaxis, y una prueba de comportamiento del bloqueo de salida a nivel de sistema operativo.

| Capa | Plantilla | Qué garantiza |
|---|---|---|
| Servicio sin privilegios | `systemd/hom-web.service` | usuario propio `hom-web` sin shell, sin capacidades, sistema de archivos de solo lectura, `IPAddressDeny=any` salvo loopback |
| Escucha solo en loopback | `systemd/hom-web.service`, `mariadb/hom-mariadb.cnf` | Next en `127.0.0.1:3100`; MariaDB 11.8.9 en `127.0.0.1:3418` sin `local_infile`, sin resolución de nombres |
| Proxy inverso HTTPS con acceso restringido | `nginx/hom.conf` | TLS 1.2+, lista blanca de IP + autenticación básica, sin listado, cabeceras de seguridad, `noindex` |
| Bloqueo de salida a nivel de SO | `nftables/hom-salida.nft` | todo tráfico NO loopback del usuario `hom-web` (y de la cuenta de MariaDB de homologación) se rechaza |
| Verificador independiente (HOSTINGER-03B) | `systemd/hom-verificador.service`, `hom-verificador.env.example` | única cuenta/proceso con las credenciales de `hom_verif` (0600, directorio 0700, solo loopback); publica un latido firmado que el web solo lee; el web no tiene esas credenciales |
| Separación de secretos, BD, usuarios y respaldos | `secretos.md`, `systemd/hom-sysusers.conf`, `systemd/hom-tmpfiles.conf` | rutas, cuentas y bases propias; nada compartido con producción |
| Apagado y retorno | `procedimientos/apagar.sh`, `procedimientos/revertir.sh` | detención ordenada y retorno a «sin homologación» sin tocar producción |

El bloqueo de salida del proceso en Node (`src/lib/homologacion/salida-externa.ts`) se CONSERVA como segunda defensa; estas capas son independientes de él.


Restauración y verificación del manifiesto: `docs/MIL-ACEL/aceptacion-homologacion/RESTAURACION-Y-VERIFICACION.md`.
