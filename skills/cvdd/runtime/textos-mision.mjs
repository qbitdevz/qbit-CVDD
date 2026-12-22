// Textos de la misión (panel de resultado), en español. Aparte de textos.mjs: el build de ayuda no los incluye.
export const TEXTOS_MISION = {
  panelTitulo: '¿Es lo que esperabas?',
  panelEspera: 'Tenías que ver esto:',
  panelCita: 'Si querés, escribí con tus palabras qué esperabas (opcional)',
  aprobar: 'Sí, está bien',
  noEsLoQueQuiero: 'No es lo que quiero',
  noCumpleTitulo: 'Encontramos una diferencia',
  noCumpleTexto: 'La pantalla no muestra lo que se acordó. No hace falta que hagas nada más: el equipo lo va a revisar.',
  noCumpleVisto: 'Lo que se vio:',
  noCumpleSinAncla: 'no se encontró en la pantalla',
  gracias: 'Gracias, ya quedó registrado.',
  cerrar: 'Cerrar',
  comprobacionContiene: (texto) => `tenía que decir «${texto}»`,
  comprobacionNoContiene: (texto) => `no tenía que decir «${texto}»`,
};
