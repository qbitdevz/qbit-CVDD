// Modo Misión de la skill (docs/cvdd.md §11.1, §7.1, §7.2): prepara el entorno, la lista de misiones y el mensaje;
// abre la sesión con un espacio efímero por misión (siembra con guarda) y lo descarta al final.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { registrarCorrida } from '../../scripts/playwright/publicacion.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { abrirSesion, formatearPreparacion, prepararMisiones } from '../../scripts/mision.mjs';
import { cargarAdaptador } from '../../scripts/playwright/siembra.mjs';
import { levantarDemo } from './demo.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, journeyYaml, limpiar, reemplazar, RAIZ_REPO } from './helpers.mjs';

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
  const { bundle } = construirBundle(demo.dir, { modo: 'validacion', build: BUILD, entorno: 'staging' });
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
  // Las advertencias del lint (aquí, los datos que propuso el agente) se muestran, no cortan.
  assert.match(texto, /^! J-01: usa datos propuestos por el agente/m);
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
  // --build con el mismo id que el dist no cambia nada.
  assert.equal((await prepararMisiones({ raiz, env, dist: demo.salida, build: BUILD })).ok, true);
  const sinDist = await prepararMisiones({ raiz, env, dist: join(carpetaTemporal(), 'no-hay') });
  assert.equal(sinDist.ok, false);
  assert.match(formatearPreparacion(sinDist), /✖ no se pudo leer cvdd\/misiones\.json en .*: ¿es un build de validacion\?/);
});

test('S10: preparar --dist dice para qué entorno se compiló el build (`entornoBuild`); sin --dist no lo sabe (null)', async () => {
  const { raiz, env, demo } = await montar();
  const m = JSON.parse(readFileSync(join(demo.salida, 'cvdd', 'misiones.json'), 'utf8'));
  assert.equal(m.entorno, 'staging', 'el build de misión deja constancia del entorno para el que se compiló');
  assert.equal((await prepararMisiones({ raiz, env, dist: demo.salida })).entornoBuild, 'staging');
  assert.equal((await prepararMisiones({ raiz, env })).entornoBuild, null);
  // Un dist de antes (sin `entorno` en misiones.json) no lo dice: solo vale la lista de entornos permitidos.
  const { entorno, ...sinEntorno } = m;
  writeFileSync(join(demo.salida, 'cvdd', 'misiones.json'), JSON.stringify(sinEntorno));
  const viejo = await prepararMisiones({ raiz, env, dist: demo.salida });
  assert.equal(viejo.ok, true);
  assert.equal(viejo.entornoBuild, null);
});

test('preparar: sin id de build no se ofrece nada', async () => {
  const { raiz, env } = await montar();
  const p = await prepararMisiones({ raiz, env: { ...env, CVDD_BUILD: undefined } });
  // La carpeta del ejemplo no es un repositorio git: no hay forma de saber el build.
  assert.equal(p.ok, false);
  assert.match(formatearPreparacion(p), /✖ J-01: no se sabe cuál es el build/);
});

test('preparar --dist con --build distinto del build del dist es un error (no se calla cuál manda)', async () => {
  const { raiz, env, demo } = await montar();
  const p = await prepararMisiones({ raiz, env, dist: demo.salida, build: 'otro' });
  assert.equal(p.ok, false);
  assert.deepEqual(p.misiones, []);
  assert.deepEqual(p.errores, ['--build «otro» no coincide con el build de --dist («build-1»): usá solo --dist, o compilá y probá el build que querés ofrecer.']);
  assert.match(formatearPreparacion(p), /^✖ --build «otro» no coincide con el build de --dist \(«build-1»\)/m);
});

test('preparar --dist: un build de misión sin id de build no ofrece nada', async () => {
  const { raiz, env, demo } = await montar();
  const ruta = join(demo.salida, 'cvdd', 'misiones.json');
  const m = JSON.parse(readFileSync(ruta, 'utf8'));
  writeFileSync(ruta, JSON.stringify({ ...m, build: null }));
  const p = await prepararMisiones({ raiz, env, dist: demo.salida });
  assert.equal(p.ok, false);
  assert.match(formatearPreparacion(p), /^✖ J-01: no se sabe cuál es el build/m);
});

const MOTIVO_CAMBIO_DIST = 'J-01: el journey cambió después de compilar el build (--dist): los datos de prueba y el enlace saldrían de la versión actual y no de la que se probó. Compilá otra vez con CVDD_MODO=validacion y corré los journeys sobre ese build.';

