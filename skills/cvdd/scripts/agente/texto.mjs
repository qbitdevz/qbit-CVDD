// Texto del modelo que va a un informe o de vuelta al modelo: una línea, sin caracteres de control (ni de terminal), recortada.
// Lo que dice el modelo nunca puede agregar líneas ni secuencias de escape a lo que imprime CVDD.
export function unaLinea(texto, max = 200) {
  if (typeof texto !== 'string') return '';
  const t = texto.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// 5230 → «5.230» (separador de miles como en el resto de CVDD).
export const miles = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
