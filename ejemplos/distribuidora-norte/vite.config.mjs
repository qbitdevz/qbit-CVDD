// Build de la demo de Distribuidora Norte con Vite (sin framework). El plugin de CVDD lee CVDD_MODO (docs/cvdd.md §7.3):
//   CVDD_MODO=off          (por defecto) la aplicación compila igual que sin CVDD
//   CVDD_MODO=ayuda        con el tour de ayuda; se puede compilar para producción
//   CVDD_MODO=validacion   con tours y misiones; solo para staging: vite build --mode staging
// `vite build` a secas usa mode «production»: con CVDD_MODO=validacion el plugin corta el build antes de generar nada.
import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cvdd } from '../../skills/cvdd/scripts/vite/index.mjs';

const RAIZ = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: resolve(RAIZ, 'app'),
  plugins: [cvdd({ raiz: RAIZ })],
  build: { outDir: resolve(RAIZ, 'dist'), emptyOutDir: true },
});
