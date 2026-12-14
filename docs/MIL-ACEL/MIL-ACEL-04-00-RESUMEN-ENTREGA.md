# MIL-ACEL-04 — Resumen de entrega (2026-12-14)

**Estado global:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio. Nada está PROBADO por Contabilidad ni APROBADO PARA PRODUCCIÓN. A+B1 permanece NO APROBADO. No se tocaron bases reales, credenciales, main, despliegues, ni las ramas de Codex, Reportes Semanales, PriceSmart o el PR #719.

## Commits (rama `claude/milenium-integracion-principal`)
| SHA | Contenido |
|---|---|
| `0a6abde8` | Traspaso del motor, `cont_eventos` generalizada (lab), motor, 10 pruebas DB. CI `49323833977`: success; `motor.db.test.ts` 10/10 en MariaDB 11.8.9 |
| `018af284` | Tesorería contabiliza vía motor (política `contabilizacion`), recorrido completo, 10 pruebas DB |
| (este commit) | Contratos para Codex, matriz corregida, este resumen |

## §1 Traspaso
Identidad de `eventos.ts` y `evento-snapshot.ts` verificada por blob en la rama fiscal de Codex, en `codex/milenium-integracion-consolidada` y en la mía (MIL-ACEL-04-01).

## §2–3 `cont_eventos` y motor
ALTER mínimo y repetible solo en laboratorio, con precheck / postcheck (10 controles) / rollback, FK e idempotencia conservadas, eventos de solo inserción (triggers). Reglas versionadas de solo inserción; SINTETICA solo en laboratorio, en producción solo APROBADA (hoy no existe ninguna).

## §4 Primer recorrido completo (Tesorería)
Desembolso AUTORIZADO → transferencia/cheque EMITIDO (evento `TES_DESEMBOLSO_EMITIDO`: Dr PROVEEDORES / Cr TRANSITO_BANCARIO) → liquidación bancaria por conciliación (`TES_DESEMBOLSO_LIQUIDADO`: Dr TRANSITO / Cr BANCOS) → Mayor → balance de comprobación. Autorizar, entregar y "pago informado" NO contabilizan. Cobertura (`tesoreria-motor.db.test.ts`):
- éxito, reintento (no duplica), 10 emisiones concurrentes → 1 asiento;
- regla inexistente y modo PRODUCCION sin regla aprobada: la emisión se deshace completa (el desembolso sigue AUTORIZADO, número y voucher sin consumir);
- período cerrado: rechazo completo, también para el reverso;
- reversos autorizados: anular cheque o desembolso EMITIDO, deshacer conciliación (contra-asiento exacto, uno por evento, original intacto);
- política NULL (revocar la contabilización): no genera eventos nuevos, pero un evento previo se revierte al anular;
- aislamiento entre entidades y empresas (reglas y eventos propios).

**Límite honesto:** la "revocación de permisos" se verificó a nivel de servicio (política NULL) y con las pruebas HTTP/permisos existentes de Tesorería (guardas por ruta, 137 pruebas de permisos/tenant). No se añadió una prueba de navegador del nuevo flujo contable; el recorrido de navegador de MIL-ACEL-03 sigue verde sin cambios porque la política por defecto es NULL.

## §5 Contratos para Codex
`MIL-ACEL-04-02-CONTRATOS-CONTABILIZACION-PARA-CODEX.md`: firmas, códigos de error, tipos de evento propuestos por recorrido, frontera transaccional (una transacción del escritor, sin anidar). No se modificó ningún escritor de Codex.

## §6 Composición aislada con Codex `be2e9c9a` (rama `codex/mil-fiscal-fact-cierre-01`)
Realizada en un worktree desechable (no incorporada, no publicada):
- 1 conflicto de contenido en `src/lib/facturacion/facturas.ts` (dos zonas: importaciones y `listarViajesPendientes`). Resolución de laboratorio: lado de Codex, que es su evolución del protocolo fiscal.
- Una prueba WIP de mi base (`viajes-pendientes-fiscal.local.test.ts`, de `f9a46189`) depende de `listarViajesPendientesFiscal`, que `be2e9c9a` reemplaza: queda obsoleta. **Decisión pendiente de Codex**: retirarla o portarla.
- `tsc --noEmit`: limpio tras retirar esa prueba. Suite completa: 18 156 pruebas, 85 fallan, todas ya conocidas (84 main + 1 codex): "Sin fallas nuevas"; 43 fallas de la lista conocida dejan de fallar con la línea de Codex (lista a depurar al integrar).
- Pruebas DB de Tesorería, motor y libros fiscales en la composición: 86/86.
- Codex ya avanzó la rama a `78e9bdaa` (+1 commit: regresión de facturación en CI); esa no se compuso.
- Integración definitiva: pendiente de la acreditación conjunta y de resolver la decisión anterior.

## §7 Calidad y matriz
CI amplio y flujos especializados sin cambios; las fallas conocidas siguen listadas (133 líneas). Resumen P0 corregido: **suma directa de filas 402.5 = abierto 386.5 + mantenimiento 16** (la diferencia 394.5 vs 410.5 venía de comparar "abierto" con "suma de filas"; ahora el generador las publica juntas y aborta si no cuadran). Columnas nuevas *Verificación técnica* y *Aprobación de negocio* con criterio único: ninguna fila tiene aprobación de negocio registrada.

## Pendiente / riesgos
- Reglas y cuentas reales: decisión de Contabilidad (hoy solo sintéticas); `cont_cuentas_rol` vs `cont_cuentas_rol_motor` por unificar con Codex.
- Migración real de `cont_eventos`: requiere autorización explícita.
- Parser de extractos reales, formato real de cheque, ASISTE LIBROS, documentación/sandbox INFILE: sin cambios.
