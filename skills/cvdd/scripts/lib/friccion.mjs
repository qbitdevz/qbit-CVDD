// Fricción por paso (docs/cvdd.md §10): «Un paso que tarda más del triple de su referencia, o con abandono mayor al 20%, se marca con
// fricción en el informe». Cuentas puras sobre datos: no hay red (el informe no llama a PostHog; lee lo que la persona exportó).
//   · Eventos: lo que exporta PostHog de los eventos `cvdd_*` (formatos en `normalizarEventos`). Se usan solo las propiedades que CVDD
//     envía (journey, modo, paso, ancla, ms, resultado, duracion_s); todo lo demás, también lo que PostHog agrega, se ignora.
//   · Referencia de un paso: «sale de las corridas en modo test y de las primeras misiones, no de una estimación». La mediana del tiempo de
//     ese paso en las primeras 5 misiones (por fecha) y, mientras no haya misiones, la de la última corrida en modo test que pasó. Las
//     corridas automáticas son más rápidas que una persona: se dice de dónde sale la referencia.
//   · Observado: la mediana del tiempo del paso en el resto de los eventos (las demás misiones y los tours). Se marca `tiempo` si es
//     más del triple de la referencia. Una referencia de menos de 100 ms (`PISO_REFERENCIA_MS`) se toma como 100 ms: con una de 0 ms
//     nada podría marcarse nunca, y por debajo de eso la diferencia es ruido de medición. Se informa la referencia real y la usada.
//   · Abandono de un paso: de quienes llegaron a él (lo hicieron o lo dejaron), cuántos lo dejaron. Se marca `abandono` si es más del 20%.
import { RESULTADOS } from '../../runtime/nucleo.mjs';
import { EVENTOS, TIPOS } from '../../runtime/telemetria.mjs';

export const UMBRAL_TIEMPO = 3;
export const UMBRAL_ABANDONO = 0.2;
export const PRIMERAS_MISIONES = 5;
export const PISO_REFERENCIA_MS = 100;
export const MAX_BYTES = 100 * 1024 * 1024;

export class EventosError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'EventosError';
  }
}

