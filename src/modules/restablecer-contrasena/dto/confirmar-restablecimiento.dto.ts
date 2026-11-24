// src/modules/restablecer-contrasena/dto/confirmar-restablecimiento.dto.ts
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Body of `POST /auth/restablecer/confirmar`: the token of the e-mailed link and
 * the new password (8 to 72 characters, never trimmed).
 *
 * The token's SHAPE is judged in the controller, not here: a malformed token must
 * be the same opaque 401 as an unknown one, so two observable failures (400 and
 * 401) never tell a prober which strings are worth trying. The password length is
 * a 400 because it says nothing about any account.
 */
export class ConfirmarRestablecimientoDto {
  @IsString()
  @MaxLength(128)
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;
}
