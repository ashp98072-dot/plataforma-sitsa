# MIL-ACEL-HOSTINGER-02 — Homologación segura en servidor

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI** (ver el informe de entrega para SHA y corridas). **No es PROBADO en un servidor real, ni APROBADO PARA PRODUCCIÓN.** No se contrató ni desplegó nada. A+B1 sigue NO APROBADO.

## 1. Qué es el perfil «homologacion-servidor»

Un perfil de laboratorio **independiente** de Windows (`mil06_*`, 3407), de CI (`mil_ci_*`, `rep_sem_*`, Codex) y de producción. Sus identidades fijas:

| Elemento | Valor |
|---|---|
| Servidor | MariaDB **11.8.9**, escuchando solo en loopback (`@@bind_address` = 127.0.0.1 o ::1), puerto y `datadir` sellados |
| Base | exclusivamente `hom_sintetico` (sintética; nunca se recrea ni se borra) |
| Cuenta | `hom_app@127.0.0.1`, permisos solo sobre `hom\_sintetico`.* (sin GRANT OPTION, sin globales, sin `mysql.*`) |
| Artefacto | ZIP distinto del productivo (`pack-homologacion.mjs`), con identificador `hom-<sha256 del contenido>` horneado en `src/lib/homologacion/artefacto.ts` |
| FEL | solo simulado (`FEL_ANULACION_SIMULADA=LABORATORIO`); correo, certificadores y servicios externos prohibidos |
| Banner | «HOMOLOGACIÓN — datos sintéticos…» permanente en todas las páginas del artefacto |

### Por qué una variable de entorno NO puede activarlo en producción
El perfil exige **tres factores independientes** y falla cerrado (el proceso termina con código 78) si cualquiera falta o se contradice:

1. **Artefacto horneado.** En el código versionado y en todo paquete productivo `ARTEFACTO_HOMOLOGACION = null`; con `null` el perfil *no existe* (ninguna variable lo crea). El verificador de ZIP rechaza un paquete productivo con cualquier otro valor, y el de homologación sin un identificador válido.
2. **Entorno propio.** `HOM_ARTEFACTO_ID` igual al horneado, `HOM_TOKEN` (64 hex), `MIL_LAB_PERFIL=homologacion-servidor`, `NODE_ENV=production`, `DB_NAME=hom_sintetico`, `DB_USER=hom_app`, `DB_HOST` local, FEL simulado y **ausencia** de variables de correo/FEL real/servicios externos.
3. **Base.** Identidad del servidor (versión, bind, puerto, datadir, hostname) igual a la sellada; marca inmutable `hom_perfil_origen` (token y artefacto por SHA‑256, `sintetico=1`); la cuenta solo ve `hom_sintetico`; huella de esquema (tablas, columnas, triggers, FK, rutinas) idéntica a la sellada; marca `cont_motor_laboratorio`.

Solo cuando todo coincide se activa un *latch* de proceso (`homologacionActiva()`); las guardas existentes (`modoLaboratorioSintetico`, `exigirLab`, FEL simulado, notas fiscales simuladas, recuperación/reconciliación de laboratorio, REP‑SEM, recepción MIL‑04, `viajes-pendientes`) lo aceptan **además** de su regla original. Sin latch, su comportamiento es idéntico al anterior (incluida producción). Cada 60 s se revalida (sin la huella completa); una invalidación termina el proceso. Una vez verificado, el proceso bloquea toda conexión saliente que no sea loopback (capa de sockets: cubre fetch, http(s), tls y clientes de BD).

Se conservan B1, permisos por rol/módulo, segregación, aislamiento por empresa y autorizaciones: el perfil no toca ninguna de esas rutas.

## 2. Instalación (servidor propio, sin Hostinger)

Prerrequisitos: Node 22+, MariaDB **11.8.9** local (`bind-address=127.0.0.1`), cliente `mariadb`/`mariadb-dump`, carpeta de secretos **fuera** del paquete (0700).

