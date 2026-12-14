#!/usr/bin/env python3
"""
REP-SEM-06 (F5) — VALIDADOR INDEPENDIENTE de los Excel generados.

No usa exceljs ni código de la aplicación: relee los .xlsx con openpyxl y los contrasta con el manifiesto de valores esperados y, si se dispone de ellos, con los formatos originales de
Quedely y Ultrus. Verifica: cabeceras y orden de columnas, número de filas, fórmulas de totales (rango exacto), valor en caché = suma independiente = total esperado, que los viajes pendientes
o con moneda no determinada NO sumen, banner de preliminar, nota de IVA sin asumir, ausencia de costos operativos/márgenes/rentabilidad, y la hoja de conciliación solo en uso interno.

Uso:  python3 -I validar-excel-f5.py DIRECTORIO_EJEMPLOS [--originales DIRECTORIO_CON_LOS_ORIGINALES]
Salida: 0 si todo coincide; 1 con el detalle de cada diferencia.
"""
import json, re, sys, glob, os, warnings
from decimal import Decimal
import openpyxl

warnings.simplefilter("ignore")
PROHIBIDAS = re.compile(r"margen|rentabilidad|costo operativo|costos operativos|utilidad|ganancia|combustible|viatico|viático", re.I)
errores, comprobaciones = [], 0

def ok(cond, msg):
    global comprobaciones
    comprobaciones += 1
    if not cond:
        errores.append(msg)

def dec(v):
    return Decimal(str(v)).quantize(Decimal("0.01"))

def textos(ws):
    for fila in ws.iter_rows():
        for c in fila:
            if c.value is not None:
                yield c.coordinate, c.value

def buscar_encabezado(ws, primero):
    for fila in ws.iter_rows():
        for c in fila:
            if c.value == primero:
                return c.row, c.column
    return None, None

