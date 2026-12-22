// v0.4 · El modo ayuda en producción (docs/cvdd.md §7.3): `CVDD_MODO=ayuda vite build` (mode «production») lleva solo el tour. Se compila la
// demo de Distribuidora Norte y se busca en todo lo que emite Vite cada símbolo o texto que solo existe para la misión, las comprobaciones,
// el contrato, los datos, el sello y el transporte del resultado. Un control con el build de validacion prueba que la lista no está vacía:
// cada texto de la lista está en ese build.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copiarEjemplo, limpiar, reemplazar } from './helpers.mjs';

afterEach(limpiar);

// Todo lo que solo existe en el build de misión: texto de la interfaz de la misión y del panel de resultado, el transporte al receptor y la
// descarga, los eventos de la misión y su evento de telemetría, los campos del resultado, los de la comprobación, el contrato y la huella.
const SOLO_MISION = [
  'No es lo que quiero', 'Descargar resultado', 'Antes de empezar', 'Encontramos una diferencia',
  'cvdd-receptor', 'cvdd-token', 'cvdd-espacio', 'authorization', 'Bearer', 'createObjectURL',
  'cvdd:resultado', 'cvdd:envio', 'cvdd:friccion', 'cvdd:error', 'cvdd_mision_resultado', 'iniciarMision',
  'no_es_lo_que_quiero', 'no_cumple', 'aprobada', 'persona', 'aprobar',
  'comprobacion', 'huella', 'contrato', 'cita', 'limites', 'tiempo_maximo_s', 'errores_tolerados', 'entorno',
  'RN-02', 'REQ-03',
];
// Lo que no viaja a ningún navegador, ni en validacion: el sello y los datos de prueba del journey.
const NUNCA = ['sha256', 'sello', 'ZZ-DATO-DE-PRUEBA-ZZ', 'bcdd/contrato.md', 'misiones.json'];
// La demo con un dato de prueba reconocible en el journey (los datos que se siembran no viajan al navegador).
function demo() {
  const dir = copiarEjemplo({ ejecutable: true });
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos:\n', 'datos:\n  marca_de_prueba: "ZZ-DATO-DE-PRUEBA-ZZ"\n');
  return dir;
}
// El tour y lo que sí lleva el build de producción.
const DEL_TOUR = ['driver-popover', 'Esto es lo que tenías que ver', 'Tocá «Nuevo pedido» para empezar.'];

