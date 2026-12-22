// v0.4 · Tours de novedades (docs/cvdd.md §7.3, §9): al compilar (`ayuda` y `validacion`) se leen los Cambios de la fuente de reglas, pero SOLO
// para decidir qué journeys de `ayuda` tienen una novedad y de qué versión: ningún texto de Cambios llega al bundle (S13, privado por
// construcción). El texto de la tarjeta lo arma el runtime con el `titulo` del journey, o es el que el equipo escribió en `novedades` del journey.
// «(redacción)» no es una novedad. Lo que no se entiende se avisa; nunca corta el build.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularNovedades, origenDe } from '../../scripts/lib/novedades.mjs';
import { leerCambios } from '../../scripts/lib/cambios.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { copiarEjemplo, limpiar, reemplazar, escribir, leer } from './helpers.mjs';

afterEach(limpiar);

const ORIGEN = origenDe('bcdd/contrato.md');
const AVISO_SIN_CAMBIO = (clave) => `J-01: «novedades.${clave}» no coincide con ningún cambio de este journey en los Cambios (por versión o fecha): ese texto no se usa.`;
const J01 = { id: 'J-01', modos: ['ayuda'], contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] } };

test('el origen es un nombre corto y estable de la fuente: no deja la ruta del contrato en producción', () => {
  assert.match(ORIGEN, /^[0-9a-f]{6}$/);
  assert.equal(origenDe('bcdd/contrato.md'), ORIGEN);
  assert.notEqual(origenDe('bcdd/ventas.md'), ORIGEN);
});

test('el contrato de ejemplo: J-01 (cita REQ-03 y RN-02) recibe la novedad de la v2, y el bundle no lleva ni una palabra de Cambios', () => {
  const dir = copiarEjemplo();
  for (const modo of ['ayuda', 'validacion']) {
    const r = construirBundle(dir, { modo, build: 'b1', entorno: 'staging' });
    assert.equal(r.ok, true);
    assert.deepEqual(r.avisos, [], modo);
    assert.deepEqual(r.bundle.novedades, { ultimas: { [ORIGEN]: 2 }, entradas: [{ journey: 'J-01', origen: ORIGEN, orden: 2 }] }, modo);
    assert.doesNotMatch(JSON.stringify(r.bundle.novedades), /RN-|REQ-|bcdd|contrato|encargado|aviso|aprobaci/i, modo);
  }
});

test('«(redacción)» no es una novedad: la entrada entera, o cada línea que cita al journey (si queda una línea de cambio, la novedad sigue)', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', '### v2 — 2026-03-18 — ortografía (redacción)');
  assert.equal(construirBundle(dir, { modo: 'ayuda' }).bundle.novedades, undefined);
  const una = copiarEjemplo();
  reemplazar(una, 'bcdd/contrato.md', 'ahora "el pedido queda frenado hasta su aprobación".', 'ahora "el pedido queda frenado hasta su aprobación". (redacción)');
  assert.deepEqual(construirBundle(una, { modo: 'ayuda' }).bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2 }], 'queda la línea de REQ-03');
  const ambas = copiarEjemplo();
  reemplazar(ambas, 'bcdd/contrato.md', 'ahora "el pedido queda frenado hasta su aprobación".', 'ahora "el pedido queda frenado hasta su aprobación". (redacción)');
  reemplazar(ambas, 'bcdd/contrato.md', 'pasa de aviso a aprobación obligatoria.', 'pasa de aviso a aprobación obligatoria. (redaccion)');
  assert.equal(construirBundle(ambas, { modo: 'ayuda' }).bundle.novedades, undefined);
});

test('solo los journeys con modo ayuda reciben novedad', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', 'modos: [test, mision]\ndatos_origen: propuesto-por-agente');
  assert.equal(construirBundle(dir, { modo: 'validacion', entorno: 'staging' }).bundle.novedades, undefined);
});

