#!/usr/bin/env node
// CVDD: lint y sello de journeys. Sin dependencias. Node 20+.
//   cvdd lint [carpeta]
//   cvdd sellar J-NN [carpeta]
//   cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]
//   cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]
// `lint` sale con 1 si hay errores (las advertencias no cortan). `sellar` sale con 1 si no puede sellar. `informe`
// (docs/cvdd.md §11.1: cobertura, vencidos, resultados de las misiones y fricción) solo lee; sale con 1 si no puede leer el
// proyecto o el archivo de `--eventos` (lo que exportó PostHog, §10: sin red, el informe no llama a ningún servicio).
// 2 = uso incorrecto. La carpeta por defecto es la actual (la que contiene cvdd/ y bcdd/).
// `agente` (v0.5, docs/cvdd.md §11.1): un modelo con navegador intenta la misión leyendo solo el texto del journey; solo a mano (con CI no
// corre), nunca contra producción; el veredicto lo da CVDD. Está en scripts/agente.mjs (`cvdd agente --help`).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { RE_ID_JOURNEY } from './lib/journey.mjs';
import { EventosError, leerEventos, MAX_BYTES } from './lib/friccion.mjs';
import { construirInforme, formatearInforme } from './lib/informe.mjs';
import { formatear, lintProyecto } from './lib/lint.mjs';
import { sellar } from './lib/sellar.mjs';

const USO = 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]\n  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]\n';

function usoIncorrecto(motivo) {
  process.stderr.write(`${motivo ? `${motivo}\n` : ''}${USO}`);
  process.exit(2);
}

function carpeta(arg) {
  const dir = resolve(arg ?? process.cwd());
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`No existe la carpeta ${arg}.\n`);
    process.exit(2);
  }
  return dir;
}

const [cmd, ...args] = process.argv.slice(2);

if (cmd === '-h' || cmd === '--help') {
  process.stdout.write(USO);
} else if (cmd === 'lint') {
  if (args.length > 1 || args[0]?.startsWith('-')) usoIncorrecto();
  const res = lintProyecto(carpeta(args[0]));
  process.stdout.write(formatear(res));
  process.exitCode = res.errores.length ? 1 : 0;
} else if (cmd === 'sellar') {
  const [id, dir, ...resto] = args;
  if (!id || !RE_ID_JOURNEY.test(id) || resto.length || dir?.startsWith('-')) usoIncorrecto();
  const r = sellar(carpeta(dir), id);
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  process.exitCode = r.codigo;
} else if (cmd === 'informe') {
  let json = false;
  let archivoEventos;
  let carpetaCorridas;
  const resto = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--eventos' || a === '--corridas') {
      const valor = args[++i];
      if (valor === undefined || valor.startsWith('--')) usoIncorrecto();
      if (a === '--eventos') archivoEventos = valor; else carpetaCorridas = valor;
    } else if (a.startsWith('-')) usoIncorrecto();
    else resto.push(a);
  }
  if (resto.length > 1) usoIncorrecto();
  const dir = carpeta(resto[0]);
  let eventos = null;
  if (archivoEventos !== undefined) {
    try {
      const ruta = resolve(archivoEventos);
      // El tope se mira antes de leer: un archivo enorme no se carga entero en memoria para rechazarlo.
      if (statSync(ruta).size > MAX_BYTES) throw new EventosError('el archivo pesa más de 100 MB: exportá un período más corto');
      eventos = { archivo: basename(archivoEventos), ...leerEventos(readFileSync(ruta, 'utf8')) };
    } catch (e) {
      process.stderr.write(`✖ No se pudo leer --eventos ${archivoEventos}: ${e instanceof EventosError ? e.message : (e.code ?? e.message)}\n`);
      process.exit(1);
    }
  }
  const informe = construirInforme(dir, { eventos, corridas: carpetaCorridas === undefined ? null : resolve(carpetaCorridas) });
  process.stdout.write(json ? `${JSON.stringify(informe, null, 2)}\n` : formatearInforme(informe));
  process.exitCode = informe.proyecto ? 0 : 1;
} else if (cmd === 'agente') {
  // Se carga solo acá: el agente trae el navegador y el proveedor, y `lint`, `sellar` e `informe` no los necesitan.
  const { principal, salidaForzada } = await import('./agente.mjs');
  // Quien lee la salida se fue (EPIPE): sin esto Node lanza el error como excepción sin atender.
  for (const flujo of [process.stdout, process.stderr]) flujo.on('error', (e) => { if (e?.code !== 'EPIPE') throw e; });
  const codigo = await principal(args);
  process.exitCode = codigo;
  // Una creación abandonada puede seguir viva (un socket abierto): no se espera a que termine.
  if (salidaForzada()) process.exit(codigo);
} else if (cmd === undefined) {
  usoIncorrecto();
} else {
  usoIncorrecto(`Comando desconocido: «${cmd}».`);
}