async function compilar(dir, { modo, mode }) {
  const { build } = await import('vite');
  const anterior = { CVDD_MODO: process.env.CVDD_MODO, CVDD_BUILD: process.env.CVDD_BUILD };
  process.env.CVDD_MODO = modo;
  process.env.CVDD_BUILD = 'build-prod-1';
  try {
    await build({ configFile: join(dir, 'vite.config.mjs'), mode, logLevel: 'silent', build: { outDir: join(dir, 'dist') } });
  } finally {
    for (const [k, v] of Object.entries(anterior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  return join(dir, 'dist');
}

// Todos los archivos de texto emitidos (JS, HTML, CSS, JSON): ruta relativa → contenido.
function emitido(dir, rel = '', salida = new Map()) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = join(rel, e.name);
    if (e.isDirectory()) emitido(dir, r, salida);
    else salida.set(r, readFileSync(join(dir, r), 'utf8'));
  }
  return salida;
}
const todo = (archivos) => [...archivos.values()].join('\n');

test('producción (CVDD_MODO=ayuda, mode production): el JS no lleva ni un símbolo ni un texto de la misión, las comprobaciones, el contrato, los datos, el sello ni el transporte', async () => {
  const archivos = emitido(await compilar(demo(), { modo: 'ayuda', mode: 'production' }));
  const js = [...archivos].filter(([r]) => r.endsWith('.js')).map(([, t]) => t).join('\n');
  assert.ok(js.length > 0);
  for (const texto of DEL_TOUR) assert.ok(js.includes(texto), `el tour tiene que llevar «${texto}»`);
  const presentes = [...SOLO_MISION, ...NUNCA].filter((t) => todo(archivos).includes(t));
  assert.deepEqual(presentes, [], 'estos textos de la misión llegaron a producción');
  // Ni siquiera un archivo de misiones: el build de ayuda no deja `cvdd/` en la salida.
  assert.deepEqual([...archivos.keys()].filter((r) => r.startsWith('cvdd')), []);
  assert.equal(js.includes('__CVDD_MODO__'), false, 'la constante de compilación ya está resuelta');
});

test('producción con telemetría y novedades: entran sus eventos de recorrido y la novedad, y sigue sin entrar nada de la misión (ni su evento)', async () => {
  const dir = demo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', 'telemetria: { proveedor: posthog, consentimiento: requerido }\nsiembra:');
  const archivos = emitido(await compilar(dir, { modo: 'ayuda', mode: 'production' }));
  const t = todo(archivos);
  for (const evento of ['cvdd_journey_iniciado', 'cvdd_paso_completado', 'cvdd_journey_abandonado', 'has_opted_out_capturing', 'posthog']) assert.ok(t.includes(evento), evento);
  // La novedad de la v2 del contrato llega como texto corto, sin IDs ni rutas del contrato.
  assert.ok(t.includes('pasa de aviso a aprobación obligatoria.'));
  for (const prohibido of ['REQ-04', 'RN-06', 'ruteo de camiones']) assert.equal(t.includes(prohibido), false, prohibido);
  const presentes = [...SOLO_MISION, ...NUNCA].filter((x) => t.includes(x));
  assert.deepEqual(presentes, []);
  // La grabación de sesión no se toca: el código de CVDD no conoce esas funciones de PostHog.
  for (const f of ['startSessionRecording', 'stopSessionRecording', 'opt_in_capturing', 'opt_out_capturing', 'identify(', 'session_recording']) assert.equal(t.includes(f), false, f);
});

test('control: el build de validacion (staging) sí lleva todo lo de la misión: la lista de arriba no está vacía', async () => {
  const dir = demo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'siembra:', 'telemetria: { proveedor: posthog, consentimiento: requerido }\nsiembra:');
  const archivos = emitido(await compilar(dir, { modo: 'validacion', mode: 'staging' }));
  const t = todo(archivos);
  assert.deepEqual(SOLO_MISION.filter((x) => !t.includes(x)), []);
  assert.deepEqual(DEL_TOUR.filter((x) => !t.includes(x)), []);
  // Lo que no viaja a ningún navegador tampoco viaja en validacion (salvo el archivo de misiones, que no es JS).
  assert.deepEqual(['sha256', 'sello', 'ZZ-DATO-DE-PRUEBA-ZZ'].filter((x) => t.includes(x)), []);
});

test('A1 · producción: ninguna línea de aprobación, entrega o con nombres del contrato llega al JS emitido (ni su nombre, ni su medio)', async () => {
  const dir = demo();
  const intrusas = [
    '- Aprobado por el cliente: RN-02 y REQ-03 · Zoilo Quispe · mail · v3',
    '- **Aprobado por el cliente:** RN-02, lo aprobó Zoilo Quispe.',
    '- **Entregado:** REQ-03 · Zoilo Quispe · misión CVDD J-01',
    '- **Modificado:** REQ-03, cambia el aviso · Zoilo Quispe · WhatsApp · v3',
    '- **Construido a riesgo:** RN-02 · decide Zoilo Quispe · 2026-03-19',
  ].join('\n');
  reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', `${intrusas}\n- **Pasa a fuera de alcance:**`);
  const archivos = emitido(await compilar(dir, { modo: 'ayuda', mode: 'production' }));
  const js = [...archivos].filter(([r]) => r.endsWith('.js')).map(([, t]) => t).join('\n');
  assert.ok(js.includes('pasa de aviso a aprobación obligatoria.'), 'la novedad legítima sigue');
  for (const prohibido of ['Zoilo', 'Quispe', 'WhatsApp', 'Aprobado por el cliente', 'Entregado', 'riesgo']) assert.equal(todo(archivos).includes(prohibido), false, prohibido);
});
