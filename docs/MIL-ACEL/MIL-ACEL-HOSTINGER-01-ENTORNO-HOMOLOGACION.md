# MIL-ACEL-HOSTINGER-01 — Diseño del entorno de homologación en servidor (SIN desplegar)

**Estado: DISEÑO. No se ejecutó ningún comando de este documento.** Los comandos son plantillas para cuando ChatGPT y Walter autoricen. Sin FEL real, sin datos reales, sin migraciones, sin merge. A+B1: **NO APROBADO**.

## 0. Decisiones previas que bloquean (resolver antes de instalar)
1. **Guardas de laboratorio vs servidor** (ver `MIL-ACEL-HOSTINGER-01-COMPATIBILIDAD.md` §5): las pantallas/APIs `*-lab`, el FEL simulado y los perfiles de base exigen `NODE_ENV≠production` y identidades locales fijas. Sin un perfil nuevo aprobado (opción B) el servidor solo mostrará los módulos sin guarda. **No se debilita ninguna guarda.**
2. **Plan de Hostinger:** el build necesita ≈ 3,5–4,5 GB de RAM y los perfiles exigen **MariaDB 11.8.9** (R10: versión y privilegio `TRIGGER` por confirmar). El hosting compartido típicamente ofrece MySQL/MariaDB 10.x y poca memoria → **recomendado: VPS** (≥ 2 vCPU, ≥ 8 GB RAM, ≥ 40 GB disco, Ubuntu 24.04). Si Walter prefiere hosting Node.js administrado: compilar fuera (CI) y confirmar versión de MariaDB y límites antes.

## 1. Arquitectura propuesta (separación absoluta de producción)
| Elemento | Homologación | Regla de separación |
|---|---|---|
| Servidor | VPS **propio y nuevo** (o sitio Node.js separado) | Nunca el servidor/sitio de producción ni de asistencias |
| Dominio | `homologacion.<dominio>` (subdominio dedicado, TLS) | Cookies solo de ese host; `AUTH_SECRET` distinto |
| Base de datos | MariaDB 11.8.9 **local** (127.0.0.1, sin acceso remoto), base `hom_sintetico`, usuario `hom_app` solo sobre esa base | Credenciales distintas a producción; sin ruta de red a ella |
| Datos | **Solo sintéticos** (volcado verificado del arnés: 394 tablas, 196 triggers, 1 653 asientos) | Prohibido restaurar datos reales; el paquete no incluye volcados |
| Usuarios | Exclusivos de homologación (`u91 u92 u93 u94 u98 admin_lab`), contraseñas aleatorias, entregadas por canal seguro | Ninguna cuenta de producción |
| FEL | **Simulado**; sin credenciales de certificador en el servidor | `FEL_*` real ausente; sin salida a INFILE |
| Acceso | HTTPS por proxy inverso; lista de IP o autenticación básica adicional; `X-Robots-Tag: noindex`; banner «HOMOLOGACIÓN» | Teléfonos y computadoras: mismo URL |
| Proceso | `next start` en `127.0.0.1:3000` detrás de nginx; servicio `systemd` con usuario sin privilegios | Puerto 3000 cerrado al exterior (UFW) |

## 2. Requisitos técnicos
- Node.js 22.12+ (rango del `engines`), npm, `zip/unzip`, nginx, certbot, MariaDB 11.8.9, cliente `mariadb`, `ufw`, `fail2ban` (opcional).
- Memoria de build: `NODE_OPTIONS=--max-old-space-size=4096`; swap de 4 GB como red de seguridad.
- Disco: `.next` ≈ 1,2 GB (borrar `.next/cache` tras compilar).
- Conexiones: pool 15 + 1 control; `max_connections` ≥ 50 (local, no hay otro cliente).

