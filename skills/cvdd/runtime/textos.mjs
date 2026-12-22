// Textos de la guía (tour y misión), en español (voseo, como los journeys). Los textos de los pasos, `espera` y `titulo`
// no están aquí: los pone el journey. Los de la misión están aparte (textos-mision.mjs) para que el build de ayuda no los lleve.
export const TEXTOS = {
  siguiente: 'Siguiente',
  listo: 'Listo',
  cerrarGuia: 'Cerrar la guía',
  cierreTitulo: 'Esto es lo que tenías que ver',
  novedadTitulo: 'Novedad',
  // La tarjeta de una novedad sin texto del equipo (`novedades` del journey): una plantilla fija con el título del journey, nunca texto de los Cambios.
  novedadTexto: (titulo) => `Cambió cómo funciona: «${titulo}». ¿Querés ver el recorrido?`,
  novedadIntro: (titulo) => `Cambió cómo funciona: «${titulo}». Te mostramos el recorrido.`,
  novedadVer: 'Ver cómo funciona',
  novedadAhoraNo: 'Ahora no',
  novedadEmpezar: 'Empezar',
  ayudaTitulo: 'Ayuda',
  ayudaPregunta: '¿Con qué necesitás ayuda en esta pantalla?',
  ayudaHecho: 'ya la viste',
  ayudaCerrar: 'Cerrar',
  valorIncorrecto: (valor) => `Todavía no es lo que pide el paso. Elegí «${valor}».`,
};
