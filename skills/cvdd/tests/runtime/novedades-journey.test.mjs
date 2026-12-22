// S13 · el campo opcional `novedades` de un journey (docs/cvdd.md §5.1, §9, §11.3): versión (o fecha) → texto de la tarjeta de novedad que escribe el equipo.
// `validarJourney` lo valida; `cvdd lint` lo revisa como `dice` (error) y avisa si lleva `|`, `·`, un correo o un teléfono. Con el proyecto mínimo y la CLI
// de `test/helpers.mjs` (solo se leen desde acá).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../../scripts/lib/yaml.mjs';
import { validarJourney } from '../../scripts/lib/journey.mjs';
import { AVISO_PROPUESTO, JOURNEY, limpiar, lint, proyecto, salida } from '../../../../test/helpers.mjs';

afterEach(limpiar);

const ROLES = ['vendedor', 'encargado'];
const base = () => parseYaml(JOURNEY);
const validar = (data) => validarJourney(data, ROLES, 'bcdd').problemas;

function esperar(r, { code, stdout }) {
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, stdout);
  assert.equal(r.code, code);
}
const reemplazar = (texto, de, a) => {
  assert.ok(texto.includes(de), `el fixture no contiene «${de}»`);
  return texto.replace(de, a);
};

// ── S13: el campo opcional «novedades» (versión → texto escrito por el equipo) ────────────────────────────────────────────────────
test('S13: «novedades» es opcional; con versiones (número) o fechas (AAAA-MM-DD) y un texto cada una es válido', () => {
  const data = base();
  assert.deepEqual(validar(data), []);
  data.novedades = { 2: 'Ahora el pedido espera la aprobación del encargado.', '2026-12-12': 'El descuento cambió.' };
  assert.deepEqual(validar(data), []);
  data.novedades = null;
  assert.deepEqual(validar(data), [], 'vacío (null) es como no ponerlo');
});

test('S13: «novedades» que no es un mapa, con una clave que no es versión ni fecha o con un texto vacío o que no es texto, se rechaza con el motivo', () => {
  const mensajes = (novedades) => { const d = base(); d.novedades = novedades; return validar(d).map((p) => [p.codigo, p.donde, p.mensaje]); };
  assert.deepEqual(mensajes('Ahora cambia'), [['forma', undefined, 'novedades tiene que ser un mapa «versión: texto» (por ejemplo «2: "Ahora el pedido espera al encargado."»)']]);
  assert.deepEqual(mensajes(['uno']), [['forma', undefined, 'novedades tiene que ser un mapa «versión: texto» (por ejemplo «2: "Ahora el pedido espera al encargado."»)']]);
  assert.deepEqual(mensajes({ v2: 'texto' }), [['forma', undefined, 'novedades: la clave «v2» no es una versión (un número como 2) ni una fecha AAAA-MM-DD']]);
  assert.deepEqual(mensajes({ '2026-13-40': 'texto' }), [['forma', undefined, 'novedades: la clave «2026-13-40» no es una versión (un número como 2) ni una fecha AAAA-MM-DD']]);
  assert.deepEqual(mensajes({ 2: '' }), [['forma', undefined, 'novedades.2 tiene que ser un texto']]);
  assert.deepEqual(mensajes({ 2: '   ' }), [['forma', undefined, 'novedades.2 tiene que ser un texto']]);
  assert.deepEqual(mensajes({ 2: 5 }), [['forma', undefined, 'novedades.2 tiene que ser un texto']]);
  assert.deepEqual(mensajes({ 2: { a: 1 } }), [['forma', undefined, 'novedades.2 tiene que ser un texto']]);
});

test('S13: PRESERVE · un journey sin «novedades» sigue sin problemas y el resultado no trae el campo', () => {
  const { journey, problemas } = validarJourney(base(), ROLES, 'bcdd');
  assert.deepEqual(problemas, []);
  assert.equal(Object.hasOwn(journey, 'novedades'), false);
});

// ── el lint ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// S13: «novedades» (versión → texto de la tarjeta de novedad, escrito por el equipo) se lee como `dice`: va a producción tal cual.
const conNovedades = (lineas) => reemplazar(JOURNEY, 'datos_origen:', `novedades:\n${lineas}\ndatos_origen:`);

const AVISO_SIN_CAMBIO = (clave) => `! J-01: «novedades.${clave}» no coincide con ningún cambio de este journey en los Cambios (por versión o fecha): ese texto no se usa.`;

test('S13 · novedades: un texto que cumple la sección 9 y no lleva datos de personas pasa sin observaciones nuevas', () => {
  esperar(lint(proyecto({ journey: conNovedades('  2: "Ahora el pedido espera la aprobación del encargado. Mirá cómo."') })), { code: 0, stdout: salida() });
});

