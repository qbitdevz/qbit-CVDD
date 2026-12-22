// Compila la demo con Vite y la sirve junto con la API de espacios de prueba (docs/cvdd.md §7.2).
//   node ejemplos/distribuidora-norte/servir.mjs     (PORT, HOST: 4173, 127.0.0.1)
// CVDD_MODO: por defecto «validacion» (se pueden abrir las misiones con ?cvdd=J-01); MODO: el mode de Vite (por
// defecto «staging», porque «production» no admite validacion); CVDD_SALIDA: carpeta de salida (por defecto dist/).
import { build } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearServidor } from './app/server.mjs';

const RAIZ = dirname(fileURLToPath(import.meta.url));
const salida = resolve(process.env.CVDD_SALIDA ?? resolve(RAIZ, 'dist'));
process.env.CVDD_MODO ??= 'validacion';

await build({
  configFile: resolve(RAIZ, 'vite.config.mjs'),
  mode: process.env.MODO ?? 'staging',
  logLevel: 'warn',
  build: { outDir: salida },
});

const puerto = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';
crearServidor({ dir: salida }).listen(puerto, host, () => {
  console.log(`Distribuidora Norte (demo, CVDD_MODO=${process.env.CVDD_MODO}) en http://${host}:${puerto}`);
});
