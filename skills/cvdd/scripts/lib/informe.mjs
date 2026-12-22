// Informe (docs/cvdd.md §11.1): «cobertura, vencidos, resultados y fricción». Solo lee: no escribe nada.
//   · cobertura y vencidos: los de `cvdd lint` (una sola fuente de verdad);
//   · resultados de las misiones: lo que hay en cvdd/aceptaciones/, cvdd/feedback/ y cvdd/no-cumple/ (§8), por journey y en el orden
//     real (la hora de la `fecha`, luego el número del sufijo del archivo: nunca el orden de los nombres);
//   · fricción: los resultados cuyo journey superó un límite (`limites.tiempo_maximo_s`, `errores_tolerados`), que se
//     guarda en el campo `friccion` del resultado; y, por paso, «más del triple de su referencia, o con abandono mayor al 20%» (§10),
//     que sale de los eventos que exportó PostHog (`--eventos`) y de los tiempos de las corridas en modo test (friccion.mjs). Sin
//     eventos el informe dice qué no puede calcular y muestra la referencia que hay.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dirCorridas, leerCorridaQuePaso } from '../playwright/publicacion.mjs';
import { calcularFriccion, UMBRAL_ABANDONO, UMBRAL_TIEMPO, PRIMERAS_MISIONES } from './friccion.mjs';
import { cargarFuente, resolverRegla } from './fuente.mjs';
import { cargarConfig, cargarJourneys } from './journey.mjs';
import { lintProyecto, plural } from './lint.mjs';
import { sellosDeRN } from './sello.mjs';
import { parseYaml } from './yaml.mjs';

const CARPETAS = [['cvdd/aceptaciones', 'aceptacion', 'json'], ['cvdd/feedback', 'feedback', 'md'], ['cvdd/no-cumple', 'no_cumple', 'md']];
const RE_ARCHIVO = /^(\d{4}-\d{2}-\d{2})-(J-\d{2,})(?:-(\d+))?\.(json|md)$/;

