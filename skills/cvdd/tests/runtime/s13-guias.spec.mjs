// S14 · D1: `cvdd.ofrecerNovedad()` a mano nunca abre una tarjeta de novedad encima de una guía que corre (el tour de la dirección o el de
// `ayuda(id)`). Cuando la guía se cierra, vuelve a funcionar.
import { test, expect } from '@playwright/test';
import { levantarDemo } from './demo.mjs';
import { escribir, journeyYaml, limpiar } from './helpers.mjs';

const demos = [];
test.afterAll(async () => {
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

const tarjeta = (p) => p.locator('[data-cvdd-ui="novedad"]');
const popover = (p) => p.locator('.driver-popover');

let demo;
test.beforeAll(async () => {
  demo = await levantarDemo({
    modo: 'ayuda', modeVite: 'production', mutar: (dir) => {
      escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['ayuda'] }));
    },
  });
  demos.push(demo);
});

test('S13 · ofrecerNovedad() a mano no abre tarjeta mientras corre el tour de la dirección', async ({ page }) => {
  await page.goto(`${demo.url}/?cvdd=J-01&cvdd-modo=ayuda`);
  await expect(popover(page)).toContainText('Paso 1 de');
  await page.evaluate(() => window.cvdd.ofrecerNovedad());
  await page.waitForTimeout(200);
  await expect(tarjeta(page)).toHaveCount(0);
});

test('S13 · ofrecerNovedad() a mano no abre tarjeta mientras corre un tour de ayuda(id)', async ({ page }) => {
  await page.goto(`${demo.url}/`);
  await page.evaluate(() => document.querySelector('[data-cvdd-ui="novedad"]')?.remove());
  await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
  await expect(popover(page)).toContainText('Paso 1 de');
  await page.evaluate(() => window.cvdd.ofrecerNovedad());
  await page.waitForTimeout(200);
  await expect(tarjeta(page)).toHaveCount(0);
});

test('S13 · cuando la guía se cierra, ofrecerNovedad() a mano vuelve a ofrecer la que toca', async ({ page }) => {
  await page.goto(`${demo.url}/`);
  await page.evaluate(() => document.querySelector('[data-cvdd-ui="novedad"]')?.remove());
  await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
  await expect(popover(page)).toContainText('Paso 1 de');
  await page.evaluate(() => window.cvdd.ofrecerNovedad());
  await expect(tarjeta(page)).toHaveCount(0);
  await page.locator('.driver-popover-close-btn').click();
  await expect(popover(page)).toHaveCount(0);
  await page.evaluate(() => { window.cvdd.ofrecerNovedad(); });
  await expect(tarjeta(page)).toHaveCount(1);
});
