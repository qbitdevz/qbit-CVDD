// Receta genérica (docs/cvdd.md §7.3) para herramientas sin el plugin de Vite (webpack, Next, esbuild): el mismo modo,
// la misma negativa a compilar `validacion` para producción y el bundle de journeys como un JSON.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verificarBuild } from '../../scripts/bundle/modo.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { carpetaTemporal, copiarEjemplo, limpiar, RAIZ_REPO, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'bundle', 'generar.mjs');
const correr = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, CVDD_MODO: '', CVDD_BUILD: 'build-9', CVDD_URL_PRODUCCION: '', CVDD_ENTORNO: '', ...env } });

test('verificarBuild: validacion no se compila para producción; ayuda y off sí', () => {
  const raiz = copiarEjemplo();
  assert.throws(() => verificarBuild({ modo: 'validacion', produccion: true, raiz, env: {} }), /CVDD_MODO=validacion no se puede compilar para producción.*No se generó nada/);
  for (const modo of ['off', 'ayuda']) assert.doesNotThrow(() => verificarBuild({ modo, produccion: true, raiz, env: {} }), modo);
  assert.doesNotThrow(() => verificarBuild({ modo: 'validacion', produccion: false, raiz, env: {} }));
});

test('verificarBuild: sin saber si es producción, validacion no se compila (falla cerrado)', () => {
  const raiz = copiarEjemplo();
  for (const produccion of [undefined, null, 'si']) {
    assert.throws(() => verificarBuild({ modo: 'validacion', produccion, raiz, env: {} }), /declará si el build es para producción/, String(produccion));
  }
});

test('verificarBuild: el entorno de misión tampoco puede ser el de producción', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'roles:', 'produccion: https://app.example.com\nentorno_mision: https://app.example.com\nroles:');
  assert.throws(() => verificarBuild({ modo: 'validacion', produccion: false, raiz, env: {} }), /CVDD no se ejecuta contra producción/);
});

test('generar: arma el bundle de ayuda en stdout, igual que el que usa el plugin', () => {
  const raiz = copiarEjemplo();
  const r = correr(['--modo', 'ayuda', raiz]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), construirBundle(raiz, { modo: 'ayuda' }).bundle);
});

test('generar: el modo sale de CVDD_MODO y la salida puede ser un archivo', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'cvdd-bundle.json');
  const r = correr(['--para', 'staging', '--salida', salida, raiz], { CVDD_MODO: 'validacion' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  const b = JSON.parse(readFileSync(salida, 'utf8'));
  assert.equal(b.modo, 'validacion');
  assert.equal(b.build, 'build-9');
  assert.equal(b.journeys[0].id, 'J-01');
  assert.match(b.journeys[0].huella, /^[0-9a-f]{16}$/);
});

test('generar: validacion para producción, o sin decir para qué es, sale con 1 y no escribe nada', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'b.json');
  for (const args of [['--para', 'produccion'], ['--para', 'production'], []]) {
    const r = correr(['--modo', 'validacion', '--salida', salida, ...args, raiz]);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /CVDD_MODO=validacion no se puede compilar para producción|declará si el build es para producción/);
    assert.equal(existsSync(salida), false);
    assert.equal(r.stdout, '');
  }
});

test('generar: off no genera nada y sale con 0', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'b.json');
  const r = correr(['--salida', salida, raiz]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(existsSync(salida), false);
});

test('generar: un journey inválido sale con 1, dice cuál y no escribe nada', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'evento: click', 'evento: tocar');
  const salida = join(carpetaTemporal(), 'b.json');
  const r = correr(['--modo', 'ayuda', '--salida', salida, raiz]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /los journeys no son válidos[\s\S]*J-01\.yaml: paso 1: evento «tocar» inválido/);
  assert.equal(existsSync(salida), false);
});

test('generar: uso incorrecto sale con 2', () => {
  const raiz = copiarEjemplo();
  for (const args of [['--modo', 'on', raiz], ['--modo'], ['--nada', raiz], [raiz, raiz]]) {
    const r = correr(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Uso:/);
  }
});
