// Arranque del runtime (lo llama el módulo virtual `virtual:cvdd`, docs/cvdd.md §7.3). Deja `window.cvdd` para que la aplicación
// muestre la ayuda de una pantalla desde un botón propio y, si la dirección trae `?cvdd=J-NN`, empieza ese journey como tour (el
// build de validacion además puede abrir la misión: arranque-mision.mjs, que el build de ayuda no lleva).
//   · `cvdd.ayuda(id)` el tour de un journey; `cvdd.ayuda()` el de esta pantalla (o un menú si hay más de uno); con
//     `{ primeraVez: true }` solo si la persona no lo completó antes. Los tours completados se recuerdan por usuario en localStorage
//     (`cvdd.usuario(id)` dice quién es, y rechaza un identificador vacío o que no sea texto ni número; `cvdd.yaVisto(id)` lo consulta).
//   · Tours de novedades: si el build trae `novedades` (qué journey y qué versión; ningún texto de los Cambios: la tarjeta es una plantilla con el
//     título del journey o el texto del equipo), al cargar se ofrece una vez por persona y por versión la de un journey de esta pantalla (no con
//     `?cvdd=J-NN` en la dirección ni mientras corre una guía); `cvdd.ofrecerNovedad()` lo repite al cambiar de pantalla en una SPA (solo ofrece si no hay una guía abierta). Se decide para la
//     persona que se conoce al mostrarla: si después `cvdd.usuario(id)` dice que es otra, se vuelve a decidir (se retira el aviso que esa
//     persona ya vio) y lo que se responde queda anotado para quien lo vio.
//   · Telemetría (§10): solo si el build la trae (`telemetria.proveedor: posthog`). No envía nada hasta `cvdd.consentir()` (o una
//     función `consentimiento` de `cvdd.configurarTelemetria`); usa `window.posthog` o el cliente que se le pase.
// La persona que cierra una guía lanzada por la dirección dispara el evento `cvdd:abandono` de `window`.
import { ofrecerNovedadEn } from './ayuda-novedad.mjs';
import { cerrarMenuAyuda, mostrarMenuAyuda } from './ayuda.mjs';
import { crearGuias, unir } from './guias.mjs';
import { crearMemoria } from './memoria.mjs';
import { rutaDe } from './novedades.mjs';
import { TEXTOS } from './textos.mjs';

export { unir };

