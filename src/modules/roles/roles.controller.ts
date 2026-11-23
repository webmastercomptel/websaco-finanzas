// src/modules/roles/roles.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { FirebaseAuthGuard } from '../../common/guards/firebase-auth.guard';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import {
  CheckAbility,
  CheckAnyAbility,
  ModuloAlguno,
} from '../casl/check-ability.decorator';
import { PoliciesGuard } from '../casl/policies.guard';
import type { Permiso, Rol } from '../../contracts';
import { ActualizarRolDto, CrearRolDto } from './dto/guardar-rol.dto';
import { RolesService } from './roles.service';

/**
 * «Cargos» of the active coproperty, stored as roles: named labels that carry no
 * permission (see `RolesService`). They are managed from the team screen, so
 * whoever manages the team may manage them: the list is open to `roles.ver`,
 * `usuarios.ver` or the Documentos folder manager (`documentos-administracion
 * .gestionar`, who shares folders by cargo); creating, renaming and deleting
 * is open to `roles.gestionar` or to whoever edits the team (`usuarios.crear`
 * or `usuarios.editar`). No write moves a key, so no delegation cap is asked;
 * every write receives the caller so it can be audited. `GET /roles/permisos`
 * still lists the Administración catalog for the team grids; the Finanzas list
 * is served by `GET /catalogo-permisos/finanzas`.
 *
 * Licence: either module opens the door (`@ModuloAlguno`), as for `/equipo`.
 */
@Controller('roles')
@UseGuards(FirebaseAuthGuard, PoliciesGuard)
@ModuloAlguno('finanzas', 'administracion')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @CheckAnyAbility(
    { action: 'read', subject: 'Rol' },
    { action: 'read', subject: 'Usuario' },
    { action: 'manage', subject: 'Documento' },
  )
  findAll(): Promise<Rol[]> {
    return this.roles.findAll();
  }

  /** Declared before any `:id` route so the path is never read as an id. */
  @Get('permisos')
  @CheckAbility({ action: 'read', subject: 'Rol' })
  permisos(): Permiso[] {
    return this.roles.permisos();
  }

  @Post()
  @CheckAnyAbility(
    { action: 'create', subject: 'Rol' },
    { action: 'create', subject: 'Usuario' },
    { action: 'update', subject: 'Usuario' },
  )
  create(
    @Body() dto: CrearRolDto,
    @CurrentUser() user: IRequestUser,
  ): Promise<Rol> {
    return this.roles.create(dto, user);
  }

  @Patch(':id')
  @CheckAnyAbility(
    { action: 'update', subject: 'Rol' },
    { action: 'update', subject: 'Usuario' },
  )
  update(
    @Param('id') id: string,
    @Body() dto: ActualizarRolDto,
    @CurrentUser() user: IRequestUser,
  ): Promise<Rol> {
    return this.roles.update(id, dto, user);
  }

  @Delete(':id')
  @CheckAnyAbility(
    { action: 'remove', subject: 'Rol' },
    { action: 'update', subject: 'Usuario' },
  )
  remove(
    @Param('id') id: string,
    @CurrentUser() user: IRequestUser,
  ): Promise<{ id: string }> {
    return this.roles.remove(id, user);
  }
}
