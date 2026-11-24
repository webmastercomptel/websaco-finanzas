// src/common/interfaces/request-user.interface.ts
import type { ModuloProducto } from '../licencia/modulos';

/**
 * The authenticated caller, attached to the request by the auth guard and read
 * by PoliciesGuard and the services. The guard that populates it does not exist
 * yet — this interface is the contract it will have to satisfy, and what the
 * authorization layer is already written against.
 *
 * Note that authorization in Finanzas is entirely its own: the permission keys
 * below are financial ("facturas.anular"), resolved from this system's roles.
 * Membership in a coproperty is a separate question, answered by the system
 * that owns the catalog.
 */
export interface IRequestUser {
  /** Identity-provider uid. */
  uid: string;
  email: string;
  /** Mongo `_id` of the local Account (undefined when not provisioned yet). */
  accountId?: string;
  /** Display name, used to stamp authorship on financial documents. */
  nombre?: string;
  /**
   * The Account's address proof (`Account.correoProbadoClave`), carried so the
   * per-request resident derivation (`AccesoService`) needs no re-read of the
   * Account. Never exposed in an API response.
   */
  correoProbadoClave?: string | null;
  /** `Account.debeCrearContrasena`: only surfaced by `/auth/me`. */
  debeCrearContrasena?: boolean;
  /**
   * When this sign-in happened (`auth_time` of the verified ID token, seconds since
   * the epoch). A password change asks for a RECENT one instead of the current
   * password (`ContrasenaService`). Absent reads as «not recent».
   */
  autenticadoEn?: number;
  /** Platform root: bypasses ability checks entirely. */
  isPlatformAdmin?: boolean;
  /** The active coproperty for this request (from X-CoProperty-Id). */
  copropiedadId?: string;
  /**
   * Product modules the active coproperty has contracted. Undefined when no
   * coproperty is active, which denies every route that declares a module.
   */
  modulos?: ModuloProducto[];
  /** True when the account holds a unit in the active coproperty (portal access). */
  esResidente?: boolean;
  /** Role ids backing the permissions below. */
  roleIds?: string[];
  /** Union of permission keys (`modulo.accion`) across the caller's roles. */
  permissions?: string[];
}
