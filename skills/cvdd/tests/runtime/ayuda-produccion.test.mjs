// v0.4 · El modo ayuda en producción (docs/cvdd.md §7.3): `CVDD_MODO=ayuda vite build` (mode «production») lleva solo el tour. Se compila la
// demo de Distribuidora Norte y se busca en todo lo que emite Vite cada símbolo o texto que solo existe para la misión, las comprobaciones,
// el contrato, los datos, el sello y el transporte del resultado. Un control con el build de validacion prueba que la lista no está vacía:
// cada texto de la lista está en ese build.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cvdd } from '../../scripts/vite/index.mjs';
import { origenDe } from '../../scripts/lib/novedades.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { carpetaTemporal, compilar as compilarProyecto, copiarEjemplo, EJEMPLO_SOLO, escribir, leer, limpiar, PUNTO_DE_CONTACTO, reemplazar } from './helpers.mjs';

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
  // La novedad de la v2 del contrato llega sin ningún texto de Cambios: solo la plantilla fija del runtime (con el título del journey, que ya está en el bundle).
  assert.ok(t.includes('Cambió cómo funciona'));
  for (const prohibido of ['pasa de aviso a aprobación obligatoria', 'el encargado recibe un aviso', 'REQ-04', 'RN-06', 'ruteo de camiones']) assert.equal(t.includes(prohibido), false, prohibido);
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

// ── S13 · ningún texto de Cambios llega a un bundle (privado por construcción) ─────────────────────────────────────────────────────────
// Cambios con nombres, correos, medios y fechas de aprobación de las formas que se encontraron (todas las que un filtro de texto dejaba pasar):
// ninguna palabra de esas líneas puede estar en lo que emite Vite. Lo que Cambios decide es qué journey tiene novedad y de qué versión.
const PRIVADO = /Zoilo|Quispe|zoilo\.q@cliente\.com|Rosa|rosa@kiosco\.com/;
const PRIVADO_FRASES = ['aprobado por', 'aprobada por', 'confirmó', 'Confirmó', 'Aprobó', 'Entregó', 'dueña', 'cambia el aviso', 'ahora 15 por ciento', 'Acordada, '];

const LINEAS_BCDD_V2 = [
  '- **Modificado:** REQ-03, cambia el aviso — Zoilo Quispe, 2026-03-20, mail, v3',
  '- **Modificado:** REQ-03, cambia el aviso ∙ Zoilo Quispe ∙ mail ∙ v3',
  '- **Modificado:** REQ-03, cambia el aviso·Zoilo Quispe',
  '- **Modificado:** REQ-03, cambia el aviso (confirmó zoilo.q@cliente.com)',
  '- **Modificado:** REQ-03, cambia el aviso, aprobado por Zoilo Quispe por mail',
  '- **Modificado:** REQ-03, cambia el aviso',
  '  Aprobado por el cliente: Zoilo Quispe · mail · v3',
  '- **Modificado:** REQ-03, cambia el aviso · Zoilo Quispe · WhatsApp · v3',
  '- Aprobado por el cliente: RN-02 y REQ-03 · Zoilo Quispe · mail · v3',
  '- **Aprobado por el cliente:** RN-02, lo aprobó Zoilo Quispe.',
  '- **Entregado:** REQ-03 · Zoilo Quispe · misión CVDD J-01',
  '- **Construido a riesgo:** RN-02 · decide Zoilo Quispe · 2026-03-19',
  '- **Modificado:** REQ-03, cambia el aviso.\u2028- **Aprobado por el cliente:** RN-02 · Zoilo Quispe · mail · v3',
  '- **Modificado:** REQ-03, cambia el aviso.\u2029Aprobado por Zoilo Quispe por mail',
  '- **Nueva regla:** RN-02, ahora Zoilo Quispe lo confirma',
];
const ENTRADA_BCDD_V3 = [
  '### v3 — 2026-03-20 — aprobación del cliente',
  '- **Modificado:** REQ-03, cambia el aviso — Zoilo Quispe, 2026-03-20, mail, v3',
  '- Aprobado por el cliente: RN-02 · Zoilo Quispe · mail · v3',
  '',
].join('\n');

const LINEAS_PROPIA = [
  '- 2026-12-12 · Confirmó Rosa el cambio de RN-01',
  '- 2026-12-12 · Aprobó Rosa RN-01',
  '- 2026-12-12 · Entregó Rosa RN-01',
  '- 2026-12-12 · RN-01 confirmada por Rosa (dueña)',
  '- 2026-12-12 · RN-01 pasa a Acordada, confirmó Rosa',
  '- v2 · 2026-12-12 · RN-01 aprobada por Rosa',
  '- 2026-12-12 · RN-01 ahora 15 por ciento (lo pidió rosa@kiosco.com)',
  '- 2026-12-12 · RN-01 ahora 15 por ciento\u2028- 2026-12-13 · Aprobó Rosa RN-01',
  '- 2026-12-14 · RN-01 cambia el tope',
].join('\n');

