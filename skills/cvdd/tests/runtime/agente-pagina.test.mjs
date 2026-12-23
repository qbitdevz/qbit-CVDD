// v0.5 · Lo que el agente ingenuo hace sobre la página y cómo la comprueba CVDD (docs/cvdd.md §11.4), con una página de mentira: sin navegador.
// `ejecutarAccion` resuelve el elemento por rol y nombre, distingue «no está» de «hay varios», clasifica los errores de Playwright sin mostrarlos y
// mira si la acción llevó fuera del sitio o abrió una ventana. `comprobarEnPantalla` es el veredicto de CVDD: el elemento tiene que estar.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { anclaDe, ejecutarAccion, valorDe } from '../../scripts/agente/acciones.mjs';
import { comprobarEnPantalla, pasosVisibles } from '../../scripts/agente/comprobar.mjs';

// El elemento que devuelve `getByRole`: cuenta, ancla, valor y qué pasa al actuar. `falla` = el error de Playwright que lanza la acción.
function elemento({ cuenta = 1, ancla = 'btn-x', valor = { valor: '', etiqueta: '' }, falla = null, fallaCuenta = false, fallaValor = false, alActuar = () => {} } = {}) {
  const e = { llamadas: [], cuenta };
  const actuar = (nombre) => async (...args) => { e.llamadas.push([nombre, ...args]); alActuar(nombre); if (falla) throw falla; };
  return Object.assign(e, {
    count: async () => { if (fallaCuenta) throw new Error('boom'); return cuenta; },
    evaluate: async (fn, arg) => {
      if (fn === anclaDe || fn.name === 'anclaDe') { e.llamadas.push(['ancla', arg]); return ancla; }
      if (fn === valorDe || fn.name === 'valorDe') { if (fallaValor) throw new Error('se fue'); return valor; }
      throw new Error('evaluate inesperado');
    },
    click: actuar('click'), selectOption: actuar('selectOption'), fill: actuar('fill'),
  });
}
function pagina(el, { url = 'http://127.0.0.1:5000/', alIr } = {}) {
  const p = { busquedas: [], idas: 0, urlActual: url };
  return Object.assign(p, {
    getByRole: (rol, opciones) => { p.busquedas.push([rol, opciones]); return el; },
    url: () => p.urlActual,
    goBack: async () => { p.idas++; alIr?.(); },
  });
}
const clic = { ok: true, tipo: 'clic', rol: 'button', nombre: 'Nuevo pedido', motivoModelo: '', descripcion: 'x' };
const elegir = { ok: true, tipo: 'elegir_opcion', rol: 'combobox', nombre: 'Comprador', opcion: 'Almacén Sur', motivoModelo: '', descripcion: 'x' };
const escribir = { ok: true, tipo: 'escribir_texto', rol: 'textbox', nombre: 'Notas', texto: 'hola', motivoModelo: '', descripcion: 'x' };
const NO_SE_VE = 'no se pudo (no se ve o no está habilitado)';

