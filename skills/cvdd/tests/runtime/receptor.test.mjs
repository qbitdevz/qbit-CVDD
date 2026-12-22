// v0.3 · Receptor de resultados de `mision.mjs sesion` (docs/cvdd.md §7.2): un servidor HTTP local, solo con módulos de
// Node, que acepta el resultado de una misión desde el navegador. Autentica con la clave de la sesión, acepta solo las
// misiones y los espacios de esta sesión, limita el tamaño, valida el esquema y solo deja pasar el origen del entorno.
// Todo lo que se rechaza da un 4xx y no escribe nada.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { crearReceptor } from '../../scripts/lib/receptor.mjs';
import { registrarResultado } from '../../scripts/lib/registrar.mjs';
import { copiarEjemplo, limpiar, listar, publicar, reemplazar, resultadoJ01 } from './helpers.mjs';

const TOKEN = 'clave-de-la-sesion-0123456789abcdef';
const ORIGEN = 'http://127.0.0.1:5173';
const cerrar = [];
afterEach(async () => {
  for (const f of cerrar.splice(0)) await f();
  limpiar();
});

// Un proyecto, una sesión con J-01 (espacio «esp-1») y el receptor andando en un puerto libre.
async function montar({ maxBytes, habilitar = true } = {}) {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz);
  const modelo = await resultadoJ01(raiz, { espacio: 'esp-1' });
  const registrados = [];
  const receptor = crearReceptor({
    token: TOKEN,
    origenes: [ORIGEN],
    ...(maxBytes ? { maxBytes } : {}),
    registrar: (resultado, oferta) => registrarResultado({ raiz, resultado, oferta, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z') }),
    alRegistrar: (r) => registrados.push(r),
  });
  const { host, puerto, url } = await receptor.iniciar({ host: '127.0.0.1', puerto: 0 });
  cerrar.push(() => receptor.cerrar());
  if (habilitar) receptor.habilitar([{ id: 'J-01', espacio: 'esp-1', build: 'build-1', huella: modelo.huella }]);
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
  const fb = await pedir(m, { cuerpo: await resultadoJ01(m.raiz, { resultado: 'no_es_lo_que_quiero', espacio: 'esp-1', mutar: (x) => { x.inicio = '2026-04-02T18:00:00.000Z'; } }) });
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
  assert.ok(trozos.status === 413 || trozos.status === 'cortado', JSON.stringify(trozos));
  assert.deepEqual(m.nada(), []);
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
    const r = await pedir(m, { cuerpo: { ...m.modelo, inicio: `2026-04-02T18:0${n}:00.000Z` } });
    assert.equal(r.status, 201, r.texto);
  }
  const sexto = await pedir(m, { cuerpo: { ...m.modelo, inicio: '2026-04-02T18:09:00.000Z' } });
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
