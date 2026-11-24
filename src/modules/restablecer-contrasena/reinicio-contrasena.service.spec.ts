/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the assertions read the untyped payloads recorded by the jest mocks */
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { ReinicioContrasenaService } from './reinicio-contrasena.service';
import { VIGENCIA_REINICIO_MS } from './restablecer-contrasena.constantes';

const hashDe = (t: string) => createHash('sha256').update(t).digest('hex');
const ACC = new Types.ObjectId();

const montar = () => {
  const exec = jest.fn().mockResolvedValue({});
  const reinicios = {
    create: jest.fn().mockResolvedValue({}),
    updateOne: jest.fn().mockReturnValue({ exec }),
    updateMany: jest.fn().mockReturnValue({ exec }),
    findOneAndUpdate: jest.fn().mockReturnValue({
      lean: () => ({ exec: jest.fn().mockResolvedValue(null) }),
    }),
  };
  return {
    servicio: new ReinicioContrasenaService(reinicios as never),
    reinicios,
  };
};

describe('ReinicioContrasenaService', () => {
  it('crea un enlace de 32 bytes y guarda SOLO su SHA-256, con la vigencia de la constante', async () => {
    const { servicio, reinicios } = montar();
    const antes = Date.now();

    const emitido = await servicio.crear(ACC);

    expect(emitido.token).toMatch(/^[0-9a-f]{64}$/);
    const fila = reinicios.create.mock.calls[0][0];
    expect(fila.tokenHash).toBe(hashDe(emitido.token));
    expect(JSON.stringify(fila)).not.toContain(emitido.token);
    expect(fila.accountId).toBe(ACC);
    expect(fila.usadoEn).toBeNull();
    expect(emitido.expiraEn.getTime() - antes).toBeGreaterThanOrEqual(
      VIGENCIA_REINICIO_MS - 50,
    );
  });

  it('crear no mata los enlaces anteriores: lo hace confirmarEnvio, y solo los MÁS VIEJOS de la cuenta', async () => {
    const { servicio, reinicios } = montar();
    const emitido = await servicio.crear(ACC);
    expect(reinicios.updateMany).not.toHaveBeenCalled();

    await servicio.confirmarEnvio(emitido);

    expect(reinicios.updateMany).toHaveBeenCalledWith(
      { accountId: ACC, usadoEn: null, _id: { $lt: emitido.id } },
      { $set: { usadoEn: expect.any(Date) } },
    );
  });

  it('anular deja el enlace nuevo gastado y no toca los anteriores', async () => {
    const { servicio, reinicios } = montar();
    const emitido = await servicio.crear(ACC);

    await servicio.anular(emitido);

    expect(reinicios.updateOne).toHaveBeenCalledWith(
      { _id: emitido.id, usadoEn: null },
      { $set: { usadoEn: expect.any(Date) } },
    );
    expect(reinicios.updateMany).not.toHaveBeenCalled();
  });

  it('consumir es UNA actualización condicional: sin usar, sin vencer y por el hash del token', async () => {
    const { servicio, reinicios } = montar();
    const token = 'a'.repeat(64);

    await expect(servicio.consumir(token)).resolves.toBeNull();

    const [filtro, cambio] = reinicios.findOneAndUpdate.mock.calls[0];
    expect(filtro).toMatchObject({ tokenHash: hashDe(token), usadoEn: null });
    expect(filtro.expiraEn.$gt).toBeInstanceOf(Date);
    expect(cambio).toEqual({ $set: { usadoEn: expect.any(Date) } });
  });

  it('un token mal formado ni siquiera consulta la base', async () => {
    const { servicio, reinicios } = montar();

    await expect(servicio.consumir('xyz')).resolves.toBeNull();
    await expect(servicio.consumir('A'.repeat(64))).resolves.toBeNull();

    expect(reinicios.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('devuelve la cuenta del enlace gastado', async () => {
    const { servicio, reinicios } = montar();
    const id = new Types.ObjectId();
    reinicios.findOneAndUpdate.mockReturnValue({
      lean: () => ({
        exec: jest.fn().mockResolvedValue({ _id: id, accountId: ACC }),
      }),
    });

    await expect(servicio.consumir('b'.repeat(64))).resolves.toEqual({
      id,
      accountId: ACC,
    });
  });

  it('reabrir devuelve un enlace gastado y cerrarDeCuenta cierra todos los de la cuenta', async () => {
    const { servicio, reinicios } = montar();
    const id = new Types.ObjectId();

    await servicio.reabrir(id);
    expect(reinicios.updateOne).toHaveBeenCalledWith(
      { _id: id },
      { $set: { usadoEn: null } },
    );

    await servicio.cerrarDeCuenta(ACC);
    expect(reinicios.updateMany).toHaveBeenCalledWith(
      { accountId: ACC, usadoEn: null },
      { $set: { usadoEn: expect.any(Date) } },
    );
  });
});
