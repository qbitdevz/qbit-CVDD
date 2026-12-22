// v0.5 · El adaptador de proveedor del agente ingenuo (docs/cvdd.md §11.1): Anthropic por `fetch` a la API de Mensajes, con la clave solo de
// `process.env.ANTHROPIC_API_KEY`. Estas pruebas nunca tocan la red: `globalThis.fetch` se reemplaza por uno que falla si algo lo llama
// fuera del que cada prueba entrega.
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { HERRAMIENTAS } from '../../scripts/agente/prompt.mjs';
import { ClaveFaltante, crearProveedor, ErrorProveedor, PROVEEDORES, URL_ANTHROPIC, VERSION_ANTHROPIC } from '../../scripts/agente/proveedores.mjs';

// Las claves falsas se arman al correr: el texto del test no tiene nada con forma de clave real (los filtros de secretos lo bloquean).
const CLAVE = ['sk', 'ant', 'api03', 'CLAVE-DE-PRUEBA-0123456789abcdef'].join('-');
const OTRA_CLAVE = ['sk', 'ant', 'api03', 'OTRA-CLAVE-QUE-NO-ES-LA-MIA'].join('-');
const ENV = { ANTHROPIC_API_KEY: CLAVE };
const PETICION = { sistema: 'Sos una persona nueva.', mensaje: 'Tarea: X', herramientas: HERRAMIENTAS, maxTokensSalida: 300 };

const original = globalThis.fetch;
const llamadasAlFetchGlobal = [];
beforeEach(() => {
  globalThis.fetch = (...args) => {
    llamadasAlFetchGlobal.push(args[0]);
    throw new Error('RED DE VERDAD: una prueba llamó a globalThis.fetch');
  };
});
afterEach(() => { globalThis.fetch = original; });
// Al final de todo el archivo: nadie llamó al fetch de verdad.
after(() => assert.deepEqual(llamadasAlFetchGlobal, [], 'una prueba llamó a globalThis.fetch sin reemplazarlo'));

const respuesta = (cuerpo, estado = 200) => new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });
const MENSAJE_OK = {
  id: 'msg_01', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'tool_use', stop_sequence: null,
  content: [
    { type: 'text', text: 'Voy a tocar el botón.' },
    { type: 'tool_use', id: 'toolu_01', name: 'clic', input: { rol: 'button', nombre: 'Nuevo pedido', motivo: 'Es lo primero.' } },
  ],
  usage: { input_tokens: 1200, output_tokens: 80 },
};
const conFetch = (fn, extra = {}) => crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: ENV, fetch: fn, ...extra });
const sinClaveEn = (valor, etiqueta) => assert.equal(inspect(valor, { depth: 10, showHidden: true }).includes(CLAVE) || String(valor?.message ?? valor).includes(CLAVE), false, `${etiqueta}: aparece la clave`);

