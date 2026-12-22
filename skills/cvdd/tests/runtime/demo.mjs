// Levanta la demo de Distribuidora Norte compilada con Vite en una carpeta temporal y la sirve en un puerto libre,
// con la misma API de espacios de prueba que usa la siembra. Opcionalmente con RN-02 rota.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copiarEjemplo, EJEMPLO, RAIZ_REPO, reemplazar, registrarProceso } from './helpers.mjs';

// `roto`: la demo deja de frenar los pedidos que superan el crédito (RN-02 incumplida).
export async function levantarDemo({ modo = 'validacion', modeVite = 'staging', build = 'build-demo', roto = false, mutar } = {}) {
  const dir = copiarEjemplo({ ejecutable: true });
  if (roto) reemplazar(dir, 'app/app.js', 'return total > creditoDisponible;', 'return false;');
  mutar?.(dir);
  const salida = join(dir, 'dist');
  const { build: compilar } = await import('vite');
  const anterior = { CVDD_MODO: process.env.CVDD_MODO, CVDD_BUILD: process.env.CVDD_BUILD };
  process.env.CVDD_MODO = modo;
  process.env.CVDD_BUILD = build;
  try {
    await compilar({ configFile: join(dir, 'vite.config.mjs'), mode: modeVite, logLevel: 'silent', build: { outDir: salida } });
  } finally {
    for (const [k, v] of Object.entries(anterior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const { crearServidor } = await import(pathToFileURL(join(EJEMPLO, 'app', 'server.mjs')).href);
  const servidor = crearServidor({ dir: salida });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${servidor.address().port}`;
  return { dir, salida, url, cerrar: () => new Promise((ok) => servidor.close(ok)) };
}

// Abre la sesión de misión como lo hace el modo Misión de la skill: espacio efímero por la siembra de la demo, con la
// guarda de producción. La corrida en modo test se registra como pasada a mano: estas pruebas son del runtime (también
// con la demo rota, para ver que la misión misma lo detecta); la regla de publicación se prueba en publicacion.test.mjs
// y corrida-playwright.test.mjs.
export async function sesionDeMision(demo, { build = 'build-demo' } = {}) {
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const { registrarCorrida } = await import('../../scripts/playwright/publicacion.mjs');
  const { abrirSesion } = await import('../../scripts/mision.mjs');
  const corridas = join(demo.dir, 'corridas-de-prueba');
  for (const j of construirBundle(demo.dir, { modo: 'validacion', build, entorno: 'staging' }).bundle.journeys) {
    registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build, resultado: 'passed' });
  }
  const sesion = await abrirSesion({ raiz: demo.dir, env: { CVDD_BUILD: build, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: demo.url } });
  const [enlace] = sesion.enlaces;
  return { url: enlace.url, tenant: new URL(enlace.url).searchParams.get('tenant'), descartar: sesion.descartar };
}

// ── v0.3: la sesión de verdad ────────────────────────────────────────────────────────────────────────────
// Corre `mision.mjs sesion` como proceso (con su receptor de resultados) sobre la demo, con la corrida en modo test registrada
// como pasada, y espera a que imprima los enlaces. → { enlace, receptor, salida(), error(), terminar() }.
// El proceso queda registrado para `limpiar()` apenas nace, y si no llega a entregar los enlaces (falló, o pasó `esperaMs`: 20 s) se
// mata y el error dice cuál era (`pid`): una prueba que falla a medias no deja sesiones vivas. La sesión lleva un tiempo máximo corto
// (`--max-horas 0.1`) por si todo lo demás fallara. `env`: variables extra para el proceso.
export async function sesionConReceptor(demo, { build = 'build-demo', args = [], esperaMs = 20_000, env: extra = {} } = {}) {
  const { spawn } = await import('node:child_process');
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const { registrarCorrida } = await import('../../scripts/playwright/publicacion.mjs');
  const corridas = join(demo.dir, 'corridas-de-prueba');
  for (const j of construirBundle(demo.dir, { modo: 'validacion', build, entorno: 'staging' }).bundle.journeys) {
    registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build, resultado: 'passed' });
  }
  const env = { ...process.env, CVDD_BUILD: build, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: demo.url, CVDD_URL_PRODUCCION: '', ...extra };
  const hijo = registrarProceso(spawn(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs'), 'sesion', demo.dir, ...(args.includes('--max-horas') ? [] : ['--max-horas', '0.1']), ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] }));
  let salida = '';
  let error = '';
  hijo.stdout.on('data', (d) => { salida += d; });
  hijo.stderr.on('data', (d) => { error += d; });
  const cierre = new Promise((ok) => hijo.on('close', (codigo) => ok(codigo)));
  const matar = () => { if (hijo.exitCode === null && hijo.signalCode === null) hijo.kill('SIGKILL'); };
  try {
    const inicio = Date.now();
    while (!salida.includes('Apretá Enter')) {
      if (hijo.exitCode !== null || Date.now() - inicio > esperaMs) throw Object.assign(new Error(`la sesión no entregó los enlaces:\n${salida}\n${error}`), { pid: hijo.pid });
      await new Promise((r) => setTimeout(r, 25));
    }
    return {
      enlace: /(http:\/\/127\.0\.0\.1:\d+\/\?\S+)/.exec(salida)[1],
      receptor: /Receptor de resultados: (http:\/\/\S+) /.exec(salida)[1],
      corridas,
      salida: () => salida,
      error: () => error,
      // Enter: la sesión descarta los espacios y sale. → el código de salida.
      async terminar() {
        if (hijo.exitCode === null) hijo.stdin.write('\n');
        return cierre;
      },
      matar,
    };
  } catch (e) {
    matar();
    throw e;
  }
}
