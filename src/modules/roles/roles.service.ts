// src/modules/roles/roles.service.ts
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { siguienteNumero } from '../../common/consecutivos/codigo-consecutivo';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  ConsecutivoAdministracion,
  ConsecutivoAdministracionDocument,
} from '../../database/schemas/administracion/consecutivo-administracion.schema';
import {
  Rol,
  RolDocument,
} from '../../database/schemas/administracion/rol.schema';
import {
  Asignacion,
  AsignacionDocument,
} from '../../database/schemas/cuentas/asignacion.schema';
import type { Permiso, Rol as RolContrato } from '../../contracts';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { cambioDeClaves, type CambioDeClaves } from '../casl/delegacion';
import { PERMISOS_ADMINISTRACION } from '../casl/permisos-catalogo';
import type { ActualizarRolDto, CrearRolDto } from './dto/guardar-rol.dto';
import { toPermiso, toRol } from './roles.mapper';

/** Mongo's duplicate-key error code. */
const CLAVE_DUPLICADA = 11000;

/** What a write that touches no permission key records as its `detalle`. */
const SIN_CAMBIO_DE_CLAVES: CambioDeClaves = { agregadas: [], quitadas: [] };

/**
 * «Cargos» of the ACTIVE coproperty, stored as roles (the tenant comes from the
 * request context, never from the payload). Every lookup filters by id AND
 * coproperty, so a role of another building is a 404, not a leak.
 *
 * A role is a NAME and nothing else since 2026-11-23: it carries no permission
 * key (the DTOs do not accept one and a new role is stored with none), so
 * creating, renaming or deleting one changes nobody's access and needs no
 * delegation cap. It is a label the team form picks as the person's cargo and
 * the Documentos folder rules share by. Roles that still carry keys (data from
 * before) keep granting them until `npm run convertir:roles-en-cargos`
 * moves those keys onto their holders; this service never edits a stored key.
 *
 * Every write is audited (`entidadTipo: 'rol'`), deletion included. The change
 * and its entry are written in one Mongo transaction (as `inmuebles-baja`
 * does), so a failed audit write leaves no change behind, and a refused
 * request leaves no entry.
 */
