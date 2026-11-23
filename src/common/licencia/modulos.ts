// src/common/licencia/modulos.ts
import { FUNCIONES_POR_PLAN, planEfectivo } from './planes';

/** Licence functions a coproperty can hold (derived from its plan). */
export const MODULOS_PRODUCTO = [
  'finanzas',
  'administracion',
  'envio-pdf',
  'envio-correo',
] as const;
export type ModuloProducto = (typeof MODULOS_PRODUCTO)[number];

/**
 * The licence functions a coproperty has, derived from its commercial plan
 * (`planEfectivo`: the stored plan, or the legacy `modulosContratados`
 * mapped to the plan it implies).
 *
 * This is the commercial entitlement, not the security boundary: permissions
 * still decide what a person may do inside a contracted function.
 */
export function modulosEfectivos(
  copropiedad: {
    plan?: string | null;
    modulosContratados?: readonly string[] | null;
  } | null,
): ModuloProducto[] {
  return [...FUNCIONES_POR_PLAN[planEfectivo(copropiedad)]];
}
