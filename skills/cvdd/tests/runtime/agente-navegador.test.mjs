// v0.5 · El navegador del agente ingenuo (docs/cvdd.md §11.4) con un Playwright de mentira: lo que pasa con una ventana nueva, con una navegación
// a otro sitio y con una página que no carga. Sin navegador de verdad y sin red; la prueba en un Chromium real está en agente.spec.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { lanzarChromium } from '../../scripts/agente.mjs';

// Un Playwright mínimo: registra lo que se le pide y deja a la prueba disparar los eventos del contexto y las peticiones de la ruta.
function playwrightFalso({ gotoFalla = null, newPageFalla = null } = {}) {
  const e = { contextosCreados: 0, contextosCerrados: 0, navegadorCerrado: false, ruta: null, expuestas: {}, eventos: {}, paginas: [], scripts: 0 };
  const nuevaPagina = (nombre) => {
    const pg = { nombre, cerrada: false, async close() { pg.cerrada = true; }, async goto(url) { pg.url = url; if (gotoFalla) throw gotoFalla; } };
    e.paginas.push(pg);
    return pg;
  };
  const contexto = {
    async route(_patron, manejador) { e.ruta = manejador; },
    async exposeFunction(nombre, f) { e.expuestas[nombre] = f; },
    async addInitScript() { e.scripts++; },
    on(evento, f) { e.eventos[evento] = f; },
    async newPage() {
      if (newPageFalla) throw newPageFalla;
      const pg = nuevaPagina('principal');
      e.principal = pg;
      e.eventos.page?.(pg);
      return pg;
    },
    async close() { e.contextosCerrados++; },
  };
  const navegador = {
    async newContext() { e.contextosCreados++; return contexto; },
    async close() { e.navegadorCerrado = true; },
  };
  return { e, nuevaPagina, playwright: { chromium: { launch: async () => navegador } } };
}
// Una petición de la ruta: `frame()` puede lanzar, como pasa con la primera navegación de una ventana nueva.
function pedido({ url, navegacion = true, frame = 'principal' }) {
  return {
    isNavigationRequest: () => navegacion,
    url: () => url,
    frame: () => {
      if (frame === 'lanza') throw new Error('Frame for this navigation request is not available, because the request was issued before the frame is created');
      return { parentFrame: () => (frame === 'hijo' ? {} : null) };
    },
  };
}
function ruta(p, { falla = false } = {}) {
  const hechos = [];
  return {
    hechos,
    request: () => p,
    abort: async (codigo) => { hechos.push(['abort', codigo]); if (falla) throw new Error('Target page, context or browser has been closed'); },
    continue: async () => { hechos.push(['continue']); if (falla) throw new Error('Target page, context or browser has been closed'); },
  };
}
const abrir = async (opciones) => {
  const f = playwrightFalso(opciones);
  const nav = await lanzarChromium({ playwright: f.playwright });
  return { ...f, nav };
};