@Injectable()
export class RolesService {
  constructor(
    @InjectModel(Rol.name) private readonly roles: Model<RolDocument>,
    @InjectModel(Asignacion.name)
    private readonly asignaciones: Model<AsignacionDocument>,
    @InjectModel(ConsecutivoAdministracion.name)
    private readonly consecutivos: Model<ConsecutivoAdministracionDocument>,
    private readonly tenant: TenantContextService,
    private readonly auditoria: AuditoriaService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  /**
   * Same shape as the other transactional services: `withTransaction` may
   * re-run the callback on a transient error, so it must be safe to repeat (the
   * writes below are keyed by id).
   */
  private async transaccion<T>(
    fn: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();
    try {
      let resultado!: T;
      await session.withTransaction(async () => {
        resultado = await fn(session);
      });
      return resultado;
    } finally {
      await session.endSession();
    }
  }

  /** `ROL-001`, sequenced per coproperty (the key embeds it, the code does not). */
  private async siguienteCodigoDeRol(
    copropiedadId: Types.ObjectId,
  ): Promise<string> {
    const numero = await siguienteNumero(
      this.consecutivos,
      `ROL:${copropiedadId.toString()}`,
    );
    return `ROL-${String(numero).padStart(3, '0')}`;
  }

  /** Active staff assignments of this coproperty that carry the role. */
  private contarUsuarios(
    copropiedadId: Types.ObjectId,
    rolId: Types.ObjectId | string,
  ): Promise<number> {
    return this.asignaciones
      .countDocuments({ copropiedadId, roleIds: rolId, estado: 'active' })
      .exec();
  }

  /** The audit entry of a role write; `detalle` lists the keys it moved (none, but for a legacy delete). */
  private auditar(
    user: IRequestUser,
    accion: 'crear' | 'actualizar' | 'eliminar',
    rol: { _id: Types.ObjectId | string; nombre: string },
    copropiedadId: Types.ObjectId,
    detalle: CambioDeClaves,
    session: ClientSession,
  ): Promise<void> {
    return this.auditoria.registrar(
      {
        actorAccountId: user.accountId!,
        actorNombre: user.nombre ?? user.email,
        accion,
        entidadTipo: 'rol',
        entidadId: rol._id.toString(),
        entidadEtiqueta: `Rol: ${rol.nombre} (copropiedad ${copropiedadId.toString()})`,
        detalle,
      },
      session,
    );
  }

  /** Creates a keyless role (a cargo): a name, an optional description and colour. */
  async create(dto: CrearRolDto, user: IRequestUser): Promise<RolContrato> {
    const copropiedadId = this.tenant.resolveCoPropertyId();
    const codigo = await this.siguienteCodigoDeRol(copropiedadId);
    let creado: RolDocument;
    try {
      creado = await this.transaccion(async (session) => {
        // The array form is what lets Mongoose take options (the session).
        const [nuevo] = await this.roles.create(
          [
            {
              copropiedadId,
              codigo,
              nombre: dto.nombre,
              descripcion: dto.descripcion ?? '',
              ...(dto.color !== undefined && { color: dto.color }),
              esPredeterminado: false,
              permisos: [],
            },
          ],
          { session },
        );
        await this.auditar(
          user,
          'crear',
          nuevo,
          copropiedadId,
          SIN_CAMBIO_DE_CLAVES,
          session,
        );
        return nuevo;
      });
    } catch (error: unknown) {
      if ((error as { code?: number }).code === CLAVE_DUPLICADA) {
        throw new ConflictException('Ya existe un cargo con ese nombre');
      }
      throw error;
    }
    return toRol(creado, 0);
  }

  /** The coproperty's roles, each with how many active assignments carry it. */
  async findAll(): Promise<RolContrato[]> {
    const copropiedadId = this.tenant.resolveCoPropertyId();
    const documentos = await this.roles
      .find({ copropiedadId })
      .sort({ codigo: 1 })
      .exec();

    const conteos = await this.asignaciones
      .aggregate<{ _id: Types.ObjectId; n: number }>([
        {
          $match: {
            copropiedadId,
            alcance: 'copropiedad',
            estado: 'active',
          },
        },
        { $unwind: '$roleIds' },
        { $group: { _id: '$roleIds', n: { $sum: 1 } } },
      ])
      .exec();
    const porRol = new Map(conteos.map((c) => [c._id.toString(), c.n]));

    return documentos.map((d) => toRol(d, porRol.get(d._id.toString()) ?? 0));
  }

  /** Renames or re-describes a role; its stored keys, if any, are never touched here. */
  async update(
    id: string,
    dto: ActualizarRolDto,
    user: IRequestUser,
  ): Promise<RolContrato> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Rol ${id} no encontrado`);
    }
    const copropiedadId = this.tenant.resolveCoPropertyId();
    const cambios: Record<string, unknown> = {};
    if (dto.nombre !== undefined) cambios.nombre = dto.nombre;
    if (dto.descripcion !== undefined) cambios.descripcion = dto.descripcion;
    if (dto.color !== undefined) cambios.color = dto.color;

    let documento: RolDocument | null;
    try {
      documento = await this.transaccion(async (session) => {
        const actualizado = await this.roles
          .findOneAndUpdate({ _id: id, copropiedadId }, cambios, {
            new: true,
            session,
          })
          .exec();
        // No match, no change, no entry: the refusal is decided below.
        if (actualizado) {
          await this.auditar(
            user,
            'actualizar',
            actualizado,
            copropiedadId,
            SIN_CAMBIO_DE_CLAVES,
            session,
          );
        }
        return actualizado;
      });
    } catch (error: unknown) {
      if ((error as { code?: number }).code === CLAVE_DUPLICADA) {
        throw new ConflictException('Ya existe un cargo con ese nombre');
      }
      throw error;
    }
    if (!documento) throw new NotFoundException(`Rol ${id} no encontrado`);

    return toRol(documento, await this.contarUsuarios(copropiedadId, id));
  }

  /**
   * Physically removes a role of the active coproperty. Unlike a financial
   * document this may go (it is configuration, not a record anyone audits as a
   * balance), but not while somebody still holds it: removing it would silently
   * take its label (and, for a legacy role, its keys) away from them. It is
   * audited like any role write, with the keys it still carried as `quitadas`.
   */
  async remove(id: string, user: IRequestUser): Promise<{ id: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Rol ${id} no encontrado`);
    }
    const copropiedadId = this.tenant.resolveCoPropertyId();
    const actual = await this.roles.findOne({ _id: id, copropiedadId }).exec();
    if (!actual) throw new NotFoundException(`Rol ${id} no encontrado`);

    if ((await this.contarUsuarios(copropiedadId, id)) > 0) {
      throw new ConflictException(
        'No se puede eliminar un cargo con personas asignadas',
      );
    }
    await this.transaccion(async (session) => {
      await this.roles
        .findOneAndDelete({ _id: id, copropiedadId }, { session })
        .exec();
      await this.auditar(
        user,
        'eliminar',
        actual,
        copropiedadId,
        cambioDeClaves(actual.permisos ?? [], []),
        session,
      );
    });
    return { id };
  }

  /**
   * The Administración permissions the team grids draw. Kept as is on purpose:
   * the Finanzas catalog is served by its own route, and the grids fall back to
   * a labelled mirror when the caller cannot read this one.
   */
  permisos(): Permiso[] {
    return PERMISOS_ADMINISTRACION.map(toPermiso);
  }
}
