// Ofrece la novedad que toca en esta pantalla (docs/cvdd.md §7.3): elige cuál (novedades.mjs), muestra el aviso (ayuda.mjs) y,
// respondida, la marca como vista en la memoria de la persona. Una sola a la vez.
import { mostrarNovedad } from './ayuda.mjs';
import { elegirNovedad } from './novedades.mjs';
import { TEXTOS } from './textos.mjs';

const SELECTOR = '[data-cvdd-ui="novedad"]';
// Qué novedad es: la misma clave, el mismo aviso.
const claveDe = (n, texto) => JSON.stringify([n.journey, n.origen, n.orden, texto]);

// Lo que dice la tarjeta: lo que escribió el equipo, o la plantilla fija con el título del journey (nunca texto de los Cambios).
const textoDe = (n, journeys) => n.texto ?? TEXTOS.novedadTexto(journeys.find((j) => j.id === n.journey)?.titulo ?? '');

// `alVer(journey, novedad)` empieza el tour de la novedad. → la novedad ofrecida o null si no hay ninguna que ofrecer.
// Lo que se ofrece es para la persona que la memoria tiene AHORA: `reemplazar` vuelve a decidirlo cuando la aplicación dice quién es después
// de cargar. Si el aviso abierto ya es el que toca, se deja; si no, se retira y se muestra el que toca (o ninguno, si esa persona ya lo vio).
// `soloRetirar`: no muestra un aviso nuevo (hay una guía en curso), solo retira el que ya no corresponde.
export function ofrecerNovedadEn({ novedades, journeys, ruta, memoria, alVer, contenedor, reemplazar = false, soloRetirar = false }) {
  const n = elegirNovedad({ novedades, journeys, ruta, memoria });
  const abierto = document.querySelector(SELECTOR);
  if (abierto && reemplazar) {
    if (n && abierto.getAttribute('data-cvdd-clave') === claveDe(n, textoDe(n, journeys))) return n;
    abierto.remove();
  }
  if (!n || soloRetirar) return null;
  if (document.querySelector(SELECTOR)) return null; // ya hay un aviso abierto
  const journey = journeys.find((j) => j.id === n.journey);
  const texto = textoDe(n, journeys);
  const vista = () => memoria.marcarNovedad(n.journey, n.origen, n.orden);
  mostrarNovedad({
    texto,
    contenedor,
    clave: claveDe(n, texto),
    alVer: () => { vista(); alVer(journey, n); },
    alDescartar: vista,
  });
  return n;
}
