// Misión en un navegador real (docs/cvdd.md §7, §8.1): la demo compilada con CVDD_MODO=validacion para staging, con el
// espacio efímero creado por la siembra de la demo a través de la guarda de producción (modo Misión de la skill).
import { test, expect } from '@playwright/test';
import { levantarDemo, sesionDeMision } from './demo.mjs';
import { escribir, journeyYaml, limpiar, PERSONA, reemplazar } from './helpers.mjs';

const demos = [];
test.afterAll(async () => {
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

const ancla = (page, id) => page.locator(`[data-cvdd-id="${id}"]`);
const panel = (page) => page.locator('[data-cvdd-ui="panel"]');
const resultadoDe = (page) => page.waitForFunction(() => window.cvdd.ultimoResultado).then(() => page.evaluate(() => window.cvdd.ultimoResultado));

// Antes del primer paso la misión pregunta quién es la persona (nombre, rol y organización).
async function presentarse(page, persona = PERSONA) {
  await page.locator('[data-cvdd-ui="persona-nombre"]').fill(persona.nombre);
  await page.locator('[data-cvdd-ui="persona-rol"]').fill(persona.rol);
  await page.locator('[data-cvdd-ui="persona-organizacion"]').fill(persona.organizacion);
  await page.locator('[data-cvdd-ui="empezar"]').click();
}

// Los cuatro pasos de J-01 como los haría la persona.
async function hacerLosPasos(page, { comprador = 'Almacén Sur' } = {}) {
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption(comprador);
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
}

async function nuevaMision(opciones = {}) {
  const demo = await levantarDemo(opciones);
  demos.push(demo);
  return { demo, sesion: await sesionDeMision(demo) };
}

test.describe('con la demo correcta', () => {
  let demo;
  test.beforeAll(async () => { demo = await levantarDemo({ build: 'build-demo' }); demos.push(demo); });

  test('el cliente aprueba: los pasos guiados, la comprobación automática y el resultado «aprobada» con su cita', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    const popover = page.locator('.driver-popover');
    await expect(popover).toContainText('Paso 1 de 4');
    await expect(popover).toContainText('Tocá «Nuevo pedido» para empezar.');
    await ancla(page, 'btn-nuevo-pedido').click();
    await expect(popover).toContainText('Paso 2 de 4');
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await expect(popover).toContainText('Paso 3 de 4');
    await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
    await expect(popover).toContainText('Paso 4 de 4');
    await ancla(page, 'btn-enviar-pedido').click();

    // La comprobación se hizo sola; como cumple, la persona decide.
    await expect(panel(page)).toContainText('¿Es lo que esperabas?');
    await expect(panel(page)).toContainText('El pedido queda esperando la aprobación del encargado y no llega al depósito.');
    await expect(page.locator('[data-cvdd-ui="aprobar"]')).toBeVisible();
    await expect(page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]')).toBeVisible();
    expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();

    await page.locator('[data-cvdd-ui="cita"]').fill('  Todo bien, así lo hablamos.  ');
    await page.locator('[data-cvdd-ui="aprobar"]').click();
    // Sin receptor en el enlace no se envía nada: la persona descarga el resultado.
    await expect(panel(page)).toContainText('Gracias');
    await expect(panel(page)).toContainText('Descargá el resultado y pasáselo a quien te preparó la prueba.');
    await expect(page.locator('[data-cvdd-ui="descargar"]')).toHaveText('Descargar resultado');

    const r = await resultadoDe(page);
    expect(r).toMatchObject({
      cvdd: 1, modo: 'mision', journey: 'J-01', resultado: 'aprobada', cita: 'Todo bien, así lo hablamos.',
      contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] }, build: 'build-demo', entorno: 'staging', errores: 0, friccion: [],
      persona: PERSONA, espacio: null,
    });
    expect(r.huella).toMatch(/^[0-9a-f]{16}$/);
    expect(r.fecha).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(r.comprobacion.map(({ ancla: a, tipo, ok }) => [a, tipo, ok])).toEqual([['estado-pedido', 'contiene', true], ['lista-deposito', 'no_contiene', true]]);
    expect(r.pasos.map((p) => p.ancla)).toEqual(['btn-nuevo-pedido', 'sel-comprador', 'sel-producto', 'btn-enviar-pedido']);
    expect(r.duracion_s).toBeGreaterThanOrEqual(0);
    expect(new Date(r.fin) >= new Date(r.inicio)).toBe(true);

    // Al terminar, el espacio efímero se descarta.
    expect((await fetch(`${demo.url}/api/tenants/${sesion.tenant}`)).status).toBe(200);
    expect((await sesion.descartar()).descartados).toBe(1);
    expect((await fetch(`${demo.url}/api/tenants/${sesion.tenant}`)).status).toBe(404);
  });

  test('el cliente dice «no es lo que quiero»: el resultado lleva su cita textual', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    await hacerLosPasos(page);
    await page.locator('[data-cvdd-ui="cita"]').fill('Está bien que frene, pero si supera el límite por menos de $5.000 quiero que pase igual.');
    await page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]').click();
    const r = await resultadoDe(page);
    expect(r.resultado).toBe('no_es_lo_que_quiero');
    expect(r.cita).toBe('Está bien que frene, pero si supera el límite por menos de $5.000 quiero que pase igual.');
    expect(r.comprobacion.every((c) => c.ok)).toBe(true);
    await sesion.descartar();
  });

  test('la cita es opcional: sin escribir nada queda en null', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    await hacerLosPasos(page);
    await page.locator('[data-cvdd-ui="aprobar"]').click();
    const r = await resultadoDe(page);
    expect([r.resultado, r.cita]).toEqual(['aprobada', null]);
    await sesion.descartar();
  });

  test('cerrar la guía antes del final no es un resultado: se avisa el abandono y no queda ningún panel', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    const abandono = page.evaluate(() => new Promise((ok) => window.addEventListener('cvdd:abandono', (e) => ok(e.detail), { once: true })));
    await ancla(page, 'btn-nuevo-pedido').click();
    await page.locator('.driver-popover-close-btn').click();
    const info = await abandono;
    expect(info).toMatchObject({ modo: 'mision', journey: 'J-01' });
    expect(info.pasos.map((p) => p.ancla)).toEqual(['btn-nuevo-pedido']);
    await expect(panel(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();
    await sesion.descartar();
  });

  test('antes del primer paso pregunta nombre, rol y organización: sin ellos no empieza, y quedan en el resultado como texto', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await expect(panel(page)).toContainText('Antes de empezar');
    await expect(page.locator('.driver-popover')).toHaveCount(0);
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('[data-cvdd-ui="persona-error"]')).toHaveText('Escribí tu nombre para empezar.');
    await page.locator('[data-cvdd-ui="persona-nombre"]').fill('  <b>Marta</b>   Gómez ');
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('[data-cvdd-ui="persona-error"]')).toHaveText('Escribí tu rol para empezar.');
    await page.locator('[data-cvdd-ui="persona-rol"]').fill('encargado');
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill('Distribuidora Norte');
    await expect(page.locator('.driver-popover')).toHaveCount(0);
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('.driver-popover')).toContainText('Paso 1 de 4');
    await hacerLosPasos(page);
    await page.locator('[data-cvdd-ui="aprobar"]').click();
    const r = await resultadoDe(page);
    expect(r.persona).toEqual({ nombre: '<b>Marta</b> Gómez', rol: 'encargado', organizacion: 'Distribuidora Norte' });
    await expect(page.locator('body b')).toHaveCount(0); // lo escrito es texto, nunca HTML
    await sesion.descartar();
  });

  test('el formulario de la persona rechaza «|» y «·» antes de enviar y dice cuál campo: la misión no empieza hasta corregirlo', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await page.locator('[data-cvdd-ui="persona-nombre"]').fill('Ana | Pérez');
    await page.locator('[data-cvdd-ui="persona-rol"]').fill('encargado');
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill('Distribuidora Norte');
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('[data-cvdd-ui="persona-error"]')).toHaveText('Tu nombre no puede tener «|» ni «·»: escribilo sin esos caracteres.');
    await page.locator('[data-cvdd-ui="persona-nombre"]').fill('Ana Pérez');
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill('Distribuidora · Norte');
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('[data-cvdd-ui="persona-error"]')).toHaveText('Tu organización no puede tener «|» ni «·»: escribilo sin esos caracteres.');
    await expect(page.locator('.driver-popover')).toHaveCount(0);
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill('Distribuidora Norte');
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await expect(page.locator('.driver-popover')).toContainText('Paso 1 de 4');
    await sesion.descartar();
  });

  test('«Descargar resultado» baja el mismo resultado como un archivo JSON, listo para `mision.mjs registrar`', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    await hacerLosPasos(page);
    await page.locator('[data-cvdd-ui="aprobar"]').click();
    const r = await resultadoDe(page);
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.locator('[data-cvdd-ui="descargar"]').click()]);
    expect(descarga.suggestedFilename()).toBe(`cvdd-resultado-J-01-${r.fecha.slice(0, 10)}.json`);
    const { readFileSync } = await import('node:fs');
    expect(JSON.parse(readFileSync(await descarga.path(), 'utf8'))).toEqual(r);
    await sesion.descartar();
  });

  test('«No es lo que quiero» sin escribir qué esperaba no avanza; con la cita sí', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(sesion.url);
    await presentarse(page);
    await hacerLosPasos(page);
    await page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]').click();
    await expect(page.locator('[data-cvdd-ui="cita-error"]')).toHaveText('Contanos con tus palabras qué esperabas: sin eso no podemos avisar qué cambiar.');
    expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();
    await page.locator('[data-cvdd-ui="cita"]').fill('Quiero que pase igual.');
    await page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]').click();
    const r = await resultadoDe(page);
    expect([r.resultado, r.cita]).toEqual(['no_es_lo_que_quiero', 'Quiero que pase igual.']);
    await sesion.descartar();
  });

  test('con `cvdd-modo=ayuda` el mismo build abre el tour (sin comprobar ni pedir decisión)', async ({ page }) => {
    const sesion = await sesionDeMision(demo);
    await page.goto(`${sesion.url}&cvdd-modo=ayuda`);
    await expect(page.locator('.driver-popover')).toContainText('Paso 1 de 4');
    await hacerLosPasos(page);
    await expect(page.locator('.driver-popover')).toContainText('Esto es lo que tenías que ver');
    await expect(page.locator('[data-cvdd-ui]')).toHaveCount(0);
    await sesion.descartar();
  });

  test('el build de validacion trae la API de misión y la de tour', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    expect(await page.evaluate(() => [window.cvdd.modo, window.cvdd.build, typeof window.cvdd.iniciarMision, typeof window.cvdd.iniciarTour])).toEqual(['validacion', 'build-demo', 'function', 'function']);
  });
});

