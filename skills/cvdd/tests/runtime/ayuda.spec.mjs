// v0.4 en un navegador real: la ayuda de una pantalla (`window.cvdd.ayuda`), los tours de novedades (una vez por persona y versión) y los
// eventos de telemetría (solo con consentimiento, nunca con lo que la persona escribe) sobre la demo de Distribuidora Norte compilada con
// CVDD_MODO=ayuda para producción. El cliente de PostHog es un doble que anota cada llamada: CVDD no trae PostHog.
import { test, expect } from '@playwright/test';
import { origenDe } from '../../scripts/lib/novedades.mjs';
import { levantarDemo, sesionDeMision } from './demo.mjs';
import { escribir, journeyYaml, limpiar, PERSONA, reemplazar } from './helpers.mjs';

const demos = [];
test.afterAll(async () => {
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

const TELEMETRIA = 'telemetria: { proveedor: posthog, consentimiento: requerido }\nsiembra:';
const SECRETO = 'SECRETO-123';
const ORIGEN = origenDe('bcdd/contrato.md');
// La tarjeta de una novedad sin texto del equipo: la plantilla fija con el título del journey (runtime/textos.mjs).
const TARJETA_J01 = 'Cambió cómo funciona: «Un pedido que supera el crédito espera al encargado». ¿Querés ver el recorrido?';
const TARJETA_J02 = 'Cambió cómo funciona: «Ver el estado de un pedido». ¿Querés ver el recorrido?';

// J-02 (misma regla que J-01: también recibe la novedad) y J-03 (una nota escrita a mano en un paso `cambio`; cita otra regla y otro
// requisito, así que no recibe ninguna novedad).
function agregarJourneys(dir) {
  escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['ayuda'] }));
  const j3 = journeyYaml({ id: 'J-03', modos: ['ayuda'] })
    .replace('ancla: btn-nuevo-pedido\n    dice: "Tocá «Nuevo pedido»."\n    evento: click', 'ancla: txt-nota\n    dice: "Escribí una nota para el pedido."\n    evento: cambio\n    valor: "una nota"')
    .replace('req: REQ-03', 'req: REQ-01').replace('rn: [RN-02]', 'rn: [RN-01]').replace('  RN-02: {', '  RN-01: {')
    .replace('titulo: "Ver el estado de un pedido"', 'titulo: "Dejar una nota en el pedido"');
  escribir(dir, 'cvdd/journeys/vendedor/J-03.yaml', j3);
  reemplazar(dir, 'app/index.html', '    <section>\n      <h2>Estado del pedido</h2>', '    <label>Nota <input type="text" data-cvdd-id="txt-nota"></label>\n\n    <section>\n      <h2>Estado del pedido</h2>');
}

// Un cliente de PostHog falso en la página: anota cada llamada, de cualquier método, en `window.__ph`.
const posthogFalso = () => {
  window.__ph = [];
  window.posthog = new Proxy({ has_opted_out_capturing: () => false }, {
    get(base, nombre) {
      if (nombre in base) return base[nombre];
      if (typeof nombre === 'symbol') return undefined;
      return (...args) => { window.__ph.push([nombre, ...args]); };
    },
  });
};
const llamadas = (page) => page.evaluate(() => window.__ph ?? []);
const capturas = async (page) => (await llamadas(page)).filter(([m]) => m === 'capture').map(([, evento, props]) => ({ evento, props }));

const ancla = (page, id) => page.locator(`[data-cvdd-id="${id}"]`);
const popover = (page) => page.locator('.driver-popover');
const tarjeta = (page) => page.locator('[data-cvdd-ui="novedad"]');

async function hacerJ01(page) {
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
  await popover(page).getByRole('button', { name: 'Listo' }).click();
}

