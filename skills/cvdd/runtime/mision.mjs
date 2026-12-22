// Misión de validación (docs/cvdd.md §7 modo `mision`, §8): la persona hace el recorrido guiado, la pantalla se
// comprueba sola y la misión termina en uno de los tres resultados de §8.1. Solo entra con CVDD_MODO=validacion.
// v0.2 entrega el resultado a `alTerminar`; guardar la evidencia (§8.2, §8.3) es de v0.3: aquí no se escribe nada.
import { selectorAncla } from '../scripts/playwright/traducir.mjs';
import { armarResultado, crearControlLimites, decidirResultado, esperarComprobacion } from './nucleo.mjs';
import { guiar } from './guia.mjs';
import { crearPanel } from './panel.mjs';

const leerAncla = (ancla) => document.querySelector(selectorAncla(ancla))?.textContent ?? null;

// iniciarMision(journey, opciones)
//   alTerminar(resultado)  la misión terminó: aprobada, no_cumple o no_es_lo_que_quiero (ver armarResultado).
//   alAbandonar(info)      la persona cerró la guía antes del final; no es un resultado.
//   alFriccion(items)      se pasó un límite del journey (`limites`): tiempo o errores tolerados. El tiempo es el de los
//                          pasos guiados: se detiene al terminar el último, decidir y escribir la cita no cuentan.
//   alError(error)         algo falló al cerrar la misión (comprobación, panel o `alTerminar`): se quita el panel y
//                          `terminada` se cumple con null.
//   build                  identificador del build, para la evidencia.
//   esperaMs               cuánto esperar a que la pantalla muestre el resultado del último paso (3000).
// → { terminada, cancelar }; `terminada` se cumple con el resultado, o con null si la persona abandonó o se canceló.
export function iniciarMision(journey, opciones = {}) {
  const { alTerminar, alAbandonar, alFriccion, alError, build = null, esperaMs = 3000, ahora = Date.now, contenedor = document.body } = opciones;
  if (!journey?.modos?.includes('mision')) {
    throw new Error(`El journey ${journey?.id ?? '(sin id)'} no tiene modo «mision»: no se puede hacer como misión.`);
  }
  if (!Array.isArray(journey.comprobacion) || journey.comprobacion.length === 0) {
    throw new Error(`El journey ${journey.id} no trae comprobación: sin ella no se puede decidir el resultado.`);
  }
  const control = crearControlLimites(journey.limites, ahora);
  const inicio = new Date(ahora()).toISOString();
  const panel = crearPanel(contenedor);
  let cancelada = false;
  let cancelarGuia = () => {};

  const avisarFriccion = (items) => items.length && alFriccion?.(items);
  const maxMs = typeof journey.limites?.tiempo_maximo_s === 'number' ? journey.limites.tiempo_maximo_s * 1000 : null;
  const reloj = maxMs === null ? null : setTimeout(() => avisarFriccion(control.revisar()), maxMs + 50);

  let salir = () => {};
  const terminada = new Promise((resolver) => {
    salir = (valor) => {
      clearTimeout(reloj);
      resolver(valor);
    };

    const alFin = async ({ completo, pasos }) => {
      if (cancelada) return salir(null);
      if (!completo) {
        alAbandonar?.({ cvdd: 1, modo: 'mision', journey: journey.id, pasos });
        return salir(null);
      }
      // Terminó el último paso: el tiempo de la misión se cuenta hasta aquí.
      clearTimeout(reloj);
      avisarFriccion(control.detener());
      const comprobaciones = await esperarComprobacion(journey.comprobacion, leerAncla, { esperaMs, ahora });
      if (cancelada) return salir(null); // se canceló mientras se esperaba la pantalla: no abrir ningún panel
      let eleccion;
      let cita = '';
      if (comprobaciones.every((c) => c.ok)) {
        ({ eleccion, cita } = await panel.pedirEleccion(journey.espera));
      }
      if (cancelada) return salir(null);
      const resultado = decidirResultado({ comprobaciones, eleccion });
      const cierre = control.cerrar();
      const r = armarResultado({
        journey, build, resultado, cita: resultado === 'no_cumple' ? '' : cita, comprobaciones, pasos,
        cierre, inicio, fin: new Date(ahora()).toISOString(),
      });
      if (resultado === 'no_cumple') panel.mostrarNoCumple(journey.espera, comprobaciones.filter((c) => !c.ok));
      else panel.mostrarGracias();
      alTerminar?.(r);
      return salir(r);
    };

    ({ cancelar: cancelarGuia } = guiar(journey, {
      exigirValor: true,
      ahora,
      alError: () => avisarFriccion(control.registrarError()),
      alFin: (info) => {
        alFin(info).catch((e) => {
          console.error(e);
          panel.quitar();
          alError?.(e);
          salir(null);
        });
      },
    }));
  });

  return {
    terminada,
    // Cancela la misión en cualquier momento (también con el panel de decisión abierto): quita el panel, apaga el reloj
    // y cumple `terminada` con null.
    cancelar() {
      cancelada = true;
      cancelarGuia();
      panel.quitar();
      salir(null);
    },
  };
}
