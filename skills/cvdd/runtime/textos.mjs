// Textos de la guía (tour y misión), en español (voseo, como los journeys). Los textos de los pasos, `espera` y `titulo`
// no están aquí: los pone el journey. Los de la misión están aparte (textos-mision.mjs) para que el build de ayuda no los lleve.
export const TEXTOS = {
  siguiente: 'Siguiente',
  listo: 'Listo',
  cerrarGuia: 'Cerrar la guía',
  cierreTitulo: 'Esto es lo que tenías que ver',
  valorIncorrecto: (valor) => `Todavía no es lo que pide el paso. Elegí «${valor}».`,
};
