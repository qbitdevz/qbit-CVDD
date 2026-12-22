// Regla de publicación (docs/cvdd.md §7.1): «Una misión solo se ofrece al cliente si su journey pasó en modo `test`
// sobre el mismo build». Registro de corridas, id del build y verificación.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { idBuild } from '../../scripts/bundle/build-id.mjs';
import { dirCorridas, leerCorrida, registrarCorrida, verificarPublicacion } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, limpiar } from './helpers.mjs';

afterEach(limpiar);

const J01 = { id: 'J-01', huella: 'aaaaaaaaaaaaaaaa' };

test('registrarCorrida guarda una corrida por journey y leerCorrida la devuelve', () => {
  const dir = carpetaTemporal();
  const ruta = registrarCorrida({ dir: join(dir, 'a', 'b'), journey: 'J-01', huella: J01.huella, build: 'abc123', resultado: 'passed', fecha: '2026-04-02T10:00:00.000Z' });
  assert.equal(ruta, join(dir, 'a', 'b', 'J-01.json'));
  assert.deepEqual(JSON.parse(readFileSync(ruta, 'utf8')), {
    cvdd: 1, journey: 'J-01', build: 'abc123', huella: 'aaaaaaaaaaaaaaaa', resultado: 'passed', fecha: '2026-04-02T10:00:00.000Z',
  });
  assert.deepEqual(leerCorrida(join(dir, 'a', 'b'), 'J-01'), JSON.parse(readFileSync(ruta, 'utf8')));
  assert.equal(leerCorrida(join(dir, 'a', 'b'), 'J-02'), null);
});

test('v0.4: la corrida guarda el tiempo de cada paso (ancla y milisegundos enteros) para la referencia de fricción; sin pasos, el registro es el de siempre', () => {
  const dir = carpetaTemporal();
  const base = { dir, journey: 'J-01', huella: J01.huella, build: 'abc123', resultado: 'passed', fecha: '2026-04-02T10:00:00.000Z' };
  const ruta = registrarCorrida({ ...base, pasos: [{ ancla: 'btn-nuevo-pedido', ms: 120.4 }, { ancla: 'sel-comprador', ms: 80 }] });
  assert.deepEqual(JSON.parse(readFileSync(ruta, 'utf8')), {
    cvdd: 1, journey: 'J-01', build: 'abc123', huella: 'aaaaaaaaaaaaaaaa', resultado: 'passed', fecha: '2026-04-02T10:00:00.000Z',
    pasos: [{ ancla: 'btn-nuevo-pedido', ms: 120 }, { ancla: 'sel-comprador', ms: 80 }],
  });
  assert.deepEqual(leerCorrida(dir, 'J-01').pasos, [{ ancla: 'btn-nuevo-pedido', ms: 120 }, { ancla: 'sel-comprador', ms: 80 }]);
  // Lo que no es un tiempo de paso se descarta; si no queda nada, no hay campo.
  registrarCorrida({ ...base, pasos: [{ ancla: 3, ms: 5 }, { ancla: 'x', ms: -1 }, { ancla: 'y', ms: Number.NaN }, null, 'z', { ancla: 'ok', ms: 7 }] });
  assert.deepEqual(leerCorrida(dir, 'J-01').pasos, [{ ancla: 'ok', ms: 7 }]);
  registrarCorrida({ ...base, pasos: [] });
  assert.equal('pasos' in leerCorrida(dir, 'J-01'), false);
  registrarCorrida({ ...base });
  assert.equal('pasos' in leerCorrida(dir, 'J-01'), false);
  // Con o sin pasos, la regla de publicación no cambia.
  assert.deepEqual(verificarPublicacion({ dir, build: 'abc123', journeys: [J01] }), [{ id: 'J-01', ok: true }]);
});

test('registrarCorrida solo acepta ids de journey: el id no puede sacar el archivo de la carpeta', () => {
  const dir = carpetaTemporal();
  for (const journey of ['../x', 'J-1', 'J-01/../../x', '']) {
    assert.throws(() => registrarCorrida({ dir, journey, huella: 'a', build: 'b', resultado: 'passed' }), /id de journey/);
  }
  assert.equal(existsSync(join(dir, '..', 'x.json')), false);
});

