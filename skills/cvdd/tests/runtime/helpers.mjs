// Utilidades de las pruebas del runtime: copian el ejemplo a una carpeta temporal (fuera del repo) para no tocarlo.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const EJEMPLO = join(RAIZ_REPO, 'ejemplos', 'distribuidora-norte');

const temporales = [];
export function carpetaTemporal(prefijo = 'cvdd-rt-') {
  const dir = mkdtempSync(join(tmpdir(), prefijo));
  temporales.push(dir);
  return dir;
}
export function limpiar() {
  for (const d of temporales.splice(0)) rmSync(d, { recursive: true, force: true });
}

// Copia de lo que el proyecto tiene en el ejemplo (sin dist ni salida de Playwright). `node_modules` no se copia:
// los builds de las pruebas resuelven `vite` y `driver.js` desde el repositorio.
// Con `ejecutable: true` la copia también se puede compilar y correr: los `import` relativos a `skills/cvdd/` de sus
// .mjs pasan a rutas absolutas del repositorio y `node_modules` apunta al del repositorio.
// El contrato del ejemplo está en `borrador` (docs/cvdd.md Anexo A) y mientras lo esté no se ofrece ninguna misión
// (§7.1): las copias para pruebas de misión lo pasan a `aprobado`; `aprobado: false` deja el contrato como está.
export function copiarEjemplo({ ejecutable = false, aprobado = true } = {}) {
  const dir = carpetaTemporal();
  cpSync(EJEMPLO, dir, {
    recursive: true,
    filter: (origen) => !/[\\/](dist|node_modules|test-results|playwright-report)([\\/]|$)/.test(origen),
  });
  if (aprobado) reemplazar(dir, 'bcdd/contrato.md', 'estado: borrador', 'estado: aprobado');
  if (ejecutable) {
    symlinkSync(join(RAIZ_REPO, 'node_modules'), join(dir, 'node_modules'), 'dir');
    for (const rel of listarMjs(dir)) {
      const abs = join(dir, rel);
      const texto = readFileSync(abs, 'utf8');
      const nuevo = texto.replace(/((?:\.\.\/)+)skills\/cvdd\//g, `${RAIZ_REPO}/skills/cvdd/`);
      if (nuevo !== texto) writeFileSync(abs, nuevo);
    }
  }
  return dir;
}

function listarMjs(dir, rel = '') {
  const salida = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = join(rel, e.name);
    if (e.name === 'node_modules') continue;
    if (e.isDirectory()) salida.push(...listarMjs(dir, r));
    else if (e.name.endsWith('.mjs')) salida.push(r);
  }
  return salida;
}

export const leer = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
export function escribir(dir, rel, texto) {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, texto);
}
// Cambia un texto de un archivo y falla en voz alta si no estaba (una prueba que modifica nada no prueba nada).
export function reemplazar(dir, rel, de, a) {
  const t = leer(dir, rel);
  if (!t.includes(de)) throw new Error(`${rel} no contiene «${de}»`);
  writeFileSync(join(dir, rel), t.replace(de, a));
}
export const existe = (dir, rel) => existsSync(join(dir, rel));

// Un journey más, pasos y comprobación mínimos, con campos que se pueden pisar (YAML plano, solo para las pruebas).
export function journeyYaml({ id = 'J-02', modos, extra = '' } = {}) {
  return `cvdd: 1
id: ${id}
titulo: "Ver el estado de un pedido"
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
${modos ? `modos: [${modos.join(', ')}]\n` : ''}pasos:
  - ancla: btn-nuevo-pedido
    dice: "Tocá «Nuevo pedido»."
    evento: click
espera: "Se abre el formulario."
comprobacion:
  - ancla: estado-pedido
    contiene: "Todavía"
${extra}`;
}

// Proyecto mínimo para probar el plugin sin depender de la demo: los journeys y el contrato del ejemplo y una página
// con el único punto de contacto (§7.3): la importación dinámica detrás de la constante.
export const PUNTO_DE_CONTACTO = "if (__CVDD_MODO__ !== 'off') import('virtual:cvdd');\n";
export function proyectoMinimo({ contacto = PUNTO_DE_CONTACTO } = {}) {
  const dir = carpetaTemporal();
  for (const sub of ['cvdd', 'bcdd']) cpSync(join(EJEMPLO, sub), join(dir, sub), { recursive: true });
  escribir(dir, 'web/index.html', '<!doctype html><html><body><p>hola</p><script type="module" src="main.js"></script></body></html>\n');
  escribir(dir, 'web/main.js', `document.body.dataset.listo = '1';\n${contacto}`);
  return dir;
}

// Compila `web/` de un proyecto con Vite (API de Node), sin archivo de configuración. Devuelve la carpeta de salida.
// Con `centinela`, la carpeta de salida ya existe con un archivo SENTINEL: Vite la vacía al empezar (emptyOutDir), así
// que si sigue ahí después de un rechazo, el plugin cortó antes de que Vite tocara nada.
export async function compilar(dir, { plugins = [], mode = 'production', env = {}, centinela = false } = {}) {
  const { build } = await import('vite');
  const outDir = join(dir, 'salida');
  if (centinela) escribir(dir, 'salida/SENTINEL', 'no tocar');
  const viejo = {};
  for (const [k, v] of Object.entries(env)) { viejo[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    await build({ configFile: false, root: join(dir, 'web'), mode, logLevel: 'silent', plugins, build: { outDir, emptyOutDir: true } });
  } finally {
    for (const [k, v] of Object.entries(viejo)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  return outDir;
}

// Todo el JS emitido, para buscar texto en él.
export function jsEmitido(outDir) {
  const base = join(outDir, 'assets');
  if (!existsSync(base)) return '';
  return readdirSync(base).filter((f) => f.endsWith('.js')).sort().map((f) => readFileSync(join(base, f), 'utf8')).join('\n');
}
