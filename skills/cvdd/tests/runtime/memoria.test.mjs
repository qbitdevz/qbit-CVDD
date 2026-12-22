// v0.4 · Qué recuerda el navegador de cada persona (docs/cvdd.md §7): los tours que completó y las novedades que ya vio, en
// localStorage, por usuario. Sin DOM: se prueba con un almacén falso. Nunca lanza (modo privado, cuota llena, datos rotos).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearMemoria } from '../../runtime/memoria.mjs';
import { elegirNovedad } from '../../runtime/novedades.mjs';

function almacenFalso() {
  const datos = new Map();
  return { datos, getItem: (k) => (datos.has(k) ? datos.get(k) : null), setItem: (k, v) => { datos.set(k, String(v)); }, removeItem: (k) => { datos.delete(k); } };
}

test('un tour completado se recuerda por usuario y sobrevive a una página nueva (otro objeto con el mismo almacén)', () => {
  const almacen = almacenFalso();
  const a = crearMemoria({ almacen: () => almacen, usuario: 'ana' });
  assert.equal(a.tourCompleto('J-01'), false);
  a.marcarTour('J-01', '2026-12-22T10:00:00.000Z');
  assert.equal(a.tourCompleto('J-01'), true);
  assert.equal(crearMemoria({ almacen: () => almacen, usuario: 'ana' }).tourCompleto('J-01'), true);
  assert.equal(crearMemoria({ almacen: () => almacen, usuario: 'beto' }).tourCompleto('J-01'), false, 'otro usuario del mismo navegador');
  assert.equal(crearMemoria({ almacen: () => almacen }).tourCompleto('J-01'), false, 'sin usuario es un cajón aparte');
  assert.deepEqual([...almacen.datos.keys()], ['cvdd:v1:ana:tours']);
  assert.deepEqual(JSON.parse(almacen.datos.get('cvdd:v1:ana:tours')), { 'J-01': '2026-12-22T10:00:00.000Z' });
});

test('cambiar de usuario separa lo que se recuerda; lo que se guarda nunca incluye datos de la persona más que la clave que la app eligió', () => {
  const almacen = almacenFalso();
  const m = crearMemoria({ almacen: () => almacen, usuario: 'ana' });
  m.marcarTour('J-01');
  m.usar('beto');
  assert.equal(m.tourCompleto('J-01'), false);
  m.marcarTour('J-02');
  m.usar('ana');
  assert.equal(m.tourCompleto('J-01'), true);
  assert.equal(m.tourCompleto('J-02'), false);
});

test('sin almacén, con uno que falla o con datos rotos: recuerda en memoria y nunca lanza', () => {
  const rotos = [
    () => null,
    () => undefined,
    () => { throw new Error('SecurityError'); },
    () => ({ getItem() { throw new Error('x'); }, setItem() { throw new Error('QuotaExceededError'); } }),
    () => ({ getItem: () => '{no es json', setItem() {} }),
    () => ({ getItem: () => '[1,2]', setItem() {} }),
  ];
  for (const almacen of rotos) {
    const m = crearMemoria({ almacen, usuario: 'ana' });
    assert.doesNotThrow(() => m.marcarTour('J-01'));
    assert.equal(m.tourCompleto('J-01'), true, 'en la misma página sí se acuerda');
    assert.doesNotThrow(() => m.marcarNovedad('J-01', 'abc123', 2));
    assert.equal(m.novedadVista('J-01', 'abc123'), 2);
  }
});

test('novedadVista guarda la mayor orden por journey y fuente, y no retrocede', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  assert.equal(m.novedadVista('J-01', 'abc123'), null);
  m.marcarNovedad('J-01', 'abc123', 3);
  m.marcarNovedad('J-01', 'abc123', 2);
  assert.equal(m.novedadVista('J-01', 'abc123'), 3);
  assert.equal(m.novedadVista('J-01', 'otra00'), null);
  assert.equal(m.novedadVista('J-02', 'abc123'), null);
});

const JOURNEYS = [
  { id: 'J-01', ruta: '/', modos: ['ayuda'] },
  { id: 'J-02', ruta: '/pedidos', modos: ['ayuda'] },
  { id: 'J-03', ruta: '/', modos: ['mision'] },
];
const NOVEDADES = {
  ultimas: { abc123: 3 },
  entradas: [
    { journey: 'J-01', origen: 'abc123', orden: 2, texto: 'Texto del equipo de la versión 2.' },
    { journey: 'J-01', origen: 'abc123', orden: 3 },
    { journey: 'J-02', origen: 'abc123', orden: 3, texto: 'Texto del equipo de pedidos.' },
    { journey: 'J-03', origen: 'abc123', orden: 3 },
  ],
};
const elegir = (memoria, ruta = '/') => elegirNovedad({ novedades: NOVEDADES, journeys: JOURNEYS, ruta, memoria });

