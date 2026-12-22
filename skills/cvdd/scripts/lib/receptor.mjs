// Receptor de resultados de `mision.mjs sesion` (docs/cvdd.md §7.2): un servidor HTTP local, solo con módulos de Node, que
// recibe el resultado de una misión desde el navegador de la persona y lo pasa a `registrarResultado`.
//   POST /resultado   Authorization: Bearer <clave de la sesión>   Content-Type: application/json   cuerpo = el resultado
// Es una puerta abierta hacia el proyecto, así que está cerrada con llave y valida todo antes de escribir nada:
//   · la clave de la sesión (al azar, una por sesión, en el fragmento del enlace) es obligatoria: 401 sin ella;
//   · CORS solo para el origen del entorno de las misiones: otro `Origin` es 403 y sin cabeceras CORS (el preflight también);
//   · el `Host` tiene que ser el del receptor (contra DNS rebinding);
//   · escucha solo en una dirección concreta: una IP (no 0.0.0.0, ni 0.0.0.0/8, ni ::, en ninguna escritura; tampoco la difusión
//     255.255.255.255 ni la multidifusión 224.0.0.0/4 y ff00::/8) o `localhost`; y después de abrir comprueba que la dirección real
//     no sea la no especificada;
//   · solo las misiones y los espacios de prueba de esta sesión (403), una sola vez cada resultado (409; el mismo que identifica a un
//     resultado en `registrarResultado`: misión, persona y fecha al minuto) y hasta 5 por misión
//     (429): quien tenga la clave no puede llenar el disco;
//   · tamaño máximo del cuerpo (413), tipo application/json (415), JSON válido y esquema estricto (400);
//   · lo que `registrarResultado` rechaza (journey vencido, otro build…) es 422; que no se pueda escribir (carpeta que sale del
//     proyecto) o que el resultado ya se registrara, 409. Con cualquier rechazo no se escribe nada.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { claveDeResultado } from './registrar.mjs';
import { validarResultado } from './resultado.mjs';

export const MAX_BYTES_PREDETERMINADO = 64 * 1024;
export const MAX_RESULTADOS_POR_MISION = 5;
const LOCALES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const STATUS_DE = { esquema: 400, escritura: 409, duplicado: 409, proyecto: 500 };

// ── El host del receptor ─────────────────────────────────────────────────────────────────────────────────────
// Los 8 grupos de 16 bits de una dirección IPv6 en la forma que deja `new URL` (grupos hexadecimales y, como mucho, un `::`).
function gruposIPv6(canonica) {
  const [izq, der] = canonica.split('::');
  const de = (t) => (t ? t.split(':') : []);
  const a = de(izq);
  const b = de(der);
  const ceros = der === undefined ? [] : Array(8 - a.length - b.length).fill('0');
  return [...a, ...ceros, ...b].map((g) => parseInt(g, 16));
}
// ¿Es una dirección «no especificada» (la que escucha en todas las interfaces)? 0.0.0.0/8 (todo el bloque «esta red»), `::` y su
// forma IPv4 mapeada (::ffff:0.0.0.0/104). Acepta la dirección tal cual la devuelve `server.address()`.
function esNoEspecificada(direccion) {
  const t = isIP(direccion);
  if (t === 4) return Number(direccion.split('.')[0]) === 0;
  if (t !== 6) return false;
  let canonica;
  try { canonica = new URL(`http://[${direccion}]`).hostname.slice(1, -1); } catch { return false; }
  const g = gruposIPv6(canonica);
  return g.every((x) => x === 0) || (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff && g[6] >> 8 === 0);
}

// ¿Es la difusión (255.255.255.255) o una dirección de multidifusión (224.0.0.0/4, ff00::/8, también su forma IPv4 mapeada)? No es la
// dirección de una máquina: no sirve para el enlace de una misión. Acepta la forma canónica de una dirección IP válida.
function esDifusionOMultidifusion(direccion) {
  const t = isIP(direccion);
  if (t === 4) {
    const [a, b, c, d] = direccion.split('.').map(Number);
    return (a >= 224 && a <= 239) || (a === 255 && b === 255 && c === 255 && d === 255);
  }
  if (t !== 6) return false;
  let canonica;
  try { canonica = new URL(`http://[${direccion}]`).hostname.slice(1, -1); } catch { return false; }
  const g = gruposIPv6(canonica);
  if (g[0] >> 8 === 0xff) return true; // ff00::/8
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) { // ::ffff:a.b.c.d (IPv4 mapeada)
    const a = g[6] >> 8;
    return (a >= 224 && a <= 239) || (g[6] === 0xffff && g[7] === 0xffff);
  }
  return false;
}

