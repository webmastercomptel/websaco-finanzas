import type { Model } from 'mongoose';
import type { Rol } from '../../database/schemas/administracion/rol.schema';
import { CargosSinLlavesHealthIndicator } from './cargos-sin-llaves.health';

function indicador(exec: jest.Mock) {
  const lean = jest.fn().mockReturnValue({ exec });
  const maxTimeMS = jest.fn().mockReturnValue({ lean });
  const findOne = jest.fn().mockReturnValue({ maxTimeMS });
  const modelo = { findOne } as unknown as Model<Rol>;
  return {
    indicador: new CargosSinLlavesHealthIndicator(modelo),
    findOne,
    maxTimeMS,
  };
}

describe('CargosSinLlavesHealthIndicator', () => {
  it('con un rol que aún lleva permisos sigue up y deja la nota pendiente con el comando', async () => {
    const {
      indicador: i,
      findOne,
      maxTimeMS,
    } = indicador(jest.fn().mockResolvedValue({ _id: 'x' }));

    await expect(i.check('cargos-sin-llaves')).resolves.toEqual({
      'cargos-sin-llaves': {
        status: 'up',
        pendiente:
          'Hay roles que todavía llevan permisos: ejecuta npm run convertir:roles-en-cargos -- --env=<ambiente> --aplicar',
      },
    });
    expect(findOne).toHaveBeenCalledWith(
      { 'permisos.0': { $exists: true } },
      { _id: 1 },
    );
    expect(maxTimeMS).toHaveBeenCalledWith(2000);
  });

  it('está up sin nota cuando todos los roles ya son cargos sin permisos', async () => {
    const { indicador: i } = indicador(jest.fn().mockResolvedValue(null));

    await expect(i.check('cargos-sin-llaves')).resolves.toEqual({
      'cargos-sin-llaves': { status: 'up' },
    });
  });

  it('un error de Mongo o un timeout no escapa: up con omitido, sin eco del error', async () => {
    const { indicador: i } = indicador(
      jest.fn().mockRejectedValue(new Error('secreto mongodb://u:p@host')),
    );

    const resultado = await i.check('cargos-sin-llaves');

    expect(resultado).toEqual({
      'cargos-sin-llaves': {
        status: 'up',
        omitido: 'No se pudo comprobar los permisos de los roles.',
      },
    });
    expect(JSON.stringify(resultado)).not.toContain('secreto');
  });
});
