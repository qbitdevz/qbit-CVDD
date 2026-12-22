#!/usr/bin/env node
// Modo Misión de la skill CVDD (docs/cvdd.md §11.1): «prepara el entorno, la lista de misiones y el mensaje».
//   mision.mjs preparar [carpeta] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
//   mision.mjs sesion   [carpeta] [--journey J-NN]... [las mismas opciones]
// `preparar` no cambia nada: corre el lint, comprueba el entorno (nunca producción, §7.2) y la regla de publicación
// (§7.1: solo se ofrece la misión cuyo journey pasó en modo `test` sobre el mismo build) y arma el mensaje.
// `sesion` además crea un espacio efímero por misión con el adaptador de siembra del proyecto (con la guarda de
// producción), imprime los enlaces para el cliente y, al apretar Enter o Ctrl+C, descarta los espacios.
// Sale con 0 si todo bien, 1 si no hay nada que ofrecer o algo falló, 2 por uso incorrecto. Sin dependencias.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirBundle } from './bundle/bundle.mjs';
import { idBuild } from './bundle/build-id.mjs';
import { cargarConfig, cargarJourneys, RE_ID_JOURNEY } from './lib/journey.mjs';
import { lintProyecto } from './lib/lint.mjs';
import { dirCorridas, verificarPublicacion } from './playwright/publicacion.mjs';
import { cargarAdaptador, verificarNoProduccion } from './playwright/siembra.mjs';
import { accesoAbsoluto, urlInicio } from './playwright/traducir.mjs';

// ── Preparar ─────────────────────────────────────────────────────────────────────────────────────────────
// → { ok, raiz, entorno, build, errores, avisos, misiones: [{ id, titulo, rol, ruta, huella, ok, motivo? }] }.
// `ok` es que haya al menos una misión para ofrecer y ningún error general (lint, entorno, producción).
export async function prepararMisiones({ raiz, env = process.env, entorno, build, dist, corridas } = {}) {
  const errores = [];
  const avisos = [];
  const resultado = (extra = {}) => ({ ok: false, raiz, entorno: null, build: null, errores, avisos, misiones: [], ...extra });

  const lint = lintProyecto(raiz);
  errores.push(...lint.errores);
  avisos.push(...lint.avisos);
  if (errores.length) return resultado();

  const { config } = cargarConfig(raiz);
  const destino = (entorno ?? env.CVDD_ENTORNO?.trim()) || config.entorno_mision;
  if (!destino) {
    errores.push('falta el entorno de las misiones: «entorno_mision» en cvdd.yaml, CVDD_ENTORNO o --entorno.');
    return resultado();
  }
  // Misma guarda que la siembra y que el build (§7.2, §7.3): nunca contra producción, también al ofrecer.
  try {
    verificarNoProduccion(destino, { produccion: config.produccion, env });
  } catch (e) {
    errores.push(e.message);
    return resultado({ entorno: destino });
  }

  const r = construirBundle(raiz, { modo: 'validacion' });
  if (!r.ok) {
    errores.push(...r.problemas);
    return resultado({ entorno: destino });
  }
  const candidatas = r.bundle.journeys.filter((j) => j.modos.includes('mision'));

  // Con --dist se ofrece lo que el build de misión trae de verdad (su build y la huella de cada journey).
  let idDelBuild;
  let huellas = null;
  if (dist) {
    try {
      const m = JSON.parse(readFileSync(resolve(dist, 'cvdd', 'misiones.json'), 'utf8'));
      if (m?.cvdd !== 1 || !Array.isArray(m.journeys)) throw new Error('formato');
      idDelBuild = m.build ?? null;
      huellas = new Map(m.journeys.map((j) => [j.id, j.huella]));
    } catch {
      errores.push(`no se pudo leer cvdd/misiones.json en ${resolve(dist)}: ¿es un build de validacion?`);
      return resultado({ entorno: destino });
    }
  } else {
    idDelBuild = build ?? idBuild({ raiz, env });
  }

  const juzgables = candidatas.filter((j) => !huellas || huellas.has(j.id)).map((j) => ({ id: j.id, huella: huellas ? huellas.get(j.id) : j.huella }));
  const veredictos = new Map(verificarPublicacion({ dir: corridas ? resolve(corridas) : dirCorridas(raiz, env), build: idDelBuild, journeys: juzgables }).map((v) => [v.id, v]));
  const misiones = candidatas.map((j) => {
    const v = veredictos.get(j.id) ?? { ok: false, motivo: `${j.id}: no está en el build de misión (cvdd/misiones.json): compilalo otra vez con CVDD_MODO=validacion.` };
    return { id: j.id, titulo: j.titulo, rol: j.rol, ruta: j.ruta, huella: huellas ? huellas.get(j.id) : j.huella, ...v };
  });
  return { ok: misiones.some((m) => m.ok), raiz, entorno: destino, build: idDelBuild ?? null, errores, avisos, misiones };
}

