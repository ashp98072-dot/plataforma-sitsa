#!/usr/bin/env python3
"""MIL-CONSOL-15B G: clasifica INDIVIDUALMENTE los requisitos aplicables de la matriz (sin reclasificar; criterios de clase de MIL-CONSOL-15).
Uso (desde la raíz): python3 docs/MIL-ACEL/herramientas/ruta_critica_15b.py  -> docs/MIL-ACEL/MIL-CONSOL-15B-RUTA-CRITICA-INDIVIDUAL.csv y .md"""
import csv, os, re
RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
D = os.path.join(RAIZ, "docs", "MIL-ACEL")
filas = list(csv.DictReader(open(os.path.join(D, "MIL-ACEL-01-02-MATRIZ-COBERTURA.csv"), encoding="utf-8-sig")))
filas = [f for f in filas if f["Clase"] != "9"]          # 'No aplicable' queda fuera: 195 aplicables
TRABAJOS = {  # lista FINITA de trabajos de programación pendientes
 "PJ-01": "Playwright de pantalla para lo ya implementado en API/MariaDB (clase 3): integrar y probar por grupos en CI",
 "PJ-02": "Completar el hueco funcional descrito en «Trabajo pendiente» (clase 2)",
 "PJ-03": "Desarrollo nuevo (clases 5, 6, 7): requiere criterio escrito suficiente antes de programar",
 "PJ-04": "Levantar evidencia (clase 10): inspección de código/datos y registro en la matriz",
 "PJ-05": "Implementar tras decisión de negocio/bloqueo (clases 4 y 8): nada que programar hasta la decisión",
 "PJ-06": "Playwright del recorrido Reportes Semanales→Contabilidad: requiere ampliar el arnés REP-SEM (el perfil consolidado no pasa `laboratorioVerificado` y la guarda NO se debilita)",
 "PJ-07": "Playwright de pantallas nuevas de 15B (inventario A09, caja financiera J01/J04/J05, planificación D04, origen/reporte K01/K02, trazabilidad M01)",
 "PJ-08": "Posteo contable de caja chica/anticipos/diferencias de arqueo: contrato contable sintético seguro pendiente de decisión de negocio",
}
ESP = {"D05": ("PJ-06", ), "D01": ("PJ-06", ), "E11": ("PJ-06", ), "A09": ("PJ-07", ), "D04": ("PJ-07", ), "J01": ("PJ-07", "PJ-08"), "J04": ("PJ-07", "PJ-08"), "J05": ("PJ-07", "PJ-08"), "K01": ("PJ-07", ), "K02": ("PJ-07", ), "M01": ("PJ-07", )}
POR_CLASE = {"1": "—", "3": "PJ-01", "2": "PJ-02", "5": "PJ-03", "6": "PJ-03", "7": "PJ-03", "10": "PJ-04", "4": "PJ-05", "8": "PJ-05"}
def deps(f):
    t = " ".join(f[k] for k in ("Trabajo pendiente", "Dependencias", "Riesgos", "Validación de negocio", "Funcionalidad"))
    d = []
    if f["Clase"] in ("8", "4") or re.search(r"decisi[oó]n|pol[ií]tica|ratific|criterio|aprobaci[oó]n|contrato fiscal", t, re.I): d.append("negocio")
    if re.search(r"INFILE|FEL real|banco real|proveedor externo|Milenium real|terceros|SAT\b", t, re.I): d.append("externo")
    if f["Módulo"].startswith("S ") or re.search(r"DBF|hist[oó]ric|migraci[oó]n|saldos? inicial", t, re.I): d.append("migración")
    if f["Módulo"].startswith("P "): d.append("SKAS/RRHH")
    return "+".join(dict.fromkeys(d)) or "ninguna"
def prio(f):
    if f["Módulo"].startswith(("P ", "S ")): return "Fuera de la sustitución inicial (SKAS/migración)"
    return {"P0": "Alta: condiciona la sustitución inicial", "P1": "Media", "P2": "Baja", "P3": "Posterior"}.get(f["Prioridad"], f["Prioridad"])
filas_o = []
for f in filas:
    pj = list(ESP.get(f["ID"], ())) or ([POR_CLASE[f["Clase"]]] if POR_CLASE[f["Clase"]] != "—" else [])
    ev = (f["Pruebas existentes"] or f["Archivos de implementación"] or "—").split(";")
    filas_o.append({"ID": f["ID"], "Módulo": f["Módulo"], "Funcionalidad": f["Funcionalidad"], "Última evidencia": ";".join(ev[:3]), "Estado técnico": f"{f['Clasificación']} · verificación: {f['Verificación técnica']}",
                    "Programación pendiente concreta": ("Ninguna (solo homologación)" if not pj else (f["Trabajo pendiente"][:300] or TRABAJOS[pj[0]])), "Trabajos": "+".join(pj) or "—",
                    "Dependencia": deps(f), "Prioridad": f["Prioridad"], "Prioridad de sustitución inicial": prio(f), "Clase": f["Clase"]})
with open(os.path.join(D, "MIL-CONSOL-15B-RUTA-CRITICA-INDIVIDUAL.csv"), "w", newline="", encoding="utf-8-sig") as o:
    w = csv.DictWriter(o, fieldnames=list(filas_o[0])); w.writeheader(); w.writerows(filas_o)
cnt = {}
for r in filas_o:
    for p in r["Trabajos"].split("+"): cnt[p] = cnt.get(p, 0) + 1
esc = lambda s: s.replace("|", "/").replace("\n", " ")
with open(os.path.join(D, "MIL-CONSOL-15B-RUTA-CRITICA-INDIVIDUAL.md"), "w", encoding="utf-8") as o:
    o.write("# MIL-CONSOL-15B — Ruta crítica individualizada (195 requisitos aplicables)\n\nGenerado por `docs/MIL-ACEL/herramientas/ruta_critica_15b.py` desde la matriz vigente. Criterios de clase de MIL-CONSOL-15 sin cambios; no se reclasificó para subir cobertura. **Nada APROBADO PARA PRODUCCIÓN; A+B1 NO APROBADO.**\n\n## Lista finita de trabajos de programación pendientes\n\n| Trabajo | Descripción | Requisitos |\n|---|---|---|\n")
    for k, v in TRABAJOS.items(): o.write(f"| {k} | {esc(v)} | {cnt.get(k, 0)} |\n")
    o.write(f"\nTotal de requisitos: {len(filas_o)}. «Dependencia» se deriva del texto de la matriz (negocio / externo / migración / SKAS); una fila puede tener varias.\n\n## Requisitos\n\n| ID | Módulo | Última evidencia | Estado técnico | Programación pendiente | Trabajo | Dependencia | Sustitución inicial |\n|---|---|---|---|---|---|---|---|\n")
    for r in filas_o: o.write(f"| {r['ID']} | {esc(r['Módulo'])} | {esc(r['Última evidencia'])} | {esc(r['Estado técnico'])} | {esc(r['Programación pendiente concreta'])} | {r['Trabajos']} | {r['Dependencia']} | {esc(r['Prioridad de sustitución inicial'])} |\n")
print(len(filas_o), cnt)