test('D1: con --dist, si cambian los datos o la ruta del journey después del build no se ofrece, y la sesión no crea nada', async () => {
  const { raiz, env, demo } = await montar();
  // Las corridas y el dist hablan de la versión original; el YAML de hoy ya no es esa.
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'cantidad: 5 ', 'cantidad: 7 ');
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'espera: "El pedido queda', 'ruta: "/otra-pantalla"\nespera: "El pedido queda');
  const p = await prepararMisiones({ raiz, env, dist: demo.salida });
  assert.equal(p.ok, false);
  assert.deepEqual(p.misiones.map((m) => [m.id, m.ok, m.motivo]), [['J-01', false, MOTIVO_CAMBIO_DIST]]);
  assert.ok(formatearPreparacion(p).split('\n').includes(`✖ ${MOTIVO_CAMBIO_DIST}`));
  const llamadas = [];
  const cargar = async () => ({ async crear(j) { llamadas.push(['crear', j.id]); return { id: 'x', acceso: demo.url }; }, async descartar(id) { llamadas.push(['descartar', id]); } });
  await assert.rejects(abrirSesion({ raiz, env, dist: demo.salida, cargar }), (e) => {
    assert.equal(e.message, `no hay ninguna misión para ofrecer:\n  · ${MOTIVO_CAMBIO_DIST}`);
    return true;
  });
  assert.deepEqual(llamadas, [], 'crear nunca se llamó');
});

// Cualquier cambio de lo que se prueba o se siembra cambia la huella del journey: con --dist no se ofrece y no se crea nada.
for (const [que, de, a] of [
  ['el valor de un paso', 'valor: "Almacén Sur"', 'valor: "Otro comprador"'],
  ['un dato anidado (datos.comprador.credito_disponible)', 'credito_disponible: 50000', 'credito_disponible: 90000'],
]) {
  test(`D1: con --dist, cambiar ${que} después del build no se ofrece y la sesión no crea nada`, async () => {
    const { raiz, env, demo } = await montar();
    reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', de, a);
    const p = await prepararMisiones({ raiz, env, dist: demo.salida });
    assert.equal(p.ok, false);
    assert.deepEqual(p.misiones.map((m) => [m.id, m.ok, m.motivo]), [['J-01', false, MOTIVO_CAMBIO_DIST]]);
    const llamadas = [];
    const cargar = async () => ({ async crear(j) { llamadas.push(['crear', j.id]); return { id: 'x', acceso: demo.url }; }, async descartar(id) { llamadas.push(['descartar', id]); } });
    await assert.rejects(abrirSesion({ raiz, env, dist: demo.salida, cargar }), (e) => {
      assert.equal(e.message, `no hay ninguna misión para ofrecer:\n  · ${MOTIVO_CAMBIO_DIST}`);
      return true;
    });
    assert.deepEqual(llamadas, [], 'crear nunca se llamó');
  });
}

test('D1: con --dist y el journey intacto, la misión se ofrece y siembra los datos del build probado', async () => {
  const { raiz, env, demo } = await montar();
  const sesion = await abrirSesion({ raiz, env, dist: demo.salida });
  assert.equal(sesion.enlaces.length, 1);
  await sesion.descartar();
});

test('D1: sin --dist (se ofrece el YAML de hoy), cambiar los datos después de la corrida sigue siendo «el journey cambió después de la corrida»', async () => {
  const { raiz, env } = await montar();
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'cantidad: 5 ', 'cantidad: 7 ');
  assert.match(formatearPreparacion(await prepararMisiones({ raiz, env })), /✖ J-01: el journey cambió después de la corrida en modo test/);
});

const aBorrador = (dir) => reemplazar(dir, 'bcdd/contrato.md', 'estado: aprobado', 'estado: borrador');
const MOTIVO_BORRADOR = 'J-01: el contrato BCDD (bcdd/contrato.md) está en borrador: no se ofrece la misión al cliente hasta que se apruebe.';

test('borrador: mientras el contrato BCDD está en borrador no se ofrece ninguna misión, y el motivo lo dice por misión', async () => {
  const { raiz, env } = await montar({ mutar: aBorrador });
  const p = await prepararMisiones({ raiz, env });
  assert.equal(p.ok, false);
  assert.deepEqual(p.misiones.map((m) => [m.id, m.ok, m.motivo]), [['J-01', false, MOTIVO_BORRADOR]]);
  const texto = formatearPreparacion(p);
  assert.match(texto, /^! bcdd\/contrato\.md: El contrato está en borrador: no ofrecer misiones al cliente todavía\.$/m);
  assert.match(texto, new RegExp(`^✖ ${MOTIVO_BORRADOR.replace(/[()./]/g, '\\$&')}$`, 'm'));
  assert.match(texto, /^0 misiones listas para ofrecer, 1 que no se ofrece\.$/m);
  assert.equal(texto.includes('Mensaje para el cliente'), false);
});

test('borrador: sesion no abre ningún espacio (ni carga la siembra)', async () => {
  const { raiz, env } = await montar({ mutar: aBorrador });
  let cargada = false;
  await assert.rejects(abrirSesion({ raiz, env, cargar: async () => { cargada = true; } }), new RegExp(`no hay ninguna misión para ofrecer:[\\s\\S]*${MOTIVO_BORRADOR.slice(0, 50).replace(/[()./]/g, '\\$&')}`));
  assert.equal(cargada, false);
});

test('borrador: con una misión que ya no está en borrador (contrato aprobado) todo sigue igual', async () => {
  const { raiz, env } = await montar();
  assert.equal((await prepararMisiones({ raiz, env })).ok, true);
});

