// src/modules/restablecer-contrasena/dto/solicitar-restablecimiento.dto.ts
import { IsString, MaxLength } from 'class-validator';

/**
 * Body of `POST /auth/restablecer/solicitar`: the address the person typed.
 *
 * Checks the SHAPE only (a string of at most 320 characters). Whether it is an
 * address, is registered or is over its limit is never a validation error: every
 * string in this shape gets the same 202, so a 400 must not tell a prober which
 * strings are worth trying.
 */
export class SolicitarRestablecimientoDto {
  @IsString()
  @MaxLength(320)
  correo: string;
}
