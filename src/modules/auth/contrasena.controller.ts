// src/modules/auth/contrasena.controller.ts
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { FirebaseAuthGuard } from '../../common/guards/firebase-auth.guard';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { AuthenticatedOnly } from '../casl/check-ability.decorator';
import { ContrasenaService } from './contrasena.service';
import { CrearContrasenaDto } from './dto/crear-contrasena.dto';

@Controller('auth')
export class ContrasenaController {
  constructor(private readonly contrasena: ContrasenaService) {}

  /**
   * The person sets their own password, with no current password to ask for: at the
   * first sign-in (the account is flagged `debeCrearContrasena`) or later from «Mi
   * perfil» when the sign-in is recent (403 otherwise). Authenticated only (no
   * tenant, like `/auth/me`); 409 for an identity with no password.
   */
  @Post('contrasena')
  @HttpCode(204)
  @UseGuards(FirebaseAuthGuard)
  @AuthenticatedOnly()
  async crear(
    @CurrentUser() user: IRequestUser,
    @Body() dto: CrearContrasenaDto,
  ): Promise<void> {
    await this.contrasena.crear(user, dto.password);
  }
}