```
export HOM_DB_PORT=3306 HOM_DATADIR=/var/lib/mysql/ HOM_SECRETOS=/srv/hom-secretos
export HOM_ADMIN_USER=root HOM_ADMIN_PASSWORD=...        # cuenta administrativa del instalador, nunca de la app
node scripts/hostinger/pack-homologacion.mjs hom.zip      # imprime ARTEFACTO=hom-…
node scripts/hostinger/homologacion-servidor.mjs preflight
node scripts/hostinger/homologacion-servidor.mjs preparar     # crea hom_sintetico VACÍA + hom_app; contraseña y HOM_TOKEN aleatorios en HOM_SECRETOS/hom-secretos.env (0600)
node scripts/hostinger/homologacion-servidor.mjs instalar     # esquema consolidado (instalador existente, sin --force, errores = falla)
node scripts/hostinger/homologacion-servidor.mjs sellar --artefacto hom-…
node scripts/hostinger/homologacion-servidor.mjs usuarios     # admin_hom sintético, contraseña aleatoria en hom-usuarios.txt (0600)
node scripts/hostinger/homologacion-servidor.mjs respaldar | probar-restauracion
```
Garantías: la identidad del servidor se valida **antes de cada escritura**; nunca se usa `sql/schema.sql --force`; no se reinstala ni se vuelve a sellar una base poblada; no se tocan cuentas ni bases existentes; la prueba de restauración usa una base `hom_restore_<16 hex>` creada por la misma corrida y es lo único que se elimina. Sin datos reales de Milenium (la siembra de datos sintéticos de demostración es la del arnés de recorridos).

Arranque del artefacto: descomprimir `hom.zip`, `npm ci` (sin `NODE_ENV=production`), `NODE_ENV=production NODE_OPTIONS=--max-old-space-size=4096 npm run build`, y `next start -H 127.0.0.1 -p <puerto>` con el archivo de entorno de `HOM_SECRETOS` + `HOM_ARTEFACTO_ID` (+ `AUTH_SECRET`, que genera `preparar`).

## 3. Servidor independiente (HTTPS y acceso restringido)

- Un servidor/VM **distinto** de cualquier ambiente productivo, sin credenciales ni datos reales de ninguna empresa.
- El proceso web escucha **solo en 127.0.0.1**; un proxy inverso (nginx/Caddy) termina HTTPS (TLS 1.2+, HSTS) y reenvía; el puerto del proceso y el de MariaDB no se exponen.
- Acceso restringido: lista de IP o VPN en el proxy (más autenticación básica adicional si se desea); el usuario `admin_hom` y los usuarios sintéticos no deben existir en producción.
- Cortafuegos de salida: denegar todo tráfico saliente salvo DNS/actualizaciones administrativas (defensa adicional al bloqueo en proceso).
- Respaldo: `respaldar` periódico a un directorio 0700 fuera del paquete, con prueba de restauración; las credenciales (`hom-secretos.env`) separadas de las de cualquier otro ambiente y rotables recreando la cuenta con `preparar` en una base nueva.
- Sin correo: no definir `SMTP_*`, `MAIL_*`, certificadores ni `INFILE_*`; el perfil se niega a arrancar si existen.

## 4. Requisitos a verificar después en Hostinger (no verificados aquí)

| Requisito | Qué comprobar | Estado |
|---|---|---|
| Memoria | `next build` pico ≈ 4.4 GB (árbol) / 3.4 GB (desde ZIP); `next start` ≈ 175–200 MB. ¿El plan permite un build de ≥ 4 GB o hay que compilar fuera y subir `.next`? | PENDIENTE |
| Versión de Node | ≥ 22 disponible en el plan | PENDIENTE |
| Versión de MariaDB | **11.8.9 exacta** (el perfil la exige); los planes compartidos suelen ofrecer otra versión | PENDIENTE — si no es 11.8.9 el perfil no arranca (a propósito) |
| Permisos de BD | crear BD/cuenta con permisos solo sobre `hom_sintetico`, host `127.0.0.1`; `SHOW GRANTS` sin globales | PENDIENTE |
| Bind de MariaDB | `@@bind_address` loopback (en hosting compartido puede ser `*`; el perfil lo rechaza) | PENDIENTE |
| Conexiones | pool de la app: máx. 15 + 1 de control; límite de conexiones del plan | PENDIENTE |
| Almacenamiento | respaldos, `.next` (≈ cientos de MB), `UPLOAD_DIR` fuera del paquete | PENDIENTE |
| Proceso persistente | `next start` como proceso gestionado (reinicio, logs) | PENDIENTE |
| Red de salida | capacidad de denegarla o, al menos, comprobar que el bloqueo en proceso rige | PENDIENTE |

