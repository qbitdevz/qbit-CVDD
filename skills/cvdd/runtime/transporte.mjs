// Transporte del resultado de una misión desde el navegador (docs/cvdd.md §7.2). Sin Driver.js y sin DOM salvo
// `descargarResultado`, para poder probar lo demás con node --test.
//   · El enlace que arma `mision.mjs sesion` lleva, en el fragmento (#…, que el servidor del entorno nunca recibe):
//       cvdd-receptor  la dirección del receptor local de la sesión
//       cvdd-token     la clave de la sesión (sin ella el receptor no acepta nada)
//       cvdd-espacio   el espacio de prueba de esa misión
//   · `enviarResultado` POSTea el resultado al receptor; el navegador siempre ofrece además descargarlo.

const MAX_TOKEN = 200;
const MAX_ESPACIO = 200;
const RE_IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// El receptor es una máquina local o de la red privada de quien hace la sesión, nunca un sitio de internet: así un enlace
// armado a mano no puede mandar la persona y la cita de un cliente a un servidor ajeno.
export function esReceptorPermitido(texto) {
  let url;
  try {
    url = new URL(texto);
  } catch {
    return false;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '[::1]') return true;
  const m = RE_IPV4.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((x) => Number(x) > 255)) return false;
  if (a === 0) return false;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

// → { receptor: { url, token } | null, espacio: string | null }. El receptor solo vale con su clave y con una dirección permitida.
export function leerTransporte(hash) {
  const p = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const token = p.get('cvdd-token');
  const crudo = p.get('cvdd-receptor');
  const espacio = p.get('cvdd-espacio');
  let receptor = null;
  if (crudo && token && token.length <= MAX_TOKEN && esReceptorPermitido(crudo)) receptor = { url: new URL(crudo).origin, token };
  return { receptor, espacio: espacio && espacio.length <= MAX_ESPACIO ? espacio : null };
}

const dos = (n) => String(Math.abs(n)).padStart(2, '0');

// «2026-04-02T15:20:00-03:00»: la hora de quien hizo la misión, con su zona. `minutosDeZona` (como `getTimezoneOffset`, pero con
// el signo al revés: UTC-3 es -180) solo se da en las pruebas.
export function fechaLocal(fecha = new Date(), minutosDeZona = -fecha.getTimezoneOffset()) {
  const local = new Date(Math.floor(fecha.getTime() / 1000) * 1000 + minutosDeZona * 60_000);
  const dia = `${local.getUTCFullYear()}-${dos(local.getUTCMonth() + 1)}-${dos(local.getUTCDate())}`;
  const hora = `${dos(local.getUTCHours())}:${dos(local.getUTCMinutes())}:${dos(local.getUTCSeconds())}`;
  const zona = `${minutosDeZona < 0 ? '-' : '+'}${dos(Math.trunc(Math.abs(minutosDeZona) / 60))}:${dos(Math.abs(minutosDeZona) % 60)}`;
  return `${dia}T${hora}${zona}`;
}

export const nombreArchivoResultado = (r) => `cvdd-resultado-${r.journey}-${String(r.fecha).slice(0, 10)}.json`;

// → { ok: true, archivo } o { ok: false, motivo }. Nunca lanza: la persona siempre puede descargar el resultado.
export async function enviarResultado({ receptor, token, resultado, fetchFn = globalThis.fetch, tiempoMs = 10_000 }) {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), tiempoMs);
  try {
    const r = await fetchFn(`${receptor}/resultado`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(resultado),
      credentials: 'omit',
      signal: control.signal,
    });
    const cuerpo = await r.json().catch(() => null);
    if (r.ok) return { ok: true, archivo: cuerpo?.archivo ?? null };
    return { ok: false, motivo: typeof cuerpo?.error === 'string' ? cuerpo.error : `el receptor respondió HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, motivo: e?.name === 'AbortError' ? 'el receptor no respondió a tiempo' : 'no se pudo conectar con el receptor' };
  } finally {
    clearTimeout(reloj);
  }
}

// «Descargar resultado»: el mismo JSON que se envía, como archivo (para `mision.mjs registrar <archivo>`).
export function descargarResultado(resultado, doc = document) {
  const blob = new Blob([`${JSON.stringify(resultado, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = nombreArchivoResultado(resultado);
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
