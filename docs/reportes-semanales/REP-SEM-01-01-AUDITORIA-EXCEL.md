# REP-SEM-01 · 01 — Auditoría de los dos Excel de reporte semanal

Solicitado por Administración el 2026-12-09. Estado: **solo auditoría; nada implementado.**
Archivos analizados (solo lectura, copias de trabajo): `QUEDELY REPORTE SEMANAL.xlsx` y `REPORTE SEMANAL ULTRUS.xlsx`.
Todas las cifras de este documento se obtuvieron por script sobre los archivos (valores en caché y fórmulas), no a mano.

## 1. Inventario

| | Quedely | Ultrus |
|---|---|---|
| Emisor impreso | Logiservicios Mónaco, S. A. | Transportes Sitsa Kuiq Tans, S. A. |
| Título | «REPORTE DE SERVICIOS DE FLETE» | «ORDEN DE SERVICIO TRANSPORTE» |
| Cliente impreso | Grupo R2C, S. A. (NIT 7705572-1), marca QueDely-GuateBurguer | No se imprime cliente; solo checklist de categorías |
| Hojas | 16 (`Hoja1`…`Hoja3`, 13 con rango de fechas en el nombre) | 3 (`2328`, `07-09 DIC`, `DOMICILIOS CIUDAD`) |
| Filas de detalle | 260 (16–18 por semana) | 10, 12 y una hoja corta (ver hoja) |
| Pilotos / placas distintos | 9 / 8 | No consolidado (3 hojas, pocos vehículos) |
| Modo de cobro | Mixto: por km y tarifa fija por ruta | Tarifa fija por movimiento y por tamaño de camión |
| Totales | Km y costo por semana; «IVA incluido» | Solo «MONTO TOTAL»; no menciona IVA |
| Firmas/revisión | Ninguna | «Revisado por ____ / COORDINADOR DE TRANSPORTE» y leyenda que exige adjuntar la hoja de liquidación de ruta firmada |
| Libros externos | `VLOOKUP` a `[1]Acumulado` (devuelve `#N/A`) | Ninguno |

## 2. Estructura de columnas

### Quedely (detalle)
`FECHA · PLACA · NOMBRE DE PILOTO · NOMBRE DEL AUXILIAR · PUNTO QUE VISITA · KILOMETROS · PRECIO X KMS · COSTO`.
Cabecera: fecha de emisión, datos del cliente, «Cantidad de Kms. Recorridos», «Costo Total de la Semana (IVA incluido)», «Periodo Comprendido Del … al …» (texto libre).
Fórmula de fila: `COSTO = KM × PRECIO X KMS`. Cuando la ruta es de tarifa fija, la columna «PRECIO X KMS» contiene el **monto total de la ruta** (1 320, 1 425 o 1 850) y COSTO repite ese monto; los km son informativos.

### Ultrus (detalle)
`No. · FECHA DE MOVIMIENTO · TIENDAS O ZONA VISITADAS · TAMAÑO DE CAMIÓN · PILOTO · PLACA · TARIFA`.
Cabecera: checklist de categorías de servicio (Abastecimiento local, Abastecimiento departamental, Entregas domicilio, Mayorista, Traslado de muebles, Proyecto recovery) con una «X»; rango «DEL/AL» calculado de la primera y última fila. Sin auxiliar, sin km.
Fechas por fórmula (`=+C12`, `=+C13+1`): el segundo movimiento del día repite la fecha del anterior.

## 3. Campos comunes y específicos

| Campo | Común | Solo Quedely | Solo Ultrus |
|---|---|---|---|
| Fecha del movimiento, placa, piloto, puntos visitados | ✔ | | |
| Monto por línea y total semanal | ✔ | | |
| Auxiliar, km, precio por km, costo (km×precio) | | ✔ | |
| Cliente/NIT/marca/dirección del cliente | | ✔ | |
| Tamaño de camión (5T / 10T) | | | ✔ |
| Categoría de servicio (checklist) | | | ✔ |
| Número correlativo de línea | | | ✔ |
| Revisión por coordinador, exigencia de liquidación firmada | | | ✔ |

