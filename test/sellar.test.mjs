// `cvdd sellar J-NN` (docs/cvdd.md §6.2, S3).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { sello } from '../skills/cvdd/scripts/lib/sello.mjs';
import { CONTRATO, CONFIG, JOURNEY, RAIZ, cvdd, leer, limpiar, lint, proyecto, sellar } from './helpers.mjs';

afterEach(limpiar);

const RUTA = 'cvdd/journeys/vendedor/J-01.yaml';
const VIEJO = 'sha256:0d21927f8dce';
const REGLA_NUEVA = 'Cuando un pedido hace que el comprador alcance su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';
const contratoCambiado = () => CONTRATO.replace(/Cuando un pedido .*? lo rechaza\./, REGLA_NUEVA);

test('actualiza el sello de un journey vencido y no cambia nada más (el lint pasa a verde)', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  assert.equal(lint(dir).code, 1);
  const nuevo = sello(REGLA_NUEVA);
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${VIEJO} → ${nuevo}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY.replace(VIEJO, nuevo));
  assert.equal(lint(dir).code, 0);
});

test('actualiza también el sello del ejemplo cuando el journey lo usa', () => {
  const ej = 'Pide $80.000 → espera.';
  const ej2 = 'Pide $90.000 → espera.';
  const conEj = (e) => CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? e : '—'} | ${estado} |`);
  const journey = JOURNEY.replace(`{ regla: "${VIEJO}" }`, `{ regla: "${VIEJO}", ejemplo: "${sello(ej)}" }`);
  const dir = proyecto({ contrato: conEj(ej2), journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, ejemplo: ${sello(ej)} → ${sello(ej2)}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(sello(ej), sello(ej2)));
});

test('funciona con el sello escrito en bloque, conservando comentarios y orden', () => {
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, `  RN-02:\n    regla: "${VIEJO}"   # sellado el 2026-03-18`);
  const dir = proyecto({ contrato: contratoCambiado(), journey });
  const r = sellar('J-01', dir);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(VIEJO, sello(REGLA_NUEVA)));
});

test('si el sello ya está al día no toca el archivo', () => {
  const dir = proyecto();
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, 'J-01: el sello ya está al día; no se cambió nada.\n');
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('un journey que no existe sale con 1 y no escribe nada', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  const r = sellar('J-09', dir);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'No encontré el journey J-09 en cvdd/journeys/.\n');
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('un journey que cita una RN que ya no existe no se puede sellar', () => {
  const contrato = CONTRATO.replace(/^\| RN-02 \|.*\n/m, '');
  const dir = proyecto({ contrato });
  const r = sellar('J-01', dir);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'J-01 cita RN-02, que no existe en el contrato: no puedo sellarlo.\n');
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('sin ID válido muestra el uso y sale con 2', () => {
  for (const args of [['sellar'], ['sellar', 'j1']]) {
    const r = cvdd(args, RAIZ);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n');
    assert.equal(r.code, 2);
  }
});

test('sellar en la carpeta actual cuando no se pasa carpeta', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  const r = cvdd(['sellar', 'J-01'], dir);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY.replace(VIEJO, sello(REGLA_NUEVA)));
});

test('sellar no toca cvdd.yaml ni el contrato', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  sellar('J-01', dir);
  assert.equal(leer(dir, 'cvdd/cvdd.yaml'), CONFIG);
  assert.equal(leer(dir, 'bcdd/contrato.md'), contratoCambiado());
});
