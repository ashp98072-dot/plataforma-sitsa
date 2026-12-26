# MIL-ACEL-HOSTINGER-01 — Compatibilidad con Hostinger, empaquetado seguro y guardas de laboratorio

Base: SHA congelado `6b4938c7` (candidato HOMOLOGACION-02B intacto; no se tocó ninguna guarda, ni PriceSmart/RRHH/SKAS). Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en Linux/Node 22**. No hubo despliegue, migración, FEL real ni cambio de producción. A+B1: **NO APROBADO**.

## 1. Compilación de producción
| Prueba | Resultado |
|---|---|
| `next build` (Next 16.4.6, Turbopack, Node 22) desde el árbol de trabajo, `NODE_ENV=production`, **sin** ajuste de memoria | **FALLA**: «JavaScript heap out of memory» en la fase *Running TypeScript* (heap V8 por defecto ≈ 2 GB) |
| Igual con `NODE_OPTIONS=--max-old-space-size=4096` | **OK** (pico de un proceso ≈ 4,4 GB de RSS; compila en ≈ 55–60 s + TypeScript + generación) |
| `next build` desde el **contenido del ZIP** (`npm ci` + build, sin pruebas ni docs) con 4096 | **OK** (pico ≈ 3,4 GB) |
| Advertencias | 9 (Turbopack «Dynamic filesystem access»: rutas con `process.cwd()` + ruta dinámica, p. ej. evidencias de TMS y logo de canecas, hacen que el trazado abarque el proyecto; `middleware` obsoleto → `proxy`). No bloquean; no se corrigieron (fuera de alcance). |
| Tamaño de `.next` | ≈ 1,2 GB (server 540 MB + caché 660 MB): la caché no debe subirse ni conservarse |

**Consecuencia para Hostinger:** el build necesita ≈ 3,5–4,5 GB de RAM. En hosting compartido el límite suele ser menor; el comando de build debe llevar `NODE_OPTIONS=--max-old-space-size=4096` (variable de entorno de la app, **no se cambió código ni `next-command.mjs`** para no tocar el flujo de PriceSmart) y, si el plan no ofrece esa memoria, **compilar fuera (CI/VPS) o usar un VPS**. Requisito pendiente de confirmar con Hostinger: memoria disponible en build (hoy no verificable desde aquí).

## 2. Arranque con `next start` (vía `scripts/start-hostinger.mjs`)
Probado con el paquete compilado, MariaDB local desechable y archivo de entorno **fuera** de la carpeta del paquete (`../config/.env`):
- Arranca en < 0,1 s («Ready in 97 ms»); RSS en reposo ≈ 175–200 MB.
- `/login` 200 con `Cache-Control: private, no-store, no-cache` y **sin** `X-Powered-By`; `POST /api/auth/login` correcto → 200, contraseña errónea → 401.
- Sin variables de base de datos el servidor arranca pero responde 500 (esperado; el script avisa «DB_USER no definido»).
- El script carga el primer `.env` que encuentre entre `../config/.env`, `../../config/.env`, `../config/app.env`, `./.env.production`, `./.env`; el paquete **ya no contiene** ninguno de los de la raíz (ver §4), de modo que solo se usa el externo.
- Observación: `start-hostinger.mjs` no restringe la interfaz (escucha en todas; solo el modo sandbox usa 127.0.0.1). En VPS debe cerrarse el puerto con firewall/proxy inverso (ver informe de entorno). No se cambió.

