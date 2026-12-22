// §7.3: «Con `CVDD_MODO=off` la aplicación tiene que compilar igual que sin CVDD; la verificación de la etapa v0.2 lo
// comprueba comparando los bundles.» Se compila la demo dos veces —sin CVDD (sin el punto de contacto y sin el plugin) y
// con el plugin y CVDD_MODO=off— y se comparan, byte a byte, todos los archivos de salida.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copiarEjemplo, limpiar, reemplazar } from './helpers.mjs';

afterEach(limpiar);

async function compilar(dir, { modo, mode = 'production' }) {
  const { build } = await import('vite');
  const anterior = process.env.CVDD_MODO;
  if (modo === undefined) delete process.env.CVDD_MODO; else process.env.CVDD_MODO = modo;
  try {
    await build({ configFile: join(dir, 'vite.config.mjs'), mode, logLevel: 'silent', build: { outDir: join(dir, 'dist') } });
  } finally {
    if (anterior === undefined) delete process.env.CVDD_MODO; else process.env.CVDD_MODO = anterior;
  }
  return join(dir, 'dist');
}

// Todos los archivos de la salida: ruta relativa → contenido.
function archivos(dir, rel = '', salida = new Map()) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = join(rel, e.name);
    if (e.isDirectory()) archivos(dir, r, salida);
    else salida.set(r, readFileSync(join(dir, r)));
  }
  return salida;
}

// La demo tal cual era antes de CVDD: sin el punto de contacto (app/cvdd.js y su <script>) y sin el plugin.
function demoSinCvdd() {
  const dir = copiarEjemplo({ ejecutable: true });
  reemplazar(dir, 'app/index.html', '  <script type="module" src="cvdd.js"></script>\n', '');
  reemplazar(dir, 'vite.config.mjs', '  plugins: [cvdd({ raiz: RAIZ })],\n', '');
  const config = readFileSync(join(dir, 'vite.config.mjs'), 'utf8');
  const sinImport = config.replace(/^import \{ cvdd \}.*\n/m, '');
  assert.notEqual(sinImport, config, 'vite.config.mjs importaba el plugin');
  writeFileSync(join(dir, 'vite.config.mjs'), sinImport);
  return dir;
}

test('CVDD_MODO=off: los archivos que emite Vite son idénticos, byte a byte, a los de la demo sin CVDD', async () => {
  const sin = archivos(await compilar(demoSinCvdd(), { modo: undefined }));
  const con = archivos(await compilar(copiarEjemplo({ ejecutable: true }), { modo: 'off' }));
  assert.ok(sin.size >= 3, `la demo emite index.html, un JS y un CSS (hay ${sin.size})`);
  assert.deepEqual([...con.keys()].sort(), [...sin.keys()].sort(), 'mismos archivos');
  for (const [ruta, contenido] of sin) assert.ok(contenido.equals(con.get(ruta)), `${ruta} es distinto`);
});

test('sin CVDD_MODO (variable ausente) es lo mismo que off', async () => {
  const sin = archivos(await compilar(demoSinCvdd(), { modo: undefined }));
  const ausente = archivos(await compilar(copiarEjemplo({ ejecutable: true }), { modo: undefined }));
  assert.deepEqual([...ausente.keys()].sort(), [...sin.keys()].sort());
  for (const [ruta, contenido] of sin) assert.ok(contenido.equals(ausente.get(ruta)), `${ruta} es distinto`);
});

test('la comparación detecta la diferencia: con ayuda el bundle ya no es el de la demo sin CVDD', async () => {
  const sin = archivos(await compilar(demoSinCvdd(), { modo: undefined }));
  const ayuda = archivos(await compilar(copiarEjemplo({ ejecutable: true }), { modo: 'ayuda' }));
  assert.notDeepEqual([...ayuda.keys()].sort(), [...sin.keys()].sort());
  assert.ok(ayuda.size > sin.size);
});

test('con off compila igual aunque los journeys del proyecto estén rotos (no se leen)', async () => {
  const sin = archivos(await compilar(demoSinCvdd(), { modo: undefined }));
  const roto = copiarEjemplo({ ejecutable: true });
  reemplazar(roto, 'cvdd/journeys/vendedor/J-01.yaml', 'evento: click', 'evento: tocar');
  const con = archivos(await compilar(roto, { modo: 'off' }));
  for (const [ruta, contenido] of sin) assert.ok(contenido.equals(con.get(ruta)), `${ruta} es distinto`);
});
