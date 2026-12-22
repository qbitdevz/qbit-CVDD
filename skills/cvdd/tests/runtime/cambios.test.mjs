// v0.4 · Cambios (docs/cvdd.md §7.3, §10): la sección «Cambios» del contrato BCDD (`### vN — fecha — motivo` con una lista de
// `**Etiqueta:** IDs y texto`) y la de cvdd/reglas.md (una línea por cambio, con su fecha) se leen sin tocar nada; lo que no se
// entiende se avisa y se salta, nunca corta el build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { leerCambios } from '../../scripts/lib/cambios.mjs';
import { EJEMPLO, EJEMPLO_SOLO } from './helpers.mjs';

const CONTRATO = readFileSync(join(EJEMPLO, 'bcdd', 'contrato.md'), 'utf8');
const SOLO = readFileSync(join(EJEMPLO_SOLO, 'cvdd', 'reglas.md'), 'utf8');

const conCambios = (cuerpo, titulo = '## 5. Cambios') => `---\nbcdd: 1\nversion: 3\n---\n\n# Contrato\n\n## 4. Requisitos\n\n| ID | Requisito |\n|---|---|\n| REQ-01 | Algo |\n\n${titulo}\n\n${cuerpo}\n\n## 6. Fuentes\n\n- docs/\n`;

test('el contrato de ejemplo: v2 con sus cinco líneas (etiqueta, texto y las RN/REQ que cita) y v1', () => {
  const { entradas, avisos } = leerCambios(CONTRATO, { modo: 'bcdd' });
  assert.deepEqual(avisos, []);
  assert.deepEqual(entradas.map((e) => [e.orden, e.version, e.fecha, e.titulo, e.redaccion]), [
    [2, 2, '2026-03-18', 'reunión de seguimiento del 17/03', false],
    [1, 1, '2026-03-04', 'reunión inicial', false],
  ]);
  assert.deepEqual(entradas[0].items.map((i) => [i.etiqueta, i.citas, i.redaccion]), [
    ['Regla modificada', ['RN-02'], false],
    ['Modificado', ['REQ-03'], false],
    ['Nuevo', ['REQ-04', 'RN-06'], false],
    ['Eliminado', ['REQ-05'], false],
    ['Pasa a fuera de alcance', [], false],
  ]);
  assert.equal(entradas[0].items[0].texto, 'RN-02, antes "el encargado recibe un aviso", ahora "el pedido queda frenado hasta su aprobación".');
  assert.deepEqual(entradas[1].items.map((i) => [i.etiqueta, i.texto, i.citas]), [[null, 'Versión inicial.', []]]);
});

test('«(redacción)» en el título de la entrada la marca entera; en una línea, solo esa línea (también sin tilde o descompuesta)', () => {
  const { entradas, avisos } = leerCambios(conCambios([
    '### v3 — 2026-04-01 — ortografía (redacción)',
    '- **Regla modificada:** RN-02, se corrigieron las tildes.',
    '',
    '### v2 — 2026-03-18 — reunión',
    '- **Regla modificada:** RN-02, ahora queda frenado. (redacción)',
    '- **Modificado:** REQ-03, pasa de aviso a aprobación.',
    '- **Regla modificada:** RN-01, ajuste de mayúsculas (redaccion)',
    `- **Regla modificada:** RN-03, ajuste (redacción)`,
  ].join('\n')), { modo: 'bcdd' });
  assert.deepEqual(avisos, []);
  assert.equal(entradas[0].redaccion, true);
  assert.equal(entradas[1].redaccion, false);
  assert.deepEqual(entradas[1].items.map((i) => [i.citas[0], i.redaccion]), [['RN-02', true], ['REQ-03', false], ['RN-01', true], ['RN-03', true]]);
});

test('la sección también se lee en inglés («Changes») y las entradas salen por versión, la más nueva primero', () => {
  const { entradas } = leerCambios(conCambios('### v1 — 2026-03-04 — first\n- Initial version.\n\n### v10 — 2026-05-01 — ten\n- **New:** REQ-01.\n\n### v9 — 2026-04-01 — nine\n- **Modified:** RN-02.', '## 5. Changes'), { modo: 'bcdd' });
  assert.deepEqual(entradas.map((e) => e.orden), [10, 9, 1]);
});

test('una entrada que no se entiende se avisa y se salta; las demás se siguen leyendo, y nada lanza', () => {
  const { entradas, avisos } = leerCambios(conCambios([
    'Nota suelta antes de las entradas.',
    '### Versión tres',
    '- **Modificado:** REQ-01.',
    '### v2 — 2026-03-18 — reunión',
    '- **Modificado:** REQ-01, cambia.',
  ].join('\n')), { modo: 'bcdd' });
  assert.deepEqual(entradas.map((e) => e.orden), [2]);
  assert.deepEqual(avisos, [
    'Cambios: no entendí la entrada de la línea 17 (tiene que ser «### vN — fecha — motivo»): no se usa para las novedades.',
    'Cambios: hay texto fuera de una entrada «### vN» (en la línea 16): no se usa para las novedades.',
  ]);
});

