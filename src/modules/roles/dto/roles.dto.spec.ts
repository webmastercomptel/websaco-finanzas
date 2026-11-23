import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ActualizarRolDto, CrearRolDto } from './guardar-rol.dto';

/** Same options as the global ValidationPipe in main.ts. */
const errores = async <T extends object>(
  clase: new () => T,
  plano: Record<string, unknown>,
) =>
  (
    await validate(plainToInstance(clase, plano), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

describe.each([
  ['CrearRolDto', CrearRolDto, { nombre: 'Contador' }],
  ['ActualizarRolDto', ActualizarRolDto, {}],
] as const)('%s — un cargo es solo un nombre', (_nombre, clase, base) => {
  it('acepta nombre, descripción y color', async () => {
    expect(
      await errores(clase, {
        ...base,
        nombre: 'Contador',
        descripcion: 'Lleva la contabilidad',
        color: '#64748b',
      }),
    ).toEqual([]);
  });

  it('rechaza `permisos`: un cargo no da ninguna llave', async () => {
    expect(await errores(clase, { ...base, permisos: [] })).toContain(
      'permisos',
    );
    expect(
      await errores(clase, { ...base, permisos: ['tareas.ver'] }),
    ).toContain('permisos');
  });

  it('rechaza `esPredeterminado`: ya no se marca ningún cargo al crear a alguien', async () => {
    expect(await errores(clase, { ...base, esPredeterminado: true })).toContain(
      'esPredeterminado',
    );
  });

  it('el nombre mide como mucho 80 caracteres y no puede ir vacío', async () => {
    expect(await errores(clase, { ...base, nombre: 'a'.repeat(80) })).toEqual(
      [],
    );
    expect(await errores(clase, { ...base, nombre: 'a'.repeat(81) })).toContain(
      'nombre',
    );
    expect(await errores(clase, { ...base, nombre: '' })).toContain('nombre');
  });

  it('el color debe ser un hexadecimal de seis dígitos', async () => {
    expect(await errores(clase, { ...base, color: 'rojo' })).toContain('color');
  });
});

describe('CrearRolDto — el nombre es obligatorio', () => {
  it('sin nombre no valida', async () => {
    expect(await errores(CrearRolDto, {})).toContain('nombre');
  });
});
