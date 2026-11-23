// src/modules/anuncios/anuncios.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { FirebaseAuthGuard } from '../../common/guards/firebase-auth.guard';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import type { Anuncio, ImagenAnuncioSubidaIniciada } from '../../contracts';
import {
  CheckAbility,
  CheckAnyAbility,
  Modulo,
} from '../casl/check-ability.decorator';
import { PoliciesGuard } from '../casl/policies.guard';
import { AnunciosEntregaService } from './anuncios-entrega.service';
import { AnunciosImagenService } from './anuncios-imagen.service';
import { AnunciosService } from './anuncios.service';
import { ActualizarAnuncioDto } from './dto/actualizar-anuncio.dto';
import { ConfirmarImagenAnuncioDto } from './dto/confirmar-imagen-anuncio.dto';
import { CrearAnuncioDto } from './dto/guardar-anuncio.dto';
import { IniciarSubidaImagenAnuncioDto } from './dto/iniciar-subida-imagen-anuncio.dto';
import { ListarAnunciosDto } from './dto/listar-anuncios.dto';
import { PublicarAnuncioDto } from './dto/publicar-anuncio.dto';

/**
 * Staff side of the announcements: `anuncios.ver` lists, `crear` writes a
 * draft, `editar` edits AND publishes (publishing is what the system this
 * replaces already gated with `update`), `eliminar` deletes. Residents never
 * come through here: they read published announcements under
 * `AnunciosPortalController` (`/portal/anuncios`).
 */
@Controller('anuncios')
@UseGuards(FirebaseAuthGuard, PoliciesGuard)
@Modulo('administracion')
export class AnunciosController {
  constructor(
    private readonly anuncios: AnunciosService,
    private readonly entrega: AnunciosEntregaService,
    private readonly imagenes: AnunciosImagenService,
  ) {}

  @Get()
  @CheckAbility({ action: 'read', subject: 'Anuncio' })
  listar(@Query() filtros: ListarAnunciosDto): Promise<Anuncio[]> {
    return this.anuncios.listar(filtros);
  }

  @Post()
  @CheckAbility({ action: 'create', subject: 'Anuncio' })
  crear(
    @Body() dto: CrearAnuncioDto,
    @CurrentUser() user: IRequestUser,
  ): Promise<Anuncio> {
    return this.anuncios.crear(dto, user);
  }

  @Patch(':id')
  @CheckAbility({ action: 'update', subject: 'Anuncio' })
  actualizar(
    @Param('id') id: string,
    @Body() dto: ActualizarAnuncioDto,
  ): Promise<Anuncio> {
    return this.anuncios.actualizar(id, dto);
  }

  @Delete(':id')
  @CheckAbility({ action: 'remove', subject: 'Anuncio' })
  eliminar(@Param('id') id: string): Promise<{ id: string }> {
    return this.anuncios.eliminar(id);
  }

  /**
   * Step 1 of the picture: signs a write URL (png, jpeg or webp, at most 5 MB).
   * Whoever creates or edits announcements reaches it; the service narrows a
   * creator who cannot edit to their own drafts.
   */
  @Post(':id/imagen')
  @CheckAnyAbility(
    { action: 'create', subject: 'Anuncio' },
    { action: 'update', subject: 'Anuncio' },
  )
  iniciarImagen(
    @Param('id') id: string,
    @Body() dto: IniciarSubidaImagenAnuncioDto,
    @CurrentUser() user: IRequestUser,
  ): Promise<ImagenAnuncioSubidaIniciada> {
    return this.imagenes.iniciar(id, dto, user);
  }

  /** Step 2: checks the uploaded object and stores it as the picture. */
  @Patch(':id/imagen/confirmar')
  @CheckAnyAbility(
    { action: 'create', subject: 'Anuncio' },
    { action: 'update', subject: 'Anuncio' },
  )
  confirmarImagen(
    @Param('id') id: string,
    @Body() dto: ConfirmarImagenAnuncioDto,
    @CurrentUser() user: IRequestUser,
  ): Promise<Anuncio> {
    return this.imagenes.confirmar(id, dto.storagePath, user);
  }

  /** Removes the picture. */
  @Delete(':id/imagen')
  @CheckAnyAbility(
    { action: 'create', subject: 'Anuncio' },
    { action: 'update', subject: 'Anuncio' },
  )
  quitarImagen(
    @Param('id') id: string,
    @CurrentUser() user: IRequestUser,
  ): Promise<Anuncio> {
    return this.imagenes.quitar(id, user);
  }

  /**
   * Publishes the announcement and delivers it to the residents inside this
   * request. Calling it again resumes a delivery that failed or was cut short;
   * it never re-sends to somebody already delivered. The body is validated only
   * so an unsupported channel is a 400 (see `PublicarAnuncioDto`).
   */
  @Post(':id/publicar')
  @CheckAbility({ action: 'update', subject: 'Anuncio' })
  publicar(
    @Param('id') id: string,
    @Body() _dto: PublicarAnuncioDto,
  ): Promise<Anuncio> {
    return this.entrega.publicar(id);
  }
}
