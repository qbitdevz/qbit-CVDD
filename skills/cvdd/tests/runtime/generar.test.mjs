// Receta genérica (docs/cvdd.md §7.3) para herramientas sin el plugin de Vite (webpack, Next, esbuild): el mismo modo,
// la misma negativa a compilar `validacion` para producción y el bundle de journeys como un JSON.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verificarBuild } from '../../scripts/bundle/modo.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { lintProyecto } from '../../scripts/lib/lint.mjs';
import { carpetaTemporal, copiarEjemplo, limpiar, RAIZ_REPO, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'bundle', 'generar.mjs');
const correr = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, CVDD_MODO: '', CVDD_BUILD: 'build-9', CVDD_URL_PRODUCCION: '', CVDD_ENTORNO: '', ...env } });

test('verificarBuild: validacion solo se compila para un entorno de la lista; ayuda y off, para cualquiera', () => {
  const raiz = copiarEjemplo();
  for (const para of ['staging', 'development', 'test', 'qa', 'preview', ' Staging ', 'QA']) {
    assert.doesNotThrow(() => verificarBuild({ modo: 'validacion', para, raiz, env: {} }), para);
  }
  for (const para of ['production', 'prod', 'Production', 'produccion', 'prd', 'live', 'production-eu']) {
    assert.throws(() => verificarBuild({ modo: 'validacion', para, raiz, env: {} }), /CVDD_MODO=validacion no se puede compilar para producción.*No se generó nada/, para);
    for (const modo of ['off', 'ayuda']) assert.doesNotThrow(() => verificarBuild({ modo, para, raiz, env: {} }), `${modo} ${para}`);
  }
});

test('verificarBuild: un nombre desconocido, vacío o ausente no se compila (falla cerrado)', () => {
  const raiz = copiarEjemplo();
  for (const para of [undefined, null, '', '  ']) {
    assert.throws(() => verificarBuild({ modo: 'validacion', para, etiqueta: '--para', raiz, env: {} }), /falta decir para qué entorno es el build \(--para staging\); sin saberlo no se compila/, String(para));
  }
  assert.throws(() => verificarBuild({ modo: 'validacion', para: 'beta', etiqueta: '--para', raiz, env: {} }), /--para «beta» no es un entorno donde se permita validacion \(se permite: staging, development, test, qa, preview\)/);
});

test('verificarBuild: «produccion» (lo que declara el proyecto) tiene que ser true o false si se declara', () => {
  const raiz = copiarEjemplo();
  assert.throws(() => verificarBuild({ modo: 'validacion', para: 'staging', produccion: true, raiz, env: {} }), /no se puede compilar para producción/);
  assert.doesNotThrow(() => verificarBuild({ modo: 'validacion', para: 'staging', produccion: false, raiz, env: {} }));
  for (const produccion of [undefined, null, 'si', 0]) {
    assert.throws(() => verificarBuild({ modo: 'validacion', para: 'staging', produccion, raiz, env: {} }), /«esProduccion» tiene que devolver true o false/, String(produccion));
  }
  assert.doesNotThrow(() => verificarBuild({ modo: 'ayuda', para: 'x', produccion: undefined, raiz, env: {} }));
});

test('verificarBuild: el entorno de misión tampoco puede ser el de producción', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'roles:', 'produccion: https://app.example.com\nentorno_mision: https://app.example.com\nroles:');
  assert.throws(() => verificarBuild({ modo: 'validacion', para: 'staging', raiz, env: {} }), /CVDD no se ejecuta contra producción/);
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

test('generar: validacion para producción, para un nombre desconocido o sin decir para qué es, sale con 1 y no escribe nada', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'b.json');
  const rechazos = [
    [['--para', 'produccion'], /no se puede compilar para producción \(--para «produccion»\)/],
    [['--para', 'production'], /no se puede compilar para producción/],
    [['--para', 'Production'], /no se puede compilar para producción/],
    [['--para', 'prod'], /no se puede compilar para producción/],
    [['--para', 'prd'], /no se puede compilar para producción/],
    [['--para', 'live'], /no se puede compilar para producción/],
    [['--para', 'production-eu'], /no se puede compilar para producción/],
    [['--para', 'beta'], /--para «beta» no es un entorno donde se permita validacion \(se permite: staging, development, test, qa, preview\)/],
    [['--para', ''], /falta decir para qué entorno es el build \(--para staging\)/],
    [['--para', '  '], /falta decir para qué entorno es el build \(--para staging\)/],
    [[], /falta decir para qué entorno es el build \(--para staging\)/],
  ];
  for (const [args, mensaje] of rechazos) {
    const r = correr(['--modo', 'validacion', '--salida', salida, ...args, raiz]);
    assert.equal(r.status, 1, JSON.stringify(args));
    assert.match(r.stderr, mensaje, JSON.stringify(args));
    assert.match(r.stderr, /No se generó nada\./);
    assert.equal(existsSync(salida), false, JSON.stringify(args));
    assert.equal(r.stdout, '', JSON.stringify(args));
  }
});