## 3. Memoria y conexiones a MariaDB
- Un solo pool (`src/lib/db.ts`): `connectionLimit = 15`, `queueLimit = 50`, `maxIdle = 3`, `idleTimeout = 60 s`, keep-alive, IPv4 forzado. Más **1 conexión de control** independiente (cancelación `KILL QUERY`) creada solo cuando hace falta. En la prueba: 2 conexiones abiertas tras login.
- Máximo teórico por proceso ≈ 16 conexiones simultáneas. Si el plan limita `max_user_connections` por debajo de ≈ 20, hay que bajar `CONEXIONES_MAX_POOL` (decisión de configuración pendiente: **dato a confirmar con Hostinger**, R10).
- Un único proceso Node: no multiplicar instancias sin recalcular el total.
- Hallazgo: `sql/schema.sql` **por sí solo no es un instalador**: falla en la línea 2198 (`fact_pago_confirmaciones`, «Foreign key constraint is incorrectly formed») y crea 93 tablas. La base de homologación se instala con el mecanismo del arnés (volcado verificado, 394 tablas / 196 triggers), no con `schema.sql`.

## 4. Empaquetado seguro (`npm run pack:hostinger`)
Antes: copiaba todo salvo una lista corta de exclusiones (incluía `docs/` ≈ 37 MB con zips y bitácoras, `.github`, `.claude`, `artifacts`, `.lab-homologacion`, SQL y pruebas…).
Ahora (`scripts/hostinger/paquete.mjs`, `verificar-paquete.mjs`):
1. **Lista permitida** de la raíz (`src`, `public`, `sql`, `package*.json`, `next.config.ts`, `tsconfig.json`, `postcss.config.mjs`, `next-env.d.ts`, `DEPLOY-HOSTINGER.md`, `env.hostinger.example`) + los scripts de arranque y la **clausura calculada** de los scripts que el código de `src/` importa (los `scripts/ci/canecas/*`, `scripts/prototipos/mil-cont04/hechos.mjs`, etc.). Sin `docs/`, `infra/`, `.github/`, `.claude/`, `scripts/lab`, pruebas (`*.test.*`).
2. **Reglas de denegación en cualquier profundidad**: carpetas `.lab-homologacion`, `artifacts`, `C:`, `__pycache__`, `.git*`, `.claude`, `node_modules`, `.next`, `uploads`, `.builds`…; archivos `.env*`, `usuarios.txt`, `auth.secret`, `base-sintetica.sql`, `*.log`, `*.pid`, claves/certificados (`.pem .key .pfx .p12`), comprimidos, bases locales, nombres de volcado/respaldo, SQL fuera de `sql/` o `src/**/sql/`; **escaneo de contenido** (claves privadas, tokens de GitHub, credenciales AWS, `DB_PASSWORD/AUTH_SECRET/FEL_*…=` con valor real, marcas de volcado `-- MariaDB dump`).
3. **Fail-closed**: si algún archivo seleccionado viola una regla el empaquetado **falla y no copia nada**. Tras comprimir, el ZIP **se extrae y se verifica de nuevo** (contenido real); si falla se borra.
4. Resultado real: 2 545 archivos (6,8 MB), 0 violaciones. Los 466 archivos de `sql/` viajan porque son el esquema/migraciones; ninguno es un volcado.

**Pruebas negativas** (`src/lib/hostinger/paquete.test.ts`, 12): privados plantados en 36 ubicaciones (`.env*`, `.lab-homologacion/*`, `artifacts`, `C:`, `docs`, `.git`, `.claude`, `uploads`, `*.pem/key/pfx`, volcados, `usuarios.txt`, `auth.secret`…) no entran; los plantados dentro de carpetas permitidas (`src/.env`, `src/lib/*.pem`, `sql/dump-*.sql`, `public/backup.zip`) hacen fallar el empaquetado sin copiar nada; un ZIP malo es rechazado por la CLI (código 1); reglas de contenido; el repositorio real queda limpio e incluye toda la clausura de scripts.
Workflow `MIL-ACEL Hostinger paquete`: pruebas → empaquetar → verificar ZIP → **compilar en producción desde el ZIP** → `start-hostinger` → comprobaciones HTTP (con MariaDB 11.8.9 desechable).