test.describe('ayuda en producción con telemetría posthog', () => {
  let demo;
  test.beforeAll(async () => {
    demo = await levantarDemo({
      modo: 'ayuda', modeVite: 'production',
      mutar: (dir) => { reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA); agregarJourneys(dir); },
    });
    demos.push(demo);
  });

  test('cvdd.ayuda(id) lanza el tour de esa pantalla; al completarlo se recuerda en localStorage y primeraVez no lo repite', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    expect(await page.evaluate(() => window.cvdd.yaVisto('J-01'))).toBe(false);
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await expect(popover(page)).toContainText('Paso 1 de 4');
    await hacerJ01(page);
    expect(await page.evaluate(() => window.cvdd.yaVisto('J-01'))).toBe(true);
    const guardado = await page.evaluate(() => JSON.parse(localStorage.getItem('cvdd:v1:anonimo:tours')));
    expect(Object.keys(guardado)).toEqual(['J-01']);
    expect(guardado['J-01']).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // En otra página (misma persona, mismo navegador) no se vuelve a ofrecer con primeraVez, pero ayuda(id) a secas sigue andando.
    await page.reload();
    expect(await page.evaluate(() => window.cvdd.ayuda('J-01', { primeraVez: true }))).toBeNull();
    await expect(popover(page)).toHaveCount(0);
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await expect(popover(page)).toContainText('Paso 1 de 4');
  });

  test('cvdd.ayuda() sin id: con varios recorridos en la pantalla abre un menú que dice cuáles ya se hicieron, y el elegido empieza', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify({ 'J-02': '2026-12-01T10:00:00.000Z' })));
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda(); });
    const menu = page.locator('[data-cvdd-ui="ayuda-menu"]');
    await expect(menu).toContainText('¿Con qué necesitás ayuda en esta pantalla?');
    await expect(menu.locator('button')).toHaveText([
      'Un pedido que supera el crédito espera al encargado', 'Ver el estado de un pedido (ya la viste)', 'Dejar una nota en el pedido', 'Cerrar',
    ]);
    await menu.getByRole('button', { name: 'Un pedido que supera el crédito espera al encargado' }).click();
    await expect(menu).toHaveCount(0);
    await expect(popover(page)).toContainText('Paso 1 de 4');
  });

  test('cada usuario tiene lo suyo: cvdd.usuario(id) separa lo que se recuerda', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.usuario('ana'); window.cvdd.ayuda('J-01'); });
    await hacerJ01(page);
    const vistos = await page.evaluate(() => {
      const ana = window.cvdd.yaVisto('J-01');
      window.cvdd.usuario('beto');
      const beto = window.cvdd.yaVisto('J-01');
      window.cvdd.usuario('ana');
      return [ana, beto, window.cvdd.yaVisto('J-01')];
    });
    expect(vistos).toEqual([true, false, true]);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cvdd:')).sort())).toEqual(['cvdd:v1:ana:tours', 'cvdd:v1:anonimo:novedades']);
  });

  test('novedad: se ofrece al cargar la pantalla con la plantilla fija y el título del journey (nada del contrato), el tour empieza por la novedad y no vuelve a salir para esa versión', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toContainText(TARJETA_J01);
    // Solo la plantilla: ni una palabra de los Cambios del contrato ni un ID.
    expect(await tarjeta(page).innerText()).not.toMatch(/RN-|REQ-|aprobación obligatoria|el encargado recibe/);
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(tarjeta(page)).toHaveCount(0);
    await expect(popover(page)).toContainText('Novedad');
    await expect(popover(page)).toContainText('Cambió cómo funciona: «Un pedido que supera el crédito espera al encargado». Te mostramos el recorrido.');
    await popover(page).getByRole('button', { name: 'Empezar' }).click();
    await expect(popover(page)).toContainText('Paso 1 de 4');
    await hacerJ01(page);
    expect(await page.evaluate(() => window.cvdd.yaVisto('J-01'))).toBe(true);

    // Recargar: J-01 ya no ofrece su novedad; sigue la de J-02 (misma regla), que se descarta con «Ahora no», y después no hay más.
    await page.reload();
    await expect(tarjeta(page)).toContainText(TARJETA_J02);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await expect(tarjeta(page)).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
    // Lo que se guardó son números de versión por journey, no textos.
    const novedades = await page.evaluate(() => JSON.parse(localStorage.getItem('cvdd:v1:anonimo:novedades')));
    expect(Object.entries(novedades).map(([k, v]) => [k.split('|')[0], v])).toEqual([['J-01', 2], ['J-02', 2]]);
  });

  test('novedad: cerrar la pantalla inicial del tour no cuenta como abandonar el paso 1 (y sí se recuerda que la vio)', async ({ page }) => {
    await page.addInitScript(posthogFalso);
    await page.goto(`${demo.url}/`);
    await page.evaluate(() => window.cvdd.consentir());
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(popover(page)).toContainText('Novedad');
    await page.locator('.driver-popover-close-btn').click();
    expect((await capturas(page)).map((c) => c.evento)).toEqual(['cvdd_journey_iniciado']);
    expect((await capturas(page))[0].props).toEqual({ journey: 'J-01', modo: 'novedad' });
    // Ver la pantalla inicial de la novedad es haberla visto: queda anotada la versión (2) de ese journey y esa fuente.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cvdd:v1:anonimo:novedades')))).toEqual({ [`J-01|${ORIGEN}`]: 2 });
  });

  test('novedad: cerrar el tour de una novedad ya empezado SÍ es un abandono (en el paso que seguía), con el modo «novedad»', async ({ page }) => {
    await page.addInitScript(posthogFalso);
    await page.goto(`${demo.url}/`);
    await page.evaluate(() => window.cvdd.consentir());
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await popover(page).getByRole('button', { name: 'Empezar' }).click();
    await expect(popover(page)).toContainText('Paso 1 de 4');
    // Cerrar en el paso 1 sin tocar nada: se dejó el paso 1 (no es la pantalla inicial, que ya pasó).
    await page.locator('.driver-popover-close-btn').click();
    let c = await capturas(page);
    expect(c.map((x) => [x.evento, x.props.modo, x.props.paso])).toEqual([['cvdd_journey_iniciado', 'novedad', undefined], ['cvdd_journey_abandonado', 'novedad', 1]]);
    expect(c[1].props).toEqual({ journey: 'J-01', modo: 'novedad', paso: 1, ancla: 'btn-nuevo-pedido' });

    // Con un paso hecho, se dejó el siguiente.
    await page.evaluate(() => { window.cvdd.iniciarTour('J-01', { intro: { titulo: 'Novedad', texto: 'Algo cambió.', boton: 'Empezar' } }); });
    await popover(page).getByRole('button', { name: 'Empezar' }).click();
    await ancla(page, 'btn-nuevo-pedido').click();
    await expect(popover(page)).toContainText('Paso 2 de 4');
    await page.locator('.driver-popover-close-btn').click();
    c = await capturas(page);
    expect(c.at(-1).props).toMatchObject({ modo: 'ayuda', paso: 2, ancla: 'sel-comprador' });
    expect(c.at(-1).evento).toBe('cvdd_journey_abandonado');
  });

  test('«Consentimiento previo»: hasta cvdd.consentir() no se envía nada (ni se consulta al cliente); después salen los eventos del recorrido', async ({ page }) => {
    await page.addInitScript(posthogFalso);
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await page.locator('.driver-popover-close-btn').click();
    expect(await llamadas(page)).toEqual([]);

    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(true);
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Kiosco Centro');
    await page.locator('.driver-popover-close-btn').click();
    const c = await capturas(page);
    expect(c.map((x) => x.evento)).toEqual(['cvdd_journey_iniciado', 'cvdd_paso_completado', 'cvdd_paso_completado', 'cvdd_journey_abandonado']);
    expect(c[0].props).toEqual({ journey: 'J-01', modo: 'ayuda' });
    expect(c[1].props).toMatchObject({ journey: 'J-01', modo: 'ayuda', paso: 1, ancla: 'btn-nuevo-pedido' });
    expect(c[2].props).toMatchObject({ journey: 'J-01', modo: 'ayuda', paso: 2, ancla: 'sel-comprador' });
    for (const { props } of c.slice(1, 3)) expect(Number.isInteger(props.ms) && props.ms >= 0).toBe(true);
    expect(c[3].props).toEqual({ journey: 'J-01', modo: 'ayuda', paso: 3, ancla: 'sel-producto' });
    // Solo `capture`: ni identify, ni grabación de sesión, ni opt-in.
    expect([...new Set((await llamadas(page)).map(([m]) => m))]).toEqual(['capture']);

    // Retirar el consentimiento corta el envío.
    await page.evaluate(() => window.cvdd.retirarConsentimiento());
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    expect((await capturas(page)).length).toBe(4);
  });

  test('«Nunca se envían valores tipeados»: lo que se escribe en un paso de cambio no sale en ninguna propiedad, ni se guarda en localStorage', async ({ page }) => {
    await page.addInitScript(posthogFalso);
    await page.goto(`${demo.url}/`);
    await page.evaluate(() => window.cvdd.consentir());
    await page.evaluate(() => { window.cvdd.ayuda('J-03'); });
    await expect(popover(page)).toContainText('Escribí una nota para el pedido.');
    await ancla(page, 'txt-nota').fill(SECRETO);
    await ancla(page, 'txt-nota').dispatchEvent('change');
    await expect(popover(page)).toContainText('Esto es lo que tenías que ver');
    await popover(page).getByRole('button', { name: 'Listo' }).click();
    const c = await capturas(page);
    expect(c.map((x) => x.evento)).toEqual(['cvdd_journey_iniciado', 'cvdd_paso_completado']);
    expect(c[1].props).toMatchObject({ journey: 'J-03', paso: 1, ancla: 'txt-nota' });
    expect(JSON.stringify(await llamadas(page))).not.toContain(SECRETO);
    expect(JSON.stringify(await llamadas(page))).not.toContain('una nota');
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(SECRETO);
    // Cada propiedad de cada evento es una de las permitidas.
    for (const { props } of c) expect(Object.keys(props).filter((k) => !['journey', 'modo', 'paso', 'ancla', 'ms'].includes(k))).toEqual([]);
  });

  test('sin el cliente de PostHog en la página, con consentimiento, la guía anda igual y no hay errores', async ({ page }) => {
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await page.goto(`${demo.url}/`);
    expect(await page.evaluate(() => typeof window.posthog)).toBe('undefined');
    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(true);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await hacerJ01(page);
    expect(await page.evaluate(() => window.cvdd.yaVisto('J-01'))).toBe(true);
    expect(errores).toEqual([]);
  });

  test('configurarTelemetria: la aplicación puede pasar su propio cliente y decidir el consentimiento con una función', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => {
      window.__otro = [];
      window.__ok = false;
      window.cvdd.configurarTelemetria({ cliente: { capture: (e, p) => window.__otro.push({ e, p }) }, consentimiento: () => window.__ok });
      window.cvdd.ayuda('J-01');
    });
    await ancla(page, 'btn-nuevo-pedido').click();
    expect(await page.evaluate(() => window.__otro)).toEqual([]);
    await page.evaluate(() => { window.__ok = true; });
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    expect((await page.evaluate(() => window.__otro)).map((x) => [x.e, x.p.paso])).toEqual([['cvdd_paso_completado', 2]]);
  });
});


