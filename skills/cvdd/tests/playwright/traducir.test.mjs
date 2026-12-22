// node --test skills/cvdd/tests/playwright/
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, cargarJourneys } from '../../scripts/lib/journey.mjs';
import {
  selectorAncla, tituloTest, citaContrato, urlInicio, traducirJourney, mensajeComprobacion,
} from '../../scripts/playwright/traducir.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'distribuidora-norte');

function cargarJ01() {
  const { config, problemas } = cargarConfig(RAIZ);
  assert.deepEqual(problemas, []);
  const [entrada] = cargarJourneys(RAIZ, config);
  assert.deepEqual(entrada.problemas, []);
  return entrada.journey;
}

test('el selector localiza por data-cvdd-id, nunca por clase ni id', () => {
  assert.equal(selectorAncla('btn-nuevo-pedido'), '[data-cvdd-id="btn-nuevo-pedido"]');
});

test('el selector escapa comillas y barras del ancla', () => {
  assert.equal(selectorAncla('a"b\\c'), '[data-cvdd-id="a\\"b\\\\c"]');
});

test('el título cita el journey, el REQ y las RN que cubre', () => {
  const j = cargarJ01();
  assert.equal(citaContrato(j), 'REQ-03 · RN-02');
  assert.equal(tituloTest(j), 'J-01 · Un pedido que supera el crédito espera al encargado · REQ-03 · RN-02');
});

test('traduce los pasos de J-01: click, cambio con valor y click', () => {
  const plan = traducirJourney(cargarJ01());
  assert.deepEqual(
    plan.pasos.map(({ n, accion, ancla, selector, valor }) => ({ n, accion, ancla, selector, valor })),
    [
      { n: 1, accion: 'click', ancla: 'btn-nuevo-pedido', selector: '[data-cvdd-id="btn-nuevo-pedido"]', valor: undefined },
      { n: 2, accion: 'cambio', ancla: 'sel-comprador', selector: '[data-cvdd-id="sel-comprador"]', valor: 'Almacén Sur' },
      { n: 3, accion: 'cambio', ancla: 'sel-producto', selector: '[data-cvdd-id="sel-producto"]', valor: 'Harina 000 x 25 kg' },
      { n: 4, accion: 'click', ancla: 'btn-enviar-pedido', selector: '[data-cvdd-id="btn-enviar-pedido"]', valor: undefined },
    ],
  );
});

test('traduce la comprobación: contiene y no_contiene en pantalla', () => {
  const plan = traducirJourney(cargarJ01());
  assert.deepEqual(
    plan.comprobaciones.map(({ tipo, ancla, selector, texto }) => ({ tipo, ancla, selector, texto })),
    [
      { tipo: 'contiene', ancla: 'estado-pedido', selector: '[data-cvdd-id="estado-pedido"]', texto: 'Esperando aprobación' },
      { tipo: 'no_contiene', ancla: 'lista-deposito', selector: '[data-cvdd-id="lista-deposito"]', texto: 'Almacén Sur' },
    ],
  );
});

test('un ítem con contiene y no_contiene genera dos comprobaciones; el evento visible se conserva', () => {
  const plan = traducirJourney({
    id: 'J-09', titulo: 'x', ruta: '/pedidos', contrato: { version: 1, req: 'REQ-01', rn: ['RN-05', 'RN-06'] },
    pasos: [{ ancla: 'a', dice: 'd', evento: 'visible' }],
    comprobacion: [{ ancla: 'z', contiene: 'sí', no_contiene: 'no' }],
  });
  assert.equal(plan.pasos[0].accion, 'visible');
  assert.equal(plan.pasos[0].valor, undefined);
  assert.deepEqual(plan.comprobaciones.map((c) => [c.n, c.tipo, c.texto]), [[1, 'contiene', 'sí'], [2, 'no_contiene', 'no']]);
  assert.equal(plan.cita, 'REQ-01 · RN-05 · RN-06');
  assert.equal(plan.ruta, '/pedidos');
});