describe('ejecutarAccion: el elemento', () => {
  test('lo busca por rol y nombre exacto', async () => {
    const el = elemento();
    const p = pagina(el);
    await ejecutarAccion(p, clic);
    assert.deepEqual(p.busquedas, [['button', { name: 'Nuevo pedido', exact: true }]]);
  });

  test('ausente: dice que no hay uno así (con el artículo del rol) y no actúa', async () => {
    const el = elemento({ cuenta: 0 });
    const r = await ejecutarAccion(pagina(el), clic, { anclas: ['btn-x'] });
    assert.deepEqual(r, { ok: false, resultado: 'no se pudo (no hay en la pantalla el botón llamado «Nuevo pedido»)', ancla: null, valor: null });
    assert.deepEqual(el.llamadas, []);
    const r2 = await ejecutarAccion(pagina(elemento({ cuenta: 0 })), elegir);
    assert.equal(r2.resultado, 'no se pudo (no hay en la pantalla la lista desplegable llamado «Comprador»)');
  });

  test('si contar falla, es como si no estuviera', async () => {
    const r = await ejecutarAccion(pagina(elemento({ fallaCuenta: true })), clic);
    assert.equal(r.ok, false);
    assert.match(r.resultado, /^no se pudo \(no hay en la pantalla el botón llamado «Nuevo pedido»\)$/);
  });

  test('ambiguo: dice cuántos hay y no actúa en ninguno', async () => {
    const el = elemento({ cuenta: 3 });
    const r = await ejecutarAccion(pagina(el), clic);
    assert.deepEqual(r, { ok: false, resultado: 'no se pudo (hay 3 elementos así: no se sabe cuál)', ancla: null, valor: null });
    assert.deepEqual(el.llamadas, []);
  });

  test('el nombre largo o con saltos de línea se repite en una línea y recortado', async () => {
    const r = await ejecutarAccion(pagina(elemento({ cuenta: 0 })), { ...clic, nombre: `uno\ndos ${'x'.repeat(200)}` });
    assert.equal(r.resultado.includes('\n'), false);
    assert.ok(r.resultado.length < 160, `${r.resultado.length}`);
  });
});

describe('ejecutarAccion: hacer la acción y leer lo que quedó', () => {
  test('clic: hace el clic con el tiempo dado, devuelve el ancla del paso y no lee ningún valor', async () => {
    const el = elemento({ ancla: 'btn-nuevo-pedido' });
    const r = await ejecutarAccion(pagina(el), clic, { anclas: ['btn-nuevo-pedido', 'sel-comprador'], tiempoMs: 777 });
    assert.deepEqual(r, { ok: true, resultado: 'hecho', ancla: 'btn-nuevo-pedido', valor: null });
    assert.deepEqual(el.llamadas, [['ancla', ['btn-nuevo-pedido', 'sel-comprador']], ['click', { timeout: 777 }]]);
  });

  test('elegir una opción: por su texto visible, y lee el valor y la etiqueta que quedaron (read-back)', async () => {
    const el = elemento({ ancla: 'sel-comprador', valor: { valor: 'c-7', etiqueta: 'Almacén Sur' } });
    const r = await ejecutarAccion(pagina(el), elegir, { anclas: ['sel-comprador'], tiempoMs: 500 });
    assert.deepEqual(r, { ok: true, resultado: 'hecho', ancla: 'sel-comprador', valor: { valor: 'c-7', etiqueta: 'Almacén Sur' } });
    assert.deepEqual(el.llamadas.filter((l) => l[0] === 'selectOption'), [['selectOption', { label: 'Almacén Sur' }, { timeout: 500 }]]);
  });

  test('escribir: llena el campo y lee el valor', async () => {
    const el = elemento({ ancla: null, valor: { valor: 'hola', etiqueta: '' } });
    const r = await ejecutarAccion(pagina(el), escribir);
    assert.deepEqual(r, { ok: true, resultado: 'hecho', ancla: null, valor: { valor: 'hola', etiqueta: '' } });
    assert.deepEqual(el.llamadas.filter((l) => l[0] === 'fill'), [['fill', 'hola', { timeout: 3000 }]]);
  });

  test('si no se puede leer el valor después, la acción vale igual y el valor es null', async () => {
    const r = await ejecutarAccion(pagina(elemento({ fallaValor: true })), elegir);
    assert.equal(r.ok, true);
    assert.equal(r.valor, null);
  });

  test('espera a que la pantalla se asiente después de actuar', async () => {
    const orden = [];
    const el = elemento({ alActuar: (n) => orden.push(n) });
    await ejecutarAccion(pagina(el), clic, { asentar: async () => { orden.push('asentar'); } });
    assert.deepEqual(orden, ['click', 'asentar']);
  });
});

