// Proveedores del agente ingenuo (docs/cvdd.md §11.1). Un proveedor es { id, modelo, decidir(peticion) }:
//   peticion  = { sistema, mensaje, herramientas, maxTokensSalida, signal? }   (las herramientas son las de prompt.mjs)
//   respuesta = { accion: { nombre, entrada } | null, texto, uso: { entrada, salida }, rechazo }
// Para sumar otro proveedor: una fábrica en `PROVEEDORES` con la misma forma que `crearAnthropic`, y su nombre en PROVEEDORES_AGENTE
// (lib/journey.mjs), que es lo que acepta `agente.proveedor` de cvdd.yaml.
//
// Anthropic: la API de Mensajes por `fetch` (sin SDK, sin dependencias). La clave sale SOLO de `env.ANTHROPIC_API_KEY`: nunca de un
// archivo, de un argumento ni de una opción; no se imprime, no se escribe en el informe y no entra en ningún mensaje de error (todo texto
// que viene del servidor o de la red se pasa por `ocultar`, y de un fallo de red solo se toma el código).
import { MENSAJE_ID_MODELO, PROVEEDORES_AGENTE, RE_ID_MODELO } from '../lib/journey.mjs';
import { unaLinea } from './texto.mjs';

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

const suma = (...n) => n.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
const codigoSeguro = (c) => (typeof c === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(c) ? c : null);

function crearAnthropic({ modelo, env = process.env, fetch: fetchPropio, tiempoMaxMs = TIEMPO_MAX_MS } = {}) {
  const clave = typeof env?.ANTHROPIC_API_KEY === 'string' ? env.ANTHROPIC_API_KEY.trim() : '';
  if (!clave) throw new ClaveFaltante('Falta la clave del proveedor: definí ANTHROPIC_API_KEY en el entorno (CVDD no la lee de archivos ni de argumentos y nunca la muestra).');
  if (!/^[\x21-\x7e]+$/.test(clave)) throw new ClaveFaltante('ANTHROPIC_API_KEY no es válida: tiene espacios o caracteres que no se pueden mandar. Copiala de nuevo, sin comillas ni saltos de línea.');
  const ocultar = (t) => String(t).split(clave).join('[clave oculta]').replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[clave oculta]');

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
        });
        texto = await respuesta.text();
      } catch (e) {
        if (vencido) throw new ErrorProveedor(`anthropic no respondió en ${tiempoMaxMs / 1000} s.`);
        if (signal?.aborted) throw new ErrorProveedor('la llamada a anthropic se canceló.', { abortado: true });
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
      if (!respuesta.ok) {
        const tipo = unaLinea(datos?.error?.type, 60);
        const detalle = unaLinea(datos?.error?.message, 200);
        const ayuda = respuesta.status === 401 || respuesta.status === 403 ? ' Revisá ANTHROPIC_API_KEY.' : respuesta.status === 429 || respuesta.status >= 500 ? ' Esperá un momento y volvé a correr el comando.' : '';
        const base = `anthropic respondió HTTP ${respuesta.status}${tipo ? ` (${tipo})` : ''}${detalle ? `: ${detalle}` : ''}`;
        throw new ErrorProveedor(ocultar(`${/[.!?]$/.test(base) ? base : `${base}.`}${ayuda}`), { estado: respuesta.status });
      }
      if (datos === null || typeof datos !== 'object' || !Array.isArray(datos.content)) throw new ErrorProveedor('anthropic devolvió una respuesta que CVDD no entiende.');
      const bloques = datos.content.filter((b) => b !== null && typeof b === 'object');
      const uso = datos.usage ?? {};
      const llamada = bloques.find((b) => b.type === 'tool_use');
      return {
        accion: llamada ? { nombre: String(llamada.name), entrada: llamada.input !== null && typeof llamada.input === 'object' ? llamada.input : {} } : null,
        texto: ocultar(bloques.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join(' ')),
        uso: { entrada: suma(uso.input_tokens, uso.cache_creation_input_tokens, uso.cache_read_input_tokens), salida: suma(uso.output_tokens) },
        rechazo: datos.stop_reason === 'refusal',
      };
    },
  };
}

// Nombre del proveedor (lo que dice `agente.proveedor` de cvdd.yaml) → su fábrica ({ modelo, env, fetch?, tiempoMaxMs? }) → proveedor.
export const PROVEEDORES = { anthropic: crearAnthropic };

// Crea el proveedor o lanza ErrorProveedor (ClaveFaltante si falta o no sirve la clave). Otras opciones (`clave`, `apiKey`…) se ignoran.
export function crearProveedor({ proveedor, modelo, env = process.env, fetch, tiempoMaxMs } = {}) {
  if (!Object.hasOwn(PROVEEDORES, proveedor)) throw new ErrorProveedor(`proveedor «${unaLinea(String(proveedor), 40)}» desconocido (${PROVEEDORES_AGENTE.join(' o ')}).`);
  if (typeof modelo !== 'string' || !RE_ID_MODELO.test(modelo)) throw new ErrorProveedor(`modelo «${unaLinea(String(modelo), 60)}» no es válido: ${MENSAJE_ID_MODELO}.`);
  return PROVEEDORES[proveedor]({ modelo, env, fetch, tiempoMaxMs });
}
