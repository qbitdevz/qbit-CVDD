// v0.4 · `cvdd informe --eventos <archivo.json>` (docs/cvdd.md §10, §11.1): la fricción por paso, con lo que exportó PostHog, las corridas en
// modo test y los resultados de las misiones. Solo lee: sin red y sin escribir nada. Texto y `--json`.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, ftruncateSync, openSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { construirInforme, formatearInforme } from '../../scripts/lib/informe.mjs';
import { normalizarEventos } from '../../scripts/lib/friccion.mjs';
import { leerCorrida, registrarCorrida } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, limpiar, RAIZ_REPO } from './helpers.mjs';

afterEach(limpiar);
const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'cvdd.mjs');
const cli = (args, env = {}) => {
  const r = spawnSync(process.execPath, [CLI, 'informe', ...args], { encoding: 'utf8', env: { ...process.env, CVDD_CORRIDAS: '', ...env } });
  return { codigo: r.status, salida: r.stdout, error: r.stderr };
};

const t = (n) => new Date(Date.UTC(2026, 3, 1, 12, 0, n)).toISOString();
const ANCLAS = ['btn-nuevo-pedido', 'sel-comprador', 'sel-producto', 'btn-enviar-pedido'];
const paso = (modo, n, ms, s = 0) => ({ event: 'cvdd_paso_completado', timestamp: t(s), distinct_id: 'u', properties: { journey: 'J-01', modo, paso: n, ancla: ANCLAS[n - 1], ms, $lib: 'web' } });
const abandono = (n, s = 0) => ({ event: 'cvdd_journey_abandonado', timestamp: t(s), distinct_id: 'u', properties: { journey: 'J-01', modo: 'ayuda', paso: n, ancla: ANCLAS[n - 1] } });
const inicio = (modo = 'ayuda', s = 0) => ({ event: 'cvdd_journey_iniciado', timestamp: t(s), properties: { journey: 'J-01', modo } });

// Un export de PostHog con: el paso 1 lento (5 misiones de 1000 ms y 3 personas de ~3500), el paso 2 con abandono (4 lo hacen, 2 lo dejan)
// y el paso 3 normal; más un evento ajeno y uno de CVDD roto.
function export_() {
  return [
    { event: '$pageview', properties: {} },
    ...[1000, 900, 1100, 1000, 1000].map((ms, i) => paso('mision', 1, ms, i)),
    ...[3200, 3500, 4000].map((ms, i) => paso('ayuda', 1, ms, 20 + i)),
    ...[400, 500, 600, 500].map((ms, i) => paso('ayuda', 2, ms, 30 + i)), abandono(2, 40), abandono(2, 41),
    ...[250, 300, 350].map((ms, i) => paso('ayuda', 3, ms, 50 + i)),
    inicio('ayuda', 60), inicio('ayuda', 61), inicio('mision', 62),
    { event: 'cvdd_paso_completado', properties: { journey: 'J-01', modo: 'ayuda', paso: 'dos', ms: 5 } },
  ];
}
function proyectoConDatos() {
  const raiz = copiarEjemplo();
  const corridas = join(carpetaTemporal(), 'corridas');
  registrarCorrida({ dir: corridas, journey: 'J-01', huella: 'x', build: 'b', resultado: 'passed', pasos: ANCLAS.map((ancla, i) => ({ ancla, ms: [100, 200, 150, 120][i] })) });
  const archivo = join(carpetaTemporal(), 'eventos.json');
  writeFileSync(archivo, JSON.stringify({ next: null, results: export_() }));
  return { raiz, corridas, archivo };
}

function arbol(dir, rel = '') {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = join(rel, e.name);
    return e.isDirectory() ? arbol(dir, r) : [`${r}:${statSync(join(dir, r)).mtimeMs}`];
  });
}

test('con eventos: el informe marca el paso lento (más del triple de la referencia de las misiones) y el que se abandona (más del 20%)', () => {
  const { raiz, corridas, archivo } = proyectoConDatos();
  const eventos = { archivo: 'eventos.json', ...normalizarEventos({ results: export_() }) };
  const i = construirInforme(raiz, { eventos, corridas });
  assert.deepEqual(i.friccion.eventos, { archivo: 'eventos.json', total: export_().length, cvdd: export_().length - 1, invalidos: 1, ilegibles: 0 });
  assert.deepEqual(i.friccion.umbrales, { tiempo: 3, abandono: 0.2, primerasMisiones: 5 });
  const marcados = i.friccion.porPaso.filter((f) => f.marcas.length).map((f) => [f.journey, f.paso, f.ancla, f.marcas]);
  assert.deepEqual(marcados, [['J-01', 1, 'btn-nuevo-pedido', ['tiempo']], ['J-01', 2, 'sel-comprador', ['abandono']]]);
  const p1 = i.friccion.porPaso[0];
  assert.deepEqual([p1.referencia, p1.observado, p1.veces], [{ ms: 1000, fuente: 'misiones', muestras: 5 }, { ms: 3500, muestras: 3 }, 3.5]);
  const p2 = i.friccion.porPaso[1];
  assert.deepEqual(p2.referencia, { ms: 200, fuente: 'corridas', muestras: 1 });
  assert.deepEqual(p2.abandono, { llegaron: 6, abandonaron: 2, porcentaje: 2 / 6 });
  assert.deepEqual(i.friccion.porJourney, [{ journey: 'J-01', iniciaron: 3, abandonaron: 2, misiones: { aprobada: 0, no_cumple: 0, no_es_lo_que_quiero: 0 } }]);
  // Lo de los límites de los resultados sigue donde estaba.
  assert.deepEqual(i.friccion.limites, []);
});

