// Runner sequence (guard → adapter → acceso → navigation → cleanup) without Playwright (S6, docs/cvdd.md §7.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProduccionError } from '../../scripts/playwright/siembra.mjs';
import { ejecutarJourney, urlDeNavegacion } from '../../scripts/playwright/ejecutar.mjs';
import { traducirJourney } from '../../scripts/playwright/traducir.mjs';

const E = {};
const PROD = 'https://pedidos.example.com';
const LOCAL = 'http://127.0.0.1:4173';

const journey = (extra = {}) => ({
  id: 'J-09', titulo: 'Prueba', contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] },
  pasos: [{ ancla: 'btn', dice: 'Tocá.', evento: 'click' }],
  comprobacion: [{ ancla: 'x', contiene: 'y' }],
  ...extra,
});

// Everything the runner may touch, recorded in order.
function montar({ acceso = `${LOCAL}/?tenant=1`, falloDescartar = null, falloRecorrer = null, extra = {} } = {}) {
  const registro = [];
  const avisos = [];
  const adaptador = {
    crear: async () => { registro.push('crear'); return { acceso, id: 't1' }; },
    descartar: async (id) => { registro.push(`descartar:${id}`); if (falloDescartar) throw falloDescartar; },
  };
  const j = journey(extra);
  return {
    registro, avisos,
    base: {
      journey: j, plan: traducirJourney(j), entorno: LOCAL, baseURL: LOCAL, produccion: PROD, env: E,
      rutaSiembra: '/x/siembra.mjs',
      cargar: async () => { registro.push('cargar'); return adaptador; },
      abrir: async (url) => { registro.push(`abrir:${url}`); },
      recorrer: async () => { registro.push('recorrer'); if (falloRecorrer) throw falloRecorrer; },
      avisar: (m) => avisos.push(m),
    },
  };
}

test('S6: sin adaptador la guarda corre antes de abrir el navegador', async () => {
  for (const [entorno, baseURL] of [[PROD, PROD], [PROD, LOCAL], [LOCAL, PROD], [undefined, undefined]]) {
    const m = montar();
    await assert.rejects(ejecutarJourney({ ...m.base, rutaSiembra: null, entorno, baseURL }), ProduccionError, `${entorno} ${baseURL}`);
    assert.deepEqual(m.registro, [], `${entorno} ${baseURL}`);
  }
});

test('S6: con adaptador, un entorno de producción no carga ni crea nada', async () => {
  const m = montar();
  await assert.rejects(ejecutarJourney({ ...m.base, entorno: PROD }), ProduccionError);
  assert.deepEqual(m.registro, []);
});

test('S6: sin adaptador un journey local abre la URL absoluta del entorno y recorre', async () => {
  const m = montar();
  await ejecutarJourney({ ...m.base, rutaSiembra: null });
  assert.deepEqual(m.registro, [`abrir:${LOCAL}/`, 'recorrer']);
});

test('S6: con adaptador abre el acceso con la ruta y descarta al terminar', async () => {
  const m = montar({ extra: { ruta: '/pedidos' } });
  await ejecutarJourney(m.base);
  assert.deepEqual(m.registro, ['cargar', 'crear', `abrir:${LOCAL}/pedidos?tenant=1`, 'recorrer', 'descartar:t1']);
});

test('S6: un acceso de producción se rechaza, no se abre y el espacio se descarta igual', async () => {
  for (const acceso of [`${PROD}/?tenant=1`, 'https://PEDIDOS.example.com.:8443/x', 'https:/pedidos.example.com/']) {
    const m = montar({ acceso });
    await assert.rejects(ejecutarJourney(m.base), ProduccionError, acceso);
    assert.deepEqual(m.registro, ['cargar', 'crear', 'descartar:t1'], acceso);
  }
});

test('S6: un acceso que no es una URL absoluta falla y el espacio se descarta', async () => {
  const m = montar({ acceso: '/?tenant=1' });
  await assert.rejects(ejecutarJourney(m.base), /acceso|URL/);
  assert.deepEqual(m.registro, ['cargar', 'crear', 'descartar:t1']);
});

test('S5: un acceso no absoluto da el mensaje claro de «no es una URL absoluta», no el de la guarda', async () => {
  for (const acceso of ['/?tenant=1', 'pedidos/?tenant=1', '']) {
    const m = montar({ acceso });
    await assert.rejects(ejecutarJourney(m.base), (e) => {
      assert.equal(e.name, 'Error', acceso);
      assert.equal(e.message, `el acceso devuelto por la siembra no es una URL absoluta: «${acceso}»`);
      return true;
    }, acceso);
    assert.deepEqual(m.registro, ['cargar', 'crear', 'descartar:t1'], acceso);
  }
});

test('S5: ninguna ruta hostil saca la URL de navegación del origen (la garantía es rutaDelSitio)', async () => {
  const rutas = ['//otro.example.com/', '/\\otro.example.com/', '\\\\otro.example.com', '/\t/otro.example.com', '///x', 'http://otro.example.com/', '/@otro.example.com', '/..//otro.example.com'];
  for (const ruta of rutas) {
    for (const acceso of [undefined, 'http://127.0.0.1:4173/?tenant=1']) {
      const url = urlDeNavegacion({ ruta, acceso, base: LOCAL, produccion: PROD, env: E });
      assert.equal(new URL(url).origin, LOCAL, `${JSON.stringify(ruta)} ${acceso}`);
    }
  }
});

test('S6: una ruta con // o /\\ no saca al navegador del entorno (con y sin adaptador)', async () => {
  for (const ruta of ['//pedidos.example.com/', '/\\pedidos.example.com/']) {
    for (const rutaSiembra of ['/x/siembra.mjs', null]) {
      const m = montar({ extra: { ruta } });
      await ejecutarJourney({ ...m.base, rutaSiembra });
      const abrio = m.registro.find((r) => r.startsWith('abrir:')).slice('abrir:'.length);
      assert.equal(new URL(abrio).host, '127.0.0.1:4173', `${ruta} ${rutaSiembra}`);
    }
  }
});

test('S6: un journey sin ninguna comprobación utilizable falla antes de crear nada', async () => {
  for (const comprobacion of [[], [{ ancla: 'x', contine: 'typo' }], undefined]) {
    const m = montar({ extra: { comprobacion } });
    await assert.rejects(ejecutarJourney(m.base), /J-09.*comprobación/);
    assert.deepEqual(m.registro, [], JSON.stringify(comprobacion));
  }
});

test('S6: si la regla falló, un error al descartar solo se avisa y sale el error de la regla', async () => {
  const m = montar({ falloRecorrer: new Error('RN-02 ya no se cumple'), falloDescartar: new Error('no se pudo borrar') });
  await assert.rejects(ejecutarJourney(m.base), /RN-02 ya no se cumple/);
  assert.equal(m.avisos.length, 1);
  assert.match(m.avisos[0], /t1.*no se pudo borrar/);
});

test('S6: si la regla pasó, un error al descartar se lanza', async () => {
  const m = montar({ falloDescartar: new Error('no se pudo borrar') });
  await assert.rejects(ejecutarJourney(m.base), /no se pudo borrar/);
  assert.deepEqual(m.avisos, []);
});

test('S6: la regla que falla se informa sin aviso cuando el descarte anda', async () => {
  const m = montar({ falloRecorrer: new Error('RN-02 ya no se cumple') });
  await assert.rejects(ejecutarJourney(m.base), /RN-02 ya no se cumple/);
  assert.deepEqual(m.avisos, []);
  assert.equal(m.registro.at(-1), 'descartar:t1');
});
