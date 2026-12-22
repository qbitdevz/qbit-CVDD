// Sello (docs/cvdd.md §6.1, Anexo A.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizar, sello, sellosDeRN } from '../skills/cvdd/scripts/lib/sello.mjs';
import { leerContrato } from '../skills/cvdd/scripts/lib/contrato.mjs';
import { EJEMPLO, RAIZ } from './helpers.mjs';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { norm } from '../skills/cvdd/scripts/lib/contrato.mjs';

const RN02 = 'Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';

test('RN-02 del contrato de ejemplo da sha256:0d21927f8dce', () => {
  const rn02 = leerContrato(join(EJEMPLO, 'bcdd', 'contrato.md')).rn.find((r) => r.id === 'RN-02');
  assert.equal(rn02.regla, RN02);
  assert.equal(sello(rn02.regla), 'sha256:0d21927f8dce');
  assert.deepEqual(sellosDeRN(rn02), { regla: 'sha256:0d21927f8dce' });
});

test('espacios dobles, «SUPERE» y «limite» sin tilde dan el mismo sello', () => {
  const variante = 'Cuando un pedido hace que el comprador  SUPERE su  limite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';
  assert.equal(sello(variante), 'sha256:0d21927f8dce');
});

test('cambiar «supere» por «alcance» da otro sello', () => {
  const otro = sello(RN02.replace('supere', 'alcance'));
  assert.notEqual(otro, 'sha256:0d21927f8dce');
  assert.match(otro, /^sha256:[0-9a-f]{12}$/);
});

test('normalizar: NFD, sin diacríticos, minúsculas, espacios colapsados y recortados; el punto final se conserva', () => {
  assert.equal(normalizar('  ÁRBOL\tcon   ñandú.  '), 'arbol con nandu.');
  assert.notEqual(sello('Regla.'), sello('Regla'));
});

test('el texto ya descompuesto (NFD) y el compuesto (NFC) dan el mismo sello', () => {
  assert.equal(sello('límite'.normalize('NFD')), sello('límite'.normalize('NFC')));
});

test('regla y ejemplo se sellan por separado', () => {
  const s = sellosDeRN({ id: 'RN-02', regla: RN02, ejemplo: 'Pide $80.000 → espera.' });
  assert.equal(s.regla, 'sha256:0d21927f8dce');
  assert.equal(s.ejemplo, sello('Pide $80.000 → espera.'));
});

// --- Pendientes S4: una sola fuente para la normalización ---
test('S4: norm (contrato) y normalizar (sello) dan siempre lo mismo', () => {
  for (const t of ['  ÁRBOL\tcon   ñandú.  ', 'A confirmar', 'Ñandú', 'n\u0303a\u0301', '\u0300x\u036f', '', 12]) {
    assert.equal(norm(t), normalizar(t), JSON.stringify(t));
  }
  assert.equal(norm('Descartada'), 'descartada');
  assert.equal(norm(' Reglas   del  Negócio '), 'reglas del negocio');
});

test('S4: el sello no cambió (RN-02 → sha256:0d21927f8dce, también con la marca combinante suelta)', () => {
  assert.equal(sello(RN02), 'sha256:0d21927f8dce');
  assert.equal(sello(RN02.replace('límite', 'limite')), 'sha256:0d21927f8dce');
  assert.equal(sello(RN02.replace('límite', 'li\u0301mite')), 'sha256:0d21927f8dce');
});

test('S4: el código no lleva marcas combinantes literales (se escriben como rango \\u0300-\\u036f)', () => {
  for (const f of ['sello.mjs', 'contrato.mjs']) {
    const fuente = readFileSync(join(RAIZ, 'skills', 'cvdd', 'scripts', 'lib', f), 'utf8');
    assert.doesNotMatch(fuente, /[\u0300-\u036f]/, f);
  }
  assert.match(readFileSync(join(RAIZ, 'skills', 'cvdd', 'scripts', 'lib', 'sello.mjs'), 'utf8'), /\[\\u0300-\\u036f\]/);
});