test('el valor numérico de un paso cambio se traduce a texto', () => {
  const plan = traducirJourney({
    id: 'J-09', titulo: 'x', contrato: { version: 1, req: 'REQ-01', rn: ['RN-05'] },
    pasos: [{ ancla: 'a', dice: 'd', evento: 'cambio', valor: 5 }], comprobacion: [],
  });
  assert.equal(plan.pasos[0].valor, '5');
  assert.equal(plan.ruta, '/');
});

test('el mensaje de fallo cita el journey y la RN', () => {
  const plan = traducirJourney(cargarJ01());
  const msg = mensajeComprobacion(plan, plan.comprobaciones[0]);
  assert.match(msg, /J-01/);
  assert.match(msg, /RN-02/);
  assert.match(msg, /«estado-pedido» tenía que contener «Esperando aprobación»/);
});

test('urlInicio: sin acceso devuelve la ruta; con acceso conserva ?tenant y aplica la ruta', () => {
  assert.equal(urlInicio('/', undefined), '/');
  assert.equal(urlInicio('/', 'http://127.0.0.1:4173/?tenant=ab12'), 'http://127.0.0.1:4173/?tenant=ab12');
  assert.equal(urlInicio('/pedidos', 'http://127.0.0.1:4173/?tenant=ab12'), 'http://127.0.0.1:4173/pedidos?tenant=ab12');
  assert.equal(urlInicio('/pedidos?tenant=otro', 'http://h/?tenant=ab12'), 'http://h/pedidos?tenant=otro');
});

test('urlInicio: un acceso que no es URL absoluta falla con mensaje claro', () => {
  assert.throws(() => urlInicio('/', '/?tenant=1'), /no es una URL absoluta/);
});

test('S5: ninguna combinación de caracteres hostiles saca la URL del origen del acceso (garantía de rutaDelSitio)', () => {
  const alfabeto = ['/', '\\', '\t', '\n', ' ', '\u0001', '\u007f', '.', '@', ':', '#', '?', 'a', '[', '。'];
  const bases = ['http://127.0.0.1:4173/?tenant=1', 'https://a.example.com/x'];
  const recorrer = (largo, prefijo = '') => {
    if (largo === 0) {
      for (const b of bases) {
        assert.equal(new URL(urlInicio(prefijo, b)).origin, new URL(b).origin, JSON.stringify(prefijo));
      }
      return;
    }
    for (const c of alfabeto) recorrer(largo - 1, prefijo + c);
  };
  for (const largo of [1, 2, 3, 4]) recorrer(largo);
});

test('urlInicio: una ruta con // o \\ no cambia de host (decisión: se neutraliza, no se lanza)', () => {
  const acceso = 'http://127.0.0.1:4173/?tenant=x';
  const casos = {
    '//pedidos.example.com/': 'http://127.0.0.1:4173/pedidos.example.com/?tenant=x',
    '/\\pedidos.example.com/': 'http://127.0.0.1:4173/pedidos.example.com/?tenant=x',
    '\\\\pedidos.example.com/': 'http://127.0.0.1:4173/pedidos.example.com/?tenant=x',
    '/\t/pedidos.example.com/': 'http://127.0.0.1:4173/pedidos.example.com/?tenant=x',
    '///pedidos.example.com': 'http://127.0.0.1:4173/pedidos.example.com?tenant=x',
  };
  for (const [ruta, esperado] of Object.entries(casos)) {
    assert.equal(urlInicio(ruta, acceso), esperado, JSON.stringify(ruta));
    assert.equal(new URL(urlInicio(ruta, acceso)).origin, 'http://127.0.0.1:4173', JSON.stringify(ruta));
  }
  // Sin acceso también: lo que sale es una ruta de este sitio, nunca «//host».
  assert.equal(urlInicio('//pedidos.example.com/', undefined), '/pedidos.example.com/');
  assert.equal(urlInicio('/pedidos?x=1#a', undefined), '/pedidos?x=1#a');
});