export function mediana(valores) {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const EVENTO_MISION = 'cvdd_mision_resultado';
const NOMBRES = new Set([...Object.values(EVENTOS), EVENTO_MISION]);
const RESULTADO = (v) => (RESULTADOS.includes(v) ? v : undefined);
// Lo que tiene que traer cada evento (propiedad → validador) y lo que es opcional.
const FORMA = {
  [EVENTOS.iniciado]: { obligatorias: { journey: TIPOS.journey, modo: TIPOS.modo }, opcionales: {} },
  [EVENTOS.paso]: { obligatorias: { journey: TIPOS.journey, modo: TIPOS.modo, paso: TIPOS.paso, ms: TIPOS.ms }, opcionales: { ancla: TIPOS.ancla } },
  [EVENTOS.abandonado]: { obligatorias: { journey: TIPOS.journey, modo: TIPOS.modo, paso: TIPOS.paso }, opcionales: { ancla: TIPOS.ancla } },
  [EVENTO_MISION]: { obligatorias: { journey: TIPOS.journey, resultado: RESULTADO }, opcionales: { modo: TIPOS.modo, duracion_s: TIPOS.duracion_s } },
};

const propiedadesDe = (crudo) => {
  let p = crudo.properties;
  if (typeof p === 'string') {
    try { p = JSON.parse(p); } catch { p = null; }
  }
  return p !== null && typeof p === 'object' && !Array.isArray(p) ? p : (crudo.properties === undefined ? crudo : {});
};

// Los eventos de CVDD de un export de PostHog. Acepta: una lista de eventos; la respuesta de la API de eventos (`{ results: [...] }`) o
// `{ events: [...] }`; una consulta con `{ columns, results: [[...]] }` (HogQL); un evento por línea. Cada evento: `event`,
// `timestamp` y `properties` (objeto o JSON como texto; sin `properties` valen las del evento mismo).
// → { eventos, total, cvdd, invalidos }: `total` lo que había, `cvdd` los que son de CVDD, `invalidos` los de CVDD que no se entendieron.
export function normalizarEventos(datos) {
  let lista;
  if (Array.isArray(datos)) lista = datos;
  else if (datos !== null && typeof datos === 'object' && Array.isArray(datos.results) && Array.isArray(datos.columns)) {
    lista = datos.results.map((fila) => (Array.isArray(fila) ? Object.fromEntries(datos.columns.map((c, i) => [c, fila[i]])) : null));
  } else if (datos !== null && typeof datos === 'object' && Array.isArray(datos.results)) lista = datos.results;
  else if (datos !== null && typeof datos === 'object' && Array.isArray(datos.events)) lista = datos.events;
  else if (datos !== null && typeof datos === 'object' && typeof datos.event === 'string') lista = [datos];
  else throw new EventosError('no encontré una lista de eventos (esperaba una lista, o un objeto con «results» o «events»)');

  const eventos = [];
  let cvdd = 0;
  let invalidos = 0;
  lista.forEach((crudo, orden) => {
    if (crudo === null || typeof crudo !== 'object' || typeof crudo.event !== 'string' || !NOMBRES.has(crudo.event)) return;
    cvdd++;
    const props = propiedadesDe(crudo);
    const forma = FORMA[crudo.event];
    const e = { evento: crudo.event };
    for (const [k, validar] of Object.entries(forma.obligatorias)) {
      const v = validar(props[k]);
      if (v === undefined) return void invalidos++;
      e[k] = v;
    }
    for (const [k, validar] of Object.entries(forma.opcionales)) {
      const v = validar(props[k]);
      if (v !== undefined) e[k] = v;
    }
    if (crudo.event === EVENTO_MISION) e.modo ??= 'mision';
    const instante = Date.parse(crudo.timestamp);
    eventos.push({ ...e, instante: Number.isFinite(instante) ? instante : null, orden });
  });
  return { eventos, total: lista.length, cvdd, invalidos };
}

// El texto de un archivo exportado de PostHog → igual que normalizarEventos, más `ilegibles`: cuántas líneas de un archivo con un evento por
// línea no se pudieron leer (no es un error: las demás valen). Lanza EventosError con el motivo.
// `maxBytes`: el tope de tamaño, en bytes (no en caracteres).
export function leerEventos(texto, { maxBytes = MAX_BYTES } = {}) {
  const t = String(texto).replace(/^﻿/, '');
  if (t.trim() === '') throw new EventosError('el archivo está vacío');
  if (Buffer.byteLength(t, 'utf8') > maxBytes) throw new EventosError('el archivo pesa más de 100 MB: exportá un período más corto');
  let datos;
  let ilegibles = 0;
  try {
    datos = JSON.parse(t);
  } catch (e) {
    const lineas = t.split(/\r?\n/).filter((l) => l.trim());
    datos = [];
    for (const l of lineas) {
      try { datos.push(JSON.parse(l)); } catch { ilegibles++; }
    }
    if (!datos.length) throw new EventosError(`no es JSON ni un evento JSON por línea (${e.message})`);
  }
  return { ...normalizarEventos(datos), ilegibles };
}

const compararPorFecha = (a, b) => (a.instante ?? Infinity) - (b.instante ?? Infinity) || a.orden - b.orden;

// calcularFriccion({ journeys, corridas, eventos })
//   journeys  [{ id, pasos: [{ ancla }] }] del proyecto.
//   corridas  Map journey → [{ ancla, ms }]: los tiempos por paso de la última corrida en modo test que pasó.
//   eventos   la lista `eventos` de normalizarEventos, o null si no hay.
// → { umbrales, porPaso, porJourney }. `porPaso`: una fila por paso con datos, ordenada por journey y paso:
//   { journey, paso, ancla, referencia: { ms, fuente: 'misiones' | 'corridas', muestras } | null, observado: { ms, muestras } | null,
//     referenciaUsada: la referencia con el piso de 100 ms (null sin observado), veces: observado / referenciaUsada | null,
//     abandono: { llegaron, abandonaron, porcentaje } | null, marcas: ['tiempo', 'abandono'] }.
export function calcularFriccion({ journeys, corridas = new Map(), eventos = null }) {
  const lista = eventos ?? [];
  const claves = new Map(); // "J-01#2" → { journey, paso, ancla }
  const anotar = (journey, paso, ancla) => {
    const k = `${journey}#${paso}`;
    if (!claves.has(k)) claves.set(k, { journey, paso, ancla: ancla ?? null });
    else if (claves.get(k).ancla === null && ancla) claves.get(k).ancla = ancla;
  };
  const anclaDelJourney = (journey, paso) => journeys.find((j) => j.id === journey)?.pasos[paso - 1]?.ancla;

  for (const j of journeys) {
    (corridas.get(j.id) ?? []).forEach((c, i) => { if (c?.ancla === j.pasos[i]?.ancla && Number.isFinite(c.ms)) anotar(j.id, i + 1, c.ancla); });
  }
  for (const e of lista) if (e.paso !== undefined) anotar(e.journey, e.paso, anclaDelJourney(e.journey, e.paso) ?? e.ancla);

  const filas = [];
  for (const { journey, paso, ancla } of claves.values()) {
    const delPaso = lista.filter((e) => e.journey === journey && e.paso === paso);
    const hechos = delPaso.filter((e) => e.evento === EVENTOS.paso);
    const misiones = hechos.filter((e) => e.modo === 'mision').sort(compararPorFecha).slice(0, PRIMERAS_MISIONES);
    const deCorrida = (corridas.get(journey) ?? [])[paso - 1];
    const corridaValida = deCorrida && deCorrida.ancla === anclaDelJourney(journey, paso) && Number.isFinite(deCorrida.ms) && deCorrida.ms >= 0;

    let referencia = null;
    if (misiones.length) referencia = { ms: mediana(misiones.map((e) => e.ms)), fuente: 'misiones', muestras: misiones.length };
    else if (corridaValida) referencia = { ms: deCorrida.ms, fuente: 'corridas', muestras: 1 };

    const usadas = new Set(misiones);
    const resto = hechos.filter((e) => !usadas.has(e));
    const observado = resto.length ? { ms: mediana(resto.map((e) => e.ms)), muestras: resto.length } : null;
    // La referencia que se usa para la regla del triple: nunca menos de PISO_REFERENCIA_MS.
    const referenciaUsada = referencia && observado ? Math.max(referencia.ms, PISO_REFERENCIA_MS) : null;
    const veces = referenciaUsada !== null ? observado.ms / referenciaUsada : null;

    const abandonaron = delPaso.filter((e) => e.evento === EVENTOS.abandonado).length;
    const llegaron = abandonaron + hechos.length;
    const abandono = llegaron ? { llegaron, abandonaron, porcentaje: abandonaron / llegaron } : null;

    const marcas = [];
    if (referenciaUsada !== null && observado.ms > UMBRAL_TIEMPO * referenciaUsada) marcas.push('tiempo');
    if (abandono && abandono.abandonaron > UMBRAL_ABANDONO * abandono.llegaron) marcas.push('abandono');
    if (referencia || observado || abandono) filas.push({ journey, paso, ancla, referencia, referenciaUsada, observado, veces, abandono, marcas });
  }
  filas.sort((a, b) => (a.journey < b.journey ? -1 : a.journey > b.journey ? 1 : a.paso - b.paso));

  const ids = [...new Set(lista.map((e) => e.journey))].sort();
  const porJourney = ids.map((journey) => {
    const mios = lista.filter((e) => e.journey === journey);
    const resultados = Object.fromEntries(RESULTADOS.map((r) => [r, mios.filter((e) => e.evento === EVENTO_MISION && e.resultado === r).length]));
    return { journey, iniciaron: mios.filter((e) => e.evento === EVENTOS.iniciado).length, abandonaron: mios.filter((e) => e.evento === EVENTOS.abandonado).length, misiones: resultados };
  });
  return { umbrales: { tiempo: UMBRAL_TIEMPO, abandono: UMBRAL_ABANDONO, primerasMisiones: PRIMERAS_MISIONES }, porPaso: filas, porJourney };
}
