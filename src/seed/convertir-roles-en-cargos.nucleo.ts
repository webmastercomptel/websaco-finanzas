// src/seed/convertir-roles-en-cargos.nucleo.ts
//
// The decisions of `convertir-roles-en-cargos.ts`, with no I/O so they can be
// tested: what has to move, how it is reported and in which order it is written.
// The script only reads and writes the collections.

/** A role as read from the database (the slice this conversion needs). */
export interface RolLeido {
  id: string;
  /** Code of the coproperty it belongs to, for the report. */
  copropiedad: string;
  /** Id of that coproperty: a role only counts for assignments of the SAME one. */
  copropiedadId: string;
  nombre: string;
  permisos: string[];
}

/** An assignment as read from the database. */
export interface AsignacionLeida {
  id: string;
  email: string;
  alcance: string;
  copropiedadId: string | null;
  estado: string;
  permisos: string[];
  roleIds: string[];
}

/** Keys an assignment has to hold directly so it keeps what its roles gave it. */
export interface PlanAsignacion {
  id: string;
  email: string;
  estado: string;
  /** The direct keys it has today (the write is conditional on exactly these). */
  actuales: string[];
  /** Keys to add, sorted, none of them already direct. */
  anadir: string[];
}

/** A role that still carries keys and must be emptied. */
export interface PlanRol {
  id: string;
  copropiedad: string;
  nombre: string;
  /** What it carries today (the write is conditional on exactly these). */
  claves: string[];
}

export interface Plan {
  asignaciones: PlanAsignacion[];
  roles: PlanRol[];
}

export interface ModoScript {
  aplicar: boolean;
}

/** Flags other than `--aplicar` stop the script cold (a typo must not run as a dry run). */
export function leerModo(argv: readonly string[]): ModoScript {
  const permitidas = new Set(['--aplicar']);
  for (const arg of argv) {
    // `--env=<name>` belongs to `load-script-env`; npm may also hand over `--`.
    if (arg === '--' || arg.startsWith('--env=')) continue;
    if (!permitidas.has(arg)) {
      throw new Error(
        `Opción no reconocida: ${arg}. Usa --env=<ambiente> y, opcionalmente, --aplicar.`,
      );
    }
  }
  return { aplicar: argv.includes('--aplicar') };
}

const ordenar = (valores: Iterable<string>): string[] =>
  [...valores].sort((a, b) => a.localeCompare(b, 'es'));

/**
 * What has to move so nobody loses access when the roles become keyless.
 *
 * Every assignment of `alcance: 'copropiedad'` that names roles of ITS OWN
 * coproperty gets the keys of those roles added to its direct `permisos` (a
 * role of another building never counted, an `entidad` assignment ignores
 * `roleIds`). It keeps its `roleIds`: the role stays as its cargo. Roles that
 * carry keys are listed to be emptied. Inactive rows are converted too, so the
 * record of who could do what stays true. Idempotent: once converted there is
 * nothing left to plan.
 */
export function planificar(
  roles: readonly RolLeido[],
  asignaciones: readonly AsignacionLeida[],
): Plan {
  const porId = new Map(roles.map((rol) => [rol.id, rol]));
  const planAsignaciones: PlanAsignacion[] = [];

  for (const fila of asignaciones) {
    if (fila.alcance !== 'copropiedad' || fila.roleIds.length === 0) continue;
    const heredadas = new Set<string>();
    for (const rolId of fila.roleIds) {
      const rol = porId.get(rolId);
      if (!rol || rol.copropiedadId !== fila.copropiedadId) continue;
      for (const clave of rol.permisos) heredadas.add(clave);
    }
    const directas = new Set(fila.permisos);
    const anadir = ordenar([...heredadas].filter((c) => !directas.has(c)));
    if (anadir.length === 0) continue;
    planAsignaciones.push({
      id: fila.id,
      email: fila.email,
      estado: fila.estado,
      actuales: [...fila.permisos],
      anadir,
    });
  }

  const planRoles: PlanRol[] = roles
    .filter((rol) => rol.permisos.length > 0)
    .map((rol) => ({
      id: rol.id,
      copropiedad: rol.copropiedad,
      nombre: rol.nombre,
      claves: [...rol.permisos],
    }));

  return { asignaciones: planAsignaciones, roles: planRoles };
}

