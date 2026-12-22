// Utilidades de prueba: arman un proyecto CVDD mínimo en una carpeta temporal y corren la CLI real.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = join(RAIZ, 'skills', 'cvdd', 'scripts', 'cvdd.mjs');
export const EJEMPLO = join(RAIZ, 'ejemplos', 'distribuidora-norte');

const temporales = [];
export function limpiar() {
  for (const d of temporales.splice(0)) rmSync(d, { recursive: true, force: true });
}

export const CONTRATO_EJEMPLO = readFileSync(join(EJEMPLO, 'bcdd', 'contrato.md'), 'utf8');
// Mismo contrato, ya aprobado: sin la advertencia de «borrador».
export const CONTRATO = CONTRATO_EJEMPLO.replace('estado: borrador', 'estado: aprobado');

export const CONFIG = `cvdd: 1
contrato: bcdd/contrato.md
roles: [vendedor, encargado]
codigo: app
sin_mision:
  RN-01: "El límite lo fija Administración."
  RN-03: "Se prueba a mano."
  RN-04: "Se prueba a mano."
  RN-05: "Se prueba a mano."
`;

export const JOURNEY = `cvdd: 1
id: J-01
titulo: "Un pedido que supera el crédito espera al encargado"
rol: vendedor
contrato:
  version: 2
  req: REQ-03
  rn: [RN-02]
sello:
  RN-02: { regla: "sha256:0d21927f8dce" }
datos_origen: propuesto-por-agente
datos:
  vendedor: "Lucas Ferreyra"
  cantidad: 5
pasos:
  - ancla: btn-nuevo-pedido
    dice: "Tocá «Nuevo pedido» para empezar."
    evento: click
  - ancla: sel-comprador
    dice: "Elegí Almacén Sur. Le quedan $50.000 de crédito."
    evento: cambio
    valor: "Almacén Sur"
espera: "El pedido queda esperando la aprobación del encargado y no llega al depósito."
comprobacion:
  - ancla: estado-pedido
    contiene: "Esperando aprobación"
  - ancla: lista-deposito
    no_contiene: "Almacén Sur"
`;

export const ANCLAS = ['btn-nuevo-pedido', 'sel-comprador', 'estado-pedido', 'lista-deposito'];
export const html = (anclas = ANCLAS) =>
  `<!doctype html>\n<main>\n${anclas.map((a) => `  <div data-cvdd-id="${a}"></div>`).join('\n')}\n</main>\n`;

// Crea un proyecto en una carpeta temporal. Cada argumento reemplaza una pieza; `null` la omite.
export function proyecto({ contrato = CONTRATO, config = CONFIG, journey = JOURNEY, app = html(), extra = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cvdd-test-')));
  temporales.push(dir);
  const escribir = (rel, texto) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), texto);
  };
  if (contrato !== null) escribir('bcdd/contrato.md', contrato);
  if (config !== null) escribir('cvdd/cvdd.yaml', config);
  if (journey !== null) escribir('cvdd/journeys/vendedor/J-01.yaml', journey);
  if (app !== null) escribir('app/index.html', app);
  for (const [rel, texto] of Object.entries(extra)) escribir(rel, texto);
  return dir;
}

export function leer(dir, rel) {
  return readFileSync(join(dir, rel), 'utf8');
}

// Copia el ejemplo (contrato, config, journeys) a una carpeta temporal.
export function copiarEjemplo({ app = html(['btn-nuevo-pedido', 'sel-comprador', 'sel-producto', 'btn-enviar-pedido', 'estado-pedido', 'lista-deposito']) } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cvdd-ejemplo-')));
  temporales.push(dir);
  cpSync(join(EJEMPLO, 'bcdd'), join(dir, 'bcdd'), { recursive: true });
  cpSync(join(EJEMPLO, 'cvdd'), join(dir, 'cvdd'), { recursive: true });
  if (app !== null) {
    mkdirSync(join(dir, 'app'));
    writeFileSync(join(dir, 'app', 'index.html'), app);
  }
  return dir;
}

export function cvdd(args, cwd) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

export const lint = (dir) => cvdd(['lint', dir], RAIZ);
export const sellar = (id, dir) => cvdd(['sellar', id, dir], RAIZ);

export const CABECERA = 'CVDD lint · contrato bcdd/contrato.md v2 (aprobado) · 1 journey';
export const AVISO_PROPUESTO = '! J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.';

// Salida esperada: errores primero, después advertencias, y el resumen.
export function salida({ cabecera = CABECERA, errores = [], avisos = [AVISO_PROPUESTO] } = {}) {
  const lineas = [cabecera, ...errores.map((e) => `✖ ${e}`), ...avisos.map((a) => (a.startsWith('! ') ? a : `! ${a}`))];
  const n = (k, s, p) => `${k} ${k === 1 ? s : p}`;
  return `${lineas.join('\n')}\n\n${n(errores.length, 'error', 'errores')}, ${n(avisos.length, 'advertencia', 'advertencias')}.\n`;
}
