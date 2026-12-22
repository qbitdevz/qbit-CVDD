// El veredicto lo da CVDD, no el modelo (docs/cvdd.md §11.1): al terminar el agente se corre la `comprobacion` del journey sobre lo que hay
// en pantalla, igual que el runner de Playwright (`contiene` / `no_contiene` sobre un `data-cvdd-id`; el elemento tiene que estar).
import { selectorAncla } from '../playwright/traducir.mjs';
import { unaLinea } from './texto.mjs';

const normal = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

// → [{ ancla, tipo, texto, ok, visto }]. Espera hasta `esperaMs` a que todo se cumpla (una pantalla que termina de actualizarse), y devuelve
// lo último que vio.
export async function comprobarEnPantalla(page, comprobacion, { esperaMs = 2000 } = {}) {
  const pedidas = [];
  for (const c of comprobacion ?? []) {
    for (const tipo of ['contiene', 'no_contiene']) if (typeof c[tipo] === 'string') pedidas.push({ ancla: c.ancla, tipo, texto: c[tipo] });
  }
  const una = async (c) => {
    try {
      const loc = page.locator(selectorAncla(c.ancla));
      if ((await loc.count()) === 0) return { ...c, ok: false, visto: '(no está en la pantalla)' };
      const vista = normal(await loc.first().textContent());
      const esta = vista.includes(normal(c.texto));
      return { ...c, ok: c.tipo === 'contiene' ? esta : !esta, visto: unaLinea(vista, 200) };
    } catch {
      return { ...c, ok: false, visto: '(no se pudo leer la pantalla)' };
    }
  };
  const inicio = Date.now();
  for (;;) {
    const r = [];
    for (const c of pedidas) r.push(await una(c));
    if (r.every((x) => x.ok) || Date.now() - inicio >= esperaMs) return r;
    await pausa(100);
  }
}

// Los pasos `visible`: ¿se ve el elemento al final?
export async function pasosVisibles(page, pasos) {
  const r = {};
  for (const p of pasos) {
    if (p.evento !== 'visible') continue;
    try {
      r[p.ancla] = await page.locator(selectorAncla(p.ancla)).first().isVisible();
    } catch {
      r[p.ancla] = false;
    }
  }
  return r;
}
