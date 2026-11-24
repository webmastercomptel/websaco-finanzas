// src/modules/restablecer-contrasena/reinicio-contrasena.service.ts
import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ReinicioContrasena,
  type ReinicioContrasenaDocument,
} from '../../database/schemas/cuentas/reinicio-contrasena.schema';
import {
  FORMATO_TOKEN_REINICIO,
  VIGENCIA_REINICIO_MS,
} from './restablecer-contrasena.constantes';

const hashDe = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** What `crear` hands to the mailer. `token` exists only here and in the e-mail
 *  it is about to travel in; it is never persisted. */
export interface ReinicioEmitido {
  id: Types.ObjectId;
  accountId: Types.ObjectId;
  token: string;
  expiraEn: Date;
}

/**
 * Store of the «create a new password» links (`reinicios_contrasena`): mint,
 * confirm, void, consume. It decides nothing about WHO may get a link (the request
 * service's job); it only guarantees what a link is:
 *
 * - 32 random bytes from the CSPRNG; only the SHA-256 is stored.
 * - Valid for `VIGENCIA_REINICIO_MS`, checked on every consume (the TTL index is
 *   housekeeping, never the validity rule).
 * - Single use: `consumir` is ONE conditional `findOneAndUpdate`, so of any number
 *   of concurrent confirms exactly one gets the row.
 * - A newer link kills the account's older unused ones, but only once ITS e-mail
 *   went out (`confirmarEnvio`), so a failed send never strands the person.
 *
 * Nothing here logs: the token and its hash never reach a log line.
 */
@Injectable()
export class ReinicioContrasenaService {
  constructor(
    @InjectModel(ReinicioContrasena.name)
    private readonly reinicios: Model<ReinicioContrasenaDocument>,
  ) {}

  /** Mints a link for the account. It kills nothing: confirm or void it. */
  async crear(accountId: Types.ObjectId): Promise<ReinicioEmitido> {
    const token = randomBytes(32).toString('hex');
    const expiraEn = new Date(Date.now() + VIGENCIA_REINICIO_MS);
    const _id = new Types.ObjectId();
    await this.reinicios.create({
      _id,
      tokenHash: hashDe(token),
      accountId,
      expiraEn,
      usadoEn: null,
    });
    return { id: _id, accountId, token, expiraEn };
  }

  /** The e-mail of this link went out: kill the account's OLDER unused links. */
  async confirmarEnvio(emitido: ReinicioEmitido): Promise<void> {
    await this.reinicios
      .updateMany(
        {
          accountId: emitido.accountId,
          usadoEn: null,
          _id: { $lt: emitido.id },
        },
        { $set: { usadoEn: new Date() } },
      )
      .exec();
  }

  /** The e-mail did not go out: mark the NEW row spent; the older links stay. */
  async anular(emitido: ReinicioEmitido): Promise<void> {
    await this.reinicios
      .updateOne(
        { _id: emitido.id, usadoEn: null },
        { $set: { usadoEn: new Date() } },
      )
      .exec();
  }

  /**
   * Spends the link of `token`, or answers null for ANY reason it cannot be spent
   * (malformed, unknown, expired, already used, replaced by a newer one).
   */
  async consumir(
    token: string,
  ): Promise<{ id: Types.ObjectId; accountId: Types.ObjectId } | null> {
    if (!FORMATO_TOKEN_REINICIO.test(token)) return null;
    const fila = await this.reinicios
      .findOneAndUpdate(
        {
          tokenHash: hashDe(token),
          usadoEn: null,
          expiraEn: { $gt: new Date() },
        },
        { $set: { usadoEn: new Date() } },
        { new: true },
      )
      .lean()
      .exec();
    return fila ? { id: fila._id, accountId: fila.accountId } : null;
  }

  /** The reset failed AFTER the link was spent (the provider refused): give it back. */
  async reabrir(id: Types.ObjectId): Promise<void> {
    await this.reinicios
      .updateOne({ _id: id }, { $set: { usadoEn: null } })
      .exec();
  }

  /** A reset succeeded: no other link of the account may be used any more. */
  async cerrarDeCuenta(accountId: Types.ObjectId): Promise<void> {
    await this.reinicios
      .updateMany(
        { accountId, usadoEn: null },
        { $set: { usadoEn: new Date() } },
      )
      .exec();
  }
}
