// Panel de la misión: lo que ve la persona después de los pasos (docs/cvdd.md §8). Solo DOM, siempre con textContent:
// el texto del journey y lo que se vio en pantalla nunca se interpretan como HTML.
import { TEXTOS_MISION as TEXTOS } from './textos-mision.mjs';

function el(etiqueta, { texto, clase, ui, ...atributos } = {}, hijos = []) {
  const n = document.createElement(etiqueta);
  if (texto !== undefined) n.textContent = texto;
  if (clase) n.className = clase;
  if (ui) n.dataset.cvddUi = ui;
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  n.append(...hijos);
  return n;
}

export function crearPanel(contenedor = document.body) {
  let panel = null;
  let pendiente = null; // resolver de la elección que está esperando la persona, si hay una
  const abrir = (titulo, hijos) => {
    panel?.remove();
    panel = el('section', { clase: 'cvdd-panel', role: 'dialog', 'aria-label': titulo, 'aria-live': 'polite', ui: 'panel' }, [el('h2', { texto: titulo }), ...hijos]);
    contenedor.append(panel);
    return panel;
  };
  const cerrar = () => el('div', { clase: 'cvdd-botones' }, [
    Object.assign(el('button', { texto: TEXTOS.cerrar, type: 'button', ui: 'cerrar' }), { onclick: () => panel?.remove() }),
  ]);

  return {
    // → Promise<{ eleccion: 'aprobada' | 'no_es_lo_que_quiero' | null (se quitó el panel sin elegir), cita: string }>
    pedirEleccion(espera) {
      return new Promise((resolver) => {
        const cita = el('textarea', { id: 'cvdd-cita', ui: 'cita', rows: '3' });
        const responder = (eleccion) => { pendiente = null; resolver({ eleccion, cita: cita.value }); };
        pendiente = resolver;
        const botones = el('div', { clase: 'cvdd-botones' }, [
          Object.assign(el('button', { texto: TEXTOS.aprobar, type: 'button', ui: 'aprobar' }), { onclick: () => responder('aprobada') }),
          Object.assign(el('button', { texto: TEXTOS.noEsLoQueQuiero, type: 'button', ui: 'no-es-lo-que-quiero' }), { onclick: () => responder('no_es_lo_que_quiero') }),
        ]);
        abrir(TEXTOS.panelTitulo, [
          el('p', { texto: TEXTOS.panelEspera }),
          el('p', { clase: 'cvdd-espera', texto: espera, ui: 'espera' }),
          el('label', { texto: TEXTOS.panelCita, for: 'cvdd-cita' }),
          cita,
          botones,
        ]);
      });
    },
    // `fallas`: comprobaciones que no se cumplieron ({ ancla, tipo, texto, visto }).
    mostrarNoCumple(espera, fallas) {
      abrir(TEXTOS.noCumpleTitulo, [
        el('p', { texto: TEXTOS.noCumpleTexto }),
        el('p', { clase: 'cvdd-espera', texto: espera, ui: 'espera' }),
        el('p', { texto: TEXTOS.noCumpleVisto }),
        el('ul', {}, fallas.map((f) => el('li', {
          texto: `${f.tipo === 'contiene' ? TEXTOS.comprobacionContiene(f.texto) : TEXTOS.comprobacionNoContiene(f.texto)}; ${f.visto === null ? TEXTOS.noCumpleSinAncla : `se vio «${f.visto}»`}`,
        }))),
        cerrar(),
      ]);
    },
    mostrarGracias() {
      abrir(TEXTOS.gracias, [cerrar()]);
    },
    // Quita el panel; si la persona todavía no había elegido, la elección se cumple con `eleccion: null` (nadie la espera
    // para siempre: quien la pidió sabe que se canceló).
    quitar() {
      panel?.remove();
      panel = null;
      pendiente?.({ eleccion: null, cita: '' });
      pendiente = null;
    },
  };
}
