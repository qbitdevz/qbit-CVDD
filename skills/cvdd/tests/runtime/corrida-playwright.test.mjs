// Regla de publicación de punta a punta (docs/cvdd.md §7.1): una corrida real del runner de Playwright sobre la demo
// deja el registro que `verificarPublicacion` compara con el build de la misión. Con RN-02 rota el registro dice que falló.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { leerCorrida, verificarPublicacion } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, copiarEjemplo, limpiar, RAIZ_REPO, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const PLAYWRIGHT = join(RAIZ_REPO, 'node_modules', '@playwright', 'test', 'cli.js');

async function puertoLibre() {
  const s = createServer();
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  return port;
}

// Corre `playwright test` con la configuración de la demo copiada; devuelve { codigo, salida }.
async function correrPlaywright(dir, env) {
  const hijo = spawn(process.execPath, [PLAYWRIGHT, 'test', '-c', join(dir, 'cvdd', 'playwright.config.mjs')], {
    cwd: dir, env: { ...process.env, CI: '1', PORT: String(await puertoLibre()), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let salida = '';
  hijo.stdout.on('data', (d) => { salida += d; });
  hijo.stderr.on('data', (d) => { salida += d; });
  return { codigo: await new Promise((ok) => hijo.on('close', ok)), get salida() { return salida; } };
}

test('una corrida que pasa en modo test registra el build y la huella, y habilita la misión en ese mismo build', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.equal(r.codigo, 0, r.salida);
  const { bundle } = construirBundle(dir, { modo: 'validacion', build: 'build-7' });
  const corrida = leerCorrida(corridas, 'J-01');
  assert.equal(corrida.resultado, 'passed');
  assert.equal(corrida.build, 'build-7');
  assert.equal(corrida.huella, bundle.journeys[0].huella);
  assert.deepEqual(verificarPublicacion({ dir: corridas, build: 'build-7', journeys: bundle.journeys }), [{ id: 'J-01', ok: true }]);
  assert.equal(verificarPublicacion({ dir: corridas, build: 'build-8', journeys: bundle.journeys })[0].ok, false, 'otro build: no vale');
});

test('con RN-02 rota el journey falla en modo test y la misión no se ofrece', async () => {
  const dir = copiarEjemplo({ ejecutable: true });
  reemplazar(dir, 'app/app.js', 'return total > creditoDisponible;', 'return false;');
  const corridas = join(carpetaTemporal(), 'c');
  const r = await correrPlaywright(dir, { CVDD_BUILD: 'build-7', CVDD_CORRIDAS: corridas });
  assert.notEqual(r.codigo, 0, r.salida);
  assert.equal(leerCorrida(corridas, 'J-01').resultado, 'failed');
  const { bundle } = construirBundle(dir, { modo: 'validacion', build: 'build-7' });
  const [v] = verificarPublicacion({ dir: corridas, build: 'build-7', journeys: bundle.journeys });
  assert.equal(v.ok, false);
  assert.equal(v.motivo, 'J-01: en modo test no pasó sobre el build build-7: no se ofrece la misión.');
});
