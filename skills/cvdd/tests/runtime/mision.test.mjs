// Modo Misión de la skill (docs/cvdd.md §11.1, §7.1, §7.2): prepara el entorno, la lista de misiones y el mensaje;
// abre la sesión con un espacio efímero por misión (siembra con guarda) y lo descarta al final.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { registrarCorrida } from '../../scripts/playwright/publicacion.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { abrirSesion, formatearPreparacion, prepararMisiones } from '../../scripts/mision.mjs';
import { levantarDemo } from './demo.mjs';
import { carpetaTemporal, escribir, journeyYaml, limpiar, reemplazar, RAIZ_REPO } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const BUILD = 'build-1';
const demos = [];
afterEach(async () => {
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
});

// Una demo corriendo (para el entorno) y, en su carpeta, el proyecto con sus journeys.
async function montar({ corrida = 'passed', buildCorrida = BUILD, mutar } = {}) {
  const demo = await levantarDemo({ modo: 'validacion', build: BUILD, mutar });
  demos.push(demo);
  const corridas = join(carpetaTemporal(), 'corridas');
  const { bundle } = construirBundle(demo.dir, { modo: 'validacion', build: BUILD });
  if (corrida) for (const j of bundle.journeys) registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build: buildCorrida, resultado: corrida });
  const env = { CVDD_BUILD: BUILD, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: demo.url };
  return { demo, corridas, env, raiz: demo.dir };
}

test('preparar: con J-01 pasada en test sobre el mismo build, la ofrece y arma el mensaje', async () => {
  const { raiz, env, demo } = await montar();
  const p = await prepararMisiones({ raiz, env });
  assert.equal(p.ok, true);
  assert.equal(p.build, BUILD);
  assert.equal(p.entorno, demo.url);
  assert.deepEqual(p.misiones.map((m) => [m.id, m.ok]), [['J-01', true]]);
  const texto = formatearPreparacion(p);
  assert.equal(texto.split('\n')[0], `CVDD misión · entorno ${demo.url} · build ${BUILD}`);
  assert.match(texto, /^✔ J-01 · Un pedido que supera el crédito espera al encargado · vendedor$/m);
  assert.match(texto, /^1 misión lista para ofrecer, 0 que no se ofrecen\.$/m);
  assert.match(texto, /Mensaje para el cliente:/);
  assert.match(texto, /Preparamos una prueba corta de lo que acordamos/);
  assert.match(texto, /· Un pedido que supera el crédito espera al encargado: \{enlace de la sesión\}/);
  // Las advertencias del lint (contrato en borrador) se muestran, no cortan.
  assert.match(texto, /^! bcdd\/contrato\.md: El contrato está en borrador: no ofrecer misiones al cliente todavía\.$/m);
});

test('preparar: sin corrida en modo test no se ofrece ninguna misión y se dice por qué', async () => {
  const { raiz, env } = await montar({ corrida: null });
  const p = await prepararMisiones({ raiz, env });
  assert.equal(p.ok, false);
  const texto = formatearPreparacion(p);
  assert.match(texto, /^✖ J-01: no hay una corrida en modo test sobre este build/m);
  assert.match(texto, /^0 misiones listas para ofrecer, 1 que no se ofrece\.$/m);
  assert.equal(texto.includes('Mensaje para el cliente'), false);
});

test('preparar: una corrida de otro build, una fallida o de un journey cambiado no habilitan la misión', async () => {
  const otro = await montar({ buildCorrida: 'build-viejo' });
  assert.match(formatearPreparacion(await prepararMisiones({ raiz: otro.raiz, env: otro.env })), /✖ J-01: pasó en modo test sobre el build build-viejo, no sobre build-1/);
  const fallida = await montar({ corrida: 'failed' });
  assert.match(formatearPreparacion(await prepararMisiones({ raiz: fallida.raiz, env: fallida.env })), /✖ J-01: en modo test no pasó sobre el build build-1/);
  const cambiado = await montar();
  reemplazar(cambiado.raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'dice: "Tocá «Nuevo pedido» para empezar."', 'dice: "Tocá «Nuevo pedido»."');
  assert.match(formatearPreparacion(await prepararMisiones({ raiz: cambiado.raiz, env: cambiado.env })), /✖ J-01: el journey cambió después de la corrida en modo test/);
});

test('preparar: un error del lint (ancla que no existe) corta todo y no ofrece nada', async () => {
  const { raiz, env } = await montar();
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'ancla: btn-nuevo-pedido', 'ancla: btn-que-no-existe');
  const p = await prepararMisiones({ raiz, env });
  assert.equal(p.ok, false);
  assert.deepEqual(p.misiones, []);
  assert.match(formatearPreparacion(p), /^✖ J-01, paso 1: el ancla «btn-que-no-existe»/m);
});