const unir = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items.at(-1)}` : items[0]);
const lista = (v) => (Array.isArray(v) ? v : []);

// ¿La evidencia sigue valiendo? Sus sellos tienen que ser los de las reglas de hoy.
function sigueVigente(fuente, sello) {
  if (sello === null || typeof sello !== 'object') return null;
  for (const [rn, tenia] of Object.entries(sello)) {
    const res = resolverRegla(fuente, rn);
    if (!res) return false;
    const ahora = sellosDeRN(res.item);
    if (tenia?.regla !== ahora.regla || (tenia?.ejemplo !== undefined && tenia.ejemplo !== ahora.ejemplo)) return false;
  }
  return true;
}

// El encabezado YAML de un feedback o de un reporte «no cumple» (entre las dos primeras líneas «---»).
function encabezadoMd(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(texto);
  return m ? parseYaml(m[1]) : null;
}

// Los resultados en el orden en que pasaron: por la hora real (la `fecha` con hora y zona de la evidencia; lo que solo trae el día, como el
// feedback, vale por el día) y, si empatan, por el número del sufijo del archivo (`-2`, `-10`: numérico, no por nombre).
function leerResultados(raiz, fuente) {
  const resultados = [];
  const orden = new Map(); // resultado → [instante, sufijo]
  const ilegibles = [];
  for (const [carpeta, tipo, ext] of CARPETAS) {
    const dir = join(raiz, carpeta);
    if (!existsSync(dir)) continue;
    let nombres;
    try { nombres = readdirSync(dir).sort(); } catch { continue; }
    for (const nombre of nombres) {
      const m = RE_ARCHIVO.exec(nombre);
      if (!m || m[4] !== ext) continue;
      const archivo = `${carpeta}/${nombre}`;
      try {
        const texto = readFileSync(join(dir, nombre), 'utf8');
        const datos = ext === 'json' ? JSON.parse(texto) : encabezadoMd(texto);
        if (datos === null || typeof datos !== 'object') throw new Error('sin encabezado');
        const persona = typeof datos.persona === 'string' ? datos.persona.split(' · ')[0] : datos.persona?.nombre;
        const entrega = typeof datos.fecha === 'string' ? Date.parse(datos.fecha) : NaN;
        const resultado = {
          archivo, tipo, journey: m[2], fecha: m[1], persona: typeof persona === 'string' ? persona : null,
          friccion: lista(datos.friccion).filter((f) => f && typeof f.tipo === 'string'),
          vigente: tipo === 'aceptacion' ? sigueVigente(fuente, datos.sello) : null,
        };
        orden.set(resultado, [ext === 'json' && Number.isFinite(entrega) ? entrega : Date.parse(`${m[1]}T00:00:00Z`), m[3] === undefined ? 1 : Number(m[3])]);
        resultados.push(resultado);
      } catch {
        ilegibles.push(archivo);
      }
    }
  }
  resultados.sort((a, b) => orden.get(a)[0] - orden.get(b)[0] || orden.get(a)[1] - orden.get(b)[1] || (a.archivo < b.archivo ? -1 : 1));
  return { resultados, ilegibles };
}

// Los tiempos por paso de la última corrida en modo test que pasó de cada journey (aunque después haya una que falló): Map journey → [{ ancla, ms }].
function tiemposDeLasCorridas(dir, journeys) {
  const mapa = new Map();
  for (const j of journeys) {
    const c = leerCorridaQuePaso(dir, j.id);
    if (Array.isArray(c?.pasos)) mapa.set(j.id, c.pasos);
  }
  return mapa;
}

// → el informe como datos (ver formatearInforme para el texto). `proyecto` es null si no se pudo leer el proyecto.
//   eventos   { archivo, eventos, total, cvdd, invalidos }: un export de PostHog ya leído (`leerEventos`), con el nombre del archivo.
//   corridas  carpeta de las corridas en modo test (por defecto la de siempre: test-results/cvdd o CVDD_CORRIDAS).
export function construirInforme(raiz, { eventos = null, corridas = null } = {}) {
  const lint = lintProyecto(raiz);
  const umbrales = { tiempo: UMBRAL_TIEMPO, abandono: UMBRAL_ABANDONO, primerasMisiones: PRIMERAS_MISIONES };
  const vacio = { cvdd: 1, proyecto: null, cobertura: null, vencidos: [], misiones: [], resultados: [], friccion: { limites: [], porPaso: [], porJourney: [], umbrales, eventos: null }, ilegibles: [], errores: lint.errores, avisos: lint.avisos };
  const { config } = cargarConfig(raiz);
  if (!config) return vacio;
  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) return vacio;
  const { fuente } = cargada;
  const entradas = cargarJourneys(raiz, config);

  const { resultados, ilegibles } = leerResultados(raiz, fuente);
  const misiones = entradas.filter((e) => e.journey?.modos.includes('mision')).map((e) => {
    const delJourney = resultados.filter((r) => r.journey === e.journey.id);
    const aprobadas = delJourney.filter((r) => r.tipo === 'aceptacion');
    const ultima = aprobadas.at(-1);
    return {
      journey: e.journey.id, titulo: e.journey.titulo, rol: e.journey.rol,
      aprobadas: aprobadas.length,
      feedback: delJourney.filter((r) => r.tipo === 'feedback').length,
      noCumple: delJourney.filter((r) => r.tipo === 'no_cumple').length,
      ultima: ultima ? { archivo: ultima.archivo, fecha: ultima.fecha, persona: ultima.persona, vigente: ultima.vigente } : null,
    };
  });
  const vencidos = lint.vencidos ?? [];
  const journeys = entradas.filter((e) => e.journey && typeof e.journey.id === 'string' && Array.isArray(e.journey.pasos)).map((e) => ({ id: e.journey.id, pasos: e.journey.pasos.map((p) => ({ ancla: p?.ancla })) }));
  const porPaso = calcularFriccion({ journeys, corridas: tiemposDeLasCorridas(corridas ?? dirCorridas(raiz), journeys), eventos: eventos?.eventos ?? null });
  return {
    cvdd: 1,
    proyecto: { fuente: fuente.modo, ruta: fuente.ruta, version: fuente.version, estado: fuente.estado, journeys: entradas.length },
    cobertura: lint.cobertura ?? null,
    vencidos: vencidos.map(({ journey, motivo }) => ({ journey, motivo })),
    misiones,
    resultados,
    friccion: {
      limites: resultados.filter((r) => r.friccion.length).map((r) => ({ journey: r.journey, archivo: r.archivo, fecha: r.fecha, items: r.friccion })),
      porPaso: porPaso.porPaso,
      porJourney: porPaso.porJourney,
      umbrales: porPaso.umbrales,
      eventos: eventos ? { archivo: eventos.archivo, total: eventos.total, cvdd: eventos.cvdd, invalidos: eventos.invalidos, ilegibles: eventos.ilegibles ?? 0 } : null,
    },
    ilegibles,
    // El vencimiento ya está en «Vencidos»: no se repite como error.
    errores: lint.errores.filter((e) => !vencidos.some((v) => v.mensaje === e)),
    avisos: lint.avisos,
  };
}

// El 33,3 que se lee en el informe: un decimal, con coma, sin cero de más.
const porcentaje = (p) => `${String(Math.round(p * 1000) / 10).replace('.', ',')} %`;
const donde = (f) => `${f.journey} · paso ${f.paso}`;
const unirY = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items.at(-1)}` : items[0]);