test('borrador: el modo propia (reglas.md) no tiene estado de contrato y sus misiones se ofrecen', async () => {
  const raiz = carpetaTemporal();
  cpSync(join(RAIZ_REPO, 'ejemplos', 'solo-reglas'), raiz, { recursive: true });
  const corridas = join(carpetaTemporal(), 'c');
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD, entorno: 'staging' });
  assert.deepEqual(bundle.journeys.map((j) => j.id), ['J-01']);
  for (const j of bundle.journeys) registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const p = await prepararMisiones({ raiz, env: { CVDD_BUILD: BUILD, CVDD_CORRIDAS: corridas }, entorno: 'http://127.0.0.1:4173' });
  assert.deepEqual(p.misiones.map((m) => [m.id, m.ok]), [['J-01', true]]);
  assert.equal(p.ok, true);
});

test('--journey: elige una de dos misiones listas y crea un solo espacio', async () => {
  const { raiz, env, demo } = await montar({ mutar: (dir) => escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] })) });
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD, entorno: 'staging' });
  for (const j of bundle.journeys) registrarCorrida({ dir: env.CVDD_CORRIDAS, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const creados = [];
  const cargar = async (opts) => {
    const real = await cargarAdaptador(opts);
    return { async crear(j) { const r = await real.crear(j); creados.push(j.id); return r; }, descartar: (id) => real.descartar(id) };
  };
  const todas = await abrirSesion({ raiz, env, cargar });
  assert.deepEqual(todas.enlaces.map((e) => e.id), ['J-01', 'J-02']);
  await todas.descartar();
  creados.length = 0;
  const sesion = await abrirSesion({ raiz, env, ids: ['J-02'], cargar });
  assert.deepEqual(sesion.enlaces.map((e) => e.id), ['J-02']);
  assert.deepEqual(creados, ['J-02'], 'un solo espacio, el de J-02');
  assert.equal(new URL(sesion.enlaces[0].url).searchParams.get('cvdd'), 'J-02');
  assert.deepEqual(await sesion.descartar(), { descartados: 1, errores: [], fallidos: [] });
  assert.equal(demo.url.startsWith('http'), true);
});

test('--journey: una misión que existe pero no se ofrece falla con su motivo y no crea nada', async () => {
  const { raiz, env } = await montar({ mutar: (dir) => escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] })) });
  // J-01 se ofrece; J-02 existe como misión pero su corrida en modo test falló.
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD, entorno: 'staging' });
  registrarCorrida({ dir: env.CVDD_CORRIDAS, journey: 'J-02', huella: bundle.journeys.find((j) => j.id === 'J-02').huella, build: BUILD, resultado: 'failed' });
  const llamadas = [];
  const cargar = async () => { llamadas.push('cargar'); };
  await assert.rejects(abrirSesion({ raiz, env, ids: ['J-02'], cargar }), (e) => {
    assert.equal(e.message, 'J-02: en modo test no pasó sobre el build build-1: no se ofrece la misión.');
    return true;
  });
  assert.deepEqual(llamadas, []);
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
  assert.deepEqual(r, { descartados: 1, errores: [], fallidos: [] });
  assert.equal((await fetch(`${demo.url}/api/tenants/${tenant}`)).status, 404);
  assert.deepEqual(await sesion.descartar(), { descartados: 0, errores: [], fallidos: [] }, 'descartar dos veces no repite nada');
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
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD, entorno: 'staging' });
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

test('CLI: un CVDD_BUILD o un --build inválido sale con 1 y una línea clara, sin traza, en preparar y en sesion', () => {
  const raiz = copiarEjemplo();
  const base = { ...process.env, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_URL_PRODUCCION: '', CVDD_CORRIDAS: join(carpetaTemporal(), 'c') };
  const largo = 'letras, números y . _ + -, hasta 64 caracteres';
  for (const cmd of ['preparar', 'sesion']) {
    const env = spawnSync(process.execPath, [CLI, cmd, raiz], { env: { ...base, CVDD_BUILD: 'a b/../c' }, encoding: 'utf8', input: '\n' });
    assert.equal(env.status, 1, cmd);
    assert.equal(env.stderr, `CVDD_BUILD «a b/../c» no es un id de build válido (${largo})\n`, cmd);
    assert.equal(env.stdout, '', cmd);
    const opcion = spawnSync(process.execPath, [CLI, cmd, raiz, '--build', 'a b'], { env: { ...base, CVDD_BUILD: '' }, encoding: 'utf8', input: '\n' });
    assert.equal(opcion.status, 1, cmd);
    assert.equal(opcion.stderr, `--build «a b» no es un id de build válido (${largo})\n`, cmd);
  }
});

test('CLI sesion: abre los espacios, imprime el mensaje con los enlaces y los descarta al apretar Enter', async () => {
  const { raiz, env, demo } = await montar();
  const hijo = spawn(process.execPath, [CLI, 'sesion', raiz, '--max-horas', '0.1'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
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
  const hijo = spawn(process.execPath, [CLI, 'sesion', raiz, '--max-horas', '0.1'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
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
