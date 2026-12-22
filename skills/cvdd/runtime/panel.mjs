// Panel de la misión: lo que ve la persona después de los pasos (docs/cvdd.md §8). Solo DOM, siempre con textContent:
// el texto del journey y lo que se vio en pantalla nunca se interpretan como HTML.
import { PERSONA_MAX, validarPersona } from './nucleo.mjs';
import './estilos-mision.css';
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
  let pendiente = null; // cómo cumplir con «nada» lo que está esperando la persona (persona o elección), si hay algo
  const abrir = (titulo, hijos) => {
    panel?.remove();
    panel = el('section', { clase: 'cvdd-panel', role: 'dialog', 'aria-label': titulo, 'aria-live': 'polite', ui: 'panel' }, [el('h2', { texto: titulo }), ...hijos]);
    contenedor.append(panel);
    return panel;
  };
  // `acciones`: { descargar(), envio } (ver mision.mjs). «Descargar resultado» está siempre; el estado del envío, si lo hay.
  const cerrar = (acciones) => el('div', { clase: 'cvdd-botones' }, [
    ...(acciones?.descargar ? [Object.assign(el('button', { texto: TEXTOS.descargar, type: 'button', ui: 'descargar' }), { onclick: acciones.descargar })] : []),
    Object.assign(el('button', { texto: TEXTOS.cerrar, type: 'button', ui: 'cerrar' }), { onclick: () => panel?.remove() }),
  ]);
  const estadoDelEnvio = (acciones) => {
    if (!acciones) return [];
    const p = el('p', { ui: 'envio', 'aria-live': 'polite' });
    if (!acciones.envio) p.textContent = TEXTOS.sinReceptor;
    else {
      p.textContent = TEXTOS.enviando;
      acciones.envio.then((r) => { p.textContent = r.ok ? TEXTOS.enviado : TEXTOS.noSeEnvio(r.motivo); });
    }
    return [p];
  };

  return {
    // Quién hace la misión, antes del primer paso. → Promise<{ nombre, rol, organizacion } | null (se quitó el panel)>
    pedirPersona() {
      return new Promise((resolver) => {
        const campos = [['nombre', TEXTOS.personaNombre, 'name'], ['rol', TEXTOS.personaRol, 'organization-title'], ['organizacion', TEXTOS.personaOrganizacion, 'organization']].map(([clave, etiqueta, auto]) => ({
          clave,
          etiqueta: el('label', { texto: etiqueta, for: `cvdd-persona-${clave}` }),
          entrada: el('input', { id: `cvdd-persona-${clave}`, type: 'text', maxlength: String(PERSONA_MAX), autocomplete: auto, ui: `persona-${clave}` }),
        }));
        const error = el('p', { clase: 'cvdd-error', role: 'alert', ui: 'persona-error' });
        const enviar = (evento) => {
          evento.preventDefault();
          const v = validarPersona(Object.fromEntries(campos.map((c) => [c.clave, c.entrada.value])));
          if (!v.ok) {
            error.textContent = v.motivo;
            campos.find((c) => c.clave === v.campo)?.entrada.focus();
            return;
          }
          pendiente = null;
          panel?.remove();
          panel = null;
          resolver(v.persona);
        };
        const formulario = el('form', { ui: 'persona', novalidate: '' }, [
          ...campos.flatMap((c) => [c.etiqueta, c.entrada]),
          error,
          el('div', { clase: 'cvdd-botones' }, [el('button', { texto: TEXTOS.personaEmpezar, type: 'submit', ui: 'empezar' })]),
        ]);
        formulario.addEventListener('submit', enviar);
        pendiente = () => resolver(null);
        abrir(TEXTOS.personaTitulo, [el('p', { texto: TEXTOS.personaIntro }), formulario]);
        campos[0].entrada.focus();
      });
    },
    // → Promise<{ eleccion: 'aprobada' | 'no_es_lo_que_quiero' | null (se quitó el panel sin elegir), cita: string }>
    // «No es lo que quiero» sin cita no avanza: el feedback sin lo que dijo la persona no le sirve a BCDD.
    pedirEleccion(espera) {
      return new Promise((resolver) => {
        const cita = el('textarea', { id: 'cvdd-cita', ui: 'cita', rows: '3' });
        const aviso = el('p', { clase: 'cvdd-error', role: 'alert', ui: 'cita-error' });
        const responder = (eleccion) => { pendiente = null; resolver({ eleccion, cita: cita.value }); };
        pendiente = () => resolver({ eleccion: null, cita: '' });
        const botones = el('div', { clase: 'cvdd-botones' }, [
          Object.assign(el('button', { texto: TEXTOS.aprobar, type: 'button', ui: 'aprobar' }), { onclick: () => responder('aprobada') }),
          Object.assign(el('button', { texto: TEXTOS.noEsLoQueQuiero, type: 'button', ui: 'no-es-lo-que-quiero' }), {
            onclick: () => {
              if (cita.value.trim() === '') {
                aviso.textContent = TEXTOS.citaObligatoria;
                cita.focus();
                return;
              }
              responder('no_es_lo_que_quiero');
            },
          }),
        ]);
        abrir(TEXTOS.panelTitulo, [
          el('p', { texto: TEXTOS.panelEspera }),
          el('p', { clase: 'cvdd-espera', texto: espera, ui: 'espera' }),
          el('label', { texto: TEXTOS.panelCita, for: 'cvdd-cita' }),
          cita,
          aviso,
          botones,
        ]);
      });
    },
    // `fallas`: comprobaciones que no se cumplieron ({ ancla, tipo, texto, visto }).
    mostrarNoCumple(espera, fallas, acciones) {
      abrir(TEXTOS.noCumpleTitulo, [
        el('p', { texto: TEXTOS.noCumpleTexto }),
        el('p', { clase: 'cvdd-espera', texto: espera, ui: 'espera' }),
        el('p', { texto: TEXTOS.noCumpleVisto }),
        el('ul', {}, fallas.map((f) => el('li', {
          texto: `${f.tipo === 'contiene' ? TEXTOS.comprobacionContiene(f.texto) : TEXTOS.comprobacionNoContiene(f.texto)}; ${f.visto === null ? TEXTOS.noCumpleSinAncla : `se vio «${f.visto}»`}`,
        }))),
        ...estadoDelEnvio(acciones),
        cerrar(acciones),
      ]);
    },
    mostrarGracias(acciones) {
      abrir(TEXTOS.gracias, [...estadoDelEnvio(acciones), cerrar(acciones)]);
    },
    // Quita el panel; si la persona todavía no había respondido, lo que esperaba se cumple con «nada» (persona null, elección
    // null): nadie espera para siempre, quien lo pidió sabe que se canceló.
    quitar() {
      panel?.remove();
      panel = null;
      const cancelar = pendiente;
      pendiente = null;
      cancelar?.();
    },
  };
}
