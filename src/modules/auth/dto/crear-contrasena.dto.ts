// src/modules/auth/dto/crear-contrasena.dto.ts
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Body of `POST /auth/contrasena`: the password the person chooses for
 * themselves at their first sign-in. Never trimmed (spaces are legitimate), 8 to
 * 72 characters like the temporary ones an administrator hands over.
 */
export class CrearContrasenaDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;
}
