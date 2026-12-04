import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerLabHooksAtBoot } from './lab-registration';
import { registerLabHooks, state } from './runtime-state';

// PRICESMART CIERRE-04 P7 — el laboratorio no se registra en un proceso de producción (y, compilado, ni siquiera se emite). Estas pruebas cubren el comportamiento en ejecución y la forma del código que hace posible la
// eliminación en `next build`; la ausencia en el artefacto la comprueba `inspect-artifact.mjs --enforce` sobre el `.next/` real (workflow pricesmart-artefacto.yml).
describe('P7: registro de los ganchos de laboratorio', () => {
  beforeEach(() => registerLabHooks(null));
  afterEach(() => { vi.unstubAllEnvs(); registerLabHooks(null); });

  it('en un proceso NODE_ENV=production NO registra ningún gancho', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await registerLabHooksAtBoot();
    expect(state.hooks ?? null).toBeNull();
  });

  it('fuera de producción registra los ganchos (las pruebas de laboratorio los necesitan), sin instalar nada', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await registerLabHooksAtBoot();
    expect(typeof state.hooks?.install).toBe('function');
    expect(typeof state.hooks?.loadSynthetic).toBe('function');
    expect(state.handler).toBeNull();   // registrar NO instala el manejador
  });

  it('la condición es un `if` sobre process.env.NODE_ENV y la importación diferida está DENTRO de la rama', () => {
    const src = readFileSync(path.join(__dirname, 'lab-registration.ts'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    // Un `return` anticipado antes del import impediría al compilador descartar la rama: se exige la forma `if (process.env.NODE_ENV !== 'production') { … import(…) … }`.
    const rama = src.indexOf("if (process.env.NODE_ENV !== 'production') {");
    const importacion = src.indexOf("await import('./lab-demo/lab-entry')");
    const cierre = src.lastIndexOf('}');   // cierra la función; la rama termina justo antes
    expect(rama).toBeGreaterThan(-1);
    expect(importacion).toBeGreaterThan(rama);
    expect(importacion).toBeLessThan(cierre);
    expect(src).not.toMatch(/return;/);
    // Única referencia al laboratorio en este archivo (excepción R2 de la guarda de límites).
    expect(src.match(/lab-demo\//g)).toHaveLength(1);
  });
});