// ── v0.4 endurecido (S12) ──────────────────────────────────────────────────────────────────────────────────────────────────────
test.describe('B1 · la novedad es de la persona que está, no de la que había antes de saber quién era', () => {
  let demo;
  test.beforeAll(async () => {
    demo = await levantarDemo({ modo: 'ayuda', modeVite: 'production', mutar: (dir) => { reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA); agregarJourneys(dir); } });
    demos.push(demo);
  });
  const vistas = (usuario, journeys = ['J-01', 'J-02']) => ({ usuario, mapa: Object.fromEntries(journeys.map((j) => [`${j}|${ORIGEN}`, 2])) });
  const sembrar = (page, { usuario, mapa }) => page.addInitScript(([u, m]) => localStorage.setItem(`cvdd:v1:${u}:novedades`, JSON.stringify(m)), [usuario, mapa]);

  test('quien ya vio la versión 2 no ve la tarjeta de la novedad en dos cargas seguidas aunque la aplicación diga quién es después de cargar', async ({ page }) => {
    await sembrar(page, vistas('u1'));
    for (const carga of [1, 2]) {
      await page.goto(`${demo.url}/`);
      await page.evaluate(() => window.cvdd.usuario('u1'));
      await expect(tarjeta(page), `carga ${carga}`).toHaveCount(0);
      await page.waitForTimeout(300);
      await expect(tarjeta(page), `carga ${carga}, después de un rato`).toHaveCount(0);
    }
  });

  test('quien no la vio la sigue viendo al decir quién es (la tarjeta no se repite ni se pierde), y al responder queda anotada para ESA persona, no para «anonimo»', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toHaveCount(1);
    await page.evaluate(() => window.cvdd.usuario('u2'));
    await expect(tarjeta(page)).toHaveCount(1);
    await expect(tarjeta(page)).toContainText(TARJETA_J01);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cvdd:')).sort())).toEqual(['cvdd:v1:u2:novedades']);
    // Otra carga: u2 ya vio J-01; lo que sigue es la novedad de J-02, y después nada.
    await page.reload();
    await page.evaluate(() => window.cvdd.usuario('u2'));
    await expect(tarjeta(page)).toContainText(TARJETA_J02);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.reload();
    await page.evaluate(() => window.cvdd.usuario('u2'));
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
  });

  test('si la tarjeta se mostró para una persona y luego la aplicación dice que es otra que ya la vio, se retira; si el aviso ya era otro, se cambia por el de la nueva', async ({ page }) => {
    await sembrar(page, vistas('u3', ['J-01']));
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toContainText(TARJETA_J01);
    await page.evaluate(() => window.cvdd.usuario('u3'));
    // u3 ya vio J-01: le toca la novedad de J-02, no la de J-01.
    await expect(tarjeta(page)).toHaveCount(1);
    await expect(tarjeta(page)).toContainText('«Ver el estado de un pedido»');
    await expect(tarjeta(page)).not.toContainText('«Un pedido que supera el crédito espera al encargado»');
  });

  test('una novedad cuyo tour ya empezó no se interrumpe porque la aplicación diga quién es, y no se abre otra tarjeta encima (u4 todavía no vio nada: sin la guarda, le tocaría una)', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(popover(page)).toContainText('Novedad');
    await expect(tarjeta(page)).toHaveCount(0);
    await page.evaluate(() => window.cvdd.usuario('u4'));
    await expect(popover(page)).toContainText('Novedad');
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
    // Lo mismo con el tour ya empezado (después de «Empezar»): sigue sin haber tarjeta.
    await popover(page).getByRole('button', { name: 'Empezar' }).click();
    await expect(popover(page)).toContainText('Paso 1 de 4');
    await page.evaluate(() => window.cvdd.usuario('u5'));
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
    await expect(popover(page)).toContainText('Paso 1 de 4');
  });

  test('B1 · una sola página, varias personas seguidas (anónimo → u1 → u5 → u6): la tarjeta es la de quien está, y lo anotado queda solo para quien la respondió, sin escribir nada bajo «anonimo»', async ({ page }) => {
    const u1 = { [`J-01|${ORIGEN}`]: 2, [`J-02|${ORIGEN}`]: 2 };
    const u5 = { [`J-01|${ORIGEN}`]: 2 };
    await page.addInitScript(([a, b]) => {
      if (localStorage.getItem('cvdd:v1:u1:novedades')) return; // solo la primera carga
      localStorage.setItem('cvdd:v1:u1:novedades', JSON.stringify(a));
      localStorage.setItem('cvdd:v1:u5:novedades', JSON.stringify(b));
    }, [u1, u5]);
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toContainText(TARJETA_J01); // todavía no se sabe quién es
    await page.evaluate(() => window.cvdd.usuario('u1'));
    await expect(tarjeta(page)).toHaveCount(0); // u1 ya vio las dos
    await page.evaluate(() => window.cvdd.usuario('u5'));
    await expect(tarjeta(page)).toContainText(TARJETA_J02); // u5 vio J-01: le toca J-02
    await page.evaluate(() => window.cvdd.usuario('u6'));
    await expect(tarjeta(page)).toHaveCount(1);
    await expect(tarjeta(page)).toContainText(TARJETA_J01); // u6 no vio nada: la primera
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await expect(tarjeta(page)).toHaveCount(0);
    const guardado = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('cvdd:')).sort().map((k) => [k, JSON.parse(localStorage.getItem(k))])));
    expect(Object.keys(guardado)).toEqual(['cvdd:v1:u1:novedades', 'cvdd:v1:u5:novedades', 'cvdd:v1:u6:novedades']);
    expect(guardado['cvdd:v1:u1:novedades']).toEqual(u1);
    expect(guardado['cvdd:v1:u5:novedades']).toEqual(u5);
    expect(guardado['cvdd:v1:u6:novedades']).toEqual({ [`J-01|${ORIGEN}`]: 2 });
  });

  test('S13 · con la dirección ?cvdd=J-01&cvdd-modo=ayuda no se abre ninguna tarjeta de novedad mientras corre el tour: ni al cargar, ni si la aplicación dice quién es antes o después', async ({ page }) => {
    // `usuario()` ANTES de la oferta al cargar: se llama en el mismo instante en que el runtime deja `window.cvdd`.
    await page.addInitScript(() => {
      let api;
      Object.defineProperty(window, 'cvdd', { configurable: true, get: () => api, set: (v) => { api = v; v.usuario('u9'); } });
    });
    await page.goto(`${demo.url}/?cvdd=J-01&cvdd-modo=ayuda`);
    await expect(popover(page)).toContainText('Paso 1 de 4');
    await page.waitForTimeout(400);
    await expect(tarjeta(page)).toHaveCount(0);
    await page.evaluate(() => window.cvdd.usuario('u10'));
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
    await expect(popover(page)).toContainText('Paso 1 de 4');
    // Sin el modo explícito, en un build de ayuda, la dirección también lo abre como tour: lo mismo.
    await page.goto(`${demo.url}/?cvdd=J-02`);
    await expect(popover(page)).toContainText('Paso 1 de 1');
    await page.waitForTimeout(300);
    await expect(tarjeta(page)).toHaveCount(0);
  });

  test('S13 · lo que se pide a mano sigue andando: cvdd.ofrecerNovedad() después del tour de la dirección ofrece la que toca', async ({ page }) => {
    await page.goto(`${demo.url}/?cvdd=J-01&cvdd-modo=ayuda`);
    await expect(popover(page)).toContainText('Paso 1 de 4');
    await page.locator('.driver-popover-close-btn').click();
    await expect(tarjeta(page)).toHaveCount(0);
    await page.evaluate(() => { window.cvdd.ofrecerNovedad(); });
    await expect(tarjeta(page)).toContainText(TARJETA_J01);
  });
});

