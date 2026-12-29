# NOVALVION — Bloque 08: cierre técnico y preparación de aceptación

Rama `claude/novalvion-b08-cierre-tecnico` sobre `77a092e0` (B07). Datos SINTÉTICOS; sin FEL real; A+B1 NO APROBADO; candidatos congelados, main y producción intactos. Estados: IMPLEMENTADO / VERIFICADO TÉCNICAMENTE (no PROBADO con datos reales ni APROBADO PARA PRODUCCIÓN).

## P0 — 20 parciales P0 (detalle: `B08-EVIDENCIA-P0-REQUISITOS.md`)
Se contrastó cada criterio con la implementación. 7 acreditados sin pendiente propio; 11 técnicos con dependencia de decisión/dato; 1 con proveedor real (D11); 1 bloqueado por tercero (D12). **Brecha real cerrada:** D18 — la guarda estática no cubría la atribución fiscal del viaje (`tms_planes_viaje.entidad_fiscal_id`); ahora solo un escritor con protocolo B1 puede tocarla (se verificaron los 7 escritores de planes). La matriz original no se alteró. La conclusión de B07 («todo lo programable está terminado») queda **corregida**: había una brecha (D18) y texto obsoleto (A09); los 24 parciales restantes siguen pendientes de este mismo contraste.

## P1 — Desembolsos sin factura (`concurrencia-escritores.db.test.ts`, P1-a…e)
Cada desembolso sin factura aparece **individualmente** en «Pagos pendientes de aplicación»; el Mayor se mueve exactamente por su monto y el auxiliar no; la conciliación Mayor–Auxiliar queda sin diferencia sin explicar. Aplicación posterior y múltiple (la suma debe igualar el desembolso: el remanente no tiene política), duplicados (`DESEMBOLSO_YA_VINCULADO`, misma clave idempotente), conciliación bancaria (LIQUIDADO, sigue pendiente de aplicar) y anulación (restaura el Mayor; reversa el pago vinculado). **No se asume que cargar a Proveedores sea política:** alternativas A–D con ejemplo numérico en `B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md` (C-1).

## P2 — Concurrencia real de escritores (nivel: SERVICIOS; no HTTP ni navegador)
FEL simulado (Mock) + CxC + CxP + Tesorería + Contabilidad, FK activas, 11.8.9 en CI, escala 60 documentos por escenario. Invariantes verificados: sin duplicados, sin sobreaplicación, asientos cuadrados, Clientes = emitido − cobrado, ningún efecto en la otra empresa, sin deadlocks.

| Escenario | Operación | n | ok | p50 ms | p95 ms | p99 ms | ops/s | Errores esperados |
|---|---|---|---|---|---|---|---|---|
| E1 | emitir factura (2 intentos simultáneos c/u) | 120 | 120 | 763 | 1295 | 1312 | 91 | — (idempotente) |
| E2 | cobro (2 intentos por clave) | 120 | 120 | 725 | 1373 | 1435 | 83 | — |
| E3 | 8 cobros distintos, 1 factura | 8 | 1 | 37 | 61 | 61 | 131 | 7 `SOBREAPLICACION` |
| E4 | pago CxP (2 intentos por clave) | 120 | 120 | 252 | 433 | 442 | 269 | — |
| E4 | 6 desembolsos, 1 factura | 6 | 1 | 14 | 26 | 26 | 229 | 5 `SOBREAPLICACION` |
| E5 | 6 emisiones del mismo desembolso | 6 | 1 | 19 | 26 | 26 | 233 | 5 `VERSION_OBSOLETA` |
| E6 | mezcla emisión→cobro + pago CxP + lecturas | 180 | 180 | 220 | 2353 | 2501 | 70 | — |
| E7 | lecturas con 4 sesiones (A, B, otra empresa, sin B1) | 240 | 180 | 201 | 378 | 400 | 597 | 60 rechazos del usuario sin B1 (esperado) |

Límites: un solo proceso Node con pool; las latencias incluyen la espera por bloqueos entre escritores del mismo ámbito; no mide HTTP, navegador ni red. Capacidad objetivo pendiente (decisión T-1).

## P3 — Decisiones y solicitudes
`B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md`: 7 decisiones contables con alternativas, ejemplo, efecto, módulos, requisitos y espacio de aprobación; administrativas y técnicas separadas. `B08-SOLICITUDES-EXTERNAS.md`: lista exacta para Milenium, INFILE, SAT/Contabilidad y SKAS, sin datos reales.

## P4 — Migración (`B08-MIGRACION-ENSAYO-Y-FORMATOS.md`)
Ensayo integral de 10 formatos × 2 entidades con conciliación global, repetibilidad, reversión y **respaldo→restauración→contenido idéntico (SHA-256)→reintento idempotente**. Clasificación: 3 importables (cuentas, centros, saldos contables en borrador), 4 promovibles (períodos, clientes, saldos bancarios, CxC abiertas), 3 bloqueados solo preparables (proveedores, cheques pendientes, CxP abiertas).

## Pendiente
24 parciales no P0; medición de capacidad por HTTP/navegador; decisiones C-1…C-7, AD-1…AD-4, T-1…T-3; datos/documentos externos.
