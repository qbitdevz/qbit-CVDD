// v0.3 · Informe (docs/cvdd.md §11.1): cobertura, vencidos, resultados de las misiones y fricción. Solo lee: no escribe
// nada. `cvdd informe [carpeta] [--json]`.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { construirInforme, formatearInforme } from '../../scripts/lib/informe.mjs';
import { registrarResultado } from '../../scripts/lib/registrar.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, limpiar, publicar, RAIZ_REPO, reemplazar, resultadoJ01 } from './helpers.mjs';

afterEach(limpiar);
const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'cvdd.mjs');
const AHORA = () => new Date('2026-04-10T12:00:00Z');

// Una demo con tres resultados de J-01: aprobada (con fricción de tiempo), feedback y «no cumple».
async function conResultados() {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz);
  const registrar = async (opciones) => {
    const r = registrarResultado({ raiz, env: { CVDD_CORRIDAS: corridas }, ahora: AHORA, resultado: await resultadoJ01(raiz, opciones) });
    assert.equal(r.ok, true, r.motivo);
    return r;
  };
  await registrar({ friccion: [{ tipo: 'tiempo', limite: 90, real: 120 }] });
  await registrar({ resultado: 'no_es_lo_que_quiero', fecha: '2026-04-03T10:00:00-03:00', friccion: [{ tipo: 'errores', limite: 1, real: 3 }] });
  await registrar({ resultado: 'no_cumple', fecha: '2026-04-04T09:30:00-03:00', persona: { nombre: 'Lucía Pérez', rol: 'vendedora', organizacion: 'Distribuidora Norte' } });
  return raiz;
}

// Árbol de archivos con su tamaño y fecha de modificación: para ver que el informe no escribe nada.
function huellaDelArbol(dir, rel = '') {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = join(rel, e.name);
    return e.isDirectory() ? huellaDelArbol(dir, r) : [`${r}:${statSync(join(dir, r)).mtimeMs}:${statSync(join(dir, r)).size}`];
  });
}

test('el informe resume cobertura, vencidos, resultados por journey y fricción, con el texto exacto', async () => {
  const raiz = await conResultados();
  const antes = huellaDelArbol(raiz);
  const texto = formatearInforme(construirInforme(raiz));
  assert.deepEqual(huellaDelArbol(raiz), antes, 'el informe no escribe nada');
  assert.equal(texto, `CVDD informe · contrato bcdd/contrato.md v2 (aprobado) · 1 journey

Cobertura: 1 de 5 RN acordadas con pantalla tienen journey; 1 tiene motivo en «sin_mision» (RN-01); 3 sin journey ni motivo (RN-03, RN-04, RN-05).
Vencidos: ninguno.

Misiones:
  J-01 · Un pedido que supera el crédito espera al encargado
    1 aprobada (última 2026-04-02 · Marta Gómez), 1 con feedback, 1 «no cumple».

Feedback para el modo Actualizar de BCDD:
  · cvdd/feedback/2026-04-03-J-01.md · J-01 · 2026-04-03 · Marta Gómez
Reportes «no cumple» (para una tarea ODD con un test de Playwright en rojo):
  · cvdd/no-cumple/2026-04-04-J-01.md · J-01 · 2026-04-04 · Lucía Pérez

Fricción: 2 resultados superaron un límite de su journey.
  · J-01 · cvdd/aceptaciones/2026-04-02-J-01.json · tiempo: límite 90 s, real 120 s
  · J-01 · cvdd/feedback/2026-04-03-J-01.md · errores: límite 1, real 3
  Por paso: sin eventos no se calcula el tiempo observado ni el abandono (pasá --eventos <archivo.json> con lo que exportó PostHog, sección 10).
  Sin tiempos por paso en las corridas en modo test: corré los journeys con Playwright para tener una referencia.

Advertencias:
  · J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.
  · bcdd/contrato.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».
  · bcdd/contrato.md: RN-04 está acordada y no tiene journey ni motivo en «sin_mision».
  · bcdd/contrato.md: RN-05 está acordada y no tiene journey ni motivo en «sin_mision».
`);
});

