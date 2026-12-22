// package.json y package-lock.json tienen que decir lo mismo de lo que el paquete pide: si no, `npm ci` instala una
// cosa y el rango que se publica dice otra (por ejemplo, un rango de vite que el código no soporta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ_REPO } from './helpers.mjs';

const leer = (f) => JSON.parse(readFileSync(join(RAIZ_REPO, f), 'utf8'));

test('el rango de las dependencias par y las de desarrollo es el mismo en package.json y en package-lock.json', () => {
  const pkg = leer('package.json');
  const raiz = leer('package-lock.json').packages[''];
  for (const campo of ['peerDependencies', 'peerDependenciesMeta', 'devDependencies', 'engines']) {
    assert.deepEqual(raiz[campo], pkg[campo], campo);
  }
});

test('el rango de vite que se declara es el que se prueba (Vite 8)', () => {
  assert.equal(leer('package.json').peerDependencies.vite, '^8.0.0');
});
