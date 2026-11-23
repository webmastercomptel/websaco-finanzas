import { ConflictException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { RolesService } from './roles.service';

const COP = new Types.ObjectId();
const ROL_ID = new Types.ObjectId();
const CUENTA = new Types.ObjectId();

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });

/** Whoever edits the team; roles are labels now, so no key is judged. */
const EDITOR: IRequestUser = {
  uid: 'u',
  email: 'ana@x.co',
  nombre: 'Ana Pérez',
  accountId: CUENTA.toString(),
  permissions: ['usuarios.editar'],
};

function documento(extra: Record<string, unknown> = {}) {
  return {
    _id: ROL_ID,
    copropiedadId: COP,
    codigo: 'ROL-001',
    nombre: 'Contador',
    descripcion: '',
    color: '#64748b',
    esPredeterminado: false,
    permisos: [] as string[],
    createdAt: new Date('2026-01-02T03:04:05Z'),
    ...extra,
  };
}

function crear(
  opciones: {
    encontrado?: unknown;
    roles?: unknown[];
    enUso?: number;
    conteos?: Array<{ _id: Types.ObjectId; n: number }>;
    /** Mongo error code the save fails with (11000 = duplicate key). */
    errorAlGuardar?: number;
    /** Makes the audit write fail. */
    errorAuditoria?: boolean;
  } = {},
) {
  const guardar = jest
    .fn()
    .mockImplementation((datos: Array<Record<string, unknown>>) =>
      opciones.errorAlGuardar
        ? Promise.reject(
            Object.assign(new Error('E11000 duplicate key'), {
              code: opciones.errorAlGuardar,
            }),
          )
        : Promise.resolve([documento(datos[0])]),
    );
  const roles = {
    create: guardar,
    find: jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnValue(exec(opciones.roles ?? [])),
    }),
    findOneAndUpdate: jest.fn().mockReturnValue(exec(opciones.encontrado)),
    findOneAndDelete: jest.fn().mockReturnValue(exec(opciones.encontrado)),
    findOne: jest.fn().mockReturnValue(exec(opciones.encontrado)),
  };
  const asignaciones = {
    countDocuments: jest.fn().mockReturnValue(exec(opciones.enUso ?? 0)),
    aggregate: jest.fn().mockReturnValue(exec(opciones.conteos ?? [])),
  };
  const consecutivos = {
    findOneAndUpdate: jest.fn().mockReturnValue(exec({ valor: 7 })),
  };
  const tenant = { resolveCoPropertyId: jest.fn().mockReturnValue(COP) };
  const auditoria = {
    registrar: opciones.errorAuditoria
      ? jest.fn().mockRejectedValue(new Error('auditoría caída'))
      : jest.fn().mockResolvedValue(undefined),
  };
  // A transaction as far as it matters here: it records whether it was undone
  // (the callback threw), which is when Mongo would discard what it wrote.
  const sesiones: Array<{
    withTransaction: (fn: () => Promise<void>) => Promise<void>;
    endSession: jest.Mock;
    deshecha: boolean;
  }> = [];
  const conexion = {
    startSession: jest.fn(() => {
      const sesion = {
        deshecha: false,
        endSession: jest.fn().mockResolvedValue(undefined),
        withTransaction: async (fn: () => Promise<void>) => {
          try {
            await fn();
          } catch (error) {
            sesion.deshecha = true;
            throw error;
          }
        },
      };
      sesiones.push(sesion);
      return Promise.resolve(sesion);
    }),
  };
  const servicio = new RolesService(
    roles as never,
    asignaciones as never,
    consecutivos as never,
    tenant as never,
    auditoria as never,
    conexion as never,
  );
  return {
    servicio,
    roles,
    asignaciones,
    consecutivos,
    auditoria,
    conexion,
    sesiones,
  };
}