// La fricción por paso (docs/cvdd.md §10), con eventos o sin ellos.
function lineasPorPaso({ eventos, porPaso, porJourney, umbrales }) {
  if (!eventos) {
    const con = porPaso.filter((f) => f.referencia);
    return [
      '  Por paso: sin eventos no se calcula el tiempo observado ni el abandono (pasá --eventos <archivo.json> con lo que exportó PostHog, sección 10).',
      ...(con.length
        ? ['  Referencia de las corridas en modo test (más rápidas que una persona; con las primeras misiones pasa a ser la de ellas):', ...con.map((f) => `    ${donde(f)} «${f.ancla}»: ${f.referencia.ms} ms`)]
        : ['  Sin tiempos por paso en las corridas en modo test: corré los journeys con Playwright para tener una referencia.']),
    ];
  }
  const invalidos = eventos.invalidos === 1 ? '1 que no se entendió' : `${eventos.invalidos} que no se entendieron`;
  const ilegibles = eventos.ilegibles > 0 ? `, ${eventos.ilegibles === 1 ? '1 línea que no se pudo leer' : `${eventos.ilegibles} líneas que no se pudieron leer`}` : '';
  const lineas = [`Fricción por paso (eventos: ${eventos.archivo} · ${eventos.cvdd} de CVDD, ${invalidos}${ilegibles}; la referencia sale de las primeras ${umbrales.primerasMisiones} misiones y, hasta que las haya, de la última corrida en modo test):`];
  const marcados = porPaso.filter((f) => f.marcas.length);
  for (const f of marcados) {
    const partes = [];
    if (f.marcas.includes('tiempo')) {
      const fuente = f.referencia.fuente === 'misiones' ? 'primeras misiones' : 'corridas en modo test, más rápidas que una persona';
      const piso = f.referenciaUsada > f.referencia.ms ? `; se toma ${f.referenciaUsada} ms como mínimo` : '';
      partes.push(`tarda ${f.observado.ms} ms (mediana de ${f.observado.muestras}), más del triple de su referencia de ${f.referencia.ms} ms (${fuente}${piso})`);
    }
    if (f.marcas.includes('abandono')) partes.push(`abandono de ${porcentaje(f.abandono.porcentaje)} (${f.abandono.abandonaron} de ${f.abandono.llegaron})`);
    lineas.push(`  ⚠ ${donde(f)} «${f.ancla}»: ${partes.join('; ')}.`);
  }
  const otros = porPaso.filter((f) => !f.marcas.length && (f.observado || f.abandono));
  const limite = `del triple de su referencia ni del ${Math.round(umbrales.abandono * 100)} % de abandono`;
  if (!marcados.length) lineas.push(`  Ningún paso pasa ${limite}${otros.length ? ` (${otros.length} ${otros.length === 1 ? 'paso con datos' : 'pasos con datos'})` : ''}.`);
  else if (otros.length) lineas.push(otros.length === 1 ? `  El otro paso con datos no pasa ${limite}.` : `  Los otros ${otros.length} pasos con datos no pasan ${limite}.`);
  const deCorrida = porPaso.filter((f) => f.observado && f.referencia?.fuente === 'corridas');
  if (deCorrida.length) {
    lineas.push(deCorrida.length === 1
      ? `  La referencia de ${donde(deCorrida[0])} sale de una corrida en modo test, más rápida que una persona: es orientativa hasta que haya misiones.`
      : `  Las referencias de ${unirY(deCorrida.map(donde))} salen de corridas en modo test, más rápidas que una persona: son orientativas hasta que haya misiones.`);
  }
  for (const j of porJourney) {
    const m = j.misiones;
    lineas.push(`  ${j.journey}: ${j.iniciaron} ${j.iniciaron === 1 ? 'inició' : 'iniciaron'}, ${j.abandonaron} ${j.abandonaron === 1 ? 'abandonó' : 'abandonaron'}; misiones: ${m.aprobada} ${m.aprobada === 1 ? 'aprobada' : 'aprobadas'}, ${m.no_cumple} «no cumple», ${m.no_es_lo_que_quiero} «no es lo que quiero».`);
  }
  return lineas;
}

