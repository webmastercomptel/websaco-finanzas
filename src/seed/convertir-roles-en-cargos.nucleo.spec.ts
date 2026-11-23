import {
  ejecutar,
  informe,
  leerModo,
  planificar,
  type Almacen,
  type AsignacionLeida,
  type RolLeido,
} from './convertir-roles-en-cargos.nucleo';

const rol = (extra: Partial<RolLeido> = {}): RolLeido => ({
  id: 'r1',
  copropiedad: 'COP-1',
  copropiedadId: 'c1',
  nombre: 'Contador',
  permisos: ['facturas.ver', 'facturas.crear'],
  ...extra,
});

const acceso = (extra: Partial<AsignacionLeida> = {}): AsignacionLeida => ({
  id: 'a1',
  email: 'ana@x.co',
  alcance: 'copropiedad',
  copropiedadId: 'c1',
  estado: 'active',
  permisos: [],
  roleIds: ['r1'],
  ...extra,
});

/** An in-memory store with the same conditional writes as the real one. */
function almacen(roles: RolLeido[], accesos: AsignacionLeida[]) {
  const escrituras: string[] = [];
  const mover = new Set<string>();
  const a: Almacen & { escrituras: string[]; mover: Set<string> } = {
    escrituras,
    mover,
    leerRoles: () => Promise.resolve(roles),
    leerAsignaciones: () => Promise.resolve(accesos),
    anadirPermisos: (id, esperadas, nuevas) => {
      if (mover.has(id)) return Promise.resolve(false);
      const fila = accesos.find((x) => x.id === id)!;
      if (fila.permisos.join() !== esperadas.join())
        return Promise.resolve(false);
      fila.permisos = [...nuevas];
      escrituras.push(`acceso:${id}`);
      return Promise.resolve(true);
    },
    vaciarRol: (id, esperadas) => {
      const fila = roles.find((x) => x.id === id)!;
      if (fila.permisos.join() !== esperadas.join())
        return Promise.resolve(false);
      fila.permisos = [];
      escrituras.push(`rol:${id}`);
      return Promise.resolve(true);
    },
  };
  return a;
}

describe('leerModo', () => {
  it('sin banderas es solo lectura; --aplicar escribe; --env y -- se ignoran', () => {
    expect(leerModo([])).toEqual({ aplicar: false });
    expect(leerModo(['--', '--env=local'])).toEqual({ aplicar: false });
    expect(leerModo(['--env=local', '--aplicar'])).toEqual({ aplicar: true });
  });

  it('una bandera desconocida detiene el script en vez de correr como lectura', () => {
    expect(() => leerModo(['--aplicr'])).toThrow('Opción no reconocida');
    expect(() => leerModo(['--retirar-gestionar'])).toThrow(
      'Opción no reconocida',
    );
  });
});

describe('planificar', () => {
  it('pasa las llaves del rol a quien lo tiene (solo las que no tenía) y lista el rol a vaciar', () => {
    const plan = planificar([rol()], [acceso({ permisos: ['facturas.ver'] })]);

    expect(plan.asignaciones).toEqual([
      {
        id: 'a1',
        email: 'ana@x.co',
        estado: 'active',
        actuales: ['facturas.ver'],
        anadir: ['facturas.crear'],
      },
    ]);
    expect(plan.roles).toEqual([
      {
        id: 'r1',
        copropiedad: 'COP-1',
        nombre: 'Contador',
        claves: ['facturas.ver', 'facturas.crear'],
      },
    ]);
  });

  it('une las llaves de varios roles, sin repetidas y ordenadas', () => {
    const plan = planificar(
      [
        rol({ id: 'r1', permisos: ['pqr.ver', 'tareas.ver'] }),
        rol({ id: 'r2', permisos: ['tareas.ver', 'anuncios.ver'] }),
      ],
      [acceso({ roleIds: ['r1', 'r2'] })],
    );

    expect(plan.asignaciones[0].anadir).toEqual([
      'anuncios.ver',
      'pqr.ver',
      'tareas.ver',
    ]);
  });

  it('un rol de OTRO edificio nunca dio llaves: no se copian', () => {
    const plan = planificar(
      [rol({ copropiedadId: 'c2' })],
      [acceso({ copropiedadId: 'c1' })],
    );

    expect(plan.asignaciones).toEqual([]);
    expect(plan.roles).toHaveLength(1);
  });

  it('un acceso de entidad ignora sus roleIds, como el servidor', () => {
    const plan = planificar(
      [rol()],
      [acceso({ alcance: 'entidad', copropiedadId: null })],
    );

    expect(plan.asignaciones).toEqual([]);
  });

  it('los accesos inactivos también se convierten, para que el registro siga siendo cierto', () => {
    const plan = planificar([rol()], [acceso({ estado: 'inactive' })]);

    expect(plan.asignaciones).toHaveLength(1);
    expect(plan.asignaciones[0].estado).toBe('inactive');
  });

  it('con roles que ya no llevan llaves no queda nada pendiente', () => {
    const plan = planificar([rol({ permisos: [] })], [acceso()]);

    expect(plan).toEqual({ asignaciones: [], roles: [] });
  });

  it('un rol con llaves que nadie tiene se vacía igual, sin tocar accesos', () => {
    const plan = planificar([rol()], []);

    expect(plan.asignaciones).toEqual([]);
    expect(plan.roles).toHaveLength(1);
  });

  it('un acceso que ya tiene todas las llaves del rol no se toca', () => {
    const plan = planificar(
      [rol()],
      [acceso({ permisos: ['facturas.ver', 'facturas.crear'] })],
    );

    expect(plan.asignaciones).toEqual([]);
  });
});

