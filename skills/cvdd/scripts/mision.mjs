#!/usr/bin/env node
// Modo Misión de la skill CVDD (docs/cvdd.md §11.1): «prepara el entorno, la lista de misiones y el mensaje».
//   mision.mjs preparar [carpeta] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
//   mision.mjs sesion   [carpeta] [--journey J-NN]... [las mismas opciones]
// `preparar` no cambia nada: corre el lint, comprueba el entorno (nunca producción, §7.2) y la regla de publicación
// (§7.1: solo se ofrece la misión cuyo journey pasó en modo `test` sobre el mismo build, y mientras el contrato BCDD
// no esté en `borrador`) y arma el mensaje.
// `sesion` además crea un espacio efímero por misión con el adaptador de siembra del proyecto (con la guarda de
// producción), imprime los enlaces para el cliente y los descarta cuando termina la sesión: al apretar Enter, o con
// SIGINT (Ctrl+C), SIGTERM o SIGHUP en cualquier momento, también mientras se siembra (ahí sale con 1). Si la entrada
// no es una terminal (CI, `< /dev/null`), cerrarla no termina la sesión: se espera una señal.
// Sale con 0 si todo bien, 1 si no hay nada que ofrecer o algo falló, 2 por uso incorrecto. Sin dependencias.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirBundle } from './bundle/bundle.mjs';
import { idBuild, validarIdBuild } from './bundle/build-id.mjs';
import { cargarFuente } from './lib/fuente.mjs';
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

  if (build !== undefined) validarIdBuild(build, '--build');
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
    // Con --dist manda el build del dist: un --build distinto no se calla.
    if (build !== undefined && build !== idDelBuild) {
      errores.push(`--build «${build}» no coincide con el build de --dist («${idDelBuild ?? 'desconocido'}»): usá solo --dist, o compilá y probá el build que querés ofrecer.`);
      return resultado({ entorno: destino });
    }
  } else {
    idDelBuild = build ?? idBuild({ raiz, env, corridas });
  }

  // El contrato BCDD en `borrador` no tiene nada acordado con el cliente: no se ofrece ninguna misión (el modo
  // propia, `reglas.md`, no tiene estado de contrato).
  const cargada = cargarFuente(raiz, config);
  const borrador = cargada.fuente?.borrador === true;
  const rutaContrato = cargada.fuente?.ruta;

  const juzgables = candidatas.filter((j) => !huellas || huellas.has(j.id)).map((j) => ({ id: j.id, huella: huellas ? huellas.get(j.id) : j.huella }));
  const veredictos = new Map(verificarPublicacion({ dir: corridas ? resolve(corridas) : dirCorridas(raiz, env), build: idDelBuild, journeys: juzgables }).map((v) => [v.id, v]));
  const misiones = candidatas.map((j) => {
    const base = { id: j.id, titulo: j.titulo, rol: j.rol, ruta: j.ruta, huella: huellas ? huellas.get(j.id) : j.huella };
    const no = (motivo) => ({ ...base, ok: false, motivo });
    if (borrador) return no(`${j.id}: el contrato BCDD (${rutaContrato}) está en borrador: no se ofrece la misión al cliente hasta que se apruebe.`);
    // Con --dist, el espacio y el enlace salen del journey de hoy, pero lo probado es el del build: tienen que ser el mismo.
    if (huellas?.has(j.id) && huellas.get(j.id) !== j.huella) {
      return no(`${j.id}: el journey cambió después de compilar el build (--dist): los datos de prueba y el enlace saldrían de la versión actual y no de la que se probó. Compilá otra vez con CVDD_MODO=validacion y corré los journeys sobre ese build.`);
    }
    const v = veredictos.get(j.id) ?? { ok: false, motivo: `${j.id}: no está en el build de misión (cvdd/misiones.json): compilalo otra vez con CVDD_MODO=validacion.` };
    return { ...base, ...v };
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
// `signal` (AbortSignal): si se aborta mientras se siembra, se descartan los espacios ya creados y el que estaba en
// curso en cuanto vuelva, y se lanza SesionInterrumpida (con `descartados`); no se entrega ningún enlace.
export class SesionInterrumpida extends Error {
  constructor(descartados = 0) {
    super('la sesión se interrumpió antes de entregar los enlaces');
    this.name = 'SesionInterrumpida';
    this.descartados = descartados;
  }
}

export async function abrirSesion({ raiz, env = process.env, ids, cargar = cargarAdaptador, signal, ...opciones } = {}) {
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

  if (signal?.aborted) throw new SesionInterrumpida();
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
      if (signal?.aborted) throw new SesionInterrumpida();
      const journey = journeys.get(m.id);
      const espacio = await adaptador.crear(journey);
      creados.push(espacio.id);
      accesoAbsoluto(espacio.acceso);
      verificarNoProduccion(espacio.acceso, { produccion: config.produccion, env });
      const url = new URL(urlInicio(journey.ruta, espacio.acceso));
      url.searchParams.set('cvdd', m.id);
      enlaces.push({ id: m.id, titulo: m.titulo, url: url.href, espacio: espacio.id });
    }
    // Una señal que llegó con el último espacio en curso: también se descarta.
    if (signal?.aborted) throw new SesionInterrumpida();
  } catch (e) {
    const { descartados, errores } = await descartar();
    for (const x of errores) console.warn(`CVDD: ${x}`);
    if (e instanceof SesionInterrumpida) e.descartados = descartados;
    throw e;
  }
  return { preparacion, enlaces, descartar };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────
const SENALES = ['SIGINT', 'SIGTERM', 'SIGHUP'];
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
    try {
      const p = await prepararMisiones({ raiz, ...a.opciones });
      process.stdout.write(formatearPreparacion(p));
      return p.ok ? 0 : 1;
    } catch (e) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
  }

  // Las señales se atienden desde antes de crear el primer espacio, y siguen atendidas hasta salir: una segunda señal
  // mientras se descarta no corta el descarte.
  const control = new AbortController();
  let recibida = null;
  for (const senal of SENALES) {
    process.on(senal, () => {
      if (recibida) {
        process.stderr.write('Ya se están descartando los espacios de prueba: esperá a que termine.\n');
        return;
      }
      recibida = senal;
      control.abort();
    });
  }

  let sesion;
  try {
    sesion = await abrirSesion({ raiz, ids: a.ids, signal: control.signal, ...a.opciones });
  } catch (e) {
    if (e instanceof SesionInterrumpida) {
      const n = e.descartados;
      process.stderr.write(`Interrumpido (${recibida}) antes de entregar los enlaces: se ${n === 1 ? 'descartó' : 'descartaron'} ${n} ${n === 1 ? 'espacio' : 'espacios'} de prueba.\n`);
    } else process.stderr.write(`${e.message}\n`);
    return 1;
  }
  process.stdout.write(formatearPreparacion(sesion.preparacion, new Map(sesion.enlaces.map((e) => [e.id, e.url]))));
  process.stdout.write('\nApretá Enter para descartar los espacios de prueba (o Ctrl+C).\n');
  const esTerminal = process.stdin.isTTY === true;
  if (!esTerminal) process.stdout.write('La entrada no es una terminal: cerrarla no termina la sesión; terminala con SIGINT, SIGTERM o SIGHUP.\n');
  await new Promise((listo) => {
    // Con la entrada cerrada nada más mantiene vivo el proceso: sin esto saldría con los espacios sin descartar.
    const vivo = setInterval(() => {}, 1 << 30);
    const fin = () => { clearInterval(vivo); listo(); };
    if (control.signal.aborted) return fin();
    control.signal.addEventListener('abort', fin, { once: true });
    process.stdin.once('data', fin);
    if (esTerminal) process.stdin.once('end', fin); // Ctrl+D en una terminal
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
