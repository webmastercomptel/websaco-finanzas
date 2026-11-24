// src/modules/auth/auth.module.ts
import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { AuthController } from './auth.controller';
import { ContrasenaController } from './contrasena.controller';
import { ContrasenaService } from './contrasena.service';
import { EnlaceAccesoController } from './enlace-acceso.controller';

/**
 * Identity endpoints. FirebaseAuthGuard, EnlaceAccesoService,
 * LimiteIntentosService and FirebaseUsuariosService come from the @Global
 * CommonModule and the models from the @Global DatabaseModule; the audit log is
 * imported for the first-sign-in password.
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [AuthController, EnlaceAccesoController, ContrasenaController],
  providers: [ContrasenaService],
})
export class AuthModule {}
