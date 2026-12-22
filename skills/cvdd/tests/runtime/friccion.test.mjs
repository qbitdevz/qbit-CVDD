// v0.4 · Fricción por paso (docs/cvdd.md §10): «Un paso que tarda más del triple de su referencia, o con abandono mayor al 20%, se marca con
// fricción en el informe». La referencia sale de las primeras misiones o, hasta que las haya, de las corridas en modo test. Solo cuentas
// sobre datos: sin red ni navegador. Los eventos son lo que exporta PostHog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularFriccion, leerEventos, mediana, normalizarEventos, PRIMERAS_MISIONES, UMBRAL_ABANDONO, UMBRAL_TIEMPO } from '../../scripts/lib/friccion.mjs';

const JOURNEYS = [{ id: 'J-01', pasos: [{ ancla: 'a1' }, { ancla: 'a2' }, { ancla: 'a3' }] }];
const t = (n) => new Date(Date.UTC(2026, 3, 1, 12, 0, n)).toISOString();
const paso = (journey, modo, n, ms, segundo = 0) => ({ event: 'cvdd_paso_completado', timestamp: t(segundo), properties: { journey, modo, paso: n, ancla: `a${n}`, ms } });
const abandono = (journey, n, segundo = 0, modo = 'ayuda') => ({ event: 'cvdd_journey_abandonado', timestamp: t(segundo), properties: { journey, modo, paso: n, ancla: `a${n}` } });
const inicio = (journey, modo = 'ayuda', segundo = 0) => ({ event: 'cvdd_journey_iniciado', timestamp: t(segundo), properties: { journey, modo } });
const fila = (r, j, p) => r.porPaso.find((f) => f.journey === j && f.paso === p);

test('los umbrales son los de la sección 10: el triple y el 20%', () => {
  assert.equal(UMBRAL_TIEMPO, 3);
  assert.equal(UMBRAL_ABANDONO, 0.2);
  assert.equal(PRIMERAS_MISIONES, 5);
  assert.equal(mediana([5, 1, 3]), 3);
  assert.equal(mediana([4, 1, 3, 2]), 2.5);
  assert.equal(mediana([]), null);
});

test('formatos de PostHog: lista de eventos, respuesta de la API (results), un evento por línea, propiedades como texto y filas de una consulta', () => {
  const evento = { event: 'cvdd_journey_iniciado', timestamp: t(1), properties: { journey: 'J-01', modo: 'ayuda', $browser: 'Chrome', otra: 1 }, distinct_id: 'u1' };
  const esperado = [{ evento: 'cvdd_journey_iniciado', journey: 'J-01', modo: 'ayuda', instante: Date.parse(t(1)) }];
  const quitar = (r) => r.eventos.map(({ orden, ...e }) => e);
  assert.deepEqual(quitar(normalizarEventos([evento])), esperado);
  assert.deepEqual(quitar(normalizarEventos({ next: null, results: [evento] })), esperado);
  assert.deepEqual(quitar(leerEventos(JSON.stringify(evento) + '\n\n' + JSON.stringify(evento))), [...esperado, ...esperado]);
  assert.deepEqual(quitar(normalizarEventos([{ ...evento, properties: JSON.stringify(evento.properties) }])), esperado);
  assert.deepEqual(quitar(normalizarEventos({ columns: ['event', 'timestamp', 'properties'], results: [[evento.event, evento.timestamp, JSON.stringify(evento.properties)]] })), esperado);
  assert.deepEqual(quitar(normalizarEventos({ events: [evento] })), esperado);
});

test('de lo que no es de CVDD no se cuenta nada; de lo de CVDD que no se entiende solo cuántos eran', () => {
  const r = normalizarEventos([
    { event: '$pageview', properties: { $current_url: 'x' } },
    { event: 'cvdd_paso_completado', properties: { journey: 'J-01', modo: 'ayuda', paso: 1, ms: 5 } },
    { event: 'cvdd_paso_completado', properties: { journey: 'raro', modo: 'ayuda', paso: 1, ms: 5 } },
    { event: 'cvdd_paso_completado', properties: { journey: 'J-01', modo: 'ayuda', paso: 'uno', ms: 5 } },
    { event: 'cvdd_journey_abandonado', properties: { journey: 'J-01', modo: 'ayuda' } },
    { event: 'cvdd_mision_resultado', properties: { journey: 'J-01', resultado: 'quizás' } },
    null, 7, 'x',
  ]);
  assert.deepEqual({ total: r.total, cvdd: r.cvdd, invalidos: r.invalidos, usados: r.eventos.length }, { total: 9, cvdd: 5, invalidos: 4, usados: 1 });
});

