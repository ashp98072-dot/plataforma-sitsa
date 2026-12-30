# NOVALVION SEG-01 — Seguridad y actualización de dependencias

Rama `claude/novalvion-seg01-dependencias` (base: candidato B10 `27eef79e`, sin tocar la rama B10 congelada).
Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (ver §6). **No desplegado.** A+B1 sigue NO APROBADO.

## 1. Resumen

| Origen | `npm audit` (total / prod) | GitHub Advisory DB (lockfile) | Next.js |
|---|---|---|---|
| `github/main` (3-dic-2026; probable base de lo desplegado, **por confirmar**) | 16 (3 crít, 5 alt, 8 mod) / 5 (4 alt, 1 mod) | 12 avisos (2 crít, 6 alt, 4 mod; 4 en producción) | 16.4.6 → dentro del rango afectado por los 8 avisos del 15-dic |
| B10 `27eef79e` | 0 / 0 | — | 16.4.6 → **afectado** (npm audit aún no lo reflejaba) |
| **SEG-01** | **0 / 0** | **0 avisos (629 paquetes)** | **16.5.3** |

Hallazgo importante: `npm audit` daba 0 en B10 pero **Next 16.4.6 estaba dentro del rango afectado (16.0.0–16.5.1)** de los 8 avisos publicados el 15-dic-2026 (imagen, HEAD, Server Actions, credenciales de plataforma, etc.). El fix es 16.5.2 (no hay backport a 16.4). Por eso la corrección no depende solo de `npm audit`: se añadió contraste contra la GitHub Advisory Database y la nota oficial de Next.js.

## 2. Diferencias B10 vs lo desplegado (solo lectura)
- El conector de Hostinger **no está autenticado**: no se leyó nada de Hostinger. No se inventó ninguna vulnerabilidad.
- B10 está 819 commits por delante de `github/main` y 0 detrás. Si Hostinger corre `main`, las dependencias vulnerables salen del lockfile de `main` (§3). **Se necesita**: (a) listado completo del escaneo de Hostinger (38: 3 crít/21 alt/11 mod/3 desc.) y (b) commit/ZIP exacto desplegado.
- Una parte del conteo de Hostinger (38 > 16) puede deberse a que su escáner cuenta ocurrencias por ruta/versión duplicada o a avisos de Next.js/transitivos que npm aún no publicaba.

## 3. Matriz antes/después (lockfile de `main` → SEG-01)

| Paquete | Tipo | Antes (main) | Después | Aviso | Sev. |
|---|---|---|---|---|---|
| vite | dev/trans. | 8.2.4 | 8.2.6 (override) | GHSA-p4f5-76q4-ffq7 (RCE servidor dev) | crítico |
| cross-spawn | dev/trans. | 7.0.6 | 7.1.2 (override) | GHSA-ghv9-86vm-4v8m, -w3gc-668g-rf8f, -m6qr-m48x-3xhh (Windows) | crít/alto |
| mysql2 | **prod** | 3.23.2 | 3.27.0 | GHSA-f763-mv98-7rv9 (SQLi con NO_BACKSLASH_ESCAPES) | alto |
| unzipper (vía exceljs) | **prod** | 0.10.14 | 0.12.5 (override) | GHSA-2756-j7rr-9464 (Zip Slip) | alto |
| zod | **prod** | 4.4.3 | 4.6.7 | GHSA-mrhx-c7xc-m3w5 (memoria) | alto |
| ws | dev/trans. | 8.22.0 | 8.23.4 (override) | GHSA-37g9-w4hg-h9qr | alto |
| semver | **prod** (vía sharp) | 7.8.5 / 6.3.1 | 7.8.6 / 6.3.2 | GHSA-rfgr-cjwv-66j6 (ReDoS) | moderado |
| minimatch / @typescript-eslint | dev | 10.2.6 / ≤8.72.2 | 11.0.x / ≥8.79 | GHSA-c859-jr93-m5j4, -g3hv-75wg-m249 | moderado |
| vitest (cadena vite) | dev | vite 8.2.4 | 4.1.12 + vite 8.2.6 | vía vite | crítico |
| **next** | **prod** | 16.4.6 | **16.5.3** | 8 avisos 15-dic-2026 (6 altos, 2 medios) | alto |
| **sharp** | **prod** | 0.35.5 | **0.35.6** | avisos sharp corregidos en 0.35.6 | alto |
| eslint-config-next | dev | 16.4.6 | 16.5.3 | acompaña a next | — |

Cambios propios de SEG-01 sobre B10 (que ya traía los overrides y mysql2/zod/etc.): `next` 16.4.6→16.5.3, `eslint-config-next` →16.5.3, `sharp` 0.35.5→0.35.6 (+ paquetes `@next/safe-image-optimization-*` que Next 16.5 añade como opcionales por plataforma, incluida win32-x64 de Windows), y el guardia `next-config-build-workers.test.ts` que fija la versión (misma verificación, contra la versión instalada).

Sin `npm audit fix --force`; sin tocar guardas, funcionalidad, PriceSmart, RRHH ni SKAS.

