// Novedades para los tours de ayuda (docs/cvdd.md §7.3): de los Cambios de la fuente de reglas (cambios.mjs) a lo que lleva el bundle de
// `ayuda` y de `validacion`. Privado por construcción (S13): de los Cambios solo sale QUÉ journeys de `ayuda` tienen una novedad y de QUÉ
// versión; ningún texto de Cambios llega a un bundle (ni la descripción, ni nombres, correos, medios o fechas de aprobación, ni IDs ni rutas).
// Cada novedad es { journey, origen, orden } y, si el equipo escribió uno en el journey (`novedades: { <versión>: "<texto>" }`), su `texto`.
// Sin `texto`, la tarjeta es una plantilla fija con el `titulo` del journey (runtime/textos.mjs).
import { createHash } from 'node:crypto';
import { norm } from './contrato.mjs';
import { motivoDatosDePersona } from './textos.mjs';

// Marcas de BCDD que no son un cambio de lo que la persona hace en la pantalla (Actualizar y Aprobar de BCDD).
const MARCAS_INTERNAS = ['diferencia detectada', 'contradiccion atajada', 'construido a riesgo', 'linea base'];
// Las etiquetas con que BCDD escribe un cambio en el contrato (references/modos.md, Actualizar: Nuevo, Modificado, Eliminado, pasa a fuera de
// alcance; redaccion.md y el contrato de ejemplo: «Regla modificada»), sin tildes ni mayúsculas. BCDD no define marcas en inglés: una
// entrada en inglés no da novedades. Una línea con otra etiqueta o sin ella no genera novedad, y si cita lo que muestra un journey de ayuda,
// el build lo avisa (con su número de línea).
const ETIQUETAS_DE_CAMBIO = /^(?:(?:regla|requisito)\s+)?(?:nuev[oa]|modificad[oa]|eliminad[oa])$|^pasa a fuera de alcance$/;
// Lo que BCDD anota y no es un cambio (la aprobación del equipo o del cliente, la entrega): se salta sin avisar.
const NO_ES_CAMBIO = /^(?:aprobad|aprobaci|entregad|entrega\b|confirmad)/;
// En reglas.md las líneas no llevan etiqueta: una aprobación, una entrega o una confirmación se reconoce por cómo empieza (ya sin tildes:
// «Aprobó», «Entregó» y «Confirmó» llegan acá como «aprobo», «entrego» y «confirmo»).
const NO_ES_CAMBIO_PROPIA = /^(?:aprobad[oa]|aprobo|entregad[oa]|entrego|confirmad[oa]|confirmo|aprobacion\s+(?:del\s+(?:cliente|equipo)|por\s+el\s+cliente)|entrega\s+(?:confirmada|al\s+cliente))(?![a-z])/;

// Un nombre corto y estable de cada fuente (el contrato, o cada módulo de uno dividido): la memoria del navegador recuerda por él
// qué novedades vio la persona, y así no sale a producción la ruta del contrato.
export const origenDe = (ruta) => createHash('sha1').update(String(ruta)).digest('hex').slice(0, 6);

const esInterna = (item) => {
  const e = norm(item.etiqueta ?? '');
  return MARCAS_INTERNAS.some((m) => e.startsWith(m) || norm(item.texto).startsWith(m));
};

// ¿Es una línea de cambio de lo que la persona hace en la pantalla? En un contrato BCDD, solo con una de las etiquetas de cambio; en reglas.md
// (sin etiquetas), si no es una aprobación, una entrega ni una confirmación. Solo se mira cómo es la línea: su texto no se usa para nada más.
function esCambio(item, modo) {
  if (esInterna(item)) return false;
  if (modo === 'propia') return !NO_ES_CAMBIO_PROPIA.test(norm(`${item.etiqueta ?? ''} ${item.texto}`.trim()));
  return ETIQUETAS_DE_CAMBIO.test(norm(item.etiqueta ?? ''));
}

// Una línea de un contrato BCDD que no es un cambio pero tampoco una marca o un registro conocido de BCDD: una etiqueta rara o ninguna.
const esDesconocida = (item) => !esInterna(item) && !NO_ES_CAMBIO.test(norm(item.etiqueta ?? ''));

// Las claves con que el equipo puede haber escrito el texto de esta entrada en `novedades` del journey: la versión del contrato (BCDD) o, en
// reglas.md, la fecha de la línea o su «vN».
const clavesDe = (entrada, modo) => (modo === 'propia' ? [entrada.fecha, entrada.version === null ? null : String(entrada.version)] : [String(entrada.orden)]).filter(Boolean);