test('el texto del informe con eventos: cada paso con fricción, de dónde sale la referencia y lo que no se pudo usar', () => {
  const { raiz, corridas, archivo } = proyectoConDatos();
  const r = cli([raiz, '--eventos', archivo, '--corridas', corridas]);
  assert.equal(r.error, '');
  assert.equal(r.codigo, 0);
  const lineas = r.salida.split('\n');
  const desde = lineas.findIndex((l) => l.startsWith('Fricción por paso'));
  assert.ok(desde > 0, r.salida);
  assert.deepEqual(lineas.slice(desde, desde + 6), [
    `Fricción por paso (eventos: eventos.json · ${export_().length - 1} de CVDD, 1 que no se entendió; la referencia sale de las primeras 5 misiones y, hasta que las haya, de la última corrida en modo test):`,
    '  ⚠ J-01 · paso 1 «btn-nuevo-pedido»: tarda 3500 ms (mediana de 3), más del triple de su referencia de 1000 ms (primeras misiones).',
    '  ⚠ J-01 · paso 2 «sel-comprador»: abandono de 33,3 % (2 de 6).',
    '  El otro paso con datos no pasa del triple de su referencia ni del 20 % de abandono.',
    '  Las referencias de J-01 · paso 2 y J-01 · paso 3 salen de corridas en modo test, más rápidas que una persona: son orientativas hasta que haya misiones.',
    '  J-01: 3 iniciaron, 2 abandonaron; misiones: 0 aprobadas, 0 «no cumple», 0 «no es lo que quiero».',
  ]);
  assert.equal(lineas.some((l) => l.includes('sin eventos no se calcula')), false);
});

test('sin eventos: el informe dice qué no puede calcular y muestra la referencia que hay en las corridas', () => {
  const { raiz, corridas } = proyectoConDatos();
  const texto = formatearInforme(construirInforme(raiz, { corridas }));
  assert.match(texto, /^ {2}Por paso: sin eventos no se calcula el tiempo observado ni el abandono \(pasá --eventos <archivo\.json> con lo que exportó PostHog, sección 10\)\.$/m);
  assert.match(texto, /^ {2}Referencia de las corridas en modo test \(más rápidas que una persona; con las primeras misiones pasa a ser la de ellas\):$/m);
  assert.match(texto, /^ {4}J-01 · paso 1 «btn-nuevo-pedido»: 100 ms$/m);
  assert.match(texto, /^ {4}J-01 · paso 4 «btn-enviar-pedido»: 120 ms$/m);
  assert.doesNotMatch(texto, /todavía no se calcula|v0\.4/i);
  const i = construirInforme(raiz, { corridas });
  assert.equal(i.friccion.eventos, null);
  assert.equal(i.friccion.porPaso.length, 4);
  assert.ok(i.friccion.porPaso.every((f) => f.observado === null && f.abandono === null && f.marcas.length === 0));
});

test('sin eventos y sin corridas con tiempos: lo dice y no inventa nada', () => {
  const raiz = copiarEjemplo();
  const texto = formatearInforme(construirInforme(raiz, { corridas: join(carpetaTemporal(), 'nada') }));
  assert.match(texto, /^ {2}Por paso: sin eventos no se calcula/m);
  assert.match(texto, /^ {2}Sin tiempos por paso en las corridas en modo test: corré los journeys con Playwright para tener una referencia\.$/m);
  assert.equal(construirInforme(raiz, { corridas: join(carpetaTemporal(), 'nada') }).friccion.porPaso.length, 0);
});

test('una corrida que no pasó no sirve de referencia', () => {
  const raiz = copiarEjemplo();
  const corridas = join(carpetaTemporal(), 'c');
  registrarCorrida({ dir: corridas, journey: 'J-01', huella: 'x', build: 'b', resultado: 'failed', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 100 }] });
  assert.equal(construirInforme(raiz, { corridas }).friccion.porPaso.length, 0);
});