## 4. Vulnerabilidades residuales
Ninguna conocida a 30-dic-2026 en `npm audit` (total y `--omit=dev`) ni en la GitHub Advisory DB. Observaciones:
- Aviso de Next.js «middleware/proxy no es frontera de autorización»: la plataforma ya valida sesión/empresa/permiso en servidor, no en middleware.
- Las bases de avisos van con retraso: se repite la auditoría en cada paquete a desplegar (workflow `seg01-auditoria-dependencias.yml`, solo lectura, + `scripts/ci/seguridad/avisos-github.mjs`).
- Dependencia obsoleta no vulnerable: `glob@7.2.3` (deprecada).

## 5. Mensaje sobre el escáner de Hostinger
No se puede afirmar que los 38 de Hostinger queden en 0 sin ver su listado y su fuente de avisos. Se reescanea el paquete corregido tras recibir ese listado.

## 6. Verificaciones
| Verificación | Resultado |
|---|---|
| `npm ci` + `npm audit` / `--omit=dev` | 0 / 0 |
| GitHub Advisory DB (629 paquetes) | 0 avisos (run 52756692400 en d782be6c; la rama final cambia solo un test) |
| `tsc --noEmit` | OK (exit 0) |
| `NODE_ENV=production npm run build` | OK |
| vitest + MariaDB | ver §7 |
| CI (amplia, CxC, homologación, paquete, Windows 5.1, carga/concurrencia) | ver §7 |

## 7. Resultados CI en el SHA final
SHA de código final: `0e3694a5b627aedb837729199d8ee6fb8e4b566d` (los commits posteriores son solo documentación).

| Ejecución | Run | Resultado |
|---|---|---|
| Auditoría npm + GitHub Advisory DB (en d782be6c; después solo cambia un test) | 52756692400 | success: 0/0 y 0 avisos |
| Integración amplia (17 jobs) | 52758894576 | 16/17 verdes; solo `historial-completo-compras` rojo **por diseño** (igual que B10) |
| CxC | 52758899305 | success |
| Homologación Hostinger | 52758903551 | success |
| Paquete Hostinger | 52758907613 | success |
| Windows PowerShell 5.1 | 52758911863 | success |
| Rendimiento/concurrencia/carga HTTP B10 (503 `SERVIDOR_SATURADO`) | 52758916110 | success |

Vitest local (MariaDB 10.11, puerto 3431): 17,208 pasan, 5 fallan, 2,248 omitidos. Los 5 dependen del historial git completo o del guardia de Compras (rojo por diseño) y son idénticos en el worktree B10 sin cambios; en CI (checkout superficial) solo falla el job de Compras. Un fallo real detectado y corregido: el guardia que fija la versión de Next (`next-config-build-workers.test.ts`) exigía 16.4.6; se actualizó a 16.5.3 (misma verificación contra la versión instalada).
Arranque auténtico (artefacto, verificador, latido, banner), aislamiento por empresa, integridad contable e idempotencia quedan cubiertos por los jobs anteriores (homologación, paquete, Windows, amplia).

## 8. P3 — Paquete corregido y plan de actualización (sin desplegar)
1. **Parche independiente sobre lo desplegado (sin adelantar Milenium)**: viable. Dry-run sobre el `package.json`/lock de `main`: subir `next`, `eslint-config-next`, `sharp`, `mysql2`, `zod` y añadir los `overrides` (vite, ws, cross-spawn, unzipper, semver) deja `npm audit` en **0 de producción / 1 moderado dev**. Requiere confirmar el SHA desplegado y generar una rama `parche-seguridad` desde ese SHA (solo `package.json`+lock+test de versión); se verifica con build + suite + paquete Hostinger antes de ofrecerla.
2. **Procedimiento** (solo con autorización explícita): respaldo del directorio de la app y de la BD; subir paquete verificado; `npm ci` + `npm run build` en el servidor; reinicio; post-chequeos (`/login` 200, 503 `SERVIDOR_SATURADO` intacto, verificador y latido, rutas con empresa/permiso); **rollback**: restaurar el directorio anterior y reiniciar (las dependencias no cambian el esquema de BD).
3. Mysql2 3.23→3.27 y Next 16.4→16.5 son menores/patch dentro del mismo major: sin cambios de esquema.

## 9. Recomendación
Adoptar SEG-01 antes de cualquier despliegue de B10 (Next 16.5.3 es obligatorio por los avisos del 15-dic). Si hay producción activa sobre `main`, aplicar primero el parche independiente de §8.1 tras confirmar el SHA desplegado y el listado de Hostinger.

## 10. Actualización posterior a SEG-02 (flatted y js-yaml)
Dirección Técnica detectó dos dependencias sin actualizar en el lockfile de SEG-01: `js-yaml` 4.3.2 y `flatted` 3.4.4 (avisos de Hostinger que `npm audit` no listaba). Se añadieron overrides `js-yaml ^4.3.3` y `flatted ^3.6.1` → resueltos 4.3.3 y 3.6.1; `npm audit` 0/0.
**SHA final de SEG-01: `9c6e0e6ec480e214e4aae1cbdfe03da20caa76b3`** (código; los commits posteriores son documentación). CI: amplia 52771240886 (16/17, solo `historial-completo-compras` rojo por diseño), CxC 52771247127, homologación 52771251250, paquete 52771255333, Windows PS5.1 52771259473 y carga B10 52771263389: success; auditoría 52771241926: success.
Ver `NOVALVION-SEG02-PARCHE-PRODUCCION.md` para la matriz de los 38 avisos de Hostinger.