def validar(dirx, m, originales):
    nombre = m["archivo"]
    ruta = os.path.join(dirx, nombre)
    ok(os.path.exists(ruta), f"{nombre}: no existe")
    if not os.path.exists(ruta):
        return
    f = openpyxl.load_workbook(ruta)                    # fórmulas
    v = openpyxl.load_workbook(ruta, data_only=True)    # valores en caché
    ok(f.sheetnames == m["hojas"], f"{nombre}: hojas {f.sheetnames} != {m['hojas']} (la conciliación solo existe en uso interno)")
    ws, wv = f["Reporte"], v["Reporte"]

    # --- texto prohibido (en TODAS las hojas del archivo) -----------------------------------------------------------------------------
    for hoja in f.worksheets:
        for coord, val in textos(hoja):
            if isinstance(val, str):
                ok(not PROHIBIDAS.search(val), f"{nombre}!{hoja.title}!{coord}: texto prohibido «{val[:60]}»")

    # --- cabeceras en orden ----------------------------------------------------------------------------------------------------------
    fila_enc, col0 = buscar_encabezado(ws, m["cabeceras"][0])
    ok(fila_enc is not None, f"{nombre}: no se encontró la cabecera «{m['cabeceras'][0]}»")
    if fila_enc is None:
        return
    cab = [ws.cell(fila_enc, col0 + i).value for i in range(len(m["cabeceras"]))]
    ok(cab == m["cabeceras"], f"{nombre}: cabeceras {cab} != {m['cabeceras']}")

    # --- filas de datos --------------------------------------------------------------------------------------------------------------
    primera, n = fila_enc + 1, m["lineas"]
    ultima = primera + n - 1
    for i in range(n):
        ok(ws.cell(primera + i, col0).value is not None, f"{nombre}: fila de datos {i+1} vacía")
    ok(ws.cell(ultima + 1, col0).value is None, f"{nombre}: hay filas de más después de la {n}")
    idx = {k: i for i, k in enumerate(m["claves"])}

    # --- importes por fila: los incluidos son números idénticos a los registrados; los demás son TEXTO y no suman -------------------------
    if "monto" in idx:
        c_monto = col0 + idx["monto"]
        suma = Decimal("0.00")
        for i in range(n):
            cel = wv.cell(primera + i, c_monto).value
            esperado = m["montosFinales"][i]
            if i in m["indicesNoIncluidos"]:
                ok(isinstance(cel, str) and cel in ("PENDIENTE", "MONEDA NO DETERMINADA"), f"{nombre}: fila {i+1} no incluida debe decir PENDIENTE/MONEDA NO DETERMINADA y dice {cel!r}")
            else:
                ok(isinstance(cel, (int, float)) and dec(cel) == dec(esperado), f"{nombre}: fila {i+1} importe {cel!r} != {esperado}")
                if isinstance(cel, (int, float)):
                    suma += dec(cel)
        ok(suma == dec(m["totalMonto"]), f"{nombre}: suma independiente {suma} != total esperado {m['totalMonto']}")

        # total: fórmula SUM exacta sobre la columna de importes + resultado en caché
        letra = openpyxl.utils.get_column_letter(c_monto)
        celda_total = None
        for coord, val in textos(ws):
            if isinstance(val, str) and val.startswith("=SUM(") and coord.startswith(letra) and ws[coord].row > ultima:
                celda_total = coord
                break
        ok(celda_total is not None, f"{nombre}: no hay fórmula de total en la columna de importes")
        if celda_total:
            ok(ws[celda_total].value == f"=SUM({letra}{primera}:{letra}{ultima})", f"{nombre}: la fórmula del total es {ws[celda_total].value} y debería abarcar {letra}{primera}:{letra}{ultima}")
            ok(wv[celda_total].value is not None and dec(wv[celda_total].value) == dec(m["totalMonto"]), f"{nombre}: total en caché {wv[celda_total].value} != {m['totalMonto']}")
            etiqueta = ws.cell(ws[celda_total].row, c_monto - 1).value
            ok(etiqueta == m["etiquetaMonto"], f"{nombre}: etiqueta del total «{etiqueta}» != «{m['etiquetaMonto']}»")

    # --- kilómetros ------------------------------------------------------------------------------------------------------------------
    if m["totalesKm"] and "km" in idx:
        c_km = col0 + idx["km"]
        letra = openpyxl.utils.get_column_letter(c_km)
        suma_km = sum(wv.cell(primera + i, c_km).value or 0 for i in range(n) if isinstance(wv.cell(primera + i, c_km).value, (int, float)))
        ok(suma_km == m["totalKm"], f"{nombre}: suma de km {suma_km} != {m['totalKm']}")
        celda = next((c for c, val in textos(ws) if isinstance(val, str) and val == f"=SUM({letra}{primera}:{letra}{ultima})"), None)
        ok(celda is not None and wv[celda].value == m["totalKm"], f"{nombre}: total de km (fórmula/caché) incorrecto")
        for i in m["indicesNoIncluidos"]:
            ok(wv.cell(primera + i, c_km).value in (None, ""), f"{nombre}: los km de un viaje fuera del total no deben sumarse (fila {i+1})")

    # --- preliminar / IVA / leyendas -----------------------------------------------------------------------------------------------
    todo = " ".join(str(val) for _, val in textos(ws))
    ok(("REPORTE PRELIMINAR" in todo) == m["preliminar"], f"{nombre}: banner de preliminar {'presente' if 'REPORTE PRELIMINAR' in todo else 'ausente'} y preliminar={m['preliminar']}")
    if m["ivaTratamiento"] == "POR_LINEA":
        ok("pendiente de definición" in todo and "sin asumir" in todo, f"{nombre}: falta la nota de IVA pendiente de definición")
    elif m["ivaTratamiento"] == "INCLUIDO":
        ok("IVA incluido en los importes" in todo, f"{nombre}: falta la nota de IVA incluido configurado")
    for ley in m["leyendas"]:
        ok(ley in todo, f"{nombre}: falta la leyenda «{ley[:50]}»")
    if m["firma"]:
        ok(m["firma"] in todo, f"{nombre}: falta el bloque de revisión")
    ok(m["titulo"] == ws["A1"].value, f"{nombre}: título «{ws['A1'].value}» != «{m['titulo']}»")
    if m["noIncluidas"]:
        ok(f"Viajes pendientes (fuera del total): {m['noIncluidas']}" in todo, f"{nombre}: falta el aviso de viajes pendientes ({m['noIncluidas']})")

    # --- el cliente no ve nada interno ----------------------------------------------------------------------------------------------
    if m["audiencia"] == "CLIENTE":
        for t in ("MONTO CALCULADO", "MONTO AJUSTADO", "ESTADO ECONÓMICO", "Conciliación", "USO INTERNO", "uso interno"):
            ok(t not in todo, f"{nombre}: el archivo para el cliente contiene «{t}»")
    else:
        wc, wcv = f["Conciliación"], v["Conciliación"]
        fila_c, col_c = buscar_encabezado(wc, "No.")
        ok(fila_c is not None, f"{nombre}: la conciliación no tiene cabecera")
        if fila_c:
            cabs = {wc.cell(fila_c, c).value: c for c in range(1, wc.max_column + 1)}
            p, u = fila_c + 1, fila_c + m["lineas"]
            cK, cL, cM, cQ = cabs["Monto calculado"], cabs["Monto final"], cabs["Diferencia"], cabs["En el total"]
            sc, sf = Decimal("0.00"), Decimal("0.00")
            for i in range(m["lineas"]):
                dentro = i not in m["indicesNoIncluidos"]
                ok(wcv.cell(p + i, cQ).value == ("Sí" if dentro else "No"), f"{nombre}: conciliación fila {i+1} «En el total» incorrecto")
                calc, fin = wcv.cell(p + i, cK).value, wcv.cell(p + i, cL).value
                if calc is not None and fin is not None:
                    ok(dec(wcv.cell(p + i, cM).value) == dec(fin) - dec(calc), f"{nombre}: conciliación fila {i+1} diferencia {wcv.cell(p+i, cM).value} != {dec(fin) - dec(calc)}")
                if dentro:
                    sc += dec(calc if calc is not None else fin); sf += dec(fin)
            ok(sf == dec(m["totalMonto"]), f"{nombre}: Σ final de la conciliación {sf} != {m['totalMonto']}")
            ok(sc == dec(m["totalCalculado"]), f"{nombre}: Σ calculado de la conciliación {sc} != {m['totalCalculado']}")
            fc = [(c, val) for c, val in textos(wc) if isinstance(val, str) and val.startswith("=SUMIF(")]
            ok(len(fc) == 2, f"{nombre}: la conciliación debe tener 2 fórmulas SUMIF y tiene {len(fc)}")
            for coord, formula in fc:
                ok(re.fullmatch(rf'=SUMIF\(Q{p}:Q{u},"Sí",[KL]{p}:[KL]{u}\)', formula) is not None, f"{nombre}: fórmula {formula} no abarca exactamente {p}:{u}")
            cache = sorted(dec(wcv[c].value) for c, _ in fc)
            ok(cache == sorted([dec(m["totalMonto"]), dec(m["totalCalculado"])]), f"{nombre}: caché de la conciliación {cache}")

