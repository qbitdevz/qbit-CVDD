// Recorrido guiado sobre Driver.js, común al tour de ayuda y a la misión (docs/cvdd.md §5.2, §7).
// Resalta el ancla de cada paso (`data-cvdd-id`) con el texto del journey y avanza cuando pasa el `evento` del paso:
// `click` → un clic en el ancla, `cambio` → un cambio en el ancla (con `valor`), `visible` → el botón «Siguiente».
// Es la única parte del runtime que conoce Driver.js; no escribe nada fuera de la pantalla.
import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import './estilos.css';
import { selectorAncla } from '../scripts/playwright/traducir.mjs';
import { descripcionPaso, escaparHtml, instruccionPaso, valorCoincide } from './nucleo.mjs';
import { TEXTOS } from './textos.mjs';

// Cuánto espera Driver a que aparezca el ancla de un paso (por ejemplo, un formulario que se abre con el paso anterior).
const ESPERA_ANCLA_MS = 8000;

// Lo que la persona eligió o escribió en el ancla, para compararlo con el `valor` del paso.
function actual(el) {
  const opcion = el.selectedOptions?.[0];
  return { value: el.value ?? '', texto: opcion ? opcion.textContent : '' };
}

// `exigirValor`: en la misión el cambio solo cuenta si es el `valor` del paso (la comprobación depende de eso); en
// el tour cualquier cambio sirve y el valor es solo una ayuda.
// `cierre`: texto de una última pantalla (el tour muestra lo que tenía que verse).
// `intro`: { titulo, texto, boton } una primera pantalla sin ancla (el tour de una novedad dice qué cambió antes de empezar); no es un paso.
// `alIniciar()` cuando la guía empieza y `alPaso({ indice, ancla, evento, ms })` cada vez que se cumple el evento de un paso (`ms`: lo
// que tardó, desde que se lo mostró): es lo que usa la telemetría (docs/cvdd.md §10); nunca reciben lo que la persona eligió o escribió.
// → { cancelar }. Llama `alFin({ completo, pasos, enIntro })` una vez, al terminar o al cerrar la guía (`enIntro`: se cerró en la pantalla
// inicial, antes de tocar ningún paso).
export function guiar(journey, { exigirValor, cierre, intro, alError, ahora = Date.now, alIniciar, alPaso, alFin }) {
  const pasos = journey.pasos;
  const marcas = [];
  const desplazo = intro ? 1 : 0;
  let inicioPaso = ahora();
  let terminado = false;
  let indiceActual = 0; // índice de Driver de la pantalla que se ve

  const marcar = (indice) => {
    if (marcas.some((m) => m.indice === indice)) return;
    const marca = { indice, ancla: pasos[indice].ancla, evento: pasos[indice].evento, ms: ahora() - inicioPaso };
    marcas.push(marca);
    alPaso?.(marca);
  };

  const pasoDriver = (paso, i) => {
    const texto = descripcionPaso(paso, i, pasos.length);
    const instruccion = instruccionPaso(paso);
    const base = {
      element: selectorAncla(paso.ancla),
      waitForElement: ESPERA_ANCLA_MS,
      popover: {
        title: texto.titulo,
        description: texto.descripcion,
        ...(instruccion ? { instruction: instruccion } : {}),
        showButtons: paso.evento === 'visible' ? ['next', 'close'] : ['close'],
      },
    };
    if (paso.evento === 'click') return { ...base, advanceOn: 'click' };
    if (paso.evento === 'cambio') {
      return {
        ...base,
        advanceOn: {
          event: 'change',
          when: (el, _paso, { driver: d }) => {
            if (!exigirValor || valorCoincide(paso.valor, actual(el))) return true;
            alError?.();
            d.nudge(TEXTOS.valorIncorrecto(escaparHtml(paso.valor))); // Driver pone el aviso como HTML
            return false;
          },
        },
      };
    }
    return base;
  };

  const steps = pasos.map(pasoDriver);
  if (intro) {
    steps.unshift({ popover: { title: intro.titulo, description: escaparHtml(intro.texto), showButtons: ['next', 'close'], nextBtnText: intro.boton ?? TEXTOS.siguiente } });
  }
  if (cierre) {
    steps.push({ popover: { title: TEXTOS.cierreTitulo, description: escaparHtml(cierre), showButtons: ['next'], doneBtnText: TEXTOS.listo } });
  }

  const guia = driver({
    steps,
    allowClose: true,
    overlayClickBehavior: 'none',
    overlayOpacity: 0.55,
    nextBtnText: TEXTOS.siguiente,
    doneBtnText: TEXTOS.listo,
    closeBtnLabel: TEXTOS.cerrarGuia,
    onHighlighted: (_el, _paso, { index }) => {
      inicioPaso = ahora();
      indiceActual = index ?? indiceActual;
    },
    onNextClick: (_el, _paso, { driver: d, index }) => {
      const i = index - desplazo;
      if (i >= 0 && i < pasos.length) marcar(i);
      d.moveNext();
    },
    onDestroyed: (_el, _paso, { reason, index }) => {
      if (terminado) return;
      terminado = true;
      // La pantalla en que estaba la persona es la que dice Driver al cerrar (`index`), no la última que terminó de resaltar: si cierra la guía
      // justo después de «Empezar», el primer paso todavía no terminó de resaltarse y no por eso se cerró la pantalla inicial.
      const pantalla = index ?? indiceActual;
      alFin({ completo: reason === 'done', pasos: marcas.map(({ indice, ...m }) => m), ...(intro && pantalla === 0 && marcas.length === 0 ? { enIntro: true } : {}) });
    },
  });
  guia.drive();
  alIniciar?.();

  return { cancelar: () => (guia.isActive() ? guia.destroy() : undefined) };
}
