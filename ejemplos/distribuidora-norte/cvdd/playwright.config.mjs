// Playwright config for the Distribuidora Norte example (docs/cvdd.md §7, mode `test`).
//
//   npx playwright test -c ejemplos/distribuidora-norte/cvdd/playwright.config.mjs
//
// Journeys root (the folder that contains cvdd/): env CVDD_RAIZ (relative to the current
// directory) or the `raiz` option of crearConfig(); default: the folder above this one.
// The static demo server is started on PORT (default 4173) and seeded through cvdd/siembra.mjs.
import { defineConfig } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url)); // …/cvdd
const PROYECTO = resolve(AQUI, '..');

export function crearConfig({ raiz = process.env.CVDD_RAIZ ? resolve(process.env.CVDD_RAIZ) : PROYECTO, puerto = Number(process.env.PORT ?? 4173) } = {}) {
  const baseURL = `http://127.0.0.1:${puerto}`;
  // Workers inherit the environment of this process, and the runner reads it from there.
  process.env.CVDD_RAIZ = raiz;
  process.env.CVDD_SIEMBRA ??= resolve(AQUI, 'siembra.mjs');
  return defineConfig({
    testDir: resolve(AQUI, '../../../skills/cvdd/scripts/playwright'),
    testMatch: '*.spec.mjs',
    fullyParallel: true,
    retries: 0,
    reporter: [['list']],
    use: { baseURL },
    webServer: {
      // Compila la demo con Vite (CVDD_MODO=validacion, mode staging) y la sirve; los journeys no usan el runtime.
      command: `node ${JSON.stringify(resolve(PROYECTO, 'servir.mjs'))}`,
      cwd: PROYECTO,
      env: { PORT: String(puerto), HOST: '127.0.0.1' },
      url: baseURL,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
  });
}

export default crearConfig();
