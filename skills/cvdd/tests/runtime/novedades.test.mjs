// v0.4 · Tours de novedades (docs/cvdd.md §7.3, §9): al compilar (`ayuda` y `validacion`) se leen los Cambios de la fuente de reglas
// y, de cada entrada que cita una RN o un REQ que cita un journey de `ayuda`, sale una novedad: el texto corto (de la sección 9) que
// verá la persona una vez. «(redacción)» no es una novedad. Lo que no se entiende se avisa; nunca corta el build.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularNovedades, origenDe } from '../../scripts/lib/novedades.mjs';
import { leerCambios } from '../../scripts/lib/cambios.mjs';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { copiarEjemplo, limpiar, reemplazar, escribir, leer } from './helpers.mjs';

afterEach(limpiar);

const ORIGEN = origenDe('bcdd/contrato.md');
const TEXTO_V2 = 'Cambió: antes "el encargado recibe un aviso", ahora "el pedido queda frenado hasta su aprobación".';
const TEXTO_REQ = 'Cambió: pasa de aviso a aprobación obligatoria.';

test('el origen es un nombre corto y estable de la fuente: no deja la ruta del contrato en producción', () => {
  assert.match(ORIGEN, /^[0-9a-f]{6}$/);
  assert.equal(origenDe('bcdd/contrato.md'), ORIGEN);
  assert.notEqual(origenDe('bcdd/ventas.md'), ORIGEN);
});

test('el contrato de ejemplo: J-01 (cita REQ-03 y RN-02) recibe la novedad de la v2, con el texto limpio de IDs y de la sección 9', () => {
  const dir = copiarEjemplo();
  for (const modo of ['ayuda', 'validacion']) {
    const r = construirBundle(dir, { modo, build: 'b1', entorno: 'staging' });
    assert.equal(r.ok, true);
    assert.deepEqual(r.avisos, [], modo);
    assert.deepEqual(r.bundle.novedades, {
      ultimas: { [ORIGEN]: 2 },
      entradas: [{ journey: 'J-01', origen: ORIGEN, orden: 2, textos: [TEXTO_V2, TEXTO_REQ] }],
    }, modo);
    // Ni IDs ni rutas del contrato viajan a producción.
    assert.doesNotMatch(JSON.stringify(r.bundle.novedades), /RN-|REQ-|bcdd|contrato/, modo);
  }
});

test('una entrada «(redacción)», entera o una línea, no es una novedad; una versión sin nada que cite un journey tampoco', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', '### v2 — 2026-03-18 — ortografía (redacción)');
  assert.equal(construirBundle(dir, { modo: 'ayuda' }).bundle.novedades, undefined);
  const otro = copiarEjemplo();
  reemplazar(otro, 'bcdd/contrato.md', 'ahora "el pedido queda frenado hasta su aprobación".', 'ahora "el pedido queda frenado hasta su aprobación". (redacción)');
  assert.deepEqual(construirBundle(otro, { modo: 'ayuda' }).bundle.novedades.entradas.map((e) => e.textos), [[TEXTO_REQ]]);
});

test('solo los journeys con modo ayuda reciben novedad', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen: propuesto-por-agente', 'modos: [test, mision]\ndatos_origen: propuesto-por-agente');
  assert.equal(construirBundle(dir, { modo: 'validacion', entorno: 'staging' }).bundle.novedades, undefined);
});

test('«Diferencia detectada» y «Contradicción atajada» no son novedades para quien usa la pantalla', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', '- **Diferencia detectada:** RN-02, el sistema hoy avisa en vez de frenar.\n- **Contradicción atajada:** REQ-03, dos fuentes se contradecían.\n- **Pasa a fuera de alcance:**');
  const textos = construirBundle(dir, { modo: 'ayuda' }).bundle.novedades.entradas.map((e) => e.textos);
  assert.deepEqual(textos, [[TEXTO_V2, TEXTO_REQ]]);
});

