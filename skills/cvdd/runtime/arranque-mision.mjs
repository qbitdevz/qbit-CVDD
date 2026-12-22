// La parte del arranque que solo existe en el build de validacion (docs/cvdd.md §7.3): la misión en `window.cvdd.iniciarMision`
// y lanzada desde la dirección (`?cvdd=J-NN`). El build de ayuda no lo lleva. El resultado de una misión lanzada por la dirección se
// publica en `window.cvdd.ultimoResultado` y en el evento `cvdd:resultado` de `window`; si la persona cierra la guía, `cvdd:abandono`;
// si algo falla al cerrar la misión, `cvdd:error` ({ mensaje }); cuando termina el envío al receptor de la sesión, `cvdd:envio`
// ({ ok, motivo? }); si pasa un límite del journey, `cvdd:friccion`. `entorno` es el entorno para el que se compiló el build (va en el
// resultado). Con telemetría, el resultado también sale como `cvdd_mision_resultado` (solo resultado y duración, §10).
import { resultadoMision } from './telemetria-mision.mjs';

const unir = (...fns) => (...args) => { for (const f of fns) f?.(...args); };

export function crearMision({ build, entorno, journeys, iniciarMision, telemetria = null }) {
  const buscar = (id) => {
    const j = journeys.find((x) => x.id === id);
    if (!j) throw new Error(`CVDD: no hay un journey «${id}» para este build.`);
    return j;
  };
  const lanzar = (journey, opciones = {}) => {
    const rastro = telemetria?.rastrear(journey, 'mision');
    return iniciarMision(journey, {
      build,
      entorno,
      ...opciones,
      alIniciar: unir(rastro?.alIniciar, opciones.alIniciar),
      alPaso: unir(rastro?.alPaso, opciones.alPaso),
      alAbandonar: unir(rastro?.alAbandonar, opciones.alAbandonar),
      alTerminar: unir((r) => resultadoMision(telemetria, r), opciones.alTerminar),
    });
  };
  return {
    api: { iniciarMision: (id, opciones = {}) => lanzar(buscar(id), opciones) },
    lanzarDeLaDireccion(journey, { api, avisar }) {
      lanzar(journey, {
        alEnvio: avisar('cvdd:envio'),
        alTerminar: (r) => { api.ultimoResultado = r; avisar('cvdd:resultado')(r); },
        alAbandonar: avisar('cvdd:abandono'),
        alFriccion: avisar('cvdd:friccion'),
        alError: (e) => avisar('cvdd:error')({ mensaje: e?.message ?? String(e) }),
      });
    },
  };
}
