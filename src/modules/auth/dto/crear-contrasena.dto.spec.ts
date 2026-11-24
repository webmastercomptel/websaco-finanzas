import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CrearContrasenaDto } from './crear-contrasena.dto';

const errores = async (plano: Record<string, unknown>) =>
  (
    await validate(plainToInstance(CrearContrasenaDto, plano), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

describe('CrearContrasenaDto', () => {
  it('acepta de 8 a 72 caracteres, con espacios incluidos', async () => {
    expect(await errores({ password: 'abcdefgh' })).toEqual([]);
    expect(await errores({ password: 'una frase larga 123' })).toEqual([]);
    expect(await errores({ password: 'a'.repeat(72) })).toEqual([]);
  });

  it('rechaza una corta, una larga o la que falta', async () => {
    expect(await errores({ password: 'abc123' })).toContain('password');
    expect(await errores({ password: 'a'.repeat(73) })).toContain('password');
    expect(await errores({})).toContain('password');
  });

  it('no acepta campos de más', async () => {
    expect(await errores({ password: 'abcdefgh', accountId: 'x' })).toContain(
      'accountId',
    );
  });
});
