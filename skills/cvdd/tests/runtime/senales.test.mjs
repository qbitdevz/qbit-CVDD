// `mision.mjs sesion` y las señales (docs/cvdd.md §7.2, §11.1): los espacios de prueba se descartan con Ctrl+C
// (SIGINT), SIGTERM o SIGHUP en cualquier momento —también mientras se siembra— y cerrar la entrada no termina la
// sesión cuando no es una terminal. Se corre el CLI de verdad con un adaptador lento que deja registro.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { registrarCorrida } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, journeyYaml, limpiar, RAIZ_REPO } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const SIEMBRA = join(RAIZ_REPO, 'skills', 'cvdd', 'tests', 'runtime', 'siembra-lenta.mjs');
const BUILD = 'build-1';
const hijos = [];
afterEach(() => {
  for (const h of hijos.splice(0)) if (h.exitCode === null) h.kill('SIGKILL');
  limpiar();
});

// Un proyecto con dos misiones listas (J-01 y J-02) y el adaptador lento; el entorno es local y no hay servidor.
function proyecto() {
  const raiz = copiarEjemplo();
  escribir(raiz, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] }));
  const corridas = join(carpetaTemporal(), 'corridas');
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD });
  for (const j of bundle.journeys) registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = { ...process.env, CVDD_BUILD: BUILD, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_URL_PRODUCCION: '' };
  return { raiz, env, log, lineas: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

function lanzar(p, { stdin = 'pipe', extra = {} } = {}) {
  const hijo = spawn(process.execPath, [CLI, 'sesion', p.raiz], { env: { ...p.env, ...extra }, stdio: [stdin, 'pipe', 'pipe'] });
  hijos.push(hijo);
  const r = { hijo, salida: '', error: '' };
  hijo.stdout.on('data', (d) => { r.salida += d; });
  hijo.stderr.on('data', (d) => { r.error += d; });
  r.cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => ok({ codigo, senal })));
  return r;
}

async function esperar(condicion, descripcion, ms = 20_000) {
  const inicio = Date.now();
  while (!condicion()) {
    if (Date.now() - inicio > ms) throw new Error(`se esperaba: ${descripcion}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('D2: una señal a mitad de la siembra descarta lo ya creado y lo que estaba en curso, no entrega enlaces y sale con 1', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  assert.deepEqual(p.lineas(), ['CREANDO J-01', 'CREAR J-01-1', 'CREANDO J-02']);
  r.hijo.kill('SIGINT');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null, 'el proceso no murió por la señal: la atendió');
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.ok(lineas.includes('CREAR J-02-2'), 'la creación en curso terminó');
  assert.ok(lineas.includes('DESCARTAR J-01-1'), lineas.join('\n'));
  assert.ok(lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
  assert.equal(r.salida.includes('Mensaje para el cliente'), false);
  assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
  assert.equal(r.error, 'Interrumpido (SIGINT) antes de entregar los enlaces: se descartaron 2 espacios de prueba.\n');
});

test('D2: una señal con el primer espacio todavía en curso lo descarta cuando vuelve', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 en curso');
  r.hijo.kill('SIGTERM');
  const { codigo } = await r.cierre;
  assert.equal(codigo, 1, r.error);
  assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1']);
  assert.equal(r.error, 'Interrumpido (SIGTERM) antes de entregar los enlaces: se descartó 1 espacio de prueba.\n');
});

test('D2: una segunda señal mientras se descarta no interrumpe el descarte', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '300', CVDD_DESCARTE_MS: '400' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  r.hijo.kill('SIGINT');
  await esperar(() => p.lineas().some((l) => l.startsWith('DESCARTANDO ')), 'el descarte empezó');
  r.hijo.kill('SIGINT');
  r.hijo.kill('SIGTERM');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.ok(lineas.includes('DESCARTAR J-01-1') && lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
  assert.match(r.error, /Ya se están descartando los espacios de prueba/);
});

for (const senal of ['SIGHUP', 'SIGTERM', 'SIGINT']) {
  test(`D2: ${senal} con la sesión abierta descarta todos los espacios y sale con 0`, async () => {
    const p = proyecto();
    const r = lanzar(p);
    await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
    assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR')).length, 0);
    r.hijo.kill(senal);
    const { codigo, senal: murio } = await r.cierre;
    assert.equal(murio, null);
    assert.equal(codigo, 0, r.error);
    const lineas = p.lineas();
    assert.ok(lineas.includes('DESCARTAR J-01-1') && lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
    assert.match(r.salida, /Se descartaron 2 espacios de prueba\./);
  });
}

test('D2: con la entrada cerrada (/dev/null) los enlaces siguen vivos hasta que llega una señal', async () => {
  const p = proyecto();
  const r = lanzar(p, { stdin: 'ignore' });
  await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
  assert.match(r.salida, /La entrada no es una terminal: cerrarla no termina la sesión; terminala con SIGINT, SIGTERM o SIGHUP\./);
  await pausa(1500);
  assert.equal(r.hijo.exitCode, null, 'la sesión sigue viva');
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR')).length, 0, 'nada se descartó');
  r.hijo.kill('SIGTERM');
  assert.equal((await r.cierre).codigo, 0, r.error);
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);
});

test('D2: cerrar una entrada que es un pipe tampoco termina la sesión, pero escribir una línea (Enter) sí', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
  r.hijo.stdin.end();
  await pausa(1200);
  assert.equal(r.hijo.exitCode, null);
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 0);
  r.hijo.kill('SIGHUP');
  assert.equal((await r.cierre).codigo, 0, r.error);

  const q = proyecto();
  const s = lanzar(q);
  await esperar(() => s.salida.includes('Apretá Enter'), 'los enlaces');
  s.hijo.stdin.write('\n');
  assert.equal((await s.cierre).codigo, 0, s.error);
  assert.equal(q.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);
  assert.equal(existsSync(q.log), true);
});
