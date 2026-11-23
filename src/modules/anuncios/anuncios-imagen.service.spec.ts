import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { AnunciosImagenService } from './anuncios-imagen.service';

/** A chainable Mongoose query double: every builder step returns itself. */
interface Consulta {
  exec: jest.Mock;
}

const consulta = (valor: unknown): Consulta => ({
  exec: jest.fn().mockResolvedValue(valor),
});

const COPROPIEDAD = new Types.ObjectId();
const ANUNCIO = new Types.ObjectId();
const ID = ANUNCIO.toString();
const PREFIJO = `anuncios/${COPROPIEDAD.toString()}/${ID}/`;

const usuario: IRequestUser = {
  uid: 'u',
  email: 'ana@x.co',
  accountId: new Types.ObjectId().toString(),
  permissions: ['anuncios.crear'],
};

const anuncioDoc = (extra: Record<string, unknown> = {}) => ({
  _id: ANUNCIO,
  copropiedadId: COPROPIEDAD,
  titulo: 'Corte de agua',
  contenido: 'x',
  categoria: 'seguridad',
  autor: 'Ana',
  imagenUrl: null,
  imagenRuta: null,
  destacado: false,
  vistas: 0,
  meGustaIds: [],
  estado: 'borrador',
  destinatariosTotal: 0,
  notificadosIds: [],
  correosEnviadosIds: [],
  correoConfigurado: null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  ...extra,
});

function montar(
  opciones: { encontrado?: unknown; puedeEditar?: boolean } = {},
) {
  const anuncios = {
    findOne: jest
      .fn()
      .mockReturnValue(
        consulta('encontrado' in opciones ? opciones.encontrado : anuncioDoc()),
      ),
    findOneAndUpdate: jest.fn(),
  };
  const archivo = {
    getSignedUrl: jest
      .fn()
      .mockResolvedValue(['https://storage.example.com/signed-url']),
    getMetadata: jest
      .fn()
      .mockResolvedValue([{ size: 1024, contentType: 'image/png' }]),
    delete: jest.fn().mockResolvedValue([{}]),
  };
  const bucket = { file: jest.fn().mockReturnValue(archivo) };
  const tenant = {
    resolveCoPropertyId: jest.fn().mockReturnValue(COPROPIEDAD),
  };
  const can = jest.fn().mockReturnValue(opciones.puedeEditar ?? true);
  const abilities = { createForUser: jest.fn().mockReturnValue({ can }) };
  const servicio = new AnunciosImagenService(
    anuncios as never,
    bucket as never,
    tenant as never,
    abilities,
  );
  return { servicio, anuncios, bucket, archivo, can };
}

const dto = { nombre: 'foto.png', mimeType: 'image/png', tamanoBytes: 2048 };

describe('AnunciosImagenService.iniciar', () => {
  it('firma una URL de escritura y devuelve un storagePath con la copropiedad y el anuncio', async () => {
    const { servicio, bucket, archivo } = montar();

    const resultado = await servicio.iniciar(ID, dto, usuario);

    expect(resultado.uploadUrl).toBe('https://storage.example.com/signed-url');
    expect(resultado.storagePath.startsWith(PREFIJO)).toBe(true);
    expect(resultado.storagePath.endsWith('-foto.png')).toBe(true);
    expect(bucket.file).toHaveBeenCalledWith(resultado.storagePath);
    expect(archivo.getSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'write', contentType: 'image/png' }),
    );
    expect(resultado.encabezadosSubida['Content-Type']).toBe('image/png');
  });

  it('un nombre con caracteres raros no escapa del prefijo', async () => {
    const { servicio } = montar();

    const { storagePath } = await servicio.iniciar(
      ID,
      { ...dto, nombre: '../../otro/../x y.png' },
      usuario,
    );

    expect(storagePath.startsWith(PREFIJO)).toBe(true);
    expect(storagePath.slice(PREFIJO.length)).not.toContain('/');
  });

  it('rechaza lo que no es PNG, JPEG o WebP (SVG incluido) y lo que pasa de 5 MB', async () => {
    const { servicio } = montar();

    await expect(
      servicio.iniciar(ID, { ...dto, mimeType: 'image/svg+xml' }, usuario),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.iniciar(
        ID,
        { ...dto, tamanoBytes: 5 * 1024 * 1024 + 1 },
        usuario,
      ),
    ).rejects.toThrow('La imagen supera el límite de 5 MB');
    await expect(
      servicio.iniciar(ID, { ...dto, tamanoBytes: 5 * 1024 * 1024 }, usuario),
    ).resolves.toBeDefined();
  });

  it('un anuncio inexistente, de otra copropiedad o con id mal formado es 404', async () => {
    const sinAnuncio = montar({ encontrado: null });
    await expect(
      sinAnuncio.servicio.iniciar(ID, dto, usuario),
    ).rejects.toBeInstanceOf(NotFoundException);

    const mal = montar();
    await expect(
      mal.servicio.iniciar('no-es-un-id', dto, usuario),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mal.anuncios.findOne).not.toHaveBeenCalled();
  });

  it('el anuncio se busca por id Y copropiedad', async () => {
    const { servicio, anuncios } = montar();

    await servicio.iniciar(ID, dto, usuario);

    expect(anuncios.findOne).toHaveBeenCalledWith({
      _id: ID,
      copropiedadId: COPROPIEDAD,
    });
  });

  it('en un borrador basta con poder crear; en uno ya enviado hace falta poder editar (403 si no)', async () => {
    const enviado = anuncioDoc({ estado: 'enviado' });
    const sinPermiso = montar({ encontrado: enviado, puedeEditar: false });
    await expect(
      sinPermiso.servicio.iniciar(ID, dto, usuario),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sinPermiso.can).toHaveBeenCalledWith('update', 'Anuncio');

    const conPermiso = montar({ encontrado: enviado, puedeEditar: true });
    await expect(
      conPermiso.servicio.iniciar(ID, dto, usuario),
    ).resolves.toBeDefined();

    const borrador = montar({ puedeEditar: false });
    await expect(
      borrador.servicio.iniciar(ID, dto, usuario),
    ).resolves.toBeDefined();
    expect(borrador.can).not.toHaveBeenCalled();
  });
});

