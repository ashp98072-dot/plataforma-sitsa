# MIL-ACEL-CXC-14 — Incremento de laboratorio

Base: `cd68df63e9f4ed40efee020c1c6855c2a50144a2` (CI 50301322115). Rama propietaria `codex/mil-acel-cxc`; incorporación selectiva a la rama de Claude pendiente.

## E04: administración de límites

Avance local pendiente de acreditación: `registrarPago`, usado por el cobro individual de CxC, toma ahora los bloqueos de empresa y entidad en el perfil sintético, antes de B1 y de bloquear la factura. Esto prepara la serialización con emisión y política; no demuestra todavía la carrera en MariaDB ni activa por sí solo el control de crédito.

Avance candidato pendiente de acreditación financiera: `emitirFactura` llama al control persistente en su conexión fiscal cuando `MIL_CXC_CONTROL_CREDITO_LAB=si` y la guarda sintética valida el laboratorio. El importe y cliente se leen de la factura bloqueada; el estado Borrador evita sumarla dos veces. La decisión permitida o advertida se registra en la transacción de emisión; el rechazo registra solo su evidencia antes de cualquier efecto financiero. Se prepararon pruebas MariaDB con Q750 y política Q1,000, incluyendo llamadas al escritor real. Las correcciones COLLATE de `43a279957` se aplicaron selectivamente a las consultas CxC afectadas. No considerar este avance como cierre de E04.

El candidato `f038c3d4bc926c1d3579cbd4215eedd8c70a6192` obtuvo CI `50333990874` satisfactorio en siete jobs: MariaDB 11.8.9 ejecutó `emitirFactura` con Q750 + Q250 y rechazó Q0.01 adicionales, comparando facturas, eventos, asientos, pagos y registros fiscales antes y después del rechazo. La regresión de consultas con COLLATE pasó en ese entorno; no equivale a integración completa contra el esquema consolidado. E04 continúa abierto: faltan el cobro, más casos de concurrencia y aislamiento, una respuesta idempotente y el recorrido específico de navegador.

El candidato `0cec0f778423f101e44711421636c3a4df78cc46` obtuvo CI `50334732998` satisfactorio en siete jobs. MariaDB acreditó que dos emisiones concurrentes no exceden juntas el límite, que la revocación concurrente se ordena con la emisión y que un fallo posterior revierte factura y decisión permitida. Un reintento de factura ya emitida no duplica sus efectos y recibe 409; no se acreditó devolución idempotente del resultado original. La prueba de cobro Q300 está pendiente de ejecución en el siguiente candidato.

El CI `50335334704` del candidato `169baa17f` ejecutó satisfactoriamente el cobro de Q300 y la emisión posterior, pero el job financiero falló tres pruebas anteriores porque el nuevo cobro alteró sus contadores globales y el primer identificador esperado. Se movieron las pruebas nuevas de cobro al final de la suite, manteniendo las aserciones anteriores; la corrección y la carrera emisión/cobro requieren un nuevo CI.

El CI `50336061853` del candidato `7dfa369e169f66ae1a94e2e77a859bcf2c28cd47` pasó sus siete jobs. MariaDB acreditó el cobro real de Q300, la liberación de crédito y la carrera entre cobro y emisión, además de las pruebas anteriores. Se prepara la consulta y visualización de decisiones para validar con navegador. Aún falta el recorrido completo de emisión desde la interfaz, aislamiento ampliado y respuesta idempotente.

El CI `50336640963` del candidato `72ddc7b79c3c0a3c80752d7c39f0419eea291d50` pasó siete jobs. La consulta de decisiones usa la autorización de lectura y B1 de límites, y Playwright visualizó las decisiones de emisión permitida y bloqueada. Sigue pendiente ejecutar la emisión y el cobro completos desde la interfaz.

El CI `50337282120` del candidato `01d0b03f46247750d7236cd5038abb669c179353` pasó siete jobs; MariaDB acreditó que la política sintética ADVERTIR permite la emisión, registra la decisión y devuelve un aviso. La ruta y el panel transmiten ese aviso. Sigue pendiente acreditarlo desde el navegador durante una emisión.

Corte funcional `880579e3a43855bb9873bae601bda5024012a328`; CI `50304103557` satisfactorio en siete jobs, 23 pruebas financieras y Playwright. Incluye carrera entre aprobaciones y rollback ante falla de historial. CI `50303213244` acreditó 22 pruebas y la persistencia nueva, pero falló el recorrido Playwright por un selector ambiguo del historial; se corrigió sin retirar la aserción. `sql/mil-cxc-limite-credito-lab.sql` crea política versionada e historial, únicamente en laboratorio. `limite-credito-lab.ts` usa la guarda real, bloqueos de empresa y entidad y autorización fiscal B1 en la transacción; exige aprobación por un usuario distinto del creador y solicitante. La ruta `limites-lab` exige permisos propios CxC; la pantalla está disponible bajo el perfil de laboratorio. La prueba integrada utiliza MariaDB y cuenta restringida, y contiene recorrido HTTP/Playwright y controles de segregación.

