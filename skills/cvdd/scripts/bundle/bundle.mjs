// Paso de build: convierte los journeys del proyecto en el JSON que carga el navegador (docs/cvdd.md §7.3).
// Lee y valida con la misma biblioteca del lint (`cargarConfig`, `cargarJourneys` → `validarJourney`): un journey
// inválido corta el build. Al navegador solo viaja lo que el runner necesita; nunca los `datos` de prueba ni los sellos.
import { createHash } from 'node:crypto';
import { leerCambios } from '../lib/cambios.mjs';
import { cargarFuente } from '../lib/fuente.mjs';
import { cargarConfig, cargarJourneys, textoProblema } from '../lib/journey.mjs';
import { avisosDeTextosDelEquipo, calcularNovedades } from '../lib/novedades.mjs';
import { citaContrato } from '../playwright/traducir.mjs';

export const MODOS_BUNDLE = ['ayuda', 'validacion'];
// Orden fijo de los modos de cada entrada (el del YAML no importa).
const MODOS_RUNTIME = ['mision', 'ayuda'];

const limpioPaso = (p) => ({ ancla: p.ancla, dice: p.dice, evento: p.evento, ...(p.evento === 'cambio' ? { valor: p.valor } : {}) });
const limpioCheck = (c) => ({
  ancla: c.ancla,
  ...(typeof c.contiene === 'string' ? { contiene: c.contiene } : {}),
  ...(typeof c.no_contiene === 'string' ? { no_contiene: c.no_contiene } : {}),
});

// JSON con las claves ordenadas: la misma información da siempre los mismos bytes.
function canonico(v) {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

// Qué se probó: todo lo que cambia lo que hace o comprueba el journey (también los datos que se siembran), pero no
// los comentarios, el orden de las claves ni los modos. §7.1 compara esta huella entre la corrida de `test` y la misión.
export function huellaJourney(journey) {
  const material = {
    id: journey.id, titulo: journey.titulo, rol: journey.rol, ruta: journey.ruta ?? '/', espera: journey.espera,
    pasos: journey.pasos.map(limpioPaso), comprobacion: (journey.comprobacion ?? []).map(limpioCheck),
    limites: journey.limites ?? null, contrato: journey.contrato, datos: journey.datos ?? null,
  };
  return createHash('sha256').update(canonico(material)).digest('hex').slice(0, 16);
}

// `ayuda` (producción): solo lo que hace falta para guiar. `validacion`: además lo que hace falta para comprobar.
export function entradaJourney(journey, modo) {
  const modos = MODOS_RUNTIME.filter((m) => journey.modos.includes(m) && (modo === 'validacion' || m === 'ayuda'));
  const base = {
    id: journey.id, titulo: journey.titulo, rol: journey.rol, ruta: journey.ruta ?? '/', modos,
    espera: journey.espera, pasos: journey.pasos.map(limpioPaso),
  };
  if (modo !== 'validacion' || !modos.includes('mision')) return base;
  const c = journey.contrato;
  return {
    ...base,
    contrato: { version: c.version, ...(c.req ? { req: c.req } : {}), rn: [...c.rn] },
    cita: citaContrato(journey),
    comprobacion: journey.comprobacion.map(limpioCheck),
    ...(journey.limites ? { limites: { ...journey.limites } } : {}),
    huella: huellaJourney(journey),
  };
}

// Los journeys del proyecto, validados, en la forma que lleva el bundle del modo: → { ok, problemas } y, si todo es válido, `journeys`.
// No hace falta un entorno ni un build: es lo que usa `mision.mjs preparar` para saber qué misiones hay y su huella.
export function construirJourneys(raiz, { modo } = {}) {
  if (!MODOS_BUNDLE.includes(modo)) throw new Error(`el bundle se arma para ${MODOS_BUNDLE.join(' o ')}, no para «${modo}»`);
  const { config, problemas: deConfig } = cargarConfig(raiz);
  const problemas = deConfig.map((p) => `${p.archivo}: ${p.mensaje}`);
  if (!config) return { ok: false, problemas };
  const entradas = cargarJourneys(raiz, config);
  for (const e of entradas) for (const p of e.problemas) problemas.push(`${e.archivo}: ${textoProblema(p)}`);
  if (problemas.length) return { ok: false, problemas };
  const crudos = entradas
    .map((e) => e.journey)
    .filter((j) => j.modos.includes('ayuda') || (modo === 'validacion' && j.modos.includes('mision')));
  return { ok: true, problemas, journeys: crudos.map((j) => entradaJourney(j, modo)), crudos, config };
}

// Las novedades de los tours de ayuda (docs/cvdd.md §7.3): los Cambios de la fuente de reglas solo deciden qué journeys de ayuda tienen una
// novedad y de qué versión; ningún texto de Cambios entra al bundle (el texto de la tarjeta es el que el equipo escribió en `novedades` del
// journey, o una plantilla con su título que arma el runtime). Lo que no se entiende se avisa y se salta; nunca corta el build.
// → { novedades | null, avisos }.
function novedadesDelProyecto(raiz, config, crudos) {
  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) return { novedades: null, avisos: [`${cargada.problema.archivo}: ${cargada.problema.mensaje}: el build sigue sin tours de novedades.`] };
  const { fuente } = cargada;
  const avisos = [];
  const fuentes = fuente.archivos.map((a) => {
    const { entradas, avisos: deLectura } = leerCambios(a.texto, { modo: fuente.modo });
    // El índice de un contrato dividido no lleva Cambios propios: no se avisa que falte.
    avisos.push(...deLectura.filter((m) => !(a.indice && /no encontré la sección/.test(m))).map((m) => `${a.ruta}: ${m}`));
    return { ruta: a.ruta, entradas };
  });
  const r = calcularNovedades({ fuentes, journeys: crudos, equivalencias: fuente.equivalencias, modo: fuente.modo });
  return { novedades: r.novedades, avisos: [...avisos, ...r.avisos, ...avisosDeTextosDelEquipo(crudos)] };
}

