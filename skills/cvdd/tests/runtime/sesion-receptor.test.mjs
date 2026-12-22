// v0.3 · `mision.mjs sesion` con su receptor de resultados (docs/cvdd.md §7.2): imprime la dirección que abrió, cada enlace lleva
// la clave, el receptor y el espacio de su misión en el fragmento, el resultado que llega queda en cvdd/ y se cierra con la sesión.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { carpetaTemporal, copiarEjemplo, leer, limpiar, listar, publicar, RAIZ_REPO, resultadoJ01 } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const SIEMBRA = join(RAIZ_REPO, 'skills', 'cvdd', 'tests', 'runtime', 'siembra-lenta.mjs');
const hijos = [];
afterEach(() => {
  for (const h of hijos.splice(0)) if (h.exitCode === null) h.kill('SIGKILL');
  limpiar();
});

async function proyecto() {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz, 'build-1');
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = { ...process.env, CVDD_BUILD: 'build-1', CVDD_CORRIDAS: corridas, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_SIEMBRA_MS: '0', CVDD_URL_PRODUCCION: '' };
  return { raiz, env };
}

async function lanzar(p, args = []) {
  const hijo = spawn(process.execPath, [CLI, 'sesion', p.raiz, ...args], { env: p.env, stdio: ['pipe', 'pipe', 'pipe'] });
  hijos.push(hijo);
  const r = { hijo, salida: '', error: '' };
  hijo.stdout.on('data', (d) => { r.salida += d; });
  hijo.stderr.on('data', (d) => { r.error += d; });
  r.cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => ok({ codigo, senal })));
  const inicio = Date.now();
  while (!r.salida.includes('Apretá Enter') && hijo.exitCode === null) {
    if (Date.now() - inicio > 20_000) throw new Error('la sesión no entregó los enlaces');
    await new Promise((ok) => setTimeout(ok, 25));
  }
  return r;
}
const esperar = async (condicion, ms = 10_000) => {
  const inicio = Date.now();
  while (!condicion()) {
    if (Date.now() - inicio > ms) throw new Error('no pasó lo que se esperaba');
    await new Promise((ok) => setTimeout(ok, 25));
  }
};
const puertoLibre = () => new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('la sesión abre el receptor, lo imprime y lleva su dirección, la clave y el espacio en el fragmento de cada enlace', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  const receptor = /^Receptor de resultados: (http:\/\/127\.0\.0\.1:\d+) \(solo acepta el resultado de estas misiones/m.exec(r.salida)?.[1];
  assert.ok(receptor, r.salida);
  assert.match(r.salida, /^Si el navegador no lo alcanza, ofrece «Descargar resultado»: se registra con «mision\.mjs registrar <archivo> \[carpeta\]»\.$/m);
  const enlace = new URL(/· Un pedido que supera el crédito espera al encargado: (\S+)/.exec(r.salida)[1]);
  assert.equal(enlace.origin, 'http://127.0.0.1:9');
  assert.equal(enlace.searchParams.get('cvdd'), 'J-01');
  assert.equal(enlace.search.includes('token'), false, 'la clave no va en la consulta (el servidor del entorno la vería)');
  const hash = new URLSearchParams(enlace.hash.slice(1));
  assert.equal(hash.get('cvdd-receptor'), receptor);
  assert.match(hash.get('cvdd-token'), /^[A-Za-z0-9_-]{32}$/);
  assert.equal(hash.get('cvdd-espacio'), 'J-01-1');
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
  // Con la sesión se cierra el receptor.
  await assert.rejects(fetch(`${receptor}/resultado`, { method: 'POST' }), /fetch failed/);
});

test('un resultado que llega con la clave del enlace se registra, y la sesión cuenta qué escribió y qué propone para BCDD', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  const enlace = new URL(/· Un pedido que supera el crédito espera al encargado: (\S+)/.exec(r.salida)[1]);
  const hash = new URLSearchParams(enlace.hash.slice(1));
  const resultado = await resultadoJ01(p.raiz, { espacio: hash.get('cvdd-espacio') });
  const respuesta = await fetch(`${hash.get('cvdd-receptor')}/resultado`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hash.get('cvdd-token')}`, origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado),
  });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), { ok: true, archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json' });
  assert.equal(JSON.parse(leer(p.raiz, 'cvdd/aceptaciones/2026-04-02-J-01.json')).build.commit, 'build-1');
  await esperar(() => r.salida.includes('entregado: Marta Gómez'));
  assert.match(r.salida, /^✔ Evidencia registrada: cvdd\/aceptaciones\/2026-04-02-J-01\.json$/m);
  assert.match(r.salida, /^ {4}entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd\/aceptaciones\/2026-04-02-J-01\.json$/m);
  // Con otra clave, otro origen o la clave sin el origen del entorno no se escribe nada más.
  const otra = await fetch(`${hash.get('cvdd-receptor')}/resultado`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer otra', origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado) });
  assert.equal(otra.status, 401);
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});

test('--receptor-puerto y --receptor-host fijan dónde escucha; una dirección comodín o un puerto inválido es uso incorrecto (2)', async () => {
  const p = await proyecto();
  const puerto = await puertoLibre();
  const r = await lanzar(p, ['--receptor-host', '127.0.0.1', '--receptor-puerto', String(puerto)]);
  assert.match(r.salida, new RegExp(`^Receptor de resultados: http://127\\.0\\.0\\.1:${puerto} `, 'm'));
  r.hijo.stdin.write('\n');
  await r.cierre;
  for (const args of [['--receptor-host', '0.0.0.0'], ['--receptor-host', '::'], ['--receptor-puerto', 'abc'], ['--receptor-puerto', '70000'], ['--receptor-puerto', '-1']]) {
    const x = spawnSync(process.execPath, [CLI, 'sesion', p.raiz, ...args], { env: p.env, encoding: 'utf8' });
    assert.equal(x.status, 2, args.join(' '));
    assert.match(x.stderr, /^--receptor-(host|puerto) «/);
  }
  const preparar = spawnSync(process.execPath, [CLI, 'preparar', p.raiz, '--receptor-puerto', '5000'], { env: p.env, encoding: 'utf8' });
  assert.equal(preparar.status, 2, 'el receptor es solo de la sesión');
});

test('un puerto ocupado: la sesión sale con 1 antes de crear ningún espacio, y lo dice', async () => {
  const p = await proyecto();
  const ocupado = createServer();
  await new Promise((ok) => ocupado.listen(0, '127.0.0.1', ok));
  const { port } = ocupado.address();
  try {
    const x = spawnSync(process.execPath, [CLI, 'sesion', p.raiz, '--receptor-puerto', String(port)], { env: p.env, encoding: 'utf8' });
    assert.equal(x.status, 1);
    assert.equal(x.stderr, `no se pudo abrir el receptor en 127.0.0.1:${port}: EADDRINUSE.\n`);
    assert.equal(readFileSync(p.env.CVDD_LOG_SIEMBRA, 'utf8'), '', 'no se sembró nada');
  } finally {
    await new Promise((ok) => ocupado.close(ok));
  }
});