test('--json: el mismo informe como datos', async () => {
  const raiz = await conResultados();
  const i = construirInforme(raiz);
  assert.equal(i.cvdd, 1);
  assert.deepEqual(i.proyecto, { fuente: 'bcdd', ruta: 'bcdd/contrato.md', version: 2, estado: 'aprobado', journeys: 1 });
  assert.deepEqual(i.cobertura, { total: 5, conJourney: ['RN-02'], conMotivo: ['RN-01'], sinJourney: ['RN-03', 'RN-04', 'RN-05'] });
  assert.deepEqual(i.vencidos, []);
  assert.deepEqual(i.errores, []);
  assert.equal(i.misiones.length, 1);
  assert.deepEqual({ ...i.misiones[0], ultima: undefined }, { journey: 'J-01', titulo: 'Un pedido que supera el crédito espera al encargado', rol: 'vendedor', aprobadas: 1, feedback: 1, noCumple: 1, ultima: undefined });
  assert.deepEqual(i.misiones[0].ultima, { archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json', fecha: '2026-04-02', persona: 'Marta Gómez', vigente: true });
  assert.deepEqual(i.resultados.map((r) => [r.archivo, r.tipo, r.journey, r.fecha]), [
    ['cvdd/aceptaciones/2026-04-02-J-01.json', 'aceptacion', 'J-01', '2026-04-02'],
    ['cvdd/feedback/2026-04-03-J-01.md', 'feedback', 'J-01', '2026-04-03'],
    ['cvdd/no-cumple/2026-04-04-J-01.md', 'no_cumple', 'J-01', '2026-04-04'],
  ]);
  assert.deepEqual(i.friccion.limites.map((f) => [f.journey, f.archivo, f.items]), [
    ['J-01', 'cvdd/aceptaciones/2026-04-02-J-01.json', [{ tipo: 'tiempo', limite: 90, real: 120 }]],
    ['J-01', 'cvdd/feedback/2026-04-03-J-01.md', [{ tipo: 'errores', limite: 1, real: 3 }]],
  ]);
  // v0.4: por paso, sin eventos ni tiempos de corridas no hay nada que calcular (con ellos: informe-friccion.test.mjs).
  assert.deepEqual(i.friccion.porPaso, []);
  assert.equal(i.friccion.eventos, null);
  assert.ok(i.avisos.length >= 4);
});

test('un journey vencido se nombra, y la evidencia anterior de una regla que cambió se marca como vieja', async () => {
  const raiz = await conResultados();
  reemplazar(raiz, 'bcdd/contrato.md', 'queda frenado hasta que', 'queda en espera hasta que');
  const i = construirInforme(raiz);
  assert.deepEqual(i.vencidos, [{ journey: 'J-01', motivo: 'cambió la regla RN-02' }]);
  assert.equal(i.misiones[0].ultima.vigente, false);
  assert.equal(i.errores.length, 0, 'el vencimiento ya está en «Vencidos»: no se repite como error');
  const texto = formatearInforme(i);
  assert.match(texto, /^Vencidos: J-01 \(cambió la regla RN-02\)\.$/m);
  assert.match(texto, /^ {4}⚠ La última aprobación es anterior al cambio de la regla: hay que repetir la misión\.$/m);
});

test('un journey sin resultados se dice, y sin ningún archivo el informe lo cuenta sin fallar', async () => {
  const raiz = copiarEjemplo();
  const i = construirInforme(raiz);
  assert.deepEqual(i.resultados, []);
  assert.deepEqual(i.friccion.limites, []);
  const texto = formatearInforme(i);
  assert.match(texto, /^ {2}J-01 · Un pedido que supera el crédito espera al encargado\n {4}Sin resultados todavía\.$/m);
  assert.match(texto, /^Fricción: ningún resultado superó un límite de su journey\.$/m);
  assert.doesNotMatch(texto, /Feedback para/);
  assert.doesNotMatch(texto, /Reportes «no cumple»/);
});

test('un archivo de resultado que no se puede leer se avisa y no corta el informe', async () => {
  const raiz = await conResultados();
  escribir(raiz, 'cvdd/aceptaciones/2026-04-09-J-01.json', '{ no es json');
  escribir(raiz, 'cvdd/aceptaciones/notas.txt', 'esto no es un resultado');
  const i = construirInforme(raiz);
  assert.deepEqual(i.ilegibles, ['cvdd/aceptaciones/2026-04-09-J-01.json']);
  assert.equal(i.misiones[0].aprobadas, 1);
  assert.match(formatearInforme(i), /^No se pudo leer: cvdd\/aceptaciones\/2026-04-09-J-01\.json$/m);
});

test('modo propia: el informe usa reglas.md, sin requisitos ni estado', async () => {
  const { EJEMPLO_SOLO } = await import('./helpers.mjs');
  const { cpSync } = await import('node:fs');
  const raiz = carpetaTemporal();
  cpSync(EJEMPLO_SOLO, raiz, { recursive: true });
  const i = construirInforme(raiz);
  assert.deepEqual(i.proyecto, { fuente: 'propia', ruta: 'cvdd/reglas.md', version: 1, estado: null, journeys: 1 });
  assert.match(formatearInforme(i), /^CVDD informe · reglas cvdd\/reglas\.md v1 · 1 journey$/m);
  assert.deepEqual(i.cobertura, { total: 2, conJourney: ['RN-01'], conMotivo: ['RN-02'], sinJourney: [] });
});

test('un proyecto que no se puede leer: el informe dice por qué (errores) y la CLI sale con 1', () => {
  const raiz = carpetaTemporal();
  const i = construirInforme(raiz);
  assert.equal(i.proyecto, null);
  assert.equal(i.errores[0], 'cvdd/cvdd.yaml: no existe el archivo (configuración del proyecto: contrato y roles).');
  const r = spawnSync(process.execPath, [CLI, 'informe', raiz], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^✖ cvdd\/cvdd\.yaml: no existe el archivo/m);
});

test('CLI: cvdd informe [carpeta] imprime el texto y sale con 0; --json imprime los datos', async () => {
  const raiz = await conResultados();
  const texto = spawnSync(process.execPath, [CLI, 'informe', raiz], { encoding: 'utf8' });
  assert.equal(texto.status, 0, texto.stderr);
  assert.equal(texto.stdout, formatearInforme(construirInforme(raiz)));
  const json = spawnSync(process.execPath, [CLI, 'informe', raiz, '--json'], { encoding: 'utf8' });
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(construirInforme(raiz))));
  const enLaCarpeta = spawnSync(process.execPath, [CLI, 'informe', '--json'], { encoding: 'utf8', cwd: raiz });
  assert.equal(enLaCarpeta.status, 0, enLaCarpeta.stderr);
  assert.equal(JSON.parse(enLaCarpeta.stdout).proyecto.ruta, 'bcdd/contrato.md');
});