describe('Anthropic: la petición a la API de Mensajes', () => {
  test('POST a /v1/messages con la clave en x-api-key, la versión de la API, el modelo, las herramientas y una herramienta obligatoria', async () => {
    const vistos = [];
    const p = conFetch(async (url, init) => { vistos.push({ url, init }); return respuesta(MENSAJE_OK); });
    await p.decidir(PETICION);
    assert.equal(vistos.length, 1);
    assert.equal(vistos[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(URL_ANTHROPIC, 'https://api.anthropic.com/v1/messages');
    assert.equal(vistos[0].init.method, 'POST');
    assert.deepEqual(vistos[0].init.headers, { 'content-type': 'application/json', 'x-api-key': CLAVE, 'anthropic-version': '2023-06-01' });
    assert.equal(VERSION_ANTHROPIC, '2023-06-01');
    const cuerpo = JSON.parse(vistos[0].init.body);
    assert.deepEqual(Object.keys(cuerpo).sort(), ['max_tokens', 'messages', 'model', 'system', 'tool_choice', 'tools']);
    assert.equal(cuerpo.model, 'claude-haiku-5-5');
    assert.equal(cuerpo.max_tokens, 300);
    assert.equal(cuerpo.system, PETICION.sistema);
    assert.deepEqual(cuerpo.messages, [{ role: 'user', content: 'Tarea: X' }]);
    assert.deepEqual(cuerpo.tool_choice, { type: 'any' });
    assert.deepEqual(cuerpo.tools.map((t) => t.name), ['clic', 'elegir_opcion', 'escribir_texto', 'me_rindo', 'termine']);
    for (const t of cuerpo.tools) {
      assert.deepEqual(Object.keys(t).sort(), ['description', 'input_schema', 'name']);
      assert.equal(t.input_schema.type, 'object');
    }
    // La clave va en el encabezado y en ningún otro lugar de lo que se manda.
    assert.equal(vistos[0].init.body.includes(CLAVE), false);
    assert.equal(String(vistos[0].url).includes(CLAVE), false);
  });

  test('la respuesta: la herramienta que eligió, su texto y los tokens usados', async () => {
    const p = conFetch(async () => respuesta(MENSAJE_OK));
    const r = await p.decidir(PETICION);
    assert.deepEqual(r, {
      accion: { nombre: 'clic', entrada: { rol: 'button', nombre: 'Nuevo pedido', motivo: 'Es lo primero.' } },
      texto: 'Voy a tocar el botón.',
      uso: { entrada: 1200, salida: 80 },
      rechazo: false,
    });
  });

  test('sin herramienta en la respuesta: accion es null; stop_reason refusal es un rechazo; sin usage cuenta 0', async () => {
    const sinHerramienta = await conFetch(async () => respuesta({ ...MENSAJE_OK, stop_reason: 'end_turn', content: [{ type: 'text', text: 'No sé.' }] })).decidir(PETICION);
    assert.equal(sinHerramienta.accion, null);
    assert.equal(sinHerramienta.texto, 'No sé.');
    const rechazo = await conFetch(async () => respuesta({ ...MENSAJE_OK, stop_reason: 'refusal', content: [], usage: undefined })).decidir(PETICION);
    assert.equal(rechazo.rechazo, true);
    assert.deepEqual(rechazo.uso, { entrada: 0, salida: 0 });
  });

  test('una respuesta que no es un mensaje de la API es un error claro', async () => {
    for (const cuerpo of ['no es json', '[]', '{"content":"x"}', 'null']) {
      await assert.rejects(conFetch(async () => respuesta(cuerpo)).decidir(PETICION), (e) => e instanceof ErrorProveedor && /respuesta que CVDD no entiende/.test(e.message), cuerpo);
    }
  });

  test('sin `fetch` propio usa globalThis.fetch al llamar (así una prueba lo puede reemplazar)', async () => {
    const vistas = [];
    globalThis.fetch = async (url) => { vistas.push(url); return respuesta(MENSAJE_OK); };
    const p = crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: ENV });
    await p.decidir(PETICION);
    assert.deepEqual(vistas, [URL_ANTHROPIC]);
  });
});

