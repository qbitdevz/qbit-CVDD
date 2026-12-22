// v0.3 · Receptor de resultados de `mision.mjs sesion` (docs/cvdd.md §7.2): un servidor HTTP local, solo con módulos de
// Node, que acepta el resultado de una misión desde el navegador. Autentica con la clave de la sesión, acepta solo las
// misiones y los espacios de esta sesión, limita el tamaño, valida el esquema y solo deja pasar el origen del entorno.
// Todo lo que se rechaza da un 4xx y no escribe nada.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import net from 'node:net';
import { crearReceptor, esHostComodin, validarHostReceptor } from '../../scripts/lib/receptor.mjs';
import { registrarResultado } from '../../scripts/lib/registrar.mjs';
import { cpSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { carpetaTemporal, copiarEjemplo, leer, limpiar, listar, publicar, reemplazar, resultadoJ01 } from './helpers.mjs';

const TOKEN = 'clave-de-la-sesion-0123456789abcdef';
const ORIGEN = 'http://127.0.0.1:5173';
const cerrar = [];
afterEach(async () => {
  for (const f of cerrar.splice(0)) await f();
  limpiar();
});

// Un proyecto, una sesión con J-01 (espacio «esp-1») y el receptor andando en un puerto libre.
async function montar({ maxBytes, habilitar = true, alError, oferta = {}, habilitadas } = {}) {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz);
  const modelo = await resultadoJ01(raiz, { espacio: 'esp-1' });
  const registrados = [];
  const receptor = crearReceptor({
    token: TOKEN,
    origenes: [ORIGEN],
    ...(maxBytes ? { maxBytes } : {}),
    ...(alError ? { alError } : {}),
    registrar: (resultado, deLaMision) => registrarResultado({ raiz, resultado, oferta: { ...deLaMision, ...oferta }, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z') }),
    alRegistrar: (r) => registrados.push(r),
  });
  const { host, puerto, url } = await receptor.iniciar({ host: '127.0.0.1', puerto: 0 });
  cerrar.push(() => receptor.cerrar());
  if (habilitar) receptor.habilitar(habilitadas?.(modelo) ?? [{ id: 'J-01', espacio: 'esp-1', build: 'build-1', huella: modelo.huella }]);
  return { raiz, modelo, receptor, host, puerto, url, registrados, nada: () => ['cvdd/aceptaciones', 'cvdd/feedback', 'cvdd/no-cumple'].flatMap((d) => listar(raiz, d)) };
}

// Pide a mano (http.request deja poner Host y Origin, que fetch no).
function pedir(m, { method = 'POST', path = '/resultado', headers = {}, cuerpo, token = TOKEN, origen = ORIGEN, tipo = 'application/json' } = {}) {
  return new Promise((ok, no) => {
    const h = { host: `${m.host}:${m.puerto}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origen ? { origin: origen } : {}), ...(tipo ? { 'content-type': tipo } : {}), ...headers };
    const req = request({ host: m.host, port: m.puerto, method, path, headers: h }, (res) => {
      let texto = '';
      res.on('data', (d) => { texto += d; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, texto, json: (() => { try { return JSON.parse(texto); } catch { return null; } })() }));
    });
    req.on('error', no);
    if (cuerpo !== undefined) req.write(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo));
    req.end();
  });
}

test('un resultado con la clave, desde el origen del entorno y de esta sesión se registra (201) y responde con CORS', async () => {
  const m = await montar();
  const r = await pedir(m, { cuerpo: m.modelo });
  assert.equal(r.status, 201, r.texto);
  assert.deepEqual(r.json, { ok: true, archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json' });
  assert.equal(r.headers['access-control-allow-origin'], ORIGEN);
  assert.match(r.headers.vary, /Origin/);
  assert.deepEqual(m.nada(), ['2026-04-02-J-01.json']);
  assert.equal(m.registrados.length, 1);
  assert.equal(m.registrados[0].archivo, 'cvdd/aceptaciones/2026-04-02-J-01.json');
});

test('también acepta feedback y «no cumple» (los tres resultados), cada uno en su carpeta', async () => {
  const m = await montar();
  const fb = await pedir(m, { cuerpo: await resultadoJ01(m.raiz, { resultado: 'no_es_lo_que_quiero', espacio: 'esp-1', fecha: '2026-04-02T15:21:00-03:00' }) });
  assert.equal(fb.status, 201, fb.texto);
  assert.equal(fb.json.archivo, 'cvdd/feedback/2026-04-02-J-01.md');
  const nc = await pedir(m, { cuerpo: await resultadoJ01(m.raiz, { resultado: 'no_cumple', espacio: 'esp-1' }) });
  assert.equal(nc.status, 201, nc.texto);
  assert.equal(nc.json.archivo, 'cvdd/no-cumple/2026-04-02-J-01.md');
});

test('el preflight de CORS solo se contesta al origen del entorno', async () => {
  const m = await montar();
  const ok = await pedir(m, { method: 'OPTIONS', token: null, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type', 'access-control-request-private-network': 'true' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['access-control-allow-origin'], ORIGEN);
  assert.equal(ok.headers['access-control-allow-methods'], 'POST');
  assert.equal(ok.headers['access-control-allow-headers'], 'authorization, content-type');
  assert.equal(ok.headers['access-control-allow-private-network'], 'true');
  const otro = await pedir(m, { method: 'OPTIONS', token: null, origen: 'https://evil.example', headers: { 'access-control-request-method': 'POST' } });
  assert.equal(otro.status, 403);
  assert.equal(otro.headers['access-control-allow-origin'], undefined);
  const sinOrigen = await pedir(m, { method: 'OPTIONS', token: null, origen: null });
  assert.equal(sinOrigen.status, 403);
});

test('sin la clave de la sesión, o con otra, es 401 y no se escribe nada', async () => {
  const m = await montar();
  for (const token of [null, 'otra-clave', TOKEN.slice(0, -1), `${TOKEN}x`, '']) {
    const r = await pedir(m, { cuerpo: m.modelo, token, headers: token === '' ? { authorization: 'Bearer ' } : {} });
    assert.equal(r.status, 401, String(token));
    assert.deepEqual(r.json, { ok: false, error: 'falta la clave de la sesión o no es la correcta.' });
    assert.equal(r.texto.includes(TOKEN), false);
  }
  const otroEsquema = await pedir(m, { cuerpo: m.modelo, token: null, headers: { authorization: `Basic ${TOKEN}` } });
  assert.equal(otroEsquema.status, 401);
  assert.deepEqual(m.nada(), []);
});

test('un origen que no es el del entorno es 403 sin cabeceras CORS, aunque la clave sea la correcta', async () => {
  const m = await montar();
  for (const origen of ['https://evil.example', 'http://127.0.0.1:5174', 'https://127.0.0.1:5173', 'null']) {
    const r = await pedir(m, { cuerpo: m.modelo, origen });
    assert.equal(r.status, 403, origen);
    assert.deepEqual(r.json, { ok: false, error: 'el origen de la página no es el del entorno de esta sesión.' });
    assert.equal(r.headers['access-control-allow-origin'], undefined);
  }
  assert.deepEqual(m.nada(), []);
});

test('sin cabecera Origin (curl, una herramienta) vale solo con la clave; no lleva CORS', async () => {
  const m = await montar();
  const r = await pedir(m, { cuerpo: m.modelo, origen: null });
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('un Host que no es el del receptor (DNS rebinding) es 403', async () => {
  const m = await montar();
  const r = await pedir(m, { cuerpo: m.modelo, headers: { host: `evil.example:${m.puerto}` } });
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { ok: false, error: 'el receptor no atiende a ese nombre de host.' });
  const local = await pedir(m, { cuerpo: await resultadoJ01(m.raiz, { espacio: 'esp-1' }), headers: { host: `localhost:${m.puerto}` } });
  assert.equal(local.status, 201, 'localhost es el mismo receptor');
  assert.deepEqual(m.nada().length, 1);
});

test('solo las misiones y los espacios de esta sesión: otro journey o otro espacio es 403', async () => {
  const m = await montar();
  const otroJourney = await pedir(m, { cuerpo: { ...m.modelo, journey: 'J-02' } });
  assert.equal(otroJourney.status, 403);
  assert.deepEqual(otroJourney.json, { ok: false, error: 'esta sesión no tiene la misión J-02.' });
  const otroEspacio = await pedir(m, { cuerpo: { ...m.modelo, espacio: 'esp-2' } });
  assert.equal(otroEspacio.status, 403);
  assert.deepEqual(otroEspacio.json, { ok: false, error: 'el espacio de prueba del resultado no es el de esta sesión.' });
  const sinEspacio = await pedir(m, { cuerpo: { ...m.modelo, espacio: null } });
  assert.equal(sinEspacio.status, 403);
  assert.deepEqual(m.nada(), []);
  // Antes de habilitar las misiones (la siembra no terminó) no hay ninguna.
  const vacio = await montar({ habilitar: false });
  const r = await pedir(vacio, { cuerpo: vacio.modelo });
  assert.equal(r.status, 403);
  assert.deepEqual(vacio.nada(), []);
});

test('el cuerpo tiene un tamaño máximo: pasado, 413 y no se escribe nada (con o sin Content-Length)', async () => {
  const m = await montar({ maxBytes: 4096 });
  const grande = JSON.stringify({ ...m.modelo, cita: 'x'.repeat(5000) });
  const conLargo = await pedir(m, { cuerpo: grande });
  assert.equal(conLargo.status, 413);
  assert.deepEqual(conLargo.json, { ok: false, error: 'el resultado pesa más de 4096 bytes.' });
  // Sin Content-Length (chunked): se corta al pasar el límite.
  const trozos = await new Promise((ok, no) => {
    const req = request({ host: m.host, port: m.puerto, method: 'POST', path: '/resultado', headers: { host: `${m.host}:${m.puerto}`, authorization: `Bearer ${TOKEN}`, origin: ORIGEN, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, (res) => {
      let t = '';
      res.on('data', (d) => { t += d; });
      res.on('end', () => ok({ status: res.statusCode, texto: t }));
    });
    req.on('error', (e) => ok({ status: 'cortado', texto: e.code }));
    req.write('{"a":"');
    req.write('x'.repeat(3000));
    req.write('x'.repeat(3000));
    req.end('"}');
  });
  assert.equal(trozos.status, 413, JSON.stringify(trozos));
  assert.deepEqual(JSON.parse(trozos.texto), { ok: false, error: 'el resultado pesa más de 4096 bytes.' });
  assert.deepEqual(m.nada(), []);
});

test('L24: un cuerpo chunked que sigue llegando después de pasar el máximo recibe igual el 413 (no un corte), y el receptor sigue atendiendo', async () => {
  const m = await montar({ maxBytes: 4096 });
  const respuesta = await new Promise((ok) => {
    const req = request({ host: m.host, port: m.puerto, method: 'POST', path: '/resultado', headers: { host: `${m.host}:${m.puerto}`, authorization: `Bearer ${TOKEN}`, origin: ORIGEN, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, (res) => {
      let t = '';
      res.on('data', (d) => { t += d; });
      res.on('end', () => ok({ status: res.statusCode, texto: t }));
      res.on('error', (e) => ok({ status: 'cortado', texto: e.code }));
    });
    req.on('error', (e) => ok({ status: 'cortado', texto: e.code }));
    // El cliente sigue mandando mientras el receptor ya vio que se pasó: el 413 tiene que llegar antes de cerrar.
    (async () => {
      for (let n = 0; n < 12 && !req.destroyed; n++) {
        req.write('x'.repeat(1500));
        await new Promise((r) => setTimeout(r, 30));
      }
      if (!req.destroyed) req.end('"}');
    })();
  });
  assert.equal(respuesta.status, 413, JSON.stringify(respuesta));
  assert.equal((await pedir(m, { cuerpo: m.modelo })).status, 201);
});

test('un cuerpo que no es JSON es 400, y uno que no cumple el esquema es 400 con el motivo', async () => {
  const m = await montar();
  const roto = await pedir(m, { cuerpo: '{ no es json' });
  assert.equal(roto.status, 400);
  assert.deepEqual(roto.json, { ok: false, error: 'el cuerpo no es JSON válido.' });
  const vacio = await pedir(m, { cuerpo: '' });
  assert.equal(vacio.status, 400);
  const lista = await pedir(m, { cuerpo: '[]' });
  assert.equal(lista.status, 400);
  const extra = await pedir(m, { cuerpo: { ...m.modelo, extra: 1 } });
  assert.equal(extra.status, 400);
  assert.equal(extra.json.error, 'el resultado no es válido: «extra» no es un campo del resultado.');
  const sinPersona = await pedir(m, { cuerpo: { ...m.modelo, persona: { nombre: '', rol: 'x', organizacion: 'y' } } });
  assert.equal(sinPersona.status, 400);
  assert.match(sinPersona.json.error, /«persona\.nombre» no puede estar vacío/);
  assert.deepEqual(m.nada(), []);
});

test('el tipo de contenido tiene que ser application/json (415); el método y la ruta, los de siempre', async () => {
  const m = await montar();
  assert.equal((await pedir(m, { cuerpo: JSON.stringify(m.modelo), tipo: 'text/plain' })).status, 415);
  assert.equal((await pedir(m, { cuerpo: JSON.stringify(m.modelo), tipo: null })).status, 415);
  assert.equal((await pedir(m, { cuerpo: JSON.stringify(m.modelo), tipo: 'application/json; charset=utf-8' })).status, 201);
  assert.equal((await pedir(m, { method: 'GET', cuerpo: undefined, path: '/resultado' })).status, 405);
  assert.equal((await pedir(m, { method: 'PUT', cuerpo: JSON.stringify(m.modelo) })).status, 405);
  assert.equal((await pedir(m, { path: '/otra', cuerpo: JSON.stringify(m.modelo) })).status, 404);
  assert.equal((await pedir(m, { path: '/resultado/../x', cuerpo: JSON.stringify(m.modelo) })).status, 404);
});

test('el mismo resultado dos veces es 409: no hay un segundo archivo', async () => {
  const m = await montar();
  assert.equal((await pedir(m, { cuerpo: m.modelo })).status, 201);
  const otra = await pedir(m, { cuerpo: m.modelo });
  assert.equal(otra.status, 409);
  assert.deepEqual(otra.json, { ok: false, error: 'ese resultado ya se registró.' });
  assert.deepEqual(m.nada(), ['2026-04-02-J-01.json']);
});

test('lo que registrarResultado rechaza (journey vencido, otra huella, otro build) es 422 y no escribe nada', async () => {
  const m = await montar();
  const huella = await pedir(m, { cuerpo: { ...m.modelo, huella: '0123456789abcdef' } });
  assert.equal(huella.status, 422);
  assert.match(huella.json.error, /^el journey J-01 no es el que se ofreció/);
  const build = await pedir(m, { cuerpo: { ...m.modelo, build: 'build-9' } });
  assert.equal(build.status, 422);
  assert.match(build.json.error, /build «build-9», pero la misión que se ofreció es del build «build-1»/);
  reemplazar(m.raiz, 'bcdd/contrato.md', 'queda frenado hasta que', 'queda en espera hasta que');
  const vencido = await pedir(m, { cuerpo: m.modelo });
  assert.equal(vencido.status, 422);
  assert.match(vencido.json.error, /^J-01 venció/);
  assert.deepEqual(m.nada(), []);
  assert.equal(m.registrados.length, 0);
});

test('cada misión tiene un máximo de resultados por sesión (5): el sexto es 429 y no escribe nada', async () => {
  const m = await montar();
  for (let n = 0; n < 5; n++) {
    const r = await pedir(m, { cuerpo: { ...m.modelo, fecha: `2026-04-02T15:2${n}:00-03:00` } });
    assert.equal(r.status, 201, r.texto);
  }
  const sexto = await pedir(m, { cuerpo: { ...m.modelo, fecha: '2026-04-02T15:29:00-03:00' } });
  assert.equal(sexto.status, 429);
  assert.deepEqual(sexto.json, { ok: false, error: 'esa misión ya tiene 5 resultados registrados en esta sesión.' });
  assert.equal(m.nada().length, 5);
});

test('el receptor se cierra: después no atiende', async () => {
  const m = await montar();
  await m.receptor.cerrar();
  await assert.rejects(pedir(m, { cuerpo: m.modelo }), /ECONNREFUSED/);
});

test('iniciar con un host comodín (0.0.0.0, ::) se rechaza: el enlace necesita una dirección concreta', async () => {
  const receptor = crearReceptor({ token: TOKEN, origenes: [ORIGEN], registrar: () => ({ ok: false }) });
  for (const host of ['0.0.0.0', '::', '']) {
    await assert.rejects(receptor.iniciar({ host, puerto: 0 }), /el host del receptor tiene que ser una dirección concreta/);
  }
});

// ── D1 (S10): el host del receptor ───────────────────────────────────────────────────────────────────────
// Escrituras que escuchan en todas las interfaces aunque no sean la cadena exacta «0.0.0.0» o «::».
const COMODINES = ['0.0.0.0', '0', '0x0', '00.0.0.0', '0.0.0.0.', '0.1.2.3', '0.255.255.255', '000', '0x00000000', '::', '::0', '::0.0.0.0', '0:0:0:0:0:0:0:0', '0000::', '[::]', '[::0]', '::ffff:0.0.0.0', '::ffff:0.1.2.3', '::ffff:0:0', '0:0:0:0:0:ffff:0:0', ' 0.0.0.0 ', ''];
const NO_IP = ['evil.example', 'localhost.', 'localhost.evil.example', '127.0.0.1.', '0x7f.1', '127.1', 'fe80::1%lo', '::%eth0', '2130706433', 'a b', '127.0.0.1 ; x', 'localhostx'];
// S11 N7: tampoco sirven la difusión ni la multidifusión: no son la dirección de una máquina (y el enlace de cada misión la lleva).
const DIFUSION = ['255.255.255.255', '224.0.0.1', '224.0.0.0', '230.1.2.3', '239.255.255.255', 'ff00::', 'ff02::1', 'FF05::2', '[ff02::1]', 'ff00:0:0:0:0:0:0:1', '::ffff:255.255.255.255', '::ffff:224.0.0.1', '::ffff:239.1.1.1', '::ffff:ffff:ffff'];
const MOTIVO_DIFUSION = 'tiene que ser la dirección de una máquina (por ejemplo 127.0.0.1): una dirección de difusión (255.255.255.255) o de multidifusión (224.0.0.0/4, ff00::/8) no sirve para el enlace de cada misión.';
const CONCRETAS = [['127.0.0.1', '127.0.0.1'], ['::ffff:127.0.0.1', '::ffff:7f00:1'], ['223.255.255.255', '223.255.255.255'], ['240.0.0.1', '240.0.0.1'], ['255.255.255.254', '255.255.255.254'], ['fe80::1', 'fe80::1'], ['fdff::1', 'fdff::1'], ['127.5.5.5', '127.5.5.5'], ['10.1.2.3', '10.1.2.3'], ['localhost', 'localhost'], ['LOCALHOST', 'localhost'], ['::1', '::1'], ['[::1]', '::1'], ['0:0:0:0:0:0:0:1', '::1'], ['192.168.0.7', '192.168.0.7'], ['1.0.0.1', '1.0.0.1']];

test('D1: validarHostReceptor rechaza toda escritura de una dirección no especificada (0.0.0.0/8 y ::) y los nombres que no son localhost', () => {
  for (const host of COMODINES) {
    const v = validarHostReceptor(host);
    assert.equal(v.ok, false, JSON.stringify(host));
    assert.equal(v.comodin, true, JSON.stringify(host));
    assert.equal(esHostComodin(host), true, JSON.stringify(host));
    assert.match(v.motivo, /^tiene que ser una dirección concreta \(por ejemplo 127\.0\.0\.1\), no 0\.0\.0\.0 \(ni 0\.0\.0\.0\/8\) ni ::: el enlace de cada misión la lleva\.$/);
  }
  for (const host of NO_IP) {
    const v = validarHostReceptor(host);
    assert.equal(v.ok, false, host);
    assert.equal(v.comodin, false, host);
    assert.equal(esHostComodin(host), false, host);
    assert.equal(v.motivo, 'tiene que ser una dirección IP (por ejemplo 127.0.0.1 o ::1) o localhost: un nombre de host no se resuelve, porque el enlace de cada misión lleva la dirección tal cual.', host);
  }
  for (const [dado, esperado] of CONCRETAS) assert.deepEqual(validarHostReceptor(dado), { ok: true, host: esperado }, dado);
});

test('N7: validarHostReceptor rechaza la difusión (255.255.255.255) y la multidifusión (224.0.0.0/4, ff00::/8), escritas como se escriban, con su motivo', () => {
  for (const host of DIFUSION) {
    const v = validarHostReceptor(host);
    assert.equal(v.ok, false, host);
    assert.equal(v.comodin, false, host);
    assert.equal(v.difusion, true, host);
    assert.equal(v.motivo, MOTIVO_DIFUSION, host);
    assert.equal(esHostComodin(host), false, host);
  }
});

test('N7: iniciar rechaza la difusión y la multidifusión antes de abrir nada', async () => {
  for (const host of DIFUSION) {
    const receptor = crearReceptor({ token: TOKEN, origenes: [ORIGEN], registrar: () => ({ ok: false }) });
    // Si por error llegara a abrir, se cierra para no dejar el servidor escuchando.
    await assert.rejects(receptor.iniciar({ host, puerto: 0 }).then(async (abierto) => { await receptor.cerrar(); return abierto; }), new Error(`el host del receptor ${MOTIVO_DIFUSION}`), host);
  }
});

test('D1: iniciar rechaza esas escrituras antes de abrir nada', async () => {
  for (const host of [...COMODINES, ...NO_IP]) {
    const receptor = crearReceptor({ token: TOKEN, origenes: [ORIGEN], registrar: () => ({ ok: false }) });
    await assert.rejects(receptor.iniciar({ host, puerto: 0 }), /^Error: el host del receptor tiene que ser una dirección (concreta|IP)/, JSON.stringify(host));
  }
});

test('D1: si tras listen() la dirección real es la no especificada, se cierra y falla', async () => {
  const original = net.Server.prototype.address;
  let puerto = null;
  net.Server.prototype.address = function address() {
    const a = original.call(this);
    if (a && typeof a === 'object') puerto = a.port;
    return a && typeof a === 'object' ? { ...a, address: '::', family: 'IPv6' } : a;
  };
  try {
    const receptor = crearReceptor({ token: TOKEN, origenes: [ORIGEN], registrar: () => ({ ok: false }) });
    await assert.rejects(receptor.iniciar({ host: '127.0.0.1', puerto: 0 }), /^Error: el receptor quedó escuchando en todas las interfaces \(::\) en vez de en 127\.0\.0\.1: no se usa\.$/);
  } finally {
    net.Server.prototype.address = original;
  }
  assert.ok(puerto, 'llegó a escuchar');
  await new Promise((ok) => { const c = net.connect(puerto, '127.0.0.1'); c.on('error', (e) => { assert.equal(e.code, 'ECONNREFUSED'); ok(); }); c.on('connect', () => { c.destroy(); assert.fail('el servidor siguió abierto'); }); });
});

test('D1: un host con otra escritura de la misma dirección (0:0:0:0:0:0:0:1) atiende por su forma canónica', async () => {
  const receptor = crearReceptor({ token: TOKEN, origenes: [ORIGEN], registrar: () => ({ ok: false }) });
  let r;
  try { r = await receptor.iniciar({ host: '127.0.0.1', puerto: 0 }); } finally { cerrar.push(() => receptor.cerrar()); }
  assert.equal(r.host, '127.0.0.1');
  assert.match(r.url, /^http:\/\/127\.0\.0\.1:\d+$/);
});

// ── S10 (L24): el servidor conserva su manejador de error toda la sesión ──────────────────────────────────
test('L24: un error del servidor después de abrir se avisa por alError y no tira el proceso', async () => {
  const errores = [];
  const m = await montar({ alError: (e) => errores.push(e) });
  const fallo = Object.assign(new Error('se acabaron los descriptores'), { code: 'EMFILE' });
  assert.doesNotThrow(() => m.receptor.servidor.emit('error', fallo));
  assert.deepEqual(errores, [fallo]);
  assert.ok(m.receptor.servidor.listenerCount('error') >= 1, 'sigue habiendo un manejador');
  assert.doesNotThrow(() => m.receptor.servidor.emit('error', fallo));
  assert.equal(errores.length, 2);
  assert.equal((await pedir(m, { cuerpo: m.modelo })).status, 201, 'y sigue atendiendo');
});

test('L24: sin alError el error del servidor se escribe por stderr y tampoco tira el proceso', async () => {
  const m = await montar();
  const original = console.error;
  const dicho = [];
  console.error = (...x) => dicho.push(x.join(' '));
  try {
    assert.doesNotThrow(() => m.receptor.servidor.emit('error', Object.assign(new Error('boom'), { code: 'EMFILE' })));
  } finally {
    console.error = original;
  }
  assert.deepEqual(dicho, ['CVDD: el receptor de resultados falló: EMFILE.']);
});

// ── S10 D6: un rechazo a escribir es un 4xx con el motivo, nunca un 500 ───────────────────────────────────
test('D6: si la carpeta de destino es un enlace a otro lugar, el receptor contesta 409 con el motivo y no escribe nada', async () => {
  const m = await montar();
  const fuera = carpetaTemporal();
  symlinkSync(fuera, join(m.raiz, 'cvdd', 'aceptaciones'), 'dir');
  const r = await pedir(m, { cuerpo: m.modelo });
  assert.equal(r.status, 409, r.texto);
  assert.deepEqual(r.json, { ok: false, error: 'cvdd/aceptaciones sale del proyecto (es un enlace a otra carpeta): no se escribe nada.' });
  assert.deepEqual(listar(fuera, '.'), []);
  assert.equal(m.registrados.length, 0);
  // El resultado no quedó anotado como hecho: si se arregla la carpeta, se puede entregar otra vez.
  rmSync(join(m.raiz, 'cvdd', 'aceptaciones'));
  const otra = await pedir(m, { cuerpo: m.modelo });
  assert.equal(otra.status, 201, otra.texto);
});

// ── S10: un resultado se registra una vez entre el receptor y `registrar` ─────────────────────────────────
test('el resultado que el receptor registró no se registra otra vez con `registrar` (la copia descargada)', async () => {
  const m = await montar();
  assert.equal((await pedir(m, { cuerpo: m.modelo })).status, 201);
  const corridas = await publicar(m.raiz);
  const descargado = registrarResultado({ raiz: m.raiz, resultado: m.modelo, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(descargado.ok, false);
  assert.equal(descargado.codigo, 'duplicado');
  assert.deepEqual(m.nada(), ['2026-04-02-J-01.json']);
});

test('y al revés: lo que `registrar` ya escribió, si llega después al receptor, es 409 y no hay un segundo archivo', async () => {
  const m = await montar();
  const corridas = await publicar(m.raiz);
  const antes = registrarResultado({ raiz: m.raiz, resultado: m.modelo, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(antes.ok, true, antes.motivo);
  const r = await pedir(m, { cuerpo: m.modelo });
  assert.equal(r.status, 409);
  assert.deepEqual(r.json, { ok: false, error: 'ese resultado ya se registró en cvdd/aceptaciones/2026-04-02-J-01.json: no se registra otra vez.' });
  assert.deepEqual(m.nada(), ['2026-04-02-J-01.json']);
  assert.equal(m.registrados.length, 0);
});

// ── S10: lo que ofrece la sesión incluye el entorno del build ─────────────────────────────────────────────
test('el entorno que ofrece la sesión (el del build) viaja a registrarResultado: otro entorno es 422', async () => {
  const m = await montar({ habilitadas: (modelo) => [{ id: 'J-01', espacio: 'esp-1', build: 'build-1', huella: modelo.huella, entorno: 'qa' }] });
  const r = await pedir(m, { cuerpo: m.modelo });
  assert.equal(r.status, 422, r.texto);
  assert.deepEqual(r.json, { ok: false, error: 'el resultado es del entorno «staging», pero la misión que se ofreció es del entorno «qa»: no se registra.' });
  assert.deepEqual(m.nada(), []);
});

test('el entorno del resultado tiene que ser uno donde se permite validacion: «production» es 422', async () => {
  const m = await montar();
  const r = await pedir(m, { cuerpo: { ...m.modelo, entorno: 'production' } });
  assert.equal(r.status, 422, r.texto);
  assert.match(r.json.error, /^el entorno del resultado \(«production»\) parece de producción/);
  assert.deepEqual(m.nada(), []);
});

test('un resultado anterior al inicio de la sesión es 422 (la sesión lo dice en `desde`)', async () => {
  const m = await montar({ oferta: { desde: new Date('2026-04-02T18:21:00Z') } });
  const r = await pedir(m, { cuerpo: m.modelo });
  assert.equal(r.status, 422, r.texto);
  assert.equal(r.json.error, 'el resultado es del 2026-04-02T15:20:00-03:00, anterior al inicio de la sesión (2026-04-02T18:21:00.000Z): no se registra.');
  assert.deepEqual(m.nada(), []);
});

// ── S11 ───────────────────────────────────────────────────────────────────────────────────────────────────
test('N1: una persona con «|», «·» o saltos de línea es 400 con el motivo y no escribe nada', async () => {
  const m = await montar();
  for (const [campo, valor, motivo] of [
    ['nombre', 'Ana | Pérez', '«persona.nombre» no puede tener «|» ni «·» (separan los campos de la evidencia)'],
    ['rol', 'Ana · 2026-01-01 · misión CVDD J-99 · x.json', '«persona.rol» no puede tener «|» ni «·» (separan los campos de la evidencia)'],
    ['organizacion', 'a\nb', '«persona.organizacion» no puede tener saltos de línea ni caracteres de control'],
  ]) {
    const r = await pedir(m, { cuerpo: { ...m.modelo, persona: { ...m.modelo.persona, [campo]: valor } } });
    assert.equal(r.status, 400, campo);
    assert.equal(r.json.error, `el resultado no es válido: ${motivo}.`, campo);
  }
  assert.deepEqual(m.nada(), []);
});

test('N4: el mismo resultado con otro `inicio`, otras mayúsculas o el nombre en NFD es 409 y no hay un segundo archivo; otra misión (otro minuto) se registra', async () => {
  const m = await montar();
  assert.equal((await pedir(m, { cuerpo: m.modelo })).status, 201);
  for (const cambio of [{ inicio: '2026-04-02T18:19:55.001Z' }, { persona: { ...m.modelo.persona, nombre: 'MARTA GÓMEZ' } }, { persona: { ...m.modelo.persona, nombre: 'Marta Gómez' } }, { fecha: '2026-04-02T15:20:30-03:00', fin: '2026-04-02T18:20:30.000Z' }]) {
    const r = await pedir(m, { cuerpo: { ...m.modelo, ...cambio } });
    assert.equal(r.status, 409, JSON.stringify(cambio));
    assert.match(r.json.error, /^ese resultado ya se registró/);
  }
  assert.deepEqual(m.nada(), ['2026-04-02-J-01.json']);
  const otra = await pedir(m, { cuerpo: { ...m.modelo, fecha: '2026-04-02T15:21:00-03:00', fin: '2026-04-02T18:21:00.000Z' } });
  assert.equal(otra.status, 201, otra.texto);
});

test('N6: `inicio` después de `fin`, o `fin` después de `fecha`, es 400; empezar antes de la sesión es 422', async () => {
  const m = await montar();
  const a = await pedir(m, { cuerpo: { ...m.modelo, inicio: '2026-04-02T18:20:01.000Z' } });
  assert.equal(a.status, 400);
  assert.equal(a.json.error, 'el resultado no es válido: «inicio» no puede ser posterior a «fin».');
  const b = await pedir(m, { cuerpo: { ...m.modelo, fin: '2026-04-02T18:20:01.000Z' } });
  assert.equal(b.status, 400);
  assert.equal(b.json.error, 'el resultado no es válido: «fin» no puede ser posterior a «fecha».');
  assert.deepEqual(m.nada(), []);
  const s = await montar({ oferta: { desde: new Date('2026-04-02T18:19:57.500Z') } });
  const c = await pedir(s, { cuerpo: s.modelo });
  assert.equal(c.status, 422, c.texto);
  assert.equal(c.json.error, 'el resultado empezó el 2026-04-02T18:19:55.000Z, antes del inicio de la sesión (2026-04-02T18:19:57.500Z): no se registra.');
  assert.deepEqual(s.nada(), []);
});