describe('ejecutarAccion: los errores de Playwright se clasifican y nunca se muestran', () => {
  const casos = [
    ['una opción que no está', 'selectOption', elegir, 'Error: selectOption: Did not find some options\nCall log: waiting for locator("[data-cvdd-id=sel-comprador]")', 'no se pudo (no hay esa opción en la lista)'],
    ['un campo donde no se puede escribir (no es input)', 'fill', escribir, 'Error: Element is not an <input>, <textarea>, <select> or [contenteditable] and does not have a role allowing [aria-readonly]', 'no se pudo (ahí no se puede escribir)'],
    ['un campo de solo lectura', 'fill', escribir, 'Error: Element is not editable', 'no se pudo (ahí no se puede escribir)'],
    ['elegir en algo que no es una lista', 'selectOption', elegir, 'Error: Element is not a <select> element', 'no se pudo (ese elemento no es una lista)'],
    ['un clic que no puede (tiempo agotado)', 'click', clic, 'Timeout 3000ms exceeded.\nCall log:\n  - waiting for getByRole(\'button\', { name: \'Nuevo pedido\' })', NO_SE_VE],
    ['cualquier otro error', 'click', clic, 'Target page, context or browser has been closed', NO_SE_VE],
  ];
  for (const [nombre, metodo, v, mensaje, esperado] of casos) {
    test(nombre, async () => {
      const el = elemento({ falla: new Error(mensaje) });
      const r = await ejecutarAccion(pagina(el), v);
      assert.deepEqual(r, { ok: false, resultado: esperado, ancla: null, valor: null });
      assert.equal(r.resultado.includes('Call log'), false);
      assert.equal(r.resultado.includes('data-cvdd'), false);
      assert.ok(el.llamadas.some((l) => l[0] === metodo));
    });
  }

  test('un error que no es un Error (texto, undefined) también es «no se ve»', async () => {
    for (const falla of ['texto', undefined, null, { message: 7 }]) {
      const el = elemento();
      el.click = async () => { throw falla; };
      assert.equal((await ejecutarAccion(pagina(el), clic)).resultado, NO_SE_VE, String(falla));
    }
  });
});