export function arrancar({ modo, build, journeys, iniciarTour, novedades = null, telemetria = null, mision = null }) {
  const memoria = crearMemoria();
  const buscar = (id) => {
    const j = journeys.find((x) => x.id === id);
    if (!j) throw new Error(`CVDD: no hay un journey «${id}» para este build.`);
    return j;
  };
  const avisar = (nombre) => (detalle) => window.dispatchEvent(new CustomEvent(nombre, { detail: detalle }));

  // Guías (tours) en curso: mientras haya una no se abre un aviso de novedad nuevo encima (guias.mjs: hasta que la guía llama a su cierre).
  const guias = crearGuias();

  // La dirección pide un journey (`?cvdd=J-NN`): esa carga no ofrece novedades por su cuenta, ni siquiera si la aplicación dice quién es antes de
  // que el tour empiece. `cvdd.ofrecerNovedad()` a mano sigue funcionando.
  const params = new URLSearchParams(window.location.search);
  const id = params.get('cvdd');

  // Un solo lugar donde se lanza un tour: recuerda cuando se completa y avisa a la telemetría (con el modo de lo que la persona hace).
  const lanzarTour = (journey, opciones = {}, comoSe = 'ayuda') => {
    const rastro = telemetria?.rastrear(journey, comoSe);
    return guias.lanzar((paraElTour) => iniciarTour(journey, paraElTour), {
      ...opciones,
      alIniciar: unir(rastro?.alIniciar, opciones.alIniciar),
      alPaso: unir(rastro?.alPaso, opciones.alPaso),
      alTerminar: unir(() => memoria.marcarTour(journey.id), opciones.alTerminar),
      alAbandonar: unir(rastro?.alAbandonar, opciones.alAbandonar),
    });
  };

  const deEstaPantalla = () => journeys.filter((j) => j.modos.includes('ayuda') && rutaDe(j.ruta) === rutaDe(window.location.pathname));

  // `ayuda()` sin id: la guía de esta pantalla. Con un solo recorrido empieza; con varios abre un menú (uno a la vez); sin ninguno avisa en
  // consola. `primeraVez` solo filtra lo que se ofrece solo: con id, no repite un tour ya completado; sin id, ofrece lo que falta (nada si
  // la persona lo hizo todo). Lo que la persona elige del menú o pide por su id corre aunque ya lo haya hecho.
  // Las opciones también pueden ir como único argumento: `ayuda({ primeraVez: true })`.
  const ayuda = (id, opciones = {}) => {
    if (id !== null && typeof id === 'object') return ayuda(undefined, id);
    const { primeraVez, ...paraElTour } = opciones ?? {};
    if (id === undefined || id === null) {
      const aqui = deEstaPantalla();
      if (aqui.length === 0) return void console.warn('CVDD: no hay una guía de ayuda para esta pantalla.');
      const ofrecidos = primeraVez ? aqui.filter((j) => !memoria.tourCompleto(j.id)) : aqui;
      // Un menú abierto con los items de una llamada anterior ya no vale: el de ahora lo reemplaza (o se cierra si ahora no hay menú que mostrar).
      if (ofrecidos.length <= 1) cerrarMenuAyuda();
      if (ofrecidos.length === 0) return null;
      if (ofrecidos.length === 1) return lanzarTour(ofrecidos[0], paraElTour);
      return mostrarMenuAyuda({ items: ofrecidos.map(({ id: i, titulo }) => ({ id: i, titulo, hecho: memoria.tourCompleto(i) })), alElegir: (i) => lanzarTour(buscar(i), paraElTour) });
    }
    const j = buscar(id);
    if (primeraVez && memoria.tourCompleto(id)) return null;
    return lanzarTour(j, paraElTour);
  };

  const novedad = (extra = {}) => ofrecerNovedadEn({
    novedades, journeys, ruta: window.location.pathname, memoria,
    alVer: (j, n) => lanzarTour(j, { intro: { titulo: TEXTOS.novedadTitulo, texto: n.texto ?? TEXTOS.novedadIntro(j.titulo), boton: TEXTOS.novedadEmpezar } }, 'novedad'),
    ...extra,
  });
  // A mano o al cargar: nunca encima de una guía que corre (el tour de la dirección o el de `ayuda(id)`); cuando se cierra, vuelve a ofrecer.
  const ofrecerNovedad = () => (guias.enCurso() ? null : novedad());
  // La aplicación dijo quién es: lo que se había ofrecido era para quien no se sabía quién era; se vuelve a decidir para esta persona.
  const reevaluarNovedad = () => novedad({ reemplazar: true, soloRetirar: guias.enCurso() || Boolean(id) });

  const api = {
    modo,
    build,
    ultimoResultado: null,
    // Solo lo que hace falta para armar un menú de ayuda: nunca los pasos ni las comprobaciones.
    journeys: journeys.map(({ id, titulo, modos }) => ({ id, titulo, modos })),
    iniciarTour: (id, opciones) => lanzarTour(buscar(id), opciones),
    ayuda,
    yaVisto: (id) => memoria.tourCompleto(id),
    usuario: (id) => {
      if (!memoria.usar(id)) return void console.warn('CVDD: cvdd.usuario(id) necesita un identificador de texto no vacío (o un número); se sigue con el usuario anterior.');
      reevaluarNovedad();
    },
    ofrecerNovedad,
    consentir: () => telemetria?.consentir() ?? false,
    retirarConsentimiento: () => { telemetria?.retirar(); },
    configurarTelemetria: (opciones) => { telemetria?.configurar(opciones); },
    ...(mision?.api ?? {}),
  };
  window.cvdd = api;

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
