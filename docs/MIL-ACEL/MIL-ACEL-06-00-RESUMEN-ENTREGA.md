# MIL-ACEL-06 — Integración principal de Facturación y cierre de recorridos comerciales (resumen de entrega)

Alcance: SOLO laboratorio (bases desechables, datos sintéticos, proveedor FEL simulado). **A+B1 sigue NO APROBADO.** No se certificó ante la SAT, no se inventó ningún contrato de INFILE, no hubo despliegues, migraciones reales ni credenciales productivas, no se tocó PriceSmart/PR #719 ni las ramas de Codex o Reportes Semanales, y no hubo merge a `main`.
Rama: `claude/milenium-integracion-principal`.

## 1. Traspaso de Facturación y autorización fiscal
- Recibido el paquete de Codex `codex/mil-fiscal-fact-cierre-01` (`b017e7a4…`) y fusionado en mi rama (`17286a74`). Único conflicto: `facturas.ts`; se tomó la versión fail-closed de Codex y se conservó mi helper de viajes pendientes.
- `ORIGEN-SIN-CONFIRMAR.patch` **no se aplicó**. Revisado: solo contiene cabeceras `Cache-Control` y un `password: ""` de una MariaDB desechable local; sin secretos.
- Las ramas originales de Codex no se modificaron (solo `git fetch`).

## 2. Cierre de Facturación (las 70 pruebas)
- No se eliminó ni debilitó ninguna aserción. Se separó por naturaleza:
  - `integracion-mariadb.test.ts`: **16** pruebas de migración y datos históricos (fixtures SQL anteriores, preflight, idempotencia).
  - `integracion-vigente.db.test.ts`: **83** pruebas de comportamiento vigente sobre el esquema real (schema.sql + FACT-1..4 + FEL-2a + modelo REP + dependencias fiscales), con entidad, asignación fiscal y estado de Reportes habilitado.
- Cambios de contrato documentados en los comentarios de la prueba: un viaje/entidad ajena se rechaza de forma uniforme con 403 fiscal; una factura inexistente para la empresa → 404.
- Correcciones de código (pequeñas): `conEscrituraFiscalFactura` (404 correcto) y `fiscal-transaccion.ts` (un viaje ajeno ya no se reporta como «otro usuario está facturando»).
- CI: nuevo job `facturacion-fiscal-mariadb` (MariaDB 11.8.9, puerto 3413) con suite unitaria, suites del arnés (101 pruebas, verificación JSON), autorización fiscal, migraciones (≥16) y artefactos.

## 3. Integración con el motor contable (§3)
`src/lib/facturacion/contabilizacion.ts`: `contabilizarFacturaTx` y `reversarFacturaTx`. Recorrido probado (6 pruebas DB): servicio → viaje → borrador → certificación simulada → emisión → evento `FACTURA_EMITIDA` → partida (Dr Clientes / Cr Ventas / Cr IVA por pagar) → Mayor → estados; contabilización **una sola vez** (reintento y 5 llamadas concurrentes → mismo evento/asiento); bloqueos sin escritura (sin permiso fiscal, rol sin cuenta, sin marca de laboratorio, factura ajena); anulación → un único reverso.
- El adaptador **no** lo invoca ninguna ruta, pantalla ni `emitirFactura`; las guardas «INERTE» ahora admiten exactamente ese adaptador y verifican que nadie más lo llame.
- Reglas definitivas: sujetas a aprobación de Contabilidad.

## 4. F7 — Reporte aprobado → borrador de factura (§4)
`src/lib/facturacion/desde-reporte.ts` + vínculo en `crearFactura` (misma transacción fiscal):
- Verifica la integridad de la aprobación (huella congelada = contenido actual) antes de leer; reporte no aprobado, inexistente o con huella rota → BLOQUEADA sin escribir.
- Genera **un borrador** (nunca emite ni certifica; `fel_documentos` queda vacío).
- Idempotente y concurrente: 5 generaciones simultáneas → 1 factura; repetir devuelve la misma. Facturación parcial → bloqueo.
- Trazabilidad por línea en `rep_linea_facturas` (UNIQUE de línea vigente, revalidación del conjunto e importes bajo bloqueo). Anular la factura **cierra** los vínculos (no los borra) y libera las líneas para una nueva factura.
- IVA: lo define la plantilla del reporte (INCLUIDO / AGREGADO / POR_LINEA). Con POR_LINEA, una línea sin definir → `IVA_NO_DEFINIDO`, sin escritura.
- Pruebas: `desde-reporte.db.test.ts` (5, MariaDB real).

## 5. Cierre contable vs períodos y concurrencia, contratos Codex, UI (§5–§7)
- Guardas de BD contra asientos en ejercicio cerrado + prueba (4) + recorrido de navegador ampliado (33 verificaciones, 15 capturas). Commit `045b2868`.
- Contratos CxC/CxP/Tesorería para Codex: `MIL-ACEL-06-01-CONTRATOS-CXC-CXP-TESORERIA.md`.
- UI: pulida la pantalla de estados financieros (tablas alineadas, formato de moneda, botones diferenciados, vacíos, impresión, claro/oscuro). **Tesorería no se pulió en este bloque** (no bloquea lo funcional; queda para el siguiente).

## 6. Niveles de verificación
| Nivel | Evidencia |
|---|---|
| Compilación | `npx tsc --noEmit` limpio |
| Pruebas DB local (MariaDB 10.11) | migraciones 16 · vigente 83 · fiscal-cierre 7 · recorrido contable 6 · F7 5 (101 en arnés) · cierre-períodos 4 · saldos 6 |
| Pruebas DB en CI (11.8.9) | job `facturacion-fiscal-mariadb`; incluye `factura-autorizacion-fiscal.db.test.ts`, que solo corre allí |
| Navegador | Contabilidad (33 verificaciones). **No** hay recorrido de navegador de facturación→contabilidad ni de F7 (F7 no tiene pantalla/ruta aún) |
| Aprobación de negocio / producción | **ninguna** |

## 7. Observaciones y pendientes
1. `anularFactura` permite anular una factura **certificada** sin anulación FEL previa (regla por definir con Contabilidad/INFILE).
2. F7 reutiliza la regla vigente de Facturación: el viaje debe tener `tarifa_comercial > 0` y ruta/destino identificables; el importe facturado es el `monto_final` del reporte. Confirmar con negocio si debe exigirse la tarifa del viaje cuando la tarifa viene de Reportes.
3. F7 no tiene ruta HTTP ni pantalla; el tratamiento de IVA de la plantilla requiere aprobación de Contabilidad.
4. `cxp/facturas-integridad.dom.test.ts` falla (ya fallaba con el código de Codex; está en la lista de fallas conocidas; área de Codex, no se tocó).
5. Pendientes ya conocidos: parser real de extractos, formato de cheque, especificación ASISTE LIBROS, documentación INFILE, cualquier migración real (requiere autorización).
