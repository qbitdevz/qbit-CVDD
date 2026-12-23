// v0.5 · `agente` de cvdd.yaml (docs/cvdd.md §4.1, §11.1): proveedor y modelo del agente ingenuo. `cvdd lint` lo valida;
// sin el bloque valen anthropic y claude-haiku-5-5.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, cvdd, limpiar, lint, proyecto, RAIZ } from './helpers.mjs';
import { cargarConfig, PROVEEDORES_AGENTE } from '../skills/cvdd/scripts/lib/journey.mjs';
import { PROVEEDORES } from '../skills/cvdd/scripts/agente/proveedores.mjs';

afterEach(limpiar);

// Las claves falsas se arman al correr: el texto del test no tiene nada con forma de clave real (los filtros de secretos lo bloquean).
const CLAVE_ESCRITA = ['sk', 'ant', 'xxx'].join('-');
const conAgente = (bloque) => CONFIG.replace('roles:', `${bloque}roles:`);
const errores = (r) => r.stdout.split('\n').filter((l) => l.startsWith('✖'));

describe('cvdd lint valida «agente»', () => {
  test('anthropic con un modelo, solo uno de los dos o sin el bloque: sin errores', () => {
    for (const bloque of ['agente:\n  proveedor: anthropic\n  modelo: claude-haiku-5-5\n', 'agente: { proveedor: anthropic, modelo: claude-sonnet-5-5 }\n', 'agente: { modelo: claude-opus-5-5 }\n', 'agente: { proveedor: anthropic }\n', 'agente: {}\n', '']) {
      const r = lint(proyecto({ config: conAgente(bloque) }));
      assert.deepEqual(errores(r), [], bloque);
      assert.equal(r.code, 0, bloque);
      assert.equal(r.stderr, '');
    }
  });

  test('el ejemplo, sin tocar, sigue igual: sin errores (el bloque agente es opcional)', () => {
    const r = cvdd(['lint', 'ejemplos/distribuidora-norte'], RAIZ);
    assert.equal(r.code, 0);
    assert.deepEqual(errores(r), []);
  });

  const casos = [
    ['un valor que no es un mapa', 'agente: anthropic\n', 'el campo «agente» de cvdd.yaml tiene que ser un mapa con «proveedor» y «modelo»'],
    ['un proveedor que no existe', 'agente:\n  proveedor: openai\n', 'agente.proveedor «openai» inválido (anthropic)'],
    ['un proveedor que no es texto', 'agente:\n  proveedor: 7\n', 'agente.proveedor «7» inválido (anthropic)'],
    ['un modelo con espacios', 'agente:\n  modelo: "claude haiku"\n', 'agente.modelo «claude haiku» inválido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)'],
    ['un modelo vacío', 'agente:\n  modelo: ""\n', 'agente.modelo «» inválido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)'],
    ['un modelo que no es texto', 'agente:\n  modelo: 5\n', 'agente.modelo «5» inválido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)'],
    ['una clave que no existe (la clave de la API no se escribe en cvdd.yaml)', `agente:\n  proveedor: anthropic\n  clave: ${CLAVE_ESCRITA}\n`, 'agente.clave no existe (las claves son «proveedor» y «modelo»; la clave de la API va solo en la variable de entorno del proveedor)'],
  ];
  for (const [nombre, bloque, mensaje] of casos) {
    test(`error: ${nombre}`, () => {
      const r = lint(proyecto({ config: conAgente(bloque) }));
      assert.equal(r.code, 1);
      assert.equal(r.stderr, '');
      assert.ok(errores(r).includes(`✖ cvdd/cvdd.yaml: ${mensaje}.`), `${errores(r).join('\n')}\n— no tiene —\n${mensaje}`);
      // El error nunca repite un valor secreto escrito por error en el archivo.
      assert.equal(r.stdout.includes(CLAVE_ESCRITA), false);
    });
  }
});