test('un texto del contrato que no cumple la sección 9 (largo o jerga) no se muestra: sale uno genérico y el build avisa', () => {
  const dir = copiarEjemplo();
  const largo = 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis';
  reemplazar(dir, 'bcdd/contrato.md', 'antes "el encargado recibe un aviso", ahora "el pedido queda frenado hasta su aprobación".', largo);
  reemplazar(dir, 'bcdd/contrato.md', 'pasa de aviso a aprobación obligatoria.', 'el payload del endpoint cambia.');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true, 'es una advertencia, no un fallo');
  assert.deepEqual(r.bundle.novedades.entradas, [{ journey: 'J-01', origen: ORIGEN, orden: 2, textos: ['Esta pantalla cambió en la versión 2 del contrato. Repasá la guía para verlo.'] }]);
  assert.equal(r.avisos.length, 2);
  assert.match(r.avisos[0], /^bcdd\/contrato\.md: la novedad de J-01 \(versión 2\) no cumple la sección 9 \(tiene 27 palabras; el máximo es 25\): se muestra un texto genérico\.$/);
  assert.match(r.avisos[1], /usa jerga técnica \(«payload», «endpoint»\)/);
});

test('una entrada que no se entiende se avisa en el build y las otras siguen valiendo', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'bcdd/contrato.md', '### v1 — 2026-03-04 — reunión inicial', '### Primera versión\n- **Nuevo:** RN-02.\n\n### v1 — 2026-03-04 — reunión inicial');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.avisos, ['bcdd/contrato.md: Cambios: no entendí la entrada «### Primera versión» (tiene que ser «### vN — fecha — motivo»): no se usa para las novedades.']);
  assert.equal(r.bundle.novedades.entradas.length, 1);
});

test('con un ID que BCDD renombró al dividir el contrato, el journey con el ID viejo igual recibe la novedad', () => {
  const { entradas } = leerCambios('---\nbcdd: 1\n---\n## 5. Cambios\n\n### v4 — 2026-05-01 — ajuste\n- **Regla modificada:** VEN-RN-02, cambia el plazo.\n', { modo: 'bcdd' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 3, req: 'REQ-03', rn: ['RN-02'] } };
  const sin = calcularNovedades({ fuentes: [{ ruta: 'bcdd/ventas.md', entradas }], journeys: [journey], modo: 'bcdd' });
  assert.equal(sin.novedades, null);
  const con = calcularNovedades({ fuentes: [{ ruta: 'bcdd/ventas.md', entradas }], journeys: [journey], equivalencias: new Map([['RN-02', 'VEN-RN-02']]), modo: 'bcdd' });
  assert.deepEqual(con.novedades.entradas.map((e) => [e.journey, e.orden, e.textos]), [['J-01', 4, ['Cambió: cambia el plazo.']]]);
});

test('varias líneas de una entrada que citan al journey se juntan en una novedad (hasta tres textos, sin repetir)', () => {
  const lineas = [1, 2, 3, 4].map((n) => `- **Modificado:** REQ-03, cambio número ${n}.`).join('\n') + '\n- **Modificado:** RN-02, cambio número 1.';
  const { entradas } = leerCambios(`## 5. Cambios\n\n### v5 — 2026-05-01 — x\n${lineas}\n`, { modo: 'bcdd' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 5, req: 'REQ-03', rn: ['RN-02'] } };
  const { novedades } = calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [journey], modo: 'bcdd' });
  assert.deepEqual(novedades.entradas[0].textos, ['Cambió: cambio número 1.', 'Cambió: cambio número 2.', 'Cambió: cambio número 3.']);
});

test('modo propia: las novedades salen de «## Cambios» de cvdd/reglas.md, ordenadas por fecha; si de la línea no queda nada que decir, el texto es genérico', () => {
  const { entradas } = leerCambios('## Cambios\n\n- 2026-12-10 · alta de RN-01 y RN-02\n- 2026-12-12 · RN-02 ahora no se suma a otra promoción\n', { modo: 'propia' });
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-02'] } };
  const { novedades, avisos } = calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' });
  const origen = origenDe('cvdd/reglas.md');
  assert.deepEqual(avisos, []);
  assert.deepEqual(novedades, {
    ultimas: { [origen]: 20261212 },
    entradas: [
      { journey: 'J-01', origen, orden: 20261210, textos: ['Esta pantalla cambió el 2026-12-10. Repasá la guía para verlo.'] },
      { journey: 'J-01', origen, orden: 20261212, textos: ['Cambió: ahora no se suma a otra promoción.'] },
    ],
  });
});