// Cómo normalizaría esa cadena un navegador o la red (`0`, `0x0`, `00.0.0.0` y `0.0.0.0.` son 0.0.0.0): si queda en una
// dirección no especificada, es un comodín aunque no esté escrito como `0.0.0.0`.
function normalizadaComoUrl(texto) {
  try { return new URL(`http://${texto.includes(':') ? `[${texto}]` : texto}`).hostname.replace(/^\[|\]$/g, ''); } catch { return null; }
}

const MOTIVO_COMODIN = 'tiene que ser una dirección concreta (por ejemplo 127.0.0.1), no 0.0.0.0 (ni 0.0.0.0/8) ni ::: el enlace de cada misión la lleva.';
const MOTIVO_DIFUSION = 'tiene que ser la dirección de una máquina (por ejemplo 127.0.0.1): una dirección de difusión (255.255.255.255) o de multidifusión (224.0.0.0/4, ff00::/8) no sirve para el enlace de cada misión.';
const MOTIVO_NO_IP = 'tiene que ser una dirección IP (por ejemplo 127.0.0.1 o ::1) o localhost: un nombre de host no se resuelve, porque el enlace de cada misión lleva la dirección tal cual.';

// → { ok: true, host } con el host en su forma canónica (IPv6 sin corchetes, en minúsculas y abreviado), o
//   { ok: false, comodin, motivo } (`difusion: true` con la difusión o la multidifusión). Solo vale una dirección IP concreta tal cual la reconoce `net.isIP` (ni `0x7f.1` ni `127.1`) o
//   `localhost`: otro nombre de host no se resuelve (podría resolverse a todas las interfaces o cambiar entre el enlace y el uso).
export function validarHostReceptor(dado) {
  const crudo = String(dado ?? '').trim();
  const sin = /^\[.*\]$/.test(crudo) ? crudo.slice(1, -1) : crudo;
  const comodin = (c) => ({ ok: false, comodin: c, motivo: c ? MOTIVO_COMODIN : MOTIVO_NO_IP });
  if (sin === '') return comodin(true);
  const normalizada = normalizadaComoUrl(sin);
  if (normalizada !== null && esNoEspecificada(normalizada)) return comodin(true);
  if (sin.toLowerCase() === 'localhost') return { ok: true, host: 'localhost' };
  const tipo = isIP(sin);
  if (tipo === 0 || sin.includes('%')) return comodin(false);
  if (esDifusionOMultidifusion(tipo === 4 ? sin : normalizada)) return { ok: false, comodin: false, difusion: true, motivo: MOTIVO_DIFUSION };
  if (tipo === 4) return { ok: true, host: sin };
  return { ok: true, host: normalizada };
}
export const esHostComodin = (host) => {
  const v = validarHostReceptor(host);
  return !v.ok && v.comodin;
};

const huella = (t) => createHash('sha256').update(t).digest();
const mismaClave = (a, b) => timingSafeEqual(huella(a), huella(b));

