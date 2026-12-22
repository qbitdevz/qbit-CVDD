// Levanta la demo de Distribuidora Norte compilada con Vite en una carpeta temporal y la sirve en un puerto libre,
// con la misma API de espacios de prueba que usa la siembra. Opcionalmente con RN-02 rota.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copiarEjemplo, EJEMPLO, reemplazar } from './helpers.mjs';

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
  for (const j of construirBundle(demo.dir, { modo: 'validacion', build }).bundle.journeys) {
    registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build, resultado: 'passed' });
  }
  const sesion = await abrirSesion({ raiz: demo.dir, env: { CVDD_BUILD: build, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: demo.url } });
  const [enlace] = sesion.enlaces;
  return { url: enlace.url, tenant: new URL(enlace.url).searchParams.get('tenant'), descartar: sesion.descartar };
}
