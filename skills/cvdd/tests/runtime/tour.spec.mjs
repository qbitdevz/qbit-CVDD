// Tour de ayuda en un navegador real (docs/cvdd.md §7, modo `ayuda`): la demo compilada con CVDD_MODO=ayuda para
// producción (mode «production»), guiada por J-01 sin comprobar nada ni dejar evidencia.
import { test, expect } from '@playwright/test';
import { levantarDemo } from './demo.mjs';
import { escribir, jsEmitido, journeyYaml, limpiar } from './helpers.mjs';

let demo;
test.beforeAll(async () => {
  demo = await levantarDemo({
    modo: 'ayuda',
    modeVite: 'production',
    mutar: (dir) => {
      // J-02: un paso `visible`; J-03: un texto con HTML que no se tiene que interpretar.
      escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['ayuda'] }).replace('ancla: btn-nuevo-pedido', 'ancla: estado-pedido').replace('evento: click', 'evento: visible'));
      escribir(dir, 'cvdd/journeys/vendedor/J-03.yaml', journeyYaml({ id: 'J-03', modos: ['ayuda'] }).replace('"Tocá «Nuevo pedido»."', '"<b id=inyectado>Tocá</b> <img src=x onerror=window.__inyeccion=1>"'));
    },
  });
});
test.afterAll(async () => { await demo.cerrar(); limpiar(); });

const ancla = (page, id) => page.locator(`[data-cvdd-id="${id}"]`);

test('ayuda: el tour de J-01 resalta cada ancla con el texto del journey y avanza con el evento de cada paso', async ({ page }) => {
  await page.goto(`${demo.url}/?cvdd=J-01`);
  const popover = page.locator('.driver-popover');

  await expect(popover).toContainText('Paso 1 de 4');
  await expect(popover).toContainText('Tocá «Nuevo pedido» para empezar.');
  await ancla(page, 'btn-nuevo-pedido').click();

  await expect(popover).toContainText('Paso 2 de 4');
  await expect(popover).toContainText('Elegí Almacén Sur. Le quedan $50.000 de crédito.');
  await expect(popover).toContainText('Elegí «Almacén Sur» para seguir.');
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur');

  await expect(popover).toContainText('Paso 3 de 4');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');

  await expect(popover).toContainText('Paso 4 de 4');
  await expect(popover).toContainText('Enviá el pedido.');
  await ancla(page, 'btn-enviar-pedido').click();

  // Al final solo muestra lo que tenía que verse: sin comprobar nada y sin pedir ninguna decisión.
  await expect(popover).toContainText('Esto es lo que tenías que ver');
  await expect(popover).toContainText('El pedido queda esperando la aprobación del encargado y no llega al depósito.');
  await expect(page.locator('[data-cvdd-ui]')).toHaveCount(0);
  await popover.getByRole('button', { name: 'Listo' }).click();
  await expect(popover).toHaveCount(0);
  // La app hizo lo suyo: el tour no la tocó.
  await expect(ancla(page, 'estado-pedido')).toContainText('Esperando aprobación del encargado');
  expect(await page.evaluate(() => window.cvdd.ultimoResultado)).toBeNull();
});

test('ayuda: el cambio de un paso con valor avanza con cualquier opción (el valor es solo una ayuda)', async ({ page }) => {
  await page.goto(`${demo.url}/?cvdd=J-01`);
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption('Kiosco Centro');
  await expect(page.locator('.driver-popover')).toContainText('Paso 3 de 4');
});

test('ayuda: el build de ayuda no trae la misión ni las comprobaciones, y la API solo lista id, título y modos', async ({ page }) => {
  await page.goto(`${demo.url}/`);
  const api = await page.evaluate(() => ({
    modo: window.cvdd.modo, build: window.cvdd.build, mision: typeof window.cvdd.iniciarMision, tour: typeof window.cvdd.iniciarTour,
    journeys: window.cvdd.journeys,
  }));
  expect(api.modo).toBe('ayuda');
  expect(api.build).toBeNull();
  expect(api.mision).toBe('undefined');
  expect(api.tour).toBe('function');
  expect(api.journeys.map((j) => Object.keys(j).sort())).toEqual([['id', 'modos', 'titulo'], ['id', 'modos', 'titulo'], ['id', 'modos', 'titulo']]);
  // Sin `?cvdd=` no hay ninguna guía.
  await expect(page.locator('.driver-popover')).toHaveCount(0);
  const js = jsEmitido(demo.salida);
  expect(js).toContain('driver-popover');
  expect(js).not.toContain('No es lo que quiero');
  expect(js).not.toContain('comprobacion');
});

test('ayuda: un paso `visible` avanza con el botón «Siguiente»', async ({ page }) => {
  await page.goto(`${demo.url}/?cvdd=J-02`);
  const popover = page.locator('.driver-popover');
  await expect(popover).toContainText('Paso 1 de 1');
  await popover.getByRole('button', { name: 'Siguiente' }).click();
  await expect(popover).toContainText('Esto es lo que tenías que ver');
  await expect(popover).toContainText('Se abre el formulario.');
});

test('ayuda: el texto del journey se muestra tal cual, sin interpretarlo como HTML', async ({ page }) => {
  await page.goto(`${demo.url}/?cvdd=J-03`);
  const popover = page.locator('.driver-popover');
  await expect(popover).toContainText('<b id=inyectado>Tocá</b> <img src=x onerror=window.__inyeccion=1>');
  await expect(popover.locator('#inyectado')).toHaveCount(0);
  await expect(popover.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__inyeccion)).toBeUndefined();
});

test('ayuda: cerrar la guía antes del final avisa el abandono y no deja nada en pantalla', async ({ page }) => {
  await page.goto(`${demo.url}/`);
  const abandono = await page.evaluate(async () => {
    const guia = window.cvdd.iniciarTour('J-01');
    document.querySelector('.driver-popover-close-btn').click();
    return guia.terminado;
  });
  expect(abandono.completo).toBe(false);
  expect(abandono.modo).toBe('ayuda');
  expect(abandono.journey).toBe('J-01');
  await expect(page.locator('.driver-popover')).toHaveCount(0);
});

test('ayuda: lanzada desde la API, la guía entrega al final qué pasos hizo y cuánto tardó cada uno', async ({ page }) => {
  await page.goto(`${demo.url}/`);
  await page.evaluate(() => { window.__fin = window.cvdd.iniciarTour('J-01', { alTerminar: (r) => { window.__r = r; } }); });
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
  await page.locator('.driver-popover').getByRole('button', { name: 'Listo' }).click();
  const r = await page.evaluate(() => window.__fin.terminado);
  expect(r.completo).toBe(true);
  expect(r.pasos.map((p) => [p.ancla, p.evento])).toEqual([
    ['btn-nuevo-pedido', 'click'], ['sel-comprador', 'cambio'], ['sel-producto', 'cambio'], ['btn-enviar-pedido', 'click'],
  ]);
  expect(r.pasos.every((p) => typeof p.ms === 'number' && p.ms >= 0)).toBe(true);
  expect(await page.evaluate(() => window.__r.journey)).toBe('J-01');
});
