// Arranque del runtime (lo llama el módulo virtual `virtual:cvdd`, docs/cvdd.md §7.3). Deja `window.cvdd` para que la aplicación
// muestre la ayuda de una pantalla desde un botón propio y, si la dirección trae `?cvdd=J-NN`, empieza ese journey como tour (el
// build de validacion además puede abrir la misión: arranque-mision.mjs, que el build de ayuda no lleva).
//   · `cvdd.ayuda(id)` el tour de un journey; `cvdd.ayuda()` el de esta pantalla (o un menú si hay más de uno); con
//     `{ primeraVez: true }` solo si la persona no lo completó antes. Los tours completados se recuerdan por usuario en localStorage
//     (`cvdd.usuario(id)` dice quién es; `cvdd.yaVisto(id)` lo consulta).
//   · Tours de novedades: si el build trae `novedades` (de los Cambios del contrato), al cargar se ofrece una vez por persona y por
//     versión la de un journey de esta pantalla; `cvdd.ofrecerNovedad()` lo repite al cambiar de pantalla en una SPA.
//   · Telemetría (§10): solo si el build la trae (`telemetria.proveedor: posthog`). No envía nada hasta `cvdd.consentir()` (o una
//     función `consentimiento` de `cvdd.configurarTelemetria`); usa `window.posthog` o el cliente que se le pase.
// La persona que cierra una guía lanzada por la dirección dispara el evento `cvdd:abandono` de `window`.
import { ofrecerNovedadEn } from './ayuda-novedad.mjs';
import { mostrarMenuAyuda } from './ayuda.mjs';
import { crearMemoria } from './memoria.mjs';
import { rutaDe } from './novedades.mjs';
import { TEXTOS } from './textos.mjs';

// Todos los ganchos de la lista, en orden; los que no están se saltean.
export const unir = (...fns) => (...args) => { for (const f of fns) f?.(...args); };

export function arrancar({ modo, build, journeys, iniciarTour, novedades = null, telemetria = null, mision = null }) {
  const memoria = crearMemoria();
  const buscar = (id) => {
    const j = journeys.find((x) => x.id === id);
    if (!j) throw new Error(`CVDD: no hay un journey «${id}» para este build.`);
    return j;
  };
  const avisar = (nombre) => (detalle) => window.dispatchEvent(new CustomEvent(nombre, { detail: detalle }));

  // Un solo lugar donde se lanza un tour: recuerda cuando se completa y avisa a la telemetría (con el modo de lo que la persona hace).
  const lanzarTour = (journey, opciones = {}, comoSe = 'ayuda') => {
    const rastro = telemetria?.rastrear(journey, comoSe);
    return iniciarTour(journey, {
      ...opciones,
      alIniciar: unir(rastro?.alIniciar, opciones.alIniciar),
      alPaso: unir(rastro?.alPaso, opciones.alPaso),
      alTerminar: unir(() => memoria.marcarTour(journey.id), opciones.alTerminar),
      alAbandonar: unir(rastro?.alAbandonar, opciones.alAbandonar),
    });
  };

  const deEstaPantalla = () => journeys.filter((j) => j.modos.includes('ayuda') && rutaDe(j.ruta) === rutaDe(window.location.pathname));

  // `ayuda()` sin id: la guía de esta pantalla. Con un solo recorrido empieza; con varios abre un menú; sin ninguno avisa en consola.
  const ayuda = (id, opciones = {}) => {
    if (id === undefined || id === null) {
      const aqui = deEstaPantalla();
      if (aqui.length === 0) return void console.warn('CVDD: no hay una guía de ayuda para esta pantalla.');
      if (aqui.length === 1) return ayuda(aqui[0].id, opciones);
      return mostrarMenuAyuda({ items: aqui.map(({ id: i, titulo }) => ({ id: i, titulo, hecho: memoria.tourCompleto(i) })), alElegir: (i) => ayuda(i, opciones) });
    }
    const j = buscar(id);
    if (opciones.primeraVez && memoria.tourCompleto(id)) return null;
    const { primeraVez, ...paraElTour } = opciones;
    return lanzarTour(j, paraElTour);
  };

  const ofrecerNovedad = () => ofrecerNovedadEn({
    novedades, journeys, ruta: window.location.pathname, memoria,
    alVer: (j, n) => lanzarTour(j, { intro: { titulo: TEXTOS.novedadTitulo, texto: n.textos.join(' '), boton: TEXTOS.novedadEmpezar } }, 'novedad'),
  });

  const api = {
    modo,
    build,
    ultimoResultado: null,
    // Solo lo que hace falta para armar un menú de ayuda: nunca los pasos ni las comprobaciones.
    journeys: journeys.map(({ id, titulo, modos }) => ({ id, titulo, modos })),
    iniciarTour: (id, opciones) => lanzarTour(buscar(id), opciones),
    ayuda,
    yaVisto: (id) => memoria.tourCompleto(id),
    usuario: (id) => { memoria.usar(id); },
    ofrecerNovedad,
    consentir: () => telemetria?.consentir() ?? false,
    retirarConsentimiento: () => { telemetria?.retirar(); },
    configurarTelemetria: (opciones) => { telemetria?.configurar(opciones); },
    ...(mision?.api ?? {}),
  };
  window.cvdd = api;

  const params = new URLSearchParams(window.location.search);
  const id = params.get('cvdd');
  const lanzar = () => {
    if (!id) return void ofrecerNovedad();
    const j = journeys.find((x) => x.id === id);
    if (!j) return console.warn(`CVDD: no hay un journey «${id}» para este build.`);
    const comoTour = params.get('cvdd-modo') === 'ayuda' || !mision || !j.modos.includes('mision');
    if (comoTour) {
      if (!j.modos.includes('ayuda')) return console.warn(`CVDD: el journey ${id} no tiene modo «ayuda».`);
      lanzarTour(j, { alAbandonar: avisar('cvdd:abandono') });
      return;
    }
    mision.lanzarDeLaDireccion(j, { api, avisar });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', lanzar, { once: true });
  else lanzar();
}
