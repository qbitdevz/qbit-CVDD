// v0.3 en un navegador real y con la sesión de verdad (docs/cvdd.md §7.2, §8): la misión pregunta quién es la persona, el
// resultado llega al receptor de `mision.mjs sesion` y queda escrito en cvdd/ (evidencia, feedback o reporte «no cumple»);
// si el receptor no se alcanza, «Descargar resultado» y `mision.mjs registrar` llegan al mismo lugar.
import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { levantarDemo, sesionConReceptor } from './demo.mjs';
import { createServer } from 'node:net';
import { registrarResultado } from '../../scripts/lib/registrar.mjs';
import { entornoSinPlaywright, leer, limpiar, listar, PERSONA, publicar, RAIZ_REPO, resultadoJ01 } from './helpers.mjs';

const demos = [];
const sesiones = [];
test.afterEach(async () => {
  for (const s of sesiones.splice(0)) { s.matar(); }
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

const ancla = (page, id) => page.locator(`[data-cvdd-id="${id}"]`);
const ui = (page, id) => page.locator(`[data-cvdd-ui="${id}"]`);
const resultadoDe = (page) => page.waitForFunction(() => window.cvdd.ultimoResultado).then(() => page.evaluate(() => window.cvdd.ultimoResultado));

async function montar(opciones = {}) {
  const demo = await levantarDemo({ build: 'build-demo', ...opciones });
  demos.push(demo);
  const sesion = await sesionConReceptor(demo);
  sesiones.push(sesion);
  return { demo, sesion };
}
async function hacerLaMision(page, { persona = PERSONA, decision } = {}) {
  await ui(page, 'persona-nombre').fill(persona.nombre);
  await ui(page, 'persona-rol').fill(persona.rol);
  await ui(page, 'persona-organizacion').fill(persona.organizacion);
  await ui(page, 'empezar').click();
  await ancla(page, 'btn-nuevo-pedido').click();
  await ancla(page, 'sel-comprador').selectOption('Almacén Sur');
  await ancla(page, 'sel-producto').selectOption('Harina 000 x 25 kg');
  await ancla(page, 'btn-enviar-pedido').click();
  if (decision) await decision();
}
// Junta lo que dice el evento `cvdd:envio` (termina el envío al receptor) en window.__envios.
const escucharEnvios = (page) => page.evaluate(() => {
  window.__envios = [];
  window.addEventListener('cvdd:envio', (e) => window.__envios.push(e.detail));
});
const esperarArchivos = async (demo, carpeta, n = 1) => {
  await expect.poll(() => listar(demo.dir, carpeta).length, { timeout: 10_000 }).toBe(n);
  return listar(demo.dir, carpeta);
};

test('el cliente aprueba: el resultado llega al receptor de la sesión y queda la evidencia de §8.2 en cvdd/aceptaciones/', async ({ page }) => {
  const { demo, sesion } = await montar();
  const contratoAntes = leer(demo.dir, 'bcdd/contrato.md');
  // El enlace lleva en el fragmento la dirección del receptor, la clave de la sesión y el espacio de la misión.
  const hash = new URL(sesion.enlace).hash;
  expect(new URLSearchParams(hash.slice(1)).get('cvdd-receptor')).toBe(sesion.receptor);
  expect(new URLSearchParams(hash.slice(1)).get('cvdd-token')).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(new URLSearchParams(hash.slice(1)).get('cvdd-espacio')).toBeTruthy();
  expect(new URL(sesion.enlace).search).not.toContain('token');

  await page.goto(sesion.enlace);
  await escucharEnvios(page);
  await hacerLaMision(page, { decision: async () => { await ui(page, 'aprobar').click(); } });
  await expect(ui(page, 'envio')).toHaveText('Listo: tu resultado ya quedó registrado.');
  // El evento `cvdd:envio` avisa a la página que terminó el envío: acá, que el receptor lo registró.
  await expect.poll(() => page.evaluate(() => window.__envios)).toEqual([{ ok: true, archivo: expect.stringMatching(/^cvdd\/aceptaciones\/\d{4}-\d{2}-\d{2}-J-01\.json$/) }]);

  const [archivo] = await esperarArchivos(demo, 'cvdd/aceptaciones');
  const r = await resultadoDe(page);
  expect(archivo).toBe(`${r.fecha.slice(0, 10)}-J-01.json`);
  const e = JSON.parse(leer(demo.dir, `cvdd/aceptaciones/${archivo}`));
  expect(e).toEqual({
    cvdd: 1, journey: 'J-01',
    contrato: { ruta: 'bcdd/contrato.md', version: 2, req: 'REQ-03', rn: ['RN-02'] },
    sello: { 'RN-02': { regla: 'sha256:0d21927f8dce' } },
    build: { commit: 'build-demo', entorno: 'staging' },
    persona: PERSONA, fecha: r.fecha, resultado: 'aprobada',
    comprobacion: [{ ancla: 'estado-pedido', ok: true }, { ancla: 'lista-deposito', ok: true }],
  });
  expect(listar(demo.dir, 'cvdd/feedback')).toEqual([]);
  expect(listar(demo.dir, 'cvdd/no-cumple')).toEqual([]);

  // La sesión cuenta lo que registró y propone el paso en BCDD, sin darlo.
  await expect.poll(() => sesion.salida()).toContain('✔ Evidencia registrada: cvdd/aceptaciones/');
  expect(sesion.salida()).toContain(`entregado: Marta Gómez · ${r.fecha.slice(0, 10)} · misión CVDD J-01 · cvdd/aceptaciones/${archivo}`);
  expect(leer(demo.dir, 'bcdd/contrato.md')).toBe(contratoAntes);
  expect(await sesion.terminar()).toBe(0);
});

test('el cliente dice «no es lo que quiero»: queda cvdd/feedback/<fecha>-J-01.md con su cita textual', async ({ page }) => {
  const { demo, sesion } = await montar();
  const cita = 'Está bien que frene, pero si supera el límite por menos de $5.000 quiero que pase igual.';
  await page.goto(sesion.enlace);
  await hacerLaMision(page, { decision: async () => { await ui(page, 'cita').fill(cita); await ui(page, 'no-es-lo-que-quiero').click(); } });
  const [archivo] = await esperarArchivos(demo, 'cvdd/feedback');
  const t = leer(demo.dir, `cvdd/feedback/${archivo}`);
  expect(t).toContain(`## Lo que dijo\n> «${cita}»\n`);
  expect(t).toMatch(/^persona: Marta Gómez · encargado · Distribuidora Norte$/m);
  expect(listar(demo.dir, 'cvdd/aceptaciones')).toEqual([]);
  expect(await sesion.terminar()).toBe(0);
});

test('con RN-02 rota la misión termina en «no cumple» y queda un reporte con los datos, lo que se vio y el comando en rojo', async ({ page }) => {
  const { demo, sesion } = await montar({ roto: true });
  await page.goto(sesion.enlace);
  await hacerLaMision(page);
  await expect(ui(page, 'envio')).toHaveText('Listo: tu resultado ya quedó registrado.');
  const [archivo] = await esperarArchivos(demo, 'cvdd/no-cumple');
  const t = leer(demo.dir, `cvdd/no-cumple/${archivo}`);
  expect(t).toContain('# No cumple: J-01 · Un pedido que supera el crédito espera al encargado');
  expect(t).toContain('- ✖ estado-pedido: tenía que contener «Esperando aprobación»; se vio «Enviado al depósito»');
  expect(t).toContain('"credito_disponible": 50000');
  expect(t).toContain('npx playwright test -c cvdd/playwright.config.mjs --grep "J-01 ·"');
  expect(t).toMatch(/^build: \{ commit: build-demo, entorno: staging \}$/m);
  expect(listar(demo.dir, 'cvdd/aceptaciones')).toEqual([]);
  expect(await sesion.terminar()).toBe(0);
});

test('si el receptor no se alcanza, el navegador lo dice y «Descargar resultado» + `mision.mjs registrar` dejan la misma evidencia', async ({ page }) => {
  const { demo, sesion } = await montar();
  // Mismo enlace, pero el receptor apunta a un puerto donde no escucha nadie.
  const url = new URL(sesion.enlace);
  const hash = new URLSearchParams(url.hash.slice(1));
  hash.set('cvdd-receptor', 'http://127.0.0.1:9');
  url.hash = hash.toString();
  await page.goto(url.href);
  await escucharEnvios(page);
  await hacerLaMision(page, { decision: async () => { await ui(page, 'aprobar').click(); } });
  await expect(ui(page, 'envio')).toContainText('No pudimos enviar el resultado automáticamente (no se pudo conectar con el receptor).');
  await expect.poll(() => page.evaluate(() => window.__envios)).toEqual([{ ok: false, motivo: 'no se pudo conectar con el receptor' }]);
  expect(listar(demo.dir, 'cvdd/aceptaciones')).toEqual([]);

  const [descarga] = await Promise.all([page.waitForEvent('download'), ui(page, 'descargar').click()]);
  const archivoBajado = await descarga.path();
  const r = spawnSync(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs'), 'registrar', archivoBajado, demo.dir, '--corridas', sesion.corridas], { encoding: 'utf8', env: { ...process.env, CVDD_URL_PRODUCCION: '' } });
  expect(r.status, r.stderr).toBe(0);
  expect(r.stdout).toContain('✔ Evidencia registrada: cvdd/aceptaciones/');
  const [archivo] = listar(demo.dir, 'cvdd/aceptaciones');
  expect(JSON.parse(readFileSync(join(demo.dir, 'cvdd/aceptaciones', archivo), 'utf8')).persona).toEqual(PERSONA);
  expect(await sesion.terminar()).toBe(0);
});

test('el receptor rechaza lo que no es de la sesión: otra clave, otro origen y otro espacio no escriben nada', async ({ page }) => {
  const { demo, sesion } = await montar();
  await page.goto(sesion.enlace);
  await hacerLaMision(page, { decision: async () => { await ui(page, 'aprobar').click(); } });
  const [archivo] = await esperarArchivos(demo, 'cvdd/aceptaciones');
  const r = await resultadoDe(page);
  const token = new URLSearchParams(new URL(sesion.enlace).hash.slice(1)).get('cvdd-token');
  const post = (extra = {}, cuerpo = r) => fetch(`${sesion.receptor}/resultado`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...extra }, body: JSON.stringify(cuerpo) });
  expect((await post({ authorization: 'Bearer otra' })).status).toBe(401);
  expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
  expect((await post({}, { ...r, espacio: 'otro' })).status).toBe(403);
  expect((await post({}, { ...r, journey: 'J-02' })).status).toBe(403);
  expect((await post()).status, 'el mismo resultado otra vez').toBe(409);
  expect(listar(demo.dir, 'cvdd/aceptaciones')).toEqual([archivo]);
  expect(existsSync(join(demo.dir, 'cvdd/feedback'))).toBe(false);
  expect(await sesion.terminar()).toBe(0);
});

test('S10: con --dist la sesión sabe para qué entorno se compiló el build: un resultado de otro entorno no se registra, el navegador lo dice y queda para descargar', async ({ page }) => {
  const demo = await levantarDemo({ build: 'build-demo' });
  demos.push(demo);
  const ruta = join(demo.salida, 'cvdd', 'misiones.json');
  expect(JSON.parse(readFileSync(ruta, 'utf8')).entorno).toBe('staging');
  writeFileSync(ruta, JSON.stringify({ ...JSON.parse(readFileSync(ruta, 'utf8')), entorno: 'qa' }));
  const sesion = await sesionConReceptor(demo, { args: ['--dist', demo.salida] });
  sesiones.push(sesion);
  await page.goto(sesion.enlace);
  await hacerLaMision(page, { decision: async () => { await ui(page, 'aprobar').click(); } });
  await expect(ui(page, 'envio')).toContainText('el resultado es del entorno «staging», pero la misión que se ofreció es del entorno «qa»: no se registra.');
  expect(listar(demo.dir, 'cvdd/aceptaciones')).toEqual([]);
  await expect(ui(page, 'descargar')).toBeVisible();
  expect(await sesion.terminar()).toBe(0);
});

const puertoLibre = () => new Promise((ok) => {
  const srv = createServer().listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => ok(port)); });
});

