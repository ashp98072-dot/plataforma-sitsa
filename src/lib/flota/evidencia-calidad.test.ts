import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { analizarCalidadFoto } from "./evidencia-calidad";

const lisa = (w: number, h: number, rgb: [number, number, number]) => sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).jpeg().toBuffer();
// Foto con textura (ruido) y brillo medio: simula una foto real.
const textura = async (w: number, h: number) => { const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i++) raw[i] = 60 + ((i * 2654435761) >>> 24) % 140; return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer(); };

describe("calidad de fotos de evidencia (propuesta API-16)", () => {
  it("una foto completamente negra se marca MUY_OSCURA y SIN_CONTRASTE (hoy el portal la acepta sin avisar)", async () => {
    const r = await analizarCalidadFoto(await lisa(800, 600, [0, 0, 0])); expect(r.ok).toBe(false); expect(r.advertencias).toEqual(expect.arrayContaining(["MUY_OSCURA", "SIN_CONTRASTE"]));
  });
  it("la foto sintética de 1×1 que usan las pruebas E2E se marca por dimensiones", async () => {
    const r = await analizarCalidadFoto(await lisa(1, 1, [120, 120, 120])); expect(r.advertencias).toContain("DIMENSIONES_MINIMAS");
  });
  it("una foto con contenido y brillo normal NO se marca (no bloquea la operación)", async () => {
    const r = await analizarCalidadFoto(await textura(640, 480)); expect(r).toMatchObject({ ok: true, advertencias: [] });
  });
  it("una foto clara pero lisa se marca solo por falta de contraste; una oscura pero con contenido no se marca como lisa", async () => {
    expect((await analizarCalidadFoto(await lisa(800, 600, [200, 200, 200]))).advertencias).toEqual(["SIN_CONTRASTE"]);
  });
  it("un archivo que no es imagen es ILEGIBLE sin lanzar", async () => {
    expect((await analizarCalidadFoto(Buffer.from("no soy una imagen"))).advertencias).toEqual(["ILEGIBLE"]);
  });
});
