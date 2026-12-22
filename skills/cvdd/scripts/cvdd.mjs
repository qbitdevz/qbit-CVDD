#!/usr/bin/env node
// CVDD: lint y sello de journeys. Sin dependencias. Node 20+.
//   cvdd lint [carpeta]
//   cvdd sellar J-NN [carpeta]
//   cvdd informe [carpeta] [--json]
// `lint` sale con 1 si hay errores (las advertencias no cortan). `sellar` sale con 1 si no puede sellar. `informe`
// (docs/cvdd.md §11.1: cobertura, vencidos, resultados de las misiones y fricción) solo lee; sale con 1 si no puede leer el
// proyecto.
// 2 = uso incorrecto. La carpeta por defecto es la actual (la que contiene cvdd/ y bcdd/).
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { RE_ID_JOURNEY } from './lib/journey.mjs';
import { construirInforme, formatearInforme } from './lib/informe.mjs';
import { formatear, lintProyecto } from './lib/lint.mjs';
import { sellar } from './lib/sellar.mjs';

const USO = 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json]\n';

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
  const json = args.includes('--json');
  const resto = args.filter((a) => a !== '--json');
  if (resto.length > 1 || resto[0]?.startsWith('-')) usoIncorrecto();
  const informe = construirInforme(carpeta(resto[0]));
  process.stdout.write(json ? `${JSON.stringify(informe, null, 2)}\n` : formatearInforme(informe));
  process.exitCode = informe.proyecto ? 0 : 1;
} else if (cmd === undefined) {
  usoIncorrecto();
} else {
  usoIncorrecto(`Comando desconocido: «${cmd}».`);
}
