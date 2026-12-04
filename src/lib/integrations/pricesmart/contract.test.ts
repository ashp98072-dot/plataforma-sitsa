import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { orderSchema, cancellationSchema, parseBody } from './contracts';

const spec = JSON.parse(readFileSync('docs/integraciones/pricesmart/api01/openapi.draft.json', 'utf8'));
describe('API-01 static contract and exposure audit (not HTTP acceptance)', () => {
  it('matches OpenAPI DTO schemas against the installed Zod generator', () => {
    for (const [name, schema] of [['OrderInput',orderSchema],['CancellationInput',cancellationSchema]] as const) {
      const generated = z.toJSONSchema(schema); delete generated.$schema;
      expect(spec.components.schemas[name]).toEqual(generated);
    }
  });
  it('resolves every local schema reference and keeps auth and cancellation unratified', () => {
    function walk(value: unknown) {
      if (!value || typeof value !== 'object') return;
      for (const [key,child] of Object.entries(value)) {
        if (key === '$ref') { expect(typeof child).toBe('string'); expect(String(child).startsWith('#/components/schemas/')).toBe(true); expect(spec.components.schemas[String(child).split('/').at(-1)!]).toBeTruthy(); }
        else walk(child);
      }
    }
    walk(spec); expect(spec['x-executable']).toBe(false); expect(spec['x-default-enabled']).toBe(false); expect(spec['x-m2m-required']).toBe(true);
    expect(spec['x-proposed-cancellation'].method).toBeNull(); expect(spec.components.securitySchemes).toBeUndefined();
    expect(Object.values(spec.paths).flatMap(value => Object.keys(value as object)).sort()).toEqual(['get','post']);
  });
  it('has no executable route or application import outside this isolated module', () => {
    function inspect(dir: string) {
      for (const item of readdirSync(dir, { withFileTypes:true })) {
        const path=join(dir,item.name); if(item.isDirectory()) { if(path.replaceAll('\\','/').endsWith('/lib/integrations/pricesmart')) continue; inspect(path); }
        else if(/\.[cm]?[jt]sx?$/.test(item.name)) {
          const text = readFileSync(path,'utf8');
          // API-11: las únicas rutas permitidas fuera del módulo son las tres rutas candidatas, que SOLO delegan en runtime.ts (cerrado por defecto: 503 DISABLED).
          if (path.replaceAll('\\','/').startsWith('src/app/api/integrations/pricesmart/v1/orders')) {
            expect(text).toMatch(/^import \{ handlePriceSmart \} from "@\/lib\/integrations\/pricesmart\/runtime";/);
            expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|m2m-security|http-transport|createIsolated|process\.env|mysql/);
          } else if (/^src\/app\/api\/empresas\/\[slug\]\/tms\/solicitudes-clientes\/pricesmart\/kpi\/route\.ts$/.test(path.replaceAll('\\','/'))) {
            // KPI (proyecto separado de la integración operativa): la ruta interna SOLO importa el punto de entrada de laboratorio de la capa KPI (que no toca runtime, transporte, M2M ni handlers).
            expect(text.match(/from "[^"]*pricesmart[^"]*"/g) ?? []).toEqual(['from "@/lib/integrations/pricesmart/kpi/kpi-entry"']);
            expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|m2m-security|http-transport|createIsolated|process\.env|mysql|export async function (POST|PUT|PATCH|DELETE)/);
          } else if (/^src\/app\/api\/empresas\/\[slug\]\/tms\/solicitudes-clientes\/pricesmart\//.test(path.replaceAll('\\','/'))) {
            // API-13: las dos rutas de Operaciones (lectura y «reconocer») solo importan la vista de laboratorio, que se niega a operar fuera del laboratorio ({enabled:false}).
            const imports = text.match(/from "[^"]*pricesmart[^"]*"/g) ?? [];
            expect(imports).toEqual(['from "@/lib/integrations/pricesmart/operacion/ops-view"']);
            expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|m2m-security|http-transport|createIsolated|process\.env|mysql/);
          } else if (/^src\/app\/api\/empresas\/\[slug\]\/tms\/solicitudes-clientes\/\[id\]\/(programar\/)?route(\.test)?\.ts$/.test(path.replaceAll('\\','/'))) {
            // PS-H07/H08: las dos rutas genéricas de la solicitud (programar y PATCH rechazar) SOLO importan la vista de Operaciones, que se niega a operar fuera del laboratorio/sandbox verificado: la guarda de programación
            // (cancelación pedida sin resolver) y la resolución al rechazar corren en el SERVIDOR, no solo en la interfaz.
            // (sus pruebas pueden mencionar ese mismo módulo más de una vez: `vi.mock` + importación).
            expect([...new Set(text.match(/from "[^"]*pricesmart[^"]*"/g) ?? [])]).toEqual(['from "@/lib/integrations/pricesmart/operacion/ops-view"']);
            expect([...new Set(text.match(/["'`][^"'`]*integrations\/pricesmart[^"'`]*["'`]/g) ?? [])]).toEqual(['"@/lib/integrations/pricesmart/operacion/ops-view"']);
            expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|m2m-security|http-transport|createIsolated|process\.env|mysql/);
          } else if (path.replaceAll('\\','/') === 'src/app/api/admin/pricesmart/readiness/route.ts') {
            // API-15: diagnóstico administrativo de solo lectura; importa únicamente el módulo de diagnóstico (que no instala handlers ni toca datos).
            expect(text.match(/from "[^"]*pricesmart[^"]*"/g) ?? []).toEqual(['from "@/lib/integrations/pricesmart/readiness-diagnostic"']);
            expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|m2m-security|http-transport|createIsolated|process\.env|mysql|export async function (POST|PUT|PATCH|DELETE)/);
          } else if (path.replaceAll('\\','/') === 'src/instrumentation.ts') {
            // Arranque real del runtime de homologación (PR de cierre): ÚNICA mención permitida fuera del módulo, una importación diferida de `homologation/boot`, solo si el proceso se declara sandbox y pide un modo distinto de DISABLED.
            expect(text.match(/integrations\/pricesmart[^"'`]*/g) ?? []).toEqual(['integrations/pricesmart/lab-registration', 'integrations/pricesmart/homologation/boot']);   // CIERRE-03 E6: además del arranque de homologación, el registro (solo funciones) de los ganchos de laboratorio
            expect(text).toMatch(/process\.env\.NOVALVION_ENV === "sandbox" && priceSmartMode && priceSmartMode !== "DISABLED"/); expect(text).not.toMatch(/PRICESMART_ENABLED|OrderApplication|lab-demo|labKey|PRICESMART_LAB/);
          } else expect(text).not.toMatch(/integrations\/pricesmart|PRICESMART_ENABLED|OrderApplication/);
        }
      }
    }
    inspect('src');
  }, 30000);
  it('production modules contain no DB/TMS/network imports, console output or env activation', () => {
    for (const file of ['contracts.ts','ports.ts','service.ts','transport.ts']) {
      const source=readFileSync(join('src/lib/integrations/pricesmart',file),'utf8');
      expect(source).not.toMatch(/from\s+["'](?:mysql2|@\/lib\/(?:db|tms)|node:(?:net|tls|http|https|fs|child_process))/);
      expect(source).not.toMatch(/console\.|process\.env|\bfetch\s*\(/);
    }
  });
  it('rejects BOM and preserves the bounded flat JSON profile', () => {
    expect(()=>parseBody(new Uint8Array([0xef,0xbb,0xbf,...new TextEncoder().encode('{}')]),orderSchema)).toThrow('INVALID_INPUT');
  });
  it('keeps staging DDL guarded and outside production migration paths', () => {
    const ddl=readFileSync('docs/integraciones/pricesmart/api01/staging.sql.in','utf8');
    const stripped=ddl.replace(/^--.*$/gm,'').trimStart(); expect(stripped.startsWith("SIGNAL SQLSTATE '45000'")).toBe(true);
    expect(ddl).toContain('UNIQUE KEY uq_ps_api01_identity (environment, tenant_id, client_id, integration_id, external_order_id)');
    expect(ddl).not.toMatch(/^\s*(?:USE|GRANT|DROP|ALTER USER|CREATE USER)\b/m);
  });
});