## 5. S09 — plan de contingencia (borrador; sin migraciones ni reclasificación)

S09 queda **sin cobertura** y no se reclasifica. Si Hostinger no cumple los requisitos (en particular MariaDB 11.8.9 con bind local y permisos acotados): (1) no se fuerza el perfil ni se relajan sus guardas; (2) la homologación se hace en un servidor propio/VM con el procedimiento de la sección 2; (3) se documenta qué requisito falló en esta tabla; (4) cualquier cambio de plan, migración o ajuste de política requiere una instrucción específica y aprobación de ChatGPT.

## 6. Mapa recorridos → comprobaciones en el artefacto (CI)

El recorrido de navegador existente corre contra el **artefacto en `next start`** (`CONS_NEXT_MODO=homologacion`), con la guarda del perfil (no la de CI), en seis grupos:

| Recorrido solicitado | Grupo(s) |
|---|---|
| 1 Facturación, cartera y cobro | `facturacion` |
| 2 Reportes Semanales hasta Mayor | **no cubierto como recorrido REP‑SEM F7/F8** (sigue en su arnés propio); sí cartera↔Mayor en `facturacion`/`contab` — ver limitaciones |
| 3 Compras, CxP, pago y conciliación | `cxp` |
| 4 Tesorería | `tesoreria` |
| 5 Fondos y liquidaciones | `tesoreria`/`contab` (según los pasos existentes) |
| 6 Cierre y reapertura | `cierre11`, `consol11` |
| 7 Inventario y canecas | `cierre11` (CIERRE‑11 canecas) |
| 8 Aislamiento y revocación | `consol11`, `contab` |

Limitaciones honestas: no se duplicaron suites; un recorrido «acreditado» significa que el grupo existente pasó contra el artefacto, no que se haya ampliado su cobertura.

## 7. Hallazgos de la auditoría de cierres (P0-D)

1. **`MIL06_ESTADOS_LAB` leída directamente en ~20 sitios** (rutas TMS, páginas `*-lab`, CxP). En producción real una variable puesta por accidente abría esas rutas/páginas aunque las guardas `exigirLab` siguieran cerradas. **Corregido de forma central y solo hacia más cierre:** al arrancar, un proceso `NODE_ENV=production` sin perfil de homologación verificado elimina la variable de su entorno (aviso en el log). Desarrollo, pruebas y el artefacto verificado no cambian. La prueba de CI arranca el paquete **productivo** con todo el entorno de homologación, la base sellada y sesiones de administrador y de un usuario con B1, y exige que cada ruta/página de laboratorio responda cerrada (≠ 200, sin 5xx).
2. **`reportes-lab/*` (anticipos‑clientes, compras‑ventas, flujo…) son informes de solo lectura** protegidos por módulo `contabilidad` + autorización fiscal B1, **no** por la guarda de laboratorio; responden en producción a usuarios autorizados. No se modificó (es diseño de MIL‑CONSOL‑02; cambiarlo requeriría decisión de negocio). Se deja un control positivo en la prueba para que quede explícito.
3. **`config/.env` persistente de Hostinger sobre‑escribe el entorno del proceso** (`load-env.ts`). Es la conducta existente; en el artefacto de homologación cualquier valor sobre‑escrito que contradiga el perfil (p. ej. `DB_NAME`) hace que el perfil se rechace y el proceso termine.
4. **Cobertura:** el recorrido de Reportes Semanales (REP‑SEM F7/F8) usa su propio arnés/BD (`rep_sem_arnes_*`) y **no** se corrió contra el artefacto; queda como pendiente explícito, sin reclasificar requisitos.
5. El paso del workflow `hostinger-paquete.yml` que importaba `schema.sql` con `--force … || true` se sustituyó por el instalador consolidado estricto (sin `--force`, sin ignorar errores).
