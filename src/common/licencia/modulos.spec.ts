import { modulosEfectivos } from './modulos';

describe('modulosEfectivos', () => {
  it('una copropiedad sin el campo recibe las funciones del plan A2', () => {
    expect(modulosEfectivos({})).toEqual(['finanzas', 'envio-correo']);
    expect(modulosEfectivos(null)).toEqual(['finanzas', 'envio-correo']);
  });

  it('una lista vacía recibe las funciones del plan A2', () => {
    expect(modulosEfectivos({ modulosContratados: [] })).toEqual([
      'finanzas',
      'envio-correo',
    ]);
  });

  it('solo administración heredada recibe las funciones de W1', () => {
    expect(
      modulosEfectivos({ modulosContratados: ['administracion'] }),
    ).toEqual(['administracion', 'envio-pdf']);
  });

  it('ambos módulos heredados reciben las funciones de A3', () => {
    expect(
      modulosEfectivos({ modulosContratados: ['finanzas', 'administracion'] }),
    ).toEqual(['administracion', 'envio-pdf', 'finanzas', 'envio-correo']);
  });

  it('un plan guardado define las funciones', () => {
    expect(modulosEfectivos({ plan: 'W0' })).toEqual(['administracion']);
  });

  it('valores desconocidos reciben las funciones del plan A2', () => {
    expect(modulosEfectivos({ modulosContratados: ['nomina'] })).toEqual([
      'finanzas',
      'envio-correo',
    ]);
  });

  it('devuelve una copia: mutarla no altera la tabla', () => {
    modulosEfectivos({ plan: 'A1' }).push('administracion');
    expect(modulosEfectivos({ plan: 'A1' })).toEqual(['finanzas']);
  });
});
