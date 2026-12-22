// Plugin de Vite `cvdd()` (docs/cvdd.md §7.3). Con la variable de compilación `CVDD_MODO` (off | ayuda | validacion):
//   · define la constante `__CVDD_MODO__`, que el código de la aplicación usa para cargar CVDD con importación dinámica:
//         if (__CVDD_MODO__ !== 'off') import('virtual:cvdd');
//     con `off` esa rama es código muerto y no queda nada de CVDD en el bundle;
//   · entrega los journeys del proyecto como el módulo virtual `virtual:cvdd` (validados: uno inválido corta el build);
//   · se niega a compilar `validacion` salvo para un entorno de la lista permitida (modo.mjs), antes de generar nada.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirBundle } from '../bundle/bundle.mjs';
import { idBuild, validarIdBuild } from '../bundle/build-id.mjs';
import { exigirBuild, leerModo, MODOS_CVDD, normalizarEntorno, verificarBuild } from '../bundle/modo.mjs';

export { leerModo, MODOS_CVDD };
export const CONSTANTE = '__CVDD_MODO__';
const RUNTIME = fileURLToPath(new URL('../../runtime/', import.meta.url));
const VIRTUAL = 'virtual:cvdd';
const RESUELTO = `\0${VIRTUAL}`;
// Los módulos del runtime, con el mismo prefijo: el proyecto no necesita saber dónde está instalada la skill.
const RUNTIME_VIRTUAL = {
  [`${VIRTUAL}/tour`]: 'tour.mjs',
  [`${VIRTUAL}/mision`]: 'mision.mjs',
  [`${VIRTUAL}/arranque`]: 'arranque.mjs',
  [`${VIRTUAL}/arranque-mision`]: 'arranque-mision.mjs',
  [`${VIRTUAL}/telemetria`]: 'telemetria.mjs',
};

// El `mode` de Vite es el nombre del entorno del build: `validacion` solo compila para los de la lista de modo.mjs
// (staging, development, test, qa, preview o `entornos_validacion` de cvdd.yaml), así que «production» (el `mode` de
// `vite build` sin --mode) y todo lo demás se rechaza. `esProduccion({ mode, command })` puede sumar rechazos (un
// `mode` permitido que en este proyecto es producción), nunca levantarlos, y tiene que devolver true o false.
const esProduccionPorDefecto = ({ mode }) => mode === 'production';

// JSON que también es JavaScript válido en cualquier motor: U+2028 y U+2029 se escapan.
const aJs = (v) => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// `off`: nada. `ayuda`: el tour, y solo si cvdd.yaml lo pide la telemetría y si hay Cambios que citan un journey las novedades.
// `validacion`: además la misión (y su arranque). Cada pieza se importa solo cuando el modo la usa: el bundle de producción no
// lleva misión, comprobaciones, contrato, datos, sello ni transporte (docs/cvdd.md §7.3).
function moduloVirtual(modo, bundle) {
  if (modo === 'off') return 'export {};\n';
  const mision = modo === 'validacion';
  const telemetria = Boolean(bundle.telemetria);
  const novedades = Boolean(bundle.novedades);
  return [
    `import { iniciarTour } from '${VIRTUAL}/tour';`,
    ...(mision ? [`import { iniciarMision } from '${VIRTUAL}/mision';`, `import { crearMision } from '${VIRTUAL}/arranque-mision';`] : []),
    ...(telemetria ? [`import { crearTelemetria } from '${VIRTUAL}/telemetria';`] : []),
    `import { arrancar } from '${VIRTUAL}/arranque';`,
    `export const modo = ${aJs(modo)};`,
    `export const build = ${aJs(bundle.build)};`,
    ...(mision ? [`export const entorno = ${aJs(bundle.entorno)};`] : []),
    `export const journeys = ${aJs(bundle.journeys)};`,
    ...(novedades ? [`export const novedades = ${aJs(bundle.novedades)};`] : []),
    `export { iniciarTour${mision ? ', iniciarMision' : ''} };`,
    ...(telemetria ? [`const telemetria = crearTelemetria({ proveedor: ${aJs(bundle.telemetria.proveedor)} });`] : []),
    ...(mision ? [`const mision = crearMision({ build, entorno, journeys, iniciarMision, ${telemetria ? 'telemetria' : 'telemetria: null'} });`] : []),
    `arrancar({ modo, build, ${mision ? 'entorno, ' : ''}journeys, iniciarTour${novedades ? ', novedades' : ''}${telemetria ? ', telemetria' : ''}${mision ? ', mision' : ''} });`,
    '',
  ].join('\n');
}

