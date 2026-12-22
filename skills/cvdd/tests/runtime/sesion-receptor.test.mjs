// v0.3 · `mision.mjs sesion` con su receptor de resultados (docs/cvdd.md §7.2): imprime la dirección que abrió, cada enlace lleva
// la clave, el receptor y el espacio de su misión en el fragmento, el resultado que llega queda en cvdd/ y se cierra con la sesión.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { sesionConReceptor } from './demo.mjs';
import { carpetaTemporal, copiarEjemplo, leer, limpiar, listar, publicar, RAIZ_REPO, resultadoJ01 } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const SIEMBRA = join(RAIZ_REPO, 'skills', 'cvdd', 'tests', 'runtime', 'siembra-lenta.mjs');
const hijos = [];
afterEach(() => {
  for (const h of hijos.splice(0)) if (h.exitCode === null) h.kill('SIGKILL');
  limpiar();
});
// «Ahora», con segundos: la fecha (y el inicio) de un resultado nunca es anterior al inicio de la sesión.
const ahoraConHora = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

async function proyecto() {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz, 'build-1');
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = { ...process.env, CVDD_BUILD: 'build-1', CVDD_CORRIDAS: corridas, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_SIEMBRA_MS: '0', CVDD_URL_PRODUCCION: '' };
  return { raiz, env };
}

// Las sesiones de prueba llevan un tiempo máximo corto (0.1 h): si una prueba falla a medias, la sesión se cierra sola.
async function lanzar(p, args = []) {
  const hijo = spawn(process.execPath, [CLI, 'sesion', p.raiz, '--max-horas', '0.1', ...args], { env: p.env, stdio: ['pipe', 'pipe', 'pipe'] });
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
  const fecha = ahoraConHora();
  const archivo = `cvdd/aceptaciones/${fecha.slice(0, 10)}-J-01.json`;
  const resultado = await resultadoJ01(p.raiz, { espacio: hash.get('cvdd-espacio'), fecha, inicio: fecha });
  const respuesta = await fetch(`${hash.get('cvdd-receptor')}/resultado`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hash.get('cvdd-token')}`, origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado),
  });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), { ok: true, archivo });
  assert.equal(JSON.parse(leer(p.raiz, archivo)).build.commit, 'build-1');
  await esperar(() => r.salida.includes('entregado: Marta Gómez'));
  assert.match(r.salida, new RegExp(`^✔ Evidencia registrada: ${archivo.replace(/[./]/g, '\\$&')}$`, 'm'));
  assert.match(r.salida, new RegExp(`^ {4}entregado: Marta Gómez · ${fecha.slice(0, 10)} · misión CVDD J-01 · ${archivo.replace(/[./]/g, '\\$&')}$`, 'm'));
  // Con otra clave, otro origen o la clave sin el origen del entorno no se escribe nada más.
  const otra = await fetch(`${hash.get('cvdd-receptor')}/resultado`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer otra', origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado) });
  assert.equal(otra.status, 401);
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), [archivo.split('/').at(-1)]);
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

test('D1: toda escritura de una dirección no especificada, y todo nombre que no es localhost, es uso incorrecto (2) antes de sembrar nada', async () => {
  const p = await proyecto();
  const comodin = ['0.0.0.0', '0', '0x0', '00.0.0.0', '0.0.0.0.', '0.1.2.3', '::', '::0', '0:0:0:0:0:0:0:0', '0000::', '[::]', '::ffff:0.0.0.0', ''];
  for (const host of comodin) {
    const x = spawnSync(process.execPath, [CLI, 'sesion', p.raiz, '--receptor-host', host], { env: p.env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(x.status, 2, JSON.stringify(host));
    assert.match(x.stderr, new RegExp(`^--receptor-host «${host.replace(/[.[\]]/g, '\\$&')}» no es válido: tiene que ser una dirección concreta \\(por ejemplo 127\\.0\\.0\\.1\\), no 0\\.0\\.0\\.0 \\(ni 0\\.0\\.0\\.0/8\\) ni ::: el enlace de cada misión la lleva\\.\\n`), JSON.stringify(host));
    assert.equal(x.stdout, '', JSON.stringify(host));
  }
  for (const host of ['evil.example', 'localhost.', '127.0.0.1.', '0x7f.1']) {
    const x = spawnSync(process.execPath, [CLI, 'sesion', p.raiz, '--receptor-host', host], { env: p.env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(x.status, 2, host);
    assert.match(x.stderr, new RegExp(`^--receptor-host «${host.replace(/[.[\]]/g, '\\$&')}» no es válido: tiene que ser una dirección IP \\(por ejemplo 127\\.0\\.0\\.1 o ::1\\) o localhost: un nombre de host no se resuelve, porque el enlace de cada misión lleva la dirección tal cual\\.\\n`), host);
  }
  assert.equal(readFileSync(p.env.CVDD_LOG_SIEMBRA, 'utf8'), '', 'no se sembró nada');
});

test('N7: la difusión y la multidifusión son uso incorrecto (2) antes de sembrar nada, con su motivo', async () => {
  const p = await proyecto();
  for (const host of ['255.255.255.255', '224.0.0.1', '239.255.255.255', 'ff02::1', '::ffff:224.0.0.1']) {
    const x = spawnSync(process.execPath, [CLI, 'sesion', p.raiz, '--receptor-host', host], { env: p.env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(x.status, 2, host);
    assert.equal(x.stderr.split('\n')[0], `--receptor-host «${host}» no es válido: tiene que ser la dirección de una máquina (por ejemplo 127.0.0.1): una dirección de difusión (255.255.255.255) o de multidifusión (224.0.0.0/4, ff00::/8) no sirve para el enlace de cada misión.`, host);
    assert.equal(x.stdout, '', host);
  }
  assert.equal(readFileSync(p.env.CVDD_LOG_SIEMBRA, 'utf8'), '', 'no se sembró nada');
});

test('D1: --receptor-host localhost escucha y el enlace lleva localhost', async () => {
  const p = await proyecto();
  const r = await lanzar(p, ['--receptor-host', 'localhost']);
  const receptor = /^Receptor de resultados: (http:\/\/localhost:\d+) /m.exec(r.salida)?.[1];
  assert.ok(receptor, r.salida + r.error);
  const hash = new URLSearchParams(new URL(/· Un pedido que supera el crédito espera al encargado: (\S+)/.exec(r.salida)[1]).hash.slice(1));
  assert.equal(hash.get('cvdd-receptor'), receptor);
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});

// ── S10: lo que la sesión sabe de lo que ofreció ────────────────────────────────────────────────────────
async function publicarEnLaSesion(r, p, cuerpo) {
  const hash = new URLSearchParams(new URL(/· Un pedido que supera el crédito espera al encargado: (\S+)/.exec(r.salida)[1]).hash.slice(1));
  const fecha = cuerpo?.fecha ?? ahoraConHora();
  const resultado = await resultadoJ01(p.raiz, { espacio: hash.get('cvdd-espacio'), fecha, inicio: fecha, ...cuerpo });
  const respuesta = await fetch(`${hash.get('cvdd-receptor')}/resultado`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hash.get('cvdd-token')}`, origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado) });
  return { respuesta, resultado, json: await respuesta.json() };
}

