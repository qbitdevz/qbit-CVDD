// Regressions for the production guard (S6, docs/cvdd.md §7.2) found by verification and review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ProduccionError, verificarNoProduccion, envolverAdaptador, cargarAdaptador,
} from '../../scripts/playwright/siembra.mjs';
import { problemasPlan, traducirJourney } from '../../scripts/playwright/traducir.mjs';
import { crearServidor } from '../../../../ejemplos/distribuidora-norte/app/server.mjs';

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

test('S6: un esquema mal escrito que fetch normaliza a producción también se niega', async () => {
  for (const entorno of ['https:/pedidos.distribuidoranorte.example', 'https:\\\\pedidos.distribuidoranorte.example', 'HTTPS:pedidos.distribuidoranorte.example']) {
    const a = espia();
    const w = envolverAdaptador(a, { entorno, produccion: PROD, env: SIN_ENV });
    await assert.rejects(w.crear({ id: 'J-01' }), ProduccionError, entorno);
    await assert.rejects(w.descartar('1'), ProduccionError, entorno);
    assert.deepEqual(a.llamadas, [], entorno);
  }
});

test('S6: una lista de producción mal formada no abre la guarda', () => {
  for (const [produccion, env] of [
    [undefined, { CVDD_URL_PRODUCCION: 'https://a.example;' + PROD }],
    [undefined, { CVDD_URL_PRODUCCION: 'garbage url' }],
    [true, SIN_ENV], [42, SIN_ENV], ['yes', SIN_ENV], [[PROD, 7], SIN_ENV],
  ]) {
    const etiqueta = JSON.stringify(produccion ?? env.CVDD_URL_PRODUCCION);
    assert.throws(() => verificarNoProduccion(PROD, { produccion, env }), ProduccionError, etiqueta);
    assert.throws(() => verificarNoProduccion('https://staging.example.com', { produccion, env }), ProduccionError, etiqueta);
  }
});

test('S6: una producción bien declarada sigue dejando pasar staging y el entorno local', () => {
  for (const produccion of [PROD, 'pedidos.distribuidoranorte.example', [PROD, 'http://10.0.0.5:8080'], 'localhost:9999']) {
    assert.doesNotThrow(() => verificarNoProduccion('https://staging.example.com', { produccion, env: SIN_ENV }), JSON.stringify(produccion));
  }
  assert.doesNotThrow(() => verificarNoProduccion('http://localhost:4173', { env: SIN_ENV }));
  assert.doesNotThrow(() => verificarNoProduccion('127.0.0.1:4173', { env: SIN_ENV }));
});

test('S6: adaptador de la demo con «http:/» hacia producción no hace ninguna petición', async () => {
  let peticiones = 0;
  const servidor = crearServidor();
  servidor.on('request', () => { peticiones++; });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const prod = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const ruta = join(AQUI, '../../../../ejemplos/distribuidora-norte/cvdd/siembra.mjs');
    await assert.rejects(
      (async () => (await cargarAdaptador({ ruta, entorno: prod.replace('://', ':/'), produccion: prod, env: SIN_ENV })).crear({ id: 'J-01', datos: {} }))(),
      ProduccionError,
    );
    assert.equal(peticiones, 0);
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});

test('S6: cargarAdaptador comprueba la guarda antes de cargar el módulo del proyecto', async () => {
  delete globalThis.__cvddAdaptadorCargado;
  delete globalThis.__cvddAdaptadorCreado;
  const ruta = join(AQUI, 'fixtures/modulos/marca-al-cargar.mjs');
  await assert.rejects(cargarAdaptador({ ruta, entorno: PROD, produccion: PROD, env: SIN_ENV }), ProduccionError);
  assert.equal(globalThis.__cvddAdaptadorCargado, undefined);
  assert.equal(globalThis.__cvddAdaptadorCreado, undefined);
});

test('cargarAdaptador rechaza un módulo sin crearAdaptador (fixture inerte)', async () => {
  const ruta = join(AQUI, 'fixtures/modulos/sin-crear-adaptador.mjs');
  await assert.rejects(cargarAdaptador({ ruta, entorno: 'http://127.0.0.1:1', env: SIN_ENV }), /crearAdaptador/);
});

test('S6: un journey sin ninguna comprobación válida es un problema del plan, no un test que pasa', () => {
  const base = {
    id: 'J-09', titulo: 'Prueba', contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] },
    pasos: [{ ancla: 'btn', dice: 'Tocá.', evento: 'click' }],
  };
  for (const comprobacion of [[], [{ ancla: 'x', contine: 'typo' }], undefined]) {
    const plan = traducirJourney({ ...base, comprobacion });
    assert.match(problemasPlan(plan).join('\n'), /J-09.*comprobación/, JSON.stringify(comprobacion));
  }
  const ok = traducirJourney({ ...base, comprobacion: [{ ancla: 'x', contiene: 'y' }] });
  assert.deepEqual(problemasPlan(ok), []);
});