test('un archivo que no es de eventos se rechaza con el motivo, sin lanzar otra cosa', () => {
  for (const [texto, motivo] of [['', /vacío/], ['{no es json', /JSON/], ['{"a":1}', /lista de eventos/], ['[1,2', /JSON/], ['"hola"', /lista de eventos/]]) {
    assert.throws(() => leerEventos(texto), (e) => e.name === 'EventosError' && motivo.test(e.message), texto);
  }
});

test('el tiempo: la referencia sale de las primeras 5 misiones; lo demás es lo observado, y se marca solo si pasa del triple', () => {
  const ev = [
    // paso 1: 5 misiones de ~1000 ms (referencia) y 3 personas de ayuda con ~3500 (mediana 3500 > 3 × 1000)
    ...[900, 1000, 1100, 1000, 1000].map((ms, i) => paso('J-01', 'mision', 1, ms, i)),
    ...[3200, 3500, 4000].map((ms, i) => paso('J-01', 'ayuda', 1, ms, 10 + i)),
    // paso 2: misma referencia y observado justo en el triple: no se marca
    ...[1000, 1000, 1000, 1000, 1000].map((ms, i) => paso('J-01', 'mision', 2, ms, i)),
    ...[3000, 3000, 3000].map((ms, i) => paso('J-01', 'ayuda', 2, ms, 10 + i)),
  ];
  const r = calcularFriccion({ journeys: JOURNEYS, corridas: new Map(), eventos: normalizarEventos(ev).eventos });
  const p1 = fila(r, 'J-01', 1);
  assert.deepEqual(p1.referencia, { ms: 1000, fuente: 'misiones', muestras: 5 });
  assert.deepEqual(p1.observado, { ms: 3500, muestras: 3 });
  assert.equal(p1.veces, 3.5);
  assert.deepEqual(p1.marcas, ['tiempo']);
  const p2 = fila(r, 'J-01', 2);
  assert.equal(p2.veces, 3);
  assert.deepEqual(p2.marcas, [], 'exactamente el triple no es «más del triple»');
});

test('las primeras misiones se toman por fecha, no por el orden del archivo; las posteriores son lo observado', () => {
  const ev = [
    ...[10_000, 10_000, 10_000].map((ms, i) => paso('J-01', 'mision', 1, ms, 100 + i)), // misiones tardías, lentas
    ...[100, 100, 100, 100, 100].map((ms, i) => paso('J-01', 'mision', 1, ms, i)), // las cinco primeras, rápidas
  ];
  const r = calcularFriccion({ journeys: JOURNEYS, corridas: new Map(), eventos: normalizarEventos(ev).eventos });
  assert.deepEqual(fila(r, 'J-01', 1).referencia, { ms: 100, fuente: 'misiones', muestras: 5 });
  assert.deepEqual(fila(r, 'J-01', 1).observado, { ms: 10_000, muestras: 3 });
  assert.deepEqual(fila(r, 'J-01', 1).marcas, ['tiempo']);
});

test('sin misiones la referencia son las corridas en modo test (y se dice de dónde sale); con una misión, pasa a ser la de las misiones', () => {
  const corridas = new Map([['J-01', [{ ancla: 'a1', ms: 100 }, { ancla: 'a2', ms: 200 }]]]);
  const ev = normalizarEventos([paso('J-01', 'ayuda', 1, 400), paso('J-01', 'ayuda', 1, 500), paso('J-01', 'ayuda', 2, 500)]).eventos;
  const r = calcularFriccion({ journeys: JOURNEYS, corridas, eventos: ev });
  assert.deepEqual(fila(r, 'J-01', 1).referencia, { ms: 100, fuente: 'corridas', muestras: 1 });
  assert.deepEqual(fila(r, 'J-01', 1).marcas, ['tiempo']); // 450 > 300
  assert.deepEqual(fila(r, 'J-01', 2).marcas, []); // 500 < 600
  const con = calcularFriccion({ journeys: JOURNEYS, corridas, eventos: normalizarEventos([paso('J-01', 'mision', 1, 5000), paso('J-01', 'ayuda', 1, 6000)]).eventos });
  assert.deepEqual(fila(con, 'J-01', 1).referencia, { ms: 5000, fuente: 'misiones', muestras: 1 });
  assert.deepEqual(fila(con, 'J-01', 1).marcas, []);
});

