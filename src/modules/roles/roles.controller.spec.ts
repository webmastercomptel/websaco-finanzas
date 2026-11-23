import 'reflect-metadata';
import { MODULO_KEY } from '../casl/check-ability.decorator';
import { guardDejaPasar } from '../casl/testing/politica-de-ruta';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { RolesController } from './roles.controller';
import type { RolesService } from './roles.service';

/** Whether a caller holding `claves` clears the guards of a handler (licence aside). */
const puede = (handler: keyof RolesController, claves: string[]): boolean =>
  guardDejaPasar(RolesController, handler, claves, {
    modulos: ['finanzas', 'administracion'],
  });

describe('RolesController — permisos por ruta (los cargos los maneja quien maneja el equipo)', () => {
  it('listar los cargos lo abre roles.ver, usuarios.ver o gestionar documentos', () => {
    expect(puede('findAll', ['roles.ver'])).toBe(true);
    expect(puede('findAll', ['usuarios.ver'])).toBe(true);
    expect(puede('findAll', ['documentos-administracion.gestionar'])).toBe(
      true,
    );
  });

  it('solo ver documentos, o una clave ajena, no abre la lista', () => {
    expect(puede('findAll', ['documentos-administracion.ver'])).toBe(false);
    expect(puede('findAll', ['tareas.ver'])).toBe(false);
  });

  it('crear lo abre roles.gestionar, usuarios.crear o usuarios.editar', () => {
    expect(puede('create', ['roles.gestionar'])).toBe(true);
    expect(puede('create', ['usuarios.crear'])).toBe(true);
    expect(puede('create', ['usuarios.editar'])).toBe(true);
  });

  it('editar y borrar los abre roles.gestionar o usuarios.editar, no usuarios.ver', () => {
    for (const ruta of ['update', 'remove'] as const) {
      expect(puede(ruta, ['roles.gestionar'])).toBe(true);
      expect(puede(ruta, ['usuarios.editar'])).toBe(true);
      expect(puede(ruta, ['usuarios.ver'])).toBe(false);
      expect(puede(ruta, ['roles.ver'])).toBe(false);
    }
  });

  it('el catálogo de claves sigue pidiendo leer Rol', () => {
    expect(puede('permisos', ['roles.ver'])).toBe(true);
    expect(puede('permisos', ['usuarios.ver'])).toBe(false);
  });
});

describe('RolesController — quién actúa', () => {
  const usuario: IRequestUser = {
    uid: 'u',
    email: 'a@x.co',
    accountId: 'cuenta-1',
    permissions: ['roles.gestionar'],
  };
  const servicio = {
    create: jest.fn().mockResolvedValue({ id: 'r' }),
    update: jest.fn().mockResolvedValue({ id: 'r' }),
    remove: jest.fn().mockResolvedValue({ id: 'r' }),
  };
  const controlador = new RolesController(servicio as unknown as RolesService);

  beforeEach(() => jest.clearAllMocks());

  it('eliminar pasa quien actúa al servicio: el borrado de un cargo se audita con su autor', async () => {
    await controlador.remove('r', usuario);

    expect(servicio.remove).toHaveBeenCalledWith('r', usuario);
  });

  it('crear y editar siguen pasando quien actúa', async () => {
    await controlador.create({ nombre: 'X' }, usuario);
    await controlador.update('r', { nombre: 'Y' }, usuario);

    expect(servicio.create).toHaveBeenCalledWith({ nombre: 'X' }, usuario);
    expect(servicio.update).toHaveBeenCalledWith('r', { nombre: 'Y' }, usuario);
  });
});

describe('RolesController — licencia: finanzas o administracion', () => {
  const rutas = [
    ['findAll', 'roles.ver'],
    ['permisos', 'roles.ver'],
    ['create', 'roles.gestionar'],
    ['update', 'roles.gestionar'],
    ['remove', 'roles.gestionar'],
  ] as const;

  it('declara la lista de módulos, no uno solo', () => {
    expect(Reflect.getMetadata(MODULO_KEY, RolesController)).toEqual([
      'finanzas',
      'administracion',
    ]);
  });

  it.each(rutas)(
    '%s abre con %s en una copropiedad solo con finanzas, solo con administracion o con ambos',
    (ruta, clave) => {
      for (const modulos of [
        ['finanzas'],
        ['administracion'],
        ['finanzas', 'administracion'],
      ] as const) {
        expect(
          guardDejaPasar(RolesController, ruta, [clave], {
            modulos: [...modulos],
          }),
        ).toBe(true);
      }
    },
  );

  it.each(rutas)(
    '%s responde 403 sin ninguno de los dos módulos, aunque tenga la clave',
    (ruta, clave) => {
      expect(
        guardDejaPasar(RolesController, ruta, [clave], { modulos: [] }),
      ).toBe(false);
    },
  );
});