Conclusión: el núcleo común es **línea = (fecha, vehículo, piloto, puntos, monto)**. Todo lo demás debe ser configuración por cliente (columnas opcionales, plantilla), no código por cliente.

## 4. Fuente de cada dato

| Dato | ¿Recuperable de Programación/TMS? | Entrada manual |
|---|---|---|
| Fecha, placa, piloto, auxiliar, destino/ruta | Sí (plan, vehículo, piloto, paradas) | Complementar puntos visitados |
| Km recorridos | Parcial: `flota_viajes.km_salida/km_llegada` si el piloto marcó | Sí cuando no hay marcaje |
| Tarifa fija de ruta | Parcial: `tms_ruta_tarifas` y `tarifa_comercial` | Autorizada |
| Precio por km | **No existe** como tarifa comercial de cliente en main | Sí |
| Tamaño de camión | Posible vía tipo de vehículo; no está confirmado el mapeo 5T/10T | Sí |
| Categoría de servicio (Ultrus) | No | Sí |
| Cliente fiscal / NIT / dirección | Sí (clientes comerciales y entidad fiscal) | No |
| Firma, liquidación firmada | Evidencias de viaje existen; «hoja de liquidación» no es equivalente confirmado a `tms_viaje_liquidaciones` | Adjuntar |

## 5. Hallazgos de consistencia (Quedely)

Cálculo sobre las 260 filas; «declarado» es lo que muestra el reporte, «filas» es la suma real de la columna COSTO.

1. **Rango de suma desplazado.** En `Hoja1` y `Hoja2` el total usa `SUM(I21:I37)` cuando el detalle llega a la fila 38: se omite la última fila (Q 1 320). `Hoja1`: declarado 42 559.72 vs filas 43 879.72; `Hoja2`: 41 373.84 vs 42 693.84. Subfacturación total: **Q 2 640.00**.
2. **Km facturados a precio de cargo fijo (error de captura).** En `16 al 20 de noviembre` (fila 34, 335 km) y `23 al 27 de nov` (fila 34, 345 km) el COSTO es 890.15 y 871.41, es decir, no corresponde a 335×9.37 = 3 138.95 ni 345×9.37 = 3 232.65. Con la tarifa de 9.37 faltarían **Q 2 248.80** y **Q 2 361.24**. Totales declarados 38 854.10 y 39 107.09; corregidos 41 102.90 y 41 468.33. *Pendiente confirmar cuál es la regla correcta (puede ser un ajuste legítimo).*
3. **Precio 8.37 en lugar de 9.37.** Seis filas (una en cada hoja de 28 sept–6 nov) usan 8.37: 480, 486, 488, 493, 368 y 363 km. Diferencia contra 9.37: **Q 2 678.00**. Probable error de digitación; requiere confirmación.
4. **Semana duplicada / faltante.** La hoja `09 al 13 de noviembre` contiene fechas del 16 al 20 de noviembre; las 16 filas coinciden en fecha y punto con la hoja `16 al 20`. La semana real 9–13 nov **no está reportada** y la 16–20 aparece dos veces (coinciden en fecha y punto las 16 filas; solo 1 de 16 coincide además en placa y km).
5. **Semana copiada.** `07 AL 11 DICIEMBRE 2026` es copia de `30 de nov al 04 dic` con solo fechas cambiadas (16 filas idénticas en placa, punto, km y precio; mismo total Q 41 880.61 y 3 932 km). Hoy es 2026-12-09, la semana aún no termina: el reporte está pre-llenado.
6. **Fechas con año o mes erróneo:** «17 al 21 de Agosto 2025»; filas con 2026-07-28 en la semana del 24–28 agosto; filas con 2026-09-02 en la semana del 28 sept–3 oct; «28 al 02 de septiembre»; «23 al 217 de noviembre»; «16 al 21 de noviembre» repetido en dos hojas.
7. **Referencias rotas.** `VLOOKUP(G5,[1]Acumulado!…)` apunta a un libro ausente y muestra `#N/A` en todas las hojas.
8. **Cambio de tarifa fija en el tiempo.** Las rutas fijas aparecen a 1 320 en agosto–septiembre y 1 425 desde fines de septiembre (111 filas); 1 850 aparece una sola vez (Guastatoya). No hay vigencia registrada: el sistema necesita tarifas con vigencia.
9. **Mezcla de unidades en una columna.** «PRECIO X KMS» guarda unas veces Q/km y otras monto total; no hay campo que distinga el modo de cobro.
10. **Totales de cabecera manuales o enlazados de forma distinta** (en `Hoja1` el costo y los km están pegados como valores; en otras hojas enlazan a una celda distinta, p. ej. `G38`, `G40`).
11. **Líneas en blanco o con espacios** (`' '`) que ensucian rangos (`G40`, `J23`).