describe('ejecutar', () => {
  it('sin --aplicar solo lee: no escribe y sale con 1 mientras haya algo pendiente', async () => {
    const a = almacen([rol()], [acceso()]);

    const resultado = await ejecutar({ aplicar: false }, a);

    expect(a.escrituras).toEqual([]);
    expect(resultado.aplicado).toBe(false);
    expect(resultado.codigoSalida).toBe(1);
  });

  it('con --aplicar primero los accesos y después los roles; sale con 0', async () => {
    const a = almacen([rol()], [acceso()]);

    const resultado = await ejecutar({ aplicar: true }, a);

    expect(a.escrituras).toEqual(['acceso:a1', 'rol:r1']);
    expect(resultado).toMatchObject({
      aplicado: true,
      asignacionesActualizadas: 1,
      rolesVaciados: 1,
      conflictos: [],
      codigoSalida: 0,
    });
  });

  it('es idempotente: una segunda pasada no encuentra nada ni escribe', async () => {
    const a = almacen([rol()], [acceso()]);
    await ejecutar({ aplicar: true }, a);
    a.escrituras.length = 0;

    const segunda = await ejecutar({ aplicar: true }, a);

    expect(a.escrituras).toEqual([]);
    expect(segunda.aplicado).toBe(false);
    expect(segunda.codigoSalida).toBe(0);
  });

  it('si un acceso cambió mientras corría no se vacía NINGÚN rol: nunca se pierde una llave', async () => {
    const a = almacen([rol()], [acceso()]);
    a.mover.add('a1');

    const resultado = await ejecutar({ aplicar: true }, a);

    expect(a.escrituras).toEqual([]);
    expect(resultado.conflictos).toHaveLength(1);
    expect(resultado.rolesVaciados).toBe(0);
    expect(resultado.codigoSalida).toBe(1);
  });

  it('sin nada pendiente sale con 0 y no escribe aunque se pida --aplicar', async () => {
    const a = almacen([rol({ permisos: [] })], [acceso()]);

    const resultado = await ejecutar({ aplicar: true }, a);

    expect(a.escrituras).toEqual([]);
    expect(resultado.codigoSalida).toBe(0);
  });
});

describe('informe', () => {
  it('sin nada pendiente lo dice', async () => {
    const resultado = await ejecutar({ aplicar: false }, almacen([], []));

    expect(informe(resultado)).toEqual([
      'Nada pendiente: ningún rol lleva permisos.',
    ]);
  });

  it('en solo lectura lista roles y accesos y avisa que no escribió nada', async () => {
    const resultado = await ejecutar(
      { aplicar: false },
      almacen([rol()], [acceso()]),
    );

    const texto = informe(resultado).join('\n');
    expect(texto).toContain(
      'rol COP-1 · Contador: facturas.crear, facturas.ver',
    );
    expect(texto).toContain(
      'acceso ana@x.co (active): +facturas.crear, +facturas.ver',
    );
    expect(texto).toContain('Solo lectura: no se escribió nada.');
  });

  it('tras aplicar cuenta lo hecho', async () => {
    const resultado = await ejecutar(
      { aplicar: true },
      almacen([rol()], [acceso()]),
    );

    expect(informe(resultado).join('\n')).toContain(
      'Aplicado: 1 accesos actualizados, 1 roles vaciados.',
    );
  });
});
