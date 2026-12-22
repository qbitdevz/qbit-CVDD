// Misión de validación (docs/cvdd.md §7 modo `mision`, §8): la persona hace el recorrido guiado, la pantalla se
// comprueba sola y la misión termina en uno de los tres resultados de §8.1. Solo entra con CVDD_MODO=validacion.
// El resultado llega a `alTerminar`, se envía al receptor de la sesión (si el enlace lo trae) y siempre se puede descargar
// («Descargar resultado»): lo guarda `mision.mjs` con `registrarResultado` (§8.2, §8.3). Aquí no se escribe ningún archivo.
import { selectorAncla } from '../scripts/playwright/traducir.mjs';
import { armarResultado, crearControlLimites, decidirResultado, esperarComprobacion } from './nucleo.mjs';
import { guiar } from './guia.mjs';
import { crearPanel } from './panel.mjs';
import { descargarResultado, enviarResultado, fechaLocal, leerTransporte } from './transporte.mjs';

const leerAncla = (ancla) => document.querySelector(selectorAncla(ancla))?.textContent ?? null;

// iniciarMision(journey, opciones)
//   alTerminar(resultado)  la misión terminó: aprobada, no_cumple o no_es_lo_que_quiero (ver armarResultado).
//   alAbandonar(info)      la persona cerró la guía antes del final; no es un resultado.
//   alFriccion(items)      se pasó un límite del journey (`limites`): tiempo o errores tolerados. El tiempo es el de los
//                          pasos guiados: se detiene al terminar el último, decidir y escribir la cita no cuentan.
//   alError(error)         algo falló al cerrar la misión (comprobación, panel o `alTerminar`): se quita el panel y
//                          `terminada` se cumple con null.
//   alIniciar(), alPaso(marca)  la guía empezó / se cumplió un paso (con lo que tardó): los ganchos de la telemetría (§10).
//   alEnvio({ ok, motivo? }) terminó el envío del resultado al receptor de la sesión (solo si hay receptor).
//   build, entorno         identificador del build y entorno para el que se compiló, para la evidencia.
//   receptor, espacio      { url, token } del receptor de la sesión y el espacio de prueba de esta misión; si no se dan, salen del
//                          fragmento de la dirección (#cvdd-receptor=…&cvdd-token=…&cvdd-espacio=…, ver transporte.mjs).
//   enviar(resultado)      cómo se envía (por defecto, POST al receptor); descargar(resultado), cómo se descarga.
//   Antes del primer paso la misión pregunta nombre, rol y organización de quien la hace: van en el resultado (`persona`).
//   esperaMs               cuánto esperar a que la pantalla muestre el resultado del último paso (3000).
// → { terminada, cancelar }; `terminada` se cumple con el resultado, o con null si la persona abandonó o se canceló.
export function iniciarMision(journey, opciones = {}) {
  const { alTerminar, alAbandonar, alFriccion, alError, alEnvio, alIniciar, alPaso, build = null, entorno, esperaMs = 3000, ahora = Date.now, contenedor = document.body, descargar = descargarResultado } = opciones;
  if (!journey?.modos?.includes('mision')) {
    throw new Error(`El journey ${journey?.id ?? '(sin id)'} no tiene modo «mision»: no se puede hacer como misión.`);
  }
  if (!Array.isArray(journey.comprobacion) || journey.comprobacion.length === 0) {
    throw new Error(`El journey ${journey.id} no trae comprobación: sin ella no se puede decidir el resultado.`);
  }
  const delEnlace = leerTransporte(globalThis.location?.hash);
  const receptor = opciones.receptor !== undefined ? opciones.receptor : delEnlace.receptor;
  const espacio = opciones.espacio !== undefined ? opciones.espacio : delEnlace.espacio;
  const enviar = opciones.enviar ?? (receptor ? (r) => enviarResultado({ receptor: receptor.url, token: receptor.token, resultado: r }) : null);
  const panel = crearPanel(contenedor);
  let cancelada = false;
  let cancelarGuia = () => {};
  let control = null;
  let reloj = null;

  const avisarFriccion = (items) => items.length && alFriccion?.(items);
  const maxMs = typeof journey.limites?.tiempo_maximo_s === 'number' ? journey.limites.tiempo_maximo_s * 1000 : null;

  let salir = () => {};
  const terminada = new Promise((resolver) => {
    salir = (valor) => {
      clearTimeout(reloj);
      resolver(valor);
    };

    const alFin = async ({ completo, pasos }, persona, inicio) => {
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
      const fin = new Date(ahora());
      const r = armarResultado({
        journey, build, resultado, cita: resultado === 'no_cumple' ? '' : cita, comprobaciones, pasos,
        cierre, inicio, fin: fin.toISOString(), persona, entorno, espacio, fecha: fechaLocal(fin),
      });
      // El envío empieza ya; la persona ve cómo va y siempre puede descargar el resultado.
      const envio = enviar ? Promise.resolve().then(() => enviar(r)).catch(() => ({ ok: false, motivo: 'falló el envío' })) : null;
      const acciones = { descargar: () => descargar(r), envio };
      if (resultado === 'no_cumple') panel.mostrarNoCumple(journey.espera, comprobaciones.filter((c) => !c.ok), acciones);
      else panel.mostrarGracias(acciones);
      envio?.then((e) => alEnvio?.(e));
      alTerminar?.(r);
      return salir(r);
    };

    // La guía empieza cuando la persona dijo quién es: el reloj de los límites también.
    const empezar = (persona) => {
      control = crearControlLimites(journey.limites, ahora);
      const inicio = new Date(ahora()).toISOString();
      reloj = maxMs === null ? null : setTimeout(() => avisarFriccion(control.revisar()), maxMs + 50);
      ({ cancelar: cancelarGuia } = guiar(journey, {
        exigirValor: true,
        ahora,
        alIniciar,
        alPaso,
        alError: () => avisarFriccion(control.registrarError()),
        alFin: (info) => {
          alFin(info, persona, inicio).catch((e) => {
            console.error(e);
            panel.quitar();
            alError?.(e);
            salir(null);
          });
        },
      }));
    };

    // Si algo falla al empezar (o al preguntar quién es la persona) la página no se queda en blanco ni `terminada` colgada: se quita el
    // panel, se avisa con `alError` y se cumple con null, como cuando falla el cierre de la misión.
    panel.pedirPersona().then((persona) => {
      if (cancelada || persona === null) return salir(null);
      return empezar(persona);
    }).catch((e) => {
      console.error(e);
      panel.quitar();
      alError?.(e);
      salir(null);
    });
  });

  return {
    terminada,
    // Cancela la misión en cualquier momento (también con el panel de decisión o el de la persona abiertos): quita el panel,
    // apaga el reloj y cumple `terminada` con null.
    cancelar() {
      cancelada = true;
      cancelarGuia();
      panel.quitar();
      salir(null);
    },
  };
}
