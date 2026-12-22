// El evento de la misión (docs/cvdd.md §10): `cvdd_mision_resultado`, con el resultado y la duración. Aparte de
// telemetria.mjs porque solo lo usa la misión: el build de ayuda no lleva ni su nombre.
import { RESULTADOS } from './nucleo.mjs';

export const eventoMision = 'cvdd_mision_resultado';

const OBLIGATORIAS = ['journey', 'modo', 'resultado'];
const ESQUEMA = {
  journey: 'journey',
  modo: 'modo',
  resultado: (v) => (RESULTADOS.includes(v) ? v : undefined),
  duracion_s: 'duracion_s',
};

// `resultado`: el que arma la misión (armarResultado). Solo se toman el journey, el resultado y la duración; la persona, la
// cita, lo que se vio y los pasos no salen. Sin un `resultado` válido el evento no sale: un resultado de la misión sin resultado no dice nada.
export function resultadoMision(telemetria, resultado) {
  return telemetria?.enviar?.(eventoMision, { journey: resultado?.journey, modo: 'mision', resultado: resultado?.resultado, duracion_s: resultado?.duracion_s }, ESQUEMA, OBLIGATORIAS) ?? false;
}
