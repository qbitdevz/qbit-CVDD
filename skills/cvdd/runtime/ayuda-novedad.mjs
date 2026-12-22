// Ofrece la novedad que toca en esta pantalla (docs/cvdd.md §7.3): elige cuál (novedades.mjs), muestra el aviso (ayuda.mjs) y,
// respondida, la marca como vista en la memoria de la persona. Una sola a la vez.
import { mostrarNovedad } from './ayuda.mjs';
import { elegirNovedad } from './novedades.mjs';

// `alVer(journey, novedad)` empieza el tour de la novedad. → la novedad ofrecida o null si no hay ninguna que ofrecer.
export function ofrecerNovedadEn({ novedades, journeys, ruta, memoria, alVer, contenedor }) {
  const n = elegirNovedad({ novedades, journeys, ruta, memoria });
  if (!n) return null;
  if (document.querySelector('[data-cvdd-ui="novedad"]')) return null; // ya hay un aviso abierto
  const journey = journeys.find((j) => j.id === n.journey);
  const vista = () => memoria.marcarNovedad(n.journey, n.origen, n.orden);
  mostrarNovedad({
    titulo: journey.titulo,
    textos: n.textos,
    contenedor,
    alVer: () => { vista(); alVer(journey, n); },
    alDescartar: vista,
  });
  return n;
}
