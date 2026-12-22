// Telemetría de uso (docs/cvdd.md §10). CVDD no trae analítica propia ni agrega ninguna dependencia: usa el cliente
// de PostHog que la aplicación ya tiene (`window.posthog` o el que le pase con `cvdd.configurarTelemetria`).
//   · «Consentimiento previo»: no se envía nada hasta que la aplicación lo concede (`consentir()`) o su función
//     `consentimiento` devuelve exactamente `true`. Lo que pasa antes no se guarda ni se reenvía después, y hasta entonces ni siquiera se
//     lee una propiedad del cliente. `retirar()` gana siempre (también con una función) hasta que se vuelva a llamar a `consentir()`.
//   · «Nunca se envían valores tipeados, solo qué ancla se tocó»: cada evento se arma con una lista cerrada de
//     propiedades (`sanear`): journey, modo, paso (desde 1), ancla, tiempos y, en la misión, el resultado. Nada que salga
//     de la pantalla, de la persona o del journey (`valor`, `dice`, `cita`, `visto`…) tiene dónde colarse.
//   · De todo el cliente solo se llama `capture`: la grabación de sesión, la identificación y la baja de PostHog no se tocan,
//     y si la persona se dio de baja en PostHog (`has_opted_out_capturing` devuelve cualquier valor verdadero) no se envía.
//   · Nunca lanza: sin cliente, con un cliente roto o sin proveedor, no pasa nada.
// Sin DOM: se puede probar con node --test. El evento de la misión está aparte (telemetria-mision.mjs): el build de ayuda no lo lleva.

export const EVENTOS = { iniciado: 'cvdd_journey_iniciado', paso: 'cvdd_paso_completado', abandonado: 'cvdd_journey_abandonado' };

// `modo` de un evento: lo que la persona estaba haciendo (el tour de ayuda, la novedad de un cambio o una misión).
const MODOS = ['ayuda', 'novedad', 'mision'];
const entero = (v, min, max) => (Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : undefined);

// Cada propiedad permitida y cómo se valida: algo inválido se omite.
export const TIPOS = {
  journey: (v) => (typeof v === 'string' && /^J-\d{2,}$/.test(v) ? v : undefined),
  modo: (v) => (MODOS.includes(v) ? v : undefined),
  paso: (v) => (Number.isInteger(v) && v >= 1 && v <= 999 ? v : undefined),
  ancla: (v) => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : undefined),
  ms: (v) => entero(v, 0, 86_400_000),
  duracion_s: (v) => entero(v, 0, 86_400),
};
const OBLIGATORIAS = ['journey', 'modo'];

const ESQUEMAS = {
  [EVENTOS.iniciado]: { journey: 'journey', modo: 'modo' },
  [EVENTOS.paso]: { journey: 'journey', modo: 'modo', paso: 'paso', ancla: 'ancla', ms: 'ms' },
  [EVENTOS.abandonado]: { journey: 'journey', modo: 'modo', paso: 'paso', ancla: 'ancla' },
};

// Las propiedades que van al evento: solo las del esquema, validadas. El esquema mapea propiedad → nombre en TIPOS o una función.
// → objeto, o null si falta alguna de las `obligatorias` (por defecto el journey y el modo: un evento sin contexto no se manda).
export function sanear(props, esquema, obligatorias = OBLIGATORIAS) {
  if (props === null || typeof props !== 'object' || !esquema) return null;
  const salida = {};
  for (const [clave, tipo] of Object.entries(esquema)) {
    const validar = typeof tipo === 'function' ? tipo : TIPOS[tipo];
    const valor = validar?.(props[clave]);
    if (valor !== undefined) salida[clave] = valor;
    else if (obligatorias.includes(clave)) return null;
  }
  return salida;
}

// crearTelemetria({ proveedor, cliente, consentimiento })
//   proveedor        solo «posthog» envía algo; cualquier otro valor (o ninguno) deja la telemetría apagada.
//   cliente          el cliente de PostHog, o una función que lo devuelve (por defecto, `window.posthog` en cada envío).
//   consentimiento   función opcional: si está, ella decide en cada envío (tiene que devolver exactamente `true`);
//                    si no está, vale lo que se concedió con `consentir()`. En los dos casos `retirar()` corta el envío hasta que
//                    se vuelva a llamar a `consentir()`.
export function crearTelemetria({ proveedor, cliente = () => globalThis.posthog, consentimiento = null } = {}) {
  const activa = proveedor === 'posthog';
  let obtener = cliente;
  let decide = consentimiento;
  let concedido = false;
  let retirado = false;

  const consentido = () => {
    if (!activa || retirado) return false;
    if (typeof decide === 'function') {
      try { return decide() === true; } catch { return false; }
    }
    return concedido === true;
  };

  // Devuelve true si el evento salió hacia el cliente. `obligatorias`: lo que tiene que traer el evento para salir (journey y modo, y lo
  // que el evento pida de más).
  function enviar(nombre, props, esquema = ESQUEMAS[nombre], obligatorias = OBLIGATORIAS) {
    if (!consentido()) return false;
    const limpio = sanear(props, esquema, obligatorias);
    if (!limpio) return false;
    try {
      const c = typeof obtener === 'function' ? obtener() : obtener;
      if (!c || typeof c.capture !== 'function') return false;
      if (typeof c.has_opted_out_capturing === 'function' && c.has_opted_out_capturing()) return false;
      c.capture(nombre, limpio);
      return true;
    } catch {
      return false;
    }
  }

  return {
    activa,
    consentido,
    consentir() { if (activa) { concedido = true; retirado = false; } return consentido(); },
    retirar() { concedido = false; retirado = true; },
    configurar({ cliente: nuevo, consentimiento: funcion } = {}) {
      if (nuevo !== undefined) obtener = nuevo;
      if (funcion !== undefined) decide = funcion;
    },
    enviar,
    // Los ganchos de una guía (tour o misión) de `journey` para `modo`: se pasan a `guiar`.
    rastrear(journey, modo) {
      const id = journey?.id;
      return {
        alIniciar: () => { enviar(EVENTOS.iniciado, { journey: id, modo }); },
        alPaso: (m) => { enviar(EVENTOS.paso, { journey: id, modo, paso: (m?.indice ?? -1) + 1, ancla: m?.ancla, ms: m?.ms }); },
        // Cerrar la guía con todos los pasos hechos (la pantalla final del tour) o la pantalla inicial de una novedad (todavía no se tocó
        // ningún paso) no es un abandono: el paso que no se hizo es el siguiente.
        alAbandonar: (r) => {
          if (r?.enIntro) return;
          const hechos = Array.isArray(r?.pasos) ? r.pasos.length : 0;
          const pasos = Array.isArray(journey?.pasos) ? journey.pasos : [];
          if (hechos >= pasos.length) return;
          enviar(EVENTOS.abandonado, { journey: id, modo, paso: hechos + 1, ancla: pasos[hechos]?.ancla });
        },
      };
    },
  };
}