test.describe('S13 · el texto de la tarjeta que escribe el equipo (`novedades` del journey)', () => {
  let demo;
  const TEXTO_EQUIPO = 'Ahora un pedido que pasa el crédito espera al encargado.';
  test.beforeAll(async () => {
    demo = await levantarDemo({
      modo: 'ayuda', modeVite: 'production',
      mutar: (dir) => {
        agregarJourneys(dir);
        reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', `novedades:\n  2: "${TEXTO_EQUIPO}"\ndatos_origen: propuesto-por-agente`);
      },
    });
    demos.push(demo);
  });

  test('con texto del equipo para esa versión, la tarjeta y la pantalla inicial del tour lo muestran en lugar de la plantilla; el journey sin texto sigue con la plantilla', async ({ page }) => {
    await page.goto(`${demo.url}/`);
    await expect(tarjeta(page)).toContainText(TEXTO_EQUIPO);
    await expect(tarjeta(page)).not.toContainText('Cambió cómo funciona');
    await tarjeta(page).getByRole('button', { name: 'Ver cómo funciona' }).click();
    await expect(popover(page)).toContainText(TEXTO_EQUIPO);
    await popover(page).locator('.driver-popover-close-btn').click();
    await page.reload();
    await expect(tarjeta(page)).toContainText(TARJETA_J02);
  });
});

