/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the assertions read the untyped payloads recorded by the jest mocks */
import { Types } from 'mongoose';
import { RestablecerContrasenaService } from './restablecer-contrasena.service';
import { CorreoEnUsoError } from '../../common/firebase/firebase-usuarios.service';

const ID = new Types.ObjectId();
const cuenta = (over: Record<string, unknown> = {}) => ({
  _id: ID,
  email: 'ana@correo.co',
  nombreCompleto: 'Ana Pérez',
  firebaseUid: 'uid-real',
  estado: 'active',
  ...over,
});

const montar = (
  opciones: {
    cuenta?: Record<string, unknown> | null;
    permitir?: boolean;
    correoConfigurado?: boolean;
    enviado?: boolean;
    consumido?: { id: Types.ObjectId; accountId: Types.ObjectId } | null;
    frontendUrl?: string;
  } = {},
) => {
  const encontrada = 'cuenta' in opciones ? opciones.cuenta : cuenta();
  const cuentas = {
    findOne: jest.fn().mockReturnValue({
      lean: () => ({ exec: jest.fn().mockResolvedValue(encontrada) }),
    }),
    updateOne: jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
  };
  const emitido = {
    id: new Types.ObjectId(),
    accountId: ID,
    token: 'c'.repeat(64),
    expiraEn: new Date(),
  };
  const tokens = {
    crear: jest.fn().mockResolvedValue(emitido),
    confirmarEnvio: jest.fn().mockResolvedValue(undefined),
    anular: jest.fn().mockResolvedValue(undefined),
    consumir: jest
      .fn()
      .mockResolvedValue(
        'consumido' in opciones
          ? opciones.consumido
          : { id: new Types.ObjectId(), accountId: ID },
      ),
    reabrir: jest.fn().mockResolvedValue(undefined),
    cerrarDeCuenta: jest.fn().mockResolvedValue(undefined),
  };
  const correo = {
    estaConfigurado: jest
      .fn()
      .mockReturnValue(opciones.correoConfigurado ?? true),
    enviar: jest.fn().mockResolvedValue(opciones.enviado ?? true),
  };
  const config = {
    get: jest
      .fn()
      .mockReturnValue(opciones.frontendUrl ?? 'https://app.ejemplo.co'),
  };
  const limite = {
    permitir: jest.fn().mockResolvedValue(opciones.permitir ?? true),
  };
  const firebase = {
    actualizarPassword: jest.fn().mockResolvedValue(undefined),
    adjuntarCorreoYPassword: jest.fn().mockResolvedValue(undefined),
    revocarSesiones: jest.fn().mockResolvedValue(undefined),
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const servicio = new RestablecerContrasenaService(
    cuentas as never,
    tokens as never,
    correo as never,
    config as never,
    limite as never,
    firebase as never,
    auditoria as never,
  );
  return {
    servicio,
    cuentas,
    tokens,
    correo,
    limite,
    firebase,
    auditoria,
    emitido,
  };
};

describe('RestablecerContrasenaService.solicitar', () => {
  it('a una cuenta activa con identidad real le manda el enlace por NUESTRO correo y cierra los anteriores', async () => {
    const m = montar();

    await m.servicio.solicitar('  Ana@Correo.co ', '1.2.3.4');

    expect(m.cuentas.findOne).toHaveBeenCalledWith({ email: 'ana@correo.co' });
    expect(m.tokens.crear).toHaveBeenCalledWith(ID);
    expect(m.correo.enviar).toHaveBeenCalledWith(
      expect.objectContaining({
        para: 'ana@correo.co',
        asunto: 'Crea una contraseña nueva en WebSaco',
        sinRegistrarDestinatario: true,
      }),
    );
    const { html } = m.correo.enviar.mock.calls[0][0];
    expect(html).toContain(
      `https://app.ejemplo.co/restablecer#${m.emitido.token}`,
    );
    expect(m.tokens.confirmarEnvio).toHaveBeenCalledWith(m.emitido);
    expect(m.tokens.anular).not.toHaveBeenCalled();
  });

  it.each([
    ['una dirección desconocida', null],
    ['una cuenta inactiva', cuenta({ estado: 'inactive' })],
    [
      'una identidad sin reclamar (pendiente:)',
      cuenta({ firebaseUid: 'pendiente:ana@correo.co' }),
    ],
  ])('SEC: %s no recibe nada y nada se crea', async (_nombre, encontrada) => {
    const m = montar({ cuenta: encontrada });

    await m.servicio.solicitar('ana@correo.co');

    expect(m.tokens.crear).not.toHaveBeenCalled();
    expect(m.correo.enviar).not.toHaveBeenCalled();
  });

  it('una cadena que no es un correo no cuenta cupos ni consulta nada', async () => {
    const m = montar();

    await m.servicio.solicitar('no es un correo');

    expect(m.limite.permitir).not.toHaveBeenCalled();
    expect(m.cuentas.findOne).not.toHaveBeenCalled();
  });

  it('los cupos por (correo, origen) se cuentan ANTES de buscar: conocido o no, cuesta lo mismo', async () => {
    const m = montar({ cuenta: null });

    await m.servicio.solicitar('nadie@correo.co', '1.2.3.4');

    expect(m.limite.permitir).toHaveBeenCalledTimes(2);
    expect(m.limite.permitir.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringContaining('limite:reinicio-correo-origen:15m:'),
      expect.stringContaining('limite:reinicio-correo-origen:24h:'),
    ]);
  });

  it('sin cupo no manda nada, aunque la cuenta exista', async () => {
    const m = montar({ permitir: false });

    await m.servicio.solicitar('ana@correo.co');

    expect(m.cuentas.findOne).not.toHaveBeenCalled();
    expect(m.correo.enviar).not.toHaveBeenCalled();
  });

  it('el cupo por cuenta solo se toma si la cuenta es elegible', async () => {
    const m = montar({ cuenta: null });
    await m.servicio.solicitar('ana@correo.co');
    expect(
      m.limite.permitir.mock.calls.some((c) =>
        String(c[0]).includes('reinicio-cuenta'),
      ),
    ).toBe(false);

    const m2 = montar();
    await m2.servicio.solicitar('ana@correo.co');
    expect(
      m2.limite.permitir.mock.calls.some((c) =>
        String(c[0]).includes('reinicio-cuenta'),
      ),
    ).toBe(true);
  });

  it('si el proveedor de correo no lo acepta, anula el enlace nuevo y no toca los viejos', async () => {
    const m = montar({ enviado: false });

    await m.servicio.solicitar('ana@correo.co');

    expect(m.tokens.anular).toHaveBeenCalledWith(m.emitido);
    expect(m.tokens.confirmarEnvio).not.toHaveBeenCalled();
  });

  it('si enviar LANZA, el enlace nuevo queda anulado y el error no sale', async () => {
    const m = montar();
    m.correo.enviar.mockRejectedValue(new Error('boom'));

    await expect(
      m.servicio.solicitar('ana@correo.co'),
    ).resolves.toBeUndefined();

    expect(m.tokens.anular).toHaveBeenCalledWith(m.emitido);
  });

  it('sin correo configurado o con FRONTEND_URL inválida no emite ningún enlace', async () => {
    const sinCorreo = montar({ correoConfigurado: false });
    await sinCorreo.servicio.solicitar('ana@correo.co');
    expect(sinCorreo.tokens.crear).not.toHaveBeenCalled();

    const sinUrl = montar({ frontendUrl: 'esto no es una url' });
    await sinUrl.servicio.solicitar('ana@correo.co');
    expect(sinUrl.tokens.crear).not.toHaveBeenCalled();
  });

  it('un fallo de la base no sale como error', async () => {
    const m = montar();
    m.cuentas.findOne.mockImplementation(() => {
      throw new Error('mongo caído');
    });

    await expect(
      m.servicio.solicitar('ana@correo.co'),
    ).resolves.toBeUndefined();
  });
});

