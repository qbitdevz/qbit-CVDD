// v0.4 · La cuenta de guías en curso (runtime/guias.mjs): mientras haya una guía abierta no se abre un aviso de novedad encima. Una guía está
// en curso desde que se lanza hasta que llama a su gancho de cierre (`alTerminar` o `alAbandonar`): no depende de que el tour devuelva una
// promesa `terminado` (S13, L38).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearGuias, unir } from '../../runtime/guias.mjs';

test('una guía está en curso desde que se lanza hasta que llama a alTerminar o a alAbandonar, una sola vez', () => {
  const guias = crearGuias();
  assert.equal(guias.enCurso(), false);
  let ganchos;
  const resultado = guias.lanzar((opciones) => { ganchos = opciones; return { cancelar() {} }; });
  assert.deepEqual(Object.keys(resultado), ['cancelar'], 'devuelve lo que devolvió el tour');
  assert.equal(guias.enCurso(), true);
  ganchos.alTerminar({ completo: true });
  assert.equal(guias.enCurso(), false);
  ganchos.alTerminar({ completo: true });
  ganchos.alAbandonar({ completo: false });
  assert.equal(guias.enCurso(), false, 'cerrar de más no deja la cuenta en negativo');
  guias.lanzar((o) => { ganchos = o; });
  guias.lanzar((o) => { ganchos = o; });
  assert.equal(guias.enCurso(), true);
  ganchos.alAbandonar({});
  assert.equal(guias.enCurso(), true, 'queda una abierta');
});

test('no depende de `terminado`: un tour sin esa promesa, o con una que ya se cumplió, sigue en curso hasta su gancho de cierre', () => {
  for (const devuelve of [undefined, null, {}, { terminado: undefined }, { terminado: Promise.resolve() }, { terminado: Promise.reject(new Error('x')).catch(() => {}) }]) {
    const guias = crearGuias();
    let ganchos;
    guias.lanzar((o) => { ganchos = o; return devuelve; });
    assert.equal(guias.enCurso(), true, String(devuelve));
    ganchos.alAbandonar({});
    assert.equal(guias.enCurso(), false, String(devuelve));
  }
});

test('si iniciar el tour lanza, no queda una guía fantasma en curso y el error sigue su camino', () => {
  const guias = crearGuias();
  assert.throws(() => guias.lanzar(() => { throw new Error('sin modo ayuda'); }), /sin modo ayuda/);
  assert.equal(guias.enCurso(), false);
});

test('los ganchos de quien lanza se conservan y se llaman (también si el cierre se cuenta primero)', () => {
  const guias = crearGuias();
  const llamadas = [];
  let ganchos;
  guias.lanzar((o) => { ganchos = o; }, { alTerminar: (r) => llamadas.push(['terminar', r]), alAbandonar: (r) => llamadas.push(['abandonar', r]), alPaso: 'x', intro: { titulo: 'T' } });
  assert.equal(ganchos.alPaso, 'x');
  assert.deepEqual(ganchos.intro, { titulo: 'T' });
  ganchos.alAbandonar({ n: 1 });
  assert.deepEqual(llamadas, [['abandonar', { n: 1 }]]);
  assert.equal(guias.enCurso(), false);
});

test('unir llama a todos los ganchos de la lista, en orden, y se salta los que no están', () => {
  const orden = [];
  unir((x) => orden.push(['a', x]), undefined, null, (x) => orden.push(['b', x]))(7);
  assert.deepEqual(orden, [['a', 7], ['b', 7]]);
});
