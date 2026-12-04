// TEST DOUBLE ONLY. Sistema de archivos SIMULADO (Linux) para el indicador de restauración de CIERRE-02: permite probar propietarios, permisos, enlaces y contenidos
// sin root ni el host real. No es una implementación de producción.
import { DIRECTORIO_INDICADOR, ARCHIVO_INDICADOR, type FsIndicador } from '../operacion/indicador-restauracion';

export type Nodo = { tipo: 'dir' | 'file' | 'link' | 'fifo'; uid?: number; mode?: number; nlink?: number; contenido?: string; tamanoDeclarado?: number };
export const RUTA_INDICADOR = `${DIRECTORIO_INDICADOR}/${ARCHIVO_INDICADOR}`;
export const arbolBase = (contenido = 'ESTADO=LIBRE\nGENERACION=7\n'): Record<string, Nodo> => ({
  '/': { tipo: 'dir' }, '/var': { tipo: 'dir' }, '/var/lib': { tipo: 'dir' }, [DIRECTORIO_INDICADOR]: { tipo: 'dir' },
  [RUTA_INDICADOR]: { tipo: 'file', mode: 0o644, contenido },
});

export function fsSimulado(arbol: Record<string, Nodo>, platform = 'linux'): FsIndicador & { abiertos: () => number } {
  const fds = new Map<number, Nodo>(); let siguiente = 3;
  const err = (code: string) => Object.assign(new Error(code), { code });
  const stat = (n: Nodo) => {
    const tam = n.tamanoDeclarado ?? Buffer.byteLength(n.contenido ?? '');
    return { isDirectory: () => n.tipo === 'dir', isFile: () => n.tipo === 'file', isSymbolicLink: () => n.tipo === 'link', uid: n.uid ?? 0,
      mode: n.mode ?? (n.tipo === 'dir' ? 0o755 : 0o644), nlink: n.nlink ?? 1, size: tam, dev: 1, ino: 1 };
  };
  return {
    platform,
    lstat: (p) => { const n = arbol[p]; if (!n) throw err('ENOENT'); return stat(n); },
    open: (p) => { const n = arbol[p]; if (!n) throw err('ENOENT'); if (n.tipo === 'link') throw err('ELOOP'); const fd = siguiente++; fds.set(fd, n); return fd; },
    fstat: (fd) => { const n = fds.get(fd); if (!n) throw err('EBADF'); return stat(n); },
    read: (fd, buf) => { const n = fds.get(fd); if (!n) throw err('EBADF'); return Buffer.from(n.contenido ?? '').copy(buf); },
    close: (fd) => { fds.delete(fd); },
    abiertos: () => fds.size,
  };
}
