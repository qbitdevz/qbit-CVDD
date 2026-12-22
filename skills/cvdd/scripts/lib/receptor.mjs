// Receptor de resultados de `mision.mjs sesion` (docs/cvdd.md §7.2): un servidor HTTP local, solo con módulos de Node, que
// recibe el resultado de una misión desde el navegador de la persona y lo pasa a `registrarResultado`.
//   POST /resultado   Authorization: Bearer <clave de la sesión>   Content-Type: application/json   cuerpo = el resultado
// Es una puerta abierta hacia el proyecto, así que está cerrada con llave y valida todo antes de escribir nada:
//   · la clave de la sesión (al azar, una por sesión, en el fragmento del enlace) es obligatoria: 401 sin ella;
//   · CORS solo para el origen del entorno de las misiones: otro `Origin` es 403 y sin cabeceras CORS (el preflight también);
//   · el `Host` tiene que ser el del receptor (contra DNS rebinding);
//   · solo las misiones y los espacios de prueba de esta sesión (403), una sola vez cada resultado (409) y hasta 5 por misión
//     (429): quien tenga la clave no puede llenar el disco;
//   · tamaño máximo del cuerpo (413), tipo application/json (415), JSON válido y esquema estricto (400);
//   · lo que `registrarResultado` rechaza (journey vencido, otro build…) es 422. Con cualquier rechazo no se escribe nada.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { validarResultado } from './resultado.mjs';

export const MAX_BYTES_PREDETERMINADO = 64 * 1024;
export const MAX_RESULTADOS_POR_MISION = 5;
const COMODINES = new Set(['', '0.0.0.0', '::', '[::]']);
export const esHostComodin = (host) => COMODINES.has(String(host).trim());
const LOCALES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const STATUS_DE = { esquema: 400, escritura: 500, proyecto: 500 };

const huella = (t) => createHash('sha256').update(t).digest();
const mismaClave = (a, b) => timingSafeEqual(huella(a), huella(b));

export function crearReceptor({ token, origenes, registrar, alRegistrar, maxBytes = MAX_BYTES_PREDETERMINADO }) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('el receptor necesita una clave de sesión de 16 caracteres o más');
  const permitidos = new Set();
  const permitir = (lista) => { for (const o of lista ?? []) { try { permitidos.add(new URL(o).origin); } catch { /* no es una dirección: no permite nada */ } } };
  permitir(origenes);
  let misiones = new Map(); // id → { espacio, build, huella }
  const hechos = new Set(); // `${journey}|${espacio}|${inicio}`: cada resultado se registra una vez
  const porMision = new Map(); // `${journey}|${espacio}` → cuántos se registraron
  let hosts = new Set();

  const server = createServer((req, res) => {
    manejar(req, res).catch(() => {
      if (!res.headersSent) responder(req, res, 500, { ok: false, error: 'el receptor no pudo atender el pedido.' });
      else res.destroy();
    });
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

  async function leerCuerpo(req) {
    const largo = req.headers['content-length'];
    if (largo !== undefined && Number(largo) > maxBytes) return null;
    const trozos = [];
    let total = 0;
    for await (const t of req) {
      total += t.length;
      if (total > maxBytes) return null;
      trozos.push(t);
    }
    return Buffer.concat(trozos).toString('utf8');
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
    const clave = `${resultado.journey}|${resultado.espacio}|${resultado.inicio}`;
    if (hechos.has(clave)) return rechazar(409, 'ese resultado ya se registró.', cors);
    const delaMision = `${resultado.journey}|${resultado.espacio}`;
    if ((porMision.get(delaMision) ?? 0) >= MAX_RESULTADOS_POR_MISION) return rechazar(429, `esa misión ya tiene ${MAX_RESULTADOS_POR_MISION} resultados registrados en esta sesión.`, cors);

    let r;
    try { r = registrar(resultado, { build: mision.build, huella: mision.huella }); } catch { return rechazar(500, 'no se pudo registrar el resultado.', cors); }
    if (!r.ok) return rechazar(STATUS_DE[r.codigo] ?? 422, r.motivo, cors);
    hechos.add(clave);
    porMision.set(delaMision, (porMision.get(delaMision) ?? 0) + 1);
    try { alRegistrar?.(r); } catch { /* avisar a quien mira la sesión no puede deshacer lo ya escrito */ }
    return responder(req, res, 201, { ok: true, archivo: r.archivo }, cors);
  }

  return {
    // → { host, puerto, url }
    iniciar({ host = '127.0.0.1', puerto = 0 } = {}) {
      if (COMODINES.has(host)) return Promise.reject(new Error('el host del receptor tiene que ser una dirección concreta (no 0.0.0.0 ni ::): el enlace de la misión la lleva.'));
      return new Promise((ok, no) => {
        server.once('error', (e) => no(new Error(`no se pudo abrir el receptor en ${host}:${puerto}: ${e.code ?? e.message}.`)));
        server.listen({ host, port: puerto }, () => {
          server.removeAllListeners('error');
          const real = server.address().port;
          const base = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
          hosts = new Set([`${base}:${real}`.toLowerCase(), ...(LOCALES.has(host.toLowerCase()) ? [`127.0.0.1:${real}`, `localhost:${real}`, `[::1]:${real}`] : [])]);
          ok({ host, puerto: real, url: `http://${base}:${real}` });
        });
      });
    },
    // `lista`: [{ id, espacio, build, huella }], las misiones de esta sesión con su espacio de prueba y lo que se ofreció.
    // `origenes`: además de los del constructor, los del entorno de las misiones (se conocen cuando termina la siembra).
    habilitar(lista, { origenes: otros } = {}) {
      permitir(otros);
      misiones = new Map(lista.map((m) => [m.id, { espacio: m.espacio, build: m.build, huella: m.huella }]));
    },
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
