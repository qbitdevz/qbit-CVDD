// Playwright runner for CVDD mode `test` (docs/cvdd.md §7): one @playwright/test test per journey.
// Peer dependency: @playwright/test (not a dependency of the CVDD scripts).
//
// Configuration (env, set by ejemplos/distribuidora-norte/playwright.config.mjs):
//   CVDD_RAIZ            project root that contains cvdd/ (default: current directory)
//   CVDD_SIEMBRA         absolute path of the seeding adapter (default: `siembra` of cvdd.yaml, relative to the root)
//   CVDD_ENTORNO         URL the adapter seeds (default: Playwright baseURL)
//   CVDD_URL_PRODUCCION  production URL(s); the adapter never runs against them (see siembra.mjs)
import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { cargarConfig, cargarJourneys } from '../lib/journey.mjs';
import { traducirJourney, urlInicio, mensajeComprobacion, mensajePaso } from './traducir.mjs';
import { cargarAdaptador } from './siembra.mjs';

const raiz = resolve(process.env.CVDD_RAIZ ?? process.cwd());
const { config, problemas: problemasConfig } = cargarConfig(raiz);
const entradas = config ? cargarJourneys(raiz, config) : [];

const rutaSiembra = process.env.CVDD_SIEMBRA ?? (typeof config?.siembra === 'string' ? resolve(raiz, config.siembra) : null);

function falla(titulo, lineas) {
  test(titulo, () => {
    throw new Error(lineas.join('\n'));
  });
}

if (!config) {
  falla('CVDD · configuración', [`No se pudo cargar cvdd/cvdd.yaml en ${raiz}`, ...problemasConfig.map((p) => `  · ${p.mensaje}`)]);
}

let registrados = 0;
for (const entrada of entradas) {
  if (entrada.problemas.length || !entrada.journey) {
    falla(`${entrada.archivo} · journey inválido`, entrada.problemas.map((p) => `  · ${p.mensaje}`));
    continue;
  }
  const journey = entrada.journey;
  if (!journey.modos.includes('test')) continue;
  const plan = traducirJourney(journey);
  registrados++;

  test(plan.titulo, {
    annotation: [
      { type: 'journey', description: plan.id },
      { type: 'contrato', description: `v${plan.version} · ${plan.cita}` },
    ],
  }, async ({ page, baseURL }) => {
    const entorno = process.env.CVDD_ENTORNO ?? baseURL;
    const siembra = rutaSiembra
      ? await cargarAdaptador({ ruta: rutaSiembra, entorno, produccion: config.produccion })
      : null;
    const sesion = siembra ? await siembra.crear(journey) : null;
    try {
      await page.goto(urlInicio(plan.ruta, sesion?.acceso));

      for (const paso of plan.pasos) {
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
      }

      for (const c of plan.comprobaciones) {
        const el = page.locator(c.selector);
        const msg = mensajeComprobacion(plan, c);
        // Attached first: a missing element must not make a no_contiene check pass vacuously.
        await expect(el, msg).toBeAttached();
        if (c.tipo === 'contiene') await expect(el, msg).toContainText(c.texto);
        else await expect(el, msg).not.toContainText(c.texto);
      }
    } finally {
      if (sesion) await siembra.descartar(sesion.id);
    }
  });
}

if (config && registrados === 0 && !entradas.some((e) => e.problemas.length)) {
  falla('CVDD · sin journeys en modo test', [`No hay journeys con modo «test» en ${raiz}/cvdd/journeys`]);
}
