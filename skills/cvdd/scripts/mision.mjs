#!/usr/bin/env node
// Modo Misión de la skill CVDD (docs/cvdd.md §11.1): «prepara el entorno, la lista de misiones y el mensaje».
//   mision.mjs preparar [carpeta] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
//   mision.mjs sesion   [carpeta] [--journey J-NN]... [--max-horas H] [--receptor-host H] [--receptor-puerto P] [las mismas opciones]
//   mision.mjs registrar <archivo> [carpeta] [--corridas CARPETA]
// `preparar` no cambia nada: corre el lint, comprueba el entorno (nunca producción, §7.2) y la regla de publicación
// (§7.1: solo se ofrece la misión cuyo journey pasó en modo `test` sobre el mismo build, y mientras el contrato BCDD
// no esté en `borrador`) y arma el mensaje.
// `sesion` además crea un espacio efímero por misión con el adaptador de siembra del proyecto (con la guarda de
// producción), imprime los enlaces para el cliente y los descarta cuando termina la sesión: al apretar Enter, o con
// SIGINT (Ctrl+C), SIGTERM o SIGHUP en cualquier momento, también mientras se siembra (ahí sale con 1). Mientras se
// siembra, SIGTERM y SIGHUP (un supervisor que para el proceso y poco después lo mata) abandonan al instante: dejan de
// esperar la creación en curso, descartan lo ya creado y avisan de la creación que no se pudo confirmar. SIGINT espera
// una vez (la primera señal espera a que termine la creación en curso; una segunda, la que sea, abandona). Cada
// creación tiene un tiempo máximo (120 s; `--max-segundos-crear` o CVDD_CREAR_MAX_S, mínimo 0.001 s): pasado, se trata
// igual que una creación abandonada. Si la entrada no es una terminal (CI, `< /dev/null`), cerrarla no termina la sesión: se espera
// una señal. La sesión tiene un tiempo máximo (4 h; `--max-horas` o CVDD_SESION_MAX_H): al vencer descarta todo y sale
// con 0. Si la salida estándar se cierra (EPIPE), también después de los enlaces, descarta todo y sale con 1, sin traza.
// Sale con 0 si todo bien, 1 si no hay nada que ofrecer o algo falló, 2 por uso incorrecto. Sin dependencias.
//
// v0.3, el resultado de la misión (docs/cvdd.md §7.2, §8): `sesion` abre además un receptor HTTP local (solo módulos de Node)
// en el host y puerto que imprime, y cada enlace lleva en el fragmento la clave de la sesión, la dirección del receptor y el
// espacio de esa misión: el navegador POSTea el resultado ahí. Por si el receptor no se alcanza, el navegador siempre ofrece
// «Descargar resultado» (un JSON) que se ingresa con
//   mision.mjs registrar <archivo> [carpeta] [--corridas CARPETA]
// Las dos entradas pasan por la misma función, `registrarResultado` (lib/registrar.mjs): escribe la evidencia, el feedback o
// el reporte «no cumple» en cvdd/ (nunca sobrescribe, nunca toca bcdd/) y propone —sin darlo— el paso en BCDD. Un resultado se
// registra una sola vez (también entre el receptor y `registrar`: misma misión, persona y fecha al minuto), no puede haber empezado ni estar
// fechado antes de la sesión, la persona no puede traer `|` ni `·`, y su entorno tiene que ser
// uno donde se permite validacion y, con `--dist`, el del build que se ofreció. El receptor escucha solo en una IP concreta o
// localhost (`--receptor-host`): una dirección no especificada (escrita como se escriba), la difusión o la multidifusión es uso incorrecto (2).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirJourneys } from './bundle/bundle.mjs';
import { idBuild, validarIdBuild } from './bundle/build-id.mjs';
import { cargarFuente } from './lib/fuente.mjs';
import { cargarConfig, cargarJourneys, normalizarEntorno, RE_ID_JOURNEY } from './lib/journey.mjs';
import { lintProyecto } from './lib/lint.mjs';
import { crearReceptor, MAX_BYTES_PREDETERMINADO, validarHostReceptor } from './lib/receptor.mjs';
import { formatearRegistro, registrarResultado } from './lib/registrar.mjs';
import { dirCorridas, verificarPublicacion } from './playwright/publicacion.mjs';
import { cargarAdaptador, verificarNoProduccion } from './playwright/siembra.mjs';
import { accesoAbsoluto, urlInicio } from './playwright/traducir.mjs';

