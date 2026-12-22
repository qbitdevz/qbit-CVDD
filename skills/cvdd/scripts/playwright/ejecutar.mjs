// Runner sequence for one journey, without Playwright so it can be tested with node --test:
//   guard (environment and baseURL) → adapter → guard on the adapter's `acceso` → navigation URL
//   (guarded) → journey steps and checks → cleanup of the ephemeral tenant.
// docs/cvdd.md §7.2: the runner never runs against production, with or without a seeding adapter.
import { cargarAdaptador, verificarNoProduccion } from './siembra.mjs';
import { accesoAbsoluto, problemasPlan, urlInicio } from './traducir.mjs';

// Absolute URL the browser opens. It is checked here, the one place that knows the final address: the
// guard sees it as the browser would. It always stays on the origin of `acceso` (or, without an adapter,
// of the environment) because `rutaDelSitio` (traducir.mjs) cuts every `ruta` down to a path of the site.
export function urlDeNavegacion({ ruta, acceso, base, produccion, env }) {
  const url = new URL(urlInicio(ruta, acceso), acceso ?? base).href;
  verificarNoProduccion(url, { produccion, env });
  return url;
}

// `abrir(url)` navigates, `recorrer()` runs steps and checks (both supplied by the Playwright spec).
// `cargar` loads the project adapter (cargarAdaptador by default); `avisar` reports a cleanup error
// that must not hide the rule failure.
export async function ejecutarJourney({
  plan, entorno, baseURL, produccion, env = process.env, rutaSiembra, journey,
  abrir, recorrer, cargar = cargarAdaptador, avisar = console.warn,
}) {
  // The journey drives a browser that clicks and submits: never against production, even with no
  // seeding adapter. Both the seeded environment and the address the browser opens are checked,
  // before anything else (nothing is loaded, created or opened).
  for (const url of new Set([entorno, ...(baseURL ? [baseURL] : [])])) {
    verificarNoProduccion(url, { produccion, env });
  }

  const problemas = problemasPlan(plan);
  if (problemas.length) throw new Error(problemas.join('\n'));

  const siembra = rutaSiembra ? await cargar({ ruta: rutaSiembra, entorno, produccion, env }) : null;
  const sesion = siembra ? await siembra.crear(journey) : null;
  let fallo = null;
  try {
    if (sesion) {
      accesoAbsoluto(sesion.acceso); // a clear message before the guard reads it as an invalid environment
      verificarNoProduccion(sesion.acceso, { produccion, env });
    }
    await abrir(urlDeNavegacion({ ruta: plan.ruta, acceso: sesion?.acceso, base: baseURL ?? entorno, produccion, env }));
    await recorrer();
  } catch (e) {
    fallo = e;
    throw e;
  } finally {
    if (sesion) {
      try {
        await siembra.descartar(sesion.id);
      } catch (e) {
        // The rule failure is the runner's main output: a cleanup error must not replace it.
        if (!fallo) throw e;
        avisar(`CVDD: no se pudo descartar el espacio ${sesion.id}: ${e.message}`);
      }
    }
  }
}
