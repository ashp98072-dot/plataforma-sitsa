# MIL-ACEL-07 — Resumen de entrega (parcial)

Rama: `claude/milenium-integracion-principal`. A+B1 sigue **NO APROBADO**. Todo en laboratorio; sin certificación real, sin migraciones reales, sin tocar ramas de Codex, PriceSmart ni PR #719.

## Estado por bloque (implementado ≠ verificado ≠ integrado ≠ aprobado)
| Bloque | Implementado | Verificado técnicamente | Probado en navegador | Aprobado negocio |
|---|---|---|---|---|
| §1 Contabilización en emisión/anulación (lab) | Sí (`contabilizacion.ts`, hook `antesDeAutorizar`) | Sí: 8 pruebas MariaDB (rollback, idempotencia, concurrencia, sin marca de lab → no contabiliza) | Borrador→Emitida→Anulada en pantalla (F11–F13); el tramo certificado solo por prueba de BD | No |
| §2 Anulación de factura certificada | Sí: solicitud → anulación fiscal simulada → anulación local + un reverso; incierta ⇒ PENDIENTE sin revertir; ruta `anulacion-fiscal` y botón de UI; **servicio no registrado por defecto (503)** | Sí: pruebas 10–11 y 4 de ruta | Parcial: la UI muestra `ANULACION_FISCAL_REQUERIDA` y ofrece la solicitud; no hay certificador cableado en la app | No; política pendiente de homologación fiscal. No se inventó el contrato de INFILE |
| §3 F7 | Sí (ruta, permiso `facturar_reportes`, panel, hash, duplicados, reintentos) | Sí: 5 pruebas HTTP + 5 de BD | Sí: 15/15 (F0–F13), `docs/MIL-ACEL/evidencia-f7/` | Política de importe = LABORATORIO pendiente de ratificar; IVA pendiente |
| §4 Tesorería ↔ devolución CxP | Sí: `ingresos-devolucion.ts`, `tes-t5-ingresos-laboratorio.sql`, contrato `MIL-ACEL-07-01-…` | Sí: 10 pruebas MariaDB (idempotencia, 8 reintentos, concurrencia, rollback, período cerrado, reverso único) | No aplica | No. **No conectado** al escritor de Codex (no modificado) |
| §5 UI | Facturación: acción de anulación fiscal y mensajes; Reportes: panel F7 | tsc, pruebas de componentes | Capturas 01–09 | — |
| §6 Extractor Milenium, centros de costo, reportes fiscales, monedas | **No iniciado** | — | — | — |

## Pendiente declarado
- §5 pulido de Tesorería y §6 completo: no se hicieron en este tramo.
- El recorrido F7/Facturación aún no corre en CI (se ejecuta con `scripts/ci/rep-sem/recorrido-f7.sh`).
- Certificación real, reconciliación FEL-3 y política de anulación certificada: dependen de homologación fiscal.
- `actualizarFacturaBorrador` para borradores de origen reporte todavía aplica la regla de tarifa de viaje.
- Usuarios Admin-global necesitan `usuario_empresa` explícito para la autorización B1.
- En el CI de `716b5e67` falló una vez `facturacion-fiscal-mariadb` (umbral de 103); no se reprodujo local ni en `0c1cc588` (verde). En `46f2ecce` (solo documentación; mismo código que `dc1d5174`, verde) volvió a fallar `integracion-vigente.db.test.ts` J) y L) con `expected 403 to be 409` / `ronda 22: Sin autorización fiscal para la entidad.`: dos sesiones concurrentes sobre el mismo viaje reciben 403 en vez de 409/éxito. Es INTERMITENTE en 11.8.9 (no reproducido en 6 corridas locales en 10.11) y esos escritores (`crearFactura`) no cambiaron en lógica de bloqueo en este tramo; **causa raíz sin determinar** — se trata como defecto abierto de concurrencia (posible `NO_AUTORIZADO` espurio bajo contención), no como prueba aceptable. No se enmascaró con reintentos.

## SHA relevantes
`6835b759` F7 (CI verde) · `716b5e67` §1/§2 · `f047e7e1` Tesorería §4 · `0c1cc588` CI detallado (verde) · `dc1d5174` anulación fiscal UI/ruta + recorrido.