test('con RN-02 rota la misión termina sola en «no cumple», sin pedirle nada a la persona', async ({ page }) => {
  const { demo, sesion } = await nuevaMision({ roto: true });
  await page.goto(sesion.url);
  await presentarse(page);
  await hacerLosPasos(page);
  // No aparece la pregunta: el resultado sale de la comprobación.
  await expect(panel(page)).toContainText('Encontramos una diferencia');
  await expect(page.locator('[data-cvdd-ui="aprobar"]')).toHaveCount(0);
  await expect(page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]')).toHaveCount(0);
  await expect(panel(page)).toContainText('Enviado al depósito');
  const r = await resultadoDe(page);
  expect(r.resultado).toBe('no_cumple');
  expect(r.cita).toBeNull();
  expect(r.comprobacion.map((c) => [c.ancla, c.tipo, c.ok])).toEqual([['estado-pedido', 'contiene', false], ['lista-deposito', 'no_contiene', false]]);
  expect(r.comprobacion[0].visto).toBe('Enviado al depósito');
  expect(r.comprobacion[1].visto).toContain('Almacén Sur');
  expect(r.contrato).toEqual({ version: 2, req: 'REQ-03', rn: ['RN-02'] });
  await page.locator('[data-cvdd-ui="cerrar"]').click();
  await expect(panel(page)).toHaveCount(0);
  await sesion.descartar();
  expect((await fetch(`${demo.url}/api/tenants/${sesion.tenant}`)).status).toBe(404);
});