describe('ejecutarAccion: lo que la acción llevó fuera del sitio o abrió', () => {
  test('una navegación bloqueada durante la acción: no se pudo, esa acción llevaba fuera del sitio', async () => {
    const bloqueadas = [];
    const el = elemento({ alActuar: () => bloqueadas.push('http://example.invalid/') });
    const r = await ejecutarAccion(pagina(el), clic, { bloqueadas });
    assert.deepEqual(r, { ok: false, resultado: 'no se pudo (esa acción llevaba fuera del sitio y CVDD no la dejó pasar)', ancla: null, valor: null });
  });

  test('si el navegador quedó en su página de error, vuelve atrás', async () => {
    const bloqueadas = [];
    const el = elemento({ alActuar: () => bloqueadas.push('http://example.invalid/') });
    const p = pagina(el, { url: 'chrome-error://chromewebdata/' });
    await ejecutarAccion(p, clic, { bloqueadas });
    assert.equal(p.idas, 1);
    const q = pagina(elemento({ alActuar: () => bloqueadas.push('http://example.invalid/2') }));
    await ejecutarAccion(q, clic, { bloqueadas });
    assert.equal(q.idas, 0, 'si la pantalla está bien no hace falta');
  });

  test('una acción que lanza igual mira las navegaciones bloqueadas y vuelve atrás de la página de error', async () => {
    const bloqueadas = [];
    const el = elemento({ falla: new Error('Timeout 3000ms exceeded'), alActuar: () => bloqueadas.push('http://example.invalid/') });
    const p = pagina(el, { url: 'chrome-error://chromewebdata/' });
    const r = await ejecutarAccion(p, clic, { bloqueadas });
    assert.deepEqual(r, { ok: false, resultado: 'no se pudo (esa acción llevaba fuera del sitio y CVDD no la dejó pasar)', ancla: null, valor: null });
    assert.equal(p.idas, 1);
  });

  test('si volver atrás falla, no rompe nada', async () => {
    const bloqueadas = [];
    const el = elemento({ alActuar: () => bloqueadas.push('x') });
    const p = pagina(el, { url: 'chrome-error://chromewebdata/' });
    p.goBack = async () => { throw new Error('no hay a dónde volver'); };
    const r = await ejecutarAccion(p, clic, { bloqueadas });
    assert.equal(r.ok, false);
  });

  test('una ventana nueva durante la acción: no se pudo, esa acción abría una ventana nueva', async () => {
    const ventanas = [];
    const el = elemento({ alActuar: () => ventanas.push({}) });
    const r = await ejecutarAccion(pagina(el), clic, { ventanas });
    assert.deepEqual(r, { ok: false, resultado: 'no se pudo (esa acción abría una ventana nueva y CVDD no la dejó abrir)', ancla: null, valor: null });
  });

  test('también si la acción lanzó un error, y se mira un momento después (la ventana llega un poco más tarde)', async () => {
    const ventanas = [];
    const el = elemento({ falla: new Error('boom'), alActuar: () => setTimeout(() => ventanas.push({}), 20) });
    const r = await ejecutarAccion(pagina(el), clic, { ventanas, asentar: async () => {} });
    assert.equal(r.resultado, 'no se pudo (esa acción abría una ventana nueva y CVDD no la dejó abrir)');
  });

  test('las ventanas y las navegaciones que ya estaban antes de la acción no cuentan', async () => {
    const r = await ejecutarAccion(pagina(elemento({ ancla: 'btn-x' })), clic, { ventanas: [{}], bloqueadas: ['http://example.invalid/'], anclas: ['btn-x'] });
    assert.equal(r.ok, true);
    assert.equal(r.ancla, 'btn-x');
  });
});

describe('anclaDe: el paso al que pertenece un elemento', () => {
  // Un nodo mínimo: atributos, padre y descendientes. `closest` no se usa: se recorre a mano a todos los ancestros.
  const nodo = (ancla, { padre = null, hijos = [] } = {}) => {
    const n = { parentElement: padre, getAttribute: (a) => (a === 'data-cvdd-id' ? ancla : null), querySelectorAll: () => hijos, closest: (s) => (ancla !== null && s === '[data-cvdd-id]' ? n : padre?.closest?.(s) ?? null) };
    return n;
  };
  const ANCLAS = ['btn-nuevo-pedido', 'sel-comprador'];

  test('el propio elemento', () => {
    assert.equal(anclaDe(nodo('btn-nuevo-pedido'), ANCLAS), 'btn-nuevo-pedido');
  });

  test('un ancestro lejano, aunque el más cercano con ancla no sea de ningún paso', () => {
    const paso = nodo('sel-comprador');
    const envoltorio = nodo('contenedor-otro', { padre: nodo('otro-contenedor', { padre: paso }) });
    const hoja = nodo(null, { padre: envoltorio });
    assert.equal(anclaDe(hoja, ANCLAS), 'sel-comprador');
  });

  test('un descendiente, si ni el elemento ni sus ancestros son de un paso', () => {
    const hijo = nodo('btn-nuevo-pedido');
    assert.equal(anclaDe(nodo(null, { hijos: [nodo('ajeno'), hijo] }), ANCLAS), 'btn-nuevo-pedido');
  });

  test('ninguno: null', () => {
    assert.equal(anclaDe(nodo('ajeno', { padre: nodo(null, { padre: nodo('otro') }) }), ANCLAS), null);
  });

  test('el más cercano gana si hay varios pasos entre los ancestros', () => {
    const lejos = nodo('sel-comprador');
    const cerca = nodo('btn-nuevo-pedido', { padre: lejos });
    assert.equal(anclaDe(nodo(null, { padre: cerca }), ANCLAS), 'btn-nuevo-pedido');
  });

  test('se puede mandar a la página: no usa nada de afuera de la función', () => {
    const f = new Function(`return ${anclaDe.toString()}`)();
    assert.equal(f(nodo('btn-nuevo-pedido', {}), ANCLAS), 'btn-nuevo-pedido');
  });
});