export function mensajeCliente(misiones, enlaces = new Map()) {
  return [
    'Mensaje para el cliente:',
    '',
    '  Hola. Preparamos una prueba corta de lo que acordamos: te va a guiar paso a paso por la pantalla y, al final,',
    '  nos contás si está bien o no. Se hace con datos de prueba, no toca nada real y lleva unos minutos.',
    '',
    ...misiones.map((m) => `  · ${m.titulo}: ${enlaces.get(m.id) ?? '{enlace de la sesión}'}`),
  ].join('\n');
}

// `enlaces`: Map id → URL, cuando ya hay sesión; si no, el mensaje lleva el lugar del enlace.
export function formatearPreparacion(p, enlaces) {
  const lineas = [['CVDD misión', p.entorno && `entorno ${p.entorno}`, p.build && `build ${p.build}`].filter(Boolean).join(' · ')];
  for (const e of p.errores) lineas.push(`✖ ${e}`);
  for (const a of p.avisos) lineas.push(`! ${a}`);
  for (const m of p.misiones) lineas.push(m.ok ? `✔ ${m.id} · ${m.titulo} · ${m.rol}` : `✖ ${m.motivo}`);
  const listas = p.misiones.filter((m) => m.ok);
  if (p.misiones.length) {
    const no = p.misiones.length - listas.length;
    lineas.push('', `${listas.length} ${listas.length === 1 ? 'misión lista' : 'misiones listas'} para ofrecer, ${no} ${no === 1 ? 'que no se ofrece' : 'que no se ofrecen'}.`);
  }
  if (listas.length) lineas.push('', mensajeCliente(listas, enlaces));
  return `${lineas.join('\n')}\n`;
}