const sinPrivado = (archivos, donde) => {
  const texto = todo(archivos);
  assert.deepEqual([...new Set(texto.match(new RegExp(PRIVADO, 'g')) ?? [])], [], `${donde}: nombre o correo de los Cambios en lo emitido`);
  assert.deepEqual(PRIVADO_FRASES.filter((f) => texto.includes(f)), [], `${donde}: texto de los Cambios en lo emitido`);
};

test('S13 · bcdd: ningún texto de Cambios (nombres, correos, medios, aprobaciones, con ∙, —, ·, U+2028) llega al JS/CSS de ayuda en producción ni al de validacion; el cambio legítimo igual da su novedad', async () => {
  const dir = demo();
  reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', `${LINEAS_BCDD_V2.join('\n')}\n- **Pasa a fuera de alcance:**`);
  reemplazar(dir, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', `${ENTRADA_BCDD_V3}### v2 — 2026-03-18 — reunión de seguimiento del 17/03`);
  // Lo que Cambios decide: J-01 tiene novedad en la v2 y en la v3, sin ningún texto.
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.deepEqual(r.bundle.novedades, { ultimas: { [origenDe('bcdd/contrato.md')]: 3 }, entradas: [2, 3].map((orden) => ({ journey: 'J-01', origen: origenDe('bcdd/contrato.md'), orden })) });
  assert.doesNotMatch(JSON.stringify(r), PRIVADO);
  for (const [modo, mode] of [['ayuda', 'production'], ['validacion', 'staging']]) {
    const archivos = emitido(await compilar(dir, { modo, mode }));
    const js = [...archivos].filter(([ruta]) => /\.(js|css)$/.test(ruta));
    assert.ok(js.some(([ruta]) => ruta.endsWith('.js')) && js.some(([ruta]) => ruta.endsWith('.css')), 'hay JS y CSS emitidos');
    sinPrivado(archivos, `${modo}/${mode}`);
    assert.ok(todo(archivos).includes('Cambió cómo funciona'), 'la plantilla fija sí está');
  }
});

test('S13 · propia: lo mismo con las líneas de «## Cambios» de reglas.md de un proyecto de solo reglas (journey de ayuda); queda la novedad del cambio legítimo', async () => {
  const dir = carpetaTemporal();
  cpSync(join(EJEMPLO_SOLO, 'cvdd'), join(dir, 'cvdd'), { recursive: true });
  reemplazar(dir, 'cvdd/reglas.md', '- 2026-12-10 · alta de RN-01, RN-02 y RN-03 · RN-03 queda «A confirmar» hasta que Rosa lo decida · confirmó Rosa', `- 2026-12-10 · alta de RN-01, RN-02 y RN-03 · RN-03 queda «A confirmar» hasta que Rosa lo decida · confirmó Rosa\n${LINEAS_PROPIA}`);
  escribir(dir, 'web/index.html', '<!doctype html><html><body><p>hola</p><script type="module" src="main.js"></script></body></html>\n');
  escribir(dir, 'web/main.js', `document.body.dataset.listo = '1';\n${PUNTO_DE_CONTACTO}`);
  const origen = origenDe('cvdd/reglas.md');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true, JSON.stringify(r.problemas));
  assert.deepEqual(r.bundle.novedades.entradas.map((e) => [e.journey, e.origen, e.orden, e.texto]), [['J-01', origen, 20261210, undefined], ['J-01', origen, 20261212, undefined], ['J-01', origen, 20261214, undefined]], 'el 10 por el alta, el 12 por las líneas que no se pueden distinguir de un cambio, el 14 por el cambio legítimo');
  assert.doesNotMatch(JSON.stringify(r), PRIVADO);
  const salida = await compilarProyecto(dir, { plugins: [cvdd({ raiz: dir, modo: 'ayuda' })], mode: 'production' });
  const archivos = emitido(salida);
  assert.ok([...archivos.keys()].some((ruta) => ruta.endsWith('.css')) && [...archivos.keys()].some((ruta) => ruta.endsWith('.js')));
  sinPrivado(archivos, 'propia');
  assert.equal(leer(dir, 'cvdd/reglas.md').includes('Rosa'), true, 'el archivo de reglas sigue igual: solo se lee');
});

test('S13 · el texto que escribe el equipo en `novedades` del journey sí viaja (es suyo), y solo ese', async () => {
  const dir = demo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', 'novedades:\n  2: "Ahora un pedido que pasa el crédito espera al encargado."\ndatos_origen: propuesto-por-agente');
  reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', '- **Modificado:** REQ-03, cambia el aviso — Zoilo Quispe, 2026-03-20, mail, v3\n- **Pasa a fuera de alcance:**');
  const archivos = emitido(await compilar(dir, { modo: 'ayuda', mode: 'production' }));
  assert.ok(todo(archivos).includes('Ahora un pedido que pasa el crédito espera al encargado.'));
  sinPrivado(archivos, 'con texto del equipo');
});
