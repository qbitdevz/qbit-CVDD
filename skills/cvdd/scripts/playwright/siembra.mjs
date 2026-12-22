// Seeding adapter contract (docs/cvdd.md §7.2) and the production guard.
//
// A project adapter is a module (cvdd.yaml `siembra:` or env CVDD_SIEMBRA) that exports
//   crearAdaptador({ entorno, produccion }) → { crear(journey) → { acceso, id }, descartar(id) }
// `acceso` is the absolute URL that opens the ephemeral tenant; `id` is what `descartar` receives.
//
// Production guard: «si la URL del entorno es la de producción, falla antes de crear nada».
// How production is configured (any of these, merged):
//   · env CVDD_URL_PRODUCCION — comma/space separated URLs or hostnames;
//   · option `produccion` (string or list) — the runner passes the `produccion:` key of cvdd.yaml.
// Matching is by hostname (scheme, port and path are ignored: http://x and https://x:8443 are
// the same machine). Fail closed: an environment that is not loopback (localhost, 127.0.0.0/8, ::1)
// is refused when no production URL is declared at all, since then it cannot be told apart.
import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';

export class ProduccionError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ProduccionError';
  }
}

const aLista = (v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : String(v).split(/[\s,]+/));

function hostDe(texto) {
  const t = String(texto).trim();
  if (t === '') return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

export function urlsProduccion({ produccion, env = process.env } = {}) {
  return [...aLista(produccion), ...aLista(env.CVDD_URL_PRODUCCION)].map((s) => String(s).trim()).filter(Boolean);
}

export function esLoopback(host) {
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

// Throws ProduccionError when `entorno` is (or cannot be told apart from) production.
export function verificarNoProduccion(entorno, { produccion, env = process.env } = {}) {
  const host = hostDe(entorno ?? '');
  if (!host) throw new ProduccionError(`no se puede crear nada: la URL del entorno no es válida («${entorno ?? ''}»).`);
  const declaradas = urlsProduccion({ produccion, env });
  for (const p of declaradas) {
    const hp = hostDe(p);
    if (hp === null) throw new ProduccionError(`la URL de producción declarada no es válida («${p}»).`);
    if (hp === host) {
      throw new ProduccionError(`la siembra no se ejecuta contra producción (${entorno}). No se creó nada.`);
    }
  }
  if (declaradas.length === 0 && !esLoopback(host)) {
    throw new ProduccionError(
      `no se puede descartar que ${entorno} sea producción: declará la URL de producción (CVDD_URL_PRODUCCION o «produccion» en cvdd.yaml). No se creó nada.`,
    );
  }
}

// Wraps an adapter so the runner enforces the guard even if the project adapter forgets it.
export function envolverAdaptador(adaptador, { entorno, produccion, env = process.env } = {}) {
  for (const m of ['crear', 'descartar']) {
    if (typeof adaptador?.[m] !== 'function') throw new Error(`el adaptador de siembra tiene que exportar «${m}»`);
  }
  const guardia = () => verificarNoProduccion(entorno, { produccion, env });
  return {
    async crear(journey) {
      guardia();
      const r = await adaptador.crear(journey);
      if (!r || typeof r.acceso !== 'string' || r.id === undefined || r.id === null) {
        throw new Error('el adaptador de siembra tiene que devolver { acceso, id }');
      }
      return r;
    },
    async descartar(id) {
      guardia();
      return adaptador.descartar(id);
    },
  };
}

// Loads the project adapter module from an absolute path and wraps it with the guard.
export async function cargarAdaptador({ ruta, entorno, produccion, env = process.env }) {
  if (!isAbsolute(ruta)) throw new Error(`la ruta del adaptador de siembra tiene que ser absoluta: ${ruta}`);
  const modulo = await import(pathToFileURL(ruta).href);
  if (typeof modulo.crearAdaptador !== 'function') {
    throw new Error(`${ruta} tiene que exportar crearAdaptador({ entorno, produccion })`);
  }
  const adaptador = modulo.crearAdaptador({ entorno, produccion, env });
  return envolverAdaptador(adaptador, { entorno, produccion, env });
}
