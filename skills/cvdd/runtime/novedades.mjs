// Qué novedad ofrecerle a la persona ahora (docs/cvdd.md §7.3). Sin DOM: se prueba con node --test.
// Las novedades las deja el build (scripts/lib/novedades.mjs) en el bundle: { ultimas, entradas }. Una novedad se ofrece una vez por
// persona y por versión: cuando la persona la responde (la ve o la descarta) la memoria guarda su versión y no vuelve.
//   · Quien ya vio la versión N de ese journey ve las versiones posteriores como una sola novedad (la de la más nueva).
//   · Quien nunca vio ninguna ve solo lo de la última versión de la fuente: no se le cuenta la historia de una pantalla que recién conoce.
//   · Solo journeys de ayuda cuya ruta es la de la página: el tour tiene que poder correr aquí.
// «/pedidos/» y «/pedidos?x=1» son «/pedidos».
export const rutaDe = (ruta) => {
  const camino = String(ruta ?? '/').split(/[?#]/)[0] || '/';
  return camino.length > 1 ? camino.replace(/\/+$/, '') || '/' : camino;
};

// → { journey, origen, orden, texto } o null. `orden` es la versión más nueva que se ofrece: es lo que hay que guardar al responder. `texto` es el
// que el equipo escribió para esa versión (`novedades` del journey) o null: la tarjeta usa entonces la plantilla con el título del journey.
// Del bundle no se lee ninguna otra cosa: los Cambios del contrato no traen texto.
export function elegirNovedad({ novedades, journeys, ruta, memoria }) {
  if (!novedades?.entradas?.length) return null;
  const aqui = rutaDe(ruta);
  for (const j of [...journeys].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!j.modos?.includes('ayuda') || rutaDe(j.ruta) !== aqui) continue;
    const origenes = [...new Set(novedades.entradas.filter((e) => e.journey === j.id).map((e) => e.origen))];
    for (const origen of origenes) {
      const vista = memoria.novedadVista(j.id, origen);
      const pendientes = novedades.entradas
        .filter((e) => e.journey === j.id && e.origen === origen && (vista === null ? e.orden === novedades.ultimas?.[origen] : e.orden > vista))
        .sort((a, b) => b.orden - a.orden);
      if (!pendientes.length) continue;
      const texto = pendientes[0].texto;
      return { journey: j.id, origen, orden: pendientes[0].orden, texto: typeof texto === 'string' && texto.trim() !== '' ? texto : null };
    }
  }
  return null;
}