const textoFriccion = (f) => `${f.tipo === 'tiempo' ? 'tiempo' : 'errores'}: límite ${f.limite}${f.tipo === 'tiempo' ? ' s' : ''}, real ${f.real}${f.tipo === 'tiempo' ? ' s' : ''}`;

export function formatearInforme(i) {
  const bloques = [];
  if (!i.proyecto) {
    return `${['CVDD informe', ...i.errores.map((e) => `✖ ${e}`), ...i.avisos.map((a) => `! ${a}`)].join('\n')}\n`;
  }
  const p = i.proyecto;
  const propia = p.fuente === 'propia';
  bloques.push([`CVDD informe · ${propia ? 'reglas' : 'contrato'} ${p.ruta}${p.version !== null && p.version !== undefined ? ` v${p.version}` : ''}${p.estado ? ` (${p.estado})` : ''} · ${plural(p.journeys, 'journey', 'journeys')}`]);

  const c = i.cobertura;
  const cobertura = [];
  if (c) {
    const con = propia ? 'RN acordadas' : 'RN acordadas con pantalla';
    if (c.total === 0) cobertura.push(`Cobertura: no hay ${con} que cubrir.`);
    else {
      const motivo = c.conMotivo.length === 0 ? 'ninguna tiene motivo en «sin_mision»' : `${c.conMotivo.length} ${c.conMotivo.length === 1 ? 'tiene' : 'tienen'} motivo en «sin_mision» (${c.conMotivo.join(', ')})`;
      const sin = c.sinJourney.length === 0 ? 'ninguna sin journey ni motivo' : `${c.sinJourney.length} sin journey ni motivo (${c.sinJourney.join(', ')})`;
      cobertura.push(`Cobertura: ${c.conJourney.length} de ${c.total} ${con} tienen journey; ${motivo}; ${sin}.`);
    }
  }
  cobertura.push(i.vencidos.length ? `Vencidos: ${i.vencidos.map((v) => `${v.journey} (${v.motivo})`).join(', ')}.` : 'Vencidos: ninguno.');
  bloques.push(cobertura);

  if (i.misiones.length) {
    const lineas = ['Misiones:'];
    for (const m of i.misiones) {
      lineas.push(`  ${m.journey} · ${m.titulo}`);
      if (!m.aprobadas && !m.feedback && !m.noCumple) lineas.push('    Sin resultados todavía.');
      else {
        const ultima = m.ultima ? ` (última ${[m.ultima.fecha, m.ultima.persona].filter(Boolean).join(' · ')})` : '';
        lineas.push(`    ${m.aprobadas} ${m.aprobadas === 1 ? 'aprobada' : 'aprobadas'}${ultima}, ${m.feedback} con feedback, ${m.noCumple} «no cumple».`);
        if (m.ultima && m.ultima.vigente === false) lineas.push('    ⚠ La última aprobación es anterior al cambio de la regla: hay que repetir la misión.');
      }
    }
    bloques.push(lineas);
  }

  const de = (tipo) => i.resultados.filter((r) => r.tipo === tipo).map((r) => `  · ${[r.archivo, r.journey, r.fecha, r.persona].filter(Boolean).join(' · ')}`);
  const feedback = de('feedback');
  const noCumple = de('no_cumple');
  if (feedback.length || noCumple.length) {
    bloques.push([
      ...(feedback.length ? ['Feedback para el modo Actualizar de BCDD:', ...feedback] : []),
      ...(noCumple.length ? ['Reportes «no cumple» (para una tarea ODD con un test de Playwright en rojo):', ...noCumple] : []),
    ]);
  }

  const l = i.friccion.limites;
  bloques.push([
    l.length ? `Fricción: ${l.length} ${l.length === 1 ? 'resultado superó' : 'resultados superaron'} un límite de su journey.` : 'Fricción: ningún resultado superó un límite de su journey.',
    ...l.map((f) => `  · ${f.journey} · ${f.archivo} · ${f.items.map(textoFriccion).join('; ')}`),
    ...lineasPorPaso(i.friccion),
  ]);

  if (i.ilegibles.length) bloques.push(i.ilegibles.map((a) => `No se pudo leer: ${a}`));
  if (i.errores.length) bloques.push(['Errores (cvdd lint):', ...i.errores.map((e) => `  ✖ ${e}`)]);
  if (i.avisos.length) bloques.push(['Advertencias:', ...i.avisos.map((a) => `  · ${a}`)]);
  return `${bloques.map((b) => b.join('\n')).join('\n\n')}\n`;
}
