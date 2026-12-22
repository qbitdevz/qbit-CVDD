// Regla de publicación de punta a punta (docs/cvdd.md §7.1): una corrida real del runner de Playwright sobre la demo
// deja el registro que `verificarPublicacion` compara con el build de la misión. Con RN-02 rota el registro dice que falló.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { leerCorrida, verificarPublicacion } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, journeyYaml, limpiar, RAIZ_REPO, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const PLAYWRIGHT = join(RAIZ_REPO, 'node_modules', '@playwright', 'test', 'cli.js');

async function puertoLibre() {
  const s = createServer();
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  return port;
}

// Corre `playwright test` con la configuración de la demo copiada; devuelve { codigo, salida }. Si no termina en
// `limiteMs` lo mata y lo dice en la salida (código «timeout»): una prueba colgada falla en vez de colgar la suite.
const LIMITE_MS = 120_000;
async function correrPlaywright(dir, env, limiteMs = LIMITE_MS) {
  const hijo = spawn(process.execPath, [PLAYWRIGHT, 'test', '-c', join(dir, 'cvdd', 'playwright.config.mjs')], {
    cwd: dir, env: { ...process.env, CI: '1', PORT: String(await puertoLibre()), ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let salida = '';
  hijo.stdout.on('data', (d) => { salida += d; });
  hijo.stderr.on('data', (d) => { salida += d; });
  let vencio = false;
  const reloj = setTimeout(() => {
    vencio = true;
    salida += `\n[timeout] playwright no terminó en ${limiteMs} ms: se lo mató.\n`;
    try { process.kill(-hijo.pid, 'SIGKILL'); } catch { hijo.kill('SIGKILL'); } // el grupo: también el servidor de la demo
  }, limiteMs);
  const codigo = await new Promise((ok) => hijo.on('close', ok));
  clearTimeout(reloj);
  return { codigo: vencio ? 'timeout' : codigo, get salida() { return salida; } };
}

test('una corrida que pasa en modo test registra el build y la huella, y habilita la misión en ese mismo build', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.equal(r.codigo, 0, r.salida);
  const { bundle } = construirBundle(dir, { modo: 'validacion', build: 'build-7', entorno: 'staging' });
  const corrida = leerCorrida(corridas, 'J-01');
  assert.equal(corrida.resultado, 'passed');
  assert.equal(corrida.build, 'build-7');
  assert.equal(corrida.huella, bundle.journeys[0].huella);
  assert.deepEqual(verificarPublicacion({ dir: corridas, build: 'build-7', journeys: bundle.journeys }), [{ id: 'J-01', ok: true }]);
  assert.equal(verificarPublicacion({ dir: corridas, build: 'build-8', journeys: bundle.journeys })[0].ok, false, 'otro build: no vale');
});

test('v0.4: una corrida real deja el tiempo de cada paso del journey (en orden, con su ancla) para la referencia de fricción', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.equal(r.codigo, 0, r.salida);
  const corrida = leerCorrida(corridas, 'J-01');
  assert.deepEqual(corrida.pasos.map((p) => p.ancla), ['btn-nuevo-pedido', 'sel-comprador', 'sel-producto', 'btn-enviar-pedido']);
  assert.ok(corrida.pasos.every((p) => Number.isInteger(p.ms) && p.ms >= 0 && p.ms < 30_000), JSON.stringify(corrida.pasos));
  // Se sigue ofreciendo igual: el campo nuevo no toca la regla de publicación.
  const { bundle } = construirBundle(dir, { modo: 'validacion', build: 'build-7', entorno: 'staging' });
  assert.deepEqual(verificarPublicacion({ dir: corridas, build: 'build-7', journeys: bundle.journeys }), [{ id: 'J-01', ok: true }]);
});

test('con RN-02 rota el journey falla en modo test y la misión no se ofrece', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  reemplazar(dir, 'app/app.js', 'return total > creditoDisponible;', 'return false;');
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.notEqual(r.codigo, 0, r.salida);
  assert.equal(leerCorrida(corridas, 'J-01').resultado, 'failed');
  const { bundle } = construirBundle(dir, { modo: 'validacion', build: 'build-7', entorno: 'staging' });
  const [v] = verificarPublicacion({ dir: corridas, build: 'build-7', journeys: bundle.journeys });
  assert.equal(v.ok, false);
  assert.equal(v.motivo, 'J-01: en modo test no pasó sobre el build build-7: no se ofrece la misión.');
});

test('cada journey deja su propia corrida, identificada por su id: uno que pasa y otro que falla no se pisan', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  // J-02 comprueba un texto que la demo no muestra: falla. J-01 sigue pasando.
  escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['test'] }).replace('contiene: "Todavía"', 'contiene: "Un texto que la demo no muestra"'));
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.notEqual(r.codigo, 0, r.salida);
  assert.equal(leerCorrida(corridas, 'J-01').resultado, 'passed');
  assert.notEqual(leerCorrida(corridas, 'J-02').resultado, 'passed');
  assert.equal(leerCorrida(corridas, 'J-01').journey, 'J-01');
});

test('el helper no cuelga la suite: si Playwright no termina en el límite lo mata y lo dice', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: join(carpetaTemporal(), 'c') }, 150);
  assert.equal(r.codigo, 'timeout');
  assert.match(r.salida, /\[timeout\] playwright no terminó en 150 ms: se lo mató\./);
});