test('CLI: opciones o carpetas que no existen son uso incorrecto (2), y lint y sellar siguen como estaban', () => {
  for (const args of [['informe', '--otra'], ['informe', 'a', 'b'], ['informe', join(carpetaTemporal(), 'no-existe')]]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
  }
  const ayuda = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.match(ayuda.stdout, /cvdd informe \[carpeta\] \[--json\]/);
  assert.match(ayuda.stdout, /cvdd lint \[carpeta\]/);
  assert.equal(spawnSync(process.execPath, [CLI, 'lint', copiarEjemplo()], { encoding: 'utf8' }).status, 0);
});

// ── S10 D3: el orden es el de la hora real, no el del nombre del archivo ─────────────────────────────────────
const evidencia = (persona, fecha) => `${JSON.stringify({
  cvdd: 1, journey: 'J-01', contrato: { ruta: 'bcdd/contrato.md', version: 2, req: 'REQ-03', rn: ['RN-02'] }, sello: { 'RN-02': { regla: 'sha256:0d21927f8dce' } },
  build: { commit: 'build-1', entorno: 'staging' }, persona: { nombre: persona, rol: 'encargado', organizacion: 'Distribuidora Norte' }, fecha, resultado: 'aprobada',
  comprobacion: [{ ancla: 'estado-pedido', ok: true }],
}, null, 2)}\n`;

