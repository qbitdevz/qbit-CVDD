// Lo que ve la persona fuera del recorrido guiado, en el modo `ayuda` (docs/cvdd.md §7): el menú de ayuda de una pantalla y el
// aviso de una novedad. Solo DOM y siempre con textContent: el texto del journey y del contrato nunca se interpreta como HTML.
// No sabe nada de misiones: es lo único que el build de producción agrega al tour.
import { TEXTOS } from './textos.mjs';

function el(etiqueta, { texto, clase, ui, ...atributos } = {}, hijos = []) {
  const n = document.createElement(etiqueta);
  if (texto !== undefined) n.textContent = texto;
  if (clase) n.className = clase;
  if (ui) n.dataset.cvddUi = ui;
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  n.append(...hijos);
  return n;
}

// Un panel chico con título y botones. `ui` lo distingue en la página (`data-cvdd-ui`). → { quitar }
function panel({ ui, titulo, hijos, contenedor = document.body, clave }) {
  const p = el('section', { clase: 'cvdd-panel', role: 'dialog', 'aria-label': titulo, 'aria-live': 'polite', ui, ...(clave ? { 'data-cvdd-clave': clave } : {}) }, [el('h2', { texto: titulo }), ...hijos]);
  contenedor.append(p);
  return { quitar: () => p.remove() };
}

const boton = (texto, ui, alTocar, principal = false) => Object.assign(el('button', { texto, type: 'button', ui, ...(principal ? {} : {}) }), { onclick: alTocar });

// El menú de ayuda de una pantalla con más de un recorrido: uno por journey, y cuáles ya hizo la persona.
// `items`: [{ id, titulo, hecho }]. Un menú a la vez: si ya hay uno abierto, es ese. → { quitar }
export function mostrarMenuAyuda({ items, alElegir, contenedor }) {
  const previo = document.querySelector('[data-cvdd-ui="ayuda-menu"]');
  if (previo) return { quitar: () => previo.remove() };
  let abierto;
  const quitar = () => abierto?.quitar();
  abierto = panel({
    ui: 'ayuda-menu',
    titulo: TEXTOS.ayudaTitulo,
    contenedor,
    hijos: [
      el('p', { texto: TEXTOS.ayudaPregunta }),
      el('ul', { clase: 'cvdd-lista' }, items.map((i) => el('li', {}, [
        boton(i.hecho ? `${i.titulo} (${TEXTOS.ayudaHecho})` : i.titulo, `ayuda-${i.id}`, () => { quitar(); alElegir(i.id); }),
      ]))),
      el('div', { clase: 'cvdd-botones' }, [boton(TEXTOS.ayudaCerrar, 'ayuda-cerrar', quitar)]),
    ],
  });
  return { quitar };
}

// El aviso de una novedad: qué cambió, y «Ver cómo funciona» (el tour de ese journey) o «Ahora no». Cualquiera de las dos respuestas
// cierra el aviso y cuenta como vista: no vuelve a salir para esa versión. `clave` identifica qué novedad es (para saber si la que está abierta
// sigue siendo la que toca). → { quitar }
export function mostrarNovedad({ titulo, textos, alVer, alDescartar, contenedor, clave }) {
  let abierto;
  const quitar = () => abierto?.quitar();
  abierto = panel({
    ui: 'novedad',
    titulo: TEXTOS.novedadTitulo,
    contenedor,
    clave,
    hijos: [
      el('p', { texto: TEXTOS.novedadPregunta(titulo), ui: 'novedad-pregunta' }),
      ...textos.map((t) => el('p', { clase: 'cvdd-espera', texto: t, ui: 'novedad-texto' })),
      el('div', { clase: 'cvdd-botones' }, [
        boton(TEXTOS.novedadVer, 'novedad-ver', () => { quitar(); alVer(); }),
        boton(TEXTOS.novedadAhoraNo, 'novedad-despues', () => { quitar(); alDescartar(); }),
      ]),
    ],
  });
  return { quitar };
}
