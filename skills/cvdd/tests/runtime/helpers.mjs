// Utilidades de las pruebas del runtime: copian el ejemplo a una carpeta temporal (fuera del repo) para no tocarlo.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const EJEMPLO = join(RAIZ_REPO, 'ejemplos', 'distribuidora-norte');
export const EJEMPLO_SOLO = join(RAIZ_REPO, 'ejemplos', 'solo-reglas');

const temporales = [];
export function carpetaTemporal(prefijo = 'cvdd-rt-') {
  const dir = mkdtempSync(join(tmpdir(), prefijo));
  temporales.push(dir);
  return dir;
}
// Procesos hijos de las pruebas (sesiones de `mision.mjs`): `limpiar` los mata aunque la prueba falle a medias.
const procesos = [];
export function registrarProceso(hijo) {
  procesos.push(hijo);
  return hijo;
}
export function limpiar() {
  for (const h of procesos.splice(0)) if (h.exitCode === null && h.signalCode === null) h.kill('SIGKILL');
  for (const d of temporales.splice(0)) rmSync(d, { recursive: true, force: true });
}

// Copia de lo que el proyecto tiene en el ejemplo (sin dist ni salida de Playwright). `node_modules` no se copia:
// los builds de las pruebas resuelven `vite` y `driver.js` desde el repositorio.
// Con `ejecutable: true` la copia también se puede compilar y correr: los `import` relativos a `skills/cvdd/` de sus
// .mjs pasan a rutas absolutas del repositorio y `node_modules` apunta al del repositorio.
// El contrato del ejemplo está en `borrador` (docs/cvdd.md Anexo A) y mientras lo esté no se ofrece ninguna misión
// (§7.1): las copias para pruebas de misión lo pasan a `aprobado`; `aprobado: false` deja el contrato como está.
export function copiarEjemplo({ ejecutable = false, aprobado = true, omitir = [] } = {}) {
  const dir = carpetaTemporal();
  cpSync(EJEMPLO, dir, {
    recursive: true,
    filter: (origen) => !/[\\/](dist|node_modules|test-results|playwright-report)([\\/]|$)/.test(origen) && !omitir.some((o) => origen === join(EJEMPLO, o)),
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

// ── v0.3: resultados de misión ───────────────────────────────────────────────────────────────────────────
export const PERSONA = { nombre: 'Marta Gómez', rol: 'encargado', organizacion: 'Distribuidora Norte' };
export const FECHA = '2026-04-02T15:20:00-03:00';

const VISTO_BIEN = [
  { ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: true, visto: 'Esperando aprobación' },
  { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: true, visto: 'Sin pedidos para preparar.' },
];
const VISTO_ROTO = [
  { ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: false, visto: 'Enviado al depósito' },
  { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: false, visto: 'Almacén Sur · Harina 000 x 25 kg' },
];

// El resultado de J-01 de la demo tal como lo arma el navegador (docs/cvdd.md §8): lo que recibe `registrarResultado`.
// `mutar(r)` cambia el objeto antes de devolverlo.
// `inicio` (cuándo empezó la misión) sale de `fecha` menos 5 s si no se da: dos resultados con distinta fecha son dos misiones
// distintas (un resultado se registra una sola vez, §8.4); para registrar «el mismo» dos veces se repite la `fecha` o el `inicio`.
export async function resultadoJ01(raiz, { resultado = 'aprobada', build = 'build-1', entorno = 'staging', cita, fecha = FECHA, inicio, persona = PERSONA, espacio = null, friccion = [], mutar } = {}) {
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const j = construirBundle(raiz, { modo: 'validacion', build, entorno: 'staging' }).bundle.journeys.find((x) => x.id === 'J-01');
  const r = {
    cvdd: 1, modo: 'mision', journey: 'J-01', resultado,
    cita: cita ?? (resultado === 'no_es_lo_que_quiero' ? 'Está bien que frene, pero si el pedido supera el límite por menos de $5.000 quiero que pase igual.' : null),
    contrato: j.contrato, build, entorno, huella: j.huella, persona, fecha,
    comprobacion: (resultado === 'no_cumple' ? VISTO_ROTO : VISTO_BIEN).map((c) => ({ ...c })),
    pasos: [
      { ancla: 'btn-nuevo-pedido', evento: 'click', ms: 800 },
      { ancla: 'sel-comprador', evento: 'cambio', ms: 1200 },
      { ancla: 'sel-producto', evento: 'cambio', ms: 1500 },
      { ancla: 'btn-enviar-pedido', evento: 'click', ms: 900 },
    ],
    duracion_s: 5, errores: 0, friccion, inicio: inicio ?? (Number.isFinite(Date.parse(fecha)) ? new Date(Date.parse(fecha) - 5000).toISOString() : '2026-04-02T18:19:55.000Z'), fin: Number.isFinite(Date.parse(fecha)) ? new Date(Date.parse(fecha)).toISOString() : '2026-04-02T18:20:00.000Z', espacio,
  };
  mutar?.(r);
  return r;
}

// Deja la corrida «passed» de todos los journeys de la misión sobre `build` (lo que la regla de publicación de §7.1 pide
// para haber ofrecido la misión). → la carpeta de las corridas. `fecha`: cuándo pasó (un resultado no puede ser anterior).
export async function publicar(raiz, build = 'build-1', { fecha = '2026-04-01T09:00:00.000Z' } = {}) {
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const { registrarCorrida } = await import('../../scripts/playwright/publicacion.mjs');
  const dir = join(carpetaTemporal(), 'corridas');
  for (const j of construirBundle(raiz, { modo: 'validacion', build, entorno: 'staging' }).bundle.journeys) registrarCorrida({ dir, journey: j.id, huella: j.huella, build, resultado: 'passed', fecha });
  return dir;
}

// Todos los archivos (rutas relativas) bajo `rel` de un proyecto, ordenados; [] si no existe.
export function listar(dir, rel) {
  const abs = join(dir, rel);
  return existsSync(abs) ? readdirSync(abs).sort() : [];
}

// El entorno para correr OTRO Playwright (el de un proyecto) desde una prueba que corre bajo Playwright: sin las variables con las
// que este corre sus propios tests, pero conservando `PLAYWRIGHT_BROWSERS_PATH` (dónde están los navegadores instalados: sin ella
// el otro Playwright no los encuentra en un entorno con la carpeta cambiada).
export function entornoSinPlaywright(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k === 'PLAYWRIGHT_BROWSERS_PATH' || !/^(PW|PLAYWRIGHT|TEST_|NODE_OPTIONS|FORCE_COLOR|CI$)/.test(k)));
}