test('una corrida posterior reemplaza a la anterior: si ahora falla, deja de valer la que había pasado', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'abc', resultado: 'passed' });
  assert.equal(verificarPublicacion({ dir, build: 'abc', journeys: [J01] })[0].ok, true);
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'abc', resultado: 'failed' });
  const [r] = verificarPublicacion({ dir, build: 'abc', journeys: [J01] });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'J-01: en modo test no pasó sobre el build abc: no se ofrece la misión.');
});

test('verificarPublicacion: pasó en test sobre el mismo build y el mismo journey → se ofrece', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'abc', resultado: 'passed' });
  assert.deepEqual(verificarPublicacion({ dir, build: 'abc', journeys: [J01] }), [{ id: 'J-01', ok: true }]);
});

test('verificarPublicacion: sin corrida en modo test no se ofrece', () => {
  const dir = carpetaTemporal();
  const [r] = verificarPublicacion({ dir, build: 'abc', journeys: [J01] });
  assert.deepEqual(r, {
    id: 'J-01', ok: false,
    motivo: 'J-01: no hay una corrida en modo test sobre este build: corré los journeys en Playwright antes de ofrecer la misión.',
  });
});

test('verificarPublicacion: pasó sobre otro build → no se ofrece', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'viejo', resultado: 'passed' });
  const [r] = verificarPublicacion({ dir, build: 'nuevo', journeys: [J01] });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'J-01: pasó en modo test sobre el build viejo, no sobre nuevo: corré los journeys otra vez sobre este build.');
});

test('verificarPublicacion: el journey cambió después de la corrida → no se ofrece', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: 'bbbbbbbbbbbbbbbb', build: 'abc', resultado: 'passed' });
  const [r] = verificarPublicacion({ dir, build: 'abc', journeys: [J01] });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'J-01: el journey cambió después de la corrida en modo test: corré los journeys otra vez.');
});

test('verificarPublicacion: sin id de build nada se puede comparar → no se ofrece', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: null, resultado: 'passed' });
  for (const build of [null, undefined, '']) {
    const [r] = verificarPublicacion({ dir, build, journeys: [J01] });
    assert.equal(r.ok, false);
    assert.match(r.motivo, /no se sabe cuál es el build/);
  }
});

test('verificarPublicacion: un build con cambios sin confirmar no se ofrece nunca', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'abc+sucio', resultado: 'passed' });
  const [r] = verificarPublicacion({ dir, build: 'abc+sucio', journeys: [J01] });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /cambios sin confirmar/);
});

test('verificarPublicacion: un archivo de corrida roto no habilita nada', () => {
  const dir = carpetaTemporal();
  writeFileSync(join(dir, 'J-01.json'), '{ no es json');
  assert.equal(leerCorrida(dir, 'J-01'), null);
  assert.equal(verificarPublicacion({ dir, build: 'abc', journeys: [J01] })[0].ok, false);
  writeFileSync(join(dir, 'J-01.json'), JSON.stringify({ journey: 'J-01', build: 'abc', huella: J01.huella, resultado: 'passed', cvdd: 2 }));
  assert.equal(verificarPublicacion({ dir, build: 'abc', journeys: [J01] })[0].ok, false);
});

test('verificarPublicacion: cada journey se juzga solo', () => {
  const dir = carpetaTemporal();
  registrarCorrida({ dir, journey: 'J-01', huella: J01.huella, build: 'abc', resultado: 'passed' });
  const r = verificarPublicacion({ dir, build: 'abc', journeys: [J01, { id: 'J-02', huella: 'cccccccccccccccc' }] });
  assert.deepEqual(r.map((x) => [x.id, x.ok]), [['J-01', true], ['J-02', false]]);
});

test('dirCorridas: por defecto test-results/cvdd del proyecto; CVDD_CORRIDAS lo cambia', () => {
  assert.equal(dirCorridas('/p', {}), '/p/test-results/cvdd');
  assert.equal(dirCorridas('/p', { CVDD_CORRIDAS: '/otra' }), '/otra');
  assert.equal(dirCorridas('/p', { CVDD_CORRIDAS: '  ' }), '/p/test-results/cvdd');
});

