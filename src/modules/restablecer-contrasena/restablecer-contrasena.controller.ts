// src/modules/restablecer-contrasena/restablecer-contrasena.controller.ts
import { createHash } from 'node:crypto';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import { CabecerasDeSeguridadInterceptor } from '../../common/publico/cabeceras-de-seguridad.interceptor';
import { esperarPisoDeTiempo } from '../../common/publico/piso-de-tiempo';
import { LimiteIntentosService } from '../../common/redis/limite-intentos.service';
import { Public } from '../casl/check-ability.decorator';
import { ConfirmarRestablecimientoDto } from './dto/confirmar-restablecimiento.dto';
import { SolicitarRestablecimientoDto } from './dto/solicitar-restablecimiento.dto';
import {
  clavesLimite,
  FORMATO_TOKEN_REINICIO,
  LIMITES_REINICIO,
  MENSAJE_DEMASIADOS_INTENTOS,
  MENSAJE_ENLACE_INVALIDO,
  MENSAJE_SOLICITUD,
  PISO_CONFIRMACION_MS,
  PISO_SOLICITUD_MS,
} from './restablecer-contrasena.constantes';
import { RestablecerContrasenaService } from './restablecer-contrasena.service';

/**
 * The two public routes of «¿Olvidaste tu contraseña?». Public by necessity (the
 * person has no session), single purpose, and built so that no answer says
 * anything about WHO has an account:
 *
 * - `POST solicitar`: whatever the address is (known, unknown, resident-only,
 *   inactive, malformed, over its limit, mail off, a failing database) the answer
 *   is the same 202, with the same headers, at the SAME time: the work is started
 *   without being awaited and the reply leaves on the 1,500 ms clock. The only
 *   variable answer is the 429 of the per-IP limit, which does not depend on the
 *   address.
 * - `POST confirmar`: sets the new password. Every refusal is the same 401, never
 *   sooner than 300 ms. No GET route reads a token.
 *
 * Order, so nothing is revealed early: body shape (the 400, handled by the global
 * pipe) -> per-IP limit (429, fails closed) -> the rest. There is deliberately NO
 * global bucket. This class logs nothing: never an address, a token, a hash, the
 * IP, a password or a body.
 */
@Controller('auth/restablecer')
@UseInterceptors(CabecerasDeSeguridadInterceptor)
export class RestablecerContrasenaController {
  constructor(
    private readonly servicio: RestablecerContrasenaService,
    private readonly limite: LimiteIntentosService,
  ) {}

  @Post('solicitar')
  @HttpCode(202)
  @Public()
  async solicitar(
    @Body() dto: SolicitarRestablecimientoDto,
    @Req() req: { ip?: string },
  ): Promise<{ mensaje: string }> {
    const inicio = Date.now();

    const { solicitudPorIp } = LIMITES_REINICIO;
    if (
      !(await this.limite.permitir(
        clavesLimite.solicitudIp(req.ip),
        solicitudPorIp.limite,
        solicitudPorIp.ventanaMs,
      ))
    ) {
      throw this.demasiadosIntentos();
    }

    // Started, never awaited: its duration must not reach the client. The service
    // catches its own errors; the catch is only a seatbelt.
    void this.servicio.solicitar(dto.correo, req.ip).catch(() => undefined);

    await esperarPisoDeTiempo(inicio, PISO_SOLICITUD_MS);
    return { mensaje: MENSAJE_SOLICITUD };
  }

  @Post('confirmar')
  @HttpCode(204)
  @Public()
  async confirmar(
    @Body() dto: ConfirmarRestablecimientoDto,
    @Req() req: { ip?: string },
  ): Promise<void> {
    const inicio = Date.now();

    const { confirmarPorIp, confirmarPorToken } = LIMITES_REINICIO;
    if (
      !(await this.limite.permitir(
        clavesLimite.confirmarIp(req.ip),
        confirmarPorIp.limite,
        confirmarPorIp.ventanaMs,
      ))
    ) {
      throw this.demasiadosIntentos();
    }

    // A malformed string is covered by the IP counter alone: it never creates a
    // per-token key.
    if (!FORMATO_TOKEN_REINICIO.test(dto.token)) return this.rechazar(inicio);

    const hashDelToken = createHash('sha256').update(dto.token).digest('hex');
    if (
      !(await this.limite.permitir(
        clavesLimite.confirmarToken(hashDelToken),
        confirmarPorToken.limite,
        confirmarPorToken.ventanaMs,
      ))
    ) {
      throw this.demasiadosIntentos();
    }

    let cambiada = false;
    try {
      cambiada = await this.servicio.confirmar(dto.token, dto.password);
    } catch {
      // The service never throws on a refusal; if it ever does, the answer is
      // still the opaque one and the message goes nowhere.
      cambiada = false;
    }
    if (!cambiada) return this.rechazar(inicio);
  }

  private async rechazar(inicio: number): Promise<never> {
    await esperarPisoDeTiempo(inicio, PISO_CONFIRMACION_MS);
    throw new UnauthorizedException(MENSAJE_ENLACE_INVALIDO);
  }

  private demasiadosIntentos(): HttpException {
    return new HttpException(
      MENSAJE_DEMASIADOS_INTENTOS,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
