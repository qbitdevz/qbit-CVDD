// node --test skills/cvdd/tests/playwright/
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ProduccionError, verificarNoProduccion, envolverAdaptador, cargarAdaptador, urlsProduccion,
} from '../../scripts/playwright/siembra.mjs';
import { crearServidor } from '../../../../ejemplos/distribuidora-norte/app/server.mjs';
import { crearAdaptador } from '../../../../ejemplos/distribuidora-norte/cvdd/siembra.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const SIN_ENV = {};
const PROD = 'https://pedidos.distribuidoranorte.example';

function espia() {
  const llamadas = [];
  return {
    llamadas,
    crear: async (j) => { llamadas.push(['crear', j.id]); return { acceso: 'http://127.0.0.1:1/?tenant=1', id: '1' }; },
    descartar: async (id) => { llamadas.push(['descartar', id]); },
  };
}

test('el entorno de producción falla antes de crear nada (opción produccion)', async () => {
  const a = espia();
  const w = envolverAdaptador(a, { entorno: PROD, produccion: PROD, env: SIN_ENV });
  await assert.rejects(w.crear({ id: 'J-01' }), (e) => e instanceof ProduccionError && /no se ejecuta contra producción/.test(e.message) && /No se creó nada/.test(e.message));
  assert.deepEqual(a.llamadas, []);
});

test('la URL de producción también se toma de CVDD_URL_PRODUCCION y tampoco permite descartar', async () => {
  const a = espia();
  const env = { CVDD_URL_PRODUCCION: 'https://otra.example, ' + PROD };
  const w = envolverAdaptador(a, { entorno: PROD + '/', env });
  await assert.rejects(w.crear({ id: 'J-01' }), ProduccionError);
  await assert.rejects(w.descartar('1'), ProduccionError);
  assert.deepEqual(a.llamadas, []);
});

test('se compara por nombre de host: otro esquema, puerto o mayúsculas siguen siendo producción', () => {
  for (const entorno of ['http://pedidos.distribuidoranorte.example', 'https://PEDIDOS.distribuidoranorte.example:8443/app', 'pedidos.distribuidoranorte.example']) {
    assert.throws(() => verificarNoProduccion(entorno, { produccion: PROD, env: SIN_ENV }), ProduccionError, entorno);
  }
});

test('staging con producción declarada pasa; el adaptador se invoca y devuelve { acceso, id }', async () => {
  const a = espia();
  const w = envolverAdaptador(a, { entorno: 'https://staging.distribuidoranorte.example', produccion: [PROD], env: SIN_ENV });
  assert.deepEqual(await w.crear({ id: 'J-01' }), { acceso: 'http://127.0.0.1:1/?tenant=1', id: '1' });
  await w.descartar('1');
  assert.deepEqual(a.llamadas, [['crear', 'J-01'], ['descartar', '1']]);
});

test('falla cerrado: un entorno que no es local sin producción declarada no se siembra', async () => {
  const a = espia();
  const w = envolverAdaptador(a, { entorno: 'https://staging.distribuidoranorte.example', env: SIN_ENV });
  await assert.rejects(w.crear({ id: 'J-01' }), /CVDD_URL_PRODUCCION/);
  assert.deepEqual(a.llamadas, []);
});

test('loopback se permite sin declarar producción, salvo que sea la declarada', () => {
  for (const e of ['http://127.0.0.1:4173', 'http://localhost:3000', 'http://[::1]:8080']) {
    assert.doesNotThrow(() => verificarNoProduccion(e, { env: SIN_ENV }), e);
  }
  assert.throws(() => verificarNoProduccion('http://localhost:3000', { produccion: 'http://localhost:3000', env: SIN_ENV }), ProduccionError);
});

test('una URL de entorno inválida o ausente falla antes de crear nada', async () => {
  const a = espia();
  for (const entorno of [undefined, '', 'http://']) {
    await assert.rejects(envolverAdaptador(a, { entorno, env: SIN_ENV }).crear({ id: 'J-01' }), ProduccionError);
  }
  assert.deepEqual(a.llamadas, []);
});

test('un adaptador sin descartar, o que no devuelve { acceso, id }, es rechazado', async () => {
  assert.throws(() => envolverAdaptador({ crear() {} }, { entorno: 'http://127.0.0.1:1' }), /descartar/);
  const w = envolverAdaptador({ crear: async () => ({ id: '1' }), descartar() {} }, { entorno: 'http://127.0.0.1:1', env: SIN_ENV });
  await assert.rejects(w.crear({ id: 'J-01' }), /\{ acceso, id \}/);
});

test('urlsProduccion mezcla la opción y la variable de entorno', () => {
  assert.deepEqual(urlsProduccion({ produccion: ['https://a.example'], env: { CVDD_URL_PRODUCCION: 'https://b.example https://c.example' } }), ['https://a.example', 'https://b.example', 'https://c.example']);
  assert.deepEqual(urlsProduccion({ env: SIN_ENV }), []);
});

test('cargarAdaptador rechaza rutas relativas y módulos sin crearAdaptador', async () => {
  await assert.rejects(cargarAdaptador({ ruta: 'app/siembra.mjs', entorno: 'http://127.0.0.1:1', env: SIN_ENV }), /absoluta/);
  await assert.rejects(cargarAdaptador({ ruta: join(AQUI, 'fixtures/modulos/sin-crear-adaptador.mjs'), entorno: 'http://127.0.0.1:1', env: SIN_ENV }), /crearAdaptador/);
});

test('adaptador de la demo: crea un espacio efímero con los datos y lo descarta', async () => {
  const servidor = crearServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const entorno = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const adaptador = crearAdaptador({ entorno, env: SIN_ENV });
    const datos = { vendedor: 'Lucas Ferreyra', cantidad: 5 };
    const { acceso, id } = await adaptador.crear({ id: 'J-01', datos });
    assert.equal(acceso, `${entorno}/?tenant=${id}`);
    assert.deepEqual(await (await fetch(`${entorno}/api/tenants/${id}`)).json(), datos);
    await adaptador.descartar(id);
    assert.equal((await fetch(`${entorno}/api/tenants/${id}`)).status, 404);
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});

test('adaptador de la demo contra producción: falla sin hacer ninguna petición', async () => {
  let peticiones = 0;
  const servidor = crearServidor();
  servidor.on('request', () => { peticiones++; });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const entorno = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const adaptador = crearAdaptador({ entorno, produccion: entorno, env: SIN_ENV });
    await assert.rejects(adaptador.crear({ id: 'J-01', datos: {} }), ProduccionError);
    assert.equal(peticiones, 0);
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});