test('un cambio que no es el valor del paso no avanza, se avisa y cuenta como error; al pasarse de los tolerados queda la fricción', async ({ page }) => {
  const { sesion } = await nuevaMision({
    mutar: (dir) => reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'comprador: { nombre: "Almacén Sur", credito_disponible: 50000 }', 'comprador: [{ nombre: "Almacén Sur", credito_disponible: 50000 }, { nombre: "Kiosco Centro", credito_disponible: 200000 }]'),
  });
  await page.goto(sesion.url);
  await presentarse(page);
  const popover = page.locator('.driver-popover');
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption('Kiosco Centro'); // error 1: tolerado
  await expect(popover).toContainText('Paso 2 de 4');
  await expect(popover).toContainText('Todavía no es lo que pide el paso. Elegí «Almacén Sur».');
  await ancla(page, 'sel-comprador').selectOption({ label: 'Elegí un comprador' }); // error 2: se pasa (J-01 tolera 1)
  await expect(popover).toContainText('Paso 2 de 4');
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur'); // el valor del paso: sigue
  await expect(popover).toContainText('Paso 3 de 4');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
  await page.locator('[data-cvdd-ui="aprobar"]').click();
  const r = await resultadoDe(page);
  expect(r.errores).toBe(2);
  expect(r.friccion).toEqual([{ tipo: 'errores', limite: 1, real: 2 }]);
  expect(r.resultado).toBe('aprobada');
  await sesion.descartar();
});

