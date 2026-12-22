// v0.4 · La privacidad de la telemetría de la persona que usa la aplicación (docs/cvdd.md §10) en un navegador real, con un cliente de
// PostHog que es un Proxy y anota TODO lo que se le hace (leer una propiedad, preguntar si existe, listarlas, escribir):
//   · antes de consentir no se toca el cliente (ni para mirar si tiene `capture`), y lo que pasó antes no se manda al consentir;
//   · de todo el cliente solo se tocan `capture` y `has_opted_out_capturing`;
//   · cada evento lleva exactamente las propiedades de la sección 10;
//   · lo que escribe la persona (un paso de cambio, nombre, rol y organización de la misión, la cita de «No es lo que quiero») no sale en
//     ningún argumento de `capture`, ni se guarda en localStorage;
//   · un texto del contrato con HTML se muestra como texto, sin ejecutarse, en la tarjeta de la novedad y en la pantalla inicial del tour.
import { test, expect } from '@playwright/test';
import { levantarDemo, sesionDeMision } from './demo.mjs';
import { escribir, journeyYaml, limpiar, PERSONA, reemplazar } from './helpers.mjs';

const demos = [];
test.afterAll(async () => {
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

const TELEMETRIA = 'telemetria: { proveedor: posthog, consentimiento: requerido }\nsiembra:';
const CLAVE = 'CLAVE-ABC-987';
const HTML = '<img src=x onerror=__xss=1>';

// J-03: una nota escrita a mano en un paso `cambio`.
function agregarNota(dir) {
  const j3 = journeyYaml({ id: 'J-03', modos: ['ayuda'] })
    .replace('ancla: btn-nuevo-pedido\n    dice: "Tocá «Nuevo pedido»."\n    evento: click', 'ancla: txt-nota\n    dice: "Escribí una nota para el pedido."\n    evento: cambio\n    valor: "una nota"')
    .replace('req: REQ-03', 'req: REQ-01').replace('rn: [RN-02]', 'rn: [RN-01]').replace('  RN-02: {', '  RN-01: {')
    .replace('titulo: "Ver el estado de un pedido"', 'titulo: "Dejar una nota en el pedido"');
  escribir(dir, 'cvdd/journeys/vendedor/J-03.yaml', j3);
  reemplazar(dir, 'app/index.html', '    <section>\n      <h2>Estado del pedido</h2>', '    <label>Nota <input type="text" data-cvdd-id="txt-nota"></label>\n\n    <section>\n      <h2>Estado del pedido</h2>');
}

// Un cliente de PostHog que es un Proxy: anota en `window.__tocado` cada operación sobre él y en `window.__ph` cada `capture`.
const clienteEspia = () => {
  window.__tocado = [];
  window.__ph = [];
  const base = { has_opted_out_capturing: () => false, capture: (...args) => { window.__ph.push(args); } };
  const anotar = (operacion, clave) => { window.__tocado.push(`${operacion}:${String(clave)}`); };
  window.posthog = new Proxy(base, {
    get(objetivo, clave) { anotar('get', clave); return objetivo[clave]; },
    has(objetivo, clave) { anotar('has', clave); return clave in objetivo; },
    ownKeys(objetivo) { anotar('ownKeys', ''); return Reflect.ownKeys(objetivo); },
    getOwnPropertyDescriptor(objetivo, clave) { anotar('getOwnPropertyDescriptor', clave); return Reflect.getOwnPropertyDescriptor(objetivo, clave); },
    set(objetivo, clave, valor) { anotar('set', clave); objetivo[clave] = valor; return true; },
    defineProperty(objetivo, clave, descriptor) { anotar('defineProperty', clave); return Reflect.defineProperty(objetivo, clave, descriptor); },
    deleteProperty(objetivo, clave) { anotar('deleteProperty', clave); return Reflect.deleteProperty(objetivo, clave); },
  });
};
const tocado = (page) => page.evaluate(() => window.__tocado);
const capturas = (page) => page.evaluate(() => window.__ph);
const ancla = (page, id) => page.locator(`[data-cvdd-id="${id}"]`);
const popover = (page) => page.locator('.driver-popover');
const tarjeta = (page) => page.locator('[data-cvdd-ui="novedad"]');
const cerrarGuia = (page) => page.locator('.driver-popover-close-btn').click();

test.describe('ayuda en producción con telemetría posthog', () => {
  let demo;
  test.beforeAll(async () => {
    demo = await levantarDemo({
      modo: 'ayuda', modeVite: 'production',
      mutar: (dir) => {
        reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA);
        agregarNota(dir);
        // Un texto con HTML: el que escribe el equipo para la novedad de J-01 y el título de J-02 (que va en la plantilla): tienen que verse como texto.
        reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', `novedades:\n  2: "Ahora pasa ${HTML} esto."\ndatos_origen: propuesto-por-agente`);
        escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['ayuda'] }).replace('titulo: "Ver el estado de un pedido"', `titulo: "Ver ${HTML} el estado"`));
      },
    });
    demos.push(demo);
  });

  test('antes de consentir no se lee NINGUNA propiedad del cliente; al consentir no se manda lo que pasó antes; después solo se tocan capture y has_opted_out_capturing', async ({ page }) => {
    await page.addInitScript(clienteEspia);
    await page.goto(`${demo.url}/`);
    // Todo lo que la persona puede hacer sin consentimiento: la novedad (ver, empezar, recorrer, cerrar), la ayuda de una pantalla y un paso escrito.
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await popover(page).getByRole('button', { name: 'Empezar' }).click();
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await cerrarGuia(page);
    await page.evaluate(() => { window.cvdd.ayuda('J-03'); });
    await ancla(page, 'txt-nota').fill(CLAVE);
    await ancla(page, 'txt-nota').dispatchEvent('change');
    await popover(page).getByRole('button', { name: 'Listo' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await cerrarGuia(page);
    expect(await tocado(page), 'sin consentimiento no se toca el cliente').toEqual([]);
    expect(await capturas(page)).toEqual([]);

    // Consentir no manda nada de lo anterior, ni toca el cliente hasta que haya algo nuevo que enviar.
    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(true);
    await page.waitForTimeout(400);
    expect(await tocado(page), 'consentir no toca el cliente').toEqual([]);
    expect(await capturas(page), 'consentir no reenvía lo anterior').toEqual([]);

    // Lo que pasa después sí sale, y solo con esas dos funciones.
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    await cerrarGuia(page);
    expect((await capturas(page)).map(([evento]) => evento)).toEqual(['cvdd_journey_iniciado', 'cvdd_paso_completado', 'cvdd_journey_abandonado']);
    const miembros = [...new Set((await tocado(page)).map((t) => t.replace(/^get:/, '')))].sort();
    expect(miembros).toEqual(['capture', 'has_opted_out_capturing']);
    expect((await tocado(page)).every((t) => t.startsWith('get:')), 'solo se lee: nada se escribe, borra ni enumera').toBe(true);

    // Retirar el consentimiento vuelve a dejar el cliente en paz.
    const antes = (await tocado(page)).length;
    await page.evaluate(() => window.cvdd.retirarConsentimiento());
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    expect((await tocado(page)).length).toBe(antes);
  });

  test('cada evento lleva exactamente las propiedades de la sección 10 (ni una más)', async ({ page }) => {
    await page.addInitScript(clienteEspia);
    await page.goto(`${demo.url}/`);
    await page.evaluate(() => window.cvdd.consentir());
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await cerrarGuia(page);
    const c = await capturas(page);
    expect(c.map(([evento]) => evento)).toEqual(['cvdd_journey_iniciado', 'cvdd_paso_completado', 'cvdd_paso_completado', 'cvdd_journey_abandonado']);
    const claves = c.map(([, props]) => Object.keys(props).sort());
    expect(claves).toEqual([
      ['journey', 'modo'],
      ['ancla', 'journey', 'modo', 'ms', 'paso'],
      ['ancla', 'journey', 'modo', 'ms', 'paso'],
      ['ancla', 'journey', 'modo', 'paso'],
    ]);
    for (const llamada of c) expect(llamada).toHaveLength(2);
    // Los valores son de los tipos de la lista cerrada: nada de texto libre.
    for (const [, props] of c) {
      expect(props.journey).toMatch(/^J-\d{2,}$/);
      expect(['ayuda', 'novedad', 'mision']).toContain(props.modo);
      if ('paso' in props) expect(Number.isInteger(props.paso)).toBe(true);
      if ('ancla' in props) expect(props.ancla).toMatch(/^[A-Za-z0-9_.:-]{1,80}$/);
      if ('ms' in props) expect(Number.isInteger(props.ms) && props.ms >= 0).toBe(true);
    }
  });

  test('lo que se escribe en un paso de cambio no sale en ningún argumento de capture ni se guarda en localStorage', async ({ page }) => {
    await page.addInitScript(clienteEspia);
    await page.goto(`${demo.url}/`);
    await page.evaluate(() => window.cvdd.consentir());
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-03'); });
    await ancla(page, 'txt-nota').fill(CLAVE);
    await ancla(page, 'txt-nota').dispatchEvent('change');
    await popover(page).getByRole('button', { name: 'Listo' }).click();
    const c = await capturas(page);
    expect(c.map(([evento]) => evento)).toEqual(['cvdd_journey_iniciado', 'cvdd_paso_completado']);
    expect(JSON.stringify(c)).not.toContain(CLAVE);
    expect(JSON.stringify(c)).not.toContain('una nota');
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(CLAVE);
  });

  test('un texto con HTML (el del equipo, o el título del journey en la plantilla) se ve como texto en la tarjeta de la novedad y en la pantalla inicial del tour, y no se ejecuta', async ({ page }) => {
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toContainText(`Ahora pasa ${HTML} esto.`);
    await expect(tarjeta(page).locator('img')).toHaveCount(0);
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(popover(page)).toContainText(`Ahora pasa ${HTML} esto.`);
    await expect(popover(page).locator('img')).toHaveCount(0);
    await cerrarGuia(page);
    await page.reload();
    await expect(tarjeta(page)).toContainText(`Cambió cómo funciona: «Ver ${HTML} el estado».`);
    await expect(tarjeta(page).locator('img')).toHaveCount(0);
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(popover(page)).toContainText(`«Ver ${HTML} el estado»`);
    await expect(popover(page).locator('img')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => typeof window.__xss)).toBe('undefined');
    expect(await page.evaluate(() => typeof globalThis.__xss)).toBe('undefined');
    expect(errores).toEqual([]);
  });
});