test('un proyecto en modo propia: el bundle de ayuda lleva la novedad de reglas.md', () => {
  const dir = copiarEjemplo();
  // Pasa la demo a modo propia con las mismas reglas: reglas.md con su propia sección de cambios.
  escribir(dir, 'cvdd/reglas.md', `---\ncvdd-reglas: 1\nversion: 2\n---\n\n## Reglas del negocio\n\n| ID | Regla | Estado | Fuente |\n|---|---|---|---|\n| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | Acordada | Marta · 2026-03-17 |\n\n## Cambios\n\n- 2026-03-18 · RN-02 pasa de aviso a aprobación obligatoria\n`);
  reemplazar(dir, 'cvdd/cvdd.yaml', 'fuente: { tipo: bcdd, contrato: bcdd/contrato.md }', 'fuente: { tipo: propia, reglas: cvdd/reglas.md }');
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', '  req: REQ-03\n', '');
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true, JSON.stringify(r.problemas));
  assert.deepEqual(r.bundle.novedades.entradas.map((e) => [e.journey, e.orden, e.textos]), [['J-01', 20260318, ['Cambió: pasa de aviso a aprobación obligatoria.']]]);
  assert.equal(leer(dir, 'cvdd/reglas.md').includes('RN-02 pasa'), true);
});

// ── v0.4 endurecido (S12, A1 y A12): a producción solo viaja el texto de un cambio ───────────────────────────────────────────────
const APROBACION = '- Aprobado por el cliente: RN-02 y REQ-03 · Juan Pérez · mail · v3';
const todoElTexto = (r) => JSON.stringify(r.bundle.novedades ?? null);

test('A1 · una línea de aprobación del cliente (con nombre, medio y versión) no es una novedad y su nombre no sale del contrato', () => {
  // Dentro de la entrada v2: las novedades de v2 siguen igual y sin el nombre.
  const dentro = copiarEjemplo();
  reemplazar(dentro, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', `${APROBACION}\n- **Pasa a fuera de alcance:**`);
  const a = construirBundle(dentro, { modo: 'ayuda' });
  assert.deepEqual(a.bundle.novedades.entradas.map((e) => e.textos), [[TEXTO_V2, TEXTO_REQ]]);
  assert.doesNotMatch(todoElTexto(a), /Juan|P[eé]rez|mail|aprobado|Aprobado/);
  // Como entrada propia: no hay novedad de esa versión.
  const aparte = copiarEjemplo();
  reemplazar(aparte, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', `### v3 — 2026-03-20 — aprobación del cliente\n${APROBACION}\n\n### v2 — 2026-03-18 — reunión de seguimiento del 17/03`);
  const b = construirBundle(aparte, { modo: 'ayuda' });
  assert.deepEqual((b.bundle.novedades?.entradas ?? []).filter((e) => e.orden === 3), []);
  assert.doesNotMatch(todoElTexto(b), /Juan|P[eé]rez|mail|aprobado|Aprobado/);
});

test('A1 · solo las etiquetas de cambio de BCDD valen: aprobación, entrega, línea base y lo que no tiene etiqueta no son novedades', () => {
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 3, req: 'REQ-03', rn: ['RN-02'] } };
  const novedad = (linea) => {
    const { entradas } = leerCambios(`## 5. Cambios\n\n### v3 — 2026-05-01 — x\n${linea}\n`, { modo: 'bcdd' });
    return calcularNovedades({ fuentes: [{ ruta: 'bcdd/contrato.md', entradas }], journeys: [journey], modo: 'bcdd' }).novedades;
  };
  // Cada etiqueta de cambio de BCDD (Actualizar: Nuevo, Modificado, Eliminado, pasa a fuera de alcance; y «Regla modificada»).
  const prefijo = (etiqueta) => (/nuev/i.test(etiqueta) ? 'Nuevo' : /elimin/i.test(etiqueta) ? 'Se quitó' : 'Cambió');
  for (const etiqueta of ['Nuevo', 'Nueva', 'Modificado', 'Modificada', 'Eliminado', 'Eliminada', 'Regla modificada', 'Regla nueva', 'Regla eliminada', 'Requisito modificado', 'Pasa a fuera de alcance', 'MODIFICADO']) {
    assert.deepEqual(novedad(`- **${etiqueta}:** RN-02, cambia el plazo de entrega.`)?.entradas.map((e) => e.textos), [[`${prefijo(etiqueta)}: cambia el plazo de entrega.`]], etiqueta);
  }
  // Lo que no es un cambio de lo que la persona hace en la pantalla.
  for (const linea of [
    '- Aprobado por el cliente: RN-02 y REQ-03 · Juan Pérez · mail · v3',
    '- **Aprobado por el cliente:** RN-02, la aprobó Juan Pérez.',
    '- **Aprobación del equipo:** REQ-03 · Ana Ruiz · v3',
    '- **Entregado:** REQ-03, lo confirmó Ana Ruiz por mail.',
    '- **Construido a riesgo:** RN-02 · decide Ana Ruiz · 2026-05-01',
    '- **Línea base:** RN-02 y REQ-03 vigentes, declarados por Ana Ruiz.',
    '- RN-02 y REQ-03 sin etiqueta, cambia el plazo de entrega.',
    '- **Nota:** RN-02, cambia el plazo de entrega.',
  ]) assert.equal(novedad(linea), null, linea);
  // Con una etiqueta de cambio pero con nombre, medio o versión al final, tampoco: ese pedazo no es de la persona que usa la pantalla.
  for (const linea of [
    '- **Modificado:** RN-02, cambia el plazo · Juan Pérez · mail · v3',
    '- **Modificado:** RN-02, cambia el plazo, lo aprobó Juan Pérez · v3',
    '- **Modificado:** RN-02, cambia el plazo · reunión',
  ]) assert.equal(novedad(linea), null, linea);
});

