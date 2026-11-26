// src/modules/restablecer-contrasena/restablecer-contrasena.module.ts
import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { ReinicioContrasenaService } from './reinicio-contrasena.service';
import { RestablecerContrasenaController } from './restablecer-contrasena.controller';
import { RestablecerContrasenaService } from './restablecer-contrasena.service';

/**
 * «¿Olvidaste tu contraseña?»: the two public routes, the link store and the
 * request/confirm logic. Models come from the @Global DatabaseModule; the Redis
 * limiter, mail, `FirebaseUsuariosService` (the only place that writes to the
 * identity provider) and config from the global modules.
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [RestablecerContrasenaController],
  providers: [RestablecerContrasenaService, ReinicioContrasenaService],
  // The team invitation mints the same «create your password» link.
  exports: [ReinicioContrasenaService],
})
export class RestablecerContrasenaModule {}
