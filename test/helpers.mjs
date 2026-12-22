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

// cvdd.yaml de prueba: `fuente` es lo único que cambia entre los modos.
const CONFIG_ROLES = `roles: [vendedor, encargado]
codigo: app
sin_mision:
  RN-01: "El límite lo fija Administración."
  RN-03: "Se prueba a mano."
  RN-04: "Se prueba a mano."
  RN-05: "Se prueba a mano."
`;
// `fuente` es un texto YAML ya armado, con salto final (vacío = sin fuente).
export const configCon = (fuente) => `cvdd: 1\n${fuente}${CONFIG_ROLES}`;
export const CONFIG = configCon('fuente: { tipo: bcdd, contrato: bcdd/contrato.md }\n');
export const CONFIG_PROPIA = configCon('fuente: { tipo: propia, reglas: cvdd/reglas.md }\n');

// reglas.md del modo propio: la misma tabla que la sección 3 de BCDD, con las mismas RN que el contrato de ejemplo.
export const REGLAS = `---
cvdd-reglas: 1
version: 2
---

# Reglas del negocio — Pedidos Distribuidora Norte

## Reglas del negocio

| ID | Regla | Ejemplo | Estado | Fuente |
|---|---|---|---|---|
| RN-01 | Cada comprador tiene un límite de crédito que fija Administración. | — | Acordada | Marta Gómez · 2026-03-03 |
| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | — | Acordada | Marta Gómez · 2026-03-17 |
| RN-03 | Si el encargado rechaza un pedido, tiene que indicar el motivo y el vendedor lo recibe. | — | Acordada | Marta Gómez · 2026-03-17 |
| RN-04 | No se puede pedir más cantidad que el stock disponible; no hay pedidos a futuro. | — | Acordada | Marta Gómez · 2026-03-03 |
| RN-05 | Solo los vendedores cargan pedidos, y cada uno ve únicamente a sus propios compradores. | — | Acordada | Marta Gómez · 2026-03-03 |
| RN-06 | Un pedido ya despachado no se modifica; se corrige con un pedido nuevo. | — | A confirmar | equipo |
| RN-07 | Plazo máximo para que el encargado responda una aprobación: a definir. | — | A confirmar | Marta Gómez · 2026-03-17 |

## Cambios

- 2026-03-17 · RN-02 · el encargado frena el pedido en vez de recibir un aviso · confirmó Marta Gómez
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

// El mismo journey sin `contrato.req`: en el modo propio no hay requisitos.
export const JOURNEY_PROPIA = JOURNEY.replace('  req: REQ-03\n', '');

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

// Proyecto en modo propio: reglas.md en lugar del contrato BCDD.
export function proyectoPropio({ reglas = REGLAS, config = CONFIG_PROPIA, journey = JOURNEY_PROPIA, app = html(), extra = {} } = {}) {
  return proyecto({ contrato: null, config, journey, app, extra: { ...(reglas === null ? {} : { 'cvdd/reglas.md': reglas }), ...extra } });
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
export const CABECERA_PROPIA = 'CVDD lint · reglas cvdd/reglas.md v2 · 1 journey';
export const AVISO_PROPUESTO_PROPIA = '! J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en cvdd/reglas.md.';
export const AVISO_PROPUESTO = '! J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.';

// Salida esperada: errores primero, después advertencias, y el resumen.
export function salida({ cabecera = CABECERA, errores = [], avisos = [AVISO_PROPUESTO] } = {}) {
  const lineas = [cabecera, ...errores.map((e) => `✖ ${e}`), ...avisos.map((a) => (a.startsWith('! ') ? a : `! ${a}`))];
  const n = (k, s, p) => `${k} ${k === 1 ? s : p}`;
  return `${lineas.join('\n')}\n\n${n(errores.length, 'error', 'errores')}, ${n(avisos.length, 'advertencia', 'advertencias')}.\n`;
}
