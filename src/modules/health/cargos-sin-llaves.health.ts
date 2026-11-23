import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { HealthIndicator, type HealthIndicatorResult } from '@nestjs/terminus';
import type { Model } from 'mongoose';
import { Rol } from '../../database/schemas/administracion/rol.schema';

export const MENSAJE_ROLES_CON_LLAVES =
  'Hay roles que todavía llevan permisos: ejecuta npm run convertir:roles-en-cargos -- --env=<ambiente> --aplicar';

export const MENSAJE_ROLES_NO_COMPROBADO =
  'No se pudo comprobar los permisos de los roles.';

/**
 * Informational readiness note of the roles-to-cargos conversion (backend rule
 * 10, runbook `docs/runbooks/roles-en-cargos.md`). Since 2026-11-23 a role is a
 * «cargo»: a name with no permission key. Roles from before may still carry keys,
 * and until `convertir:roles-en-cargos --aplicar` moves those keys onto their
 * holders they keep granting them (no one loses access, but the team screens
 * cannot show where it comes from).
 *
 * It NEVER fails, like `pqr-estados`: `/health/ready` is the Cloud Run startup
 * probe and the backend works with either shape of data, so pending roles are not
 * a malfunction and must not keep a revision from becoming ready. A role with keys
 * found -> up with a `pendiente` note naming the command; a Mongo error or timeout
 * -> up with `omitido`, never echoing the error. One bounded read (`maxTimeMS`
 * 2 s), no third service.
 */
@Injectable()
export class CargosSinLlavesHealthIndicator extends HealthIndicator {
  constructor(@InjectModel(Rol.name) private readonly roles: Model<Rol>) {
    super();
  }

  async check(key: string): Promise<HealthIndicatorResult> {
    try {
      const pendiente = await this.roles
        .findOne({ 'permisos.0': { $exists: true } }, { _id: 1 })
        .maxTimeMS(2000)
        .lean()
        .exec();
      if (pendiente) {
        return this.getStatus(key, true, {
          pendiente: MENSAJE_ROLES_CON_LLAVES,
        });
      }
      return this.getStatus(key, true);
    } catch {
      return this.getStatus(key, true, {
        omitido: MENSAJE_ROLES_NO_COMPROBADO,
      });
    }
  }
}
