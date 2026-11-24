import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';
import {
  ContrasenaService,
  MENSAJE_SESION_ANTIGUA,
  VIGENCIA_SESION_RECIENTE_MS,
} from './contrasena.service';

const ID = new Types.ObjectId();
const ahoraSeg = () => Math.floor(Date.now() / 1000);

const cuenta = (over: Record<string, unknown> = {}) => ({
  _id: ID,
  firebaseUid: 'uid-1',
  nombreCompleto: 'Ana',
  estado: 'active',
  debeCrearContrasena: false,
  ...over,
});

const montar = (encontrada: Record<string, unknown> | null) => {
  const cuentas = {
    findOne: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(encontrada),
    }),
    updateOne: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    }),
  };
  const firebase = {
    actualizarPassword: jest.fn().mockResolvedValue(undefined),
    revocarSesiones: jest.fn().mockResolvedValue(undefined),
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
  autenticadoEn: ahoraSeg(),
  permissions: [],
  ...over,
});

describe('ContrasenaService.crear — la primera vez', () => {
  it('pone la contraseña, limpia la marca, saca las demás sesiones y audita, sin pedir la actual', async () => {
    const m = montar(cuenta({ debeCrearContrasena: true }));

    await m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1');

    expect(m.cuentas.findOne).toHaveBeenCalledWith({ _id: ID.toString() });
    expect(m.firebase.actualizarPassword).toHaveBeenCalledWith(
      'uid-1',
      'Mi-Clave-Nueva-1',
    );
    expect(m.cuentas.updateOne).toHaveBeenCalledWith(
      { _id: ID },
      { $set: { debeCrearContrasena: false } },
    );
    expect(m.firebase.revocarSesiones).toHaveBeenCalledWith('uid-1');
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'actualizar', entidadTipo: 'usuario' }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(
      'Mi-Clave-Nueva-1',
    );
  });

  it('no pide un inicio de sesión reciente: la persona acaba de entrar con la contraseña de otro', async () => {
    const m = montar(cuenta({ debeCrearContrasena: true }));

    await expect(
      m.servicio.crear(
        usuario({ autenticadoEn: ahoraSeg() - 24 * 3600 }),
        'Mi-Clave-Nueva-1',
      ),
    ).resolves.toBeUndefined();
  });
});

describe('ContrasenaService.crear — cambiarla después, desde «Mi perfil»', () => {
  it('con un inicio de sesión reciente la cambia sin pedir la actual, y no toca la marca', async () => {
    const m = montar(cuenta());

    await m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1');

    expect(m.firebase.actualizarPassword).toHaveBeenCalledWith(
      'uid-1',
      'Mi-Clave-Nueva-1',
    );
    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
    expect(m.firebase.revocarSesiones).toHaveBeenCalledWith('uid-1');
    expect(m.auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('SEC: una sesión más vieja que la ventana es 403 y no toca nada', async () => {
    const m = montar(cuenta());
    const vieja =
      ahoraSeg() - Math.ceil(VIGENCIA_SESION_RECIENTE_MS / 1000) - 60;

    const error = await m.servicio
      .crear(usuario({ autenticadoEn: vieja }), 'Mi-Clave-Nueva-1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(MENSAJE_SESION_ANTIGUA);
    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
    expect(m.firebase.revocarSesiones).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('SEC: sin `auth_time` se trata como no reciente (falla cerrado)', async () => {
    const m = montar(cuenta());

    await expect(
      m.servicio.crear(
        usuario({ autenticadoEn: undefined }),
        'Mi-Clave-Nueva-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
  });

  it('justo dentro de la ventana todavía cuenta', async () => {
    const m = montar(cuenta());
    const dentro =
      ahoraSeg() - Math.floor(VIGENCIA_SESION_RECIENTE_MS / 1000) + 30;

    await expect(
      m.servicio.crear(usuario({ autenticadoEn: dentro }), 'Mi-Clave-Nueva-1'),
    ).resolves.toBeUndefined();
  });
});

describe('ContrasenaService.crear — quién puede', () => {
  it('sin cuenta local es 403', async () => {
    const m = montar(cuenta());

    await expect(
      m.servicio.crear(usuario({ accountId: undefined }), 'Mi-Clave-Nueva-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(m.cuentas.findOne).not.toHaveBeenCalled();
  });

  it('una cuenta que no existe o está inactiva es 403', async () => {
    await expect(
      montar(null).servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const inactiva = montar(cuenta({ estado: 'inactive' }));
    await expect(
      inactiva.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(inactiva.firebase.actualizarPassword).not.toHaveBeenCalled();
  });

  it('un residente que entra por enlace (identidad rc1_) o una cuenta sin reclamar no tiene contraseña: 409', async () => {
    for (const firebaseUid of [
      `rc1_${'a'.repeat(64)}`,
      'pendiente:ana@correo.co',
    ]) {
      const m = montar(cuenta({ firebaseUid }));

      await expect(
        m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
    }
  });

  it('si la identidad rechaza la contraseña, la marca se queda y no se audita', async () => {
    const m = montar(cuenta({ debeCrearContrasena: true }));
    m.firebase.actualizarPassword.mockRejectedValue(new Error('weak-password'));

    await expect(
      m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).rejects.toThrow('weak-password');

    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('si no puede sacar las sesiones, la contraseña igual quedó cambiada', async () => {
    const m = montar(cuenta());
    m.firebase.revocarSesiones.mockRejectedValue(new Error('red'));

    await expect(
      m.servicio.crear(usuario(), 'Mi-Clave-Nueva-1'),
    ).resolves.toBeUndefined();

    expect(m.auditoria.registrar).toHaveBeenCalledTimes(1);
  });
});