test('«Diferencia detectada», «Contradicción atajada», una aprobación o una entrega no son novedades ni dan aviso; una versión sin nada que cite un journey tampoco', () => {
  const { entradas } = leerCambios([
    '## 5. Cambios', '', '### v3 — 2026-05-01 — x',
    '- **Diferencia detectada:** RN-02, el sistema hoy avisa en vez de frenar.',
    '- **Contradicción atajada:** REQ-03, dos fuentes se contradecían.',
    '- **Construido a riesgo:** RN-02 · decide alguien.',
    '- **Línea base:** RN-02 y REQ-03 vigentes.',
    '- Aprobado por el cliente: RN-02 y REQ-03 · alguien · v3',
    '- **Entregado:** REQ-03, lo recibió alguien.',
    '- **Aprobación del equipo:** REQ-03 · alguien.',
    '', '### v4 — 2026-05-02 — y', '- **Modificado:** REQ-09, otra pantalla.',
  ].join('\n'), { modo: 'bcdd' });
  const r = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [J01], modo: 'bcdd' });
  assert.equal(r.novedades, null);
  assert.deepEqual(r.avisos, []);
});

test('las 13 etiquetas de cambio de BCDD seleccionan (sin distinguir mayúsculas ni tildes) y el texto de la línea no entra a la novedad', () => {
  const etiquetas = ['Nuevo', 'Nueva', 'Modificado', 'Modificada', 'Eliminado', 'Eliminada', 'Regla modificada', 'Regla nueva', 'Regla eliminada', 'Requisito modificado', 'Requisito nuevo', 'Requisito eliminado', 'Pasa a fuera de alcance', 'MODIFICADO'];
  for (const etiqueta of etiquetas) {
    const { entradas } = leerCambios(`## 5. Cambios\n\n### v3 — 2026-05-01 — x\n- **${etiqueta}:** RN-02, cambia el plazo de entrega.\n`, { modo: 'bcdd' });
    const r = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [J01], modo: 'bcdd' });
    assert.deepEqual(r.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 3 }], etiqueta);
    assert.deepEqual(r.avisos, [], etiqueta);
  }
});

test('una etiqueta que no es de cambio, o una línea sin etiqueta, que cita al journey no genera novedad y el build avisa con el número de línea, nunca con su texto', () => {
  const dir = copiarEjemplo();
  const contrato = leer(dir, 'bcdd/contrato.md');
  const lineaNueva = contrato.split('\n').findIndex((l) => l.startsWith('- **Pasa a fuera de alcance:**')) + 1; // la 1.ª de las dos que se agregan
  reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', '- **Nueva regla:** RN-02, ZZ-TEXTO-SECRETO-ZZ.\n- RN-02 sin etiqueta ZZ-OTRO-SECRETO-ZZ.\n- **Pasa a fuera de alcance:**');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.avisos, [
    `bcdd/contrato.md: Cambios: la línea ${lineaNueva} cita lo que muestra J-01 pero no lleva una etiqueta de cambio de BCDD (Nuevo, Modificado, Eliminado, Regla modificada…): no genera novedad (si es un cambio, usá una de esas etiquetas).`,
    `bcdd/contrato.md: Cambios: la línea ${lineaNueva + 1} cita lo que muestra J-01 pero no lleva una etiqueta de cambio de BCDD (Nuevo, Modificado, Eliminado, Regla modificada…): no genera novedad (si es un cambio, usá una de esas etiquetas).`,
  ]);
  assert.equal(lineaNueva, 78, 'la primera línea agregada es la 78 del contrato de ejemplo');
  assert.doesNotMatch(JSON.stringify(r), /SECRETO/);
  assert.deepEqual(r.bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2 }], 'las líneas de cambio de siempre siguen dando la novedad');
});

test('el número de línea del aviso es el del archivo: cuenta el encabezado, y los bloques de código y comentarios no lo corren', () => {
  const texto = ['---', 'bcdd: 1', '---', '', '```', 'uno', 'dos', '```', '<!-- tres', 'cuatro -->', '## 5. Cambios', '', '### v3 — 2026-05-01 — x', '- **Algo raro:** RN-02, texto.'].join('\n');
  const { entradas } = leerCambios(texto, { modo: 'bcdd' });
  assert.equal(entradas[0].items[0].linea, 14);
  const { avisos } = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [J01], modo: 'bcdd' });
  assert.match(avisos[0], /: Cambios: la línea 14 cita lo que muestra J-01 /);
  // Una línea continuada con sangría cuenta desde donde empieza.
  const cont = leerCambios('## 5. Cambios\n\n### v3 — 2026-05-01 — x\n- **Nuevo:** REQ-01,\n  sigue acá.\n- **Modificado:** REQ-02.\n', { modo: 'bcdd' });
  assert.deepEqual(cont.entradas[0].items.map((i) => i.linea), [4, 6]);
});

