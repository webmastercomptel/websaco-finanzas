/* eslint-disable @typescript-eslint/no-unsafe-member-access -- the assertions read the untyped payloads recorded by the jest mocks */
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RestablecerContrasenaController } from './restablecer-contrasena.controller';
import {
  MENSAJE_ENLACE_INVALIDO,
  MENSAJE_SOLICITUD,
} from './restablecer-contrasena.constantes';

jest.mock('../../common/publico/piso-de-tiempo', () => ({
  esperarPisoDeTiempo: jest.fn().mockResolvedValue(undefined),
}));

const TOKEN = 'e'.repeat(64);

const montar = (
  over: { permitir?: boolean[]; confirmar?: boolean | Error } = {},
) => {
  const permitir = [...(over.permitir ?? [])];
  const limite = {
    permitir: jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve(permitir.length ? permitir.shift() : true),
      ),
  };
  const servicio = {
    solicitar: jest.fn().mockResolvedValue(undefined),
    confirmar: jest
      .fn()
      .mockImplementation(() =>
        over.confirmar instanceof Error
          ? Promise.reject(over.confirmar)
          : Promise.resolve(over.confirmar ?? true),
      ),
  };
  const controlador = new RestablecerContrasenaController(
    servicio as never,
    limite as never,
  );
  return { controlador, servicio, limite };
};

describe('RestablecerContrasenaController.solicitar', () => {
  it('responde siempre lo mismo (202) y arranca el trabajo sin esperarlo', async () => {
    const m = montar();

    await expect(
      m.controlador.solicitar({ correo: 'ana@correo.co' }, { ip: '1.2.3.4' }),
    ).resolves.toEqual({ mensaje: MENSAJE_SOLICITUD });

    expect(m.servicio.solicitar).toHaveBeenCalledWith(
      'ana@correo.co',
      '1.2.3.4',
    );
  });

  it('SEC: la respuesta es idéntica aunque el servicio falle', async () => {
    const m = montar();
    m.servicio.solicitar.mockRejectedValue(new Error('boom'));

    await expect(
      m.controlador.solicitar({ correo: 'ana@correo.co' }, { ip: '1.2.3.4' }),
    ).resolves.toEqual({ mensaje: MENSAJE_SOLICITUD });
  });

  it('el límite por IP es el único que cambia la respuesta (429) y no arranca nada', async () => {
    const m = montar({ permitir: [false] });

    await expect(
      m.controlador.solicitar({ correo: 'ana@correo.co' }, { ip: '1.2.3.4' }),
    ).rejects.toBeInstanceOf(HttpException);

    expect(m.servicio.solicitar).not.toHaveBeenCalled();
  });
});

describe('RestablecerContrasenaController.confirmar', () => {
  const dto = { token: TOKEN, password: 'Clave-Nueva-1' };

  it('con un enlace bueno cambia la contraseña y responde sin cuerpo', async () => {
    const m = montar();

    await expect(
      m.controlador.confirmar(dto, { ip: '1.2.3.4' }),
    ).resolves.toBeUndefined();

    expect(m.servicio.confirmar).toHaveBeenCalledWith(TOKEN, 'Clave-Nueva-1');
  });

  it('SEC: toda negativa es el MISMO 401, venga de donde venga', async () => {
    for (const confirmar of [false, new Error('boom')] as const) {
      const m = montar({ confirmar });
      const error = await m.controlador
        .confirmar(dto, { ip: '1.2.3.4' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).message).toBe(
        MENSAJE_ENLACE_INVALIDO,
      );
    }
  });

  it('SEC: un token mal formado es el mismo 401 y ni llega al servicio ni crea un cupo por token', async () => {
    const m = montar();

    await expect(
      m.controlador.confirmar(
        { token: 'xyz', password: 'Clave-Nueva-1' },
        { ip: '1.2.3.4' },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(m.servicio.confirmar).not.toHaveBeenCalled();
    expect(m.limite.permitir).toHaveBeenCalledTimes(1);
  });

  it('el cupo por token usa el HASH del token, nunca el token', async () => {
    const m = montar();

    await m.controlador.confirmar(dto, { ip: '1.2.3.4' });

    const claveToken = String(m.limite.permitir.mock.calls[1][0]);
    expect(claveToken).toContain(
      createHash('sha256').update(TOKEN).digest('hex'),
    );
    expect(claveToken).not.toContain(TOKEN);
  });

  it('pasarse del límite por IP o por token es 429 y no toca el servicio', async () => {
    const porIp = montar({ permitir: [false] });
    await expect(
      porIp.controlador.confirmar(dto, { ip: '1.2.3.4' }),
    ).rejects.toBeInstanceOf(HttpException);
    expect(porIp.servicio.confirmar).not.toHaveBeenCalled();

    const porToken = montar({ permitir: [true, false] });
    await expect(
      porToken.controlador.confirmar(dto, { ip: '1.2.3.4' }),
    ).rejects.toBeInstanceOf(HttpException);
    expect(porToken.servicio.confirmar).not.toHaveBeenCalled();
  });
});