export function cvdd({ raiz = process.cwd(), modo, build, entorno, esProduccion = esProduccionPorDefecto, env = process.env } = {}) {
  let efectivo = null; // modo resuelto en `config`
  let bundle = null;
  const avisos = [];

  return {
    name: 'cvdd',

    // Todo lo que puede cortar el build se decide aquí: antes de que Vite genere un solo archivo.
    config(_usuario, { command, mode }) {
      efectivo = leerModo(env, modo);
      verificarBuild({
        modo: efectivo, para: mode, raiz, entorno, env,
        ...(efectivo === 'validacion' ? { produccion: esProduccion({ mode, command }) } : {}),
      });
      if (efectivo !== 'off') {
        const r = construirBundle(raiz, {
          modo: efectivo,
          build: efectivo === 'validacion' ? exigirBuild(build != null ? validarIdBuild(build, 'opción build') : idBuild({ raiz, env })) : null,
          // El entorno del build (el `mode` de Vite, ya aceptado por `verificarBuild`): va en la evidencia de cada misión.
          entorno: efectivo === 'validacion' ? normalizarEntorno(mode) : null,
        });
        if (!r.ok) throw new Error(`CVDD: los journeys no son válidos, no se generó nada:\n${r.problemas.map((p) => `  · ${p}`).join('\n')}`);
        bundle = r.bundle;
        // Lo que no se entiende de los Cambios del contrato avisa y sigue: nunca corta el build.
        avisos.push(...r.avisos.map((a) => `CVDD: ${a}`));
        if (bundle.journeys.length === 0) {
          avisos.push(efectivo === 'validacion'
            ? 'CVDD: no hay ningún journey con modo «mision» ni «ayuda»: el bundle va vacío.'
            : 'CVDD: no hay ningún journey con modo «ayuda»: el bundle va vacío.');
        }
      }
      return { define: { [CONSTANTE]: JSON.stringify(efectivo) } };
    },

    configResolved(resuelta) {
      for (const a of avisos.splice(0)) resuelta.logger.warn(a);
    },

    resolveId(fuente, importador) {
      if (fuente === VIRTUAL) return RESUELTO;
      if (Object.hasOwn(RUNTIME_VIRTUAL, fuente)) return join(RUNTIME, RUNTIME_VIRTUAL[fuente]);
      // `driver.js` (dependencia par del proyecto) se busca primero donde el proyecto la instaló, aunque la skill
      // esté instalada en otra carpeta; si el proyecto no la tiene, sigue la resolución normal.
      if (importador?.startsWith(RUNTIME) && /^driver\.js(\/|$)/.test(fuente) && this?.resolve) {
        return this.resolve(fuente, join(raiz, 'package.json'), { skipSelf: true }).then((r) => r ?? null);
      }
      return null;
    },

    load(id) {
      if (id === RESUELTO) return moduloVirtual(efectivo ?? leerModo(env, modo), bundle);
      return null;
    },

    // El build de misión deja constancia de qué se ofrece y para qué entorno se compiló: `cvdd/misiones.json` (lo lee
    // `mision.mjs preparar --dist`, y la sesión compara con él el entorno de cada resultado).
    generateBundle() {
      if (efectivo !== 'validacion' || !bundle) return;
      const misiones = bundle.journeys.filter((j) => j.modos.includes('mision')).map(({ id, huella }) => ({ id, huella }));
      this.emitFile({ type: 'asset', fileName: 'cvdd/misiones.json', source: `${JSON.stringify({ cvdd: 1, modo: efectivo, build: bundle.build, entorno: bundle.entorno, journeys: misiones }, null, 2)}\n` });
    },
  };
}

export default cvdd;
