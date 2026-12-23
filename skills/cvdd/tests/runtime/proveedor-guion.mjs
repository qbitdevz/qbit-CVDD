// Proveedor de guion para las pruebas del agente ingenuo (docs/cvdd.md §11.1): responde lo que dice el guion, sin red ni modelo.
// Cada elemento del guion es una respuesta `{ accion: { nombre, entrada }, texto?, uso?, rechazo? }` o una función
// `(peticion) => respuesta | Promise<respuesta>` (que también puede lanzar un error o esperar la señal). Guarda cada
// petición que recibió en `peticiones`, para que una prueba mire exactamente lo que se le habría mandado al modelo.
// Cuando el guion se acaba, falla como un proveedor caído.
export function crearProveedorGuion(guion, { id = 'guion', modelo = 'modelo-de-guion', usoPorLlamada = { entrada: 100, salida: 10 } } = {}) {
  const pendientes = [...guion];
  const peticiones = [];
  return {
    id,
    modelo,
    peticiones,
    async decidir(peticion) {
      peticiones.push(peticion);
      const siguiente = pendientes.shift();
      if (siguiente === undefined) throw new Error('el guion del proveedor de prueba se acabó');
      const r = typeof siguiente === 'function' ? await siguiente(peticion) : siguiente;
      return { accion: null, texto: '', rechazo: false, uso: usoPorLlamada, ...r };
    },
  };
}

// Un paso del guion: una herramienta con sus datos y el motivo.
export const paso = (nombre, entrada = {}, motivo = 'porque sí') => ({ accion: { nombre, entrada: { ...entrada, motivo } } });