describe('valorDe: lo que quedó en el elemento', () => {
  test('una lista da el valor y el texto de la opción elegida; un campo, su valor; otra cosa, su texto', () => {
    assert.deepEqual(valorDe({ tagName: 'SELECT', value: 'c-7', selectedOptions: [{ textContent: '  Almacén Sur ' }] }), { valor: 'c-7', etiqueta: 'Almacén Sur' });
    assert.deepEqual(valorDe({ tagName: 'SELECT', value: '', selectedOptions: [] }), { valor: '', etiqueta: '' });
    assert.deepEqual(valorDe({ tagName: 'INPUT', value: 5 }), { valor: '5', etiqueta: '' });
    assert.deepEqual(valorDe({ tagName: 'DIV', textContent: '  hola  ' }), { valor: 'hola', etiqueta: '' });
  });
});

// ── El veredicto de CVDD ────────────────────────────────────────────────────────────────────────────────────
// Una página con elementos por ancla. `textos[ancla]` puede ser un texto, una lista (uno por lectura), `null` (no está) o una función que lanza.
function pantalla(textos) {
  const lecturas = {};
  const consultas = [];
  return {
    consultas,
    locator: (selector) => {
      consultas.push(selector);
      const ancla = /"(.*)"/.exec(selector)[1].replace(/\\(.)/g, '$1');
      const valor = textos[ancla];
      const siguiente = () => {
        if (typeof valor === 'function') return valor();
        if (Array.isArray(valor)) { lecturas[ancla] = (lecturas[ancla] ?? 0) + 1; return valor[Math.min(lecturas[ancla], valor.length) - 1]; }
        return valor;
      };
      const loc = { count: async () => { const v = siguiente(); return v === null || v === undefined ? 0 : 1; }, first: () => loc, textContent: async () => siguiente(), isVisible: async () => { const v = siguiente(); if (v === 'lanza') throw new Error('x'); return v === true; } };
      return loc;
    },
  };
}
const COMPR = [{ ancla: 'estado-pedido', contiene: 'Esperando aprobación' }, { ancla: 'lista-deposito', no_contiene: 'Almacén Sur' }];