test('preparar: el entorno de las misiones se pide y nunca puede ser producción', async () => {
  const { raiz, env, demo } = await montar();
  const sin = await prepararMisiones({ raiz, env: { ...env, CVDD_ENTORNO: undefined } });
  assert.equal(sin.ok, false);
  assert.match(formatearPreparacion(sin), /✖ falta el entorno de las misiones: «entorno_mision» en cvdd\.yaml, CVDD_ENTORNO o --entorno\./);
  const prod = await prepararMisiones({ raiz, env: { ...env, CVDD_URL_PRODUCCION: demo.url } });
  assert.equal(prod.ok, false);
  assert.match(formatearPreparacion(prod), /✖ CVDD no se ejecuta contra producción \(http:\/\/127\.0\.0\.1:\d+\)\. No se creó nada\./);
  assert.deepEqual(prod.misiones, []);
  const externo = await prepararMisiones({ raiz, env: { ...env, CVDD_ENTORNO: 'https://staging.example.com' } });
  assert.match(formatearPreparacion(externo), /✖ no se puede descartar que https:\/\/staging\.example\.com sea producción/);
});

test('preparar: el entorno también puede venir de cvdd.yaml (entorno_mision) o de la opción', async () => {
  const { raiz, env, demo } = await montar();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'roles:', `entorno_mision: ${demo.url}\nroles:`);
  const p = await prepararMisiones({ raiz, env: { ...env, CVDD_ENTORNO: undefined } });
  assert.equal(p.entorno, demo.url);
  const q = await prepararMisiones({ raiz, env, entorno: 'http://localhost:9999' });
  assert.equal(q.entorno, 'http://localhost:9999');
});

test('preparar --dist: lo que se ofrece es lo que el build de misión trae (build y huella de cvdd/misiones.json)', async () => {
  const { raiz, env, demo } = await montar();
  const p = await prepararMisiones({ raiz, env: { ...env, CVDD_BUILD: undefined }, dist: demo.salida });
  assert.equal(p.build, BUILD);
  assert.equal(p.ok, true);
  // Una corrida hecha sobre otro build que el del dist no vale.
  const otra = await prepararMisiones({ raiz, env: { ...env, CVDD_BUILD: undefined }, dist: demo.salida, build: 'otro' });
  assert.equal(otra.ok, true, 'con --dist manda el build del dist, no --build');
  const sinDist = await prepararMisiones({ raiz, env, dist: join(carpetaTemporal(), 'no-hay') });
  assert.equal(sinDist.ok, false);
  assert.match(formatearPreparacion(sinDist), /✖ no se pudo leer cvdd\/misiones\.json en .*: ¿es un build de validacion\?/);
});

test('preparar: sin id de build no se ofrece nada', async () => {
  const { raiz, env } = await montar();
  const p = await prepararMisiones({ raiz, env: { ...env, CVDD_BUILD: undefined } });
  // La carpeta del ejemplo no es un repositorio git: no hay forma de saber el build.
  assert.equal(p.ok, false);
  assert.match(formatearPreparacion(p), /✖ J-01: no se sabe cuál es el build/);
});

test('abrirSesion: crea un espacio efímero con los datos del journey y lo descarta al final', async () => {
  const { raiz, env, demo } = await montar();
  const sesion = await abrirSesion({ raiz, env });
  assert.equal(sesion.enlaces.length, 1);
  const [e] = sesion.enlaces;
  assert.equal(e.id, 'J-01');
  const url = new URL(e.url);
  assert.equal(url.origin, demo.url);
  assert.equal(url.searchParams.get('cvdd'), 'J-01');
  const tenant = url.searchParams.get('tenant');
  assert.match(tenant, /^[0-9a-f]{8}$/);
  const datos = await (await fetch(`${demo.url}/api/tenants/${tenant}`)).json();
  assert.equal(datos.comprador.credito_disponible, 50000);
  const r = await sesion.descartar();
  assert.deepEqual(r, { descartados: 1, errores: [] });
  assert.equal((await fetch(`${demo.url}/api/tenants/${tenant}`)).status, 404);
  assert.deepEqual(await sesion.descartar(), { descartados: 0, errores: [] }, 'descartar dos veces no repite nada');
});

test('abrirSesion: contra producción no carga la siembra ni crea nada', async () => {
  const { raiz, env, demo } = await montar();
  await assert.rejects(abrirSesion({ raiz, env: { ...env, CVDD_URL_PRODUCCION: demo.url } }), /CVDD no se ejecuta contra producción/);
  let cargada = false;
  await assert.rejects(abrirSesion({ raiz, env: { ...env, CVDD_URL_PRODUCCION: demo.url }, ids: ['J-01'], cargar: async () => { cargada = true; } }), /producción/);
  assert.equal(cargada, false, 'la siembra del proyecto ni se cargó');
});

test('abrirSesion: una misión que no se ofrece no tiene sesión', async () => {
  const { raiz, env } = await montar({ corrida: null });
  await assert.rejects(abrirSesion({ raiz, env }), /no hay ninguna misión para ofrecer[\s\S]*J-01: no hay una corrida en modo test/);
});

test('abrirSesion: un journey pedido que no existe o no se ofrece es un error y no crea nada', async () => {
  const { raiz, env } = await montar();
  await assert.rejects(abrirSesion({ raiz, env, ids: ['J-77'] }), /J-77: no hay una misión con ese id entre las que se ofrecen/);
});