function textoDelEquipo(journey, entrada, modo) {
  const mapa = journey.novedades;
  if (mapa === null || typeof mapa !== 'object' || Array.isArray(mapa)) return undefined;
  for (const clave of clavesDe(entrada, modo)) {
    if (Object.hasOwn(mapa, clave) && typeof mapa[clave] === 'string' && mapa[clave].trim() !== '') return mapa[clave].trim();
  }
  return undefined;
}

// Avisos del texto que el equipo escribe en `novedades` (va a producción tal cual): lo mismo que avisa el lint, sin repetir el texto.
export function avisosDeTextosDelEquipo(journeys) {
  const avisos = [];
  for (const j of journeys) {
    if (!j?.modos?.includes('ayuda') || j.novedades === null || typeof j.novedades !== 'object') continue;
    for (const [clave, texto] of Object.entries(j.novedades)) {
      const motivo = typeof texto === 'string' ? motivoDatosDePersona(texto) : '';
      if (motivo) avisos.push(`${j.id}: «novedades.${clave}» se ve en producción y no debería llevar datos de una persona (${motivo}): sacalos.`);
    }
  }
  return avisos;
}

// calcularNovedades({ fuentes, journeys, equivalencias, modo })
//   fuentes       [{ ruta, entradas }]: lo que devuelve `leerCambios` de cada archivo (el contrato, o el índice y los módulos).
//   journeys      los journeys del proyecto (validados): solo cuentan los que tienen modo `ayuda`.
//   equivalencias Map ID anterior → ID nuevo (contrato dividido): un ID viejo en un lado y el nuevo en el otro es el mismo.
// → { novedades: { ultimas, entradas } | null, avisos }. `ultimas`: la entrada más nueva de cada fuente (lo que ve primero quien nunca
// abrió la aplicación); `entradas`: [{ journey, origen, orden, texto? }] por journey y orden.
export function calcularNovedades({ fuentes, journeys, equivalencias = new Map(), modo = 'bcdd' }) {
  const avisos = [];
  const canon = (id) => equivalencias.get(id) ?? id;
  const ayuda = journeys.filter((j) => j?.modos?.includes('ayuda') && typeof j.id === 'string');
  const citadas = new Map(ayuda.map((j) => {
    const c = j.contrato ?? {};
    const ids = [...(Array.isArray(c.rn) ? c.rn : []), ...(typeof c.req === 'string' ? [c.req] : [])];
    return [j.id, new Set(ids.flatMap((id) => [id, canon(id)]))];
  }));
  const ultimas = {};
  const entradas = [];
  for (const { ruta, entradas: lista } of fuentes) {
    const origen = origenDe(ruta);
    if (lista.length) ultimas[origen] = Math.max(...lista.map((e) => e.orden));
    const avisadas = new Set();
    for (const entrada of [...lista].reverse()) {
      if (entrada.redaccion) continue;
      for (const j of ayuda) {
        const propias = citadas.get(j.id);
        const citan = entrada.items.filter((i) => !i.redaccion && i.citas.some((id) => propias.has(id) || propias.has(canon(id))));
        if (modo === 'bcdd') {
          for (const dudosa of citan.filter((i) => !esCambio(i, modo) && esDesconocida(i))) {
            const clave = `${j.id}:${dudosa.linea}`;
            if (avisadas.has(clave)) continue;
            avisadas.add(clave);
            avisos.push(`${ruta}: Cambios: la línea ${dudosa.linea} cita lo que muestra ${j.id} pero no lleva una etiqueta de cambio de BCDD (Nuevo, Modificado, Eliminado, Regla modificada…): no genera novedad (si es un cambio, usá una de esas etiquetas).`);
          }
        }
        if (!citan.some((i) => esCambio(i, modo))) continue;
        const texto = textoDelEquipo(j, entrada, modo);
        entradas.push({ journey: j.id, origen, orden: entrada.orden, ...(texto === undefined ? {} : { texto }) });
      }
    }
  }
  // Por journey y por orden creciente; una versión repetida (dos ramas) se junta en una sola novedad (queda el primer texto del equipo).
  entradas.sort((a, b) => (a.journey < b.journey ? -1 : a.journey > b.journey ? 1 : a.origen < b.origen ? -1 : a.origen > b.origen ? 1 : a.orden - b.orden));
  const juntas = [];
  for (const e of entradas) {
    const previa = juntas.at(-1);
    if (previa && previa.journey === e.journey && previa.origen === e.origen && previa.orden === e.orden) {
      if (previa.texto === undefined && e.texto !== undefined) previa.texto = e.texto;
    } else juntas.push(e);
  }
  return { novedades: juntas.length ? { ultimas, entradas: juntas } : null, avisos };
}
