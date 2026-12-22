// Novedades para los tours de ayuda (docs/cvdd.md §7.3): de los Cambios de la fuente de reglas (cambios.mjs) a lo que lleva el
// bundle de `ayuda` y de `validacion`. Una novedad es una entrada de Cambios, que no es «(redacción)» ni una marca interna de BCDD,
// con una línea que cita una RN o un REQ que cita un journey con modo `ayuda`. Lleva un texto corto que cumple la sección 9; si el
// del contrato no la cumple (o no queda nada que decir), el texto es genérico y el build avisa. Nada del contrato viaja a
// producción: ni IDs, ni rutas (la fuente se nombra con `origenDe`), ni el texto original.
import { createHash } from 'node:crypto';
import { norm } from './contrato.mjs';
import { RE_ID } from './cambios.mjs';
import { contarPalabras, revisarTexto } from './textos.mjs';

export const MAX_TEXTOS = 3;
// Marcas de BCDD que no son un cambio de lo que la persona hace en la pantalla (Actualizar y Aprobar de BCDD).
const MARCAS_INTERNAS = ['diferencia detectada', 'contradiccion atajada', 'construido a riesgo', 'linea base'];

// Un nombre corto y estable de cada fuente (el contrato, o cada módulo de uno dividido): la memoria del navegador recuerda por él
// qué novedades vio la persona, y así no sale a producción la ruta del contrato.
export const origenDe = (ruta) => createHash('sha1').update(String(ruta)).digest('hex').slice(0, 6);

const esInterna = (item) => {
  const e = norm(item.etiqueta ?? '');
  return MARCAS_INTERNAS.some((m) => e.startsWith(m) || norm(item.texto).startsWith(m));
};

const sobrante = /^(?:[\s,;:·.\-–—]|\b(?:y|e|o)\b(?=[\s,]|$))+/i;
const colgante = /(?:\s+(?:de|del|la|el|los|las|a|al|con|en|y|e|o|que))+[\s,;:·.]*$/i;

// El texto de una línea de Cambios para la persona: sin IDs ni marcas, con un verbo delante. null si no queda nada que decir.
function textoDeLinea(item) {
  const etiqueta = norm(item.etiqueta ?? '');
  const prefijo = /nuev/.test(etiqueta) ? 'Nuevo' : /elimin/.test(etiqueta) ? 'Se quitó' : 'Cambió';
  let t = item.texto.replace(RE_ID, ' ').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  t = t.replace(sobrante, '').replace(/\s+([,;.])/g, '$1').replace(colgante, '').trim();
  if (contarPalabras(t) < 2) return null;
  return `${prefijo}: ${/[.!?…]$/.test(t) ? t : `${t}.`}`;
}

const generico = (modo, entrada) => (modo === 'propia'
  ? `Esta pantalla cambió el ${entrada.fecha}. Repasá la guía para verlo.`
  : `Esta pantalla cambió en la versión ${entrada.orden} del contrato. Repasá la guía para verlo.`);

// calcularNovedades({ fuentes, journeys, equivalencias, modo })
//   fuentes       [{ ruta, entradas }]: lo que devuelve `leerCambios` de cada archivo (el contrato, o el índice y los módulos).
//   journeys      los journeys del proyecto (validados): solo cuentan los que tienen modo `ayuda`.
//   equivalencias Map ID anterior → ID nuevo (contrato dividido): un ID viejo en un lado y el nuevo en el otro es el mismo.
// → { novedades: { ultimas, entradas } | null, avisos }. `ultimas`: la entrada más nueva de cada fuente (lo que ve primero quien nunca
// abrió la aplicación); `entradas`: [{ journey, origen, orden, textos }] por journey y orden.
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
    for (const entrada of [...lista].reverse()) {
      if (entrada.redaccion) continue;
      for (const j of ayuda) {
        const propias = citadas.get(j.id);
        const lineas = entrada.items.filter((i) => !i.redaccion && !esInterna(i) && i.citas.some((id) => propias.has(id) || propias.has(canon(id))));
        if (!lineas.length) continue;
        const textos = [];
        for (const linea of lineas) {
          const t = textoDeLinea(linea);
          if (t === null) continue;
          const problemas = revisarTexto(t);
          if (problemas.length) {
            avisos.push(`${ruta}: la novedad de ${j.id} (${modo === 'propia' ? entrada.fecha : `versión ${entrada.orden}`}) no cumple la sección 9 (${problemas.map((p) => p.replace(/\.$/, '')).join('; ')}): se muestra un texto genérico.`);
          } else if (!textos.includes(t)) textos.push(t);
        }
        if (!textos.length) textos.push(generico(modo, entrada));
        entradas.push({ journey: j.id, origen, orden: entrada.orden, textos: textos.slice(0, MAX_TEXTOS) });
      }
    }
  }
  // Por journey y por orden creciente; una versión repetida (dos ramas) se junta en una sola novedad.
  entradas.sort((a, b) => (a.journey < b.journey ? -1 : a.journey > b.journey ? 1 : a.origen < b.origen ? -1 : a.origen > b.origen ? 1 : a.orden - b.orden));
  const juntas = [];
  for (const e of entradas) {
    const previa = juntas.at(-1);
    if (previa && previa.journey === e.journey && previa.origen === e.origen && previa.orden === e.orden) {
      previa.textos = [...new Set([...previa.textos, ...e.textos])].slice(0, MAX_TEXTOS);
    } else juntas.push(e);
  }
  return { novedades: juntas.length ? { ultimas, entradas: juntas } : null, avisos };
}
