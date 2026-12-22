// Lo que el navegador recuerda de cada persona (docs/cvdd.md §7): qué tours completó y qué novedades ya vio, en localStorage y por
// usuario (la aplicación dice quién es con `cvdd.usuario(id)`; sin eso es un solo cajón del navegador). Solo guarda ids de journey,
// fechas y números de versión: nada de lo que la persona escribió. Nunca lanza: sin almacén (modo privado, cuota llena, datos
// rotos) recuerda en memoria mientras la página siga abierta. Sin DOM: se prueba con un almacén falso.
const PREFIJO = 'cvdd:v1';

const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// `almacen`: función que devuelve un Storage (por defecto `localStorage`; pedirlo puede lanzar en modo privado) o null.
export function crearMemoria({ almacen = () => globalThis.localStorage, usuario = 'anonimo' } = {}) {
  let actual = String(usuario);
  const enMemoria = new Map(); // clave → mapa, por si el almacén no sirve

  const clave = (tema) => `${PREFIJO}:${actual}:${tema}`;
  const leer = (tema) => {
    const k = clave(tema);
    try {
      const crudo = almacen()?.getItem(k);
      if (typeof crudo === 'string') {
        const dato = JSON.parse(crudo);
        if (esMapa(dato)) return { ...dato, ...(enMemoria.get(k) ?? {}) };
      }
    } catch { /* sin almacén o con datos rotos: vale lo que hay en memoria */ }
    return { ...(enMemoria.get(k) ?? {}) };
  };
  const guardar = (tema, mapa) => {
    const k = clave(tema);
    enMemoria.set(k, mapa);
    try { almacen()?.setItem(k, JSON.stringify(mapa)); } catch { /* cuota llena o sin permiso: queda en memoria */ }
  };

  return {
    // Cambia de usuario (la aplicación ya sabe quién entró): cada uno tiene lo suyo. Solo sirve un texto no vacío o un número: otra cosa
    // (`undefined`, `null`, '', un objeto…) se rechaza y la persona sigue siendo la de antes. → true si cambió (o ya era esa).
    usar(id) {
      const valido = (typeof id === 'string' && id.trim() !== '') || (typeof id === 'number' && Number.isFinite(id));
      if (!valido) return false;
      actual = String(id).trim();
      return true;
    },
    // La persona de la que se acuerda ahora.
    usuario: () => actual,
    tourCompleto: (id) => Object.hasOwn(leer('tours'), id),
    marcarTour(id, fecha = new Date().toISOString()) { guardar('tours', { ...leer('tours'), [id]: fecha }); },
    // La mayor versión (o fecha) de novedades que la persona ya vio de ese journey y esa fuente; null si ninguna.
    novedadVista(journey, origen) {
      const v = leer('novedades')[`${journey}|${origen}`];
      return Number.isInteger(v) ? v : null;
    },
    marcarNovedad(journey, origen, orden) {
      const hechas = leer('novedades');
      const k = `${journey}|${origen}`;
      if (!Number.isInteger(orden) || (Number.isInteger(hechas[k]) && hechas[k] >= orden)) return;
      guardar('novedades', { ...hechas, [k]: orden });
    },
  };
}
