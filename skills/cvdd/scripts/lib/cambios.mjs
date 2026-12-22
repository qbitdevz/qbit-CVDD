// Lee la sección «Cambios» de una fuente de reglas — solo lectura — para armar los tours de novedades (docs/cvdd.md §7.3).
//   · Contrato BCDD (`bcdd/contrato.md`, sección 5, `## Cambios` o `## Changes`): el formato que documenta BCDD
//     (references/redaccion.md y modos.md, Actualizar): una entrada por versión, la más nueva arriba,
//         ### v2 — 2026-03-18 — reunión de seguimiento del 17/03
//         - **Regla modificada:** RN-02, antes «…», ahora «…».
//         - **Modificado:** REQ-03, pasa de aviso a aprobación obligatoria.
//     con las marcas «(redacción)» (cambio solo de forma), «Diferencia detectada» y «Contradicción atajada». «(redacción)»
//     va en el título de la entrada (toda la entrada) o en una línea (solo esa línea).
//   · `cvdd/reglas.md` (modo propia, `## Cambios`): una línea por cambio que empieza con su fecha (`- 2026-12-10 · alta de RN-01 …`,
//     también en tabla, con un `vN` antes de la fecha si lo lleva). Es lo que pide §4.2: «cada cambio deja una línea».
// Lo que no se entiende se avisa (`avisos`) y se salta: nunca lanza ni corta un build. Un aviso nombra solo el número de línea (el archivo lo agrega
// quien llama): nunca repite texto de los Cambios, que puede llevar nombres o correos y los avisos llegan a los registros de CI.
// → { entradas, avisos }. Cada entrada: { orden, version, fecha, titulo, redaccion, items: [{ etiqueta, texto, citas, redaccion, linea }] },
// la más nueva primero. `linea` es el número de línea del archivo (desde 1; una línea continuada con sangría cuenta desde donde empieza):
// es lo único de una línea que puede nombrar un aviso del build. El `texto` de las líneas es para leer los Cambios, nunca para el bundle. `orden` es lo que se compara para saber qué es más nuevo: la versión (BCDD) o la fecha AAAAMMDD (reglas.md).
import { norm } from './contrato.mjs';

export const RE_ID = /(?<![A-Za-z0-9-])(?:[A-Z]{2,5}-)?(?:RN|REQ)-\d+(?![A-Za-z0-9])/g;
const RE_REDACCION = /\(\s*redacci[oó]n\s*\)/i;
const TITULOS = ['cambios', 'changes'];

// Los bloques de código y los comentarios se vacían pero dejan sus saltos de línea: el número de línea de lo que sigue es el del archivo.
const sinSaltos = (bloque) => bloque.replace(/[^\n]/g, '');
const lineasLimpias = (texto) => String(texto)
  .replace(/^﻿/, '')
  .normalize('NFC')
  .replace(/```[\s\S]*?```/g, sinSaltos)
  .replace(/<!--[\s\S]*?-->/g, sinSaltos)
  // Solo `\n` (y `\r\n`) termina una línea: así el número de línea que nombra un aviso es el del archivo. U+2028, U+2029, U+0085 (y `\r`, `\v`,
  // `\f`) son un carácter más de la línea: no la parten ni corren la numeración (el resto de la línea se lee como parte de ella).
  .split(/\r?\n/);