test.describe('A9 · la ayuda de una pantalla: un menú a la vez, y lo que se elige del menú corre aunque ya se haya hecho', () => {
  let demo;
  test.beforeAll(async () => {
    demo = await levantarDemo({ modo: 'ayuda', modeVite: 'production', mutar: (dir) => { reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA); agregarJourneys(dir); } });
    demos.push(demo);
  });
  const menu = (page) => page.locator('[data-cvdd-ui="ayuda-menu"]');
  const hechos = (page, ids) => page.addInitScript((lista) => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify(Object.fromEntries(lista.map((j) => [j, '2026-12-01T10:00:00.000Z'])))), ids);
  const sinNovedad = async (page) => { await page.goto(`${demo.url}/`); await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click(); };

  test('un tour ya completado elegido del menú corre igual (primeraVez solo filtra el ofrecimiento automático)', async ({ page }) => {
    await hechos(page, ['J-01', 'J-02', 'J-03']);
    await sinNovedad(page);
    await page.evaluate(() => { window.cvdd.ayuda(); });
    await expect(menu(page).locator('button')).toHaveText(['Un pedido que supera el crédito espera al encargado (ya la viste)', 'Ver el estado de un pedido (ya la viste)', 'Dejar una nota en el pedido (ya la viste)', 'Cerrar']);
    await menu(page).getByRole('button', { name: /Ver el estado de un pedido/ }).click();
    await expect(menu(page)).toHaveCount(0);
    await expect(popover(page)).toContainText('Paso 1 de 1');
  });

  test('ayuda(undefined, { primeraVez: true }) ofrece solo lo que la persona no completó: nada si lo hizo todo, el tour si falta uno, un menú si faltan varios', async ({ page }) => {
    await hechos(page, ['J-01', 'J-02', 'J-03']);
    await sinNovedad(page);
    expect(await page.evaluate(() => window.cvdd.ayuda(undefined, { primeraVez: true }))).toBeNull();
    await expect(menu(page)).toHaveCount(0);
    await expect(popover(page)).toHaveCount(0);

    // Falta uno solo: empieza ese, sin menú.
    await page.evaluate(() => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify({ 'J-01': 'x', 'J-02': 'x' })));
    await page.evaluate(() => { window.cvdd.ayuda(undefined, { primeraVez: true }); });
    await expect(menu(page)).toHaveCount(0);
    await expect(popover(page)).toContainText('Escribí una nota para el pedido.');
    await page.locator('.driver-popover-close-btn').click();

    // Faltan dos: el menú trae solo esos dos, y se puede elegir cualquiera.
    await page.evaluate(() => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify({ 'J-01': 'x' })));
    await page.evaluate(() => { window.cvdd.ayuda(undefined, { primeraVez: true }); });
    await expect(menu(page).locator('button')).toHaveText(['Ver el estado de un pedido', 'Dejar una nota en el pedido', 'Cerrar']);
    await menu(page).getByRole('button', { name: 'Ver el estado de un pedido' }).click();
    await expect(popover(page)).toContainText('Paso 1 de 1');
  });

  test('también se acepta ayuda({ primeraVez: true }) sin id (las opciones como primer argumento)', async ({ page }) => {
    await hechos(page, ['J-01', 'J-02', 'J-03']);
    await sinNovedad(page);
    expect(await page.evaluate(() => window.cvdd.ayuda({ primeraVez: true }))).toBeNull();
    await page.evaluate(() => localStorage.setItem('cvdd:v1:anonimo:tours', '{}'));
    await page.evaluate(() => { window.cvdd.ayuda({ primeraVez: true }); });
    await expect(menu(page)).toHaveCount(1);
  });

  test('S13 · una segunda llamada a ayuda() vuelve a dibujar el menú abierto con los items y el callback nuevos (no se queda con los de la primera), y si ya no hay nada que ofrecer lo cierra', async ({ page }) => {
    await hechos(page, ['J-01']);
    await sinNovedad(page);
    await page.evaluate(() => { window.cvdd.ayuda(); });
    await expect(menu(page).locator('button')).toHaveText(['Un pedido que supera el crédito espera al encargado (ya la viste)', 'Ver el estado de un pedido', 'Dejar una nota en el pedido', 'Cerrar']);
    // La segunda llamada ofrece solo lo que falta, y con otro callback: lo que se elija corre con ese.
    await page.evaluate(() => { window.__fin = []; window.cvdd.ayuda(undefined, { primeraVez: true, alTerminar: () => window.__fin.push('segundo') }); });
    await expect(menu(page)).toHaveCount(1);
    await expect(menu(page).locator('button')).toHaveText(['Ver el estado de un pedido', 'Dejar una nota en el pedido', 'Cerrar']);
    await menu(page).getByRole('button', { name: 'Ver el estado de un pedido' }).click();
    await expect(menu(page)).toHaveCount(0);
    await ancla(page, 'btn-nuevo-pedido').click();
    await popover(page).getByRole('button', { name: 'Listo' }).click();
    expect(await page.evaluate(() => window.__fin)).toEqual(['segundo']);
    // Con todo hecho, una segunda llamada con primeraVez no deja abierto un menú viejo.
    await page.evaluate(() => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify({ 'J-01': 'x', 'J-02': 'x' })));
    await page.evaluate(() => { window.cvdd.ayuda(); });
    await expect(menu(page)).toHaveCount(1);
    await page.evaluate(() => localStorage.setItem('cvdd:v1:anonimo:tours', JSON.stringify({ 'J-01': 'x', 'J-02': 'x', 'J-03': 'x' })));
    expect(await page.evaluate(() => window.cvdd.ayuda(undefined, { primeraVez: true }))).toBeNull();
    await expect(menu(page)).toHaveCount(0);
  });

  test('llamar dos veces a ayuda() no apila menús: queda uno', async ({ page }) => {
    await sinNovedad(page);
    await page.evaluate(() => { window.cvdd.ayuda(); window.cvdd.ayuda(); });
    await expect(menu(page)).toHaveCount(1);
    await page.evaluate(() => { window.cvdd.ayuda(); });
    await expect(menu(page)).toHaveCount(1);
    await menu(page).getByRole('button', { name: 'Cerrar' }).click();
    await expect(menu(page)).toHaveCount(0);
    await page.evaluate(() => { window.cvdd.ayuda(); });
    await expect(menu(page)).toHaveCount(1);
  });

  test('A10 · usuario(undefined | null | "") se rechaza con un aviso en la consola y la persona sigue siendo la de antes', async ({ page }) => {
    const avisos = [];
    page.on('console', (m) => { if (m.type() === 'warning') avisos.push(m.text()); });
    await sinNovedad(page);
    await page.evaluate(() => { window.cvdd.usuario('ana'); window.cvdd.ayuda('J-01'); });
    await ancla(page, 'btn-nuevo-pedido').click();
    await page.locator('.driver-popover-close-btn').click();
    await page.evaluate(() => { window.cvdd.usuario('ana'); });
    await hacerJ01Completo(page);
    for (const malo of ['undefined', 'null', "''", "'  '", '{}']) {
      await page.evaluate((m) => { window.cvdd.usuario(eval(m)); }, malo);
      expect(await page.evaluate(() => window.cvdd.yaVisto('J-01')), malo).toBe(true);
    }
    expect(avisos.filter((a) => a.includes('CVDD: cvdd.usuario(id) necesita un identificador'))).toHaveLength(5);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /undefined|null|::/.test(k)))).toEqual([]);
  });
});

