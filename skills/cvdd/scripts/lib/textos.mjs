// Largo y jerga de los textos que lee una persona (docs/cvdd.md §9).
export const MAX_FRASES = 2;
export const MAX_PALABRAS = 25;
// «estado» queda afuera a propósito: su sentido técnico no se puede detectar.
export const JERGA = ['API', 'endpoint', 'payload', 'backend', 'frontend', 'DOM', 'query', 'schema', 'null', 'token', 'request', 'response', 'JSON'];

const RE_JERGA = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${JERGA.join('|')})s?(?![\\p{L}\\p{N}_])`, 'giu');
const tieneContenido = (t) => /[\p{L}\p{N}]/u.test(t);

export function contarPalabras(texto) {
  return String(texto).split(/\s+/).filter(tieneContenido).length;
}

// Una frase termina en . ! ? … seguido de espacio o del final; el punto de «$50.000» no corta.
export function contarFrases(texto) {
  return String(texto).split(/[.!?…]+[»"')\]]*(?=\s|$)/u).filter(tieneContenido).length;
}

export function jergaEn(texto) {
  const vistas = new Set();
  const out = [];
  for (const m of String(texto).matchAll(RE_JERGA)) {
    const clave = m[0].toLowerCase();
    if (!vistas.has(clave)) {
      vistas.add(clave);
      out.push(m[0]);
    }
  }
  return out;
}

// Devuelve los problemas de un texto como frases listas para «<campo> …».
export function revisarTexto(texto) {
  const out = [];
  const palabras = contarPalabras(texto);
  if (palabras > MAX_PALABRAS) out.push(`tiene ${palabras} palabras; el máximo es ${MAX_PALABRAS}.`);
  const frases = contarFrases(texto);
  if (frases > MAX_FRASES) out.push(`tiene ${frases} frases; el máximo es ${MAX_FRASES}.`);
  const jerga = jergaEn(texto);
  if (jerga.length) out.push(`usa jerga técnica (${jerga.map((j) => `«${j}»`).join(', ')}).`);
  return out;
}
