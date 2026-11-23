// src/modules/roles/dto/guardar-rol.dto.ts
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const COLOR_HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Body of `POST /roles`: a cargo is a name. It has NO `permisos` and no
 * `esPredeterminado` (since 2026-11-23 a role grants nothing): the global
 * `forbidNonWhitelisted` pipe answers 400 to either.
 */
export class CrearRolDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  nombre: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  descripcion?: string;

  @IsOptional()
  @Matches(COLOR_HEX, { message: 'color debe ser un hexadecimal como #64748b' })
  color?: string;
}

/** Body of `PATCH /roles/:id`; every field optional, no `permisos` (see `CrearRolDto`). */
export class ActualizarRolDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  descripcion?: string;

  @IsOptional()
  @Matches(COLOR_HEX, { message: 'color debe ser un hexadecimal como #64748b' })
  color?: string;
}
