// src/seed/convertir-roles-en-cargos.ts
// MUST stay the first import: it sets the process DNS resolvers before the
// Mongo driver performs its SRV lookup. See common/dns-setup.ts.
import '../common/dns-setup';
// MUST stay the second import, before `../app.module`: it loads `.env.<name>`
// from `--env=<name>` before the config is validated. See load-script-env.ts.
import { confirmScriptEnv } from '../common/scripts/load-script-env';

import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AppModule } from '../app.module';
import { Rol } from '../database/schemas/administracion/rol.schema';
import { Account } from '../database/schemas/cuentas/account.schema';
import { Asignacion } from '../database/schemas/cuentas/asignacion.schema';
import { Copropiedad } from '../database/schemas/copropiedades/copropiedad.schema';
import {
  ejecutar,
  informe,
  leerModo,
  type Almacen,
  type AsignacionLeida,
  type ModoScript,
  type RolLeido,
} from './convertir-roles-en-cargos.nucleo';

interface FilaAsignacion {
  _id: Types.ObjectId;
  accountId?: Types.ObjectId;
  alcance?: string;
  copropiedadId?: Types.ObjectId | null;
  estado?: string;
  permisos?: string[];
  roleIds?: Types.ObjectId[];
}

interface FilaRol {
  _id: Types.ObjectId;
  copropiedadId?: Types.ObjectId;
  nombre?: string;
  permisos?: string[];
}

interface FilaConCodigo {
  _id: Types.ObjectId;
  codigo?: string;
}

const clave = (id: Types.ObjectId | null | undefined): string =>
  id?.toString() ?? '';

/**
 * Reads and the two conditional writes against the real collections. Raw
 * collections like the other conversions: only `permisos` is written, so
 * nothing else of the document (not even `updatedAt`) moves. The decisions live
 * in `convertir-roles-en-cargos.nucleo.ts`; this file only moves data.
 */
function almacenMongo(app: INestApplicationContext): Almacen {
  const coleccion = (nombre: string) =>
    app.get<Model<unknown>>(getModelToken(nombre)).collection;
  const asignaciones = coleccion(Asignacion.name);
  const roles = coleccion(Rol.name);
  const cuentas = coleccion(Account.name);
  const copropiedades = coleccion(Copropiedad.name);

  return {
    async leerRoles(): Promise<RolLeido[]> {
      const filas = await roles.find<FilaRol>({}).toArray();
      const ids = [
        ...new Set(
          filas
            .map((f) => f.copropiedadId)
            .filter((id): id is Types.ObjectId => Boolean(id)),
        ),
      ];
      const codigos = new Map(
        (
          await copropiedades
            .find<FilaConCodigo>({ _id: { $in: ids } })
            .toArray()
        ).map((c) => [clave(c._id), c.codigo ?? '']),
      );
      return filas.map((f) => ({
        id: clave(f._id),
        copropiedad: codigos.get(clave(f.copropiedadId)) ?? '',
        copropiedadId: clave(f.copropiedadId),
        nombre: f.nombre ?? '',
        permisos: f.permisos ?? [],
      }));
    },

    async leerAsignaciones(): Promise<AsignacionLeida[]> {
      // Only rows that name roles can need anything.
      const filas = await asignaciones
        .find<FilaAsignacion>({ 'roleIds.0': { $exists: true } })
        .toArray();
      const ids = [
        ...new Set(
          filas
            .map((f) => f.accountId)
            .filter((id): id is Types.ObjectId => Boolean(id)),
        ),
      ];
      const emails = new Map(
        (
          await cuentas
            .find<{ _id: Types.ObjectId; email?: string }>({
              _id: { $in: ids },
            })
            .toArray()
        ).map((c) => [clave(c._id), c.email ?? '']),
      );
      return filas.map((f) => ({
        id: clave(f._id),
        email: emails.get(clave(f.accountId)) ?? '(cuenta no encontrada)',
        alcance: f.alcance ?? '',
        copropiedadId: f.copropiedadId ? clave(f.copropiedadId) : null,
        estado: f.estado ?? '',
        permisos: f.permisos ?? [],
        roleIds: (f.roleIds ?? []).map((id) => clave(id)),
      }));
    },

    async anadirPermisos(id, esperadas, nuevas): Promise<boolean> {
      // Matches only while the array is exactly what was read: a row that moved
      // under the script is a conflict, never overwritten.
      const resultado = await asignaciones.updateOne(
        { _id: new Types.ObjectId(id), permisos: [...esperadas] },
        { $set: { permisos: [...nuevas] } },
      );
      return resultado.matchedCount > 0;
    },

    async vaciarRol(id, esperadas): Promise<boolean> {
      const resultado = await roles.updateOne(
        { _id: new Types.ObjectId(id), permisos: [...esperadas] },
        { $set: { permisos: [], esPredeterminado: false } },
      );
      return resultado.matchedCount > 0;
    },
  };
}

/** Flags are read before anything connects, so a typo stops the script cold. */
function leerModoODetener(): ModoScript {
  try {
    return leerModo(process.argv.slice(2));
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
const modo = leerModoODetener();

/**
 * The per-environment conversion that turns roles into «cargos» (backend rule
 * 10, runbook `docs/runbooks/roles-en-cargos.md`). Read-only by default:
 *
 *   - default: lists the roles that still carry keys and the assignments that
 *     inherit them; writes nothing; exit code 1 while something is pending, 0
 *     when nothing is.
 *   - `--aplicar`: gives each holder the keys of its roles as DIRECT keys (the
 *     role stays as its cargo), then empties the roles. Nobody loses access.
 *     If any assignment moved while it ran, no role is emptied (exit code 1,
 *     run it again).
 *
 * Idempotent and order-insensitive with the deploy: before the new backend the
 * old one still honours direct keys; after it the roles still grant theirs until
 * this runs. It writes no audit entries (a one-off data conversion).
 *
 *   npm run convertir:roles-en-cargos -- --env=<ambiente>
 *   npm run convertir:roles-en-cargos -- --env=<ambiente> --aplicar
 */
async function main(): Promise<void> {
  await confirmScriptEnv();
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const resultado = await ejecutar(modo, almacenMongo(app));
    for (const linea of informe(resultado)) console.log(linea);
    process.exitCode = resultado.codigoSalida;
  } finally {
    await app.close();
  }
}

// Queue/Redis handles keep the event loop alive after app.close().
void main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