## 5. Funcionalidades que dependen exclusivamente de las guardas de laboratorio
Las guardas **no se tocaron**. Inventario (código inspeccionado):
- **Modo laboratorio** (`modoLaboratorioSintetico`): `NODE_ENV ≠ production` **y** `MIL06_ESTADOS_LAB=si`. Invariante explícito: «el laboratorio sintético jamás se habilita en procesos de producción». Alcanza 38 archivos fuente.
- **Perfiles de base** (`estados-lab.ts`): Windows (MariaDB 11.8.9, `127.0.0.1:3407`, `mil06_app`/`mil06_sintetico`), CI Claude (`mil_ci_*`, 3407, `GITHUB_ACTIONS`), CI Codex (`mil06_ci`, Linux, `/var/lib/mysql/`, 3306), REP-SEM integrado (3416). Ninguno admite un servidor de homologación en Hostinger.
- **Marca en la base** (`esLaboratorioTx`, tabla `cont_motor_laboratorio`): TMS (planes, cargos, reportes de viajes/liquidación) y partes de Contabilidad/CxC.
- **Simulación FEL**: `FEL_ANULACION_SIMULADA=LABORATORIO` (`src/instrumentation.ts`, solo `NODE_ENV≠production`), `NOTAS_FISCALES_PUERTO=SIMULADO_LABORATORIO` (solo `NODE_ENV≠production`), recuperación de certificación. **Sin ellas la certificación responde 503** y no existe adaptador real (D06/D07).
- **Banderas por función** (`MIL_CXC_*_LAB`: control de crédito, cuotas, compensaciones, cheques, notas contables, moneda extranjera, exigir contabilizada; `MIL07_CXP_ANTICIPOS_LAB`, `MIL04_LAB`, `MIL05C_LAB`).
- **Rutas/pantallas `*-lab`** (API: `fel-lab`, `estados-lab`, `reportes-lab`, `importacion-lab`, `fiscal-lab`, `conciliacion-lab`, `cxc/{anticipos,limites,cartera-unificada,vencimientos,devoluciones,notas,cuotas,compensaciones,condiciones,estado-cuenta,abiertos}-lab`, `cxp/anticipos-lab`, `cxp/origen-compra/…/registrar-lab`; páginas `estados-lab`, `fiscal-lab`, `conciliacion-lab`, `importacion-lab`).
- Los guiones de demostración (cierre acreditable, Tesorería, CxC, canecas) usan estas piezas: **en `next start` productivo quedan cerradas por diseño** (comprobado en el arranque del paquete: sin sesión las rutas `-lab` responden 401/404/405 y nunca 200, y el workflow lo repite; la página `estados-lab` con sesión de administrador entrega el 404 de Next (`MIL06_ESTADOS_LAB` no está definida); el rechazo «Laboratorio no disponible» con sesión y entidades reales se apoya en las pruebas existentes de las guardas, que no se modificaron).

**Consecuencia y decisión requerida (no se implementa sin aprobación de ChatGPT):** un entorno de homologación en servidor no puede reutilizar tal cual esas guardas (prohíben producción y fijan puertos/identidades locales). Opciones para decidir:
- **A.** Servir en Hostinger solo los módulos que no dependen de guardas y dejar los recorridos de laboratorio en el laboratorio local de Walter.
- **B.** Añadir un perfil **nuevo e independiente** «homologación-servidor» (patrón ya usado por los perfiles de CI: no relaja ninguno de los existentes) con exigencias propias: host/base/usuario/versión exactos, marca firmada dentro de la base (token), lista cerrada de IP/dominio, FEL simulado solo en ese perfil, y prohibición expresa de coexistir con credenciales de producción. Requiere revisión de seguridad independiente porque toca el invariante «jamás en producción».
- **C.** Un tercer modo de ejecución distinto de `production` y `development` (p. ej. `NODE_ENV=production` + banderas): **no recomendado** (debilita el invariante).
Recomendación técnica: **B**, con revisión de ChatGPT antes de escribir una sola línea.