describe('Anthropic: los errores nunca llevan la clave', () => {
  test('HTTP 401, 429, 500 y 529: estado y tipo del error de la API, en español', async () => {
    const casos = [
      [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, /anthropic respondió HTTP 401 \(authentication_error\): invalid x-api-key\. Revisá ANTHROPIC_API_KEY\./],
      [429, { type: 'error', error: { type: 'rate_limit_error', message: 'Number of request tokens has exceeded your rate limit' } }, /HTTP 429 \(rate_limit_error\): Number of request tokens/],
      [500, { type: 'error', error: { type: 'api_error', message: 'Internal server error' } }, /HTTP 500 \(api_error\): Internal server error/],
      [529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, /HTTP 529 \(overloaded_error\): Overloaded/],
    ];
    for (const [estado, cuerpo, patron] of casos) {
      await assert.rejects(conFetch(async () => respuesta(cuerpo, estado)).decidir(PETICION), (e) => {
        assert.ok(e instanceof ErrorProveedor);
        assert.equal(e.estado, estado);
        assert.match(e.message, patron);
        sinClaveEn(e, `HTTP ${estado}`);
        return true;
      });
    }
  });

  test('un cuerpo que no es JSON o no trae el error de la API no se copia entero', async () => {
    await assert.rejects(conFetch(async () => respuesta('<html>Bad gateway</html>'.repeat(200), 502)).decidir(PETICION), (e) => {
      assert.equal(e.estado, 502);
      assert.ok(e.message.length < 300, `${e.message.length}`);
      assert.match(e.message, /HTTP 502/);
      return true;
    });
  });

  test('si el servidor repite la clave en el mensaje de error, se oculta', async () => {
    const cuerpo = { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${CLAVE} (y otra ${OTRA_CLAVE})` } };
    await assert.rejects(conFetch(async () => respuesta(cuerpo, 401)).decidir(PETICION), (e) => {
      sinClaveEn(e, 'mensaje');
      assert.equal(e.message.includes('OTRA-CLAVE'), false, 'ni cualquier otra clave con la forma de las de Anthropic');
      assert.ok(e.message.includes('[clave oculta]'));
      return true;
    });
  });

  test('si fetch falla (y su error trae la clave), el error nuevo no la lleva, ni en el mensaje ni en la causa', async () => {
    const falla = async () => { throw Object.assign(new TypeError(`fetch failed: x-api-key=${CLAVE}`), { cause: new Error(`socket ${CLAVE}`), code: 'ECONNREFUSED' }); };
    await assert.rejects(conFetch(falla).decidir(PETICION), (e) => {
      assert.ok(e instanceof ErrorProveedor);
      assert.equal(e.estado, null);
      assert.equal(e.message, 'no se pudo conectar con anthropic (fallo de red: ECONNREFUSED).');
      sinClaveEn(e, 'error');
      assert.equal(inspect(e, { depth: 10, showHidden: true }).includes('CLAVE-DE-PRUEBA'), false);
      assert.equal(String(e.stack).includes('CLAVE-DE-PRUEBA'), false);
      return true;
    });
    // Sin código de error: solo el nombre del error, nunca su texto.
    await assert.rejects(conFetch(async () => { throw new Error(`boom ${CLAVE}`); }).decidir(PETICION), (e) => {
      assert.equal(e.message, 'no se pudo conectar con anthropic (fallo de red: Error).');
      sinClaveEn(e, 'error');
      return true;
    });
  });

  test('un tiempo de espera y una señal de aborto son errores propios, sin la clave', async () => {
    const colgado = (_url, init) => new Promise((_ok, no) => init.signal.addEventListener('abort', () => no(Object.assign(new Error(`abortado ${CLAVE}`), { name: 'AbortError' }))));
    await assert.rejects(conFetch(colgado, { tiempoMaxMs: 20 }).decidir(PETICION), (e) => {
      assert.ok(e instanceof ErrorProveedor);
      assert.match(e.message, /^anthropic no respondió en 0\.02 s\.$/);
      sinClaveEn(e, 'espera');
      return true;
    });
    const control = new AbortController();
    const pendiente = conFetch(colgado).decidir({ ...PETICION, signal: control.signal });
    control.abort();
    await assert.rejects(pendiente, (e) => {
      assert.ok(e instanceof ErrorProveedor);
      assert.equal(e.abortado, true);
      sinClaveEn(e, 'aborto');
      return true;
    });
  });
});

describe('La clave de la API: solo del entorno', () => {
  test('sin ANTHROPIC_API_KEY (o vacía) el proveedor no se crea y el mensaje dice dónde ponerla', () => {
    for (const env of [{}, { ANTHROPIC_API_KEY: '' }, { ANTHROPIC_API_KEY: '   ' }, { ANTHROPIC_API_KEY: undefined }]) {
      assert.throws(() => crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env }), (e) => {
        assert.ok(e instanceof ClaveFaltante);
        assert.equal(e.message, 'Falta la clave del proveedor: definí ANTHROPIC_API_KEY en el entorno (CVDD no la lee de archivos ni de argumentos y nunca la muestra).');
        return true;
      });
    }
  });

  test('una clave pasada como opción, por archivo o por otra variable no cuenta', () => {
    for (const extra of [{ clave: CLAVE }, { apiKey: CLAVE }, { key: CLAVE }, { env: { ANTHROPIC_KEY: CLAVE, CLAUDE_API_KEY: CLAVE, API_KEY: CLAVE } }]) {
      const { env: envExtra, ...resto } = extra;
      assert.throws(() => crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: envExtra ?? {}, ...resto }), ClaveFaltante, JSON.stringify(Object.keys(extra)));
    }
  });

  test('una clave con espacios de más se recorta; una con caracteres que no van en un encabezado se rechaza sin mostrarla', () => {
    assert.doesNotThrow(() => crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: { ANTHROPIC_API_KEY: `  ${CLAVE}\n` } }));
    for (const mala of [`${CLAVE}\nx-otro: 1`, `${CLAVE} con espacio`, `${CLAVE}\u0000`, `${CLAVE}ñ`]) {
      assert.throws(() => crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: { ANTHROPIC_API_KEY: mala } }), (e) => {
        assert.equal(e.message, 'ANTHROPIC_API_KEY no es válida: tiene espacios o caracteres que no se pueden mandar. Copiala de nuevo, sin comillas ni saltos de línea.');
        assert.equal(e.message.includes('CLAVE-DE-PRUEBA'), false);
        return true;
      });
    }
  });

  test('un proveedor o un modelo inválidos no se crean', () => {
    assert.throws(() => crearProveedor({ proveedor: 'openai', modelo: 'x', env: ENV }), (e) => e instanceof ErrorProveedor && /proveedor «openai» desconocido \(anthropic\)/.test(e.message));
    assert.throws(() => crearProveedor({ proveedor: 'anthropic', modelo: 'claude haiku', env: ENV }), /modelo/);
    assert.deepEqual(Object.keys(PROVEEDORES), ['anthropic']);
  });

  test('el proveedor no guarda la clave a la vista: ni en sus propiedades ni al imprimirlo', () => {
    const p = crearProveedor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5', env: ENV, fetch: async () => respuesta(MENSAJE_OK) });
    assert.equal(p.id, 'anthropic');
    assert.equal(p.modelo, 'claude-haiku-5-5');
    sinClaveEn(p, 'proveedor');
    assert.equal(JSON.stringify(p).includes('CLAVE-DE-PRUEBA'), false);
    assert.equal(String(Object.values(p).map(String)).includes('CLAVE-DE-PRUEBA'), false);
  });
});
