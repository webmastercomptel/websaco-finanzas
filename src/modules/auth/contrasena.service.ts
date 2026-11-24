// src/modules/auth/contrasena.service.ts
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FirebaseUsuariosService } from '../../common/firebase/firebase-usuarios.service';
import { PREFIJO_UID_RESIDENTE } from '../../common/firebase/uid-residente';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import {
  Account,
  AccountDocument,
} from '../../database/schemas/cuentas/account.schema';
import { AuditoriaService } from '../auditoria/auditoria.service';

/**
 * How recent the sign-in must be to change a password you already chose. A password
 * change asks for this INSTEAD of the current password: nobody knows the random or
 * temporary one they got in with, and a person who chose theirs can always use the
 * reset e-mail. It is the usual «sudo mode»: a session left open on a shared screen
 * cannot be turned into a new password hours later.
 */
export const VIGENCIA_SESION_RECIENTE_MS = 30 * 60 * 1000;

export const MENSAJE_SESION_ANTIGUA =
  'Por seguridad, para cambiar tu contraseña tienes que haber iniciado sesión hace poco. Vuelve a entrar e inténtalo de nuevo.';

/**
 * The person sets their own password, with NO «current password» to ask for.
 *
 * - First sign-in (`Account.debeCrearContrasena`): the password they got in with is
 *   somebody else's, so they replace it right away; no recency is asked (they have
 *   just signed in).
 * - Later (`Mi perfil`): the sign-in must be recent (`autenticadoEn`, the ID token's
 *   `auth_time`); an older session is a 403 that tells the person to sign in again.
 *
 * Either way the identity must have a password (a resident who enters by e-mail link
 * does not), every other session of the account ends (the app signs the person in
 * again with the new password), and the change is audited without the password. It
 * never changes someone else's password: it acts on the caller's own account.
 */
@Injectable()
export class ContrasenaService {
  constructor(
    @InjectModel(Account.name)
    private readonly cuentas: Model<AccountDocument>,
    private readonly firebaseUsuarios: FirebaseUsuariosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Fail closed: no `auth_time` reads as «not recent». */
  private sesionReciente(user: IRequestUser): boolean {
    return (
      typeof user.autenticadoEn === 'number' &&
      Date.now() - user.autenticadoEn * 1000 <= VIGENCIA_SESION_RECIENTE_MS
    );
  }

  async crear(user: IRequestUser, password: string): Promise<void> {
    if (!user.accountId) {
      throw new ForbiddenException('No tienes una cuenta en este sistema');
    }
    const cuenta = await this.cuentas.findOne({ _id: user.accountId }).exec();
    if (!cuenta || cuenta.estado !== 'active') {
      throw new ForbiddenException(
        'No tienes una cuenta activa en este sistema',
      );
    }
    if (
      cuenta.firebaseUid.startsWith('pendiente:') ||
      cuenta.firebaseUid.startsWith(PREFIJO_UID_RESIDENTE)
    ) {
      throw new ConflictException(
        'Tu acceso no usa contraseña: entras con el enlace de tu correo.',
      );
    }

    const primera = cuenta.debeCrearContrasena === true;
    if (!primera && !this.sesionReciente(user)) {
      throw new ForbiddenException(MENSAJE_SESION_ANTIGUA);
    }

    await this.firebaseUsuarios.actualizarPassword(
      cuenta.firebaseUid,
      password,
    );
    if (primera) {
      await this.cuentas
        .updateOne(
          { _id: cuenta._id },
          { $set: { debeCrearContrasena: false } },
        )
        .exec();
    }
    // Whoever held the old password (or another session) is signed out at their
    // next refresh. Best effort: the password is already changed.
    await this.firebaseUsuarios
      .revocarSesiones(cuenta.firebaseUid)
      .catch(() => undefined);

    await this.auditoria.registrar({
      actorAccountId: user.accountId,
      actorNombre: user.nombre ?? user.email,
      accion: 'actualizar',
      entidadTipo: 'usuario',
      entidadId: cuenta._id.toString(),
      entidadEtiqueta: cuenta.nombreCompleto,
    });
  }
}
