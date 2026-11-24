import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfirmarRestablecimientoDto } from './confirmar-restablecimiento.dto';
import { SolicitarRestablecimientoDto } from './solicitar-restablecimiento.dto';

const errores = async <T extends object>(
  clase: new () => T,
  plano: Record<string, unknown>,
) =>
  (
    await validate(plainToInstance(clase, plano), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

describe('SolicitarRestablecimientoDto', () => {
  it('acepta cualquier cadena de hasta 320 caracteres: lo demás nunca es un 400 (no revela nada)', async () => {
    expect(
      await errores(SolicitarRestablecimientoDto, { correo: 'a@b.co' }),
    ).toEqual([]);
    expect(
      await errores(SolicitarRestablecimientoDto, {
        correo: 'no es un correo',
      }),
    ).toEqual([]);
  });

  it('rechaza lo que no es una cadena corta, y los campos de más', async () => {
    expect(
      await errores(SolicitarRestablecimientoDto, { correo: 'a'.repeat(321) }),
    ).toContain('correo');
    expect(await errores(SolicitarRestablecimientoDto, {})).toContain('correo');
    expect(
      await errores(SolicitarRestablecimientoDto, {
        correo: 'a@b.co',
        accountId: 'x',
      }),
    ).toContain('accountId');
  });
});

describe('ConfirmarRestablecimientoDto', () => {
  const token = 'a'.repeat(64);

  it('acepta un token y una contraseña de 8 a 72 caracteres', async () => {
    expect(
      await errores(ConfirmarRestablecimientoDto, {
        token,
        password: 'Clave-Nueva-1',
      }),
    ).toEqual([]);
    expect(
      await errores(ConfirmarRestablecimientoDto, {
        token,
        password: 'a'.repeat(72),
      }),
    ).toEqual([]);
  });

  it('rechaza una contraseña corta o larga y los campos de más', async () => {
    expect(
      await errores(ConfirmarRestablecimientoDto, { token, password: 'corta' }),
    ).toContain('password');
    expect(
      await errores(ConfirmarRestablecimientoDto, {
        token,
        password: 'a'.repeat(73),
      }),
    ).toContain('password');
    expect(
      await errores(ConfirmarRestablecimientoDto, {
        token,
        password: 'Clave-Nueva-1',
        uid: 'x',
      }),
    ).toContain('uid');
  });

  it('un token mal formado NO es un 400: el controlador lo trata como cualquier otro enlace inválido', async () => {
    expect(
      await errores(ConfirmarRestablecimientoDto, {
        token: 'xyz',
        password: 'Clave-Nueva-1',
      }),
    ).toEqual([]);
  });
});