test('A1 · modo propia: lo que sigue al primer « · » de la línea (quién lo confirmó, por qué medio) nunca viaja, y una aprobación o entrega no es una novedad', () => {
  const journey = { id: 'J-01', modos: ['ayuda'], contrato: { version: 1, rn: ['RN-02'] } };
  const texto = (lineas) => {
    const { entradas } = leerCambios(`## Cambios\n\n${lineas}\n`, { modo: 'propia' });
    return calcularNovedades({ fuentes: [{ ruta: 'cvdd/reglas.md', entradas }], journeys: [journey], modo: 'propia' }).novedades?.entradas.map((e) => e.textos) ?? null;
  };
  assert.deepEqual(texto('- 2026-12-12 · RN-02 ahora no se suma a otra promoción · confirmó Rosa Díaz'), [['Cambió: ahora no se suma a otra promoción.']]);
  // Con el medio o la versión al final, la línea entera es de quien la anotó: no es una novedad.
  assert.equal(texto('- 2026-12-12 · RN-02 ahora no se suma a otra promoción · confirmó Rosa Díaz · mail'), null);
  assert.equal(texto('- 2026-12-12 · RN-02 ahora no se suma a otra promoción · v4'), null);
  assert.equal(texto('- 2026-12-13 · Aprobado por el cliente: RN-02 · Rosa Díaz · mail'), null);
  assert.equal(texto('- 2026-12-13 · Entregado: RN-02 · Rosa Díaz'), null);
});

test('A12 · U+2028, U+2029 y U+0085 también cortan la línea: lo que sigue no se cuela con la etiqueta de la anterior', () => {
  for (const corte of ['\u2028', '\u2029', '\u0085', '\r', '\v', '\f']) {
    const dir = copiarEjemplo();
    reemplazar(dir, 'bcdd/contrato.md', '- **Pasa a fuera de alcance:**', `- **Modificado:** REQ-03, pasa de aviso a aprobación obligatoria.${corte}- **Aprobado por el cliente:** RN-02 · Zoilo Quispe · mail · v3${corte}- **Pasa a fuera de alcance:**`);
    const r = construirBundle(dir, { modo: 'ayuda' });
    assert.doesNotMatch(todoElTexto(r), /Zoilo|Quispe|mail|Aprobado/, JSON.stringify(corte));
    assert.deepEqual(r.bundle.novedades.entradas.map((e) => e.textos), [[TEXTO_V2, TEXTO_REQ]], JSON.stringify(corte));
  }
  const { entradas } = leerCambios('## 5. Cambios\n\n### v2 — 2026-03-18 — x\n- **Nuevo:** REQ-01, uno.\u2028- **Modificado:** REQ-02, dos.\n', { modo: 'bcdd' });
  assert.deepEqual(entradas[0].items.map((i) => i.etiqueta), ['Nuevo', 'Modificado']);
});
