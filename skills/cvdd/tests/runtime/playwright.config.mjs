// Pruebas del runtime en un navegador real: el tour y la misión sobre la demo de Distribuidora Norte.
//   npx playwright test -c skills/cvdd/tests/runtime/playwright.config.mjs
// Cada archivo compila la demo con Vite en una carpeta temporal y la sirve en un puerto libre: no hace falta webServer.
import { defineConfig } from '@playwright/test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  testDir: dirname(fileURLToPath(import.meta.url)),
  testMatch: '*.spec.mjs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 30_000,
});
