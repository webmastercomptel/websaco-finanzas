import { Types } from 'mongoose';
import { AuthController } from './auth.controller';
import { AccesoService as AccesoServiceReal } from '../../common/acceso/acceso.service';
import type {
  AccesoService,
  AccesoCopropiedad,
} from '../../common/acceso/acceso.service';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';

const accesoQueDevuelve = (
  copropiedades: AccesoCopropiedad[],
  alcance: 'copropiedad' | 'entidad' | null = null,
) => {
  const copropiedadesDe = jest.fn().mockResolvedValue(copropiedades);
  const alcancePrimarioDe = jest.fn().mockResolvedValue(alcance);
  return {
    servicio: {
      copropiedadesDe,
      alcancePrimarioDe,
    } as unknown as AccesoService,
    copropiedadesDe,
    alcancePrimarioDe,
  };
};

const user = (over: Partial<IRequestUser> = {}): IRequestUser => ({
  uid: 'uid-123',
  email: 'santiago@comptel.com',
  ...over,
});

describe('AuthController.me', () => {
  it('devuelve la identidad del llamante', async () => {
    const { servicio } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await expect(
      controller.me(user({ nombre: 'Santiago', accountId: 'acc-1' })),
    ).resolves.toMatchObject({
      uid: 'uid-123',
      email: 'santiago@comptel.com',
      nombre: 'Santiago',
      esAdministradorPlataforma: false,
    });
  });

  it('avisa si la persona aún debe crear su contraseña, y por defecto no', async () => {
    const { servicio } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await expect(
      controller.me(user({ accountId: 'acc-1', debeCrearContrasena: true })),
    ).resolves.toMatchObject({ debeCrearContrasena: true });
    await expect(
      controller.me(user({ accountId: 'acc-1' })),
    ).resolves.toMatchObject({ debeCrearContrasena: false });
  });

  it('dice si la identidad tiene una contraseña que cambiar: un residente que entra por enlace (rc1_) no', async () => {
    const { servicio } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await expect(
      controller.me(user({ accountId: 'acc-1' })),
    ).resolves.toMatchObject({ tieneContrasena: true });
    await expect(
      controller.me(user({ accountId: 'acc-1', uid: `rc1_${'a'.repeat(64)}` })),
    ).resolves.toMatchObject({ tieneContrasena: false });
  });

  it('devuelve nombre null cuando no hay uno', async () => {
    // El contrato promete `string | null`, no `undefined`: un campo ausente y
    // uno vacío se serializan distinto y el cliente tendría que distinguirlos.
    const { servicio } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await expect(controller.me(user())).resolves.toMatchObject({
      nombre: null,
    });
  });

  it('lista las copropiedades que puede operar', async () => {
    const { servicio } = accesoQueDevuelve([
      {
        copropiedadId: 'cop-1',
        codigo: 'COP-001',
        nombre: 'Terrazas de Granada',
        permissions: ['facturas.ver'],
        modulos: ['finanzas', 'administracion'],
        esResidente: false,
      },
    ]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: 'acc-1' }));

    expect(resultado.copropiedades).toEqual([
      {
        id: 'cop-1',
        codigo: 'COP-001',
        nombre: 'Terrazas de Granada',
        modulos: ['finanzas', 'administracion'],
        esResidente: false,
        permisos: ['facturas.ver'],
        perfil: null,
        rolNombre: null,
      },
    ]);
  });

  it('auth/me incluye los permisos efectivos de cada copropiedad', async () => {
    // El menú del cliente se filtra con esto. Es una cortesía de la interfaz:
    // el servidor revalida cada petición, así que exponerlo no da acceso.
    const { servicio } = accesoQueDevuelve([
      {
        copropiedadId: 'cop-1',
        codigo: 'COP-001',
        nombre: 'Terrazas',
        permissions: ['facturas.anular', 'tareas.gestionar'],
        modulos: ['finanzas', 'administracion'],
        esResidente: false,
      },
      {
        copropiedadId: 'cop-2',
        codigo: 'COP-002',
        nombre: 'Bosques',
        permissions: ['pqr.ver'],
        modulos: ['administracion'],
        esResidente: false,
      },
    ]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: 'acc-1' }));

    expect(resultado.copropiedades.map((c) => c.permisos)).toEqual([
      ['facturas.anular', 'tareas.gestionar'],
      ['pqr.ver'],
    ]);
  });

  it('auth/me de un residente trae permisos vacíos', async () => {
    const { servicio } = accesoQueDevuelve([
      {
        copropiedadId: 'cop-1',
        codigo: 'COP-001',
        nombre: 'Terrazas',
        permissions: [],
        modulos: ['finanzas', 'administracion'],
        esResidente: true,
      },
    ]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: 'acc-1' }));

    expect(resultado.copropiedades[0]).toMatchObject({
      esResidente: true,
      permisos: [],
    });
  });

  it('el administrador de plataforma recibe permisos vacíos: su bandera ya alcanza', async () => {
    const { servicio } = accesoQueDevuelve([
      {
        copropiedadId: 'cop-1',
        codigo: 'COP-001',
        nombre: 'Terrazas',
        permissions: [],
        modulos: ['finanzas'],
        esResidente: false,
      },
    ]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(
      user({ accountId: 'acc-1', isPlatformAdmin: true }),
    );

    expect(resultado.esAdministradorPlataforma).toBe(true);
    expect(resultado.copropiedades[0].permisos).toEqual([]);
  });

  it('personal ve en auth/me sus claves de Finanzas, y no las claves muertas', async () => {
    // Con el AccesoService real: el perfil no recorta nada; solo se descartan
    // las claves desconocidas (un `gestionar` de Finanzas guardado de antes).
    const copId = new Types.ObjectId();
    const filas = (rows: Array<Record<string, unknown>>) => ({
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            exec: () => Promise.resolve(rows[0] ?? null),
          }),
        }),
      }),
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockReturnValue({
              exec: () => Promise.resolve(rows),
            }),
          }),
          lean: jest.fn().mockReturnValue({
            exec: () => Promise.resolve(rows),
          }),
        }),
        lean: jest.fn().mockReturnValue({
          exec: () => Promise.resolve(rows),
        }),
      }),
    });
    const acceso = new AccesoServiceReal(
      filas([
        {
          alcance: 'copropiedad',
          copropiedadId: copId,
          perfil: 'personal',
          permisos: [
            'facturas.ver',
            'facturas.gestionar',
            'tareas.ver',
            'pqr.ver',
          ],
        },
      ]) as never,
      filas([
        {
          _id: copId,
          codigo: 'COP-A',
          nombre: 'Edificio A',
          modulosContratados: ['finanzas', 'administracion'],
        },
      ]) as never,
      filas([]) as never,
      filas([]) as never,
      filas([]) as never,
      filas([]) as never,
      filas([]) as never,
      {} as never,
    );
    const controller = new AuthController(acceso);

    const resultado = await controller.me(
      user({ accountId: new Types.ObjectId().toString() }),
    );

    const permisos = resultado.copropiedades[0].permisos;
    expect([...permisos].sort()).toEqual([
      'facturas.ver',
      'pqr.ver',
      'tareas.ver',
    ]);
  });

  it('sin cuenta local no consulta asignaciones', async () => {
    // No hay nada que buscar: sería una consulta cuya respuesta ya se conoce.
    const { servicio, copropiedadesDe } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: undefined }));

    expect(copropiedadesDe).not.toHaveBeenCalled();
    expect(resultado.copropiedades).toEqual([]);
  });

  it('propaga la condición de administrador de plataforma al servicio', async () => {
    const { servicio, copropiedadesDe } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await controller.me(user({ accountId: 'acc-1', isPlatformAdmin: true }));

    expect(copropiedadesDe).toHaveBeenCalledWith('acc-1', true, {
      email: 'santiago@comptel.com',
      correoProbadoClave: undefined,
    });
  });

  it('pasa la prueba de dirección de la cuenta que el guard ya cargó, sin releerla', async () => {
    const { servicio, copropiedadesDe } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    await controller.me(
      user({ accountId: 'acc-1', correoProbadoClave: 'a'.repeat(64) }),
    );

    expect(copropiedadesDe).toHaveBeenCalledWith('acc-1', false, {
      email: 'santiago@comptel.com',
      correoProbadoClave: 'a'.repeat(64),
    });
  });

  it('devuelve el alcance de la asignación primaria de una cuenta normal', async () => {
    const { servicio } = accesoQueDevuelve([], 'copropiedad');
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: 'acc-1' }));

    expect(resultado.alcance).toBe('copropiedad');
  });

  it('no consulta el alcance para un administrador de plataforma: su propia bandera ya alcanza', async () => {
    const { servicio, alcancePrimarioDe } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(
      user({ accountId: 'acc-1', isPlatformAdmin: true }),
    );

    expect(alcancePrimarioDe).not.toHaveBeenCalled();
    expect(resultado.alcance).toBeNull();
  });

  it('sin cuenta local, el alcance es null', async () => {
    const { servicio, alcancePrimarioDe } = accesoQueDevuelve([]);
    const controller = new AuthController(servicio);

    const resultado = await controller.me(user({ accountId: undefined }));

    expect(alcancePrimarioDe).not.toHaveBeenCalled();
    expect(resultado.alcance).toBeNull();
  });

  describe('perfil y nombre del rol por copropiedad', () => {
    const base: AccesoCopropiedad = {
      copropiedadId: 'cop-1',
      codigo: 'COP-001',
      nombre: 'Terrazas',
      permissions: [],
      modulos: ['administracion'],
      esResidente: false,
    };

    it('expone el perfil administrativo de la copropiedad', async () => {
      const { servicio } = accesoQueDevuelve([
        { ...base, perfil: 'administrativo', rolNombre: null },
      ]);
      const controller = new AuthController(servicio);

      const resultado = await controller.me(user({ accountId: 'acc-1' }));

      expect(resultado.copropiedades[0]).toMatchObject({
        perfil: 'administrativo',
        rolNombre: null,
      });
    });

    it('expone el perfil personal con el nombre de su rol', async () => {
      const { servicio } = accesoQueDevuelve([
        { ...base, perfil: 'personal', rolNombre: 'Portero' },
      ]);
      const controller = new AuthController(servicio);

      const resultado = await controller.me(user({ accountId: 'acc-1' }));

      expect(resultado.copropiedades[0]).toMatchObject({
        perfil: 'personal',
        rolNombre: 'Portero',
      });
    });

    it('expone el perfil personal sin rol', async () => {
      const { servicio } = accesoQueDevuelve([
        { ...base, perfil: 'personal', rolNombre: null },
      ]);
      const controller = new AuthController(servicio);

      const resultado = await controller.me(user({ accountId: 'acc-1' }));

      expect(resultado.copropiedades[0].perfil).toBe('personal');
      expect(resultado.copropiedades[0].rolNombre).toBeNull();
    });

    it('un residente trae perfil y rol null: no hay asignación en ese edificio', async () => {
      const { servicio } = accesoQueDevuelve([{ ...base, esResidente: true }]);
      const controller = new AuthController(servicio);

      const resultado = await controller.me(user({ accountId: 'acc-1' }));

      expect(resultado.copropiedades[0]).toMatchObject({
        esResidente: true,
        perfil: null,
        rolNombre: null,
      });
    });

    it('el administrador de plataforma trae perfil y rol null', async () => {
      const { servicio } = accesoQueDevuelve([base]);
      const controller = new AuthController(servicio);

      const resultado = await controller.me(
        user({ accountId: 'acc-1', isPlatformAdmin: true }),
      );

      expect(resultado.esAdministradorPlataforma).toBe(true);
      expect(resultado.copropiedades[0]).toMatchObject({
        perfil: null,
        rolNombre: null,
      });
    });
  });
});
