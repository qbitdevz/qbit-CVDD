// Tour de ayuda (docs/cvdd.md §7, modo `ayuda`): guía a la persona por el journey con los textos del journey.
// Sin comprobación y sin evidencia: solo enseña la pantalla. Es lo único de CVDD que entra con CVDD_MODO=ayuda.
import { guiar } from './guia.mjs';

// iniciarTour(journey, { alTerminar, alAbandonar, alIniciar, alPaso, intro, ahora })
//   alTerminar(r)   la persona llegó al final de la guía.
//   alAbandonar(r)  la persona cerró la guía antes del final.
//   alIniciar(), alPaso(marca)   la guía empezó / se cumplió un paso (con lo que tardó): los ganchos de la telemetría (§10).
//   intro           { titulo, texto, boton }: una pantalla antes del primer paso (el tour de una novedad).
// → { terminado, cancelar }; `terminado` se cumple con r = { cvdd, modo: 'ayuda', journey, completo, pasos } en los dos casos
// (más `enIntro: true` si se cerró la pantalla inicial de `intro`, que no es un paso).
export function iniciarTour(journey, { alTerminar, alAbandonar, alIniciar, alPaso, intro, ahora } = {}) {
  if (!journey?.modos?.includes('ayuda')) {
    throw new Error(`El journey ${journey?.id ?? '(sin id)'} no tiene modo «ayuda»: no se puede mostrar como guía.`);
  }
  let cancelar;
  const terminado = new Promise((resolver) => {
    ({ cancelar } = guiar(journey, {
      exigirValor: false,
      cierre: journey.espera,
      intro,
      ahora,
      alIniciar,
      alPaso,
      alFin: ({ completo, pasos, enIntro }) => {
        const r = { cvdd: 1, modo: 'ayuda', journey: journey.id, completo, pasos, ...(enIntro ? { enIntro: true } : {}) };
        (completo ? alTerminar : alAbandonar)?.(r);
        resolver(r);
      },
    }));
  });
  return { terminado, cancelar };
}
