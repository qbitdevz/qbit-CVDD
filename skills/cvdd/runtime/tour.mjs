// Tour de ayuda (docs/cvdd.md §7, modo `ayuda`): guía a la persona por el journey con los textos del journey.
// Sin comprobación y sin evidencia: solo enseña la pantalla. Es lo único de CVDD que entra con CVDD_MODO=ayuda.
import { guiar } from './guia.mjs';

// iniciarTour(journey, { alTerminar, alAbandonar, ahora })
//   alTerminar(r)   la persona llegó al final de la guía.
//   alAbandonar(r)  la persona cerró la guía antes del final.
// → { terminado, cancelar }; `terminado` se cumple con r = { cvdd, modo: 'ayuda', journey, completo, pasos } en los dos casos.
export function iniciarTour(journey, { alTerminar, alAbandonar, ahora } = {}) {
  if (!journey?.modos?.includes('ayuda')) {
    throw new Error(`El journey ${journey?.id ?? '(sin id)'} no tiene modo «ayuda»: no se puede mostrar como guía.`);
  }
  let cancelar;
  const terminado = new Promise((resolver) => {
    ({ cancelar } = guiar(journey, {
      exigirValor: false,
      cierre: journey.espera,
      ahora,
      alFin: ({ completo, pasos }) => {
        const r = { cvdd: 1, modo: 'ayuda', journey: journey.id, completo, pasos };
        (completo ? alTerminar : alAbandonar)?.(r);
        resolver(r);
      },
    }));
  });
  return { terminado, cancelar };
}
