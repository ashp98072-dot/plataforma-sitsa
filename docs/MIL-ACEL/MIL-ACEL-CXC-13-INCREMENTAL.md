# MIL-ACEL-CXC-13 — Incremento para integración

Base de CxC: `f669222d6ef552314aa4c8e913422d267d0eef49`. Código del primer lote `3e2b306d1b9abd5a54687300e720cb1d542ed584`: CI `50300324268`, siete jobs satisfactorios. Segundo lote `65faa2be58842fabb74464ed7a74c7d9716c423e`: CI `50300715480` satisfactorio. Corte funcional `1f8740f745450324fd278c138652a96a22320e31`: CI `50300889870`, siete jobs satisfactorios. Integración con la rama de Claude pendiente; no sustituir sus guardas, esquema ni pruebas de coexistencia.

## Lote y dependencias

- `src/components/contabilidad/cxc-cartera-unificada-lab.tsx`: invalida resultados y Excel al cambiar filtros, descarta respuestas anteriores y conserva el corte de clasificación en la exportación. Depende de la ruta de cartera y autorización fiscal ya acreditadas.
- `src/lib/contabilidad/cxc/cobro-integrado.db.test.ts`: compara el caso persistente Q550 + Q700 con pendientes, antigüedad, estado, documentos migrados y movimientos del Mayor. Acredita que aplicar la nota no crea eventos; el ajuste Q200 sigue sin asiento. Prueba navegación y cambio de filtro con Playwright.
- `src/lib/contabilidad/cxc/limite-credito-contrato.ts` y su prueba: contrato puro E04 para evaluar ámbito, moneda, versión, límite y acción expresamente recibidos. **No verifica por sí mismo la aprobación, no almacena política, no bloquea emisiones y no está conectado a Facturación**. Un futuro llamador deberá acreditar aprobación persistente, autorización, saldo y bloqueo transaccional antes de usarlo. Sin política recibida, revocada o incompatible falla cerrado. La prueba se ejecuta en el job `filtros-anticipos`.
- `docs/MIL-ACEL/MIL-ACEL-CXC-13-CONTRATO-NOTAS.md`: propuesta sin activación. Contabilidad debe aprobar cuentas y reglas; coordinar con Facturación para no duplicar asientos fiscales.
- Sin SQL nuevo. El workflow de CxC cambia para añadir la prueba del contrato; fusionarlo manualmente con el workflow consolidado y conservar sus jobs y perfiles de guarda.

## Requisitos y límites

| Requisito | Estado |
| --- | --- |
| E01/E02/E05/E06/E09/E10/E14 | Recorridos ya acreditados en laboratorio; contraste transversal acreditado en CI 50300324268: Q550 + Q700, movimientos de Clientes −Q550 y nota auxiliar −Q200 sin evento contable. No acreditar reconstrucción de saldos históricos. |
| E04 | Contrato de decisión preparado; faltan persistencia, aprobación, integración al escritor real y pruebas conjuntas de concurrencia. |
| E07 | Efectos en auxiliar existentes; falta política y puerto de contabilización aprobado. No declarar conciliado con Mayor el ajuste sin asiento. |
| E08 | Pendiente política y contratos de saldo a favor, contrapartida y reversión; no habilitado. |
| E11 | Pendiente contrato de Tesorería para custodia, consignación y rechazo del cheque; no habilitado. |
| E12 | Existe infraestructura contable de multimoneda; falta decisión sobre tasas, momento y tratamiento por cartera. No se convirtió deuda ni se crearon asientos. |
| E13 | Falta definición de cuotas, vencimientos y efectos contractuales; no habilitado. |

El corte que Claude ya incorporará continúa siendo `f669222d`; este incremento debe compararse selectivamente después, ejecutando el instalador y las pruebas consolidadas. La guarda real y los nueve casos de fallo cerrado deben preservarse. A+B1 NO APROBADO.

ESLint general presenta 61 errores preexistentes fuera del lote. TypeScript y ESLint de los archivos de este incremento pasan. La prueba de esquema consolidado permanece preparada para el instalador de Claude; no se ha ejecutado en esta rama.
