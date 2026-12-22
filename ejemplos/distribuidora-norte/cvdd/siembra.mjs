// Seeding adapter of the Distribuidora Norte demo (docs/cvdd.md §7.2). Lives in cvdd/ (one folder: CVDD writes only there).
// Interface: crearAdaptador({ entorno, produccion }) → { crear(journey) → { acceso, id }, descartar(id) }.
//   crear      creates an ephemeral tenant in the demo server with the journey's `datos` and
//              returns how to enter it (`acceso`: absolute URL ?tenant=<id>) and its `id`.
//   descartar  deletes that tenant.
// It never runs against production: the production URL check happens before any request
// (see skills/cvdd/scripts/playwright/siembra.mjs: CVDD_URL_PRODUCCION or «produccion»).
import { verificarNoProduccion } from '../../../skills/cvdd/scripts/playwright/siembra.mjs';

export function crearAdaptador({ entorno, produccion, env = process.env } = {}) {
  const base = String(entorno ?? '').replace(/\/+$/, '');
  const guardia = () => verificarNoProduccion(base, { produccion, env });
  return {
    async crear(journey) {
      guardia();
      const r = await fetch(base + '/api/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(journey.datos ?? {}),
      });
      if (!r.ok) throw new Error(`la siembra no pudo crear el espacio de prueba (HTTP ${r.status})`);
      const { id } = await r.json();
      return { acceso: `${base}/?tenant=${id}`, id };
    },
    async descartar(id) {
      guardia();
      const r = await fetch(`${base}/api/tenants/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(`la siembra no pudo descartar el espacio ${id} (HTTP ${r.status})`);
    },
  };
}