test('--json con --eventos: el mismo informe como datos; sin escribir nada en el proyecto', () => {
  const { raiz, corridas, archivo } = proyectoConDatos();
  const antes = arbol(raiz);
  const r = cli([raiz, '--json', '--eventos', archivo, '--corridas', corridas]);
  assert.deepEqual(arbol(raiz), antes);
  assert.equal(r.codigo, 0);
  const i = JSON.parse(r.salida);
  assert.equal(i.cvdd, 1);
  assert.deepEqual(i.friccion.eventos, { archivo: 'eventos.json', total: export_().length, cvdd: export_().length - 1, invalidos: 1, ilegibles: 0 });
  assert.deepEqual(i.friccion.porPaso.filter((f) => f.marcas.length).map((f) => [f.paso, f.marcas]), [[1, ['tiempo']], [2, ['abandono']]]);
  // Sin --eventos, la misma estructura con `eventos: null`.
  const sin = JSON.parse(cli([raiz, '--json', '--corridas', corridas]).salida);
  assert.equal(sin.friccion.eventos, null);
  assert.ok(Array.isArray(sin.friccion.porPaso));
});

test('las corridas se buscan en test-results/cvdd del proyecto (o CVDD_CORRIDAS) si no se pasa --corridas', () => {
  const raiz = copiarEjemplo();
  registrarCorrida({ dir: join(raiz, 'test-results', 'cvdd'), journey: 'J-01', huella: 'x', build: 'b', resultado: 'passed', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 77 }] });
  assert.match(cli([raiz]).salida, /J-01 · paso 1 «btn-nuevo-pedido»: 77 ms/);
  const otra = join(carpetaTemporal(), 'otras');
  registrarCorrida({ dir: otra, journey: 'J-01', huella: 'x', build: 'b', resultado: 'passed', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 88 }] });
  assert.match(cli([raiz], { CVDD_CORRIDAS: otra }).salida, /J-01 · paso 1 «btn-nuevo-pedido»: 88 ms/);
});

test('--eventos con un archivo que no existe o no es de eventos: sale con 1, dice el motivo y no imprime un informe a medias', () => {
  const raiz = copiarEjemplo();
  const malo = join(carpetaTemporal(), 'malo.json');
  writeFileSync(malo, '{"a":1}');
  const vacio = join(carpetaTemporal(), 'vacio.json');
  writeFileSync(vacio, '');
  for (const [archivo, motivo] of [[join(carpetaTemporal(), 'no-existe.json'), /No se pudo leer --eventos .*no-existe\.json: /], [malo, /No se pudo leer --eventos .*malo\.json: no encontré una lista de eventos/], [vacio, /el archivo está vacío/]]) {
    const r = cli([raiz, '--eventos', archivo]);
    assert.equal(r.codigo, 1, archivo);
    assert.equal(r.salida, '');
    assert.match(r.error, motivo);
  }
});

test('uso incorrecto de las opciones nuevas: sale con 2 y muestra el uso', () => {
  const raiz = copiarEjemplo();
  for (const args of [[raiz, '--eventos'], [raiz, '--eventos', '--json'], [raiz, '--corridas'], [raiz, '--otra'], [raiz, 'otra-carpeta', '--eventos', 'x.json']]) {
    const r = cli(args);
    assert.equal(r.codigo, 2, args.join(' '));
    assert.match(r.error, /cvdd informe \[carpeta\] \[--json\] \[--eventos <archivo\.json>\] \[--corridas <carpeta>\]/);
  }
});

test('una fricción marcada no cambia el código de salida: el informe sale con 0', () => {
  const { raiz, corridas, archivo } = proyectoConDatos();
  assert.equal(cli([raiz, '--eventos', archivo, '--corridas', corridas]).codigo, 0);
  escribir(raiz, 'cvdd/cvdd.yaml', 'roles: [x]\n');
  assert.equal(cli([raiz, '--eventos', archivo, '--corridas', corridas]).codigo, 1, 'sin proyecto legible, 1');
});

// ── v0.4 endurecido (S12) ──────────────────────────────────────────────────────────────────────────────────────────────────────
const textoCon = (raiz, corridas, eventos) => formatearInforme(construirInforme(raiz, { corridas, eventos: { archivo: 'e.json', ...normalizarEventos(eventos) } }));

