// src/modules/acceso-residentes/invitacion-acceso.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CorreoService } from '../../common/correo/correo.service';
import { EnlaceAccesoService } from '../../common/cuentas/enlace-acceso.service';
import type { ResultadoInvitacion } from '../../contracts';
import {
  Copropiedad,
  type CopropiedadDocument,
} from '../../database/schemas/copropiedades/copropiedad.schema';
import { construirCorreoInvitacion } from './invitacion-correo';
import { ConfigService } from '@nestjs/config';
import { PREFIJO_UID_RESIDENTE } from '../../common/firebase/uid-residente';
import { diagnosticarFrontendUrl } from '../health/frontend-url.health';
import { construirEnlaceReinicio } from '../restablecer-contrasena/correo-reinicio';
import {
  ReinicioContrasenaService,
  type ReinicioEmitido,
} from '../restablecer-contrasena/reinicio-contrasena.service';

/** Who is being invited and where the button should land them. */
export interface SolicitudInvitacion {
  accountId: string;
  email: string;
  nombre: string;
  copropiedadId: Types.ObjectId;
  tipo: 'residente' | 'personal';
  /** True when the account pre-dated this invitation. */
  cuentaExistente: boolean;
  /** Same-site relative path the sign-in link opens (`/portal`, `/`). */
  destino: string;
  /**
   * The account's provider uid. A resident-only identity (`rc1_…`, no
   * password) that gets no sign-in link receives a «create your password»
   * link instead, so it is never left with no way in.
   */
  firebaseUid?: string;
}

/**
 * Sends the one email of the access flows: "you now have access". Shared by the
 * team and the resident modules so both promise exactly the same thing.
 *
 * Never throws, and never builds a link nobody will receive: when mail is not
 * configured it answers `false/false` before touching `EnlaceAccesoService`
 * (each issued link is a live bearer credential, so none is minted for nothing).
 * The caller reports the two flags to the screen; the account exists either way
 * and the invitation can be re-sent.
 */
@Injectable()
export class InvitacionAccesoService {
  private readonly logger = new Logger(InvitacionAccesoService.name);

  constructor(
    private readonly correo: CorreoService,
    private readonly enlaces: EnlaceAccesoService,
    @InjectModel(Copropiedad.name)
    private readonly copropiedades: Model<CopropiedadDocument>,
    private readonly reinicios: ReinicioContrasenaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * A «create your password» link for an account with no password identity
   * that may not get a sign-in link; null otherwise, or when the frontend URL
   * is unusable. The caller confirms or voids it after the send.
   */
  private async enlaceDeContrasena(
    solicitud: SolicitudInvitacion,
  ): Promise<{ url: string; emitido: ReinicioEmitido } | null> {
    if (!solicitud.firebaseUid?.startsWith(PREFIJO_UID_RESIDENTE)) return null;
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    if (diagnosticarFrontendUrl(frontendUrl) !== null) return null;
    const emitido = await this.reinicios.crear(
      new Types.ObjectId(solicitud.accountId),
    );
    return {
      url: construirEnlaceReinicio(frontendUrl!, emitido.token),
      emitido,
    };
  }

  /** Whether this environment can send mail at all (for bulk summaries). */
  correoConfigurado(): boolean {
    return this.correo.estaConfigurado();
  }

  async enviar(solicitud: SolicitudInvitacion): Promise<ResultadoInvitacion> {
    if (!this.correo.estaConfigurado()) {
      return {
        invitacionEnviada: false,
        enlaceIncluido: false,
        enlaceContrasenaIncluido: false,
      };
    }
    try {
      const copropiedad = await this.copropiedades
        .findById(solicitud.copropiedadId)
        .select('nombre')
        .lean()
        .exec();
      const enlace = await this.enlaces.construir(
        solicitud.accountId,
        solicitud.copropiedadId.toString(),
        solicitud.destino,
      );
      const contrasena =
        enlace === null ? await this.enlaceDeContrasena(solicitud) : null;
      const { asunto, html } = construirCorreoInvitacion({
        nombre: solicitud.nombre,
        nombreCopropiedad: copropiedad?.nombre ?? 'tu copropiedad',
        tipo: solicitud.tipo,
        cuentaExistente: solicitud.cuentaExistente,
        enlace,
        enlaceContrasena: contrasena?.url ?? null,
      });
      let enviado = false;
      try {
        enviado = await this.correo.enviar({
          para: solicitud.email,
          asunto,
          html,
          // The «create your password» link is a credential: never logged.
          ...(contrasena ? { sinRegistrarDestinatario: true } : {}),
        });
      } finally {
        if (contrasena) {
          if (enviado) await this.reinicios.confirmarEnvio(contrasena.emitido);
          else await this.reinicios.anular(contrasena.emitido);
        }
      }
      return {
        invitacionEnviada: enviado,
        enlaceIncluido: enviado && enlace !== null,
        enlaceContrasenaIncluido: enviado && contrasena !== null,
      };
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo preparar la invitación de la cuenta ${solicitud.accountId}: ${(error as Error).message}`,
      );
      return {
        invitacionEnviada: false,
        enlaceIncluido: false,
        enlaceContrasenaIncluido: false,
      };
    }
  }
}