describe('RolesService.create', () => {
  it('crea el cargo en la copropiedad ACTIVA con código ROL-NNN propio y SIN ninguna clave', async () => {
    const { servicio, roles, consecutivos } = crear();

    const rol = await servicio.create({ nombre: 'Contador' }, EDITOR);

    expect(consecutivos.findOneAndUpdate).toHaveBeenCalledWith(
      { clave: `ROL:${COP.toString()}` },
      { $inc: { valor: 1 } },
      { upsert: true, new: true },
    );
    expect(roles.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          copropiedadId: COP,
          codigo: 'ROL-007',
          nombre: 'Contador',
          permisos: [],
          esPredeterminado: false,
        }),
      ],
      { session: expect.anything() as unknown },
    );
    expect(rol.usuarios).toBe(0);
    expect(rol.permisos).toEqual([]);
  });

  it('escribe UNA entrada de auditoría sin claves movidas', async () => {
    const { servicio, auditoria } = crear();

    await servicio.create({ nombre: 'Contador' }, EDITOR);

    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      {
        actorAccountId: CUENTA.toString(),
        actorNombre: 'Ana Pérez',
        accion: 'crear',
        entidadTipo: 'rol',
        entidadId: ROL_ID.toString(),
        entidadEtiqueta: `Rol: Contador (copropiedad ${COP.toString()})`,
        detalle: { agregadas: [], quitadas: [] },
      },
      expect.anything(),
    );
  });

  it('un nombre repetido en la copropiedad responde 409 y no deja rastro en la auditoría', async () => {
    const { servicio, auditoria } = crear({ errorAlGuardar: 11000 });

    await expect(
      servicio.create({ nombre: 'Contador' }, EDITOR),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('el cargo y su entrada comparten sesión: si la auditoría falla se deshace', async () => {
    const { servicio, roles, auditoria, sesiones } = crear({
      errorAuditoria: true,
    });

    await expect(
      servicio.create({ nombre: 'Contador' }, EDITOR),
    ).rejects.toThrow('auditoría caída');

    expect(sesiones).toHaveLength(1);
    expect(sesiones[0].deshecha).toBe(true);
    expect(roles.create).toHaveBeenCalledWith(expect.anything(), {
      session: sesiones[0],
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.anything(),
      sesiones[0],
    );
    expect(sesiones[0].endSession).toHaveBeenCalled();
  });

  it('con éxito confirma y no se deshace', async () => {
    const { servicio, sesiones } = crear();

    await servicio.create({ nombre: 'Contador' }, EDITOR);

    expect(sesiones[0].deshecha).toBe(false);
  });
});

describe('RolesService.findAll', () => {
  it('lista solo los cargos de la copropiedad activa con su cantidad de personas', async () => {
    const { servicio, roles, asignaciones } = crear({
      roles: [documento()],
      conteos: [{ _id: ROL_ID, n: 3 }],
    });

    const lista = await servicio.findAll();

    expect(roles.find).toHaveBeenCalledWith({ copropiedadId: COP });
    expect(asignaciones.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: {
            copropiedadId: COP,
            alcance: 'copropiedad',
            estado: 'active',
          },
        },
      ]),
    );
    expect(lista).toEqual([expect.objectContaining({ usuarios: 3 })]);
  });
});

