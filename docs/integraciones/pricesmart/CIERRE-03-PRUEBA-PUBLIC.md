# PRICESMART-CIERRE-03 — Prueba REAL de privilegios heredados de `PUBLIC`

Valida, contra una **MariaDB real y efímera** (no simulada, no la base real), la comprobación de privilegios efectivos del instalador de **#717** (`scripts/ci/pricesmart-homologation/bundle.mjs`, SHA `f1d4838e7d1117e6737500822367d1b60afb663b`): que lo concedido a `PUBLIC` se detecta (`PUBLIC:` en `extra`) y que `upgradeOps` **falla cerrado** con `OPS_PRIVILEGES_MISMATCH` sin dejar `account:ops` en `COMPLETE`.

**Estado: VERIFICADO TÉCNICAMENTE en CI (laboratorio efímero). NO probado con PriceSmart ni aprobado para producción.** #715/#716/#717 no se tocaron: el bundle se **importa de un worktree** del SHA indicado en el runner; no se copia al repositorio.

## Qué se ejecuta
- Script: [`scripts/ci/pricesmart-privileges/public-inheritance.real.mjs`](../../../scripts/ci/pricesmart-privileges/public-inheritance.real.mjs).
- Workflow: [`.github/workflows/pricesmart-public-privileges.yml`](../../../.github/workflows/pricesmart-public-privileges.yml) (`push` a esta rama solo si cambian esos archivos, o `workflow_dispatch`). `fetch` de `refs/pull/717/head` y **falla si el SHA ya no es `f1d4838e7`**.
- Aislamiento: instancia propia de `mariadbd` en un directorio temporal, `--skip-networking` (solo socket Unix), sin variables `DB_*`/`MYSQL_*`/`MARIADB_*` (el script las rechaza), contraseñas aleatorias solo en memoria, exige el acuse de laboratorio. Nada se ejecuta en C: ni contra Hostinger ni contra ninguna base real.
- Fixture: un sandbox «COMPLETO» mínimo (comentario de propiedad, fila de entorno, marcador con `CHECK` ampliado, tablas/columnas derivadas de `ROLE_POLICY.ops`), que `preflightProvision` acepta como `COMPLETE`.

## Casos y resultados (run [47139014582](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/47139014582), SHA `b9a2eb45a`)

| Caso | MariaDB 11.8.9 (Ubuntu 24.04) | MariaDB 10.6.23 (Ubuntu 22.04) |
|---|---|---|
| S0 sin concesiones a PUBLIC: converge a `EXACT`/`COMPLETE`, idempotente (`ALREADY_UPGRADED`), sin falso positivo | ✅ (`SHOW GRANTS FOR PUBLIC` devuelve **0 filas**) | n/a (ver H1) |
| S1 `GRANT SELECT ON <esquema>.<tabla> TO PUBLIC` → `extra` incluye `PUBLIC:GRANT SELECT ON …`; `upgradeOps` lanza `OPS_PRIVILEGES_MISMATCH`; marcador `account:ops` = `FAILED` (detalle `OPS_PRIVILEGES_MISMATCH`), nunca `COMPLETE`; **el reintento también falla** (recrear la cuenta no arregla lo heredado); tras `REVOKE … FROM PUBLIC` converge a `COMPLETE` | ✅ | — (sin PUBLIC) |
| S2 igual con `GRANT SELECT ON <esquema>.* TO PUBLIC` | ✅ | — |
| S3 igual con `GRANT SELECT ON *.* TO PUBLIC` | ✅ | — |
| S3b tras revocar, PUBLIC vuelve al estado inicial (la prueba no deja concesiones) | ✅ | — |
| S4 [SIMULADO] conexión que responde errno 1064 a `SHOW GRANTS FOR PUBLIC` | ✅ | ✅ |
| S5 [SIMULADO] error inesperado (errno 1045) al leer PUBLIC: **no se traga**, la cuenta no queda `COMPLETE` | ✅ | ✅ |
| H1 [REAL] servidor < 10.11: `SHOW GRANTS FOR PUBLIC` falla con **errno 1959**; el bundle de #717 **no lo tolera** | n/a | ✅ (caracteriza el hallazgo) |
| H2 [REAL] con 1959 añadido a la lista (copia temporal en el runner), `upgradeOps` converge a `EXACT`/`COMPLETE` | n/a | ✅ |

Conclusión sobre lo pedido: **en MariaDB 11.8.9 (la versión pinada del sandbox) la herencia de PUBLIC se detecta y el instalador falla cerrado sin dejar la cuenta `COMPLETE`**, con la concesión a nivel de tabla, de esquema y global. El caso «sin PUBLIC» está cubierto con un servidor real (11.8.9 sin concesiones, y 10.6.23 sin la función), más dos casos simulados claramente rotulados.

## ⚠ HALLAZGO sobre #717 (no corregido aquí; #717 está congelado)
En un servidor **sin soporte de PUBLIC (< 10.11)** `SHOW GRANTS FOR PUBLIC` devuelve **errno 1959** (`ER_INVALID_ROLE`, «Invalid role specification `PUBLIC`»). El bundle solo tolera `[1064, 1141, 1133, 1396]` (`effectivePrivilegeKeys`, bloque `try/catch` de PUBLIC), por lo que **en esos servidores `upgradeOps` falla** (no deja `COMPLETE`; falla cerrado, pero impide la actualización) aunque no haya nada heredado. El comentario del código («servidor sin PUBLIC / sin concesiones: nada que heredar») es correcto en intención pero la lista de errno está incompleta. S4 (simulado con 1064) **no lo habría detectado**; solo lo reveló el servidor real (H1).
- **Impacto práctico:** bajo mientras el sandbox use MariaDB ≥ 10.11 (el repositorio fija 11.8.x). Relevante si alguien instala el sandbox en una distribución con 10.6 (p. ej. Ubuntu 22.04).
- **Corrección propuesta (para el autor/auditoría de #717; NO aplicada):** añadir `1959` a la lista tolerada, y mantener la propagación de cualquier otro errno (S5). H2 demuestra en CI que esa única línea hace converger `upgradeOps` en 10.6.23.
- **DECIDIDO (P9): MariaDB 11.8.9 es el objetivo; NO se añade errno 1959 ni se modifica #717.** El hallazgo H1/H2 queda documentado como límite conocido para servidores < 10.11. (Pregunta original:) ¿se corrige en #717 tras la auditoría, o se **exige ≥ 10.11** en el instalador (preferible: falla cerrado con un mensaje claro) en vez de tolerar versiones sin PUBLIC?

## Limitaciones
- El fixture es mínimo (tablas con columnas enteras derivadas de la política), no el esquema completo del TMS: valida la lógica de privilegios, no el aprovisionamiento completo.
- La cuenta `ops` se crea con `CREATE USER … @127.0.0.1`; la prueba nunca se conecta con ella (no hay red).
- Solo se probó `account:ops` (la ruta `upgradeOps`); `privilegeDiff` para `app`/`worker`/`monitor` usa la misma función, pero sus casos no se ejecutaron.
- 10.6.23 es el paquete de Ubuntu 22.04; no se probó 10.11 ni 11.4 (ambos con PUBLIC, se espera el mismo comportamiento que 11.8.9).
- La concesión `ON *.*` a PUBLIC se revoca al final; el servidor se destruye en cualquier caso.
