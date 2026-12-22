// `CVDD_MODO` y sus reglas de build (docs/cvdd.md §7.3), compartidas por el plugin de Vite y por la receta genérica
// (generar.mjs) para webpack, Next o esbuild: una sola definición de qué se permite y dónde.
import { cargarConfig } from '../lib/journey.mjs';
import { verificarNoProduccion } from '../playwright/siembra.mjs';

export const MODOS_CVDD = ['off', 'ayuda', 'validacion'];

// `opcion` (la de la herramienta) manda sobre la variable de entorno. Sin ninguna: off.
export function leerModo(env, opcion) {
  const crudo = (opcion ?? env.CVDD_MODO ?? '').toString().trim();
  if (crudo === '') return 'off';
  if (!MODOS_CVDD.includes(crudo)) throw new Error(`CVDD_MODO «${crudo}» no existe: usá off, ayuda o validacion.`);
  return crudo;
}

// Lo que puede cortar un build, antes de generar un solo archivo. Solo `validacion` tiene restricciones:
//   · `produccion` tiene que ser exactamente true o false: si la herramienta no sabe si compila para producción, no se
//     compila (falla cerrado). `mode` (opcional) es solo para el mensaje.
//   · el entorno de las misiones (`entorno`, CVDD_ENTORNO o `entorno_mision` de cvdd.yaml) no puede ser producción:
//     la misma guarda de la siembra (§7.2).
export function verificarBuild({ modo, produccion, mode, raiz, entorno, env = process.env }) {
  if (modo !== 'validacion') return;
  if (produccion === true) {
    throw new Error(
      `CVDD_MODO=validacion no se puede compilar para producción${mode ? ` (mode «${mode}»)` : ''}: las misiones son para staging. `
      + 'Usá CVDD_MODO=ayuda (o off) para producción, o compilá para staging (con Vite: «vite build --mode staging»). No se generó nada.',
    );
  }
  if (produccion !== false) {
    throw new Error('CVDD_MODO=validacion: declará si el build es para producción (--para staging o --para produccion); sin saberlo no se compila. No se generó nada.');
  }
  const { config } = cargarConfig(raiz);
  const destino = (entorno ?? env.CVDD_ENTORNO?.trim()) || config?.entorno_mision;
  if (!destino) return;
  try {
    verificarNoProduccion(destino, { produccion: config?.produccion, env });
  } catch (e) {
    throw new Error(`CVDD_MODO=validacion: ${e.message}`);
  }
}