test('la tiempo de las corridas solo vale si la ancla del paso es la misma (el journey cambió: no se compara)', () => {
  const corridas = new Map([['J-01', [{ ancla: 'otra', ms: 100 }]]]);
  const r = calcularFriccion({ journeys: JOURNEYS, corridas, eventos: normalizarEventos([paso('J-01', 'ayuda', 1, 9000)]).eventos });
  assert.equal(fila(r, 'J-01', 1).referencia, null);
  assert.deepEqual(fila(r, 'J-01', 1).marcas, []);
});

test('abandono: más del 20% de quienes llegaron al paso (los que lo hicieron y los que lo dejaron) lo marca; el 20% justo, no', () => {
  const ev = normalizarEventos([
    // paso 2: 4 lo completan y 1 abandona → 1/5 = 20 %: no se marca
    ...[1, 2, 3, 4].map((i) => paso('J-01', 'ayuda', 2, 500, i)), abandono('J-01', 2, 9),
    // paso 3: 2 lo completan y 1 abandona → 33 %: se marca
    ...[1, 2].map((i) => paso('J-01', 'ayuda', 3, 500, i)), abandono('J-01', 3, 9),
    // paso 1: nadie abandona
    ...[1, 2, 3].map((i) => paso('J-01', 'ayuda', 1, 500, i)),
  ]).eventos;
  const r = calcularFriccion({ journeys: JOURNEYS, corridas: new Map(), eventos: ev });
  assert.deepEqual(fila(r, 'J-01', 2).abandono, { llegaron: 5, abandonaron: 1, porcentaje: 0.2 });
  assert.deepEqual(fila(r, 'J-01', 2).marcas, []);
  assert.deepEqual(fila(r, 'J-01', 3).abandono, { llegaron: 3, abandonaron: 1, porcentaje: 1 / 3 });
  assert.deepEqual(fila(r, 'J-01', 3).marcas, ['abandono']);
  assert.deepEqual(fila(r, 'J-01', 1).marcas, []);
  assert.equal(fila(r, 'J-01', 3).ancla, 'a3');
});

test('un paso puede tener las dos marcas; el resumen por journey cuenta cuántos empezaron, cuántos dejaron y qué resultado tuvieron las misiones', () => {
  const ev = normalizarEventos([
    ...[1, 2, 3].map((i) => paso('J-01', 'mision', 1, 100, i)),
    ...[1, 2].map((i) => paso('J-01', 'ayuda', 1, 900, 10 + i)), abandono('J-01', 1, 20), abandono('J-01', 1, 21),
    inicio('J-01', 'ayuda'), inicio('J-01', 'mision'), inicio('J-01', 'novedad'),
    { event: 'cvdd_mision_resultado', timestamp: t(30), properties: { journey: 'J-01', modo: 'mision', resultado: 'aprobada', duracion_s: 40 } },
    { event: 'cvdd_mision_resultado', timestamp: t(31), properties: { journey: 'J-01', modo: 'mision', resultado: 'no_cumple', duracion_s: 12 } },
  ]).eventos;
  const r = calcularFriccion({ journeys: JOURNEYS, corridas: new Map(), eventos: ev });
  assert.deepEqual(fila(r, 'J-01', 1).marcas, ['tiempo', 'abandono']);
  assert.deepEqual(r.porJourney, [{ journey: 'J-01', iniciaron: 3, abandonaron: 2, misiones: { aprobada: 1, no_cumple: 1, no_es_lo_que_quiero: 0 } }]);
});

test('sin eventos: solo la referencia de las corridas; sin nada, ninguna fila', () => {
  const corridas = new Map([['J-01', [{ ancla: 'a1', ms: 120 }, { ancla: 'a2', ms: 80 }]]]);
  const r = calcularFriccion({ journeys: JOURNEYS, corridas, eventos: null });
  assert.deepEqual(r.porPaso.map((f) => [f.paso, f.referencia, f.observado, f.abandono, f.marcas]), [
    [1, { ms: 120, fuente: 'corridas', muestras: 1 }, null, null, []],
    [2, { ms: 80, fuente: 'corridas', muestras: 1 }, null, null, []],
  ]);
  assert.deepEqual(calcularFriccion({ journeys: JOURNEYS, corridas: new Map(), eventos: null }).porPaso, []);
});

test('un paso de un journey que ya no está en el proyecto igual se informa, con la ancla que traía el evento', () => {
  const r = calcularFriccion({ journeys: [], corridas: new Map(), eventos: normalizarEventos([paso('J-09', 'ayuda', 2, 100), abandono('J-09', 2)]).eventos });
  assert.deepEqual([fila(r, 'J-09', 2).ancla, fila(r, 'J-09', 2).abandono.porcentaje], ['a2', 0.5]);
});
