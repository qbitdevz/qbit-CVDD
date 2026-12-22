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
// Matching is by hostname (scheme, port, path, any trailing dots and case are ignored: http://x and
// https://x:8443 are the same machine; «[::ffff:a.b.c.d]», SIIT «[::ffff:0:a.b.c.d]», the deprecated «[::a.b.c.d]» and
// NAT64 «[64:ff9b::a.b.c.d]» are read as the IPv4 a.b.c.d). URLs are read with the WHATWG parser, the same one fetch and
// page.goto use, so «https:/host» and «https:\\host» are https://host here too. Fail closed: an environment that is
// not loopback (localhost, 127.0.0.0/8, ::1, and ::ffff:127.x, ::ffff:0:127.x, ::127.x and 64:ff9b::127.x as 127.x) is
// refused when no production URL is declared at all, and a declaration that is not a valid URL or hostname is an
// error, never an empty list. A declaration inside 0.0.0.0/8 («0.0.0.5», «[::0.0.0.5]», «[64:ff9b::5]») is not a
// reachable machine: it is invalid too, so it refuses every environment instead of silently matching none.
import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';

export class ProduccionError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ProduccionError';
  }
}

const ERROR_TIPO = '«produccion» tiene que ser una URL o una lista de URLs de producción.';

function aLista(v) {
  if (v === undefined || v === null || v === '') return [];
  if (typeof v === 'string') return v.split(/[\s,]+/);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v;
  throw new ProduccionError(`${ERROR_TIPO} No se creó nada.`);
}

// Canonical host: lower case, no trailing dots (any number), and IPv6 forms that embed an IPv4 read as that IPv4:
// IPv4-mapped («::ffff:a.b.c.d»), SIIT («::ffff:0:a.b.c.d»), the deprecated IPv4-compatible («::a.b.c.d») and the
// NAT64 well-known prefix («64:ff9b::/96»). The WHATWG parser writes «[::ffff:127.0.0.1]» as «[::ffff:7f00:1]»,
// «[::ffff:0:127.0.0.1]» as «[::ffff:0:7f00:1]», «[::127.0.0.1]» as «[::7f00:1]» and «[64:ff9b::127.0.0.1]» as
// «[64:ff9b::7f00:1]»; all of them reach 127.0.0.1. It drops the zero group of a small compatible address:
// «[::0.0.0.5]» is «[::5]» (0.0.0.5).
// «[::1]» and «[::]» are not IPv4 in disguise: they stay as they are (a lone group «::X» is read only from 2 up).
const HEX = '[0-9a-f]{1,4}';
const PUNTEADO = '\\d{1,3}(?:\\.\\d{1,3}){3}';
const RE_IPV4_EMBEBIDA = [
  // «::ffff:» and «::» (compatible) take two groups; NAT64 may drop leading zero groups («64:ff9b::1»).
  new RegExp(`^\\[(?:::ffff:|::)(?:(${HEX}):(${HEX})|(${PUNTEADO}))\\]$`),
  new RegExp(`^\\[64:ff9b::(?:(?:(${HEX}):)?(${HEX})|(${PUNTEADO}))\\]$`),
  // SIIT: «::ffff:0:» plus the IPv4 (two hex groups, or dotted).
  new RegExp(`^\\[::ffff:0:(?:(${HEX}):(${HEX})|(${PUNTEADO}))\\]$`),
];
// A lone group («[::5]» is «[::0.0.0.5]»): 0.0.x.y, from 2 up; «[::1]» (loopback) and «[::]» stay as they are.
const RE_GRUPO_SOLO = new RegExp(`^\\[::(${HEX})\\]$`);

function limpiar(h) {
  const host = h.toLowerCase().replace(/\.+$/, '');
  for (const re of RE_IPV4_EMBEBIDA) {
    const m = re.exec(host);
    if (!m) continue;
    if (m[3] !== undefined) return m[3];
    const n = (parseInt(m[1] ?? '0', 16) << 16) | parseInt(m[2], 16);
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  const solo = RE_GRUPO_SOLO.exec(host);
  const g = solo ? parseInt(solo[1], 16) : 0;
  if (g > 1) return `0.0.${g >> 8}.${g & 255}`;
  return host;
}

// Host as fetch would reach it and whether the text carried an explicit http(s) scheme;
// null when the text is not a usable http(s) address.
function analizar(texto) {
  const t = String(texto).trim();
  if (t === '') return null;
  let u = null;
  try {
    u = new URL(t);
  } catch {
    u = null;
  }
  if (u && (u.protocol === 'http:' || u.protocol === 'https:')) return u.hostname ? { host: limpiar(u.hostname), esquema: true } : null;
  // «ftp://…» or a broken «https://a;https://b»: never guess a host for it.
  if (t.includes('://')) return null;
  // No scheme: «prod.example.com», «localhost:4173», «127.0.0.1:4173».
  try {
    u = new URL(`https://${t}`);
  } catch {
    return null;
  }
  return u.hostname ? { host: limpiar(u.hostname), esquema: false } : null;
}

const hostDe = (texto) => analizar(texto)?.host ?? null;

// A declared production host must look like a real machine: a dotted DNS name (letters, digits, «-» and
// «_»), an IP or localhost. A single word is accepted only when written as a full http(s) URL
// («http://app-prod:3000», «https://intranet»); bare («yes», «prod», «garbage») it is a configuration
// mistake, and so is a host the URL parser tolerates but DNS does not («a.example;https» from a list
// joined with «;»). An address inside 0.0.0.0/8 is no reachable machine either: invalid, fail closed.
function declarable({ host, esquema }) {
  if (/^0(?:\.\d{1,3}){3}$/.test(host)) return false; // 0.0.0.0/8 (also «[::5]», «[64:ff9b::5]»): not a reachable machine
  if (host === 'localhost' || /^\[[0-9a-f:.]+\]$/.test(host)) return true;
  if (/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(host)) return true;
  return esquema && /^[a-z0-9_-]+$/.test(host);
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
    const d = analizar(p);
    if (d === null || !declarable(d)) {
      throw new ProduccionError(`la URL de producción declarada no es válida («${p}»). No se creó nada.`);
    }
    if (d.host === host) {
      throw new ProduccionError(`CVDD no se ejecuta contra producción (${entorno}). No se creó nada.`);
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
  // Before loading: the project module may do work when it is imported or constructed.
  verificarNoProduccion(entorno, { produccion, env });
  const modulo = await import(pathToFileURL(ruta).href);
  if (typeof modulo.crearAdaptador !== 'function') {
    throw new Error(`${ruta} tiene que exportar crearAdaptador({ entorno, produccion })`);
  }
  const adaptador = modulo.crearAdaptador({ entorno, produccion, env });
  return envolverAdaptador(adaptador, { entorno, produccion, env });
}
