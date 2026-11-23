// src/modules/anuncios/dto/iniciar-subida-imagen-anuncio.dto.ts
import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

/**
 * Body of the first step of an announcement's image upload: declares the file so
 * the backend can sign a write URL pinned to exactly that content type.
 */
export class IniciarSubidaImagenAnuncioDto {
  @IsString()
  @IsNotEmpty()
  nombre: string;

  @IsString()
  @IsNotEmpty()
  mimeType: string;

  @IsInt()
  @Min(1)
  tamanoBytes: number;
}
