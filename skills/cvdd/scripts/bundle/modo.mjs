// `CVDD_MODO` y sus reglas de build (docs/cvdd.md §7.3), compartidas por el plugin de Vite y por la receta genérica
// (generar.mjs) para webpack, Next o esbuild: una sola definición de qué se permite y dónde.
import { cargarConfig, leerEntornosValidacion, normalizarEntorno, pareceProduccion } from '../lib/journey.mjs';
import { verificarNoProduccion } from '../playwright/siembra.mjs';

export const MODOS_CVDD = ['off', 'ayuda', 'validacion'];
// Para qué entornos se puede compilar `validacion` si cvdd.yaml no dice otra cosa (`entornos_validacion`).
export const ENTORNOS_VALIDACION = ['staging', 'development', 'test', 'qa', 'preview'];
// Qué nombres parecen producción lo decide `pareceProduccion` (lib/journey.mjs), la misma regla que valida
// `entornos_validacion`: acá solo cambia el mensaje (lo que no está en la lista se rechaza igual).
export { normalizarEntorno, pareceProduccion };

// `opcion` (la de la herramienta) manda sobre la variable de entorno. Sin ninguna: off.
export function leerModo(env, opcion) {
  const crudo = (opcion ?? env.CVDD_MODO ?? '').toString().trim();
  if (crudo === '') return 'off';
  if (!MODOS_CVDD.includes(crudo)) throw new Error(`CVDD_MODO «${crudo}» no existe: usá off, ayuda o validacion.`);
  return crudo;
}

// Los entornos permitidos para `validacion` de este proyecto: los de cvdd.yaml o los de siempre. Lanza si la lista de
// cvdd.yaml no sirve (vacía, que no sea una lista o con producción): ante la duda no se compila.
export function entornosValidacion(raiz) {
  const { config } = cargarConfig(raiz);
  const { lista, problema } = leerEntornosValidacion(config?.entornos_validacion);
  if (problema) throw new Error(`CVDD_MODO=validacion: cvdd/cvdd.yaml: ${problema} No se generó nada.`);
  return lista ?? ENTORNOS_VALIDACION;
}

// Qué es un nombre de entorno para `validacion`: lo usan el build (`verificarBuild`) y el registro de un resultado
// (`registrarResultado`, que también exige que el entorno del resultado sea uno donde se permite validacion): una sola regla.
// → { nombre (recortado), normal (NFC y en minúsculas), permitido, permitidos (la lista que rige en este proyecto) }.
export function clasificarEntorno(raiz, para) {
  const permitidos = entornosValidacion(raiz);
  const nombre = typeof para === 'string' ? para.trim() : '';
  const normal = normalizarEntorno(nombre);
  return { nombre, normal, permitido: nombre !== '' && permitidos.includes(normal), permitidos };
}

// Un build de `validacion` lleva su id (la regla de publicación, §7.1, compara por él): sin id no se compila.
export function exigirBuild(id) {
  if (!id) {
    throw new Error(
      'CVDD_MODO=validacion: no se sabe cuál es el build (definí CVDD_BUILD, por ejemplo con el commit, o compilá dentro de un repositorio git con un commit): '
      + 'las misiones se ofrecen solo sobre un build identificado. No se generó nada.',
    );
  }
  return id;
}

// Lo que puede cortar un build, antes de generar un solo archivo. Solo `validacion` tiene restricciones:
//   · `para` es el nombre del entorno del build (el `mode` de Vite, o `--para` de la receta). Tiene que estar en la
//     lista permitida (staging, development, test, qa, preview, o `entornos_validacion` de cvdd.yaml), sin importar
//     mayúsculas ni espacios; vacío, ausente o desconocido se rechaza: no hay una lista de nombres de producción que
//     se pueda olvidar. `etiqueta` es cómo se llama `para` en el mensaje (`mode` o `--para`).
//   · `produccion` es lo que el proyecto declara con su propia función (`esProduccion` del plugin): si se pasa, tiene
//     que ser exactamente true o false, y true rechaza el build aunque `para` esté en la lista. Pasar `undefined`
//     cuenta como pasarlo (la función no devolvió nada); omitir la clave, no.
//   · el entorno de las misiones (`entorno`, CVDD_ENTORNO o `entorno_mision` de cvdd.yaml) no puede ser producción:
//     la misma guarda de la siembra (§7.2).
export function verificarBuild(opciones) {
  const { modo, para, etiqueta = 'mode', raiz, entorno, env = process.env } = opciones;
  if (modo !== 'validacion') return;
  if (Object.hasOwn(opciones, 'produccion') && typeof opciones.produccion !== 'boolean') {
    throw new Error(`CVDD_MODO=validacion: «esProduccion» tiene que devolver true o false y devolvió «${String(opciones.produccion)}»; sin saberlo no se compila. No se generó nada.`);
  }
  const { nombre, permitido, permitidos } = clasificarEntorno(raiz, para);
  const lista = permitidos.join(', ');
  if (nombre === '') {
    throw new Error(
      `CVDD_MODO=validacion: falta decir para qué entorno es el build (${etiqueta === '--para' ? '--para staging' : 'vite build --mode staging'}); sin saberlo no se compila. `
      + `Se permite: ${lista}. No se generó nada.`,
    );
  }
  if (opciones.produccion === true || (!permitido && pareceProduccion(nombre))) {
    throw new Error(
      `CVDD_MODO=validacion no se puede compilar para producción (${etiqueta} «${nombre}»): las misiones son para staging. `
      + 'Usá CVDD_MODO=ayuda (o off) para producción, o compilá para staging (con Vite: «vite build --mode staging»). No se generó nada.',
    );
  }
  if (!permitido) {
    throw new Error(
      `CVDD_MODO=validacion: ${etiqueta} «${nombre}» no es un entorno donde se permita validacion (se permite: ${lista}). `
      + 'Si es un entorno de pruebas, agregalo en «entornos_validacion» de cvdd.yaml. No se generó nada.',
    );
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