/** The reads and the two conditional writes the script needs. */
export interface Almacen {
  leerRoles(): Promise<RolLeido[]>;
  leerAsignaciones(): Promise<AsignacionLeida[]>;
  /**
   * Adds keys to an assignment only while its `permisos` are still exactly
   * `esperadas`. False when the row moved under the script (a conflict).
   */
  anadirPermisos(
    id: string,
    esperadas: readonly string[],
    nuevas: readonly string[],
  ): Promise<boolean>;
  /** Empties a role only while its `permisos` are still exactly `esperadas`. */
  vaciarRol(id: string, esperadas: readonly string[]): Promise<boolean>;
}

export interface Resultado {
  plan: Plan;
  aplicado: boolean;
  asignacionesActualizadas: number;
  rolesVaciados: number;
  conflictos: string[];
  /** 0 nothing pending (or all applied), 1 something pending or a conflict. */
  codigoSalida: 0 | 1;
}

/**
 * Plans, and with `--aplicar` writes. Order matters: first the assignments (so
 * the holders already have the keys), then the roles. If ANY assignment moved
 * under the script no role is emptied, so a re-run starts from a safe state:
 * the worst case is a key held twice, never a key lost.
 */
export async function ejecutar(
  modo: ModoScript,
  almacen: Almacen,
): Promise<Resultado> {
  const plan = planificar(
    await almacen.leerRoles(),
    await almacen.leerAsignaciones(),
  );
  const pendiente = plan.asignaciones.length > 0 || plan.roles.length > 0;
  const resultado: Resultado = {
    plan,
    aplicado: false,
    asignacionesActualizadas: 0,
    rolesVaciados: 0,
    conflictos: [],
    codigoSalida: pendiente ? 1 : 0,
  };
  if (!modo.aplicar || !pendiente) return resultado;

  resultado.aplicado = true;
  for (const fila of plan.asignaciones) {
    const hecho = await almacen.anadirPermisos(fila.id, fila.actuales, [
      ...fila.actuales,
      ...fila.anadir,
    ]);
    if (hecho) resultado.asignacionesActualizadas += 1;
    else resultado.conflictos.push(`acceso ${fila.email} (${fila.id})`);
  }
  if (resultado.conflictos.length === 0) {
    for (const rol of plan.roles) {
      const hecho = await almacen.vaciarRol(rol.id, rol.claves);
      if (hecho) resultado.rolesVaciados += 1;
      else resultado.conflictos.push(`rol ${rol.nombre} (${rol.id})`);
    }
  }
  resultado.codigoSalida = resultado.conflictos.length > 0 ? 1 : 0;
  return resultado;
}

/** The report, one line each, never echoing more than names, codes and key ids. */
export function informe(resultado: Resultado): string[] {
  const { plan } = resultado;
  const lineas: string[] = [];
  if (plan.asignaciones.length === 0 && plan.roles.length === 0) {
    lineas.push('Nada pendiente: ningún rol lleva permisos.');
    return lineas;
  }
  lineas.push(
    `Roles con permisos: ${plan.roles.length}. Accesos que los heredan y necesitan llaves propias: ${plan.asignaciones.length}.`,
  );
  for (const rol of plan.roles) {
    lineas.push(
      `  rol ${rol.copropiedad} · ${rol.nombre}: ${ordenar(rol.claves).join(', ')}`,
    );
  }
  for (const fila of plan.asignaciones) {
    lineas.push(
      `  acceso ${fila.email} (${fila.estado}): +${fila.anadir.join(', +')}`,
    );
  }
  if (!resultado.aplicado) {
    lineas.push(
      'Solo lectura: no se escribió nada. Con --aplicar cada persona recibe esas llaves como propias y los roles quedan sin permisos.',
    );
    return lineas;
  }
  lineas.push(
    `Aplicado: ${resultado.asignacionesActualizadas} accesos actualizados, ${resultado.rolesVaciados} roles vaciados.`,
  );
  if (resultado.conflictos.length > 0) {
    lineas.push(
      `Conflictos (algo cambió mientras corría; no se vació ningún rol, vuelve a ejecutar): ${resultado.conflictos.join('; ')}`,
    );
  }
  return lineas;
}
