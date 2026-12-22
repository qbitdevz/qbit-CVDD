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
// → { cancelar }. Llama `alFin({ completo, pasos })` una vez, al terminar o al cerrar la guía.
export function guiar(journey, { exigirValor, cierre, alError, ahora = Date.now, alFin }) {
  const pasos = journey.pasos;
  const marcas = [];
  let inicioPaso = ahora();
  let terminado = false;

  const marcar = (indice) => {
    if (marcas.some((m) => m.indice === indice)) return;
    marcas.push({ indice, ancla: pasos[indice].ancla, evento: pasos[indice].evento, ms: ahora() - inicioPaso });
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
    onHighlighted: () => {
      inicioPaso = ahora();
    },
    onNextClick: (_el, _paso, { driver: d, index }) => {
      if (index < pasos.length) marcar(index);
      d.moveNext();
    },
    onDestroyed: (_el, _paso, { reason }) => {
      if (terminado) return;
      terminado = true;
      alFin({ completo: reason === 'done', pasos: marcas.map(({ indice, ...m }) => m) });
    },
  });
  guia.drive();

  return { cancelar: () => (guia.isActive() ? guia.destroy() : undefined) };
}
