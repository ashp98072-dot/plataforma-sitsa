# Separación de secretos, base de datos, usuarios y respaldos (homologación ↔ producción)

| Elemento | Homologación | Producción (NO se toca) |
|---|---|---|
| Usuario del SO del servicio | `hom-web` (sin shell, sin home útil) | el que corresponda a producción |
| Usuario del SO de MariaDB | `hom-mysql` | el de producción |
| Instancia MariaDB | 11.8.9 propia, `127.0.0.1:3418`, `datadir=/var/lib/hom-mysql/` | otra instancia / otro servidor |
| Bases | `hom_sintetico` (datos) y `hom_control` (marca inmutable y manifiesto del esquema) | las de producción |
| Cuentas de BD | `hom_app` (ejecución, sin DROP/TRIGGER/rutinas), `hom_verif` (solo lectura de catálogos), `root` de la instancia de homologación solo para instalar/sellar/respaldar | cuentas de producción |
| Secretos de la aplicación | `/etc/hom/hom-web.env` (0640 root:hom-web); `/etc/hom-secretos/` (0700 root) para TLS, htpasswd y la contraseña administrativa | gestor/variables de producción |
| Respaldos | `/var/backups/hom/` (0700 `hom-respaldo`), cifrados y rotados por separado; **solo datos sintéticos** | respaldos de producción |
| Contraseñas, `AUTH_SECRET`, `HOM_TOKEN` | generados aleatoriamente por `preparar`; distintos de cualquier valor de producción | los suyos |
| Red | solo loopback hacia dentro; sale únicamente nginx por 443 (con lista blanca) | la suya |

Reglas: (1) ningún secreto de homologación se reutiliza en producción ni al revés; (2) el paquete de homologación no contiene secretos (lo verifica `verificar-paquete.mjs`);
(3) un respaldo de homologación nunca se restaura sobre producción ni al revés (identidades, marca y huella distintas lo impiden); (4) la cuenta de respaldos no puede leer `/etc/hom*`;
(5) rotación: cambiar `hom_app`, `hom_verif`, `AUTH_SECRET` y `HOM_TOKEN` exige volver a ejecutar `preparar` sobre una instancia nueva (no se modifican cuentas existentes).