// ── Preparar ─────────────────────────────────────────────────────────────────────────────────────────────
// → { ok, raiz, entorno, entornoBuild, build, errores, avisos, misiones: [{ id, titulo, rol, ruta, huella, ok, motivo? }] }.
// `ok` es que haya al menos una misión para ofrecer y ningún error general (lint, entorno, producción).
// `entorno` es la URL del entorno de las misiones; `entornoBuild`, el NOMBRE del entorno para el que se compiló el build (staging…): lo
// dice `cvdd/misiones.json` del `--dist`, y es null sin `--dist` (o con un dist anterior que no lo traía): en ese caso solo se sabe que
// el entorno de cada resultado tiene que ser uno donde se permite validacion.
export async function prepararMisiones({ raiz, env = process.env, entorno, build, dist, corridas } = {}) {
  const errores = [];
  const avisos = [];
  const resultado = (extra = {}) => ({ ok: false, raiz, entorno: null, entornoBuild: null, build: null, errores, avisos, misiones: [], ...extra });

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

  const r = construirJourneys(raiz, { modo: 'validacion' });
  if (!r.ok) {
    errores.push(...r.problemas);
    return resultado({ entorno: destino });
  }
  const candidatas = r.journeys.filter((j) => j.modos.includes('mision'));

  // Con --dist se ofrece lo que el build de misión trae de verdad (su build y la huella de cada journey).
  let idDelBuild;
  let entornoBuild = null;
  let huellas = null;
  if (dist) {
    try {
      const m = JSON.parse(readFileSync(resolve(dist, 'cvdd', 'misiones.json'), 'utf8'));
      if (m?.cvdd !== 1 || !Array.isArray(m.journeys)) throw new Error('formato');
      idDelBuild = m.build ?? null;
      entornoBuild = normalizarEntorno(m.entorno) || null;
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
  return { ok: misiones.some((m) => m.ok), raiz, entorno: destino, entornoBuild, build: idDelBuild ?? null, errores, avisos, misiones };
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

// El enlace del cliente con lo que el navegador necesita para entregar el resultado: la dirección del receptor, la clave de la
// sesión y el espacio de esa misión. Va en el fragmento (#…): el servidor del entorno nunca lo recibe ni lo registra.
export function enlaceConReceptor(url, { receptor, token, espacio }) {
  const u = new URL(url);
  u.hash = new URLSearchParams({ 'cvdd-receptor': receptor, 'cvdd-token': token, 'cvdd-espacio': String(espacio) }).toString();
  return u.href;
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
// `abandonar` (AbortSignal): si se aborta mientras una creación sigue en curso, se deja de esperar esa creación (un
// `crear` colgado no se puede cancelar), se descartan los espacios ya creados y se lanza SesionInterrumpida con
// `sinConfirmar` (el id de la misión cuya creación no volvió): ese espacio, si llegó a existir, no se puede descartar.
// `maxSegundosCrear` (número, 120 si no se dice): si una creación no vuelve en ese tiempo se la trata como abandonada
// (mismo efecto que `abandonar`), y la SesionInterrumpida lleva `agotado` (los segundos que se esperó).
// Si una creación abandonada vuelve más tarde mientras se descartan los espacios, ese espacio también se descarta y la
// SesionInterrumpida lo dice en `tardioDescartado` (true: ya no hay nada que revisar a mano; `sinConfirmar` sigue
// siendo la misión).
// `alDescartar` (función): se llama justo antes de empezar a descartar lo creado, cuando la siembra falla o se corta.
export class SesionInterrumpida extends Error {
  constructor(descartados = 0, sinConfirmar = null, agotado = null) {
    super('la sesión se interrumpió antes de entregar los enlaces');
    this.name = 'SesionInterrumpida';
    this.descartados = descartados;
    this.sinConfirmar = sinConfirmar;
    this.agotado = agotado;
    this.tardioDescartado = false;
    // Ids de los espacios cuyo descarte falló: quedan para revisar a mano aunque la creación tardía se haya descartado.
    this.sinDescartar = [];
  }
}

const ABANDONADA = Symbol('abandonada');
const AGOTADA = Symbol('agotada');
// La promesa de una creación, ABANDONADA si se aborta `abandonar` antes de que vuelva, o AGOTADA si pasan `maxMs` sin
// que vuelva. Un fallo tardío de lo abandonado no es una excepción sin atender.
function hastaAbandono(promesa, abandonar, maxMs) {
  const p = Promise.resolve(promesa);
  p.catch(() => {});
  if (!abandonar && maxMs === undefined) return p;
  if (abandonar?.aborted) return Promise.resolve(ABANDONADA);
  return new Promise((ok, no) => {
    const abandono = () => ok(ABANDONADA);
    abandonar?.addEventListener('abort', abandono, { once: true });
    const reloj = maxMs === undefined ? null : setTimeout(() => ok(AGOTADA), maxMs);
    p.then(ok, no).finally(() => {
      clearTimeout(reloj);
      abandonar?.removeEventListener('abort', abandono);
    });
  });
}

export async function abrirSesion({ raiz, env = process.env, ids, cargar = cargarAdaptador, signal, abandonar, alDescartar, maxSegundosCrear: maxCrear = MAX_SEGUNDOS_CREAR_PREDETERMINADO, ...opciones } = {}) {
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
  // La creación abandonada que vuelve tarde: su id solo se toma si todavía hay un descarte en marcha que lo recoja.
  let tardio = null; // { id, descartado }
  let descarteCerrado = false;
  const descartar = async () => {
    const errores = [];
    const fallidos = [];
    let descartados = 0;
    while (creados.length) {
      const id = creados.pop();
      try {
        await adaptador.descartar(id);
        descartados++;
        if (tardio?.id === id) tardio.descartado = true;
      } catch (e) {
        errores.push(`no se pudo descartar el espacio ${id}: ${e.message}`);
        fallidos.push(id);
      }
    }
    descarteCerrado = true;
    return { descartados, errores, fallidos };
  };

  try {
    for (const m of elegidas) {
      if (signal?.aborted) throw new SesionInterrumpida();
      const journey = journeys.get(m.id);
      const pendiente = Promise.resolve(adaptador.crear(journey));
      const espacio = await hastaAbandono(pendiente, abandonar, Math.round(maxCrear * 1000));
      if (espacio === ABANDONADA || espacio === AGOTADA) {
        // Si vuelve tarde, mientras se descarta lo demás, también se descarta; si no, queda dicho que puede existir.
        pendiente.then((tarde) => {
          if (tarde?.id === undefined || descarteCerrado) return;
          tardio = { id: tarde.id, descartado: false };
          creados.push(tarde.id);
        }, () => {});
        throw new SesionInterrumpida(0, m.id, espacio === AGOTADA ? maxCrear : null);
      }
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
    alDescartar?.();
    const { descartados, errores, fallidos } = await descartar();
    for (const x of errores) console.warn(`CVDD: ${x}`);
    if (e instanceof SesionInterrumpida) {
      e.descartados = descartados;
      e.tardioDescartado = tardio?.descartado === true;
      e.sinDescartar = fallidos.map(String);
    }
    throw e;
  }
  return { preparacion, enlaces, descartar };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────
const SENALES = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const USO = `Uso:
  mision.mjs preparar [carpeta] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
  mision.mjs sesion [carpeta] [--journey J-NN]... [--max-horas H] [--max-segundos-crear S] [--receptor-host H] [--receptor-puerto P] [--entorno URL] [--build ID] [--dist CARPETA] [--corridas CARPETA]
  mision.mjs registrar <archivo> [carpeta] [--corridas CARPETA]
  --receptor-host H, --receptor-puerto P: dónde escucha el receptor de resultados de la sesión (127.0.0.1 y un puerto libre si no
    se dice). H tiene que ser una dirección IP concreta (no 0.0.0.0, ni 0.0.0.0/8, ni ::, escritos como se escriban, ni la difusión 255.255.255.255 ni
    la multidifusión 224.0.0.0/4 y ff00::/8) o localhost: el
    enlace de cada misión la lleva y un nombre de host no se resuelve.
  registrar: ingresa el resultado que el navegador dejó descargar («Descargar resultado») con las mismas validaciones que el
    receptor: escribe la evidencia, el feedback o el reporte «no cumple» en cvdd/ y propone el paso en BCDD, sin darlo.
  --max-horas H: tiempo máximo de la sesión, en horas (4 si no se dice; también CVDD_SESION_MAX_H). Puede llevar decimales.
  --max-segundos-crear S: tiempo máximo de cada creación de un espacio de prueba, en segundos (120 si no se dice; también
    CVDD_CREAR_MAX_S). Puede llevar decimales; mínimo 0.001. Pasado ese tiempo se deja de esperar esa creación, se descarta lo ya creado y se sale con 1.
`;

// Tope de `--max-horas`: un temporizador de Node no pasa de 2^31-1 ms (596 h); más allá se dispararía enseguida.
const MAX_HORAS_TOPE = Math.floor((2 ** 31 - 1) / 3_600_000);
export const MAX_HORAS_PREDETERMINADO = 4;

// Tiempo máximo de la sesión, en horas: la opción `--max-horas`, si no CVDD_SESION_MAX_H, si no 4. Un número decimal
// simple mayor que 0 y hasta 596; si no sirve lanza un error de una línea (uso incorrecto).
export function maxHorasSesion({ opcion, env = process.env } = {}) {
  const dado = opcion !== undefined ? { valor: opcion, origen: '--max-horas' } : env.CVDD_SESION_MAX_H?.trim() ? { valor: env.CVDD_SESION_MAX_H, origen: 'CVDD_SESION_MAX_H' } : null;
  if (!dado) return MAX_HORAS_PREDETERMINADO;
  const texto = String(dado.valor).trim();
  const horas = /^(\d+\.?\d*|\.\d+)$/.test(texto) ? Number(texto) : NaN;
  if (!(horas > 0 && horas <= MAX_HORAS_TOPE)) {
    throw new Error(`${dado.origen} «${dado.valor}» no es válido: tiene que ser un número de horas mayor que 0 y hasta ${MAX_HORAS_TOPE} (puede llevar decimales, por ejemplo 0.5).`);
  }
  return horas;
}

// Tope de `--max-segundos-crear`: el mismo límite del temporizador de Node (2^31-1 ms).
const MAX_SEGUNDOS_CREAR_TOPE = Math.floor((2 ** 31 - 1) / 1000);
export const MAX_SEGUNDOS_CREAR_PREDETERMINADO = 120;
const MAX_SEGUNDOS_CREAR_MINIMO = 0.001;

// Tiempo máximo de cada creación, en segundos: la opción `--max-segundos-crear`, si no CVDD_CREAR_MAX_S, si no 120. Un
// número decimal simple de 0.001 o más (un temporizador no distingue menos de 1 ms) y hasta 2147483; si no sirve lanza
// un error de una línea (uso incorrecto).
export function maxSegundosCrear({ opcion, env = process.env } = {}) {
  const dado = opcion !== undefined ? { valor: opcion, origen: '--max-segundos-crear' } : env.CVDD_CREAR_MAX_S?.trim() ? { valor: env.CVDD_CREAR_MAX_S, origen: 'CVDD_CREAR_MAX_S' } : null;
  if (!dado) return MAX_SEGUNDOS_CREAR_PREDETERMINADO;
  const texto = String(dado.valor).trim();
  const segundos = /^(\d+\.?\d*|\.\d+)$/.test(texto) ? Number(texto) : NaN;
  if (!(segundos >= MAX_SEGUNDOS_CREAR_MINIMO && segundos <= MAX_SEGUNDOS_CREAR_TOPE)) {
    throw new Error(`${dado.origen} «${dado.valor}» no es válido: tiene que ser un número de segundos de ${MAX_SEGUNDOS_CREAR_MINIMO} o más y hasta ${MAX_SEGUNDOS_CREAR_TOPE} (puede llevar decimales, por ejemplo 0.5).`);
  }
  return segundos;
}

// Estado del proceso CLI: la salida estándar se cerró (EPIPE), o hay que salir sin esperar a nada más.
let salidaRota = false;
let forzarSalida = false;
let alRomperSalida = () => {};
// El servidor del receptor falló después de abrir (por ejemplo, sin descriptores de archivo): la sesión se termina por el camino normal.
let alFallarElReceptor = () => {};

// Escribe en la salida estándar y dice si llegó: false si el flujo ya estaba roto o la escritura falló (EPIPE).
const escribirSalida = (texto) => new Promise((ok) => {
  if (salidaRota || process.stdout.destroyed) return ok(false);
  process.stdout.write(texto, (e) => ok(!e));
});

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const descartaron = (n) => `se ${n === 1 ? 'descartó' : 'descartaron'} ${plural(n, 'espacio', 'espacios')} de prueba`;

function leerArgumentos(args, maxPosicionales = 1) {
  const opciones = {};
  const ids = [];
  const posicionales = [];
  const conValor = { '--entorno': 'entorno', '--build': 'build', '--dist': 'dist', '--corridas': 'corridas', '--max-horas': 'maxHoras', '--max-segundos-crear': 'maxSegundosCrear', '--receptor-host': 'receptorHost', '--receptor-puerto': 'receptorPuerto', '--journey': null };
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
  if (posicionales.length > maxPosicionales) return null;
  return { opciones, ids, carpeta: posicionales[0], posicionales };
}

// `mision.mjs registrar <archivo> [carpeta] [--corridas CARPETA]`: el resultado que el navegador dejó descargar. Pasa por la misma
// `registrarResultado` que el receptor de la sesión, sin la oferta de una sesión: se comprueba contra la corrida en modo test.
function registrarDesdeArchivo(args, uso) {
  const a = leerArgumentos(args, 2);
  if (!a || a.ids.length || a.posicionales.length < 1 || Object.keys(a.opciones).some((k) => k !== 'corridas')) return uso();
  const [archivo, carpeta] = a.posicionales;
  const raiz = resolve(carpeta ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) return uso(`No existe la carpeta ${carpeta}.`);
  const falla = (motivo) => {
    process.stderr.write(`✖ No se registró nada: ${motivo}\n`);
    return 1;
  };
  const ruta = resolve(archivo);
  let texto;
  try {
    const st = statSync(ruta);
    if (!st.isFile()) return falla(`${ruta} no es un archivo.`);
    if (st.size > MAX_BYTES_PREDETERMINADO) return falla(`${ruta} tiene más de ${MAX_BYTES_PREDETERMINADO} bytes: no es un resultado de CVDD.`);
    texto = readFileSync(ruta, 'utf8');
  } catch {
    return falla(`no se pudo leer ${ruta}.`);
  }
  let resultado;
  try {
    resultado = JSON.parse(texto);
  } catch {
    return falla(`${ruta} no es JSON válido.`);
  }
  const r = registrarResultado({ raiz, resultado, env: process.env, corridas: a.opciones.corridas });
  if (!r.ok) return falla(r.motivo);
  process.stdout.write(formatearRegistro(r));
  return 0;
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
  if (cmd !== 'preparar' && cmd !== 'sesion' && cmd !== 'registrar') return uso(cmd === undefined ? '' : `Comando desconocido: «${cmd}».`);
  if (cmd === 'registrar') return registrarDesdeArchivo(resto, uso);
  const a = leerArgumentos(resto);
  const soloDeSesion = ['maxHoras', 'maxSegundosCrear', 'receptorHost', 'receptorPuerto'];
  if (!a || (cmd === 'preparar' && (a.ids.length || soloDeSesion.some((k) => a.opciones[k] !== undefined)))) return uso();
  const raiz = resolve(a.carpeta ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) return uso(`No existe la carpeta ${a.carpeta}.`);

  const { maxHoras: maxHorasDada, maxSegundosCrear: maxCrearDada, receptorHost: hostDado, receptorPuerto: puertoDado, ...opciones } = a.opciones;
  if (cmd === 'preparar') {
    try {
      const p = await prepararMisiones({ raiz, ...opciones });
      process.stdout.write(formatearPreparacion(p));
      return p.ok ? 0 : 1;
    } catch (e) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
  }

  let maxHoras;
  let maxCrear;
  try {
    maxHoras = maxHorasSesion({ opcion: maxHorasDada });
    maxCrear = maxSegundosCrear({ opcion: maxCrearDada });
  } catch (e) {
    return uso(e.message);
  }
  let hostReceptor = '127.0.0.1';
  if (hostDado !== undefined) {
    const h = validarHostReceptor(hostDado);
    if (!h.ok) return uso(`--receptor-host «${hostDado}» no es válido: ${h.motivo}`);
    hostReceptor = h.host;
  }
  if (puertoDado !== undefined && !(/^\d{1,5}$/.test(puertoDado) && Number(puertoDado) <= 65535)) {
    return uso(`--receptor-puerto «${puertoDado}» no es válido: tiene que ser un puerto de 0 a 65535 (0 busca uno libre).`);
  }

  // El receptor de resultados (v0.3): la clave es de esta sesión y se pierde con ella; el receptor se abre antes de sembrar
  // porque su dirección va en el enlace de cada misión, y se cierra al terminar la sesión pase lo que pase.
  const token = randomBytes(24).toString('base64url');
  // Un resultado no puede ser anterior al inicio de la sesión que lo ofreció (S10).
  const desde = new Date();
  const receptor = crearReceptor({
    token,
    origenes: [],
    registrar: (resultado, oferta) => registrarResultado({ raiz, resultado, oferta: { ...oferta, desde }, env: process.env }),
    alRegistrar: (r) => { escribirSalida(`\n${formatearRegistro(r)}`); },
    alError: (e) => alFallarElReceptor(e),
  });
  let direccion;
  try {
    direccion = await receptor.iniciar({ host: hostReceptor, puerto: puertoDado === undefined ? 0 : Number(puertoDado) });
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
  try {
    return await sesionEnCurso({ raiz, a, opciones, maxHoras, maxCrear, receptor, direccion, token });
  } finally {
    await receptor.cerrar();
  }
}

// La sesión con el receptor ya abierto: siembra, entrega los enlaces, espera el final y descarta.
async function sesionEnCurso({ a, opciones, raiz, maxHoras, maxCrear, receptor, direccion, token }) {
  // Las señales se atienden desde antes de crear el primer espacio, y siguen atendidas hasta salir. Fases:
  //   sembrando   · SIGTERM y SIGHUP abandonan al instante: dejan de esperar la creación en curso (`crear` puede estar
  //                 colgado), descartan lo ya creado y salen. SIGINT pide parar: se espera a que termine la creación en
  //                 curso (se avisa) y se descarta; una segunda señal, la que sea, abandona como las anteriores.
  //   sesion      · enlaces entregados; la señal termina la sesión.
  //   descartando · una señal más no corta el descarte (se avisa: «Ya se están descartando…»).
  let fase = 'sembrando';
  const control = new AbortController();
  alRomperSalida = () => control.abort();
  let receptorRoto = false;
  alFallarElReceptor = (e) => {
    if (receptorRoto) return;
    receptorRoto = true;
    process.stderr.write(`CVDD: el receptor de resultados falló: ${e?.code ?? e?.message ?? e}. Se termina la sesión: se descartan los espacios de prueba.\n`);
    control.abort();
  };
  const abandono = new AbortController();
  let recibida = null;
  let abandonoPor = null;
  for (const senal of SENALES) {
    process.on(senal, () => {
      if (fase === 'descartando' || (fase === 'sesion' && recibida)) {
        process.stderr.write('Ya se están descartando los espacios de prueba: esperá a que termine.\n');
      } else if (!recibida) {
        recibida = senal;
        control.abort();
        if (fase === 'sembrando' && senal !== 'SIGINT') {
          abandonoPor = senal;
          abandono.abort();
        } else if (fase === 'sembrando') process.stderr.write(`Recibí ${senal}: la siembra se detiene en cuanto termine la creación en curso y se descartan los espacios ya creados. Si esa creación no termina, mandá otra señal (Ctrl+C) para dejar de esperar.\n`);
      } else if (!abandonoPor) {
        abandonoPor = senal;
        abandono.abort();
      }
    });
  }

  let sesion;
  try {
    sesion = await abrirSesion({ raiz, ids: a.ids, signal: control.signal, abandonar: abandono.signal, maxSegundosCrear: maxCrear, alDescartar: () => { fase = 'descartando'; }, ...opciones });
  } catch (e) {
    fase = 'descartando';
    if (e instanceof SesionInterrumpida && e.sinConfirmar && e.tardioDescartado) {
      // La creación abandonada volvió tarde, mientras se descartaba, y se descartó con el resto: no queda nada por revisar.
      forzarSalida = true;
      const causa = e.agotado !== null ? `La creación de la misión ${e.sinConfirmar} no respondió en ${e.agotado} s` : `Se dejó de esperar (${abandonoPor})`;
      const motivo = e.agotado !== null ? 'su creación volvió tarde y también se descartó' : 'su creación estaba en curso, volvió tarde y también se descartó';
      const cual = e.agotado !== null ? 'esa misión' : `la misión ${e.sinConfirmar}`;
      const n = e.sinDescartar.length;
      const cierre = n
        ? `, pero no se pudo descartar ${n === 1 ? '1 espacio de prueba' : `${n} espacios de prueba`} (${e.sinDescartar.join(', ')}): ${n === 1 ? 'revisalo y borralo' : 'revisalos y borralos'} a mano en el entorno de pruebas.`
        : '. No hay nada que revisar a mano.';
      process.stderr.write(`${causa}: ${descartaron(e.descartados)}, incluido el de ${cual}: ${motivo}${cierre}\n`);
    } else if (e instanceof SesionInterrumpida && e.agotado !== null) {
      // La creación no respondió a tiempo: igual que una abandonada, puede existir y no se puede descartar.
      forzarSalida = true;
      process.stderr.write(`La creación de la misión ${e.sinConfirmar} no respondió en ${e.agotado} s: ${descartaron(e.descartados)}, pero puede haber quedado un espacio de prueba de esa misión sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n`);
    } else if (e instanceof SesionInterrumpida && e.sinConfirmar) {
      // La creación en curso no volvió: no se sabe si el espacio existe y, si existe, no se puede descartar.
      forzarSalida = true;
      process.stderr.write(`Se dejó de esperar (${abandonoPor}): ${descartaron(e.descartados)}, pero la creación de la misión ${e.sinConfirmar} estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n`);
    } else if (e instanceof SesionInterrumpida) {
      process.stderr.write(`Interrumpido (${recibida ?? (receptorRoto ? 'falló el receptor' : 'salida cerrada')}) antes de entregar los enlaces: ${descartaron(e.descartados)}.\n`);
    } else process.stderr.write(`${e.message}\n`);
    return 1;
  }
  fase = 'sesion';
  // Lo que se ofreció (build y huella de cada misión) y el origen del entorno: con eso el receptor acepta o no un resultado.
  const huellas = new Map(sesion.preparacion.misiones.map((m) => [m.id, m.huella]));
  receptor.habilitar(
    sesion.enlaces.map((e) => ({ id: e.id, espacio: e.espacio, build: sesion.preparacion.build, huella: huellas.get(e.id), entorno: sesion.preparacion.entornoBuild })),
    { origenes: [sesion.preparacion.entorno, ...sesion.enlaces.map((e) => e.url)] },
  );
  const conClave = new Map(sesion.enlaces.map((e) => [e.id, enlaceConReceptor(e.url, { receptor: direccion.url, token, espacio: e.espacio })]));
  process.stdout.write(formatearPreparacion(sesion.preparacion, conClave));
  process.stdout.write(`\nReceptor de resultados: ${direccion.url} (solo acepta el resultado de estas misiones, con la clave de esta sesión; los enlaces la llevan).\n`);
  process.stdout.write('Si el navegador no lo alcanza, ofrece «Descargar resultado»: se registra con «mision.mjs registrar <archivo> [carpeta]».\n');
  process.stdout.write('\nApretá Enter para descartar los espacios de prueba (o Ctrl+C).\n');
  process.stdout.write(`La sesión se cierra sola a las ${maxHoras} h (--max-horas o CVDD_SESION_MAX_H).\n`);
  const esTerminal = process.stdin.isTTY === true;
  if (!esTerminal) process.stdout.write('La entrada no es una terminal: cerrarla no termina la sesión; terminala con SIGINT, SIGTERM o SIGHUP.\n');
  let vencida = false;
  await new Promise((listo) => {
    // Con la entrada cerrada nada más mantiene vivo el proceso: sin esto saldría con los espacios sin descartar.
    const vivo = setInterval(() => {}, 1 << 30);
    const tope = setTimeout(() => { vencida = true; fin(); }, Math.round(maxHoras * 3_600_000));
    const fin = () => { clearInterval(vivo); clearTimeout(tope); listo(); };
    if (control.signal.aborted) return fin();
    control.signal.addEventListener('abort', fin, { once: true });
    process.stdin.once('data', fin);
    if (esTerminal) process.stdin.once('end', fin); // Ctrl+D en una terminal
    process.stdin.resume();
  });
  fase = 'descartando';
  await receptor.cerrar();
  if (vencida) process.stdout.write(`Pasó el tiempo máximo de la sesión (${maxHoras} h): se descartan los espacios de prueba.\n`);
  const { descartados, errores } = await sesion.descartar();
  if (receptorRoto) {
    process.stderr.write(`El receptor de resultados falló: ${descartaron(descartados)}.\n`);
    for (const e of errores) process.stderr.write(`${e}\n`);
    return 1;
  }
  // Si quien lee la salida se fue después de los enlaces, esta escritura es la que falla (EPIPE): se espera su resultado.
  const entregado = !salidaRota && (await escribirSalida(`${descartaron(descartados).replace(/^s/, 'S')}.\n`));
  if (!entregado) {
    process.stderr.write(`La salida estándar se cerró antes de terminar la sesión: ${descartaron(descartados)}.\n`);
    for (const e of errores) process.stderr.write(`${e}\n`);
    return 1;
  }
  for (const e of errores) process.stderr.write(`${e}\n`);
  return errores.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  // Quien lee la salida se fue (EPIPE): sin esto Node lanza el error como excepción sin atender y sale con una traza.
  // La sesión lo toma como un pedido de terminar: descarta todo y sale con 1.
  for (const flujo of [process.stdout, process.stderr]) {
    flujo.on('error', (e) => {
      if (e?.code !== 'EPIPE' && e?.code !== 'ERR_STREAM_DESTROYED') throw e;
      if (flujo === process.stdout) {
        salidaRota = true;
        alRomperSalida();
      }
    });
  }
  principal(process.argv.slice(2)).then(
    (resultado) => {
      const codigo = salidaRota && resultado === 0 ? 1 : resultado; // lo que no se pudo entregar no salió bien
      process.exitCode = codigo;
      process.stdin.pause();
      // Una creación abandonada puede seguir viva (un socket abierto): no se espera a que termine.
      if (forzarSalida) process.exit(codigo);
    },
    (e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exitCode = 1; },
  );
}
