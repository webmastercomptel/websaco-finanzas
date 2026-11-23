// src/modules/anuncios/dto/confirmar-imagen-anuncio.dto.ts
import { IsNotEmpty, IsString } from 'class-validator';

/** Body of step 2: the `storagePath` that step 1 returned. */
export class ConfirmarImagenAnuncioDto {
  @IsString()
  @IsNotEmpty()
  storagePath: string;
}
