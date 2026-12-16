"""Genera MIL-ACEL-15-05 (relación de los requisitos P0) desde la matriz vigente. Uso: python3 docs/MIL-ACEL/herramientas/relacion_p0.py"""
import csv, collections
D = 'docs/MIL-ACEL/'
rows = list(csv.DictReader(open(D + 'MIL-ACEL-01-02-MATRIZ-COBERTURA.csv', encoding='utf-8-sig')))
p0 = [r for r in rows if r['Prioridad'] == 'P0']
def cat(r):
    c = int(r['Clase']); resp = r['Responsable recomendado']
    if c == 1: return "1 Terminado e integrado"
    if c == 10: return "6 Candidato a postergación (sujeto a aprobación empresarial)"
    if c == 8 or (c in (5, 6, 7) and resp == 'Contabilidad'): return "4 Depende de Contabilidad"
    if c == 7 or resp in ('TI/Hostinger', 'Administración/Negocio'): return "5 Depende de terceros"
    if c in (5, 6): return "3 Pendiente de desarrollo"
    return "2 Parcial (implementado sin integrar, bloqueado o incompleto)"
out = sorted((cat(r), r['ID'], r['Funcionalidad'], r['Clase'], r['Responsable recomendado'], r['Trabajo pendiente'].replace("\n", " ")[:160]) for r in p0)
cnt = collections.Counter(o[0] for o in out)
with open(D + 'MIL-ACEL-15-05-RELACION-P0.csv', 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.writer(f); w.writerow(["Categoría", "ID", "Funcionalidad", "Clase", "Responsable", "Pendiente"]); w.writerows(out)
md = ["# MIL-ACEL-15-05 — Relación de los %d requisitos P0" % len(p0), "", "Generada con `herramientas/relacion_p0.py` desde la matriz vigente, sin cambiar criterios. Reglas, en este orden: clase 1 → terminado e integrado; clase 10 → candidato a postergación; clase 8, o clase 5–7 con responsable Contabilidad → depende de Contabilidad; clase 7, o responsable TI/Hostinger/Administración → depende de terceros; clase 5–6 → pendiente de desarrollo; clases 2–4 → parcial. La postergación solo la decide la empresa.", "", "| Categoría | P0 |", "|---|---|"]
for k in sorted(cnt): md.append(f"| {k[2:]} | {cnt[k]} |")
md += [f"| **Total** | **{sum(cnt.values())}** |", ""]
act = None
for o in out:
    if o[0] != act:
        act = o[0]; md += ["", f"## {o[0][2:]}", "", "| ID | Funcionalidad | Clase | Resp. | Pendiente |", "|---|---|---|---|---|"]
    md.append(f"| {o[1]} | {o[2].replace('|','/')} | {o[3]} | {o[4]} | {o[5].replace('|','/')} |")
open(D + 'MIL-ACEL-15-05-RELACION-P0.md', 'w').write("\n".join(md) + "\n")
print(dict(cnt))
