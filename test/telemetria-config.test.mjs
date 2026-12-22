// v0.4 · `telemetria` de cvdd.yaml (docs/cvdd.md §4.1, §10): proveedor posthog o ninguno, con el consentimiento previo siempre
// «requerido». `cvdd lint` lo valida; sin el bloque, o con «ninguno», CVDD no envía nada.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, cvdd, limpiar, lint, proyecto, copiarEjemplo, RAIZ } from './helpers.mjs';
import { cargarConfig } from '../skills/cvdd/scripts/lib/journey.mjs';

afterEach(limpiar);

const conTelemetria = (bloque) => CONFIG.replace('roles:', `${bloque}roles:`);
const errores = (r) => r.stdout.split('\n').filter((l) => l.startsWith('✖'));

describe('cvdd lint valida «telemetria»', () => {
  test('posthog con consentimiento requerido, o ninguno, o sin el bloque: sin errores ni advertencias nuevas', () => {
    for (const bloque of ['telemetria:\n  proveedor: posthog\n  consentimiento: requerido\n', 'telemetria: { proveedor: posthog, consentimiento: requerido }\n', 'telemetria:\n  proveedor: ninguno\n', 'telemetria: { proveedor: ninguno, consentimiento: requerido }\n', '']) {
      const r = lint(proyecto({ config: conTelemetria(bloque) }));
      assert.deepEqual(errores(r), [], bloque);
      assert.equal(r.code, 0, bloque);
      assert.equal(r.stderr, '');
    }
  });

  test('el ejemplo, sin tocar, sigue igual: sin errores (el bloque telemetria es opcional)', () => {
    const r = cvdd(['lint', 'ejemplos/distribuidora-norte'], RAIZ);
    assert.equal(r.code, 0);
    assert.deepEqual(errores(r), []);
  });

  const casos = [
    ['un valor que no es un mapa', 'telemetria: posthog\n', 'el campo «telemetria» de cvdd.yaml tiene que ser un mapa con «proveedor» y «consentimiento»'],
    ['sin proveedor', 'telemetria:\n  consentimiento: requerido\n', 'falta «telemetria.proveedor» en cvdd.yaml (posthog o ninguno)'],
    ['un proveedor que no existe', 'telemetria:\n  proveedor: mixpanel\n  consentimiento: requerido\n', 'telemetria.proveedor «mixpanel» inválido (posthog o ninguno)'],
    ['posthog sin consentimiento', 'telemetria:\n  proveedor: posthog\n', 'con «telemetria.proveedor: posthog» falta «telemetria.consentimiento: requerido»: CVDD no envía nada sin el consentimiento previo de la persona (sección 10)'],
    ['un consentimiento que no es requerido', 'telemetria:\n  proveedor: posthog\n  consentimiento: opcional\n', 'telemetria.consentimiento «opcional» inválido: el único valor es «requerido» (sección 10)'],
    ['una clave que no existe (un error de tipeo no puede bajar el consentimiento)', 'telemetria:\n  proveedor: posthog\n  consentimento: requerido\n', 'telemetria.consentimento no existe (las claves son «proveedor» y «consentimiento»)'],
  ];
  for (const [nombre, bloque, mensaje] of casos) {
    test(`error: ${nombre}`, () => {
      const r = lint(proyecto({ config: conTelemetria(bloque) }));
      assert.equal(r.code, 1);
      assert.equal(r.stderr, '');
      assert.ok(errores(r).includes(`✖ cvdd/cvdd.yaml: ${mensaje}.`), `${errores(r).join('\n')}\n— no tiene —\n${mensaje}`);
    });
  }
});

test('cargarConfig deja la telemetría normalizada: sin bloque o ninguno es «ninguno»; posthog lleva el consentimiento', () => {
  const de = (bloque) => cargarConfig(proyecto({ config: conTelemetria(bloque) })).config.telemetria;
  assert.deepEqual(de(''), { proveedor: 'ninguno' });
  assert.deepEqual(de('telemetria: { proveedor: ninguno }\n'), { proveedor: 'ninguno' });
  assert.deepEqual(de('telemetria: { proveedor: posthog, consentimiento: requerido }\n'), { proveedor: 'posthog', consentimiento: 'requerido' });
});

test('con la telemetría mal escrita el build tampoco sigue (es un error de cvdd.yaml)', async () => {
  const { construirBundle } = await import('../skills/cvdd/scripts/bundle/bundle.mjs');
  const dir = copiarEjemplo();
  const { writeFileSync, readFileSync } = await import('node:fs');
  const ruta = `${dir}/cvdd/cvdd.yaml`;
  writeFileSync(ruta, `${readFileSync(ruta, 'utf8')}telemetria:\n  proveedor: posthog\n`);
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, false);
  assert.match(r.problemas[0], /^cvdd\/cvdd\.yaml: con «telemetria\.proveedor: posthog» falta/);
});