test('sin la sección Cambios se avisa; los bloques de código y los comentarios no cuentan', () => {
  const sin = leerCambios('---\nbcdd: 1\n---\n\n## 4. Requisitos\n\nnada\n', { modo: 'bcdd' });
  assert.deepEqual(sin.entradas, []);
  assert.deepEqual(sin.avisos, ['Cambios: no encontré la sección «Cambios» (en el contrato es la sección 5).']);
  const con = leerCambios(conCambios('```\n### v9 — 2026-01-01 — ejemplo\n```\n<!-- ### v8 — 2026-01-01 — comentario -->\n### v2 — 2026-03-18 — real\n- **Nuevo:** REQ-01.'), { modo: 'bcdd' });
  assert.deepEqual(con.entradas.map((e) => e.orden), [2]);
  assert.deepEqual(con.avisos, []);
});

test('una línea continúa en la siguiente si está sangrada; los IDs con prefijo de módulo se leen enteros', () => {
  const { entradas } = leerCambios(conCambios('### v2 — 2026-03-18 — reunión\n- **Regla modificada:** VEN-RN-02, antes uno,\n  ahora otro. Ver también REQ-03.'), { modo: 'bcdd' });
  assert.deepEqual(entradas[0].items.map((i) => i.citas), [['VEN-RN-02', 'REQ-03']]);
  assert.match(entradas[0].items[0].texto, /antes uno, ahora otro\./);
});

test('modo propia: una línea por cambio con su fecha (lista, tabla o con vN); sin fecha se avisa; (redacción) se salta', () => {
  const reglas = `---\ncvdd-reglas: 1\nversion: 2\n---\n\n## Reglas del negocio\n\n| ID | Regla | Estado | Fuente |\n|---|---|---|---|\n| RN-01 | x | Acordada | y |\n\n## Cambios\n\n- 2026-12-10 · alta de RN-01 y RN-02 · confirmó Rosa\n- 2026-12-12 · RN-01 cambia el tope a $12.000\n- 2026-12-14 · RN-02, ortografía (redacción)\n| 2026-12-15 | RN-02 pasa a Acordada |\n- v3 · 2026-12-16 · RN-03 nueva\n- Una línea sin fecha\n`;
  const { entradas, avisos } = leerCambios(reglas, { modo: 'propia' });
  assert.deepEqual(entradas.map((e) => [e.orden, e.fecha, e.version, e.redaccion, e.items[0].citas]), [
    [20261216, '2026-12-16', 3, false, ['RN-03']],
    [20261215, '2026-12-15', null, false, ['RN-02']],
    [20261214, '2026-12-14', null, true, ['RN-02']],
    [20261212, '2026-12-12', null, false, ['RN-01']],
    [20261210, '2026-12-10', null, false, ['RN-01', 'RN-02']],
  ]);
  assert.deepEqual(avisos, ['Cambios: no entendí la línea 19 (tiene que empezar con la fecha AAAA-MM-DD): no se usa para las novedades.']);
});

test('el ejemplo de solo reglas se lee sin avisos', () => {
  const { entradas, avisos } = leerCambios(SOLO, { modo: 'propia' });
  assert.deepEqual(avisos, []);
  assert.ok(entradas.length >= 1);
  assert.ok(entradas.every((e) => Number.isInteger(e.orden)));
});

// S14 · A2: ningún aviso del build repite texto de Cambios (llega a los registros de CI): solo el archivo (lo agrega el build) y el número de línea.
test('S14 · los avisos de lectura no llevan texto de Cambios: ni nombres ni correos, en las tres formas (entrada, texto fuera, línea propia)', () => {
  const secretos = ['Zoilo Quispe', 'zoilo.q@cliente.com', 'Rosa Gómez'];
  const bcdd = leerCambios(conCambios([
    'Rosa Gómez aprobó antes de las entradas, escribile a zoilo.q@cliente.com.',
    '### Versión de Zoilo Quispe zoilo.q@cliente.com',
    '- **Modificado:** REQ-01, cambia.',
    '### v2 — 2026-03-18 — reunión',
    '- **Modificado:** REQ-01, cambia.',
  ].join('\n')), { modo: 'bcdd' });
  assert.equal(bcdd.avisos.length, 2);
  const propia = leerCambios('## Cambios\n\n- Zoilo Quispe confirmó por zoilo.q@cliente.com\n- 2026-12-12 · RN-01 cambia\n', { modo: 'propia' });
  assert.deepEqual(propia.avisos, ['Cambios: no entendí la línea 3 (tiene que empezar con la fecha AAAA-MM-DD): no se usa para las novedades.']);
  for (const aviso of [...bcdd.avisos, ...propia.avisos]) {
    for (const s of secretos) assert.ok(!aviso.includes(s), `el aviso repite «${s}»: ${aviso}`);
    assert.doesNotMatch(aviso, /@|Gómez|Quispe/);
  }
});

test('S14 · una línea larga o con separadores raros tampoco se repite en los avisos', () => {
  const larga = `Lo confirmó ${'Zoilo Quispe '.repeat(20)}`;
  const { avisos } = leerCambios(`## Cambios\n\n- ${larga}\n- ${larga}\u2028zoilo.q@cliente.com\n`, { modo: 'propia' });
  assert.deepEqual(avisos, [
    'Cambios: no entendí la línea 3 (tiene que empezar con la fecha AAAA-MM-DD): no se usa para las novedades.',
    'Cambios: no entendí la línea 4 (tiene que empezar con la fecha AAAA-MM-DD): no se usa para las novedades.',
  ]);
});
