// src/modules/anuncios/anuncios-imagen.service.ts
import { randomUUID } from 'node:crypto';
import type { Bucket } from '@google-cloud/storage';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { GCS_BUCKET } from '../../common/storage/storage.constants';
import {
  ENCABEZADOS_SOLO_CREAR,
  encabezadosSubida,
} from '../../common/storage/subida-firmada';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import type {
  Anuncio as AnuncioContrato,
  ImagenAnuncioSubidaIniciada,
} from '../../contracts';
import {
  Anuncio,
  type AnuncioDocument,
} from '../../database/schemas/administracion/anuncio.schema';
import { CaslAbilityFactory } from '../casl/casl-ability.factory';
import { toAnuncio } from './anuncios.mapper';
import type { IniciarSubidaImagenAnuncioDto } from './dto/iniciar-subida-imagen-anuncio.dto';

/**
 * Largest picture an announcement may carry: checked on the declaration and
 * again on the real object at `confirmar`. A banner has no reason to be big.
 */
export const TAMANO_MAXIMO_IMAGEN_ANUNCIO_BYTES = 5 * 1024 * 1024;

/**
 * Raster formats only. SVG is excluded: it is a document that can carry script,
 * and these objects are served from the bucket that holds Finanzas documents.
 */
export const TIPOS_IMAGEN_ANUNCIO = ['image/png', 'image/jpeg', 'image/webp'];

/** How long the signed upload URL works: one upload attempt, not a standing credential. */
const VIGENCIA_URL_SUBIDA_MS = 15 * 60 * 1000;

/** How long a signed READ URL works; every list and detail mints a fresh one. */
const VIGENCIA_URL_LECTURA_MS = 60 * 60 * 1000;

const PREFIJO_ANUNCIOS = 'anuncios/';

/**
 * Picture of an announcement, uploaded straight from the browser to the storage
 * bucket in two steps so no bytes pass through this API (the same flow as a
 * common area's cover image):
 *
 * 1. `iniciar`: signs a write URL pinned to the declared content type and hands
 *    back the object path the backend chose. Nothing is persisted yet.
 * 2. The browser PUTs the file, then calls `confirmar`: the backend checks the
 *    path is one it generated for THIS announcement, that the object exists, is
 *    a png/jpeg/webp within the limit (otherwise it is deleted), and only then
 *    stores the path in `imagenRuta`.
 *
 * The object is NEVER made public (the shared bucket also holds the Finanzas
 * PDFs): readers get a short-lived signed URL. The picture is NOT put in the
 * e-mail, because that URL expires; it shows in the app only.
 *
 * Whoever may create or edit announcements reaches these routes, but changing
 * the picture of an announcement that is no longer a draft is editing it, so it
 * needs `anuncios.editar` (a creator who cannot edit may only dress their own
 * drafts).
 */
@Injectable()
export class AnunciosImagenService {
  constructor(
    @InjectModel(Anuncio.name)
    private readonly anuncios: Model<AnuncioDocument>,
    @Inject(GCS_BUCKET) private readonly bucket: Bucket,
    private readonly tenant: TenantContextService,
    private readonly abilities: CaslAbilityFactory,
  ) {}

