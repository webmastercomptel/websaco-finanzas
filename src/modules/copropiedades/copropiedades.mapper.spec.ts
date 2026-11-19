import type { CopropiedadDocument } from '../../database/schemas/copropiedades/copropiedad.schema';
import { toCopropiedad } from './copropiedades.mapper';

const documento = (over: Record<string, unknown> = {}) =>
  ({
    _id: { toString: () => 'cop-1' },
    codigo: '0001',
    nombre: 'Terrazas de Granada',
    nit: null,
    digitoVerificacion: null,
    direccion: null,
    ciudad: null,
    telefono: null,
    email: null,
    mostrarLogo: true,
    entidadId: null,
    nombreAdministrador: null,
    estado: 'active',
    usaGestionEdificios: false,
    cuentaContableCartera: null,
    cuentaAnticipos: null,
    cuentaDevoluciones: null,
    cuentaNotasDebito: null,
    ...over,
  }) as unknown as CopropiedadDocument;

describe('toCopropiedad — websaco3CopropiedadId', () => {
  it('expone el id guardado', () => {
    const doc = documento({
      usaGestionEdificios: true,
      websaco3CopropiedadId: '64b7f0c2a1d4e5f6a7b8c9d0',
    });

    expect(toCopropiedad(doc).websaco3CopropiedadId).toBe(
      '64b7f0c2a1d4e5f6a7b8c9d0',
    );
  });

  it('un documento legacy sin el campo se mapea a null', () => {
    // La clave ni siquiera existe en el documento (anterior a este campo).
    expect(toCopropiedad(documento()).websaco3CopropiedadId).toBeNull();
  });
});

describe('toCopropiedad — plan y modulosContratados', () => {
  it('expone el plan guardado y sus funciones derivadas', () => {
    const contrato = toCopropiedad(documento({ plan: 'W1' }));

    expect(contrato.plan).toBe('W1');
    expect(contrato.modulosContratados).toEqual([
      'administracion',
      'envio-pdf',
    ]);
  });

  it('un documento legacy sin campos se lee como el plan A2', () => {
    // Misma regla que el acceso: lo que la pantalla muestra es lo que el
    // servidor aplica.
    const contrato = toCopropiedad(documento());

    expect(contrato.plan).toBe('A2');
    expect(contrato.modulosContratados).toEqual(['finanzas', 'envio-correo']);
  });
});
