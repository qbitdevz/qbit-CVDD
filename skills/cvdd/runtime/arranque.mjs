// Arranque del runtime (lo llama el módulo virtual `virtual:cvdd`, docs/cvdd.md §7.3). Deja `window.cvdd` para que la
// aplicación lance una guía desde un botón propio y, si la dirección trae `?cvdd=J-NN`, empieza ese journey:
//   · build de validacion: la misión (con `&cvdd-modo=ayuda`, el tour);
//   · build de ayuda: el tour.
// El resultado de una misión lanzada por la dirección se publica en `window.cvdd.ultimoResultado` y en el evento
// `cvdd:resultado` de `window`; si la persona cierra la guía, en el evento `cvdd:abandono`; si algo falla al cerrar la
// misión, en `cvdd:error` ({ mensaje }); cuando termina el envío del resultado al receptor de la sesión, `cvdd:envio`
// ({ ok, motivo? }). `entorno` es el entorno para el que se compiló el build de validacion (va en el resultado).
export function arrancar({ modo, build, entorno, journeys, iniciarTour, iniciarMision }) {
  const buscar = (id) => {
    const j = journeys.find((x) => x.id === id);
    if (!j) throw new Error(`CVDD: no hay un journey «${id}» para este build.`);
    return j;
  };
  const avisar = (nombre) => (detalle) => window.dispatchEvent(new CustomEvent(nombre, { detail: detalle }));
  const api = {
    modo,
    build,
    ultimoResultado: null,
    // Solo lo que hace falta para armar un menú de ayuda: nunca los pasos ni las comprobaciones.
    journeys: journeys.map(({ id, titulo, modos }) => ({ id, titulo, modos })),
    iniciarTour: (id, opciones) => iniciarTour(buscar(id), opciones),
    ...(iniciarMision
      ? {
        iniciarMision: (id, opciones = {}) => iniciarMision(buscar(id), { build, entorno, ...opciones }),
      }
      : {}),
  };
  window.cvdd = api;

  const params = new URLSearchParams(window.location.search);
  const id = params.get('cvdd');
  if (!id) return;
  const lanzar = () => {
    const j = journeys.find((x) => x.id === id);
    if (!j) return console.warn(`CVDD: no hay un journey «${id}» para este build.`);
    const comoTour = params.get('cvdd-modo') === 'ayuda' || !iniciarMision || !j.modos.includes('mision');
    if (comoTour) {
      if (!j.modos.includes('ayuda')) return console.warn(`CVDD: el journey ${id} no tiene modo «ayuda».`);
      iniciarTour(j, { alAbandonar: avisar('cvdd:abandono') });
      return;
    }
    iniciarMision(j, {
      build,
      entorno,
      alEnvio: avisar('cvdd:envio'),
      alTerminar: (r) => { api.ultimoResultado = r; avisar('cvdd:resultado')(r); },
      alAbandonar: avisar('cvdd:abandono'),
      alFriccion: avisar('cvdd:friccion'),
      alError: (e) => avisar('cvdd:error')({ mensaje: e?.message ?? String(e) }),
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', lanzar, { once: true });
  else lanzar();
}
