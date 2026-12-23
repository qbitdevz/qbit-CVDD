// Texto del modelo que va a un informe o de vuelta al modelo: una línea, sin caracteres de control (ni de terminal), recortada.
// Lo que dice el modelo nunca puede agregar líneas ni secuencias de escape a lo que imprime CVDD.
export function unaLinea(texto, max = 200) {
  if (typeof texto !== 'string') return '';
  const t = texto.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// ¿Esto parece una clave de API? Lo que empieza con «sk-» (las de Anthropic y las de otros proveedores) o una palabra larga de letras, números,
// guiones y guiones bajos que nadie escribe a mano. Sirve para no repetir en un mensaje lo que alguien pudo pegar por error donde iba otra cosa.
const RE_CLAVE = /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{6,}|[A-Za-z0-9_-]{40,}/;
export const pareceClave = (valor) => typeof valor === 'string' && RE_CLAVE.test(unaLinea(valor.normalize('NFKC').replace(/\p{Cf}/gu, ''), Number.POSITIVE_INFINITY));

export const VALOR_OCULTO = '(valor oculto)';
// Un valor que escribió una persona (un argumento, un campo de cvdd.yaml) para repetirlo en un mensaje: en una línea, recortado, y sin mostrar
// jamás algo que parezca una clave.
// `secreto`: un valor que se conoce y no se puede repetir (la clave del entorno), tenga la forma que tenga.
export function valorSeguro(valor, max = 60, { secreto } = {}) {
  const t = String(valor ?? '');
  return pareceClave(t) || (typeof secreto === 'string' && secreto !== '' && t.includes(secreto)) ? VALOR_OCULTO : unaLinea(t, max);
}

// 5230 → «5.230» (separador de miles como en el resto de CVDD).
export const miles = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
