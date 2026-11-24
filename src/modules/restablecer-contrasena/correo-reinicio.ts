// src/modules/restablecer-contrasena/correo-reinicio.ts
import { renderPlantillaCorreo } from '../../common/correo/plantilla-correo';
import { VIGENCIA_REINICIO_MS } from './restablecer-contrasena.constantes';

/** What the reset e-mail needs. The link is the only variable part. */
export interface DatosCorreoReinicio {
  /** `<origin>/restablecer#<token>`; the token only ever travels inside this. */
  enlace: string;
  /** Lifetime to announce; defaults to the real one so text and rule agree. */
  vigenciaMs?: number;
}

/**
 * The public link of the e-mail: `<origin>/restablecer#<token>`. The token
 * travels in the fragment, so it never reaches a server log, a proxy or a
 * `Referer`; it is never put in a path or a query string.
 */
export const construirEnlaceReinicio = (
  frontendUrl: string,
  token: string,
): string => {
  const url = new URL('/restablecer', frontendUrl);
  url.hash = token;
  return url.toString();
};

/**
 * Subject and HTML of the «create a new password» e-mail.
 *
 * Says nothing about WHO the person is or what they hold (no name, no building):
 * it goes to an address somebody typed, so everything in it must be harmless in
 * the wrong inbox. The expiry sentence is derived from `VIGENCIA_REINICIO_MS`, so
 * changing the constant changes the promise.
 */
export const construirCorreoReinicio = (
  datos: DatosCorreoReinicio,
): { asunto: string; html: string } => {
  const minutos = Math.round(
    (datos.vigenciaMs ?? VIGENCIA_REINICIO_MS) / 60_000,
  );
  return {
    asunto: 'Crea una contraseña nueva en WebSaco',
    html: renderPlantillaCorreo({
      heading: 'Crea tu contraseña nueva',
      bodyHtml: `
        <p style="margin: 0 0 20px;">
          Pediste crear una contraseña nueva para entrar a WebSaco. Usa el botón de abajo y escribe la que quieras.
        </p>
        <p style="margin: 0 0 20px;">
          Este enlace sirve una sola vez, es solo para ti y vence en ${minutos} minutos.
        </p>
        <p style="margin: 0 0 20px; font-size: 13px;">
          Si no fuiste tú, ignora este mensaje: tu contraseña actual sigue igual y no pasa nada si no usas el enlace.
        </p>
      `,
      cta: { url: datos.enlace, label: 'Crear contraseña nueva' },
    }),
  };
};
