// `cvdd sellar J-NN` (docs/cvdd.md §6.2): una persona confirma que el cambio de una regla
// fue de redacción; el sello del journey se actualiza sin tocar nada más del archivo.
import { writeFileSync } from 'node:fs';
import { cargarFuente, resolverRegla } from './fuente.mjs';
import { cargarConfig, cargarJourneys } from './journey.mjs';
import { sellosDeRN } from './sello.mjs';

const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Un sello guardado a mano puede tener cualquier texto: se busca tal cual, nunca como patrón.
const escaparRegExp = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sangria = (linea) => linea.length - linea.trimStart().length;

// Dónde empieza el comentario YAML de una línea (`#` al principio o tras un espacio, fuera de comillas), o su largo.
// Una comilla solo abre un texto al principio de un valor (tras `:`, `{`, `[`, `,`, `-` o `?`).
export function inicioComentario(linea) {
  let comilla = null;
  let previo = '';
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (comilla) {
      if (comilla === '"' && c === '\\') i++;
      // En comillas simples, `''` es una comilla escapada: el texto sigue abierto.
      else if (comilla === "'" && c === "'" && linea[i + 1] === "'") i++;
      else if (c === comilla) comilla = null;
    } else if ((c === '"' || c === "'") && (previo === '' || ':{[,-?'.includes(previo))) {
      comilla = c;
    } else if (c === '#' && (i === 0 || /\s/.test(linea[i - 1]))) {
      return i;
    }
    if (!/\s/.test(c)) previo = c;
  }
  return linea.length;
}

// Cambia el valor de `campo` en una línea: `campo: "de"` pasa a `campo: "a"`, con o sin comillas. Es el único
// camino de reemplazo, tanto para el formato en línea como para el de bloque; devuelve null si la línea no lo tiene.
// Solo mira el código de la línea: el texto de un comentario YAML (`# regla: sha256:…`) nunca cambia.
function reemplazarValor(linea, campo, de, a) {
  const fin = inicioComentario(linea);
  const codigo = linea.slice(0, fin);
  const re = new RegExp(`(\\b${campo}\\s*:\\s*["']?)${escaparRegExp(de)}`);
  return re.test(codigo) ? codigo.replace(re, (_, antes) => `${antes}${a}`) + linea.slice(fin) : null;
}

// Reescribe solo los valores sha256 de `cambios` dentro del bloque `sello:`.
// Acepta el formato en línea (`RN-02: { regla: "…" }`) y el de bloque (`RN-02:` + `regla: "…"`): en la línea de
// la RN (en línea) o en la línea de su campo (bloque), cada cambio se aplica sobre el texto ya cambiado de la línea.
function reescribir(texto, cambios) {
  const lineas = texto.split('\n');
  const ini = lineas.findIndex((l) => /^sello:\s*(#.*)?\r?$/.test(l));
  if (ini === -1) return null;
  let fin = ini + 1;
  while (fin < lineas.length && (lineas[fin].trim() === '' || sangria(lineas[fin]) > 0 || /^\s*#/.test(lineas[fin]))) fin++;
  const pendientes = new Set(cambios.map((c) => `${c.rn}/${c.campo}`));
  let rnActual = null;
  let sangriaRn = null;
  for (let i = ini + 1; i < fin; i++) {
    const l = lineas[i];
    if (l.trim() === '' || /^\s*#/.test(l)) continue;
    const m = /^(\s+)(["']?)(\S+?)\2:(\s|$)/.exec(l);
    if (!m) continue;
    if (sangriaRn === null) sangriaRn = m[1].length;
    const enLineaDeRn = m[1].length === sangriaRn;
    if (enLineaDeRn) rnActual = m[3];
    else if (m[1].length < sangriaRn) continue;
    for (const c of cambios) {
      if (c.rn !== rnActual || !(enLineaDeRn || m[3] === c.campo)) continue;
      const nueva = reemplazarValor(lineas[i], c.campo, c.de, c.a);
      if (nueva !== null) {
        lineas[i] = nueva;
        pendientes.delete(`${c.rn}/${c.campo}`);
      }
    }
  }
  return pendientes.size ? null : lineas.join('\n');
}

// Devuelve { codigo, stdout?, stderr? }: 0 = ok, 1 = no se pudo sellar.
export function sellar(raiz, id) {
  const falla = (stderr) => ({ codigo: 1, stderr: `${stderr}\n` });
  const { config, problemas } = cargarConfig(raiz);
  // Con problemas de configuración (falte algo o esté mal, aunque haya una fuente usable) no se sella nada.
  if (!config || problemas.length) return falla(problemas.map((p) => `${p.archivo}: ${p.mensaje}`).join('\n'));

  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) return falla(`${cargada.problema.archivo}: ${cargada.problema.mensaje}.`);
  const { fuente } = cargada;

  const entrada = cargarJourneys(raiz, config).find((e) => e.journey?.id === id);
  if (!entrada) return falla(`No encontré el journey ${id} en cvdd/journeys/.`);
  const j = entrada.journey;
  const rns = Array.isArray(j.contrato?.rn) ? j.contrato.rn.filter((x) => typeof x === 'string') : [];
  if (!rns.length) return falla(`${id} no cita ninguna regla: no puedo sellarlo.`);

  const cambios = [];
  for (const rn of rns) {
    const res = resolverRegla(fuente, rn);
    if (!res) return falla(`${id} cita ${rn}, que no existe en ${fuente.en}: no puedo sellarlo.`);
    const tenia = esMapa(j.sello) ? j.sello[rn] : undefined;
    if (!esMapa(tenia) || typeof tenia.regla !== 'string') return falla(`${id} no tiene sello de ${rn}: no puedo actualizarlo.`);
    const ahora = sellosDeRN(res.item);
    if (tenia.regla !== ahora.regla) cambios.push({ rn, campo: 'regla', de: tenia.regla, a: ahora.regla });
    if (tenia.ejemplo !== undefined) {
      if (ahora.ejemplo === undefined) return falla(`${id}: ${rn} ya no tiene ejemplo en ${fuente.en}; sacá «ejemplo» del sello a mano.`);
      if (tenia.ejemplo !== ahora.ejemplo) cambios.push({ rn, campo: 'ejemplo', de: tenia.ejemplo, a: ahora.ejemplo });
    }
  }

  if (!cambios.length) return { codigo: 0, stdout: `${id}: el sello ya está al día; no se cambió nada.\n` };

  const nuevo = reescribir(entrada.texto, cambios);
  if (nuevo === null) {
    return falla(`${id}: no pude reescribir el bloque «sello» de ${entrada.archivo}; escribilo en formato «RN-NN: { regla: "sha256:…" }», una regla por línea.`);
  }
  writeFileSync(entrada.abs, nuevo);
  const detalle = cambios.map((c) => `${c.rn}, ${c.campo}: ${c.de} → ${c.a}`).join('; ');
  return { codigo: 0, stdout: `${id}: sello actualizado (${detalle}).\n` };
}