test.describe('misión con telemetría', () => {
  test('el resultado sale con exactamente journey, modo, resultado y duración; ni la persona, ni la cita de «No es lo que quiero» ni lo que se vio salen', async ({ page }) => {
    const demo = await levantarDemo({ build: 'build-demo', mutar: (dir) => reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA) });
    demos.push(demo);
    const sesion = await sesionDeMision(demo);
    const persona = { nombre: `${PERSONA.nombre} ${CLAVE}`, rol: `Gerente ${CLAVE}`, organizacion: `Norte ${CLAVE}` };
    await page.addInitScript(clienteEspia);
    await page.goto(sesion.url);
    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(true);
    await page.locator('[data-cvdd-ui="persona-nombre"]').fill(persona.nombre);
    await page.locator('[data-cvdd-ui="persona-rol"]').fill(persona.rol);
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill(persona.organizacion);
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
    await ancla(page, 'btn-enviar-pedido').click();
    const cita = `Quiero otra cosa, mi clave es ${CLAVE}`;
    await page.locator('[data-cvdd-ui="cita"]').fill(cita);
    await page.locator('[data-cvdd-ui="no-es-lo-que-quiero"]').click();
    await expect(page.locator('[data-cvdd-ui="panel"]')).toContainText('Gracias');
    const c = await capturas(page);
    expect(c.map(([evento]) => evento)).toEqual(['cvdd_journey_iniciado', ...Array(4).fill('cvdd_paso_completado'), 'cvdd_mision_resultado']);
    expect(c.map(([, props]) => Object.keys(props).sort())).toEqual([
      ['journey', 'modo'],
      ...Array(4).fill(['ancla', 'journey', 'modo', 'ms', 'paso']),
      ['duracion_s', 'journey', 'modo', 'resultado'],
    ]);
    expect(c.at(-1)[1]).toMatchObject({ journey: 'J-01', modo: 'mision', resultado: 'no_es_lo_que_quiero' });
    const todo = JSON.stringify(c) + (await tocado(page)).join(' ');
    for (const prohibido of [CLAVE, 'Gerente', 'Quiero otra cosa', 'Marta', 'Distribuidora Norte', 'Esperando aprobación', sesion.tenant]) expect(todo).not.toContain(prohibido);
    expect([...new Set((await tocado(page)).map((t) => t.replace(/^get:/, '')))].sort()).toEqual(['capture', 'has_opted_out_capturing']);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(CLAVE);
  });
});
