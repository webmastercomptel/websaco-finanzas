// src/common/licencia/planes.ts
import type { ModuloProducto } from './modulos';

/** Commercial plans a coproperty can be sold. */
export const PLANES = ['W0', 'W1', 'A1', 'A2', 'A3'] as const;
export type PlanComercial = (typeof PLANES)[number];

/**
 * The licence functions each plan grants. One table, so the commercial
 * offering is decided in a single place and every guard derives from it.
 * Order is part of the contract (tests and API consumers compare it).
 */
export const FUNCIONES_POR_PLAN: Readonly<
  Record<PlanComercial, readonly ModuloProducto[]>
> = {
  W0: ['administracion'],
  W1: ['administracion', 'envio-pdf'],
  A1: ['finanzas'],
  A2: ['finanzas', 'envio-correo'],
  A3: ['administracion', 'envio-pdf', 'finanzas', 'envio-correo'],
};

/**
 * The plan of a coproperty. A stored valid `plan` wins; otherwise it is
 * derived from the legacy `modulosContratados` so documents created before
 * plans existed keep what they had: only finanzas -> A2, only administración
 * -> W1, both -> A3, nothing or unknown -> A2 (Finanzas was the original
 * product). A garbage stored plan is ignored, never trusted, so it cannot
 * open anything that does not correspond.
 */
export function planEfectivo(
  doc: {
    plan?: string | null;
    modulosContratados?: readonly string[] | null;
  } | null,
): PlanComercial {
  const guardado = doc?.plan;
  if (guardado && (PLANES as readonly string[]).includes(guardado)) {
    return guardado as PlanComercial;
  }
  const modulos = doc?.modulosContratados ?? [];
  const finanzas = modulos.includes('finanzas');
  const administracion = modulos.includes('administracion');
  if (finanzas && administracion) return 'A3';
  if (administracion) return 'W1';
  return 'A2';
}
