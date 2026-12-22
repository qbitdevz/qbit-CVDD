// Tiny static server for the demo app (Node built-ins only) + an in-memory "tenant" API
// that plays the role of the real backend's ephemeral tenants (docs/cvdd.md §7.2):
//   POST   /api/tenants        body = journey datos (JSON) → 201 { id }
//   GET    /api/tenants/<id>   → the datos of that tenant (404 once discarded)
//   DELETE /api/tenants/<id>   → 204
// Run: node ejemplos/distribuidora-norte/app/server.mjs   (PORT, HOST override 4173, 127.0.0.1)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export function crearServidor({ dir = AQUI } = {}) {
  const tenants = new Map();
  const json = (res, codigo, cuerpo) => {
    res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8' });
    res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo));
  };
  const leerCuerpo = async (req) => {
    const trozos = [];
    for await (const t of req) trozos.push(t);
    return Buffer.concat(trozos).toString('utf8');
  };

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const api = url.pathname.match(/^\/api\/tenants(?:\/([\w-]+))?\/?$/);
      if (api) {
        const id = api[1];
        if (req.method === 'POST' && !id) {
          let datos;
          try { datos = JSON.parse(await leerCuerpo(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
          const nuevo = randomUUID().slice(0, 8);
          tenants.set(nuevo, datos);
          return json(res, 201, { id: nuevo });
        }
        if (req.method === 'GET' && id) return tenants.has(id) ? json(res, 200, tenants.get(id)) : json(res, 404, { error: 'no existe' });
        if (req.method === 'DELETE' && id) {
          tenants.delete(id);
          res.writeHead(204);
          return res.end();
        }
        return json(res, 405, { error: 'método no permitido' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        return res.end();
      }
      const relativa = normalize(decodeURIComponent(url.pathname)).replace(/^[\\/]+/, '') || 'index.html';
      const abs = join(dir, relativa.endsWith(sep) ? relativa + 'index.html' : relativa);
      if (!abs.startsWith(dir + sep)) {
        res.writeHead(403);
        return res.end();
      }
      const cuerpo = await readFile(abs);
      res.writeHead(200, { 'content-type': TIPOS[extname(abs)] ?? 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : cuerpo);
    } catch {
      res.writeHead(404);
      res.end('No encontrado');
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const puerto = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST ?? '127.0.0.1';
  crearServidor().listen(puerto, host, () => console.log(`Distribuidora Norte (demo) en http://${host}:${puerto}`));
}