test('cargarConfig deja el agente normalizado, con los valores por defecto', () => {
  const de = (bloque) => cargarConfig(proyecto({ config: conAgente(bloque) })).config.agente;
  assert.deepEqual(de(''), { proveedor: 'anthropic', modelo: 'claude-haiku-5-5' });
  assert.deepEqual(de('agente: { modelo: claude-sonnet-5-5 }\n'), { proveedor: 'anthropic', modelo: 'claude-sonnet-5-5' });
  assert.deepEqual(de('agente: { proveedor: anthropic, modelo: " claude-opus-5-5 " }\n'), { proveedor: 'anthropic', modelo: 'claude-opus-5-5' });
});

test('los proveedores que acepta cvdd.yaml son los que el agente sabe crear', () => {
  assert.deepEqual(PROVEEDORES_AGENTE, ['anthropic']);
  assert.deepEqual(Object.keys(PROVEEDORES), PROVEEDORES_AGENTE);
});

// ── S15 · D8: lint solo repite valores en una línea y nunca uno que parece una clave ─────────────────────────────
describe('cvdd lint no repite un valor que parece una clave ni más de una línea', () => {
  const FALSA = ['sk', 'ant', 'api03', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('-');
  const largo = 'palabra '.repeat(40);
  const casos = [
    ['agente.proveedor', `agente:\n  proveedor: ${FALSA}\n`, 'agente.proveedor «(valor oculto)» inválido (anthropic)'],
    ['agente.modelo', `agente:\n  modelo: ${FALSA}\n`, 'agente.modelo «(valor oculto)» inválido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)'],
    ['una clave desconocida con la clave como nombre', `agente:\n  ${FALSA}: 1\n`, 'agente.(valor oculto) no existe (las claves son «proveedor» y «modelo»)'],
    ['un proveedor largo', `agente:\n  proveedor: ${largo}\n`, `agente.proveedor «${largo.slice(0, 39)}…» inválido (anthropic)`],
    ['un modelo largo', `agente:\n  modelo: ${largo}\n`, `agente.modelo «${largo.slice(0, 59)}…» inválido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)`],
    ['una clave desconocida larga', `agente:\n  ${largo.trim()}: 1\n`, `agente.${largo.slice(0, 39)}… no existe (las claves son «proveedor» y «modelo»)`],
  ];
  for (const [nombre, bloque, mensaje] of casos) {
    test(`error: ${nombre}`, () => {
      const r = lint(proyecto({ config: conAgente(bloque) }));
      assert.equal(r.code, 1);
      assert.equal(r.stderr, '');
      assert.ok(errores(r).includes(`✖ cvdd/cvdd.yaml: ${mensaje}.`), `${errores(r).join('\n')}\n— no tiene —\n${mensaje}`);
      assert.equal(r.stdout.includes(FALSA), false, 'la clave no sale');
      assert.equal(r.stdout.includes('AbCdEfGh'), false, 'ni un pedazo');
    });
  }

  test('un valor con saltos de línea o caracteres de control sale en una sola línea', () => {
    for (const bloque of ['agente:\n  proveedor: "uno\\ndos\\u001b[31mrojo"\n', 'agente:\n  modelo: "uno\\ndos\\u2028tres"\n']) {
      const r = lint(proyecto({ config: conAgente(bloque) }));
      assert.equal(r.code, 1, bloque);
      const mias = r.stdout.split('\n').filter((l) => /agente\.(proveedor|modelo)/.test(l));
      assert.equal(mias.length, 1, `una sola línea: ${r.stdout}`);
      assert.match(mias[0], /«uno dos/);
      assert.equal(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(mias[0]), false);
    }
  });

  test('un modelo válido y de nombre normal sigue sin error (con o sin guiones largos)', () => {
    for (const modelo of ['claude-haiku-5-5', 'claude-opus-5-5', 'gpt-x:latest', 'mi-modelo-propio-2026-04-01-v2', 'task-management-model']) {
      const r = lint(proyecto({ config: conAgente(`agente:\n  modelo: ${modelo}\n`) }));
      assert.deepEqual(errores(r), [], modelo);
    }
  });
});