test('un límite de tiempo del journey que se pasa deja la fricción en el resultado, sin cortar la misión', async ({ page }) => {
  const { sesion } = await nuevaMision({
    mutar: (dir) => reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'tiempo_maximo_s: 90', 'tiempo_maximo_s: 1'),
  });
  await page.goto(sesion.url);
  await presentarse(page);
  const friccion = page.evaluate(() => new Promise((ok) => window.addEventListener('cvdd:friccion', (e) => ok(e.detail), { once: true })));
  await ancla(page, 'btn-nuevo-pedido').click();
  expect(await friccion).toEqual([{ tipo: 'tiempo', limite: 1, real: expect.any(Number) }]);
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
  await page.locator('[data-cvdd-ui="aprobar"]').click();
  const r = await resultadoDe(page);
  expect(r.resultado).toBe('aprobada');
  expect(r.friccion).toHaveLength(1);
  expect(r.friccion[0]).toMatchObject({ tipo: 'tiempo', limite: 1 });
  await sesion.descartar();
});

test('un journey solo de ayuda no se puede iniciar como misión, y un id que no existe tampoco', async ({ page }) => {
  const { demo, sesion } = await nuevaMision({
    mutar: (dir) => escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['ayuda'] })),
  });
  await page.goto(`${demo.url}/`);
  const probar = (id) => page.evaluate((j) => { try { window.cvdd.iniciarMision(j); return 'sin error'; } catch (e) { return e.message; } }, id);
  expect(await probar('J-02')).toBe('El journey J-02 no tiene modo «mision»: no se puede hacer como misión.');
  expect(await probar('J-99')).toBe('CVDD: no hay un journey «J-99» para este build.');
  await expect(panel(page)).toHaveCount(0);
  await sesion.descartar();
});

// Una misión lanzada desde la página (sin `?cvdd=`), para tener en la mano el objeto que devuelve iniciarMision.
async function lanzarEnPagina(page, sesion, opcionesJs, { presentar = true } = {}) {
  const url = new URL(sesion.url);
  url.searchParams.delete('cvdd');
  await page.goto(url.href);
  await page.evaluate((js) => {
    window.__fr = [];
    window.__err = null;
    // eslint-disable-next-line no-new-func
    const extra = new Function('window', `return (${js});`)(window);
    window.__m = window.cvdd.iniciarMision('J-01', { alFriccion: (i) => window.__fr.push(i), alError: (e) => { window.__err = e.message; }, ...extra });
    window.__fin = window.__m.terminada.then((r) => ({ valor: r }));
  }, opcionesJs);
  if (presentar) await presentarse(page);
}
// Lo que dice `terminada` en un tiempo razonable, o 'pendiente' si nunca se cumple.
const finDe = (page, ms = 2500) => Promise.race([page.evaluate(() => window.__fin), new Promise((ok) => setTimeout(() => ok('pendiente'), ms))]);

