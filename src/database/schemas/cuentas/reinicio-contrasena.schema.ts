// src/database/schemas/cuentas/reinicio-contrasena.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ReinicioContrasenaDocument =
  HydratedDocument<ReinicioContrasena> & {
    createdAt: Date;
  };

/**
 * Server-side record behind the «create a new password» link
 * (`/restablecer#<token>`) a person asks for when they forgot theirs.
 *
 * Deliberately its own collection: it is neither the resident sign-in link
 * (`enlaces_ingreso`, no password, no account yet) nor the access link
 * (`enlaces_acceso`, a session for days). This one lives minutes, is bound to an
 * ACCOUNT, is spent by exactly one successful reset and never opens a session.
 *
 * Only the SHA-256 of the 32-byte token is stored, so a copy of this collection
 * cannot be turned into password resets. Validity never relies on the TTL index:
 * every consume checks `expiraEn`.
 */
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'reinicios_contrasena',
  versionKey: false,
})
export class ReinicioContrasena {
  @Prop({ required: true, unique: true })
  tokenHash: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Account', required: true })
  accountId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  expiraEn: Date;

  /** Set by the atomic consume, by a newer link for the account, or when its e-mail failed. */
  @Prop({ type: Date, default: null })
  usadoEn: Date | null;
}

export const ReinicioContrasenaSchema =
  SchemaFactory.createForClass(ReinicioContrasena);

// "Invalidate this account's earlier unused links" on every new link.
ReinicioContrasenaSchema.index({ accountId: 1, usadoEn: 1 });
// Bounded growth: the row goes at expiry.
ReinicioContrasenaSchema.index({ expiraEn: 1 }, { expireAfterSeconds: 0 });