test('A5 · el texto dice «más del triple», nunca «3 veces» (3001 ms sobre 1000 ms no se lee como un 3)', () => {
  const raiz = copiarEjemplo();
  const ev = [...[1, 2, 3, 4, 5].map((i) => paso('mision', 1, 1000, i)), paso('ayuda', 1, 3001, 20)];
  const texto = textoCon(raiz, join(carpetaTemporal(), 'nada'), ev);
  assert.match(texto, /^ {2}⚠ J-01 · paso 1 «btn-nuevo-pedido»: tarda 3001 ms \(mediana de 1\), más del triple de su referencia de 1000 ms \(primeras misiones\)\.$/m);
  assert.doesNotMatch(texto, /\d veces/);
});

test('M1 · con una referencia de menos de 100 ms el informe lo dice: se toma 100 ms como mínimo', () => {
  const raiz = copiarEjemplo();
  const ev = [...[1, 2, 3, 4, 5].map((i) => paso('mision', 1, 0, i)), paso('ayuda', 1, 450, 20)];
  const texto = textoCon(raiz, join(carpetaTemporal(), 'nada'), ev);
  assert.match(texto, /^ {2}⚠ J-01 · paso 1 «btn-nuevo-pedido»: tarda 450 ms \(mediana de 1\), más del triple de su referencia de 0 ms \(primeras misiones; se toma 100 ms como mínimo\)\.$/m);
});

test('A6 · una línea ilegible del archivo de eventos no corta el informe: se cuenta en la cabecera y en --json', () => {
  const raiz = copiarEjemplo();
  const archivo = join(carpetaTemporal(), 'eventos.jsonl');
  writeFileSync(archivo, [JSON.stringify(abandono(2)), 'basura', JSON.stringify(abandono(2)), '{"event":'].join('\n'));
  const r = cli([raiz, '--eventos', archivo, '--corridas', join(carpetaTemporal(), 'nada')]);
  assert.equal(r.codigo, 0, r.error);
  assert.match(r.salida, /^Fricción por paso \(eventos: eventos\.jsonl · 2 de CVDD, 0 que no se entendieron, 2 líneas que no se pudieron leer;/m);
  assert.equal(JSON.parse(cli([raiz, '--json', '--eventos', archivo]).salida).friccion.eventos.ilegibles, 2);
  // Una sola: en singular.
  writeFileSync(archivo, [JSON.stringify(abandono(2)), 'basura'].join('\n'));
  assert.match(cli([raiz, '--eventos', archivo]).salida, /1 de CVDD, 0 que no se entendieron, 1 línea que no se pudo leer;/);
});

test('A7 · --eventos con un archivo de más de 100 MB (en bytes) se rechaza antes de leerlo entero', () => {
  const raiz = copiarEjemplo();
  const grande = join(carpetaTemporal(), 'grande.json');
  const fd = openSync(grande, 'w');
  try { ftruncateSync(fd, 100 * 1024 * 1024 + 1); } finally { closeSync(fd); }
  const r = cli([raiz, '--eventos', grande]);
  assert.equal(r.codigo, 1);
  assert.equal(r.salida, '');
  assert.match(r.error, /No se pudo leer --eventos .*grande\.json: el archivo pesa más de 100 MB: exportá un período más corto/);
});

test('A8 · la referencia de las corridas es la de la última corrida que pasó, aunque la última de todas haya fallado; la publicación sigue mirando la última', () => {
  const raiz = copiarEjemplo();
  const corridas = join(carpetaTemporal(), 'c');
  registrarCorrida({ dir: corridas, journey: 'J-01', huella: 'x', build: 'b1', resultado: 'passed', fecha: '2026-04-01T10:00:00.000Z', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 100 }] });
  registrarCorrida({ dir: corridas, journey: 'J-01', huella: 'x', build: 'b2', resultado: 'failed', fecha: '2026-04-02T10:00:00.000Z', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 5 }] });
  const i = construirInforme(raiz, { corridas });
  assert.deepEqual(i.friccion.porPaso.map((f) => [f.paso, f.referencia]), [[1, { ms: 100, fuente: 'corridas', muestras: 1 }]]);
  assert.equal(leerCorrida(corridas, 'J-01').resultado, 'failed', 'lo que mira la regla de publicación (§7.1) es la última corrida');
  assert.equal(leerCorrida(corridas, 'J-01').build, 'b2');
  // Una corrida que pasó después reemplaza a la anterior que pasó.
  registrarCorrida({ dir: corridas, journey: 'J-01', huella: 'x', build: 'b3', resultado: 'passed', fecha: '2026-04-03T10:00:00.000Z', pasos: [{ ancla: 'btn-nuevo-pedido', ms: 250 }] });
  assert.equal(construirInforme(raiz, { corridas }).friccion.porPaso[0].referencia.ms, 250);
  // La carpeta de corridas sigue teniendo solo lo que tenía: nada que no sea de una corrida de un journey (J-NN.json) y su copia «.ok».
  assert.deepEqual(readdirSync(corridas).sort(), ['J-01.json', 'J-01.ok.json']);
});