// → { ok, problemas, avisos } y, si todo es válido, `bundle` con { cvdd, modo, build, journeys } y, en `validacion`, `entorno`: el
// entorno para el que se compiló (staging…), que la misión copia al resultado para la evidencia (docs/cvdd.md §8.2). Un bundle
// de `validacion` sin entorno (ausente, null, vacío o que no es texto) no se arma: la evidencia no diría dónde se probó.
export function construirBundle(raiz, { modo, build = null, entorno = null } = {}) {
  if (!MODOS_BUNDLE.includes(modo)) throw new Error(`el bundle se arma para ${MODOS_BUNDLE.join(' o ')}, no para «${modo}»`);
  if (modo === 'validacion' && !(typeof entorno === 'string' && entorno.trim() !== '')) {
    return { ok: false, problemas: ['el bundle de validacion necesita el entorno para el que se compila (por ejemplo staging): sin él la evidencia no dice dónde se probó.'] };
  }
  const r = construirJourneys(raiz, { modo });
  if (!r.ok) return { ok: false, problemas: r.problemas };
  const { novedades, avisos } = novedadesDelProyecto(raiz, r.config, r.crudos);
  // La telemetría (docs/cvdd.md §10) solo entra al bundle si cvdd.yaml la pide: con «ninguno» no queda ni el código.
  const telemetria = r.config.telemetria?.proveedor === 'posthog' ? { proveedor: 'posthog' } : null;
  return {
    ok: true,
    problemas: r.problemas,
    avisos,
    bundle: {
      cvdd: 1, modo, build, ...(modo === 'validacion' ? { entorno } : {}), journeys: r.journeys,
      ...(novedades ? { novedades } : {}), ...(telemetria ? { telemetria } : {}),
    },
  };
}
