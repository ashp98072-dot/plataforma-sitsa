# Ejemplos sintéticos de exportación (F5)

Archivos `.xlsx` generados por `src/lib/reportes-semanales/exportacion-ejemplos.test.ts` con **datos inventados** (clientes, placas, pilotos y NIT de prueba; nada real). `manifiesto.json` contiene los valores esperados que usa el validador **independiente** (`scripts/ci/rep-sem/validar-excel-f5.py`, openpyxl, sin código de la aplicación).

| Archivo | Formato | Audiencia | Estado | Qué muestra |
|---|---|---|---|---|
| `quedely-cliente-preliminar.xlsx` | Quedely | Cliente | Borrador | 6 viajes: por km, tarifa fija, ajuste autorizado (solo el importe final), 1 **pendiente** y 1 con **moneda no determinada** (ambos como texto y fuera del total); banner PRELIMINAR; IVA pendiente de definición |
| `quedely-interno-preliminar.xlsx` | Quedely | Interno | Borrador | Lo anterior + hoja «Conciliación» (km original/final, calculado, final, diferencia, ajuste, «En el total» y motivo de exclusión) |
| `ultrus-cliente-aprobado.xlsx` | Ultrus | Cliente | Aprobado | Sin banner; IVA «incluido» (configurado en la plantilla); leyenda ATENCIÓN y «Revisado por: COORDINADOR DE TRANSPORTE» |
| `ultrus-interno-aprobado.xlsx` | Ultrus | Interno | Aprobado | Con hoja de conciliación |
| `ultrus-cliente-preliminar-pendiente.xlsx` | Ultrus | Cliente | En revisión | Un viaje pendiente fuera del total ⇒ PRELIMINAR |

Validación: `python3 -I scripts/ci/rep-sem/validar-excel-f5.py docs/reportes-semanales/ejemplos-f5 [--originales <carpeta con los Excel de los clientes>]`. Los formatos originales reales **no** se incluyen en el repositorio; el validador los compara localmente si se le indica la carpeta.