Impacto neto si se corrigieran todos los puntos 1–3 (a confirmar): +Q 2 640.00 + 2 248.80 + 2 361.24 + 2 678.00 = **Q 9 928.04** en total acumulado de las 16 hojas. Suma de COSTO de las 260 filas tal como están: Q 682 404.34. **No** se asume que los reportes ya entregados deban reabrirse; se pide a Administración confirmar si alguna factura emitida usó los totales erróneos.

## 6. Hallazgos de consistencia (Ultrus)

1. La misma ruta se cobra distinto según «tamaño de camión»: `TRASLADO PARA MAZATENANGO` Q 2 850.45 (5T) y Q 3 217.93 (10T); `MAZATENANGO 1-2-3` Q 1 750 (5T). Domicilios Ciudad: Q 1 280.
2. En una misma semana el piloto ADAN LOPEZ/placa 766BYV alterna 5T y 10T el mismo viaje de ida; el sistema debería derivarlo del vehículo/servicio, no de captura libre.
3. Totales: hoja `2328` (23–27 nov, 10 movimientos) Q 23 737.21; hoja `07-09 DIC` (12 movimientos, 7–12 dic) Q 29 440.10 (flotante `29440.100000000002`); incluye el sábado 12 de dic calculado con `=2+C19` (fecha de fórmula, no dato).
4. El texto «ATENCIÓN» está duplicado (celda combinada y dos celdas separadas).
5. No hay IVA, no hay NIT, no hay entidad fiscal; hay que confirmar si el monto incluye IVA.
6. El rango semanal es calculado de la primera/última fila: una semana sin movimiento el lunes se desplaza.
7. Nombre de emisor con error tipográfico («Transpotes»).
8. El encabezado sugiere que la hoja se genera desde el lado del cliente (orden de servicio) y que **el cliente valida contra su tarifa**: «si existe diferencia en una tarifa… no se aceptará».

## 7. Semana y período de facturación

- Quedely: lunes a viernes en la mayoría; `Hoja3` incluye sábado (12 sept) y `14-19-092026` incluye domingo (índice 6). `28 SEPT AL 03 OCT` solo trae lunes–jueves en fechas efectivas.
- Ultrus: lunes a viernes (hoja `2328`), lunes a sábado (`07-09 DIC`), semana parcial 30 nov–2 dic (`DOMICILIOS CIUDAD`).
- **No se puede suponer que todas las semanas se facturan igual.** Debe confirmarse con Administración: (a) si la semana es lunes–viernes, lunes–sábado o configurable por cliente; (b) si una semana parcial se factura sola o se acumula; (c) si se factura por semana, quincena o por reporte.

## 8. Requisitos documentales detectados (no inventados)

- Ultrus: adjuntar hoja de liquidación de ruta **firmada** por cada movimiento; revisión por el coordinador del cliente; aceptación condicionada a coincidencia de tarifa.
- Quedely: ninguna evidencia exigida en el archivo; el «IVA incluido» está impreso en la cabecera.
- Ninguno de los dos archivos incluye número de factura, fecha de pago ni estado de cobro; hoy esa trazabilidad **no existe** en el Excel.