// S14 · A1: el número de línea de un aviso es el del archivo. Solo `\n` (y `\r\n`) termina una línea: U+2028, U+2029 y U+0085 son un carácter más de la
// línea (no la parten ni corren la numeración); lo que sigue en la misma línea no es otra línea con otra etiqueta.
for (const [nombre, sep] of [['U+2028', '\u2028'], ['U+2029', '\u2029'], ['U+0085', '\u0085']]) {
  test(`S14 · ${nombre} no corre los números de línea: un aviso nombra «la línea 5» y nunca repite el texto de Cambios`, () => {
    const texto = ['## 5. Cambios', '', '### v3 — 2026-05-01 — x', `- **Modificado:** RN-02 ajuste${sep}sigue igual`, '- **Cambio raro:** RN-02 otra cosa'].join('\n');
    const { entradas, avisos: deLectura } = leerCambios(texto, { modo: 'bcdd' });
    assert.deepEqual(deLectura, []);
    assert.deepEqual(entradas[0].items.map((i) => [i.etiqueta, i.linea]), [['Modificado', 4], ['Cambio raro', 5]], 'la línea 4 es una sola, con su etiqueta');
    const { avisos, novedades } = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [J01], modo: 'bcdd' });
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /: Cambios: la línea 5 cita lo que muestra J-01 /);
    assert.doesNotMatch(avisos[0], /otra cosa|Cambio raro|sigue igual|ajuste/);
    assert.deepEqual(novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 3 }], 'la línea 4 sigue siendo un cambio');
  });

  test(`S14 · ${nombre} en el contrato de un proyecto: el build avisa con el número de línea del archivo y ningún texto de Cambios llega al bundle ni a los avisos`, () => {
    const dir = copiarEjemplo();
    const contrato = leer(dir, 'bcdd/contrato.md');
    const linea = contrato.split('\n').findIndex((l) => l.startsWith('- **Pasa a fuera de alcance:**')) + 1;
    reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', `- **Modificado:** RN-02 ajuste-ZZ-UNO-ZZ${sep}ZZ-DOS-ZZ\n- **Cambio raro:** RN-02 ZZ-TRES-ZZ\n- **Pasa a fuera de alcance:**`);
    const r = construirBundle(dir, { modo: 'ayuda' });
    assert.equal(r.ok, true);
    assert.equal(r.avisos.length, 1);
    assert.match(r.avisos[0], new RegExp(`^bcdd/contrato\\.md: Cambios: la línea ${linea + 1} cita lo que muestra J-01 `));
    assert.doesNotMatch(JSON.stringify(r), /ZZ-|Cambio raro/);
  });
}

test('con un ID que BCDD renombró al dividir el contrato, el journey con el ID viejo igual recibe la novedad', () => {
  const { entradas } = leerCambios('---\nbcdd: 1\n---\n## 5. Cambios\n\n### v4 — 2026-05-01 — ajuste\n- **Regla modificada:** VEN-RN-02, cambia el plazo.\n', { modo: 'bcdd' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 3, req: 'REQ-03', rn: ['RN-02'] } };
  const sin = calcularNovedades({ fuentes: [{ ruta: 'bcdd/ventas.md', entradas }], journeys: [journey], modo: 'bcdd' });
  assert.equal(sin.novedades, null);
  const con = calcularNovedades({ fuentes: [{ ruta: 'bcdd/ventas.md', entradas }], journeys: [journey], equivalencias: new Map([['RN-02', 'VEN-RN-02']]), modo: 'bcdd' });
  assert.deepEqual(con.novedades.entradas.map((e) => [e.journey, e.orden, e.texto]), [['J-01', 4, undefined]]);
});

