import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import { ContrasenaService } from './contrasena.service';

const ID = new Types.ObjectId();

const montar = (cuenta: Record<string, unknown> | null) => {
  const cuentas = {
    findOne: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(cuenta),
    }),
    updateOne: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    }),
  };
  const firebase = {
    actualizarPassword: jest.fn().mockResolvedValue(undefined),
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const servicio = new ContrasenaService(
    cuentas as never,
    firebase as never,
    auditoria as never,
  );
  return { servicio, cuentas, firebase, auditoria };
};

const usuario = (over: Partial<IRequestUser> = {}): IRequestUser => ({
  uid: 'uid-1',
  email: 'ana@correo.co',
  accountId: ID.toString(),
  nombre: 'Ana',
  permissions: [],
  ...over,
});

const CUENTA = { _id: ID, firebaseUid: 'uid-1', nombreCompleto: 'Ana' };

describe('ContrasenaService.crear', () => {
  it('pone la contraseña en la identidad, limpia la marca y audita', async () => {
    const m = montar(CUENTA);

    await m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1');

    expect(m.cuentas.findOne).toHaveBeenCalledWith({
      _id: ID.toString(),
      debeCrearContrasena: true,
    });
    expect(m.firebase.actualizarPassword).toHaveBeenCalledWith(
      'uid-1',
      'Mi-Clave-Nueva-1',
    );
    expect(m.cuentas.updateOne).toHaveBeenCalledWith(
      { _id: ID },
      { $set: { debeCrearContrasena: false } },
    );
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'actualizar', entidadTipo: 'usuario' }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(
      'Mi-Clave-Nueva-1',
    );
  });

  it('si la contraseña ya estaba creada es 409 y no toca la identidad (no sirve para cambiarla a escondidas)', async () => {
    const m = montar(null);

    await expect(
      m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
  });

  it('sin cuenta local es 403', async () => {
    const m = montar(CUENTA);

    await expect(
      m.servicio.crear(usuario({ accountId: undefined }), 'Mi-Clave-Nueva-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(m.cuentas.findOne).not.toHaveBeenCalled();
  });

  it('si la identidad rechaza la contraseña, la marca se queda: la persona sigue donde estaba', async () => {
    const m = montar(CUENTA);
    m.firebase.actualizarPassword.mockRejectedValue(new Error('weak-password'));

    await expect(
      m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).rejects.toThrow('weak-password');

    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });
});
