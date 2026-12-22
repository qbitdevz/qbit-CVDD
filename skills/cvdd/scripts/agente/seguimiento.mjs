// Qué paso del journey era cada acción del agente, y dónde dudó (docs/cvdd.md §11.1). Lo decide CVDD mirando a qué elemento fue la acción
// (su ancla), no el modelo: el modelo no sabe cuál es el paso. Una acción «avanza» si es del tipo del paso (clic para `click`, elegir o
// escribir para `cambio`), va al elemento de un paso que todavía no se encontró y deja el valor que el paso pide. Los pasos se pueden hacer en
// cualquier orden. Todo lo demás es una duda: una acción rechazada, a otro elemento, repetida, de otro tipo o con otro valor. La duda se
// anota en el primer paso que todavía falta (y, si ya están todos, en «sobrantes»).
import { unaLinea } from './texto.mjs';

const MAX_MOTIVOS = 3;
const normal = (v) => String(v ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

export function crearSeguimiento(pasos) {
  const estado = pasos.map((p) => ({ encontrado: false, dudas: 0, motivos: [] }));
  let sobrantes = 0;
  const pideAccion = (p) => p.evento !== 'visible';
  const actual = () => pasos.findIndex((p, i) => pideAccion(p) && !estado[i].encontrado);
  const dudar = (motivoModelo) => {
    const i = actual();
    if (i === -1) {
      sobrantes++;
      return { avanza: false, paso: null };
    }
    estado[i].dudas++;
    const m = unaLinea(motivoModelo);
    if (m && estado[i].motivos.length < MAX_MOTIVOS) estado[i].motivos.push(m);
    return { avanza: false, paso: null };
  };

  return {
    // `accion`: { tipo, ancla?, valor?, rechazada?, motivoModelo? } → { avanza, paso }
    registrar({ tipo, ancla = null, valor = null, rechazada = null, motivoModelo = '' }) {
      if (rechazada || ancla === null || ancla === undefined) return dudar(motivoModelo);
      const i = pasos.findIndex((p, k) => p.ancla === ancla && !estado[k].encontrado && pideAccion(p));
      if (i === -1) return dudar(motivoModelo);
      const paso = pasos[i];
      if (paso.evento === 'click' ? tipo !== 'clic' : tipo === 'clic') return dudar(motivoModelo);
      if (paso.evento === 'cambio') {
        const pedido = normal(paso.valor);
        if (!valor || (normal(valor.valor) !== pedido && normal(valor.etiqueta) !== pedido)) return dudar(motivoModelo);
      }
      estado[i].encontrado = true;
      return { avanza: true, paso: i + 1 };
    },
    // `visibles`: { ancla: boolean }, lo que CVDD vio al final para los pasos `visible` (no piden ninguna acción).
    resumen({ visibles = {} } = {}) {
      const lista = pasos.map((p, i) => {
        const encontrado = pideAccion(p) ? estado[i].encontrado : visibles[p.ancla] === true;
        return { n: i + 1, evento: p.evento, dice: p.dice, encontrado, sinDudas: encontrado && estado[i].dudas === 0, dudas: estado[i].dudas, motivosDelModelo: [...estado[i].motivos] };
      });
      const perdido = lista.find((p) => !p.encontrado || p.dudas > 0);
      return { pasos: lista, perdidoEn: perdido ? perdido.n : null, sobrantes };
    },
  };
}