describe('RestablecerContrasenaService.confirmar', () => {
  const TOKEN = 'd'.repeat(64);

  it('cambia la contraseña en el proveedor, limpia la marca, cierra los demás enlaces, saca las sesiones y audita', async () => {
    const m = montar();

    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      true,
    );

    expect(m.firebase.actualizarPassword).toHaveBeenCalledWith(
      'uid-real',
      'Clave-Nueva-1',
    );
    expect(m.cuentas.updateOne).toHaveBeenCalledWith(
      { _id: ID },
      { $set: { debeCrearContrasena: false } },
    );
    expect(m.tokens.cerrarDeCuenta).toHaveBeenCalledWith(ID);
    expect(m.firebase.revocarSesiones).toHaveBeenCalledWith('uid-real');
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'actualizar', entidadTipo: 'usuario' }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(
      'Clave-Nueva-1',
    );
  });

  it('un enlace que no se puede gastar es false y no toca el proveedor', async () => {
    const m = montar({ consumido: null });

    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      false,
    );

    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
  });

  it('si la cuenta ya no es elegible (inactiva) es false y no cambia nada', async () => {
    const m = montar({ cuenta: cuenta({ estado: 'inactive' }) });

    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      false,
    );

    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
  });

  it('si el proveedor rechaza la contraseña, devuelve el enlace para reintentar y no limpia la marca', async () => {
    const m = montar();
    m.firebase.actualizarPassword.mockRejectedValue(new Error('weak-password'));

    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      false,
    );

    expect(m.tokens.reabrir).toHaveBeenCalledTimes(1);
    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('si no puede sacar las sesiones, la contraseña igual quedó cambiada', async () => {
    const m = montar();
    m.firebase.revocarSesiones.mockRejectedValue(new Error('red'));

    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      true,
    );
  });
});

describe('RestablecerContrasenaService — residente que entró por enlace (rc1_)', () => {
  const RC1 = `rc1_${'a'.repeat(64)}`;
  const TOKEN = 'e'.repeat(64);

  it('recibe el enlace para CREAR su contraseña', async () => {
    const m = montar({ cuenta: cuenta({ firebaseUid: RC1 }) });
    await m.servicio.solicitar('ana@correo.co');
    expect(m.tokens.crear).toHaveBeenCalled();
    expect(m.correo.enviar).toHaveBeenCalledTimes(1);
  });

  it('al confirmar, su identidad recibe el correo verificado y la contraseña, no un cambio', async () => {
    const m = montar({ cuenta: cuenta({ firebaseUid: RC1 }) });
    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      true,
    );
    expect(m.firebase.adjuntarCorreoYPassword).toHaveBeenCalledWith(
      RC1,
      expect.any(String),
      'Clave-Nueva-1',
    );
    expect(m.firebase.actualizarPassword).not.toHaveBeenCalled();
  });

  it('si otra identidad ya usa el correo, no escribe nada y el enlace queda gastado', async () => {
    const m = montar({ cuenta: cuenta({ firebaseUid: RC1 }) });
    m.firebase.adjuntarCorreoYPassword.mockRejectedValue(
      new CorreoEnUsoError(),
    );
    await expect(m.servicio.confirmar(TOKEN, 'Clave-Nueva-1')).resolves.toBe(
      false,
    );
    expect(m.tokens.reabrir).not.toHaveBeenCalled();
    expect(m.cuentas.updateOne).not.toHaveBeenCalled();
  });
});
