// Sello (docs/cvdd.md §6.1, Anexo A.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizar, sello, sellosDeRN } from '../skills/cvdd/scripts/lib/sello.mjs';
import { leerContrato } from '../skills/cvdd/scripts/lib/contrato.mjs';
import { EJEMPLO } from './helpers.mjs';
import { join } from 'node:path';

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
