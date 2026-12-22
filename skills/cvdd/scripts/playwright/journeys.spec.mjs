// Playwright runner for CVDD mode `test` (docs/cvdd.md §7): one @playwright/test test per journey.
// Peer dependency: @playwright/test (not a dependency of the CVDD scripts).
//
// Configuration (env, set by ejemplos/distribuidora-norte/cvdd/playwright.config.mjs):
//   CVDD_RAIZ            project root that contains cvdd/ (default: current directory)
//   CVDD_SIEMBRA         path of the seeding adapter, resolved against the current directory
//                        (default: `siembra` of cvdd.yaml, relative to the root)
//   CVDD_ENTORNO         URL the adapter seeds (default: Playwright baseURL)
//   CVDD_URL_PRODUCCION  production URL(s); no journey runs against them, with or without an adapter
//   CVDD_BUILD           id of the build under test (default: the git commit); recorded with every run (docs/cvdd.md §7.1)
//   CVDD_CORRIDAS        where the run records go (default: <raiz>/test-results/cvdd)
import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { cargarConfig, cargarJourneys, textoProblema } from '../lib/journey.mjs';
import { traducirJourney, mensajeComprobacion, mensajePaso, problemasPlan } from './traducir.mjs';
import { ejecutarJourney } from './ejecutar.mjs';
import { idBuild } from '../bundle/build-id.mjs';
import { huellaJourney } from '../bundle/bundle.mjs';
import { dirCorridas, registrarCorrida } from './publicacion.mjs';

const raiz = resolve(process.env.CVDD_RAIZ ?? process.cwd());
const { config, problemas: problemasConfig } = cargarConfig(raiz);
const entradas = config ? cargarJourneys(raiz, config) : [];

const rutaSiembra = process.env.CVDD_SIEMBRA ? resolve(process.env.CVDD_SIEMBRA) : (typeof config?.siembra === 'string' ? resolve(raiz, config.siembra) : null);

// §7.1: after each journey the runner leaves a record (build, journey fingerprint, result). `mision.mjs` only offers a
// mission whose journey passed on the same build, so a failed or skipped run replaces an earlier passing one.
const build = idBuild({ raiz });
const dirDeCorridas = dirCorridas(raiz);
const corridas = new Map(); // journey id → journey (el título de un test es solo para leer, no identifica nada)
// Lo que tardó cada paso de la corrida (journey id → [{ ancla, ms }]): la referencia de tiempo del informe de fricción (docs/cvdd.md §10).
const tiempos = new Map();
test.afterEach(async ({}, testInfo) => {
  const id = testInfo.annotations.find((a) => a.type === 'journey')?.description;
  const journey = id === undefined ? undefined : corridas.get(id);
  if (!journey) return;
  registrarCorrida({
    dir: dirDeCorridas, journey: journey.id, huella: huellaJourney(journey), build,
    resultado: testInfo.status === 'passed' ? 'passed' : (testInfo.status ?? 'failed'),
    pasos: tiempos.get(journey.id),
  });
  tiempos.delete(journey.id);
});

function falla(titulo, lineas, annotation = []) {
  test(titulo, { annotation }, () => {
    throw new Error(lineas.join('\n'));
  });
}

if (!config) {
  falla('CVDD · configuración', [`No se pudo cargar cvdd/cvdd.yaml en ${raiz}`, ...problemasConfig.map((p) => `  · ${p.mensaje}`)]);
}

let registrados = 0;
for (const entrada of entradas) {
  if (entrada.problemas.length || !entrada.journey) {
    falla(`${entrada.archivo} · journey inválido`, entrada.problemas.map((p) => `  · ${textoProblema(p)}`));
    continue;
  }
  const journey = entrada.journey;
  if (!journey.modos.includes('test')) continue;
  const plan = traducirJourney(journey);
  registrados++;
  corridas.set(plan.id, journey);
  const anotaciones = [
    { type: 'journey', description: plan.id },
    { type: 'contrato', description: `v${plan.version} · ${plan.cita}` },
  ];
  const problemas = problemasPlan(plan);
  if (problemas.length) {
    falla(plan.titulo, problemas, anotaciones);
    continue;
  }

  test(plan.titulo, { annotation: anotaciones }, async ({ page, baseURL }) => {
    await ejecutarJourney({
      journey,
      plan,
      entorno: process.env.CVDD_ENTORNO ?? baseURL,
      baseURL,
      produccion: config.produccion,
      rutaSiembra,
      abrir: (url) => page.goto(url),
      recorrer: async () => {
        const deLaCorrida = [];
        tiempos.set(plan.id, deLaCorrida);
        for (const paso of plan.pasos) {
          const inicioPaso = Date.now();
          const el = page.locator(paso.selector);
          await expect(el, mensajePaso(plan, paso, 'no se ve')).toBeVisible();
          if (paso.accion === 'click') await el.click();
          else if (paso.accion === 'cambio') {
            const etiqueta = await el.evaluate((n) => n.tagName.toLowerCase());
            if (etiqueta === 'select') await el.selectOption(paso.valor);
            else if (etiqueta === 'input' || etiqueta === 'textarea') await el.fill(paso.valor);
            else throw new Error(mensajePaso(plan, paso, `el evento cambio no aplica a <${etiqueta}>:`));
          }
          // `visible`: the visibility assertion above is the step.
          deLaCorrida.push({ ancla: paso.ancla, ms: Date.now() - inicioPaso });
        }

        for (const c of plan.comprobaciones) {
          const el = page.locator(c.selector);
          const msg = mensajeComprobacion(plan, c);
          // Attached first: a missing element must not make a no_contiene check pass vacuously.
          await expect(el, msg).toBeAttached();
          if (c.tipo === 'contiene') await expect(el, msg).toContainText(c.texto);
          else await expect(el, msg).not.toContainText(c.texto);
        }
      },
    });
  });
}

if (config && registrados === 0 && !entradas.some((e) => e.problemas.length)) {
  falla('CVDD · sin journeys en modo test', [`No hay journeys con modo «test» en ${raiz}/cvdd/journeys`]);
}
