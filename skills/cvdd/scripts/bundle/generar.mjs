#!/usr/bin/env node
// Receta genérica de CVDD_MODO (docs/cvdd.md §7.3) para herramientas sin el plugin de Vite (webpack, Next, esbuild):
// genera el bundle de journeys como JSON, con las mismas reglas que el plugin.
//   generar.mjs [carpeta] [--modo ayuda|validacion] [--para NOMBRE] [--salida archivo.json]
// El modo sale de --modo o de CVDD_MODO (por defecto off: no genera nada). Con `validacion` hay que decir para qué
// es el build (--para staging) y tiene que ser un entorno de la lista permitida (modo.mjs: staging, development, test,
// qa, preview, o `entornos_validacion` de cvdd.yaml); producción, un nombre desconocido o sin --para se rechazan.
// Sale con 0, 1 si el build se rechaza o los journeys no son válidos, 2 por uso incorrecto. Sin dependencias.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirBundle } from './bundle.mjs';
import { idBuild } from './build-id.mjs';
import { exigirBuild, leerModo, normalizarEntorno, verificarBuild } from './modo.mjs';

const USO = 'Uso:\n  generar.mjs [carpeta] [--modo ayuda|validacion] [--para NOMBRE] [--salida archivo.json]\n';

function leerArgumentos(args) {
  const o = {};
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const clave = { '--modo': 'modo', '--para': 'para', '--salida': 'salida' }[a];
    if (!clave || args[i + 1] === undefined || args[i + 1].startsWith('--')) return null;
    o[clave] = args[++i];
  }
  return pos.length > 1 ? null : { ...o, carpeta: pos[0] };
}

export function principal(argv, env = process.env) {
  const uso = (motivo) => {
    process.stderr.write(`${motivo ? `${motivo}\n` : ''}${USO}`);
    return 2;
  };
  const a = leerArgumentos(argv);
  if (!a) return uso();
  let modo;
  try {
    modo = leerModo(env, a.modo);
  } catch (e) {
    return uso(e.message);
  }
  const raiz = resolve(a.carpeta ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) return uso(`No existe la carpeta ${a.carpeta}.`);
  if (modo === 'off') return 0;

  let build = null;
  let entorno = null;
  try {
    verificarBuild({ modo, para: a.para, etiqueta: '--para', raiz, env });
    if (modo === 'validacion') {
      build = exigirBuild(idBuild({ raiz, env }));
      entorno = normalizarEntorno(a.para); // `verificarBuild` ya comprobó que está en la lista
    }
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
  const r = construirBundle(raiz, { modo, build, entorno });
  if (!r.ok) {
    process.stderr.write(`CVDD: los journeys no son válidos, no se generó nada:\n${r.problemas.map((p) => `  · ${p}`).join('\n')}\n`);
    return 1;
  }
  // Lo que no se entiende de los Cambios del contrato avisa por stderr y sigue (el JSON queda limpio en stdout).
  for (const a of r.avisos) process.stderr.write(`CVDD: ${a}\n`);
  const json = `${JSON.stringify(r.bundle, null, 2)}\n`;
  if (a.salida) {
    mkdirSync(dirname(resolve(a.salida)), { recursive: true });
    writeFileSync(resolve(a.salida), json);
  } else process.stdout.write(json);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = principal(process.argv.slice(2));
}