**No hay integración con Facturación ni control de emisión**. El corte `dfaa50c1368dfd01fb1612a28e5c8bd9c92f0151` agrega lectura actual de exposición y política, con API y pantalla; CI `50315836104` satisfactorio en siete jobs; API y Playwright comprueban exposición Q550 + Q700 = Q1,250 sin política y sin disponible acreditado. Incluye facturas emitidas y abiertos migrados vigentes, descuenta cobros, anticipos aplicados y notas, y no descuenta anticipos sin aplicar. Rechaza fuentes incompletas y saldos negativos. Una política aprobada en el laboratorio no modifica comportamiento productivo ni acredita aprobación empresarial. La integración requiere coordinación con el propietario de Facturación para invocar el control en la misma conexión, ordenar bloqueos y serializar exposición, cobros, revocación y emisiones; el contrato puro anterior no acredita exposición por sí solo. Aún faltan pruebas de Q0.01 con cartera persistente, rollback y carreras sobre el escritor real de Facturación. El recorrido de interfaz, autorización independiente y persistencia fueron acreditados por ese CI.

## Dependencias restantes

- E08: el repositorio no ofrece un puerto propietario transaccional de compensación CxP/CxC; `src/lib/contabilidad/cxp/pago-tesoreria.ts` no existe en esta rama. Debe coordinarse la identidad de contraparte y un puerto del dueño de CxP, las cuentas y el reverso conjunto. No se creó escritor paralelo ni se alteraron saldos.
- E11: `src/lib/tesoreria/cheques.ts` implementa cheques emitidos y entregados, no un contrato de custodia y rechazo de cheques recibidos. Falta puerto de Tesorería y política de reconocimiento; no se reconoció disponibilidad bancaria.
- E12: `src/lib/contabilidad/monedas/monedas.ts` dispone de `calcularDiferenciaCambio`, simulación que exige regla activa, moneda funcional y tasas con trazabilidad y no contabiliza. Se añadió navegación desde CxC a la simulación existente. No se conectó todavía a un documento de CxC ni se acreditaron tasas autorizadas para una liquidación de cartera.
- E13: falta modelo persistente de cuotas y política aprobada de distribución; ningún cobro existente distribuye cuotas.
- Bloque transversal: se conserva el CI acreditado de CXC-13 y sus limitaciones. No se acreditaron nuevos escenarios multimoneda o multiempresa.

## Archivos del incremento

```text
A sql/mil-cxc-limite-credito-lab.sql
A src/lib/contabilidad/cxc/exposicion-credito-lab.ts
A src/app/api/empresas/[slug]/contabilidad/cxc/limites-lab/route.ts
M src/components/contabilidad/cxc-client.tsx
A src/components/contabilidad/cxc-limites-lab.tsx
M src/lib/contabilidad/cxc/cobro-integrado.db.test.ts
A src/lib/contabilidad/cxc/limite-credito-lab.ts
A docs/MIL-ACEL/MIL-ACEL-CXC-14-INCREMENTAL.md
```

Comparar el esquema, permisos, `cxc-client.tsx`, pruebas financieras y guarda de laboratorio con la rama consolidada antes de incorporar. Repetir instalación conjunta, pruebas de coexistencia CxP y los nueve casos de fallo cerrado. No aplicar SQL a bases reales. A+B1 permanece NO APROBADO.

## Comparación de dependencias consolidada

Referencia actualizada `origin/claude/milenium-consolidacion-lab` a `c839fe921f23defcd9491777e5913c7d78bb3dc0`. Su `src/lib/contabilidad/cxp/pago-tesoreria.ts` aplica un desembolso ya emitido o liquidado y bloquea facturas CxP antes de empresa y entidad; no ofrece compensación sin desembolso. Se requiere puerto CxP con aplicación y reversión en la conexión del llamador, identidad y saldo de la contraparte, autorización, orden coordinado y motor para la compensación sintética. Su `src/lib/tesoreria/cheques.ts` modela emisión y entrega de cheques propios, no custodia, consignación y rechazo de cheques recibidos; Tesorería debe ofrecer esas transiciones y evidencia para decidir el efecto en cartera. No se modificó la rama consolidada.