test('varias líneas de una entrada que citan al journey son una sola novedad; una versión repetida (dos ramas) también', () => {
  const lineas = [1, 2, 3, 4].map((n) => `- **Modificado:** REQ-03, cambio número ${n}.`).join('\n') + '\n- **Modificado:** RN-02, cambio número 1.';
  const { entradas } = leerCambios(`## 5. Cambios\n\n### v5 — 2026-05-01 — x\n${lineas}\n\n### v5 — 2026-05-02 — x otra vez\n- **Nuevo:** RN-02, otra.\n`, { modo: 'bcdd' });
  const { novedades } = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [J01], modo: 'bcdd' });
  assert.deepEqual(novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 5 }]);
});

test('modo propia: las novedades salen de «## Cambios» de cvdd/reglas.md, ordenadas por fecha, sin texto de las líneas', () => {
  const { entradas } = leerCambios('## Cambios\n\n- 2026-12-10 · alta de RN-01, RN-02 y RN-03 · confirmó Rosa\n- 2026-12-12 · RN-02 ahora no se suma a otra promoción\n', { modo: 'propia' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-02'] } };
  const { novedades, avisos } = calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' });
  const origen = origenDe('cvdd/reglas.md');
  assert.deepEqual(avisos, []);
  assert.deepEqual(novedades, {
    ultimas: { [origen]: 20261212 },
    entradas: [{ journey: 'J-01', origen, orden: 20261210 }, { journey: 'J-01', origen, orden: 20261212 }],
  });
});

test('modo propia: una línea de aprobación, entrega o confirmación al principio (también con «ó») no es un cambio de la pantalla', () => {
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-01'] } };
  const novedades = (linea) => {
    const { entradas } = leerCambios(`## Cambios\n\n${linea}\n`, { modo: 'propia' });
    return calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' }).novedades;
  };
  for (const linea of [
    '- 2026-12-12 · Confirmó Rosa el cambio de RN-01', '- 2026-12-12 · Aprobó Rosa RN-01', '- 2026-12-12 · Entregó Rosa RN-01',
    '- 2026-12-12 · Aprobado por el cliente: RN-01', '- 2026-12-12 · Entregado: RN-01', '- 2026-12-12 · Aprobación del cliente: RN-01', '- 2026-12-12 · confirmada RN-01',
  ]) assert.equal(novedades(linea), null, linea);
  // Un cambio que no empieza así sí, aunque nombre a alguien más adelante: de la línea no sale ninguna palabra.
  const r = novedades('- 2026-12-12 · RN-01 confirmada por Rosa (dueña)');
  assert.deepEqual(r.entradas.map((e) => Object.keys(e)), [['journey', 'origen', 'orden']]);
});

test('un proyecto en modo propia: el bundle de ayuda lleva la novedad de reglas.md y nada de su texto', () => {
  const dir = copiarEjemplo();
  // Pasa la demo a modo propia con las mismas reglas: reglas.md con su propia sección de cambios.
  escribir(dir, 'cvdd/reglas.md', `---\ncvdd-reglas: 1\nversion: 2\n---\n\n## Reglas del negocio\n\n| ID | Regla | Estado | Fuente |\n|---|---|---|---|\n| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | Acordada | Marta · 2026-03-17 |\n\n## Cambios\n\n- 2026-03-18 · RN-02 pasa de aviso a aprobación obligatoria\n`);
  reemplazar(dir, 'cvdd/cvdd.yaml', 'fuente: { tipo: bcdd, contrato: bcdd/contrato.md }', 'fuente: { tipo: propia, reglas: cvdd/reglas.md }');
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', '  req: REQ-03\n', '');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true, JSON.stringify(r.problemas));
  assert.deepEqual(r.bundle.novedades.entradas, [{ journey: 'J-01', origen: origenDe('cvdd/reglas.md'), orden: 20260318 }]);
  assert.equal(JSON.stringify(r.bundle).includes('aprobación obligatoria'), false);
  assert.equal(leer(dir, 'cvdd/reglas.md').includes('RN-02 pasa'), true);
});

// ── S13 · el texto que escribe el equipo (`novedades` del journey) ─────────────────────────────────────────────────────────────────
const conTextoDelEquipo = (dir, lineas) => reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', `novedades:\n${lineas}\ndatos_origen: propuesto-por-agente`);

test('S13 · el texto de `novedades` del journey para esa versión va a la novedad; una versión sin texto lleva solo { journey, origen, orden }', () => {
  const dir = copiarEjemplo();
  conTextoDelEquipo(dir, '  2: "Ahora un pedido que pasa el crédito espera al encargado."\n  7: "Una versión que no existe."');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.deepEqual(r.avisos, [AVISO_SIN_CAMBIO(7)], 'una versión que no existe se avisa (S14), el texto de la que sí existe no');
  assert.deepEqual(r.bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2, texto: 'Ahora un pedido que pasa el crédito espera al encargado.' }]);
  // Otra versión: ese texto no se usa.
  const otra = copiarEjemplo();
  conTextoDelEquipo(otra, '  3: "Es de otra versión."');
  assert.deepEqual(construirBundle(otra, { modo: 'ayuda' }).avisos, [AVISO_SIN_CAMBIO(3)]);
  assert.deepEqual(construirBundle(otra, { modo: 'ayuda' }).bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2 }]);
  // El texto del equipo no cambia la huella del journey (no es lo que se probó).
  const base = construirBundle(copiarEjemplo(), { modo: 'validacion', build: 'b', entorno: 'staging' }).bundle.journeys.find((j) => j.id === 'J-01');
  const con = construirBundle(dir, { modo: 'validacion', build: 'b', entorno: 'staging' }).bundle.journeys.find((j) => j.id === 'J-01');
  assert.equal(con.huella, base.huella);
  assert.equal(JSON.stringify(con).includes('Ahora un pedido'), false, 'el journey del bundle no lleva el campo novedades');
});