test('cancelar() con el panel de decisión abierto cumple `terminada` con null, quita el panel y no deja el reloj corriendo', async ({ page }) => {
  const { sesion } = await nuevaMision({
    mutar: (dir) => reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'tiempo_maximo_s: 90', 'tiempo_maximo_s: 2'),
  });
  await lanzarEnPagina(page, sesion, '{}');
  await hacerLosPasos(page);
  await expect(panel(page)).toContainText('¿Es lo que esperabas?');
  await page.evaluate(() => window.__m.cancelar());
  expect(await finDe(page)).toEqual({ valor: null });
  await expect(panel(page)).toHaveCount(0);
  await page.waitForTimeout(2300); // más que el límite de 2 s: el reloj ya no avisa nada
  expect(await page.evaluate(() => window.__fr)).toEqual([]);
  expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();
  await sesion.descartar();
});

test('si algo falla al cerrar la misión se quita el panel, se avisa con alError y `terminada` se cumple con null', async ({ page }) => {
  const { sesion } = await nuevaMision();
  await lanzarEnPagina(page, sesion, '{ alTerminar: () => { throw new Error("se rompió al guardar"); } }');
  await hacerLosPasos(page);
  await page.locator('[data-cvdd-ui="aprobar"]').click();
  expect(await finDe(page)).toEqual({ valor: null });
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__err)).toBe('se rompió al guardar');
  await sesion.descartar();
});

test('el límite de tiempo mide los pasos guiados: lo que la persona tarda en decidir no cuenta', async ({ page }) => {
  const { sesion } = await nuevaMision({
    mutar: (dir) => reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'tiempo_maximo_s: 90', 'tiempo_maximo_s: 2'),
  });
  await lanzarEnPagina(page, sesion, '{}');
  await hacerLosPasos(page);
  await expect(panel(page)).toContainText('¿Es lo que esperabas?');
  await page.waitForTimeout(2600); // decide con calma: más que el límite
  await page.locator('[data-cvdd-ui="aprobar"]').click();
  const r = (await finDe(page)).valor;
  expect(r.resultado).toBe('aprobada');
  expect(r.friccion).toEqual([]);
  expect(r.duracion_s).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => window.__fr)).toEqual([]);
  await sesion.descartar();
});

test('S10: si falla algo al empezar la guía (después de decir quién es la persona) se avisa con alError, se quita el panel y `terminada` se cumple con null', async ({ page }) => {
  const { sesion } = await nuevaMision();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  // El reloj de la misión se rompe justo al empezar: antes quedaba una página en blanco y `terminada` colgada.
  await lanzarEnPagina(page, sesion, '{ ahora: () => { throw new Error("reloj roto"); } }');
  expect(await finDe(page)).toEqual({ valor: null });
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.driver-popover')).toHaveCount(0);
  expect(await page.evaluate(() => window.__err)).toBe('reloj roto');
  expect(errores).toEqual([]);
  await sesion.descartar();
});

test('S10: cancelar() mientras se pregunta quién es la persona cumple `terminada` con null y quita el panel: la guía nunca empieza', async ({ page }) => {
  const { sesion } = await nuevaMision();
  await lanzarEnPagina(page, sesion, '{}', { presentar: false });
  await expect(page.locator('[data-cvdd-ui="persona"]')).toBeVisible();
  await page.evaluate(() => window.__m.cancelar());
  expect(await finDe(page)).toEqual({ valor: null });
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.driver-popover')).toHaveCount(0);
  expect(await page.evaluate(() => window.__err)).toBeNull();
  expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();
  await sesion.descartar();
});
