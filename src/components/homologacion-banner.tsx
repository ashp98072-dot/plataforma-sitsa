import { ARTEFACTO_HOMOLOGACION } from "@/lib/homologacion/artefacto";

/** Banner PERMANENTE del artefacto de homologación. Decide el artefacto horneado en el build (no una variable): en un paquete productivo no existe. */
export function HomologacionBanner() {
  if (ARTEFACTO_HOMOLOGACION === null) return null;
  return (
    <div role="status" data-testid="banner-homologacion" style={{ position: "sticky", top: 0, zIndex: 2147483647, background: "#b45309", color: "#fff", textAlign: "center", padding: "4px 8px", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}>
      HOMOLOGACIÓN — datos sintéticos, FEL simulado, sin operaciones externas. No es producción.
    </div>
  );
}
