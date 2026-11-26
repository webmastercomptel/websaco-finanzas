import { Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { InvitacionAccesoService } from './invitacion-acceso.service';

const solicitud = {
  accountId: new Types.ObjectId().toString(),
  email: 'ana@correo.co',
  nombre: 'Ana',
  copropiedadId: new Types.ObjectId(),
  tipo: 'residente' as const,
  cuentaExistente: false,
  destino: '/portal',
};

function montar(
  over: {
    configurado?: boolean;
    enlace?: string | null;
    enviado?: boolean;
  } = {},
) {
  const correo = {
    estaConfigurado: jest.fn(() => over.configurado ?? true),
    enviar: jest.fn().mockResolvedValue(over.enviado ?? true),
  };
  const enlaces = {
    construir: jest
      .fn()
      .mockResolvedValue(
        over.enlace === undefined ? 'https://x/e' : over.enlace,
      ),
  };
  const copropiedades = {
    findById: jest.fn(() => ({
      select: () => ({
        lean: () => ({ exec: () => Promise.resolve({ nombre: 'Edificio' }) }),
      }),
    })),
  };
  return {
    correo,
    enlaces,
    servicio: new InvitacionAccesoService(
      correo as never,
      enlaces as never,
      copropiedades as never,
      {
        crear: jest.fn().mockResolvedValue({ token: 'f'.repeat(64) }),
        confirmarEnvio: jest.fn(),
        anular: jest.fn(),
      } as never,
      { get: () => 'https://app.test' } as never,
    ),
  };
}

describe('InvitacionAccesoService', () => {
  it('envía con botón cuando hay enlace', async () => {
    const m = montar();
    expect(await m.servicio.enviar(solicitud)).toEqual({
      invitacionEnviada: true,
      enlaceIncluido: true,
      enlaceContrasenaIncluido: false,
    });
    expect(m.enlaces.construir).toHaveBeenCalledWith(
      solicitud.accountId,
      solicitud.copropiedadId.toString(),
      '/portal',
    );
  });

  it('sin enlace envía igual pero declara enlaceIncluido false', async () => {
    const m = montar({ enlace: null });
    expect(await m.servicio.enviar(solicitud)).toEqual({
      invitacionEnviada: true,
      enlaceIncluido: false,
      enlaceContrasenaIncluido: false,
    });
  });

  it('sin correo configurado no emite enlace ni envía', async () => {
    const m = montar({ configurado: false });
    expect(await m.servicio.enviar(solicitud)).toEqual({
      invitacionEnviada: false,
      enlaceIncluido: false,
      enlaceContrasenaIncluido: false,
    });
    expect(m.enlaces.construir).not.toHaveBeenCalled();
    expect(m.correo.enviar).not.toHaveBeenCalled();
  });

  it('si el proveedor rechaza el envío lo informa sin lanzar', async () => {
    const m = montar({ enviado: false });
    expect(await m.servicio.enviar(solicitud)).toEqual({
      invitacionEnviada: false,
      enlaceIncluido: false,
      enlaceContrasenaIncluido: false,
    });
  });

  it('nunca lanza aunque falle la preparación', async () => {
    const m = montar();
    m.enlaces.construir.mockRejectedValueOnce(new Error('boom'));
    expect(await m.servicio.enviar(solicitud)).toEqual({
      invitacionEnviada: false,
      enlaceIncluido: false,
      enlaceContrasenaIncluido: false,
    });
  });

  it('SEC: auth path logs carry no address', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      const m = montar();
      m.enlaces.construir.mockRejectedValueOnce(new Error('boom'));

      await m.servicio.enviar(solicitud);

      expect(error).toHaveBeenCalledTimes(1);
      const mensaje = String((error.mock.calls as unknown[][])[0][0]);
      expect(mensaje).not.toContain(solicitud.email);
      expect(mensaje).toContain(solicitud.accountId);
    } finally {
      error.mockRestore();
    }
  });
});

describe('InvitacionAccesoService — residente sin contraseña que no recibe enlace', () => {
  it('trae el botón «Crear mi contraseña» y confirma el enlace tras enviar', async () => {
    const m = montar({ enlace: null });
    const r = await m.servicio.enviar({
      accountId: '64b000000000000000000001',
      email: 'laura@correo.co',
      nombre: 'Laura',
      copropiedadId: new Types.ObjectId(),
      tipo: 'personal',
      cuentaExistente: true,
      destino: '/',
      firebaseUid: `rc1_${'a'.repeat(64)}`,
    });
    expect(r.invitacionEnviada).toBe(true);
    expect(r.enlaceContrasenaIncluido).toBe(true);
    expect(r.enlaceIncluido).toBe(false);
    const llamada = (m.correo.enviar.mock.calls as unknown[][])[0][0] as {
      html: string;
    };
    expect(llamada.html).toContain('Crear mi contraseña');
    expect(llamada.html).toContain('https://app.test/restablecer#');
  });

  it('una cuenta con contraseña sin enlace no recibe ese botón', async () => {
    const m = montar({ enlace: null });
    await m.servicio.enviar({
      accountId: '64b000000000000000000001',
      email: 'laura@correo.co',
      nombre: 'Laura',
      copropiedadId: new Types.ObjectId(),
      tipo: 'personal',
      cuentaExistente: true,
      destino: '/',
      firebaseUid: 'uid-real',
    });
    const llamada = (m.correo.enviar.mock.calls as unknown[][])[0][0] as {
      html: string;
    };
    expect(llamada.html).not.toContain('Crear mi contraseña');
  });
});