test('S13 · novedades: largo, frases y jerga se revisan como «dice» (error), con la versión en el mensaje', () => {
  const largo = Array.from({ length: 26 }, (_, i) => `palabra${i}`).join(' ');
  esperar(lint(proyecto({ journey: conNovedades(`  2: "${largo}"\n  3: "Uno. Dos. Tres."\n  4: "Ahora el payload cambia."`) })), {
    code: 1,
    stdout: salida({
      errores: [
        'J-01: «novedades.2» tiene 26 palabras; el máximo es 25.',
        'J-01: «novedades.3» tiene 3 frases; el máximo es 2.',
        'J-01: «novedades.4» usa jerga técnica («payload»).',
      ],
      // Las versiones 3 y 4 no existen en el contrato de ejemplo (S14): avisan, sin repetir el texto.
      avisos: [AVISO_SIN_CAMBIO(3), AVISO_SIN_CAMBIO(4), AVISO_PROPUESTO],
    }),
  });
});

test('S13 · novedades: «|», «·», un correo o una serie de dígitos como de teléfono avisan (no cortan) y el aviso no repite el texto', () => {
  const casos = [
    ['"Cambió el aviso | lo pidió Rosa."', 'contiene «|»'],
    ['"Cambió el aviso · lo pidió Rosa."', 'contiene «·»'],
    ['"Cambió el aviso, escribile a rosa@kiosco.com."', 'contiene un correo electrónico'],
    ['"Cambió el aviso, llamá al 11 5555-1234."', 'parece llevar un teléfono'],
    ['"Cambió el aviso, llamá al +54 9 11 5555 1234."', 'parece llevar un teléfono'],
    ['"Cambió el aviso | rosa@kiosco.com · 1155551234."', 'contiene «|», «·», un correo electrónico y parece llevar un teléfono'],
  ];
  for (const [texto, motivo] of casos) {
    esperar(lint(proyecto({ journey: conNovedades(`  2: ${texto}`) })), {
      code: 0,
      stdout: salida({ avisos: [`J-01: «novedades.2» se ve en producción y no debería llevar datos de una persona (${motivo}): sacalos.`, AVISO_PROPUESTO] }),
    });
  }
});

test('S13 · novedades: un importe o una fecha no se toman por un teléfono', () => {
  esperar(lint(proyecto({ journey: conNovedades('  2: "Desde el 2026-12-12 el tope es de $1.250.000."') })), { code: 0, stdout: salida() });
  esperar(lint(proyecto({ journey: conNovedades('  2: "Ahora son 15 por ciento, o 3 de 5 pedidos."') })), { code: 0, stdout: salida() });
});

test('S14 · novedades: la clave de versión es canónica: «02», «007» o «00» se rechazan como cualquier otra clave inválida; «0», «2» y «10» valen', () => {
  const mensajes = (novedades) => { const d = base(); d.novedades = novedades; return validar(d).map((p) => [p.codigo, p.donde, p.mensaje]); };
  for (const clave of ['02', '007', '00', '+2', '2.0', ' 2']) {
    assert.deepEqual(mensajes({ [clave]: 'texto' }), [['forma', undefined, `novedades: la clave «${clave}» no es una versión (un número como 2) ni una fecha AAAA-MM-DD`]], clave);
  }
  for (const clave of ['0', '2', '10', '2026-12-12']) assert.deepEqual(mensajes({ [clave]: 'texto' }), [], clave);
});

test('S14 · novedades: una clave «02» corta el lint con el mismo motivo que cualquier clave inválida', () => {
  esperar(lint(proyecto({ journey: conNovedades('  "02": "Cambió."') })), {
    code: 1,
    stdout: salida({ errores: ['J-01: novedades: la clave «02» no es una versión (un número como 2) ni una fecha AAAA-MM-DD.'] }),
  });
});

test('S14 · novedades: una clave que no coincide con ningún cambio de ese journey avisa en el lint (journey y clave, nunca el texto) y no corta', () => {
  esperar(lint(proyecto({ journey: conNovedades('  2: "Ahora el pedido espera al encargado."\n  7: "ZZ-SECRETO-ZZ."\n  2026-03-18: "ZZ-OTRO-ZZ."') })), {
    code: 0,
    stdout: salida({ avisos: [`J-01: «novedades.7» no coincide con ningún cambio de este journey en los Cambios (por versión o fecha): ese texto no se usa.`, `J-01: «novedades.2026-03-18» no coincide con ningún cambio de este journey en los Cambios (por versión o fecha): ese texto no se usa.`, AVISO_PROPUESTO] }),
  });
});

test('S14 · novedades: la clave que coincide con un cambio que cita al journey (la v2 del contrato de ejemplo) no avisa (PRESERVE)', () => {
  esperar(lint(proyecto({ journey: conNovedades('  2: "Ahora el pedido espera al encargado."') })), { code: 0, stdout: salida() });
});

test('S13 · novedades: una clave que no es versión ni fecha corta el lint con el motivo', () => {
  esperar(lint(proyecto({ journey: conNovedades('  segunda: "Cambió."') })), {
    code: 1,
    stdout: salida({ errores: ['J-01: novedades: la clave «segunda» no es una versión (un número como 2) ni una fecha AAAA-MM-DD.'] }),
  });
});

