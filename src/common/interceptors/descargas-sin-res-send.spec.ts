import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * A route that writes its file with `res.send` under `@Res({ passthrough:
 * true })` makes Nest write the handler's return value too: the global
 * envelope lands on an already-sent response, Express throws
 * `ERR_HTTP_HEADERS_SENT` and `FiltroExcepcionesSentry` reports a false error
 * on EVERY download (found on the public invoice route, then fixed on all 19
 * download routes, 2026-11-30). A download returns a `StreamableFile`, which
 * the envelope interceptor lets through untouched; headers set with `res.set`
 * stay, because Nest only adds a stream header the response does not have.
 */
const RAIZ = join(__dirname, '..', '..');

const controladores = (dir: string): string[] =>
  readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) return controladores(ruta);
    return nombre.endsWith('.controller.ts') ? [ruta] : [];
  });

describe('descargas: ningún controlador escribe con res.send', () => {
  it('ninguna ruta llama a res.send ni a res.end (devuelve un StreamableFile)', () => {
    const culpables = controladores(RAIZ)
      .filter((archivo) =>
        /\bres\.(send|end)\(/.test(readFileSync(archivo, 'utf8')),
      )
      .map((archivo) => relative(RAIZ, archivo));
    expect(culpables).toEqual([]);
  });
});