describe('AnunciosImagenService.confirmar', () => {
  const ruta = `${PREFIJO}uuid-foto.png`;

  it('guarda la ruta, limpia la URL libre de antes y responde con la URL firmada de lectura', async () => {
    const { servicio, anuncios } = montar();
    anuncios.findOneAndUpdate.mockReturnValue(
      consulta(anuncioDoc({ imagenRuta: ruta })),
    );

    const contrato = await servicio.confirmar(ID, ruta, usuario);

    expect(anuncios.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ID, copropiedadId: COPROPIEDAD },
      { $set: { imagenRuta: ruta, imagenUrl: null } },
      { new: true },
    );
    expect(contrato.imagen).toBe('https://storage.example.com/signed-url');
    expect(contrato.entrega).toBeDefined();
  });

  it('rechaza una ruta de otra copropiedad, de otro anuncio o con «..», sin tocar el almacenamiento', async () => {
    const { servicio, archivo } = montar();

    for (const mala of [
      `anuncios/${new Types.ObjectId().toString()}/${ID}/x.png`,
      `anuncios/${COPROPIEDAD.toString()}/${new Types.ObjectId().toString()}/x.png`,
      `${PREFIJO}../otro/x.png`,
      'zonas/algo/x.png',
    ]) {
      await expect(
        servicio.confirmar(ID, mala, usuario),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(archivo.getMetadata).not.toHaveBeenCalled();
  });

  it('si el archivo no llegó al almacenamiento es 400', async () => {
    const { servicio, archivo } = montar();
    archivo.getMetadata.mockRejectedValue(new Error('404'));

    await expect(servicio.confirmar(ID, ruta, usuario)).rejects.toThrow(
      'El archivo no se subió correctamente',
    );
  });

  it('un objeto de otro tipo o de más de 5 MB se borra y no se guarda', async () => {
    const tipo = montar();
    tipo.archivo.getMetadata.mockResolvedValue([
      { size: 100, contentType: 'image/svg+xml' },
    ]);
    await expect(tipo.servicio.confirmar(ID, ruta, usuario)).rejects.toThrow(
      'La imagen debe ser PNG, JPEG o WebP',
    );
    expect(tipo.archivo.delete).toHaveBeenCalled();
    expect(tipo.anuncios.findOneAndUpdate).not.toHaveBeenCalled();

    const peso = montar();
    peso.archivo.getMetadata.mockResolvedValue([
      { size: 6 * 1024 * 1024, contentType: 'image/png' },
    ]);
    await expect(peso.servicio.confirmar(ID, ruta, usuario)).rejects.toThrow(
      'La imagen supera el límite de 5 MB',
    );
    expect(peso.archivo.delete).toHaveBeenCalled();
  });

  it('al reemplazar borra la imagen anterior del mismo anuncio, y no la que ya era la misma', async () => {
    const anterior = `${PREFIJO}anterior.png`;
    const reemplazo = montar({
      encontrado: anuncioDoc({ imagenRuta: anterior }),
    });
    reemplazo.anuncios.findOneAndUpdate.mockReturnValue(
      consulta(anuncioDoc({ imagenRuta: ruta })),
    );
    await reemplazo.servicio.confirmar(ID, ruta, usuario);
    expect(reemplazo.bucket.file).toHaveBeenCalledWith(anterior);
    expect(reemplazo.archivo.delete).toHaveBeenCalledTimes(1);

    const mismo = montar({ encontrado: anuncioDoc({ imagenRuta: ruta }) });
    mismo.anuncios.findOneAndUpdate.mockReturnValue(
      consulta(anuncioDoc({ imagenRuta: ruta })),
    );
    await mismo.servicio.confirmar(ID, ruta, usuario);
    expect(mismo.archivo.delete).not.toHaveBeenCalled();
  });

  it('un fallo al borrar la imagen anterior no hace fallar la confirmación', async () => {
    const { servicio, anuncios, archivo } = montar({
      encontrado: anuncioDoc({ imagenRuta: `${PREFIJO}anterior.png` }),
    });
    anuncios.findOneAndUpdate.mockReturnValue(
      consulta(anuncioDoc({ imagenRuta: ruta })),
    );
    archivo.delete.mockRejectedValue(new Error('boom'));

    await expect(servicio.confirmar(ID, ruta, usuario)).resolves.toBeDefined();
  });

  it('en un anuncio ya enviado sin poder editar es 403 y no mira el almacenamiento', async () => {
    const { servicio, archivo } = montar({
      encontrado: anuncioDoc({ estado: 'enviado' }),
      puedeEditar: false,
    });

    await expect(servicio.confirmar(ID, ruta, usuario)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(archivo.getMetadata).not.toHaveBeenCalled();
  });
});

describe('AnunciosImagenService.quitar', () => {
  it('deja el anuncio sin imagen (ni ruta ni URL libre) y borra el objeto', async () => {
    const { servicio, anuncios, bucket } = montar({
      encontrado: anuncioDoc({ imagenRuta: `${PREFIJO}x.png` }),
    });
    anuncios.findOneAndUpdate.mockReturnValue(consulta(anuncioDoc()));

    const contrato = await servicio.quitar(ID, usuario);

    expect(anuncios.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ID, copropiedadId: COPROPIEDAD },
      { $set: { imagenRuta: null, imagenUrl: null } },
      { new: true },
    );
    expect(bucket.file).toHaveBeenCalledWith(`${PREFIJO}x.png`);
    expect(contrato.imagen).toBeNull();
  });

  it('sin imagen subida no toca el almacenamiento', async () => {
    const { servicio, anuncios, bucket } = montar();
    anuncios.findOneAndUpdate.mockReturnValue(consulta(anuncioDoc()));

    await servicio.quitar(ID, usuario);

    expect(bucket.file).not.toHaveBeenCalled();
  });
});

describe('AnunciosImagenService.urlLectura, opcionesDe y borrarObjeto', () => {
  it('solo firma rutas bajo anuncios/ y sin «..»', async () => {
    const { servicio, bucket } = montar();

    await expect(servicio.urlLectura('zonas/x.png')).resolves.toBeNull();
    await expect(servicio.urlLectura('anuncios/../x.png')).resolves.toBeNull();
    expect(bucket.file).not.toHaveBeenCalled();
    await expect(servicio.urlLectura(`${PREFIJO}x.png`)).resolves.toBe(
      'https://storage.example.com/signed-url',
    );
  });

  it('si firmar falla responde null, sin lanzar', async () => {
    const { servicio, archivo } = montar();
    archivo.getSignedUrl.mockRejectedValue(new Error('sin credenciales'));

    await expect(servicio.urlLectura(`${PREFIJO}x.png`)).resolves.toBeNull();
  });

  it('opcionesDe: sin imagen subida no pone nada; con ella, la URL firmada', async () => {
    const { servicio } = montar();

    await expect(servicio.opcionesDe({ imagenRuta: null })).resolves.toEqual(
      {},
    );
    await expect(
      servicio.opcionesDe({ imagenRuta: `${PREFIJO}x.png` }),
    ).resolves.toEqual({ imagen: 'https://storage.example.com/signed-url' });
  });

  it('opcionesDe: si firmar falla la imagen es null', async () => {
    const { servicio, archivo } = montar();
    archivo.getSignedUrl.mockRejectedValue(new Error('x'));

    await expect(
      servicio.opcionesDe({ imagenRuta: `${PREFIJO}x.png` }),
    ).resolves.toEqual({ imagen: null });
  });

  it('borrarObjeto ignora lo que no está bajo anuncios/ y no propaga fallos', async () => {
    const { servicio, bucket, archivo } = montar();

    await servicio.borrarObjeto('zonas/x.png');
    await servicio.borrarObjeto('anuncios/../x.png');
    expect(bucket.file).not.toHaveBeenCalled();

    archivo.delete.mockRejectedValue(new Error('boom'));
    await expect(
      servicio.borrarObjeto(`${PREFIJO}x.png`),
    ).resolves.toBeUndefined();
  });
});
