// Proveedores del agente ingenuo (docs/cvdd.md §11.1). Un proveedor es { id, modelo, decidir(peticion) }:
//   peticion  = { sistema, mensaje, herramientas, maxTokensSalida, signal? }   (las herramientas son las de prompt.mjs)
//   respuesta = { accion: { nombre, entrada } | null, texto, uso: { entrada, salida }, rechazo }
// Para sumar otro proveedor: una fábrica en `PROVEEDORES` con la misma forma que `crearAnthropic`, y su nombre en PROVEEDORES_AGENTE
// (lib/journey.mjs), que es lo que acepta `agente.proveedor` de cvdd.yaml.
//
// Anthropic: la API de Mensajes por `fetch` (sin SDK, sin dependencias). La clave sale SOLO de `env.ANTHROPIC_API_KEY`: nunca de un
// archivo, de un argumento ni de una opción; no se imprime, no se escribe en el informe y no entra en ningún mensaje de error. Todo lo que viene
// del servidor (el nombre de la herramienta, cada campo de su entrada, el texto, el tipo y el mensaje de un error) se pasa por `ocultar` ANTES de
// recortarlo, y de un fallo de red solo se toma el código. La llamada no sigue redirecciones (`redirect: 'error'`): la clave solo va a la API.
import { esIdModelo, MENSAJE_ID_MODELO, PROVEEDORES_AGENTE } from '../lib/journey.mjs';
import { unaLinea, valorSeguro } from './texto.mjs';

export const URL_ANTHROPIC = 'https://api.anthropic.com/v1/messages';
export const VERSION_ANTHROPIC = '2023-06-01';
export const TIEMPO_MAX_MS = 60_000;

export class ErrorProveedor extends Error {
  constructor(mensaje, { estado = null, abortado = false } = {}) {
    super(mensaje);
    this.name = 'ErrorProveedor';
    this.estado = estado;
    this.abortado = abortado;
  }
}
// Falta la clave, o no sirve: se rechaza antes de crear nada (sale con 2).
export class ClaveFaltante extends ErrorProveedor {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ClaveFaltante';
  }
}

// Los tokens de una respuesta. Cada campo es un número finito y no negativo, o falta (cuenta 0). Cualquier otra cosa (negativo, texto, infinito,
// una suma que se sale de rango) hace que el uso no sirva: `invalido: true`, y quien lleva la cuenta lo toma como el tope (falla cerrado en costo).
const CAMPOS_ENTRADA = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
const USO_INVALIDO = { entrada: 0, salida: 0, invalido: true };
function leerUso(uso) {
  if (uso === undefined || uso === null) return { entrada: 0, salida: 0 };
  if (typeof uso !== 'object' || Array.isArray(uso)) return { ...USO_INVALIDO };
  let sirve = true;
  const numero = (v) => {
    if (v === undefined || v === null) return 0;
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    sirve = false;
    return 0;
  };
  const entrada = CAMPOS_ENTRADA.reduce((a, c) => a + numero(uso[c]), 0);
  const salida = numero(uso.output_tokens);
  if (!sirve || !Number.isFinite(entrada) || !Number.isFinite(salida) || !Number.isFinite(entrada + salida)) return { ...USO_INVALIDO };
  return { entrada, salida };
}
const MENSAJE_REDIRECCION = 'anthropic respondió con una redirección y CVDD no la sigue: la clave de la API solo se manda a la dirección de la API';
const codigoSeguro = (c) => (typeof c === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(c) ? c : null);

