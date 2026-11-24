import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** Body of `PATCH /documentos-administracion/:id`: featured flag, tags and/or the folder to move it to. */
export class ActualizarDocumentoDto {
  @IsBoolean()
  @IsOptional()
  destacado?: boolean;

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @IsOptional()
  etiquetas?: string[];

  /**
   * Slug of the folder to move the document into; `null` moves it to the ROOT of the
   * library (only whoever manages documents may, as for any root file).
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @IsOptional()
  carpeta?: string | null;
}