test('el comando del reporte «no cumple» pone el test de Playwright en rojo con el sistema roto y en verde con el correcto', async () => {
  test.setTimeout(120_000);
  const roto = await levantarDemo({ build: 'build-demo', roto: true });
  demos.push(roto);
  const corridas = await publicar(roto.dir, 'build-demo');
  const r = registrarResultado({
    raiz: roto.dir, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'),
    resultado: await resultadoJ01(roto.dir, { resultado: 'no_cumple', build: 'build-demo' }),
  });
  expect(r.ok, r.motivo).toBe(true);
  const comando = /^(npx playwright test .*)$/m.exec(leer(roto.dir, r.archivo))[1];
  expect(comando).toBe('npx playwright test -c cvdd/playwright.config.mjs --grep "J-01 ·"');
  // Otro Playwright, aparte de este: sin las variables con las que este corre sus propios tests.
  const limpio = entornoSinPlaywright(process.env);
  const correr = async (dir) => spawnSync(comando, { shell: true, cwd: dir, encoding: 'utf8', env: { ...limpio, PORT: String(await puertoLibre()), CVDD_BUILD: 'build-demo' } });

  const enRojo = await correr(roto.dir);
  expect(enRojo.status, enRojo.stdout).toBe(1);
  expect(enRojo.stdout).toContain('tenía que contener «Esperando aprobación»');
  const bien = await levantarDemo({ build: 'build-demo' });
  demos.push(bien);
  const enVerde = await correr(bien.dir);
  expect(enVerde.status, enVerde.stdout).toBe(0);
});