// ── Sesión ───────────────────────────────────────────────────────────────────────────────────────────────
// Crea un espacio efímero por misión (adaptador de siembra del proyecto, con la guarda de producción) y arma el enlace
// del cliente: el acceso del espacio, la ruta del journey y `cvdd=J-NN`. → { preparacion, enlaces, descartar }.
// `descartar()` borra los espacios y se puede llamar más de una vez; si algo falla a medio camino, los que ya se
// crearon se descartan antes de lanzar el error.
export async function abrirSesion({ raiz, env = process.env, ids, cargar = cargarAdaptador, ...opciones } = {}) {
  const preparacion = await prepararMisiones({ raiz, env, ...opciones });
  const ofrecidas = preparacion.misiones.filter((m) => m.ok);
  if (!ofrecidas.length) {
    throw new Error(['no hay ninguna misión para ofrecer:', ...preparacion.errores.map((e) => `  · ${e}`), ...preparacion.misiones.map((m) => `  · ${m.motivo}`)].join('\n'));
  }
  for (const id of ids ?? []) {
    const m = preparacion.misiones.find((x) => x.id === id);
    if (!m) throw new Error(`${id}: no hay una misión con ese id entre las que se ofrecen.`);
    if (!m.ok) throw new Error(m.motivo);
  }
  const elegidas = ids?.length ? ofrecidas.filter((m) => ids.includes(m.id)) : ofrecidas;

  const { config } = cargarConfig(raiz);
  const ruta = env.CVDD_SIEMBRA ? resolve(env.CVDD_SIEMBRA) : typeof config.siembra === 'string' && config.siembra.trim() ? resolve(raiz, config.siembra) : null;
  if (!ruta) throw new Error('falta el adaptador de siembra («siembra» en cvdd.yaml o CVDD_SIEMBRA): cada misión usa su espacio efímero (docs/cvdd.md §7.2).');

  const adaptador = await cargar({ ruta, entorno: preparacion.entorno, produccion: config.produccion, env });
  const journeys = new Map(cargarJourneys(raiz, config).filter((e) => e.journey).map((e) => [e.journey.id, e.journey]));
  const creados = [];
  const enlaces = [];
  const descartar = async () => {
    const errores = [];
    let descartados = 0;
    while (creados.length) {
      const id = creados.pop();
      try {
        await adaptador.descartar(id);
        descartados++;
      } catch (e) {
        errores.push(`no se pudo descartar el espacio ${id}: ${e.message}`);
      }
    }
    return { descartados, errores };
  };

  try {
    for (const m of elegidas) {
      const journey = journeys.get(m.id);
      const espacio = await adaptador.crear(journey);
      creados.push(espacio.id);
      accesoAbsoluto(espacio.acceso);
      verificarNoProduccion(espacio.acceso, { produccion: config.produccion, env });
      const url = new URL(urlInicio(journey.ruta, espacio.acceso));
      url.searchParams.set('cvdd', m.id);
      enlaces.push({ id: m.id, titulo: m.titulo, url: url.href, espacio: espacio.id });
    }
  } catch (e) {
    const { errores } = await descartar();
    for (const x of errores) console.warn(`CVDD: ${x}`);
    throw e;
  }
  return { preparacion, enlaces, descartar };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────
const USO = `Uso:
  mision.mjs preparar [carpeta] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
  mision.mjs sesion [carpeta] [--journey J-NN]... [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
`;

function leerArgumentos(args) {
  const opciones = {};
  const ids = [];
  const posicionales = [];
  const conValor = { '--entorno': 'entorno', '--build': 'build', '--dist': 'dist', '--corridas': 'corridas', '--journey': null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      if (!Object.hasOwn(conValor, a) || args[i + 1] === undefined || args[i + 1].startsWith('--')) return null;
      const valor = args[++i];
      if (a === '--journey') {
        if (!RE_ID_JOURNEY.test(valor)) return null;
        ids.push(valor);
      } else opciones[conValor[a]] = valor;
    } else posicionales.push(a);
  }
  if (posicionales.length > 1) return null;
  return { opciones, ids, carpeta: posicionales[0] };
}

async function principal(argv) {
  const [cmd, ...resto] = argv;
  const uso = (motivo) => {
    process.stderr.write(`${motivo ? `${motivo}\n` : ''}${USO}`);
    return 2;
  };
  if (cmd === '-h' || cmd === '--help') {
    process.stdout.write(USO);
    return 0;
  }
  if (cmd !== 'preparar' && cmd !== 'sesion') return uso(cmd === undefined ? '' : `Comando desconocido: «${cmd}».`);
  const a = leerArgumentos(resto);
  if (!a || (cmd === 'preparar' && a.ids.length)) return uso();
  const raiz = resolve(a.carpeta ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) return uso(`No existe la carpeta ${a.carpeta}.`);

  if (cmd === 'preparar') {
    const p = await prepararMisiones({ raiz, ...a.opciones });
    process.stdout.write(formatearPreparacion(p));
    return p.ok ? 0 : 1;
  }

  let sesion;
  try {
    sesion = await abrirSesion({ raiz, ids: a.ids, ...a.opciones });
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
  process.stdout.write(formatearPreparacion(sesion.preparacion, new Map(sesion.enlaces.map((e) => [e.id, e.url]))));
  process.stdout.write('\nApretá Enter para descartar los espacios de prueba (o Ctrl+C).\n');
  await new Promise((listo) => {
    process.stdin.once('data', listo);
    process.stdin.once('end', listo);
    process.once('SIGINT', listo);
    process.once('SIGTERM', listo);
    process.stdin.resume();
  });
  const { descartados, errores } = await sesion.descartar();
  process.stdout.write(`Se ${descartados === 1 ? 'descartó' : 'descartaron'} ${descartados} ${descartados === 1 ? 'espacio' : 'espacios'} de prueba.\n`);
  for (const e of errores) process.stderr.write(`${e}\n`);
  return errores.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; process.stdin.pause(); }, (e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exitCode = 1; });
}