describe('comprobarEnPantalla: el veredicto', () => {
  test('contiene y no_contiene sobre el elemento del ancla, sin importar espacios de más', async () => {
    const p = pantalla({ 'estado-pedido': '  Esperando\n  aprobación   del encargado ', 'lista-deposito': 'Sin pedidos para preparar.' });
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.deepEqual(r, [
      { ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: true, visto: 'Esperando aprobación del encargado' },
      { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: true, visto: 'Sin pedidos para preparar.' },
    ]);
    assert.deepEqual(p.consultas.slice(0, 2), ['[data-cvdd-id="estado-pedido"]', '[data-cvdd-id="lista-deposito"]']);
  });

  test('no cumple: lo que se vio queda en el resultado', async () => {
    const p = pantalla({ 'estado-pedido': 'Enviado al depósito', 'lista-deposito': 'Almacén Sur · Harina' });
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.deepEqual(r.map((x) => [x.ok, x.visto]), [[false, 'Enviado al depósito'], [false, 'Almacén Sur · Harina']]);
  });

  test('un elemento ausente no cumple, ni siquiera un no_contiene: el elemento tiene que estar', async () => {
    const p = pantalla({ 'estado-pedido': null, 'lista-deposito': null });
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.deepEqual(r.map((x) => [x.ancla, x.tipo, x.ok, x.visto]), [['estado-pedido', 'contiene', false, '(no está en la pantalla)'], ['lista-deposito', 'no_contiene', false, '(no está en la pantalla)']]);
  });

  test('si no se puede leer la pantalla no cumple, y no lanza', async () => {
    const p = pantalla({ 'estado-pedido': () => { throw new Error('Target closed'); }, 'lista-deposito': 'ok' });
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.equal(r[0].ok, false);
    assert.equal(r[0].visto, '(no se pudo leer la pantalla)');
  });

  test('lo que se vio sale en una línea y recortado a 200', async () => {
    const p = pantalla({ 'estado-pedido': `uno\ndos ${'y'.repeat(500)}`, 'lista-deposito': 'ok' });
    const [r] = await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.equal(r.visto.length, 200);
    assert.equal(r.visto.startsWith('uno dos y'), true);
  });

  test('un journey sin comprobación no tiene nada que comprobar: lista vacía (el informe no lo da por alcanzado)', async () => {
    assert.deepEqual(await comprobarEnPantalla(pantalla({}), [], { esperaMs: 0 }), []);
    assert.deepEqual(await comprobarEnPantalla(pantalla({}), undefined, { esperaMs: 0 }), []);
  });

  test('una comprobación con las dos formas (contiene y no_contiene) pide las dos', async () => {
    const p = pantalla({ a: 'uno dos' });
    const r = await comprobarEnPantalla(p, [{ ancla: 'a', contiene: 'uno', no_contiene: 'tres' }], { esperaMs: 0 });
    assert.deepEqual(r.map((x) => [x.tipo, x.ok]), [['contiene', true], ['no_contiene', true]]);
  });
});

describe('comprobarEnPantalla: espera a que la pantalla termine de actualizarse, con un tope', () => {
  test('si se cumple en la tercera lectura, devuelve ok sin esperar todo el tiempo', async () => {
    const p = pantalla({ 'estado-pedido': ['Enviando…', 'Enviando…', 'Esperando aprobación'], 'lista-deposito': 'vacía' });
    const inicio = Date.now();
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 3000 });
    assert.equal(r.every((x) => x.ok), true);
    assert.ok(Date.now() - inicio < 2000, 'no esperó el tope');
  });

  test('si nunca se cumple, para en el tope y devuelve lo último que vio (más de una lectura)', async () => {
    let lecturas = 0;
    const p = pantalla({ 'estado-pedido': () => `Enviando… ${++lecturas}`, 'lista-deposito': 'vacía' });
    const inicio = Date.now();
    const r = await comprobarEnPantalla(p, COMPR, { esperaMs: 350 });
    const dur = Date.now() - inicio;
    assert.equal(r[0].ok, false);
    assert.ok(dur >= 300 && dur < 2000, `${dur} ms`);
    assert.ok(lecturas >= 2, `${lecturas} lecturas`);
    assert.equal(r[0].visto, `Enviando… ${lecturas}`, 'lo último que vio');
  });

  test('con esperaMs 0 mira una sola vez', async () => {
    let lecturas = 0;
    const p = pantalla({ 'estado-pedido': () => `x${++lecturas}`, 'lista-deposito': 'v' });
    await comprobarEnPantalla(p, COMPR, { esperaMs: 0 });
    assert.equal(lecturas, 2, 'una lectura del conteo y una del texto');
  });
});

describe('pasosVisibles', () => {
  test('mira solo los pasos «visible», y un error de lectura es «no se ve»', async () => {
    const p = pantalla({ a: true, b: false, c: 'lanza' });
    const r = await pasosVisibles(p, [{ ancla: 'a', evento: 'visible' }, { ancla: 'b', evento: 'visible' }, { ancla: 'c', evento: 'visible' }, { ancla: 'd', evento: 'click' }]);
    assert.deepEqual(r, { a: true, b: false, c: false });
  });
});
