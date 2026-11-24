// src/modules/auth/contrasena.service.ts
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FirebaseUsuariosService } from '../../common/firebase/firebase-usuarios.service';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import {
  Account,
  AccountDocument,
} from '../../database/schemas/cuentas/account.schema';
import { AuditoriaService } from '../auditoria/auditoria.service';

/**
 * The first-sign-in password: whoever got in with a password somebody else knows
 * (the random one behind an invitation link, or the temporary one an
 * administrator typed) chooses their own, with no «current password» to ask
 * for — nobody ever knew it.
 *
 * It only works while `Account.debeCrearContrasena` is set, so it cannot be used
 * to change a password the person already chose (that asks for the current one,
 * in the browser). The flag is cleared only after the identity provider accepted
 * the new password, so a failure leaves the person where they were.
 */
@Injectable()
export class ContrasenaService {
  constructor(
    @InjectModel(Account.name)
    private readonly cuentas: Model<AccountDocument>,
    private readonly firebaseUsuarios: FirebaseUsuariosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async crear(user: IRequestUser, password: string): Promise<void> {
    if (!user.accountId) {
      throw new ForbiddenException('No tienes una cuenta en este sistema');
    }
    const cuenta = await this.cuentas
      .findOne({ _id: user.accountId, debeCrearContrasena: true })
      .exec();
    if (!cuenta) {
      throw new ConflictException(
        'Tu contraseña ya está creada. Para cambiarla, hazlo desde tu perfil.',
      );
    }

    await this.firebaseUsuarios.actualizarPassword(
      cuenta.firebaseUid,
      password,
    );
    await this.cuentas
      .updateOne({ _id: cuenta._id }, { $set: { debeCrearContrasena: false } })
      .exec();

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
