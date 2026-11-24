import {
  construirCorreoReinicio,
  construirEnlaceReinicio,
} from './correo-reinicio';
import { VIGENCIA_REINICIO_MS } from './restablecer-contrasena.constantes';

const TOKEN = 'f'.repeat(64);

describe('construirEnlaceReinicio', () => {
  it('lleva el token en el fragmento, nunca en el camino ni en la consulta', () => {
    const enlace = new URL(
      construirEnlaceReinicio('https://app.ejemplo.co', TOKEN),
    );

    expect(enlace.pathname).toBe('/restablecer');
    expect(enlace.search).toBe('');
    expect(enlace.hash).toBe(`#${TOKEN}`);
  });
});

describe('construirCorreoReinicio', () => {
  const { asunto, html } = construirCorreoReinicio({
    enlace: construirEnlaceReinicio('https://app.ejemplo.co', TOKEN),
  });

  it('está en español, con el botón que lleva a la pantalla de la app', () => {
    expect(asunto).toBe('Crea una contraseña nueva en WebSaco');
    expect(html).toContain('Crear contraseña nueva');
    expect(html).toContain(`https://app.ejemplo.co/restablecer#${TOKEN}`);
  });

  it('la frase de vigencia sale de la constante, para que texto y regla coincidan', () => {
    expect(html).toContain(
      `vence en ${Math.round(VIGENCIA_REINICIO_MS / 60_000)} minutos`,
    );
    const corto = construirCorreoReinicio({
      enlace: 'https://x.co/restablecer#t',
      vigenciaMs: 5 * 60_000,
    });
    expect(corto.html).toContain('vence en 5 minutos');
  });

  it('no nombra a la persona ni nada de lo que tiene, y tranquiliza a quien no lo pidió', () => {
    expect(html).not.toMatch(/factura|inmueble|saldo|\$\s?\d/i);
    expect(html).toContain('tu contraseña actual sigue igual');
  });
});
