import { FUNCIONES_POR_PLAN, PLANES, planEfectivo } from './planes';

describe('planEfectivo', () => {
  it('un plan guardado válido se respeta', () => {
    expect(planEfectivo({ plan: 'A1' })).toBe('A1');
  });

  it('el plan guardado gana sobre modulosContratados', () => {
    expect(
      planEfectivo({ plan: 'A1', modulosContratados: ['administracion'] }),
    ).toBe('A1');
  });

  it('sin plan, solo finanzas deriva a A2', () => {
    expect(planEfectivo({ modulosContratados: ['finanzas'] })).toBe('A2');
  });

  it('sin plan, solo administración deriva a W1', () => {
    expect(planEfectivo({ modulosContratados: ['administracion'] })).toBe('W1');
  });

  it('sin plan, ambos módulos derivan a A3', () => {
    expect(
      planEfectivo({ modulosContratados: ['administracion', 'finanzas'] }),
    ).toBe('A3');
  });

  it('sin datos, vacío o nulo cae a A2', () => {
    expect(planEfectivo({})).toBe('A2');
    expect(planEfectivo(null)).toBe('A2');
    expect(planEfectivo({ modulosContratados: [] })).toBe('A2');
  });

  it('un plan basura cae en la derivación heredada', () => {
    expect(
      planEfectivo({ plan: 'Z9', modulosContratados: ['administracion'] }),
    ).toBe('W1');
  });
});

describe('FUNCIONES_POR_PLAN', () => {
  it('coincide con la tabla comercial, clave por clave', () => {
    expect(PLANES).toEqual(['W0', 'W1', 'A1', 'A2', 'A3']);
    expect(FUNCIONES_POR_PLAN).toEqual({
      W0: ['administracion'],
      W1: ['administracion', 'envio-pdf'],
      A1: ['finanzas'],
      A2: ['finanzas', 'envio-correo'],
      A3: ['administracion', 'envio-pdf', 'finanzas', 'envio-correo'],
    });
  });
});