def validar_originales(m_por_formato, originales):
    """Cabeceras de los presets == cabeceras de los formatos originales (solo si los originales están disponibles localmente)."""
    for patron, formato, hoja_preferida in (("*QUEDELY*.xlsx", "QUEDELY", "07 AL 11 DICIEMBRE 2026"), ("*ULTRUS*.xlsx", "ULTRUS", "2328")):
        for ruta in glob.glob(os.path.join(originales, patron)):
            wb = openpyxl.load_workbook(ruta, read_only=False)
            ws = wb[hoja_preferida] if hoja_preferida in wb.sheetnames else wb.worksheets[0]
            esperadas = m_por_formato[formato]
            fila, col = buscar_encabezado(ws, esperadas[0])
            ok(fila is not None, f"original {formato}: no se encontró la cabecera «{esperadas[0]}»")
            if fila is None:
                continue
            reales = [c.value.strip() for c in ws[fila] if isinstance(c.value, str) and c.value.strip()]
            ok(reales == esperadas, f"original {formato}: cabeceras {reales} != {esperadas}")
            print(f"  original {formato}: {os.path.basename(ruta)} · hoja «{ws.title}» · cabeceras idénticas" if reales == esperadas else f"  original {formato}: DIFERENCIAS")

def main():
    if len(sys.argv) < 2:
        print(__doc__); return 2
    dirx = sys.argv[1]
    originales = sys.argv[sys.argv.index("--originales") + 1] if "--originales" in sys.argv else None
    man = json.load(open(os.path.join(dirx, "manifiesto.json"), encoding="utf-8"))
    ok(man.get("sintetico") is True, "el manifiesto debe declararse sintético")
    for m in man["archivos"]:
        validar(dirx, m, originales)
        print(f"- {m['archivo']}: revisado")
    por_formato = {m["formato"]: m["cabeceras"] for m in man["archivos"] if m["audiencia"] == "CLIENTE"}
    # cabeceras de los originales (texto tal como aparece en los formatos de cada cliente; por columnas con valor)
    ORIGINALES_EMBEBIDOS = {
        "QUEDELY": ["FECHA", "PLACA", "NOMBRE PILOTO", "NOMBRE AUXILIAR", "PUNTO QUE VISITA", "KILOMETROS", "PRECIO X KMS", "COSTO"],
        "ULTRUS": ["No.", "FECHA DE MOVIMIENTO", "TIENDAS O ZONA VISITADAS", "TAMAÑO DE CAMIÓN", "PILOTO", "PLACA", "TARIFA"],
    }
    for k, esp in ORIGINALES_EMBEBIDOS.items():
        ok(por_formato.get(k) == esp, f"cabeceras del preset {k} {por_formato.get(k)} != formato original {esp}")
    if originales:
        validar_originales(ORIGINALES_EMBEBIDOS, originales)
    print(f"\n{comprobaciones} comprobaciones, {len(errores)} diferencias")
    for e in errores:
        print("  ✗", e)
    return 1 if errores else 0

sys.exit(main())
