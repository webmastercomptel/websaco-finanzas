// src/modules/restablecer-contrasena/restablecer-contrasena.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CorreoService } from '../../common/correo/correo.service';
import { PREFIJO_UID_RESIDENTE } from '../../common/firebase/uid-residente';
import {
  CorreoEnUsoError,
  FirebaseUsuariosService,
} from '../../common/firebase/firebase-usuarios.service';
import { LimiteIntentosService } from '../../common/redis/limite-intentos.service';
import {
  claveCorreo,
  esEmailValido,
  normalizarEmail,
} from '../../common/utils/email.utils';
import {
  Account,
  AccountDocument,
} from '../../database/schemas/cuentas/account.schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { diagnosticarFrontendUrl } from '../health/frontend-url.health';
import {
  construirCorreoReinicio,
  construirEnlaceReinicio,
} from './correo-reinicio';
import {
  clavesLimite,
  LIMITES_REINICIO,
} from './restablecer-contrasena.constantes';
import { ReinicioContrasenaService } from './reinicio-contrasena.service';

/** The few Account fields the flow reads. */
interface CuentaDeReinicio {
  _id: AccountDocument['_id'];
  email: string;
  nombreCompleto: string;
  firebaseUid: string;
  estado: 'active' | 'inactive';
}

/**
 * «¿Olvidaste tu contraseña?», in our own words and our own e-mail: the person
 * asks for a link, gets it by e-mail (our template, our domain) and chooses a new
 * password on a page of the app. It never opens a session: the person signs in
 * afterwards with the new password.
 *
 * Nothing here says anything about WHO is registered: the controller answers the
 * same 202 at the same time whatever happens, and this service logs reason codes
 * only, never an address, a token, a hash or a driver message.
 */
@Injectable()
export class RestablecerContrasenaService {
  private readonly logger = new Logger(RestablecerContrasenaService.name);