// `alError(error)`: un error del servidor después de abrir (por ejemplo, sin descriptores de archivo). El servidor conserva su
// manejador de `error` toda la sesión (sin él, Node tira el proceso y los espacios de prueba quedan sin descartar): `alError`
// avisa a quien tiene la sesión, que la termina por el camino normal. Sin él, se escribe por stderr.
export function crearReceptor({ token, origenes, registrar, alRegistrar, alError, maxBytes = MAX_BYTES_PREDETERMINADO }) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('el receptor necesita una clave de sesión de 16 caracteres o más');
  const permitidos = new Set();
  const permitir = (lista) => { for (const o of lista ?? []) { try { permitidos.add(new URL(o).origin); } catch { /* no es una dirección: no permite nada */ } } };
  permitir(origenes);
  let misiones = new Map(); // id → { espacio, build, huella, entorno }
  const hechos = new Set(); // `claveDeResultado`: cada resultado se registra una vez (la misma clave de la marca en cvdd/registrados)
  const porMision = new Map(); // `${journey}|${espacio}` → cuántos se registraron
  let hosts = new Set();

  const server = createServer((req, res) => {
    manejar(req, res).catch(() => {
      if (!res.headersSent) responder(req, res, 500, { ok: false, error: 'el receptor no pudo atender el pedido.' });
      else res.destroy();
    });
  });
  let abriendo = null; // cómo fallar `iniciar` mientras se abre; null una vez abierto
  server.on('error', (e) => {
    if (abriendo) {
      const falla = abriendo;
      abriendo = null;
      falla(e);
      return;
    }
    try {
      (alError ?? ((x) => console.error(`CVDD: el receptor de resultados falló: ${x?.code ?? x?.message ?? x}.`)))(e);
    } catch { /* quien avisa no puede tirar el proceso */ }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 1_000;

  function responder(req, res, status, cuerpo, { cors = false, extra = {} } = {}) {
    const origen = req.headers.origin;
    const cabeceras = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'close', ...extra };
    if (cors && typeof origen === 'string' && permitidos.has(origen)) {
      cabeceras['access-control-allow-origin'] = origen;
      cabeceras.vary = 'Origin';
    }
    res.writeHead(status, cabeceras);
    res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo));
    // Un cuerpo que todavía viene en camino se descarta (hasta un tope) para que el navegador reciba la respuesta y no un corte.
    let sobra = 0;
    req.on('data', (d) => { sobra += d.length; if (sobra > 1024 * 1024) req.destroy(); });
    req.resume();
    setTimeout(() => req.destroy(), 2_000).unref();
  }

  // Lee el cuerpo sin cortarlo: al pasarse del máximo se deja de acumular y se contesta 413 con la conexión viva (lo que sigue llegando
  // lo descarta `responder`, hasta un tope). → el texto, o null si se pasó del máximo o la conexión se cortó.
  function leerCuerpo(req) {
    return new Promise((ok) => {
      const largo = req.headers['content-length'];
      if (largo !== undefined && Number(largo) > maxBytes) return ok(null);
      const trozos = [];
      let total = 0;
      let listo = false;
      const fin = (valor) => { if (!listo) { listo = true; ok(valor); } };
      req.on('data', (t) => {
        if (listo) return;
        total += t.length;
        if (total > maxBytes) return fin(null);
        trozos.push(t);
        return undefined;
      });
      req.on('end', () => fin(Buffer.concat(trozos).toString('utf8')));
      req.on('error', () => fin(null));
      req.on('close', () => fin(null));
      return undefined;
    });
  }

  async function manejar(req, res) {
    const rechazar = (status, error, opciones) => responder(req, res, status, { ok: false, error }, opciones);

    if (!hosts.has(String(req.headers.host ?? '').toLowerCase())) return rechazar(403, 'el receptor no atiende a ese nombre de host.');
    let ruta;
    try { ruta = new URL(req.url, 'http://receptor').pathname; } catch { return rechazar(404, 'no existe.'); }
    if (ruta !== '/resultado') return rechazar(404, 'no existe.');

    const origen = req.headers.origin;
    if (req.method === 'OPTIONS') {
      if (typeof origen !== 'string' || !permitidos.has(origen)) return rechazar(403, 'el origen de la página no es el del entorno de esta sesión.');
      return responder(req, res, 204, undefined, {
        cors: true,
        extra: {
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-max-age': '600',
          ...(req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {}),
        },
      });
    }
    if (origen !== undefined && !(typeof origen === 'string' && permitidos.has(origen))) return rechazar(403, 'el origen de la página no es el del entorno de esta sesión.');
    const cors = { cors: true };
    if (req.method !== 'POST') return rechazar(405, 'solo se acepta POST.', { ...cors, extra: { allow: 'POST, OPTIONS' } });

    const credencial = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''));
    if (!credencial || !mismaClave(credencial[1], token)) return rechazar(401, 'falta la clave de la sesión o no es la correcta.', cors);
    if (!/^application\/json\s*(?:;|$)/i.test(String(req.headers['content-type'] ?? ''))) return rechazar(415, 'el contenido tiene que ser application/json.', cors);

    const texto = await leerCuerpo(req);
    if (texto === null) return rechazar(413, `el resultado pesa más de ${maxBytes} bytes.`, cors);
    let resultado;
    try { resultado = JSON.parse(texto); } catch { return rechazar(400, 'el cuerpo no es JSON válido.', cors); }
    const v = validarResultado(resultado);
    if (!v.ok) return rechazar(400, `el resultado no es válido: ${v.errores.join('; ')}.`, cors);

    const mision = misiones.get(resultado.journey);
    if (!mision) return rechazar(403, `esta sesión no tiene la misión ${resultado.journey}.`, cors);
    if (resultado.espacio !== mision.espacio) return rechazar(403, 'el espacio de prueba del resultado no es el de esta sesión.', cors);
    const clave = claveDeResultado(resultado);
    if (hechos.has(clave)) return rechazar(409, 'ese resultado ya se registró.', cors);
    const delaMision = `${resultado.journey}|${resultado.espacio}`;
    if ((porMision.get(delaMision) ?? 0) >= MAX_RESULTADOS_POR_MISION) return rechazar(429, `esa misión ya tiene ${MAX_RESULTADOS_POR_MISION} resultados registrados en esta sesión.`, cors);

    let r;
    try { r = registrar(resultado, { build: mision.build, huella: mision.huella, entorno: mision.entorno }); } catch { return rechazar(500, 'no se pudo registrar el resultado.', cors); }
    if (!r.ok) return rechazar(STATUS_DE[r.codigo] ?? 422, r.motivo, cors);
    hechos.add(clave);
    porMision.set(delaMision, (porMision.get(delaMision) ?? 0) + 1);
    try { alRegistrar?.(r); } catch { /* avisar a quien mira la sesión no puede deshacer lo ya escrito */ }
    return responder(req, res, 201, { ok: true, archivo: r.archivo }, cors);
  }

  return {
    // → { host, puerto, url }. `host`: una IP concreta o `localhost` (ver validarHostReceptor); se devuelve en su forma canónica.
    iniciar({ host: dado = '127.0.0.1', puerto = 0 } = {}) {
      const v = validarHostReceptor(dado);
      if (!v.ok) return Promise.reject(new Error(v.comodin ? 'el host del receptor tiene que ser una dirección concreta (no 0.0.0.0 ni ::): el enlace de la misión la lleva.' : `el host del receptor ${v.motivo}`));
      const host = v.host;
      return new Promise((ok, no) => {
        abriendo = (e) => no(new Error(`no se pudo abrir el receptor en ${host}:${puerto}: ${e.code ?? e.message}.`));
        server.listen({ host, port: puerto }, () => {
          abriendo = null;
          const real = server.address();
          // Que se pidiera una dirección concreta no basta: si el sistema abrió en todas las interfaces, no se usa.
          if (real && typeof real === 'object' && esNoEspecificada(real.address)) {
            server.close(() => no(new Error(`el receptor quedó escuchando en todas las interfaces (${real.address}) en vez de en ${host}: no se usa.`)));
            server.closeAllConnections();
            return;
          }
          const base = host.includes(':') ? `[${host}]` : host;
          hosts = new Set([`${base}:${real.port}`.toLowerCase(), ...(LOCALES.has(host.toLowerCase()) ? [`127.0.0.1:${real.port}`, `localhost:${real.port}`, `[::1]:${real.port}`] : [])]);
          ok({ host, puerto: real.port, url: `http://${base}:${real.port}` });
        });
      });
    },
    // `lista`: [{ id, espacio, build, huella, entorno }], las misiones de esta sesión con su espacio de prueba y lo que se ofreció
    // (`entorno`: para qué entorno se compiló el build, o null si no se sabe).
    // `origenes`: además de los del constructor, los del entorno de las misiones (se conocen cuando termina la siembra).
    habilitar(lista, { origenes: otros } = {}) {
      permitir(otros);
      misiones = new Map(lista.map((m) => [m.id, { espacio: m.espacio, build: m.build, huella: m.huella, entorno: m.entorno ?? null }]));
    },
    // El servidor HTTP (para las pruebas: provocar un error del servidor).
    get servidor() { return server; },
    cerrar() {
      return new Promise((ok) => {
        if (!server.listening) return ok();
        server.close(() => ok());
        server.closeAllConnections();
        return undefined;
      });
    },
  };
}