## 3. Instalación (plantilla; ejecutar solo con autorización)
```bash
# 3.1 Sistema y usuario sin privilegios
sudo adduser --system --group --home /srv/homologacion hom
sudo apt-get update && sudo apt-get install -y nginx certbot python3-certbot-nginx unzip ufw
# Node 22 (NodeSource) y MariaDB 11.8 (repositorio oficial): versión EXACTA 11.8.9
# 3.2 Firewall: solo 22, 80, 443
sudo ufw default deny incoming && sudo ufw allow 22,80,443/tcp && sudo ufw enable
# 3.3 MariaDB solo local
#   /etc/mysql/mariadb.conf.d/99-hom.cnf  →  [mysqld] bind-address=127.0.0.1  skip-name-resolve  max_connections=60
# 3.4 Base y usuario exclusivos (como root local, tras verificar SELECT VERSION() = 11.8.9-MariaDB)
mariadb -e "CREATE DATABASE hom_sintetico CHARACTER SET utf8mb4;
            CREATE USER 'hom_app'@'127.0.0.1' IDENTIFIED BY '<aleatoria-larga>';
            GRANT SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,DROP,INDEX,REFERENCES,TRIGGER,EXECUTE,CREATE ROUTINE,ALTER ROUTINE,LOCK TABLES,CREATE TEMPORARY TABLES ON \`hom\_sintetico\`.* TO 'hom_app'@'127.0.0.1';"
# 3.5 Secretos FUERA del paquete, permisos 600
sudo install -d -m 750 -o root -g hom /etc/homologacion
sudo sh -c 'umask 077; cat > /etc/homologacion/env' <<'ENV'
NODE_ENV=production
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=hom_app
DB_PASSWORD=<aleatoria-larga>
DB_NAME=hom_sintetico
AUTH_SECRET=<32+ bytes aleatorios, distinto de producción>
ENV
sudo chown root:hom /etc/homologacion/env && sudo chmod 640 /etc/homologacion/env
# 3.6 Paquete: generado y VERIFICADO en la estación de trabajo/CI (npm run pack:hostinger; verificar-paquete.mjs), subido por scp
sudo -u hom mkdir -p /srv/homologacion/app && cd /srv/homologacion/app
sudo -u hom unzip -q /tmp/plataforma-sitsa.zip
sudo -u hom npm ci --no-audit --no-fund
sudo -u hom env NODE_OPTIONS=--max-old-space-size=4096 npm run build && sudo -u hom rm -rf .next/cache
# 3.7 Servicio
#   /etc/systemd/system/homologacion.service: User=hom, WorkingDirectory=/srv/homologacion/app,
#   EnvironmentFile=/etc/homologacion/env, ExecStart=/usr/bin/node scripts/start-hostinger.mjs, Restart=on-failure, NoNewPrivileges=yes, ProtectSystem=full
# 3.8 nginx: proxy_pass http://127.0.0.1:3000; HSTS; add_header X-Robots-Tag "noindex"; allow <IPs>/auth_basic; certbot --nginx -d homologacion.<dominio>
```
Verificación posterior: `curl -I https://homologacion.<dominio>/login` (200, `no-store`, sin `X-Powered-By`); `ss -ltnp | grep 3000` → solo `127.0.0.1` **si** se añade el bind local (hoy `start-hostinger.mjs` escucha en todas las interfaces: el firewall es obligatorio hasta decidir ese cambio).

## 4. Base sintética y usuarios exclusivos (herramienta pendiente)
`scripts/lab/homologacion/*` está **fijado a la identidad del laboratorio de Walter** (127.0.0.1:3407, `mil06_*`, 11.8.9) y no sirve en servidor sin debilitar su guarda. Hace falta una herramienta hermana **`scripts/hostinger/homologacion-servidor.mjs`** con identidad propia constante (`hom_sintetico`, `hom_app`, 127.0.0.1:3306, MariaDB 11.8.9), mismos principios (identidad antes de cada escritura, sin DROP, marca de origen, permisos enumerados y escapados, contraseña solo en un archivo 0600, sin `.env`), que reutilice el arnés para sembrar. **No se escribe hasta que se resuelva la decisión §0.1.**

## 5. Respaldo y restauración
- Respaldo diario y antes de cada cambio: `mariadb-dump --single-transaction --routines --triggers --events --hex-blob hom_sintetico | gzip > /var/backups/hom/hom_$(date +%F).sql.gz` (permisos 600, retención 14 días, **fuera** del paquete y del directorio de la app).
- Restauración **siempre primero a una base desechable** (`hom_restore_check`), contar tablas/triggers/asientos contra la marca de origen y solo entonces (con instrucción específica) sustituir; nunca sobre datos sin respaldo previo.
- Reutilizar el mecanismo ya acreditado R09 (`respaldo-restauracion-lab.mjs`, 26 controles en CI MariaDB 11.8.9: 329 tablas, 5 039 filas; respaldo 1,4 s, restauración 2,9 s). No acredita recuperación productiva.

## 6. Validación de los recorridos financieros ya acreditados
Los recorridos acreditados (CIERRE-11, Tesorería, CxC, CxP, Facturación, canecas) se probaron con navegador automático **contra `next dev` y perfiles de CI**. En servidor:
1. **Humo (sin guardas):** login por rol, `select-empresa`, módulos visibles por usuario, aislamiento `u98` vs empresa A. Automatizable con Playwright contra la URL (solo lectura + sesión).
2. **Recorridos financieros:** requieren la decisión §0.1; con el perfil «homologación-servidor» se repiten los mismos guiones (`docs/MIL-ACEL/MIL-ACEL-CIERRE-10-DEMOSTRACION-CONTABILIDAD.md`) y se comparan las cifras de control acreditadas.
3. Evidencia: capturas + `next.log` + resultado de cada guion en `docs/MIL-ACEL/` (sin secretos).

## 7. Lo que NO hace este entorno
Sin FEL real, sin datos reales, sin migración DBF, sin acceso a producción, sin SKAS/RRHH/PriceSmart. **No aprueba A+B1.**