test('S13 · modo propia: la clave del texto del equipo es la fecha de la línea (AAAA-MM-DD) o su versión «vN»', () => {
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-01'] }, novedades: { '2026-12-12': 'El tope cambió.', 4: 'Descuento nuevo.' } };
  const { entradas } = leerCambios('## Cambios\n\n- 2026-12-10 · alta de RN-01\n- 2026-12-12 · RN-01 cambia el tope\n- v4 · 2026-12-14 · RN-01 nueva\n', { modo: 'propia' });
  const { novedades } = calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' });
  const origen = origenDe('cvdd/reglas.md');
  assert.deepEqual(novedades.entradas, [
    { journey: 'J-01', origen, orden: 20261210 },
    { journey: 'J-01', origen, orden: 20261212, texto: 'El tope cambió.' },
    { journey: 'J-01', origen, orden: 20261214, texto: 'Descuento nuevo.' },
  ]);
});

test('S13 · un texto del equipo con «|», «·», un correo o un teléfono se compila pero el build avisa (sin repetir el texto)', () => {
  const dir = copiarEjemplo();
  conTextoDelEquipo(dir, '  2: "Cambió, escribile a ana@empresa.com · 11 5555-1234."');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.avisos, ['J-01: «novedades.2» se ve en producción y no debería llevar datos de una persona (contiene «·», un correo electrónico y parece llevar un teléfono): sacalos.']);
  assert.equal(r.bundle.novedades.entradas[0].texto, 'Cambió, escribile a ana@empresa.com · 11 5555-1234.', 'es del equipo: se respeta lo que escribió');
});

test('S13 · PRESERVE · el bundle de journeys no cambia: sin Cambios que lo cite no hay `novedades`, y `off`/`validacion` arman lo mismo que antes', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', '### v2 — 2026-03-18 — ortografía (redacción)');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(Object.hasOwn(r.bundle, 'novedades'), false);
  assert.deepEqual(Object.keys(r.bundle).sort(), ['build', 'cvdd', 'journeys', 'modo']);
});