test('idBuild: CVDD_BUILD manda; un valor raro es un error y no se usa', () => {
  assert.equal(idBuild({ raiz: carpetaTemporal(), env: { CVDD_BUILD: ' 8f3c2a1 ' } }), '8f3c2a1');
  assert.throws(() => idBuild({ raiz: carpetaTemporal(), env: { CVDD_BUILD: 'a b/../c' } }), /CVDD_BUILD/);
});

test('idBuild: sin CVDD_BUILD y fuera de git no hay id', () => {
  assert.equal(idBuild({ raiz: carpetaTemporal(), env: {} }), null);
});

test('idBuild: dentro de git es el commit abreviado, y termina en +sucio si hay cambios sin confirmar', () => {
  const dir = carpetaTemporal();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  writeFileSync(join(dir, 'a.txt'), 'uno');
  git('add', '.');
  assert.equal(git('commit', '-q', '-m', 'uno').status, 0);
  const commit = git('rev-parse', '--short=12', 'HEAD').stdout.trim();
  assert.equal(idBuild({ raiz: dir, env: {} }), commit);
  writeFileSync(join(dir, 'b.txt'), 'dos');
  assert.equal(idBuild({ raiz: dir, env: {} }), `${commit}+sucio`);
});

// Un repositorio git de prueba con un commit; devuelve { dir, git, commit }.
function repositorio() {
  const dir = carpetaTemporal();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  writeFileSync(join(dir, 'a.txt'), 'uno');
  git('add', '.');
  assert.equal(git('commit', '-q', '-m', 'uno').status, 0);
  return { dir, git, commit: git('rev-parse', '--short=12', 'HEAD').stdout.trim() };
}

test('idBuild: las corridas que deja el runner (test-results/cvdd por defecto) no ensucian el build', () => {
  const { dir, commit } = repositorio();
  registrarCorrida({ dir: dirCorridas(dir, {}), journey: 'J-01', huella: 'a', build: commit, resultado: 'passed' });
  assert.equal(existsSync(join(dir, 'test-results', 'cvdd', 'J-01.json')), true);
  assert.equal(idBuild({ raiz: dir, env: {} }), commit, 'sin +sucio por las corridas');
  // Solo esa carpeta se ignora: otro archivo de test-results, o cualquier otro sin confirmar, sí ensucia.
  writeFileSync(join(dir, 'test-results', 'otro.txt'), 'x');
  assert.equal(idBuild({ raiz: dir, env: {} }), `${commit}+sucio`);
});

test('idBuild: CVDD_CORRIDAS o la carpeta de --corridas dentro del repositorio tampoco ensucian el build', () => {
  const { dir, commit } = repositorio();
  const propia = join(dir, 'salida', 'mis-corridas');
  registrarCorrida({ dir: propia, journey: 'J-01', huella: 'a', build: commit, resultado: 'passed' });
  assert.equal(idBuild({ raiz: dir, env: { CVDD_CORRIDAS: propia } }), commit);
  assert.equal(idBuild({ raiz: dir, env: {}, corridas: propia }), commit);
  assert.equal(idBuild({ raiz: dir, env: {} }), `${commit}+sucio`, 'sin decir dónde están, son cambios sin confirmar');
});

test('idBuild: un cambio en un archivo versionado sigue ensuciando el build aunque haya corridas', () => {
  const { dir, commit } = repositorio();
  registrarCorrida({ dir: dirCorridas(dir, {}), journey: 'J-01', huella: 'a', build: commit, resultado: 'passed' });
  writeFileSync(join(dir, 'a.txt'), 'cambiado');
  assert.equal(idBuild({ raiz: dir, env: {} }), `${commit}+sucio`);
});

test('idBuild: con el proyecto en una subcarpeta del repositorio, los cambios de afuera también cuentan y las corridas del proyecto no', () => {
  const { dir, commit } = repositorio();
  const raiz = join(dir, 'proyecto');
  registrarCorrida({ dir: dirCorridas(raiz, {}), journey: 'J-01', huella: 'a', build: commit, resultado: 'passed' });
  assert.equal(idBuild({ raiz, env: {} }), commit);
  writeFileSync(join(dir, 'b.txt'), 'afuera');
  assert.equal(idBuild({ raiz, env: {} }), `${commit}+sucio`);
});