  constructor(
    @InjectModel(Account.name)
    private readonly cuentas: Model<AccountDocument>,
    private readonly tokens: ReinicioContrasenaService,
    private readonly correo: CorreoService,
    private readonly config: ConfigService,
    private readonly limite: LimiteIntentosService,
    private readonly firebaseUsuarios: FirebaseUsuariosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Who may reset by e-mail: an ACTIVE account that has been claimed. A
   * resident-only identity (`rc1_…`: no password, no e-mail at the provider)
   * is eligible too: for it the confirmation CREATES the password and attaches
   * the proven address (a resident who joined a team with Finanzas keys must
   * enter with a password). Only an account nobody has claimed yet
   * (`pendiente:…`) has nothing to reset.
   */
  private esElegible(cuenta: CuentaDeReinicio): boolean {
    return (
      cuenta.estado === 'active' && !cuenta.firebaseUid.startsWith('pendiente:')
    );
  }

  /** Both windows of a pair are always counted; the request goes on only if both allow it. */
  private async tomarCupos(
    claves: ReadonlyArray<[string, { limite: number; ventanaMs: number }]>,
  ): Promise<boolean> {
    let permitido = true;
    for (const [clave, { limite, ventanaMs }] of claves) {
      if (!(await this.limite.permitir(clave, limite, ventanaMs)))
        permitido = false;
    }
    return permitido;
  }

  /**
   * The work behind `POST /auth/restablecer/solicitar`. Order: shape, the
   * per-(address, source) windows (before any lookup, so known and unknown
   * addresses cost the same), eligibility, the per-account windows, then mint and
   * send. Any refusal returns quietly; any error is caught and logged as a reason.
   */
  async solicitar(correo: string, ip?: string): Promise<void> {
    try {
      const normalizado = normalizarEmail(correo);
      if (!esEmailValido(normalizado)) return;
      const clave = claveCorreo(normalizado);

      const cupoOrigen = await this.tomarCupos([
        [
          clavesLimite.correoOrigenCorta(clave, ip),
          LIMITES_REINICIO.correoOrigenCorta,
        ],
        [
          clavesLimite.correoOrigenLarga(clave, ip),
          LIMITES_REINICIO.correoOrigenLarga,
        ],
      ]);
      if (!cupoOrigen) {
        this.logger.debug(
          'Reinicio: solicitud sin cupo (motivo=limite-origen).',
        );
        return;
      }

      const cuenta = (await this.cuentas
        .findOne({ email: normalizado })
        .lean()
        .exec()) as CuentaDeReinicio | null;
      if (!cuenta || !this.esElegible(cuenta)) return;

      const id = String(cuenta._id);
      const cupoCuenta = await this.tomarCupos([
        [clavesLimite.cuentaCorta(id), LIMITES_REINICIO.cuentaCorta],
        [clavesLimite.cuentaLarga(id), LIMITES_REINICIO.cuentaLarga],
      ]);
      if (!cupoCuenta) {
        this.logger.debug(
          'Reinicio: solicitud sin cupo (motivo=limite-cuenta).',
        );
        return;
      }

      const resultado = await this.emitirYEnviar(cuenta, normalizado);
      if (resultado !== 'enviado') {
        this.logger.warn(
          `Reinicio: no se envió el enlace (motivo=${resultado}).`,
        );
      }
    } catch (error: unknown) {
      // The error NAME only: a driver message can carry key values.
      this.logger.error(
        `Reinicio: la solicitud falló (motivo=error, tipo=${(error as Error)?.name ?? 'desconocido'}).`,
      );
    }
  }

  /**
   * Mint, send, and only when the provider accepted the e-mail kill the account's
   * older links; a failed or throwing send voids the NEW link and leaves the older
   * ones working, so an outage never leaves the person without a live link.
   */
  private async emitirYEnviar(
    cuenta: CuentaDeReinicio,
    correo: string,
  ): Promise<'enviado' | 'sin-correo-configurado' | 'fallo'> {
    if (!this.correo.estaConfigurado()) return 'sin-correo-configurado';
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    if (diagnosticarFrontendUrl(frontendUrl) !== null) {
      this.logger.warn('Reinicio: FRONTEND_URL falta o es inválida.');
      return 'fallo';
    }

    const emitido = await this.tokens.crear(cuenta._id);
    let enviado = false;
    try {
      const { asunto, html } = construirCorreoReinicio({
        enlace: construirEnlaceReinicio(frontendUrl!, emitido.token),
      });
      enviado = await this.correo.enviar({
        para: correo,
        asunto,
        html,
        sinRegistrarDestinatario: true,
      });
    } finally {
      // Runs on a throw too: a link whose e-mail did not go out is never left live.
      if (!enviado) await this.tokens.anular(emitido);
    }
    if (!enviado) return 'fallo';
    await this.tokens.confirmarEnvio(emitido);
    return 'enviado';
  }

  /**
   * The work behind `POST /auth/restablecer/confirmar`: spends the link and sets
   * the new password. Answers `true` when the password was changed and `false`
   * for EVERY refusal (malformed, unknown, expired, used, replaced, account no
   * longer eligible, the provider refused), so the controller can answer one
   * opaque 401. Order: spend the link FIRST (the one write that must happen before
   * every other effect), then the provider, then the flag, the sessions and the
   * audit entry.
   */
  async confirmar(token: string, password: string): Promise<boolean> {
    const fila = await this.tokens.consumir(token);
    if (!fila) return false;

    const cuenta = (await this.cuentas
      .findOne({ _id: fila.accountId })
      .lean()
      .exec()) as CuentaDeReinicio | null;
    if (!cuenta || !this.esElegible(cuenta)) return false;

    try {
      if (cuenta.firebaseUid.startsWith(PREFIJO_UID_RESIDENTE)) {
        // A resident-only identity: the first password, with the address this
        // very link reached, which it now proves.
        await this.firebaseUsuarios.adjuntarCorreoYPassword(
          cuenta.firebaseUid,
          cuenta.email,
          password,
        );
      } else {
        await this.firebaseUsuarios.actualizarPassword(
          cuenta.firebaseUid,
          password,
        );
      }
    } catch (error: unknown) {
      if (error instanceof CorreoEnUsoError) {
        // Another identity already holds the address: a retry cannot help, so
        // the link stays spent; nothing was written at the provider.
        this.logger.warn(
          'Reinicio: el correo ya pertenece a otra identidad (motivo=correo-en-uso).',
        );
        return false;
      }
      // The provider refused (a transient failure, a weak password): the link was
      // not used up by a reset, so it is given back and the person can retry.
      await this.tokens.reabrir(fila.id);
      this.logger.warn(
        `Reinicio: el proveedor rechazó la contraseña (tipo=${(error as Error)?.name ?? 'desconocido'}).`,
      );
      return false;
    }

    // The person just chose their own password: nothing is left to prompt for.
    await this.cuentas
      .updateOne({ _id: cuenta._id }, { $set: { debeCrearContrasena: false } })
      .exec();
    await this.tokens.cerrarDeCuenta(cuenta._id);
    // A reset ends every session of the account (best effort: the password is
    // already changed, and the provider rejects stale tokens at their next refresh).
    await this.firebaseUsuarios
      .revocarSesiones(cuenta.firebaseUid)
      .catch(() => undefined);

    await this.auditoria.registrar({
      actorAccountId: String(cuenta._id),
      actorNombre: cuenta.nombreCompleto,
      accion: 'actualizar',
      entidadTipo: 'usuario',
      entidadId: String(cuenta._id),
      entidadEtiqueta: cuenta.nombreCompleto,
    });
    return true;
  }
}
