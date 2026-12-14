import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn(),audit:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('@/lib/auditoria',()=>({registrarAuditoriaTx:m.audit}));
import { clasificarLab, consultarEstadosLab } from './estados-lab';
import { modoLaboratorioSintetico } from './modo-laboratorio';

const server={db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'};
afterEach(()=>vi.unstubAllEnvs());
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv('MIL06_ESTADOS_LAB','si');vi.stubEnv('DB_USER','mil06_app');vi.stubEnv('DB_NAME','mil06_sintetico');vi.stubEnv('DB_HOST','127.0.0.1');vi.stubEnv('DB_PORT','3407');
  m.query.mockReset();m.execute.mockReset();
});
describe('estados del laboratorio',()=>{
  it('no habilita el laboratorio en producción aunque se configure el interruptor',async()=>{
    vi.stubEnv('NODE_ENV','production');
    expect(modoLaboratorioSintetico()).toBe(false);
    await expect(consultarEstadosLab(1,5,1)).rejects.toThrow('Laboratorio no disponible');
    expect(m.query).not.toHaveBeenCalled();
  });
  it('deniega por defecto antes de consultar datos',async()=>{
    vi.stubEnv('MIL06_ESTADOS_LAB','');
    await expect(consultarEstadosLab(1,5,1)).rejects.toThrow('Laboratorio no disponible');
    expect(m.query).not.toHaveBeenCalled();expect(m.destroy).toHaveBeenCalled();
  });
  it('rechaza partidas descuadradas incluso antes de sumar las cuentas',async()=>{
    m.query.mockResolvedValueOnce([[server]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{id:5}]]).mockResolvedValueOnce([[{desde:'2026-01-01',hasta:'2026-12-31'}]]).mockResolvedValueOnce([[{id:42}]]);
    await expect(consultarEstadosLab(1,5,1)).rejects.toThrow('descuadradas');
    expect(m.rollback).toHaveBeenCalled();expect(m.query).toHaveBeenCalledTimes(6);
  });
  it('rechaza entidades inactivas antes de leer movimientos',async()=>{
    m.query.mockResolvedValueOnce([[server]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
    await expect(consultarEstadosLab(1,5,1)).rejects.toThrow('Entidad no disponible');
    expect(m.rollback).toHaveBeenCalled();expect(m.query).toHaveBeenCalledTimes(4);
  });
  it('guarda la clasificación y auditoría en la misma transacción',async()=>{
    m.query.mockResolvedValueOnce([[server]]).mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{id:51}]]).mockResolvedValueOnce([[{grupo:'PASIVO'}]]);
    await clasificarLab(1,5,93,'conta_qa',51,'ACTIVO');
    expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cont_clasificacion_lab'),[1,5,51,'ACTIVO']);
    expect(m.audit).toHaveBeenCalledWith(m,expect.objectContaining({accion:'clasificacion_estado_lab',detalle:expect.stringContaining('PASIVO → ACTIVO')}));
    expect(m.commit).toHaveBeenCalledOnce();expect(m.release).toHaveBeenCalledOnce();
  });
  it('no cambia clasificación de una entidad inactiva',async()=>{
    m.query.mockResolvedValueOnce([[server]]).mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:0}]]);
    await expect(clasificarLab(1,5,93,'conta_qa',51,'ACTIVO')).rejects.toThrow('Entidad no disponible');
    expect(m.execute).not.toHaveBeenCalled();expect(m.rollback).toHaveBeenCalled();
  });
  it('revierte la clasificación cuando falla la auditoría',async()=>{
    m.query.mockResolvedValueOnce([[server]]).mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{id:51}]]).mockResolvedValueOnce([[]]);
    m.audit.mockRejectedValueOnce(Error('auditoría'));
    await expect(clasificarLab(1,5,93,'conta_qa',51,'ACTIVO')).rejects.toThrow('auditoría');
    expect(m.rollback).toHaveBeenCalledOnce();expect(m.commit).not.toHaveBeenCalled();
  });
});
