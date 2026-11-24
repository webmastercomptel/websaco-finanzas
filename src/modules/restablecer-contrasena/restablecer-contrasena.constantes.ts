// src/modules/restablecer-contrasena/restablecer-contrasena.constantes.ts
import { createHash } from 'node:crypto';
import { segmentoIp } from '../../common/publico/segmento-ip';

/** How long a «create a new password» link works from the moment it is minted. */
export const VIGENCIA_REINICIO_MS = 60 * 60 * 1000;

/**
 * The request route answers at EXACTLY this long after it began, whatever the
 * address is: the work runs in the background and the 202 leaves on the clock,
 * so neither a slow provider nor a known address can be measured.
 */
export const PISO_SOLICITUD_MS = 1500;

/** A confirm refusal never answers before this long, so timing does not tell the stage. */
export const PISO_CONFIRMACION_MS = 300;

/** A well-formed token: 32 random bytes in lowercase hex. */
export const FORMATO_TOKEN_REINICIO = /^[0-9a-f]{64}$/;

/** The one body of every request answer. */
export const MENSAJE_SOLICITUD =
  'Si tu correo está registrado, te enviamos un enlace para crear una contraseña nueva.';

/** The one message of every confirm refusal. */
export const MENSAJE_ENLACE_INVALIDO = 'El enlace no es válido o venció';

export const MENSAJE_DEMASIADOS_INTENTOS =
  'Demasiados intentos. Espera un minuto e inténtalo de nuevo.';

/**
 * Rate limits, all through \`LimiteIntentosService\` (fixed window, Redis, fails
 * closed). No global bucket: one counting every request would let anyone lock
 * everybody out. Keys carry an IP segment or a hash, never an address or a token.
 */
export const LIMITES_REINICIO = {
  /** Per client IP on the request route; over it the route answers 429. */
  solicitudPorIp: { limite: 10, ventanaMs: 60_000 },
  /**
   * Per (address, client source), counted BEFORE any lookup so known and unknown
   * addresses cost the same. One source can trigger at most 20 e-mails a day for
   * an address, well below the per-address cap, so it cannot exhaust that cap.
   */
  correoOrigenCorta: { limite: 3, ventanaMs: 15 * 60 * 1000 },
  correoOrigenLarga: { limite: 20, ventanaMs: 24 * 60 * 60 * 1000 },
  /** Per account, taken only AFTER the address proved eligible: all sources together. */
  cuentaCorta: { limite: 5, ventanaMs: 15 * 60 * 1000 },
  cuentaLarga: { limite: 20, ventanaMs: 24 * 60 * 60 * 1000 },
  /** Per client IP on the confirm route. */
  confirmarPorIp: { limite: 20, ventanaMs: 60_000 },
  /** Per token (by its hash) on the confirm route. */
  confirmarPorToken: { limite: 5, ventanaMs: 60_000 },
} as const;

const digestoOrigen = (clave: string, ip: string | undefined): string =>
  createHash('sha256')
    .update(`${clave}|${segmentoIp(ip)}`)
    .digest('hex');

export const clavesLimite = {
  solicitudIp: (ip: string | undefined): string =>
    `limite:reinicio-solicitar:ip:${segmentoIp(ip)}`,
  correoOrigenCorta: (clave: string, ip: string | undefined): string =>
    `limite:reinicio-correo-origen:15m:${digestoOrigen(clave, ip)}`,
  correoOrigenLarga: (clave: string, ip: string | undefined): string =>
    `limite:reinicio-correo-origen:24h:${digestoOrigen(clave, ip)}`,
  cuentaCorta: (accountId: string): string =>
    `limite:reinicio-cuenta:15m:${accountId}`,
  cuentaLarga: (accountId: string): string =>
    `limite:reinicio-cuenta:24h:${accountId}`,
  confirmarIp: (ip: string | undefined): string =>
    `limite:reinicio-confirmar:ip:${segmentoIp(ip)}`,
  confirmarToken: (hashDelToken: string): string =>
    `limite:reinicio-confirmar:token:${hashDelToken}`,
};