  private validarId(id: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Anuncio ${id} no encontrado`);
    }
  }

  /** Existence first, so nobody learns the state of an announcement they cannot reach. */
  private async buscar(id: string): Promise<AnuncioDocument> {
    this.validarId(id);
    const anuncio = await this.anuncios
      .findOne({ _id: id, copropiedadId: this.tenant.resolveCoPropertyId() })
      .exec();
    if (!anuncio) throw new NotFoundException(`Anuncio ${id} no encontrado`);
    return anuncio;
  }

  private exigirPoderCambiarla(
    anuncio: AnuncioDocument,
    user: IRequestUser,
  ): void {
    if (anuncio.estado === 'borrador') return;
    if (!this.abilities.createForUser(user).can('update', 'Anuncio')) {
      throw new ForbiddenException(
        'Solo quien puede editar anuncios cambia la imagen de uno ya publicado',
      );
    }
  }

  /** Step 1. */
  async iniciar(
    id: string,
    dto: IniciarSubidaImagenAnuncioDto,
    user: IRequestUser,
  ): Promise<ImagenAnuncioSubidaIniciada> {
    const anuncio = await this.buscar(id);
    this.exigirPoderCambiarla(anuncio, user);
    if (!TIPOS_IMAGEN_ANUNCIO.includes(dto.mimeType)) {
      throw new BadRequestException('La imagen debe ser PNG, JPEG o WebP');
    }
    if (dto.tamanoBytes > TAMANO_MAXIMO_IMAGEN_ANUNCIO_BYTES) {
      throw new BadRequestException('La imagen supera el límite de 5 MB');
    }

    const nombreSeguro = dto.nombre.replace(/[^\w.-]+/g, '_');
    const storagePath = `anuncios/${anuncio.copropiedadId.toString()}/${id}/${randomUUID()}-${nombreSeguro}`;

    const [uploadUrl] = await this.bucket.file(storagePath).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: Date.now() + VIGENCIA_URL_SUBIDA_MS,
      contentType: dto.mimeType,
      // Create-only: after `confirmar` checked the object, this URL cannot
      // replace it (see `ENCABEZADOS_SOLO_CREAR`).
      extensionHeaders: { ...ENCABEZADOS_SOLO_CREAR },
    });

    return {
      uploadUrl,
      storagePath,
      encabezadosSubida: encabezadosSubida(dto.mimeType),
    };
  }

  /** Step 2. A client-supplied path is never trusted: it must carry this tenant and announcement. */
  async confirmar(
    id: string,
    storagePath: string,
    user: IRequestUser,
  ): Promise<AnuncioContrato> {
    const anuncio = await this.buscar(id);
    this.exigirPoderCambiarla(anuncio, user);

    // SECURITY: only a path of the exact shape `iniciar` generates for this
    // tenant and announcement; otherwise a client could point the announcement
    // at somebody else's object and have it served.
    const prefijoEsperado = `anuncios/${anuncio.copropiedadId.toString()}/${id}/`;
    if (
      !storagePath.startsWith(prefijoEsperado) ||
      storagePath.includes('..')
    ) {
      throw new BadRequestException('storagePath inválido para este anuncio');
    }

    const archivo = this.bucket.file(storagePath);
    let metadata: { size?: string | number; contentType?: string };
    try {
      [metadata] = await archivo.getMetadata();
    } catch {
      throw new BadRequestException('El archivo no se subió correctamente');
    }
    const tamano = Number(metadata.size ?? 0);
    const tipoValido = TIPOS_IMAGEN_ANUNCIO.includes(
      metadata.contentType ?? '',
    );
    if (tamano > TAMANO_MAXIMO_IMAGEN_ANUNCIO_BYTES || !tipoValido) {
      await archivo.delete().catch(() => undefined);
      throw new BadRequestException(
        tipoValido
          ? 'La imagen supera el límite de 5 MB'
          : 'La imagen debe ser PNG, JPEG o WebP',
      );
    }

    const documento = await this.anuncios
      .findOneAndUpdate(
        { _id: id, copropiedadId: anuncio.copropiedadId },
        { $set: { imagenRuta: storagePath, imagenUrl: null } },
        { new: true },
      )
      .exec();
    if (!documento) throw new NotFoundException(`Anuncio ${id} no encontrado`);

    // The replaced picture is nobody's any more: delete it (best effort, only
    // an object this announcement's own uploads created).
    const anterior = anuncio.imagenRuta ?? null;
    if (anterior && anterior !== storagePath) {
      await this.borrarObjeto(anterior, prefijoEsperado);
    }
    return toAnuncio(documento, {
      incluirEntrega: true,
      imagen: await this.urlLectura(storagePath),
    });
  }

  /** Removes the picture (the object too, best effort). */
  async quitar(id: string, user: IRequestUser): Promise<AnuncioContrato> {
    const anuncio = await this.buscar(id);
    this.exigirPoderCambiarla(anuncio, user);
    const documento = await this.anuncios
      .findOneAndUpdate(
        { _id: id, copropiedadId: anuncio.copropiedadId },
        { $set: { imagenRuta: null, imagenUrl: null } },
        { new: true },
      )
      .exec();
    if (!documento) throw new NotFoundException(`Anuncio ${id} no encontrado`);
    if (anuncio.imagenRuta) await this.borrarObjeto(anuncio.imagenRuta);
    return toAnuncio(documento, { incluirEntrega: true });
  }

  /** Short-lived signed read URL of an uploaded picture (only under `anuncios/`). */
  async urlLectura(ruta: string): Promise<string | null> {
    if (!ruta.startsWith(PREFIJO_ANUNCIOS) || ruta.includes('..')) return null;
    try {
      const [url] = await this.bucket.file(ruta).getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: Date.now() + VIGENCIA_URL_LECTURA_MS,
      });
      return url;
    } catch {
      return null;
    }
  }

  /**
   * The mapper option that carries the picture: the signed URL when the
   * announcement has an uploaded one (`null` if signing failed), nothing
   * otherwise (the mapper then answers `null`; the legacy free URL is never
   * returned).
   */
  async opcionesDe(
    anuncio: Pick<AnuncioDocument, 'imagenRuta'>,
  ): Promise<{ imagen?: string | null }> {
    if (!anuncio.imagenRuta) return {};
    return { imagen: await this.urlLectura(anuncio.imagenRuta) };
  }

  /** Best-effort deletion of an object under `anuncios/` (a failure never fails the caller). */
  async borrarObjeto(ruta: string, prefijo = PREFIJO_ANUNCIOS): Promise<void> {
    if (!ruta.startsWith(prefijo) || ruta.includes('..')) return;
    await this.bucket
      .file(ruta)
      .delete()
      .catch(() => undefined);
  }
}