test('generar: validacion compila para los entornos de la lista, con mayúsculas y espacios', () => {
  const raiz = copiarEjemplo();
  for (const para of ['staging', 'development', 'test', 'qa', 'preview', 'Staging', ' QA ']) {
    const r = correr(['--modo', 'validacion', '--para', para, raiz]);
    assert.equal(r.status, 0, `${para}: ${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).modo, 'validacion');
  }
});

test('generar: ayuda y off no miran --para: también con nombres de producción', () => {
  const raiz = copiarEjemplo();
  for (const para of ['production', 'prod', '', 'live']) {
    const r = correr(['--modo', 'ayuda', '--para', para, raiz]);
    assert.equal(r.status, 0, `${para}: ${r.stderr}`);
  }
  assert.equal(correr(['--para', 'production', raiz]).status, 0);
});

test('generar: entornos_validacion de cvdd.yaml reemplaza la lista; con producción o mal escrita, sale con 1', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'roles:', 'entornos_validacion: [uat, PreProd]\nroles:');
  assert.equal(correr(['--modo', 'validacion', '--para', ' UAT ', raiz]).status, 0);
  assert.equal(correr(['--modo', 'validacion', '--para', 'preprod', raiz]).status, 0);
  const viejo = correr(['--modo', 'validacion', '--para', 'staging', raiz]);
  assert.equal(viejo.status, 1);
  assert.match(viejo.stderr, /--para «staging» no es un entorno donde se permita validacion \(se permite: uat, preprod\)/);
  for (const valor of ['[staging, prod]', 'staging', '[]']) {
    const dir = copiarEjemplo();
    reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', `entornos_validacion: ${valor}\nroles:`);
    const r = correr(['--modo', 'validacion', '--para', 'staging', dir]);
    assert.equal(r.status, 1, valor);
    assert.match(r.stderr, /cvdd\.yaml: «entornos_validacion»/, valor);
    assert.equal(r.stdout, '');
  }
});

test('el lint también avisa de un entornos_validacion mal escrito', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'roles:', 'entornos_validacion: [production]\nroles:');
  const { errores } = lintProyecto(raiz);
  assert.ok(errores.some((e) => /cvdd\/cvdd\.yaml: «entornos_validacion» no puede incluir producción \(«production»\)/.test(e)), errores.join('\n'));
});

test('generar: un CVDD_BUILD inválido sale con 1 y un mensaje claro, sin traza de error ni archivo', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'b.json');
  const r = correr(['--modo', 'validacion', '--para', 'staging', '--salida', salida, raiz], { CVDD_BUILD: 'a b/../c' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'CVDD_BUILD «a b/../c» no es un id de build válido (letras, números y . _ + -, hasta 64 caracteres)\n');
  assert.equal(existsSync(salida), false);
});

test('generar: validacion sin id de build (sin CVDD_BUILD y fuera de git) sale con 1 y no escribe nada; ayuda sí compila', () => {
  const raiz = copiarEjemplo();
  const salida = join(carpetaTemporal(), 'b.json');
  const r = correr(['--modo', 'validacion', '--para', 'staging', '--salida', salida, raiz], { CVDD_BUILD: '' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'CVDD_MODO=validacion: no se sabe cuál es el build (definí CVDD_BUILD, por ejemplo con el commit, o compilá dentro de un repositorio git con un commit): las misiones se ofrecen solo sobre un build identificado. No se generó nada.\n');
  assert.equal(existsSync(salida), false);
  const ayuda = correr(['--modo', 'ayuda', '--salida', salida, raiz], { CVDD_BUILD: '' });
  assert.equal(ayuda.status, 0, ayuda.stderr);
  assert.equal(JSON.parse(readFileSync(salida, 'utf8')).build, null);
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

test('v0.3: generar --modo validacion lleva en el bundle el entorno de --para (normalizado), para la evidencia', () => {
  const raiz = copiarEjemplo();
  assert.equal(JSON.parse(correr(['--modo', 'validacion', '--para', ' Staging ', raiz]).stdout).entorno, 'staging');
  assert.equal('entorno' in JSON.parse(correr(['--modo', 'ayuda', '--para', 'staging', raiz]).stdout), false);
});
