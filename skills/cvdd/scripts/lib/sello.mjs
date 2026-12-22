// Seal of a contract text (docs/cvdd.md §6.1).
//   1. Normalize: NFD, strip combining marks U+0300–U+036F, lowercase, collapse
//      whitespace, trim. Punctuation is NOT stripped.
//   2. SHA-256 of the result in UTF-8, first 12 hex characters, prefixed `sha256:`.
// The rule text (column Regla) and the example text (column Ejemplo) are sealed separately.
import { createHash } from 'node:crypto';

export function normalizar(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function sello(texto) {
  const hex = createHash('sha256').update(normalizar(texto), 'utf8').digest('hex');
  return `sha256:${hex.slice(0, 12)}`;
}

// Seals for one RN: { regla } plus { ejemplo } when the RN has an approved example.
export function sellosDeRN(rn) {
  const out = { regla: sello(rn.regla) };
  if (rn.ejemplo !== undefined) out.ejemplo = sello(rn.ejemplo);
  return out;
}