describe('una ventana nueva no rompe nada', () => {
  test('la primera navegación de una ventana nueva (frame() lanza) no hace fallar la ruta: se aborta, sin contarla como salida del sitio', async () => {
    const { e, nav } = await abrir();
    const sesion = await nav.abrir('http://127.0.0.1:5000/?espacio=t1');
    for (const url of ['http://127.0.0.1:5000/', 'http://example.invalid/popup', 'http://127.0.0.1:5000/?x=1']) {
      const r = ruta(pedido({ url, frame: 'lanza' }));
      await assert.doesNotReject(async () => e.ruta(r), url);
      assert.deepEqual(r.hechos, [['abort', 'blockedbyclient']], url);
    }
    assert.deepEqual(sesion.bloqueadas, [], 'no es una navegación del agente fuera del sitio');
  });

  test('la ruta tampoco falla si abortar o seguir ya no se puede (la ventana se cerró en el medio)', async () => {
    const { e, nav } = await abrir();
    await nav.abrir('http://127.0.0.1:5000/');
    for (const p of [pedido({ url: 'http://127.0.0.1:5000/a', frame: 'lanza' }), pedido({ url: 'http://example.invalid/', frame: 'principal' }), pedido({ url: 'http://127.0.0.1:5000/b', frame: 'principal' }), pedido({ url: 'http://127.0.0.1:5000/c', navegacion: false })]) {
      await assert.doesNotReject(async () => e.ruta(ruta(p, { falla: true })), p.url());
    }
  });

  test('el comportamiento de siempre sigue: otro origen se aborta y se anota, el mismo origen y lo que no es una navegación siguen', async () => {
    const { e, nav } = await abrir();
    const sesion = await nav.abrir('http://127.0.0.1:5000/?espacio=t1');
    const casos = [
      [pedido({ url: 'http://example.invalid/afuera' }), [['abort', 'blockedbyclient']]],
      [pedido({ url: 'http://127.0.0.1:5000/otra' }), [['continue']]],
      [pedido({ url: 'http://example.invalid/recurso', navegacion: false }), [['continue']]],
      [pedido({ url: 'http://example.invalid/iframe', frame: 'hijo' }), [['continue']]],
      [pedido({ url: 'no es una url' }), [['abort', 'blockedbyclient']]],
    ];
    for (const [p, esperado] of casos) {
      const r = ruta(p);
      await e.ruta(r);
      assert.deepEqual(r.hechos, esperado, p.url());
    }
    assert.deepEqual(sesion.bloqueadas, ['http://example.invalid/afuera', 'no es una url']);
  });

  test('una ventana nueva se cierra y queda anotada en `ventanas`; la página principal no', async () => {
    const { e, nuevaPagina, nav } = await abrir();
    const sesion = await nav.abrir('http://127.0.0.1:5000/');
    assert.deepEqual(sesion.ventanas, [], 'la principal no cuenta');
    assert.equal(e.principal.cerrada, false);
    const popup = nuevaPagina('popup');
    e.eventos.page(popup);
    await new Promise((ok) => setImmediate(ok));
    assert.equal(popup.cerrada, true);
    assert.equal(e.principal.cerrada, false);
    assert.equal(sesion.ventanas.length, 1);
    e.eventos.page(nuevaPagina('otra'));
    assert.equal(sesion.ventanas.length, 2);
  });

  test('si cerrar la ventana nueva falla no hay una promesa sin atender', async () => {
    const { e, nuevaPagina, nav } = await abrir();
    await nav.abrir('http://127.0.0.1:5000/');
    const popup = nuevaPagina('popup');
    popup.close = () => Promise.reject(new Error('ya se cerró'));
    const sin = [];
    const alRechazo = (m) => sin.push(m);
    process.on('unhandledRejection', alRechazo);
    try {
      e.eventos.page(popup);
      await new Promise((ok) => setTimeout(ok, 30));
    } finally {
      process.off('unhandledRejection', alRechazo);
    }
    assert.deepEqual(sin, []);
  });
});

describe('el contexto del navegador no se pierde', () => {
  test('si la página no carga (goto falla) el contexto se cierra y el error sigue siendo el de goto', async () => {
    const falla = new Error('net::ERR_CONNECTION_REFUSED');
    const { e, nav } = await abrir({ gotoFalla: falla });
    await assert.rejects(nav.abrir('http://127.0.0.1:1/'), (err) => err === falla);
    assert.equal(e.contextosCreados, 1);
    assert.equal(e.contextosCerrados, 1, 'el contexto se cerró');
  });

  test('si no se puede ni crear la página, también se cierra', async () => {
    const falla = new Error('no hay memoria');
    const { e, nav } = await abrir({ newPageFalla: falla });
    await assert.rejects(nav.abrir('http://127.0.0.1:1/'), (err) => err === falla);
    assert.equal(e.contextosCerrados, 1);
  });

  test('cuando todo sale bien el contexto sigue abierto hasta `cerrar()`, que lo cierra una vez, y el navegador se cierra aparte', async () => {
    const { e, nav } = await abrir();
    const sesion = await nav.abrir('http://127.0.0.1:5000/?espacio=t1');
    assert.equal(e.contextosCerrados, 0);
    assert.equal(e.principal.url, 'http://127.0.0.1:5000/?espacio=t1');
    await sesion.cerrar();
    assert.equal(e.contextosCerrados, 1);
    assert.equal(e.navegadorCerrado, false);
    await nav.cerrar();
    assert.equal(e.navegadorCerrado, true);
  });
});
