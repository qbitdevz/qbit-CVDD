// El ejemplo de Distribuidora Norte (Anexo A) y el parser de YAML.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseYaml, YamlError } from '../skills/cvdd/scripts/lib/yaml.mjs';
import { EJEMPLO, copiarEjemplo, limpiar, lint, sellar } from './helpers.mjs';

afterEach(limpiar);

test('el lint del ejemplo no tiene errores y avisa del borrador, de los datos del agente y de lo que falta cubrir', () => {
  const dir = copiarEjemplo();
  const r = lint(dir);
  assert.equal(r.stderr, '');
  assert.equal(r.code, 0);
  assert.equal(
    r.stdout,
    [
      'CVDD lint · contrato bcdd/contrato.md v2 (borrador) · 1 journey',
      '! bcdd/contrato.md: El contrato está en borrador: no ofrecer misiones al cliente todavía.',
      '! J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.',
      '! bcdd/contrato.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».',
      '! bcdd/contrato.md: RN-04 está acordada y no tiene journey ni motivo en «sin_mision».',
      '! bcdd/contrato.md: RN-05 está acordada y no tiene journey ni motivo en «sin_mision».',
      '',
      '0 errores, 5 advertencias.',
      '',
    ].join('\n'),
  );
});

test('el sello de J-01 del ejemplo está al día', () => {
  const dir = copiarEjemplo();
  const r = sellar('J-01', dir);
  assert.equal(r.stdout, 'J-01: el sello ya está al día; no se cambió nada.\n');
});

test('J-01 del ejemplo se lee como en el Anexo A.2 (con ruta por defecto y valor en los pasos de cambio)', () => {
  const j = parseYaml(readFileSync(join(EJEMPLO, 'cvdd', 'journeys', 'vendedor', 'J-01.yaml'), 'utf8'));
  assert.equal(j.id, 'J-01');
  assert.deepEqual(j.contrato, { version: 2, req: 'REQ-03', rn: ['RN-02'] });
  assert.deepEqual(j.sello, { 'RN-02': { regla: 'sha256:0d21927f8dce' } });
  assert.equal(j.pasos.length, 4);
  assert.deepEqual(j.pasos.filter((p) => p.evento === 'cambio').map((p) => p.valor), ['Almacén Sur', 'Harina 000 x 25 kg']);
  assert.equal(j.datos.comprador.credito_disponible, 50000);
  assert.deepEqual(j.limites, { tiempo_maximo_s: 90, errores_tolerados: 1 });
});

test('cvdd.yaml del ejemplo declara sin_mision para RN-01', () => {
  const c = parseYaml(readFileSync(join(EJEMPLO, 'cvdd', 'cvdd.yaml'), 'utf8'));
  assert.deepEqual(Object.keys(c.sin_mision), ['RN-01']);
  assert.equal(c.codigo, 'app');
});

test('yaml: rechaza tabulaciones, claves repetidas y escalares multilínea con el número de línea', () => {
  assert.throws(() => parseYaml('a: 1\n\tb: 2'), (e) => e instanceof YamlError && e.line === 2);
  assert.throws(() => parseYaml('a: 1\na: 2'), (e) => e instanceof YamlError && e.line === 2 && /repetida/.test(e.message));
  assert.throws(() => parseYaml('a: "uno\ndos"'), (e) => e instanceof YamlError && e.line === 1);
});

test('yaml: listas de mapas, flujo, comentarios y comillas', () => {
  const v = parseYaml('a:\n  - x: 1   # c\n    y: "dos # no"\n  - { z: [1, 2] }\nb: \'it\'\'s\'\n');
  assert.deepEqual(v, { a: [{ x: 1, y: 'dos # no' }, { z: [1, 2] }], b: "it's" });
});