// ── S14 · lo que el build avisa de `novedades` (L41): claves sin cambio y textos que no cumplen la sección 9, sin repetir texto ────────────────────
test('S14 · una clave de `novedades` que no coincide con ningún cambio de ese journey avisa en el build con el journey y la clave, nunca con el texto', () => {
  const dir = copiarEjemplo();
  // 7: versión que no existe; 2026-03-18: fecha (en un contrato BCDD la clave es la versión); 1: la v1 existe pero no cita a J-01; 2: sí coincide.
  conTextoDelEquipo(dir, '  2: "Ahora espera al encargado."\n  7: "ZZ-SECRETO-SIETE-ZZ."\n  2026-03-18: "ZZ-SECRETO-FECHA-ZZ."\n  1: "ZZ-SECRETO-UNO-ZZ."');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.avisos, [AVISO_SIN_CAMBIO(1), AVISO_SIN_CAMBIO(7), AVISO_SIN_CAMBIO('2026-03-18')], 'primero los números (así ordena JavaScript las claves), después la fecha');
  assert.deepEqual(r.bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2, texto: 'Ahora espera al encargado.' }]);
  // La clave que coincide solo con una entrada «(redacción)» tampoco coincide con un cambio.
  const red = copiarEjemplo();
  reemplazar(red, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', '### v2 — 2026-03-18 — ortografía (redacción)');
  conTextoDelEquipo(red, '  2: "Ahora espera al encargado."');
  assert.deepEqual(construirBundle(red, { modo: 'ayuda' }).avisos, [AVISO_SIN_CAMBIO(2)]);
});

test('S14 · en modo propia las claves son la fecha de la línea o su «vN»; las demás avisan', () => {
  const { entradas } = leerCambios('## Cambios\n\n- 2026-12-12 · RN-01 cambia el tope\n- v4 · 2026-12-14 · RN-01 nueva\n', { modo: 'propia' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-01'] }, novedades: { '2026-12-12': 'a', 4: 'b', 5: 'c', '2026-12-13': 'd' } };
  const r = calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' });
  assert.deepEqual(r.avisos, [AVISO_SIN_CAMBIO(5), AVISO_SIN_CAMBIO('2026-12-13')]);
});

test('S14 · un journey sin `novedades`, o cuyas claves coinciden, no genera avisos nuevos (PRESERVE)', () => {
  const dir = copiarEjemplo();
  assert.deepEqual(construirBundle(dir, { modo: 'ayuda' }).avisos, []);
  conTextoDelEquipo(dir, '  2: "Ahora espera al encargado."');
  assert.deepEqual(construirBundle(dir, { modo: 'ayuda' }).avisos, []);
});

test('S14 · el build avisa (sin repetir el texto) cuando un texto del equipo no cumple la sección 9; lint ya lo da como error', () => {
  const largo = Array.from({ length: 26 }, (_, i) => `ZZpalabra${i}`).join(' ');
  const dir = copiarEjemplo();
  conTextoDelEquipo(dir, `  2: "${largo}"`);
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.avisos, ['J-01: «novedades.2» no cumple la sección 9 (más de 25 palabras): se ve en producción tal cual; corregilo (cvdd lint dice qué).']);
  const dos = copiarEjemplo();
  conTextoDelEquipo(dos, '  2: "Uno payload. Dos. Tres."');
  const r2 = construirBundle(dos, { modo: 'ayuda' });
  assert.deepEqual(r2.avisos, ['J-01: «novedades.2» no cumple la sección 9 (más de 2 frases y jerga técnica): se ve en producción tal cual; corregilo (cvdd lint dice qué).']);
  assert.doesNotMatch(r2.avisos.join('\n'), /payload/);
  assert.equal(r2.bundle.novedades.entradas[0].texto, 'Uno payload. Dos. Tres.', 'es del equipo: se compila igual');
});

test('S14 · A2 · el build no repite texto de Cambios en ningún aviso (entrada que no se entiende, texto fuera de una entrada): ni nombres ni correos, solo archivo y línea', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '### v1 — 2026-03-04 — reunión inicial', '### Versión de Zoilo Quispe zoilo.q@cliente.com\n- **Nuevo:** RN-02.\n\n### v1 — 2026-03-04 — reunión inicial');
  reemplazar(dir, 'bcdd/contrato.md', '## 5. Cambios\n', '## 5. Cambios\n\nLo confirmó Rosa Gómez, rosa@cliente.com\n');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.equal(r.avisos.length, 2);
  assert.doesNotMatch(JSON.stringify(r), /Zoilo|Quispe|Rosa|Gómez|@/);
});
