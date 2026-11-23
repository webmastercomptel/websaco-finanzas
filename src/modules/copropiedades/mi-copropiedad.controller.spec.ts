/* eslint-disable @typescript-eslint/unbound-method -- reading decorator metadata off prototype methods, never calling them unbound */
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MiCopropiedadController } from './mi-copropiedad.controller';
import { PoliciesGuard } from '../casl/policies.guard';
import { CaslAbilityFactory } from '../casl/casl-ability.factory';
import { MODULO_KEY } from '../casl/check-ability.decorator';
import type { IRequestUser } from '../../common/interfaces/request-user.interface';

const proto = MiCopropiedadController.prototype;
const guard = new PoliciesGuard(new Reflector(), new CaslAbilityFactory());

const ctx = (handler: unknown, user: Partial<IRequestUser>) =>
  ({
    getHandler: () => handler,
    getClass: () => MiCopropiedadController,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { uid: 'u1', email: 'a@b.co', copropiedadId: 'cop-1', ...user },
      }),
    }),
  }) as never;

describe('GET /mi-copropiedad (Datos): licencia y permiso', () => {
  it('un usuario W0 (solo administración) con config.ver pasa', () => {
    expect(
      guard.canActivate(
        ctx(proto.findOne, {
          modulos: ['administracion'],
          permissions: ['config.ver'],
        }),
      ),
    ).toBe(true);
  });

  it('un usuario de Finanzas con una llave de configuración de Finanzas pasa', () => {
    expect(
      guard.canActivate(
        ctx(proto.findOne, {
          modulos: ['finanzas'],
          permissions: ['cuentas-contables.ver'],
        }),
      ),
    ).toBe(true);
  });

  it('un usuario W0 con solo pqr.ver recibe 403', () => {
    expect(() =>
      guard.canActivate(
        ctx(proto.findOne, {
          modulos: ['administracion'],
          permissions: ['pqr.ver'],
        }),
      ),
    ).toThrow(new ForbiddenException('No tenés permiso para esta acción'));
  });

  it('un residente sin llaves recibe 403', () => {
    expect(() =>
      guard.canActivate(
        ctx(proto.findOne, {
          modulos: ['administracion'],
          esResidente: true,
          permissions: [],
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('un administrador de plataforma pasa', () => {
    expect(
      guard.canActivate(
        ctx(proto.findOne, {
          modulos: ['administracion'],
          isPlatformAdmin: true,
        }),
      ),
    ).toBe(true);
  });

  it('sin ninguno de los dos módulos contratados recibe 403 aunque tenga la llave', () => {
    expect(() =>
      guard.canActivate(
        ctx(proto.findOne, { modulos: [], permissions: ['config.ver'] }),
      ),
    ).toThrow('Tu copropiedad no tiene contratado este módulo');
  });

  it('el handler devuelve el registro de la copropiedad activa', async () => {
    const copropiedades = {
      findOne: jest.fn(() => Promise.resolve({ id: 'cop-1' })),
    };
    const tenant = {
      resolveCoPropertyId: jest.fn(() => ({ toString: () => 'cop-1' })),
    };
    const controller = new MiCopropiedadController(
      copropiedades as never,
      tenant as never,
    );
    await expect(controller.findOne()).resolves.toEqual({ id: 'cop-1' });
    expect(copropiedades.findOne).toHaveBeenCalledWith('cop-1');
  });
});

describe('MiCopropiedadController: hermanas y copiar-configuracion', () => {
  it('siguen exigiendo finanzas', () => {
    expect(Reflect.getMetadata(MODULO_KEY, proto.listarHermanas)).toBe(
      'finanzas',
    );
    expect(Reflect.getMetadata(MODULO_KEY, proto.copiarConfiguracion)).toBe(
      'finanzas',
    );
  });

  it('un usuario W0 con config.ver no las usa', () => {
    const user = {
      modulos: ['administracion'],
      permissions: ['config.ver'],
    } as never;
    expect(() => guard.canActivate(ctx(proto.listarHermanas, user))).toThrow(
      'Tu copropiedad no tiene contratado este módulo',
    );
  });
});