test('abrirSesion: sin adaptador de siembra no hay sesión (cada misión usa su espacio efímero)', async () => {
  const { raiz, env } = await montar();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'siembra: cvdd/siembra.mjs', '');
  await assert.rejects(abrirSesion({ raiz, env }), /falta el adaptador de siembra \(«siembra» en cvdd\.yaml o CVDD_SIEMBRA\)/);
});

test('abrirSesion: si falla una siembra se descartan los espacios que ya se habían creado', async () => {
  const { raiz, env, demo } = await montar({ mutar: (dir) => {
    escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] }));
  } });
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD });
  for (const j of bundle.journeys) registrarCorrida({ dir: env.CVDD_CORRIDAS, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const creados = [];
  const cargar = async (opts) => {
    const real = await (await import('../../scripts/playwright/siembra.mjs')).cargarAdaptador(opts);
    return {
      async crear(j) { if (creados.length === 1) throw new Error('se cayó la siembra'); const r = await real.crear(j); creados.push(r.id); return r; },
      descartar: (id) => real.descartar(id),
    };
  };
  await assert.rejects(abrirSesion({ raiz, env, cargar }), /se cayó la siembra/);
  assert.equal(creados.length, 1);
  assert.equal((await fetch(`${demo.url}/api/tenants/${creados[0]}`)).status, 404, 'el espacio creado se descartó');
});

test('CLI preparar: imprime la lista y sale con 0; sin misiones para ofrecer sale con 1; un uso incorrecto, con 2', async () => {
  const { raiz, env } = await montar();
  const ok = spawnSync(process.execPath, [CLI, 'preparar', raiz], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /✔ J-01 ·/);
  const sin = spawnSync(process.execPath, [CLI, 'preparar', raiz, '--build', 'otro'], { env: { ...process.env, ...env, CVDD_BUILD: '' }, encoding: 'utf8' });
  assert.equal(sin.status, 1);
  assert.match(sin.stdout, /✖ J-01: pasó en modo test sobre el build build-1, no sobre otro/);
  for (const args of [[], ['preparar', '--nada'], ['sesion', '--journey'], ['otro'], ['preparar', raiz, 'sobra']]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Uso:/);
  }
});

test('CLI sesion: abre los espacios, imprime el mensaje con los enlaces y los descarta al apretar Enter', async () => {
  const { raiz, env, demo } = await montar();
  const hijo = spawn(process.execPath, [CLI, 'sesion', raiz], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let salida = '';
  hijo.stdout.on('data', (d) => { salida += d; });
  let error = '';
  hijo.stderr.on('data', (d) => { error += d; });
  const fin = new Promise((ok) => hijo.on('close', ok));
  const inicio = Date.now();
  while (!/Apretá Enter/.test(salida) && Date.now() - inicio < 15_000) await new Promise((r) => setTimeout(r, 50));
  assert.match(salida, /Apretá Enter para descartar los espacios de prueba/, `${salida}\n${error}`);
  const enlace = salida.match(/(http:\/\/127\.0\.0\.1:\d+\/\?[^\s]+)/)[1];
  const tenant = new URL(enlace).searchParams.get('tenant');
  assert.equal(new URL(enlace).searchParams.get('cvdd'), 'J-01');
  assert.equal((await fetch(`${demo.url}/api/tenants/${tenant}`)).status, 200);
  assert.match(salida, /Mensaje para el cliente:/);
  hijo.stdin.write('\n');
  assert.equal(await fin, 0, error);
  assert.match(salida, /Se descartó 1 espacio de prueba\./);
  assert.equal((await fetch(`${demo.url}/api/tenants/${tenant}`)).status, 404);
});

test('CLI sesion: Ctrl+C (SIGINT) también descarta los espacios', async () => {
  const { raiz, env, demo } = await montar();
  const hijo = spawn(process.execPath, [CLI, 'sesion', raiz], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let salida = '';
  hijo.stdout.on('data', (d) => { salida += d; });
  const fin = new Promise((ok) => hijo.on('close', ok));
  const inicio = Date.now();
  while (!/Apretá Enter/.test(salida) && Date.now() - inicio < 15_000) await new Promise((r) => setTimeout(r, 50));
  const tenant = new URL(salida.match(/(http:\/\/127\.0\.0\.1:\d+\/\?[^\s]+)/)[1]).searchParams.get('tenant');
  hijo.kill('SIGINT');
  await fin;
  assert.equal((await fetch(`${demo.url}/api/tenants/${tenant}`)).status, 404);
});

test('CLI sesion: contra producción sale con 1 y no crea nada', async () => {
  const { raiz, env, demo } = await montar();
  const r = spawnSync(process.execPath, [CLI, 'sesion', raiz], { env: { ...process.env, ...env, CVDD_URL_PRODUCCION: demo.url }, encoding: 'utf8', input: '\n' });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /CVDD no se ejecuta contra producción/);
  assert.equal(r.stdout.includes('Mensaje para el cliente'), false);
});