function crearAnthropic({ modelo, env = process.env, fetch: fetchPropio, tiempoMaxMs = TIEMPO_MAX_MS } = {}) {
  const clave = typeof env?.ANTHROPIC_API_KEY === 'string' ? env.ANTHROPIC_API_KEY.trim() : '';
  if (!clave) throw new ClaveFaltante('Falta la clave del proveedor: definí ANTHROPIC_API_KEY en el entorno (CVDD no la lee de archivos ni de argumentos y nunca la muestra).');
  if (!/^[\x21-\x7e]+$/.test(clave)) throw new ClaveFaltante('ANTHROPIC_API_KEY no es válida: tiene espacios o caracteres que no se pueden mandar. Copiala de nuevo, sin comillas ni saltos de línea.');
  // La clave entera, aunque el servidor le meta espacios, saltos de línea o caracteres invisibles en el medio, y cualquier otra con la forma de las de Anthropic.
  const escapar = (c) => c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const reClave = new RegExp([...clave].map(escapar).join('[\\s\\p{Cf}]*'), 'gu');
  const ocultar = (t) => String(t).replace(reClave, '[clave oculta]').replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[clave oculta]');
  // Texto del servidor que va a un mensaje: primero se oculta la clave, después se lo deja en una línea y recién ahí se recorta.
  const delServidor = (t, max) => unaLinea(ocultar(typeof t === 'string' ? t : ''), max);
  // La entrada de una herramienta, campo por campo (nombres incluidos): ningún texto del servidor pasa sin ocultar.
  const limpiarValor = (v, prof = 0) => {
    if (typeof v === 'string') return ocultar(v);
    if (prof >= 6 || v === null || typeof v !== 'object') return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : null;
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => limpiarValor(x, prof + 1));
    return Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [ocultar(k), limpiarValor(x, prof + 1)]));
  };

  return {
    id: 'anthropic',
    modelo,
    async decidir({ sistema, mensaje, herramientas, maxTokensSalida = 300, signal }) {
      const cuerpo = JSON.stringify({
        model: modelo,
        max_tokens: maxTokensSalida,
        system: sistema,
        messages: [{ role: 'user', content: mensaje }],
        tools: herramientas.map((h) => ({ name: h.nombre, description: h.descripcion, input_schema: h.entrada })),
        tool_choice: { type: 'any' },
      });
      const control = new AbortController();
      let vencido = false;
      const reloj = setTimeout(() => { vencido = true; control.abort(); }, tiempoMaxMs);
      const alAbortar = () => control.abort();
      signal?.addEventListener('abort', alAbortar, { once: true });
      if (signal?.aborted) control.abort();
      let respuesta;
      let texto;
      try {
        respuesta = await (fetchPropio ?? globalThis.fetch)(URL_ANTHROPIC, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': clave, 'anthropic-version': VERSION_ANTHROPIC },
          body: cuerpo,
          signal: control.signal,
          redirect: 'error',
        });
        texto = await respuesta.text();
      } catch (e) {
        if (vencido) throw new ErrorProveedor(`anthropic no respondió en ${tiempoMaxMs / 1000} s.`);
        if (signal?.aborted) throw new ErrorProveedor('la llamada a anthropic se canceló.', { abortado: true });
        if (/redirect/i.test(String(e?.cause?.message ?? e?.message ?? ''))) throw new ErrorProveedor(MENSAJE_REDIRECCION);
        const codigo = codigoSeguro(e?.code) ?? codigoSeguro(e?.cause?.code) ?? codigoSeguro(e?.name) ?? 'desconocido';
        throw new ErrorProveedor(`no se pudo conectar con anthropic (fallo de red: ${codigo}).`);
      } finally {
        clearTimeout(reloj);
        signal?.removeEventListener('abort', alAbortar);
      }

      let datos = null;
      try {
        datos = JSON.parse(texto);
      } catch {
        datos = null;
      }
      if (respuesta.status >= 300 && respuesta.status < 400) throw new ErrorProveedor(`${MENSAJE_REDIRECCION} (HTTP ${respuesta.status})`, { estado: respuesta.status });
      if (!respuesta.ok) {
        const tipo = delServidor(datos?.error?.type, 60);
        const detalle = delServidor(datos?.error?.message, 200);
        const ayuda = respuesta.status === 401 || respuesta.status === 403 ? ' Revisá ANTHROPIC_API_KEY.' : respuesta.status === 429 || respuesta.status >= 500 ? ' Esperá un momento y volvé a correr el comando.' : '';
        const base = `anthropic respondió HTTP ${respuesta.status}${tipo ? ` (${tipo})` : ''}${detalle ? `: ${detalle}` : ''}`;
        throw new ErrorProveedor(ocultar(`${/[.!?]$/.test(base) ? base : `${base}.`}${ayuda}`), { estado: respuesta.status });
      }
      if (datos === null || typeof datos !== 'object' || !Array.isArray(datos.content)) throw new ErrorProveedor('anthropic devolvió una respuesta que CVDD no entiende.');
      const bloques = datos.content.filter((b) => b !== null && typeof b === 'object');
      const llamada = bloques.find((b) => b.type === 'tool_use');
      return {
        accion: llamada ? { nombre: delServidor(String(llamada.name), 100), entrada: llamada.input !== null && typeof llamada.input === 'object' && !Array.isArray(llamada.input) ? limpiarValor(llamada.input) : {} } : null,
        texto: ocultar(bloques.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join(' ')),
        uso: leerUso(datos.usage),
        rechazo: datos.stop_reason === 'refusal',
      };
    },
  };
}

// Nombre del proveedor (lo que dice `agente.proveedor` de cvdd.yaml) → su fábrica ({ modelo, env, fetch?, tiempoMaxMs? }) → proveedor.
export const PROVEEDORES = { anthropic: crearAnthropic };

// Crea el proveedor o lanza ErrorProveedor (ClaveFaltante si falta o no sirve la clave). Otras opciones (`clave`, `apiKey`…) se ignoran.
export function crearProveedor({ proveedor, modelo, env = process.env, fetch, tiempoMaxMs } = {}) {
  if (!Object.hasOwn(PROVEEDORES, proveedor)) throw new ErrorProveedor(`proveedor «${valorSeguro(proveedor, 40)}» desconocido (${PROVEEDORES_AGENTE.join(' o ')}).`);
  if (!esIdModelo(modelo)) throw new ErrorProveedor(`modelo «${valorSeguro(modelo, 60)}» no es válido: ${MENSAJE_ID_MODELO}.`);
  return PROVEEDORES[proveedor]({ modelo, env, fetch, tiempoMaxMs });
}