describe('RolesService.update', () => {
  it('renombra por id Y copropiedad, sin tocar jamás las claves guardadas', async () => {
    const { servicio, roles } = crear({ encontrado: documento() });

    await servicio.update(
      ROL_ID.toString(),
      { nombre: 'Contadora', descripcion: 'Contabilidad' },
      EDITOR,
    );

    expect(roles.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ROL_ID.toString(), copropiedadId: COP },
      { nombre: 'Contadora', descripcion: 'Contabilidad' },
      { new: true, session: expect.anything() as unknown },
    );
    const [, cambios] = roles.findOneAndUpdate.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(cambios).not.toHaveProperty('permisos');
    expect(cambios).not.toHaveProperty('esPredeterminado');
  });

  it('escribe una entrada «actualizar» con las dos listas vacías', async () => {
    const { servicio, auditoria } = crear({ encontrado: documento() });

    await servicio.update(ROL_ID.toString(), { nombre: 'Otro' }, EDITOR);

    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'actualizar',
        entidadTipo: 'rol',
        detalle: { agregadas: [], quitadas: [] },
      }),
      expect.anything(),
    );
  });

  it('un cargo de otra copropiedad (o inexistente) es 404 y no deja entrada', async () => {
    const { servicio, auditoria } = crear({ encontrado: null });

    await expect(
      servicio.update(ROL_ID.toString(), { nombre: 'X' }, EDITOR),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('un id mal formado es 404, sin tocar la base', async () => {
    const { servicio, roles, conexion } = crear();

    await expect(
      servicio.update('no-es-un-id', { nombre: 'X' }, EDITOR),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(roles.findOneAndUpdate).not.toHaveBeenCalled();
    expect(conexion.startSession).not.toHaveBeenCalled();
  });

  it('un nombre repetido sigue siendo 409 dentro de la transacción', async () => {
    const { servicio, roles } = crear({ encontrado: documento() });
    roles.findOneAndUpdate.mockImplementation(() => ({
      exec: () =>
        Promise.reject(Object.assign(new Error('dup'), { code: 11000 })),
    }));

    await expect(
      servicio.update(ROL_ID.toString(), { nombre: 'Repetido' }, EDITOR),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('el cambio y la entrada comparten sesión: si la auditoría falla se deshace', async () => {
    const { servicio, roles, auditoria, sesiones } = crear({
      encontrado: documento(),
      errorAuditoria: true,
    });

    await expect(
      servicio.update(ROL_ID.toString(), { nombre: 'Otro' }, EDITOR),
    ).rejects.toThrow('auditoría caída');

    expect(sesiones[0].deshecha).toBe(true);
    expect(roles.findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { new: true, session: sesiones[0] },
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.anything(),
      sesiones[0],
    );
  });
});

describe('RolesService.remove', () => {
  it('borra un cargo sin personas, por id Y copropiedad', async () => {
    const { servicio, roles } = crear({ encontrado: documento(), enUso: 0 });

    await expect(servicio.remove(ROL_ID.toString(), EDITOR)).resolves.toEqual({
      id: ROL_ID.toString(),
    });
    expect(roles.findOneAndDelete).toHaveBeenCalledWith(
      { _id: ROL_ID.toString(), copropiedadId: COP },
      { session: expect.anything() as unknown },
    );
  });

  it('se niega si todavía tiene personas asignadas: 409, sin auditar y sin abrir transacción', async () => {
    const { servicio, roles, auditoria, conexion } = crear({
      encontrado: documento(),
      enUso: 1,
    });

    await expect(
      servicio.remove(ROL_ID.toString(), EDITOR),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(roles.findOneAndDelete).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
    expect(conexion.startSession).not.toHaveBeenCalled();
  });

  it('un cargo de otra copropiedad es 404, sin auditar', async () => {
    const { servicio, auditoria } = crear({ encontrado: null });

    await expect(
      servicio.remove(ROL_ID.toString(), EDITOR),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('un id mal formado es 404', async () => {
    const { servicio, roles } = crear();

    await expect(servicio.remove('no-es-un-id', EDITOR)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(roles.findOne).not.toHaveBeenCalled();
  });

  it('borrar un rol heredado que aún guardaba claves las registra como «quitadas» (ordenadas, solo las ofrecidas)', async () => {
    const { servicio, auditoria } = crear({
      encontrado: documento({
        permisos: ['tareas.ver', 'facturas.anular', 'facturas.gestionar'],
      }),
      enUso: 0,
    });

    await servicio.remove(ROL_ID.toString(), EDITOR);

    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      {
        actorAccountId: CUENTA.toString(),
        actorNombre: 'Ana Pérez',
        accion: 'eliminar',
        entidadTipo: 'rol',
        entidadId: ROL_ID.toString(),
        entidadEtiqueta: `Rol: Contador (copropiedad ${COP.toString()})`,
        // Offered keys only, sorted: the legacy gestionar grants nothing.
        detalle: { agregadas: [], quitadas: ['facturas.anular', 'tareas.ver'] },
      },
      expect.anything(),
    );
  });

  it('el borrado y la entrada comparten sesión: si la auditoría falla se deshace', async () => {
    const { servicio, roles, auditoria, sesiones } = crear({
      encontrado: documento(),
      errorAuditoria: true,
    });

    await expect(servicio.remove(ROL_ID.toString(), EDITOR)).rejects.toThrow(
      'auditoría caída',
    );

    expect(sesiones[0].deshecha).toBe(true);
    expect(roles.findOneAndDelete).toHaveBeenCalledWith(expect.anything(), {
      session: sesiones[0],
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.anything(),
      sesiones[0],
    );
  });
});

describe('RolesService.permisos', () => {
  it('ofrece el catálogo de Administración para las grillas del equipo, sin ninguna clave de finanzas', () => {
    const { servicio } = crear();

    const catalogo = servicio.permisos();

    expect(catalogo.length).toBe(30);
    expect(catalogo.map((p) => p.id)).toContain('roles.ver');
    expect(catalogo.some((p) => p.id.startsWith('facturas.'))).toBe(false);
  });
});
