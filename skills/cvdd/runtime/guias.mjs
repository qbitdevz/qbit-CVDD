// Cuántas guías (tours) hay abiertas (docs/cvdd.md §7.3): mientras haya una no se abre un aviso de novedad nuevo encima. Una guía está en curso
// desde que se lanza hasta que llama a su gancho de cierre (`alTerminar` o `alAbandonar`, uno de los dos, una vez): no depende de que
// el tour devuelva una promesa `terminado` ni de que esta se cumpla. Sin DOM: se prueba con node --test.

// Todos los ganchos de la lista, en orden; los que no están se saltean.
export const unir = (...fns) => (...args) => { for (const f of fns) f?.(...args); };

export function crearGuias() {
  let abiertas = 0;
  return {
    enCurso: () => abiertas > 0,
    // `iniciar(opciones)` empieza el tour y devuelve lo que sea; se le agrega el cierre a `alTerminar` y a `alAbandonar` (antes que los de quien
    // lanza, para que un gancho que falle no deje la guía contada como abierta). Si iniciar lanza, no queda nada abierto.
    lanzar(iniciar, opciones = {}) {
      let abierta = true;
      abiertas++;
      const cerrar = () => { if (abierta) { abierta = false; abiertas--; } };
      try {
        return iniciar({ ...opciones, alTerminar: unir(cerrar, opciones.alTerminar), alAbandonar: unir(cerrar, opciones.alAbandonar) });
      } catch (e) {
        cerrar();
        throw e;
      }
    },
  };
}