test('un resultado fechado antes de que empezara la sesión, o de un entorno que no es de pruebas, es 422 y no escribe nada', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  const viejo = await publicarEnLaSesion(r, p, { fecha: '2026-04-02T15:20:00-03:00' });
  assert.equal(viejo.respuesta.status, 422);
  assert.match(viejo.json.error, /^el resultado es del 2026-04-02T15:20:00-03:00, anterior al inicio de la sesión \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\): no se registra\.$/);
  const produccion = await publicarEnLaSesion(r, p, { entorno: 'production' });
  assert.equal(produccion.respuesta.status, 422);
  assert.match(produccion.json.error, /^el entorno del resultado \(«production»\) parece de producción/);
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), []);
  const bueno = await publicarEnLaSesion(r, p);
  assert.equal(bueno.respuesta.status, 201, JSON.stringify(bueno.json));
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});

test('el resultado que la sesión registró no se registra otra vez con `mision.mjs registrar` (la copia descargada): sale con 1', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  const { respuesta, resultado, json } = await publicarEnLaSesion(r, p);
  assert.equal(respuesta.status, 201);
  const archivo = join(carpetaTemporal(), 'descargado.json');
  writeFileSync(archivo, JSON.stringify(resultado));
  const x = spawnSync(process.execPath, [CLI, 'registrar', archivo, p.raiz], { env: p.env, encoding: 'utf8' });
  assert.equal(x.status, 1, x.stdout);
  assert.equal(x.stderr, `✖ No se registró nada: ese resultado ya se registró en ${json.archivo}: no se registra otra vez.\n`);
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), [json.archivo.split('/').at(-1)]);
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});

test('y al revés: lo que `registrar` ya escribió no lo duplica la sesión (409)', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  const hash = new URLSearchParams(new URL(/· Un pedido que supera el crédito espera al encargado: (\S+)/.exec(r.salida)[1]).hash.slice(1));
  const fecha = ahoraConHora();
  const resultado = await resultadoJ01(p.raiz, { espacio: hash.get('cvdd-espacio'), fecha, inicio: fecha });
  const archivo = join(carpetaTemporal(), 'descargado.json');
  writeFileSync(archivo, JSON.stringify(resultado));
  const x = spawnSync(process.execPath, [CLI, 'registrar', archivo, p.raiz], { env: p.env, encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr);
  const respuesta = await fetch(`${hash.get('cvdd-receptor')}/resultado`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hash.get('cvdd-token')}`, origin: 'http://127.0.0.1:9' }, body: JSON.stringify(resultado) });
  assert.equal(respuesta.status, 409);
  assert.match((await respuesta.json()).error, /^ese resultado ya se registró en cvdd\/aceptaciones\/\d{4}-\d{2}-\d{2}-J-01\.json: no se registra otra vez\.$/);
  assert.equal(listar(p.raiz, 'cvdd/aceptaciones').length, 1);
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});

// ── S10 D4: el helper de las pruebas de navegador no deja sesiones vivas ────────────────────────────────────
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('D4: sesionConReceptor mata la sesión si no llega a entregar los enlaces (también si la pasa de tiempo), y la lleva con --max-horas corto', async () => {
  const raiz = copiarEjemplo();
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  // Una siembra que no vuelve: la sesión queda viva sin imprimir los enlaces.
  let pid = null;
  await assert.rejects(
    sesionConReceptor({ dir: raiz, url: 'http://127.0.0.1:9' }, { esperaMs: 700, env: { CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_SIEMBRA_COLGAR: 'J-01' } }),
    (e) => { pid = e.pid; return /la sesión no entregó los enlaces/.test(e.message); },
  );
  assert.ok(Number.isInteger(pid), 'el error dice qué proceso era');
  await esperar(() => !vivo(pid), 5_000);
});

test('D4: las sesiones de prueba llevan un tiempo máximo corto', async () => {
  const p = await proyecto();
  const r = await lanzar(p);
  assert.match(r.salida, /^La sesión se cierra sola a las 0\.1 h \(--max-horas o CVDD_SESION_MAX_H\)\.$/m);
  r.hijo.stdin.write('\n');
  assert.deepEqual(await r.cierre, { codigo: 0, senal: null });
});