const nivel = (l) => /^(#{1,6})\s+\S/.exec(l)?.[1].length ?? 0;
const tituloDe = (l) => l.replace(/^#+\s+/, '').replace(/\s+#+\s*$/, '').trim();

// Las líneas de la sección «Cambios» (sin el encabezado) y el número de línea (desde 1) de la primera. null si no está. En un contrato BCDD también vale «## 5. …» aunque
// el título esté en otro idioma: BCDD fija la numeración de las secciones.
function seccion(lineas, modo) {
  const en = lineas.findIndex((l) => {
    const n = nivel(l);
    if (!n || n > 2) return false;
    const titulo = tituloDe(l);
    return TITULOS.includes(norm(titulo.replace(/^\d+(\.\d+)*\.?\s*/, ''))) || (modo === 'bcdd' && /^5\.?\s/.test(titulo));
  });
  if (en < 0) return null;
  const tope = nivel(lineas[en]);
  const cuerpo = [];
  for (let i = en + 1; i < lineas.length; i++) {
    if (nivel(lineas[i]) && nivel(lineas[i]) <= tope) break;
    cuerpo.push(lineas[i]);
  }
  return { cuerpo, desde: en + 2 };
}

const citasDe = (texto) => [...new Set(texto.match(RE_ID) ?? [])];

// «**Regla modificada:** RN-02, …» o «Nuevo: REQ-04 …» → { etiqueta, texto }; sin etiqueta, etiqueta null.
function partirEtiqueta(crudo) {
  const negrita = /^\*\*([^*]{1,60}?)\*\*\s*:?\s*(.*)$/s.exec(crudo);
  if (negrita) return { etiqueta: negrita[1].replace(/\s*:\s*$/, '').trim(), texto: negrita[2].trim() };
  const simple = /^([^:\n]{1,40}):\s+(.*)$/s.exec(crudo);
  if (simple && simple[1].trim().split(/\s+/).length <= 5 && !citasDe(simple[1]).length) return { etiqueta: simple[1].trim(), texto: simple[2].trim() };
  return { etiqueta: null, texto: crudo };
}

function item(crudo, linea) {
  const { etiqueta, texto } = partirEtiqueta(crudo.trim());
  return { etiqueta, texto, citas: citasDe(texto), redaccion: RE_REDACCION.test(crudo), linea };
}

const RE_VERSION = /^v(\d+)\b\s*(?:[—–-]+\s*)?(\d{4}-\d{2}-\d{2})?\s*(?:[—–-]+\s*)?(.*)$/is;

function entradasBcdd({ cuerpo, desde }, avisos) {
  const entradas = [];
  let actual = null; // la entrada que se está leyendo; null mientras no hubo ninguna; 'ignorar' tras una que no se entendió
  let ultimo = null; // el último item, por si la línea siguiente lo continúa
  let fuera = null; // el número de línea del primer texto fuera de una entrada
  for (const [i, linea] of cuerpo.entries()) {
    const numero = desde + i;
    if (nivel(linea) === 3) {
      const titulo = tituloDe(linea);
      const m = RE_VERSION.exec(titulo);
      ultimo = null;
      if (!m) {
        avisos.push(`Cambios: no entendí la entrada de la línea ${numero} (tiene que ser «### vN — fecha — motivo»): no se usa para las novedades.`);
        actual = 'ignorar';
        continue;
      }
      const version = Number(m[1]);
      actual = { orden: version, version, fecha: m[2] ?? null, titulo: m[3].trim(), redaccion: RE_REDACCION.test(titulo), items: [] };
      entradas.push(actual);
      continue;
    }
    if (!linea.trim() || nivel(linea)) continue;
    if (actual === 'ignorar') continue;
    if (actual === null) {
      fuera ??= numero;
      continue;
    }
    const lista = /^\s{0,1}[-*+]\s+(.*)$/s.exec(linea);
    if (lista) {
      ultimo = { crudo: lista[1], entrada: actual, numero };
      actual.items.push(item(lista[1], numero));
      ultimo.indice = actual.items.length - 1;
    } else if (ultimo && /^\s+\S/.test(linea)) {
      // Continuación sangrada de la línea anterior.
      ultimo.crudo = `${ultimo.crudo} ${linea.trim()}`;
      ultimo.entrada.items[ultimo.indice] = item(ultimo.crudo, ultimo.numero);
    } else {
      actual.items.push(item(linea, numero));
      ultimo = { crudo: linea.trim(), entrada: actual, indice: actual.items.length - 1, numero };
    }
  }
  if (fuera !== null) avisos.push(`Cambios: hay texto fuera de una entrada «### vN» (en la línea ${fuera}): no se usa para las novedades.`);
  return entradas;
}

const RE_LINEA_PROPIA = /^(?:v(\d+)\s*[·—–:|-]*\s*)?(\d{4})-(\d{2})-(\d{2})\b\s*[·—–:|-]*\s*(.*)$/is;
const esSeparador = (cs) => cs.length > 0 && cs.every((c) => /^:?-{2,}:?$/.test(c));
const celdas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

function entradasPropia({ cuerpo, desde }, avisos) {
  const entradas = [];
  for (let i = 0; i < cuerpo.length; i++) {
    const crudo = cuerpo[i].trim();
    if (!crudo || nivel(crudo)) continue;
    let linea = crudo;
    if (crudo.startsWith('|')) {
      const cs = celdas(crudo);
      if (esSeparador(cs)) continue;
      if (i + 1 < cuerpo.length && cuerpo[i + 1].trim().startsWith('|') && esSeparador(celdas(cuerpo[i + 1]))) continue; // encabezado de la tabla
      linea = cs.filter(Boolean).join(' · ');
    } else linea = crudo.replace(/^[-*+]\s+/, '');
    const m = RE_LINEA_PROPIA.exec(linea);
    const mes = m ? Number(m[3]) : 0;
    const dia = m ? Number(m[4]) : 0;
    if (!m || mes < 1 || mes > 12 || dia < 1 || dia > 31) {
      avisos.push(`Cambios: no entendí la línea ${desde + i} (tiene que empezar con la fecha AAAA-MM-DD): no se usa para las novedades.`);
      continue;
    }
    const it = item(m[5], desde + i);
    it.redaccion = RE_REDACCION.test(linea);
    entradas.push({
      orden: Number(`${m[2]}${m[3]}${m[4]}`), version: m[1] === undefined ? null : Number(m[1]), fecha: `${m[2]}-${m[3]}-${m[4]}`, titulo: '',
      redaccion: it.redaccion, items: [it],
    });
  }
  return entradas;
}

export function leerCambios(texto, { modo = 'bcdd' } = {}) {
  const avisos = [];
  const encontrada = seccion(lineasLimpias(texto), modo);
  if (encontrada === null) {
    avisos.push(`Cambios: no encontré la sección «Cambios» (${modo === 'bcdd' ? 'en el contrato es la sección 5' : 'en reglas.md es «## Cambios»'}).`);
    return { entradas: [], avisos };
  }
  const entradas = modo === 'bcdd' ? entradasBcdd(encontrada, avisos) : entradasPropia(encontrada, avisos);
  // La más nueva primero; a igual orden, como están en el archivo.
  entradas.sort((a, b) => b.orden - a.orden);
  return { entradas, avisos };
}