test('D3: la última aprobación sale de la fecha con hora y, si empatan, del número del sufijo: -10 es después de -9 y de -2, aunque el nombre ordene al revés', () => {
  const raiz = copiarEjemplo();
  escribir(raiz, 'cvdd/aceptaciones/2026-04-02-J-01.json', evidencia('Ana', '2026-04-02T09:00:00-03:00'));
  escribir(raiz, 'cvdd/aceptaciones/2026-04-02-J-01-2.json', evidencia('Beto', '2026-04-02T10:00:00-03:00'));
  escribir(raiz, 'cvdd/aceptaciones/2026-04-02-J-01-9.json', evidencia('Dora', '2026-04-02T11:00:00-03:00'));
  escribir(raiz, 'cvdd/aceptaciones/2026-04-02-J-01-10.json', evidencia('Carla', '2026-04-02T11:00:00-03:00'));
  const i = construirInforme(raiz);
  assert.deepEqual(i.resultados.map((r) => r.archivo), [
    'cvdd/aceptaciones/2026-04-02-J-01.json', 'cvdd/aceptaciones/2026-04-02-J-01-2.json', 'cvdd/aceptaciones/2026-04-02-J-01-9.json', 'cvdd/aceptaciones/2026-04-02-J-01-10.json',
  ]);
  assert.deepEqual(i.misiones[0].ultima, { archivo: 'cvdd/aceptaciones/2026-04-02-J-01-10.json', fecha: '2026-04-02', persona: 'Carla', vigente: true });
  assert.match(formatearInforme(i), /^ {4}4 aprobadas \(última 2026-04-02 · Carla\), 0 con feedback, 0 «no cumple»\.$/m);
});

test('D3: con husos distintos manda el instante real, no el día del nombre del archivo', () => {
  const raiz = copiarEjemplo();
  // A: 2026-04-03 02:50 UTC (el nombre dice día 2). B: 2026-04-02 20:00 UTC (el nombre dice día 3).
  escribir(raiz, 'cvdd/aceptaciones/2026-04-02-J-01.json', evidencia('Ana', '2026-04-02T23:50:00-03:00'));
  escribir(raiz, 'cvdd/aceptaciones/2026-04-03-J-01.json', evidencia('Beto', '2026-04-03T01:00:00+05:00'));
  const i = construirInforme(raiz);
  assert.deepEqual(i.resultados.map((r) => r.persona), ['Beto', 'Ana']);
  assert.equal(i.misiones[0].ultima.persona, 'Ana');
  assert.equal(i.misiones[0].ultima.fecha, '2026-04-02');
});

test('D3: lo que no trae hora (feedback y «no cumple» llevan solo el día) se ordena por día y por el número del sufijo; una fecha ilegible cae al día del nombre', () => {
  const raiz = copiarEjemplo();
  const md = (dia) => `---\ncvdd: 1\njourney: J-01\ncontrato: { version: 2, req: REQ-03, rn: [RN-02] }\npersona: Marta Gómez · encargado · Distribuidora Norte\nfecha: ${dia}\n---\n\n## Lo que dijo\n> «x»\n`;
  for (const n of ['', '-2', '-10', '-3']) escribir(raiz, `cvdd/feedback/2026-04-02-J-01${n}.md`, md('2026-04-02'));
  escribir(raiz, 'cvdd/feedback/2026-04-01-J-01.md', md('2026-04-01'));
  escribir(raiz, 'cvdd/aceptaciones/2026-04-05-J-01.json', evidencia('Ana', 'ayer'));
  const i = construirInforme(raiz);
  assert.deepEqual(i.resultados.map((r) => r.archivo), [
    'cvdd/feedback/2026-04-01-J-01.md', 'cvdd/feedback/2026-04-02-J-01.md', 'cvdd/feedback/2026-04-02-J-01-2.md', 'cvdd/feedback/2026-04-02-J-01-3.md', 'cvdd/feedback/2026-04-02-J-01-10.md',
    'cvdd/aceptaciones/2026-04-05-J-01.json',
  ]);
});