test('quien nunca vio una novedad ve solo la de la última versión; no se le cuenta la historia (sin texto del equipo: texto null, la tarjeta es la plantilla)', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  assert.deepEqual(elegir(m), { journey: 'J-01', origen: 'abc123', orden: 3, texto: null });
});

test('quien ya vio la versión 1 ve las versiones 2 y 3 como una sola novedad (la de la versión más nueva y el texto de esa versión); una vez vista, no vuelve', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  m.marcarNovedad('J-01', 'abc123', 1);
  const n = elegir(m);
  assert.deepEqual(n, { journey: 'J-01', origen: 'abc123', orden: 3, texto: null }, 'la v3 no tiene texto: no se usa el de la v2');
  m.marcarNovedad(n.journey, n.origen, n.orden);
  assert.equal(elegir(m), null);
  // Una versión más nueva vuelve a ofrecerse, una sola vez por versión, con su texto del equipo si lo tiene.
  const nueva = { ...NOVEDADES, ultimas: { abc123: 4 }, entradas: [...NOVEDADES.entradas, { journey: 'J-01', origen: 'abc123', orden: 4, texto: 'Texto de la versión 4.' }] };
  assert.deepEqual(elegirNovedad({ novedades: nueva, journeys: JOURNEYS, ruta: '/', memoria: m }), { journey: 'J-01', origen: 'abc123', orden: 4, texto: 'Texto de la versión 4.' });
});

test('S13 · lo que sale de elegirNovedad tiene solo journey, origen, orden y texto; un texto que no es texto o está vacío no se usa', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  for (const texto of [undefined, null, '', '   ', 5, {}, ['x']]) {
    const n = elegirNovedad({ novedades: { ultimas: { abc123: 3 }, entradas: [{ journey: 'J-01', origen: 'abc123', orden: 3, texto, extra: 'no' }] }, journeys: JOURNEYS, ruta: '/', memoria: m });
    assert.deepEqual(Object.keys(n), ['journey', 'origen', 'orden', 'texto'], String(texto));
    assert.equal(n.texto, null, String(texto));
  }
  assert.equal(elegir(m, '/pedidos').texto, 'Texto del equipo de pedidos.');
});

test('solo se ofrece la novedad de un journey de ayuda de la ruta donde está la persona', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  assert.equal(elegir(m, '/pedidos').journey, 'J-02');
  assert.equal(elegir(m, '/pedidos/').journey, 'J-02', 'la barra final no cambia la ruta');
  assert.equal(elegir(m, '/otra'), null);
  assert.equal(elegir(m, '/').journey, 'J-01', 'J-03 no es de ayuda: no entra');
  m.marcarNovedad('J-01', 'abc123', 3);
  assert.equal(elegir(m, '/'), null);
});

test('sin novedades en el bundle no hay nada que ofrecer', () => {
  const m = crearMemoria({ almacen: () => almacenFalso() });
  assert.equal(elegirNovedad({ novedades: null, journeys: JOURNEYS, ruta: '/', memoria: m }), null);
  assert.equal(elegirNovedad({ novedades: undefined, journeys: JOURNEYS, ruta: '/', memoria: m }), null);
});

// ── v0.4 endurecido (S12) ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('A10 · usar() rechaza un identificador que no sirve (vacío, null, undefined, de otro tipo) y deja al usuario como estaba', () => {
  const almacen = almacenFalso();
  const m = crearMemoria({ almacen: () => almacen, usuario: 'ana' });
  m.marcarTour('J-01');
  for (const malo of [undefined, null, '', '   ', NaN, Infinity, true, false, {}, [], () => 'x', Symbol('x'), 10n]) {
    assert.equal(m.usar(malo), false, String(typeof malo));
    assert.equal(m.tourCompleto('J-01'), true, 'sigue siendo ana');
  }
  assert.deepEqual([...almacen.datos.keys()], ['cvdd:v1:ana:tours'], 'nada se guardó bajo «undefined», «null» ni «»');
  // Un texto o un número sirven; el espacio de alrededor no cuenta.
  assert.equal(m.usar(' beto '), true);
  assert.equal(m.tourCompleto('J-01'), false);
  m.marcarTour('J-02');
  assert.equal(m.usar(42), true);
  m.marcarTour('J-03');
  assert.deepEqual([...almacen.datos.keys()].sort(), ['cvdd:v1:42:tours', 'cvdd:v1:ana:tours', 'cvdd:v1:beto:tours']);
  assert.equal(m.usar('ana'), true);
});
