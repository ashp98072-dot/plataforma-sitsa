#!/usr/bin/env python3
"""REP-SEM-06 (F5) — lectura INDEPENDIENTE (openpyxl) de un .xlsx descargado: imprime en JSON hojas, cabeceras, importes numéricos, fórmula del total y su caché, banner y textos. Solo lee."""
import json, sys, warnings, zipfile
import openpyxl
warnings.simplefilter("ignore")
ruta = sys.argv[1]; primera_cab = sys.argv[2] if len(sys.argv) > 2 else None
sal = {"zip": zipfile.is_zipfile(ruta), "bytes": 0}
with open(ruta, "rb") as f:
    cab = f.read(2); sal["firma"] = cab.decode("latin1")
f = openpyxl.load_workbook(ruta); v = openpyxl.load_workbook(ruta, data_only=True)
sal["hojas"] = f.sheetnames
ws, wv = f["Reporte"], v["Reporte"]
textos = [str(c.value) for r in ws.iter_rows() for c in r if c.value is not None]
sal["preliminar"] = any("REPORTE PRELIMINAR" in t for t in textos)
sal["nota_iva_pendiente"] = any("pendiente de definición" in t for t in textos)
sal["pendientes_texto"] = sum(1 for t in textos if t in ("PENDIENTE", "MONEDA NO DETERMINADA"))
fila = col = None
for r in ws.iter_rows():
    for c in r:
        if primera_cab and c.value == primera_cab: fila, col = c.row, c.column
if fila is None:
    for r in ws.iter_rows():
        for c in r:
            if c.value in ("FECHA", "No."): fila, col = c.row, c.column; break
        if fila: break
sal["cabeceras"] = [ws.cell(fila, col + i).value for i in range(0, 12) if ws.cell(fila, col + i).value is not None] if fila else []
i = fila + 1; filas = 0
while fila and ws.cell(i, col).value is not None: filas += 1; i += 1
sal["filas"] = filas
if fila and "COSTO" in sal["cabeceras"] or "TARIFA" in sal["cabeceras"]:
    cm = col + sal["cabeceras"].index("COSTO" if "COSTO" in sal["cabeceras"] else "TARIFA")
    nums = [wv.cell(fila + 1 + k, cm).value for k in range(filas)]
    sal["importes"] = [x for x in nums if isinstance(x, (int, float))]
    sal["suma"] = round(sum(sal["importes"]), 2)
    for r in ws.iter_rows(min_row=fila + filas + 1):
        for c in r:
            if c.column == cm and isinstance(c.value, str) and c.value.startswith("=SUM("):
                sal["formula_total"] = c.value; sal["total_cache"] = wv[c.coordinate].value
sal["prohibidas"] = [t for sh in f.worksheets for r in sh.iter_rows() for c in r for t in [str(c.value)] if c.value is not None and any(p in t.lower() for p in ("margen", "rentabilidad", "costo operativo", "utilidad"))]
sal["conciliacion"] = "Conciliación" in f.sheetnames
print(json.dumps(sal, ensure_ascii=False))