async function hacerJ01Completo(page) {
  await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
  await hacerJ01(page);
}

test.describe('ayuda en producción sin telemetría en cvdd.yaml', () => {
  let demo;
  test.beforeAll(async () => {
    demo = await levantarDemo({ modo: 'ayuda', modeVite: 'production' });
    demos.push(demo);
  });

  test('con un cliente de PostHog en la página y consentimiento, no se envía nada: no hay proveedor', async ({ page }) => {
    await page.addInitScript(posthogFalso);
    await page.goto(`${demo.url}/`);
    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(false);
    await tarjeta(page).getByRole('button', { name: 'Ahora no' }).click();
    await page.evaluate(() => { window.cvdd.ayuda('J-01'); });
    await hacerJ01(page);
    expect(await llamadas(page)).toEqual([]);
  });
});

test.describe('misión con telemetría', () => {
  test('el resultado sale como cvdd_mision_resultado (resultado y duración) y nada de lo que escribió la persona', async ({ page }) => {
    const demo = await levantarDemo({ build: 'build-demo', mutar: (dir) => reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', TELEMETRIA) });
    demos.push(demo);
    const sesion = await sesionDeMision(demo);
    await page.addInitScript(posthogFalso);
    await page.goto(sesion.url);
    expect(await page.evaluate(() => window.cvdd.consentir())).toBe(true);
    await page.locator('[data-cvdd-ui="persona-nombre"]').fill(PERSONA.nombre);
    await page.locator('[data-cvdd-ui="persona-rol"]').fill(PERSONA.rol);
    await page.locator('[data-cvdd-ui="persona-organizacion"]').fill(PERSONA.organizacion);
    await page.locator('[data-cvdd-ui="empezar"]').click();
    await ancla(page, 'btn-nuevo-pedido').click();
    await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
    await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
    await ancla(page, 'btn-enviar-pedido').click();
    await page.locator('[data-cvdd-ui="cita"]').fill(`Todo bien, mi clave es ${SECRETO}`);
    await page.locator('[data-cvdd-ui="aprobar"]').click();
    await expect(page.locator('[data-cvdd-ui="panel"]')).toContainText('Gracias');
    const c = await capturas(page);
    expect(c.map((x) => x.evento)).toEqual(['cvdd_journey_iniciado', ...Array(4).fill('cvdd_paso_completado'), 'cvdd_mision_resultado']);
    expect(c[0].props).toEqual({ journey: 'J-01', modo: 'mision' });
    const r = c.at(-1).props;
    expect(r).toMatchObject({ journey: 'J-01', modo: 'mision', resultado: 'aprobada' });
    expect(Object.keys(r).sort()).toEqual(['duracion_s', 'journey', 'modo', 'resultado']);
    const todo = JSON.stringify(await llamadas(page));
    for (const prohibido of [SECRETO, 'Marta', 'Gómez', 'Distribuidora Norte', 'encargado', 'Esperando aprobación', sesion.tenant]) expect(todo).not.toContain(prohibido);
  });
});
