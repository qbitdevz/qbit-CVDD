// `cvdd sellar J-NN` (docs/cvdd.md §6.2): una persona confirma que el cambio de una regla
// fue de redacción; el sello del journey se actualiza sin tocar nada más del archivo.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContrato, ContratoError } from './contrato.mjs';
import { cargarConfig, cargarJourneys, RUTA_CONFIG } from './journey.mjs';
import { sellosDeRN } from './sello.mjs';

const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sangria = (linea) => linea.length - linea.trimStart().length;

// Reescribe solo los valores sha256 de `cambios` dentro del bloque `sello:`.
// Acepta el formato en línea (`RN-02: { regla: "…" }`) y el de bloque (`RN-02:` + `regla: "…"`).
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
    if (m[1].length === sangriaRn) rnActual = m[3];
    for (const c of cambios) {
      if (m[1].length === sangriaRn && c.rn === rnActual) {
        const re = new RegExp(`(\\b${c.campo}\\s*:\\s*["']?)${c.de}`);
        if (re.test(l)) {
          lineas[i] = l.replace(re, `$1${c.a}`);
          pendientes.delete(`${c.rn}/${c.campo}`);
        }
      } else if (m[1].length > sangriaRn && c.rn === rnActual && m[3] === c.campo && l.includes(c.de)) {
        lineas[i] = l.replace(c.de, c.a);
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
  if (!config) return falla(problemas.map((p) => `${p.archivo}: ${p.mensaje}`).join('\n'));

  let contrato;
  try {
    contrato = parseContrato(readFileSync(join(raiz, config.contrato), 'utf8'));
  } catch (e) {
    if (e instanceof ContratoError) return falla(`${config.contrato}: ${e.message}.`);
    if (e?.code === 'ENOENT' || e?.code === 'EACCES' || e?.code === 'EISDIR') return falla(`${RUTA_CONFIG}: no pude leer el contrato ${config.contrato}.`);
    throw e;
  }

  const entrada = cargarJourneys(raiz, config).find((e) => e.journey?.id === id);
  if (!entrada) return falla(`No encontré el journey ${id} en cvdd/journeys/.`);
  const j = entrada.journey;
  const rns = Array.isArray(j.contrato?.rn) ? j.contrato.rn.filter((x) => typeof x === 'string') : [];
  if (!rns.length) return falla(`${id} no cita ninguna regla: no puedo sellarlo.`);

  const cambios = [];
  for (const rn of rns) {
    const r = contrato.rn.find((x) => x.id === rn);
    if (!r) return falla(`${id} cita ${rn}, que no existe en el contrato: no puedo sellarlo.`);
    const tenia = esMapa(j.sello) ? j.sello[rn] : undefined;
    if (!esMapa(tenia) || typeof tenia.regla !== 'string') return falla(`${id} no tiene sello de ${rn}: no puedo actualizarlo.`);
    const ahora = sellosDeRN(r);
    if (tenia.regla !== ahora.regla) cambios.push({ rn, campo: 'regla', de: tenia.regla, a: ahora.regla });
    if (tenia.ejemplo !== undefined) {
      if (ahora.ejemplo === undefined) return falla(`${id}: ${rn} ya no tiene ejemplo en el contrato; sacá «ejemplo» del sello a mano.`);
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
