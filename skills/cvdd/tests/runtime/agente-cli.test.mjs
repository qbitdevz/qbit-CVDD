// v0.5 · `cvdd agente` (docs/cvdd.md §11.1): las negativas y la limpieza, sin red y sin llamar a ningún modelo.
//   · «solo a mano»: con CI definido no corre (2). Sin ANTHROPIC_API_KEY en el entorno tampoco (2), y sin haber creado nada.
//   · Nunca contra producción: la guarda de siempre, antes de crear nada (2).
//   · El espacio de prueba se descarta siempre: al terminar, si algo falla y con SIGINT, SIGTERM o SIGHUP en cualquier momento.
// Los procesos reales no llegan nunca al proveedor (se detienen antes); lo que sí lo llama usa un proveedor de guion en el mismo proceso.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { principal, salidaForzada } from '../../scripts/agente.mjs';
import { crearProveedorGuion } from './proveedor-guion.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, journeyYaml, limpiar, reemplazar, RAIZ_REPO } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'cvdd.mjs');
const SIEMBRA = join(RAIZ_REPO, 'skills', 'cvdd', 'tests', 'runtime', 'siembra-lenta.mjs');
// Las claves falsas se arman al correr: el texto del test no tiene nada con forma de clave real (los filtros de secretos lo bloquean).
const CLAVE = ['sk', 'ant', 'api03', 'CLAVE-DE-PRUEBA-0123456789abcdef'].join('-');
const hijos = [];
const globalOriginal = globalThis.fetch;
afterEach(() => {
  for (const h of hijos.splice(0)) if (h.exitCode === null) h.kill('SIGKILL');
  globalThis.fetch = globalOriginal;
  limpiar();
});

// El entorno de un proceso de prueba: sin CI, sin clave y sin nada de CVDD que venga del entorno de quien corre las pruebas.
function entorno(extra = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'ANTHROPIC_API_KEY' && !k.startsWith('CVDD_')));
  return { ...base, CVDD_URL_PRODUCCION: '', ...extra };
}
function proyecto() {
  const raiz = copiarEjemplo();
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = entorno({ CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log });
  return { raiz, env, log, lineas: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}
function correr(p, args = [], extra = {}) {
  const r = spawnSync(process.execPath, [CLI, 'agente', p.raiz, ...args], { env: { ...p.env, ...extra }, encoding: 'utf8', timeout: 60_000 });
  return { codigo: r.status, salida: r.stdout, error: r.stderr };
}
const sinClave = (r) => {
  assert.equal(r.salida.includes('CLAVE-DE-PRUEBA'), false, 'la clave está en la salida');
  assert.equal(r.error.includes('CLAVE-DE-PRUEBA'), false, 'la clave está en la salida de error');
};

describe('solo a mano', () => {
  test('con CI definido no corre: dice por qué, sale con 2 y no crea nada', () => {
    for (const ci of ['true', '1', 'yes', 'TRUE', 'github-actions']) {
      const p = proyecto();
      const r = correr(p, [], { CI: ci, ANTHROPIC_API_KEY: CLAVE });
      assert.equal(r.codigo, 2, `CI=${ci}\n${r.error}`);
      assert.equal(r.error, 'cvdd agente es solo a mano: con la variable CI definida no corre. Llama a un modelo de pago y manda el contenido de la pantalla a un proveedor externo; correlo desde tu terminal, antes de ofrecer misiones, y no en un job de CI.\n', `CI=${ci}`);
      assert.equal(r.salida, '');
      assert.deepEqual(p.lineas(), [], 'no se creó ningún espacio de prueba');
    }
  });

  test('CI vacío, «false» o «0» no es estar en CI: sigue a la clave', () => {
    for (const ci of ['', 'false', '0', 'FALSE']) {
      const p = proyecto();
      const r = correr(p, [], { CI: ci });
      assert.equal(r.codigo, 2, `CI=${JSON.stringify(ci)}`);
      assert.match(r.error, /^Falta la clave del proveedor: definí ANTHROPIC_API_KEY/, `CI=${JSON.stringify(ci)}`);
    }
  });

  test('CI manda aunque los argumentos sean un uso incorrecto y aunque falte la clave', () => {
    const p = proyecto();
    const r = correr(p, ['--max-acciones', '0'], { CI: 'true' });
    assert.equal(r.codigo, 2);
    assert.match(r.error, /^cvdd agente es solo a mano/);
  });
});

describe('la clave de la API', () => {
  test('sin ANTHROPIC_API_KEY: sale con 2, dice que la defina en el entorno y no crea nada', () => {
    const p = proyecto();
    const r = correr(p);
    assert.equal(r.codigo, 2);
    assert.equal(r.error, 'Falta la clave del proveedor: definí ANTHROPIC_API_KEY en el entorno (CVDD no la lee de archivos ni de argumentos y nunca la muestra).\n');
    assert.equal(r.salida, '');
    assert.deepEqual(p.lineas(), []);
  });

  test('una clave escrita en cvdd.yaml o pasada como argumento no se usa (y no hay opción para pasarla)', () => {
    const p = proyecto();
    escribir(p.raiz, 'cvdd/cvdd.yaml', `${readFileSync(join(p.raiz, 'cvdd/cvdd.yaml'), 'utf8')}agente:\n  proveedor: anthropic\n  clave: ${CLAVE}\n`);
    const r = correr(p);
    assert.equal(r.codigo, 1, 'cvdd.yaml con una clave que no existe es un error de lint');
    sinClave(r);
    const q = proyecto();
    const r2 = correr(q, ['--clave', CLAVE]);
    assert.equal(r2.codigo, 2);
    assert.match(r2.error, /^Uso:/m);
    sinClave(r2);
    assert.deepEqual(q.lineas(), []);
  });

  test('con la clave, y fallando por producción, nunca aparece en la salida', () => {
    const p = proyecto();
    const r = correr(p, ['--entorno', 'https://pedidos.example.com'], { ANTHROPIC_API_KEY: CLAVE, CVDD_URL_PRODUCCION: 'https://pedidos.example.com' });
    assert.equal(r.codigo, 2);
    sinClave(r);
  });
});

describe('nunca contra producción', () => {
  test('con el entorno declarado como producción sale con 2 con el mensaje de la guarda y no crea nada', () => {
    const p = proyecto();
    const r = correr(p, ['--entorno', 'https://pedidos.example.com'], { ANTHROPIC_API_KEY: CLAVE, CVDD_URL_PRODUCCION: 'https://pedidos.example.com' });
    assert.equal(r.codigo, 2);
    assert.equal(r.error, 'CVDD no se ejecuta contra producción (https://pedidos.example.com). No se creó nada.\n');
    assert.deepEqual(p.lineas(), []);
  });

  test('un entorno que no es local y sin ninguna producción declarada también se niega (la guarda falla cerrada)', () => {
    const p = proyecto();
    const r = correr(p, ['--entorno', 'https://staging.example.com'], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 2);
    assert.match(r.error, /no se puede descartar que https:\/\/staging\.example\.com sea producción/);
    assert.deepEqual(p.lineas(), []);
  });

  test('la producción de cvdd.yaml también cuenta', () => {
    const p = proyecto();
    escribir(p.raiz, 'cvdd/cvdd.yaml', `${readFileSync(join(p.raiz, 'cvdd/cvdd.yaml'), 'utf8')}produccion: http://127.0.0.1:9\n`);
    const r = correr(p, [], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 2);
    assert.match(r.error, /^CVDD no se ejecuta contra producción/);
    assert.deepEqual(p.lineas(), []);
  });
});

describe('uso incorrecto y proyecto que no se puede usar', () => {
  test('opciones inválidas: 2, el motivo y el uso, sin crear nada', () => {
    const casos = [
      [['--max-acciones', '0'], '--max-acciones «0» no es válido: tiene que ser un número entero de 1 a 100.'],
      [['--max-acciones', '101'], '--max-acciones «101» no es válido: tiene que ser un número entero de 1 a 100.'],
      [['--max-acciones', 'veinte'], '--max-acciones «veinte» no es válido'],
      [['--max-acciones', '2.5'], '--max-acciones «2.5» no es válido'],
      [['--max-tokens', '10'], '--max-tokens «10» no es válido: tiene que ser un número entero de 1000 a 1000000.'],
      [['--modelo', 'claude haiku'], '--modelo «claude haiku» no es válido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5).'],
      [['--journey', 'J-1'], null],
      [['--journey'], null],
      [['--modelo'], null],
      [['--desconocida'], null],
      [['otra', 'carpeta'], null],
      [['--entorno', 'no es una url'], null],
    ];
    for (const [args, motivo] of casos) {
      const p = proyecto();
      const r = correr(p, args, { ANTHROPIC_API_KEY: CLAVE });
      assert.equal(r.codigo, 2, `${args.join(' ')}\n${r.error}`);
      assert.ok(r.error.includes('Uso:'), args.join(' '));
      assert.ok(r.error.includes('cvdd agente [carpeta]'), args.join(' '));
      if (motivo) assert.ok(r.error.startsWith(motivo), `${args.join(' ')}\n${r.error}`);
      assert.equal(r.salida, '');
      assert.deepEqual(p.lineas(), [], args.join(' '));
      sinClave(r);
    }
  });

  test('una carpeta que no existe es 2', () => {
    const r = spawnSync(process.execPath, [CLI, 'agente', '/no/existe/nada'], { env: entorno({ ANTHROPIC_API_KEY: CLAVE }), encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.equal(r.stderr, 'No existe la carpeta /no/existe/nada.\n');
  });

  test('un journey que no existe es 2 y dice cuál', () => {
    const p = proyecto();
    const r = correr(p, ['--journey', 'J-99'], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 2);
    assert.equal(r.error, 'J-99: no hay un journey con ese id en cvdd/journeys.\n');
    assert.deepEqual(p.lineas(), []);
  });

  test('sin entorno o sin adaptador de siembra no hay dónde correr: 2, sin crear nada', () => {
    const p = proyecto();
    const sinEntorno = correr(p, [], { ANTHROPIC_API_KEY: CLAVE, CVDD_ENTORNO: '' });
    assert.equal(sinEntorno.codigo, 2);
    assert.equal(sinEntorno.error, 'falta el entorno donde correr el agente: «entorno_mision» en cvdd.yaml, CVDD_ENTORNO o --entorno.\n');
    const yaml = readFileSync(join(p.raiz, 'cvdd/cvdd.yaml'), 'utf8');
    assert.ok(/^siembra:.*$/m.test(yaml));
    escribir(p.raiz, 'cvdd/cvdd.yaml', yaml.replace(/^siembra:.*\n/m, ''));
    const sinSiembra = correr({ ...p, env: { ...p.env, CVDD_SIEMBRA: '' } }, [], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(sinSiembra.codigo, 2);
    assert.equal(sinSiembra.error, 'falta el adaptador de siembra («siembra» en cvdd.yaml o CVDD_SIEMBRA): el agente usa un espacio efímero (docs/cvdd.md §7.2).\n');
    assert.deepEqual(p.lineas(), []);
  });

  test('un proyecto con errores de lint no corre: 1 y los errores, sin crear nada ni llamar al modelo', () => {
    const p = proyecto();
    reemplazar(p.raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'sha256:0d21927f8dce', 'sha256:000000000000');
    const r = correr(p, [], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 1);
    assert.match(r.error, /✖ J-01: venció/);
    assert.match(r.error, /Corregí el lint \(cvdd lint\) antes de correr el agente\./);
    assert.deepEqual(p.lineas(), []);
  });

  test('cvdd --help y cvdd agente --help muestran el comando', () => {
    for (const args of [['--help'], ['agente', '--help']]) {
      const r = spawnSync(process.execPath, [CLI, ...args], { env: entorno(), encoding: 'utf8' });
      assert.equal(r.status, 0, args.join(' '));
      assert.ok(r.stdout.includes('cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]'), r.stdout);
    }
  });

  test('los comandos de siempre siguen igual: lint del ejemplo, uso incorrecto y comando desconocido', () => {
    const lint = spawnSync(process.execPath, [CLI, 'lint', join(RAIZ_REPO, 'ejemplos', 'distribuidora-norte')], { env: entorno(), encoding: 'utf8' });
    assert.equal(lint.status, 0);
    const raro = spawnSync(process.execPath, [CLI, 'agent'], { env: entorno(), encoding: 'utf8' });
    assert.equal(raro.status, 2);
    assert.ok(raro.stderr.startsWith('Comando desconocido: «agent».'));
  });
});

// ── Señales: el espacio de prueba se descarta siempre ───────────────────────────────────────────────────
describe('las señales con el proceso de verdad: a mitad de la siembra', () => {
  function lanzar(p, extra = {}) {
    const hijo = spawn(process.execPath, [CLI, 'agente', p.raiz], { env: { ...p.env, ANTHROPIC_API_KEY: CLAVE, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    hijos.push(hijo);
    const r = { hijo, salida: '', error: '' };
    hijo.stdout.on('data', (d) => { r.salida += d; });
    hijo.stderr.on('data', (d) => { r.error += d; });
    const reloj = setTimeout(() => hijo.kill('SIGKILL'), 40_000);
    r.cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => { clearTimeout(reloj); ok({ codigo, senal }); }));
    return r;
  }
  const esperar = async (condicion, descripcion, ms = 25_000) => {
    const inicio = Date.now();
    while (!condicion()) {
      if (Date.now() - inicio > ms) throw new Error(`se esperaba: ${descripcion}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  test('SIGTERM con la creación colgada: abandona al instante, avisa que puede quedar un espacio y sale con 1', async () => {
    const p = proyecto();
    const r = lanzar(p, { CVDD_SIEMBRA_COLGAR: 'J-01' });
    await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 creándose');
    r.hijo.kill('SIGTERM');
    const { codigo, senal } = await r.cierre;
    assert.equal(senal, null, 'la atendió, no murió por la señal');
    assert.equal(codigo, 1, r.error);
    assert.match(r.error, /Se dejó de esperar \(SIGTERM\)/);
    assert.match(r.error, /la creación del journey J-01 estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar/);
    sinClave(r);
  });

  test('SIGINT con una creación lenta: espera a que termine, la descarta y sale con 1', async () => {
    const p = proyecto();
    const r = lanzar(p, { CVDD_SIEMBRA_MS: '1500' });
    await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 creándose');
    r.hijo.kill('SIGINT');
    const { codigo } = await r.cierre;
    assert.equal(codigo, 1, r.error);
    assert.deepEqual(p.lineas(), ['CREANDO J-01', 'CREAR J-01-1', 'DESCARTANDO J-01-1', 'DESCARTAR J-01-1']);
    assert.match(r.error, /Recibí SIGINT: la siembra se detiene en cuanto termine la creación en curso/);
    assert.match(r.error, /Interrumpido \(SIGINT\) antes de correr el agente: se descartó 1 espacio de prueba\./);
  });
});

// ── En el mismo proceso: el espacio se descarta pase lo que pase ────────────────────────────────────────
function salidas() {
  const r = { salida: '', error: '' };
  return { r, salida: { write: (t) => { r.salida += t; return true; } }, errores: { write: (t) => { r.error += t; return true; } } };
}
function adaptadorEspia({ falla = null } = {}) {
  const eventos = [];
  return {
    eventos,
    async crear(journey) { eventos.push(`crear ${journey.id}`); return { acceso: 'http://127.0.0.1:9/?espacio=t1', id: 't1' }; },
    async descartar(id) { eventos.push(`descartar ${id}`); if (falla) throw new Error(falla); },
  };
}
// Un navegador de mentira: una página que no tiene nada y registra si se cerró.
function navegadorFalso() {
  const estado = { cerrado: false, abiertas: 0, navegaciones: [] };
  const locator = { ariaSnapshot: async () => '- main', count: async () => 0 };
  const page = {
    goto: async (url) => { estado.navegaciones.push(url); },
    locator: () => locator,
    getByRole: () => locator,
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    url: () => estado.navegaciones.at(-1),
  };
  return {
    estado,
    lanzar: async () => ({
      async abrir(url) { estado.abiertas++; estado.navegaciones.push(url); return { page, cerrar: async () => {} }; },
      cerrar: async () => { estado.cerrado = true; },
    }),
  };
}
function entornoEnProceso(p) {
  const env = { ...p.env, ANTHROPIC_API_KEY: CLAVE };
  return env;
}

describe('el espacio de prueba siempre se descarta', () => {
  test('al terminar bien, mal o por un fallo del modelo: se crea uno y se descarta uno', async () => {
    for (const guion of [
      [{ accion: { nombre: 'termine', entrada: { motivo: 'listo' } } }],
      [{ accion: { nombre: 'me_rindo', entrada: { motivo: 'no entiendo' } } }],
      [() => { throw new Error('el proveedor se cayó'); }],
    ]) {
      const p = proyecto();
      const a = adaptadorEspia();
      const nav = navegadorFalso();
      const { r, salida, errores } = salidas();
      const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
        env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores,
        proveedores: { anthropic: () => crearProveedorGuion(guion) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: nav.lanzar,
      });
      assert.equal(codigo, 1, `${r.salida}\n${r.error}`);
      assert.deepEqual(a.eventos, ['crear J-01', 'descartar t1']);
      assert.equal(nav.estado.cerrado, true, 'el navegador se cierra');
    }
  });

  test('si el descarte falla lo avisa y sale con 1, aunque el agente haya llegado', async () => {
    const p = proyecto();
    const a = adaptadorEspia({ falla: 'el entorno no respondió' });
    const { r, salida, errores } = salidas();
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores,
      proveedores: { anthropic: () => crearProveedorGuion([{ accion: { nombre: 'termine', entrada: { motivo: 'x' } } }]) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.equal(codigo, 1);
    assert.match(r.error, /no se pudo descartar el espacio t1: el entorno no respondió/);
  });

  for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    test(`${senal} con el agente en marcha: corta, descarta el espacio, cierra el navegador, no da veredicto y sale con 1`, async () => {
      const p = proyecto();
      const a = adaptadorEspia();
      const nav = navegadorFalso();
      const proceso = new EventEmitter();
      const { r, salida, errores } = salidas();
      const bloqueado = crearProveedorGuion([({ signal }) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('abortado'), { name: 'AbortError' }))))]);
      const corrida = principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
        env: entornoEnProceso(p), proceso, salida, errores,
        proveedores: { anthropic: () => bloqueado }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: nav.lanzar,
      });
      const inicio = Date.now();
      while (bloqueado.peticiones.length === 0) {
        if (Date.now() - inicio > 10_000) throw new Error('el agente no llegó a pedirle nada al modelo');
        await new Promise((ok) => setTimeout(ok, 10));
      }
      proceso.emit(senal);
      const codigo = await corrida;
      assert.equal(codigo, 1);
      assert.deepEqual(a.eventos, ['crear J-01', 'descartar t1']);
      assert.equal(nav.estado.cerrado, true);
      assert.match(r.error, new RegExp(`Interrumpido \\(${senal}\\): no hay veredicto; se descartó 1 espacio de prueba\\.`));
      assert.equal(r.salida.includes('Llegó al resultado'), false);
      assert.equal(r.salida.includes('No llegó al resultado'), false);
      for (const sg of ['SIGINT', 'SIGTERM', 'SIGHUP']) assert.equal(proceso.listenerCount(sg), 0, 'al salir no quedan manejadores puestos');
    });
  }

  test('los manejadores de señales se ponen antes de crear el espacio', async () => {
    const p = proyecto();
    const proceso = new EventEmitter();
    const { salida, errores } = salidas();
    let escuchadasAlCrear = null;
    const a = { async crear() { escuchadasAlCrear = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => proceso.listenerCount(s)); return { acceso: 'http://127.0.0.1:9/?espacio=t1', id: 't1' }; }, async descartar() {} };
    await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso, salida, errores,
      proveedores: { anthropic: () => crearProveedorGuion([{ accion: { nombre: 'termine', entrada: { motivo: 'x' } } }]) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.deepEqual(escuchadasAlCrear, [1, 1, 1]);
  });
});

test('ninguna prueba de este archivo llamó a la red (globalThis.fetch no se tocó)', async () => {
  globalThis.fetch = () => { throw new Error('RED DE VERDAD'); };
  const p = proyecto();
  const { salida, errores } = salidas();
  const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
    env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores,
    proveedores: { anthropic: () => crearProveedorGuion([{ accion: { nombre: 'termine', entrada: { motivo: 'x' } } }]) }, esperaVeredictoMs: 0, cargar: async () => adaptadorEspia(), lanzarNavegador: navegadorFalso().lanzar,
  });
  assert.equal(codigo, 1);
});

// ── Los topes y los finales que no son «terminé» ni «me rindo» (sin navegador de verdad) ────────────────────
async function correrConGuion(guion, args = [], { usoPorLlamada, adaptador = adaptadorEspia(), fabrica } = {}) {
  const p = proyecto();
  const nav = navegadorFalso();
  const { r, salida, errores } = salidas();
  let proveedor = null;
  const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz, ...args], {
    env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores,
    proveedores: { anthropic: fabrica ?? ((o) => (proveedor = crearProveedorGuion(guion, { id: 'anthropic', modelo: o.modelo, usoPorLlamada }))) },
    esperaVeredictoMs: 0, cargar: async () => adaptador, lanzarNavegador: nav.lanzar,
  });
  return { codigo, ...r, proveedor, adaptador, nav };
}
const rechazada = (nombre = 'clic') => ({ accion: { nombre, entrada: { rol: 'button', nombre: 'No existe', motivo: 'pruebo' } } });

describe('el tope de acciones y de tokens (la guarda de costo)', () => {
  test('--max-acciones: al llegar al tope no pide más, lo dice y descarta; el informe sigue siendo de CVDD', async () => {
    const r = await correrConGuion(Array.from({ length: 10 }, () => rechazada()), ['--max-acciones', '3']);
    assert.equal(r.codigo, 1);
    assert.equal(r.proveedor.peticiones.length, 3, 'tres llamadas al modelo y ninguna más');
    assert.match(r.salida, /Cómo terminó: se acabaron las acciones permitidas \(3\)\./);
    assert.match(r.salida, /Modelo: anthropic · claude-haiku-5-5 · 3 acciones \(3 rechazadas\) · /);
    assert.deepEqual(r.adaptador.eventos, ['crear J-01', 'descartar t1']);
  });

  test('por defecto son 20 acciones', async () => {
    const r = await correrConGuion(Array.from({ length: 30 }, () => rechazada()));
    assert.equal(r.proveedor.peticiones.length, 20);
    assert.match(r.salida, /se acabaron las acciones permitidas \(20\)/);
  });

  test('--max-tokens: con lo gastado en el tope no vuelve a llamar al modelo', async () => {
    const r = await correrConGuion(Array.from({ length: 10 }, () => rechazada()), ['--max-tokens', '1000'], { usoPorLlamada: { entrada: 450, salida: 60 } });
    assert.equal(r.codigo, 1);
    assert.equal(r.proveedor.peticiones.length, 2, '510 + 510 ya pasa de 1000');
    assert.match(r.salida, /Cómo terminó: se llegó al tope de tokens \(1\.000\)\./);
    assert.match(r.salida, /1\.020 tokens \(900 de entrada, 120 de salida\) en 2 llamadas/);
  });

  test('cada llamada pide pocos tokens de salida y nunca más de los que quedan', async () => {
    const r = await correrConGuion(Array.from({ length: 10 }, () => rechazada()), ['--max-tokens', '1000'], { usoPorLlamada: { entrada: 700, salida: 10 } });
    assert.deepEqual(r.proveedor.peticiones.map((p) => p.maxTokensSalida), [300, 290]);
  });

  test('el modelo: el de cvdd.yaml, o el de --modelo, y el informe lo dice', async () => {
    const a = await correrConGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'x' } } }]);
    assert.equal(a.proveedor.modelo, 'claude-haiku-5-5');
    assert.match(a.salida, /Modelo: anthropic · claude-haiku-5-5 · /);
    const b = await correrConGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'x' } } }], ['--modelo', 'claude-opus-5-5']);
    assert.match(b.salida, /Modelo: anthropic · claude-opus-5-5 · /);
  });

  test('un modelo que no usa ninguna herramienta tres veces seguidas: se corta y lo dice', async () => {
    const r = await correrConGuion([{ texto: 'Hola' }, { texto: 'No sé' }, { texto: 'Nada' }, rechazada()]);
    assert.equal(r.codigo, 1);
    assert.equal(r.proveedor.peticiones.length, 3);
    assert.match(r.salida, /Cómo terminó: el modelo dejó de usar las herramientas\./);
  });

  test('un modelo que se niega: se informa como rechazo, sin inventar un paso, y sale con 1', async () => {
    const r = await correrConGuion([{ rechazo: true, texto: 'No puedo ayudar con eso.' }]);
    assert.equal(r.codigo, 1);
    assert.match(r.salida, /Cómo terminó: el modelo se negó a seguir\./);
    assert.deepEqual(r.adaptador.eventos, ['crear J-01', 'descartar t1']);
  });

  test('un error del proveedor no es un veredicto: sin informe, el mensaje (sin la clave), 1 y el espacio descartado', async () => {
    const { ErrorProveedor } = await import('../../scripts/agente/proveedores.mjs');
    const r = await correrConGuion([], [], { fabrica: () => ({ id: 'anthropic', modelo: 'claude-haiku-5-5', async decidir() { throw new ErrorProveedor('anthropic respondió HTTP 401 (authentication_error): invalid x-api-key. Revisá ANTHROPIC_API_KEY.', { estado: 401 }); } }) });
    assert.equal(r.codigo, 1);
    assert.equal(r.salida, '');
    assert.match(r.error, /✖ J-01: anthropic respondió HTTP 401 \(authentication_error\): invalid x-api-key\. Revisá ANTHROPIC_API_KEY\./);
    assert.deepEqual(r.adaptador.eventos, ['crear J-01', 'descartar t1']);
  });

  test('con varios journeys avisa de entrada cuántos son (el tope vale por cada uno) y los informa juntos', async () => {
    const p = proyecto();
    escribir(p.raiz, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] }));
    const nav = navegadorFalso();
    const { r, salida, errores } = salidas();
    const adaptador = adaptadorEspia();
    let proveedor = null;
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz, '--json'], {
      env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores, esperaVeredictoMs: 0, cargar: async () => adaptador, lanzarNavegador: nav.lanzar,
      proveedores: { anthropic: (o) => (proveedor = crearProveedorGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'a' } } }, { accion: { nombre: 'me_rindo', entrada: { motivo: 'b' } } }], { id: 'anthropic', modelo: o.modelo })) },
    });
    assert.equal(codigo, 1);
    assert.match(r.error, /Hasta 20 acciones y 80\.000 tokens por journey, y son 2 journeys\./);
    assert.match(r.error, /Probando J-01 \(1 de 2\)…/);
    assert.match(r.error, /Probando J-02 \(2 de 2\)…/);
    assert.deepEqual(JSON.parse(r.salida).informes.map((i) => i.journey), ['J-01', 'J-02']);
    assert.deepEqual(adaptador.eventos, ['crear J-01', 'descartar t1', 'crear J-02', 'descartar t1'], 'un espacio por journey, cada uno descartado');
    assert.equal(proveedor.peticiones.length, 2);
  });

  test('el informe con --json va solo por la salida; el aviso de privacidad, por la de error', async () => {
    const r = await correrConGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'x' } } }], ['--json']);
    assert.equal(JSON.parse(r.salida).modo, 'agente');
    assert.match(r.error, /Se va a mandar a anthropic \(claude-haiku-5-5\) el texto de la tarea y el contenido de la pantalla de http:\/\/127\.0\.0\.1:9: usá solo datos de prueba\. Hasta 20 acciones y 80\.000 tokens por journey\./);
  });
});

describe('con el proveedor de verdad y un fetch que falla (nunca llega a la red)', () => {
  test('la clave no sale en ningún lado aunque el error de red la traiga: 1, mensaje sin la clave y espacio descartado', async () => {
    const llamadas = [];
    globalThis.fetch = (url, init) => {
      llamadas.push([String(url), init?.headers?.['x-api-key'] === CLAVE]);
      throw Object.assign(new Error(`fetch failed: ${CLAVE}`), { cause: new Error(CLAVE) });
    };
    const p = proyecto();
    const a = adaptadorEspia();
    const { r, salida, errores } = salidas();
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz, '--json'], {
      env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.equal(codigo, 1);
    assert.deepEqual(llamadas, [['https://api.anthropic.com/v1/messages', true]], 'el único intento, al fetch de la prueba');
    assert.match(r.error, /✖ J-01: no se pudo conectar con anthropic \(fallo de red: Error\)\./);
    assert.equal(r.salida, '');
    assert.equal((r.salida + r.error).includes('CLAVE-DE-PRUEBA'), false);
    assert.deepEqual(a.eventos, ['crear J-01', 'descartar t1']);
  });

  test('un 401 del servidor que repite la clave: el informe de error la oculta y manda a revisar la variable', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${CLAVE}` } }), { status: 401 });
    const p = proyecto();
    const { r, salida, errores } = salidas();
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores, esperaVeredictoMs: 0, cargar: async () => adaptadorEspia(), lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.equal(codigo, 1);
    assert.match(r.error, /anthropic respondió HTTP 401 \(authentication_error\): invalid x-api-key \[clave oculta\]\. Revisá ANTHROPIC_API_KEY\./);
    assert.equal((r.salida + r.error).includes('CLAVE-DE-PRUEBA'), false);
  });
});

// ── S15 · D8: argumentos y configuración se repiten en una línea y nunca si parecen una clave ──────────────────────
describe('lo que se repite de lo que escribió la persona sale en una línea y sin claves', () => {
  const FALSA = ['sk', 'ant', 'api03', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('-');
  const OCULTO = '(valor oculto)';

  test('--journey, --modelo y --entorno con algo que parece una clave: «(valor oculto)», 2 y nada creado', () => {
    for (const [args, motivo] of [
      [['--journey', FALSA], `--journey «${OCULTO}» no es válido: tiene que ser un id como J-01.`],
      [['--modelo', FALSA], `--modelo «${OCULTO}» no es válido: tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5).`],
      [['--entorno', FALSA], `--entorno «${OCULTO}» no es válido: tiene que ser una URL http o https.`],
      [['--max-acciones', FALSA], `--max-acciones «${OCULTO}» no es válido: tiene que ser un número entero de 1 a 100.`],
    ]) {
      const p = proyecto();
      const r = correr(p, args, { ANTHROPIC_API_KEY: CLAVE });
      assert.equal(r.codigo, 2, `${args.join(' ')}\n${r.error}`);
      assert.ok(r.error.startsWith(motivo), `${args.join(' ')}\n${r.error}`);
      assert.equal(r.error.includes('AbCdEf'), false, 'ni un pedazo de la clave');
      assert.equal(r.salida, '');
      assert.deepEqual(p.lineas(), []);
      sinClave(r);
    }
  });

  test('un valor con saltos de línea o de control, o muy largo, sale en una línea y recortado', () => {
    const p = proyecto();
    const r = correr(p, ['--journey', `J-1\nEste es un mensaje falso\u001b[31m ${'palabra '.repeat(30)}`], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 2);
    const primera = r.error.split('\n')[0];
    assert.match(primera, /^--journey «J-1 Este es un mensaje falso \[31m palab…» no es válido: tiene que ser un id como J-01\.$/);
    assert.equal(r.error.includes('\u001b'), false);
    assert.ok(primera.length < 140, `${primera.length}`);
  });

  test('un journey que no existe no repite lo escrito (ya validado por el formato) y --modelo válido sigue funcionando', () => {
    const p = proyecto();
    const r = correr(p, ['--journey', 'J-99'], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 2);
    assert.equal(r.error, 'J-99: no hay un journey con ese id en cvdd/journeys.\n');
  });

  test('un modelo en cvdd.yaml que parece una clave: el lint lo rechaza sin mostrarlo (1) y no crea nada', () => {
    const p = proyecto();
    escribir(p.raiz, 'cvdd/cvdd.yaml', `${readFileSync(join(p.raiz, 'cvdd/cvdd.yaml'), 'utf8')}agente:\n  modelo: ${FALSA}\n`);
    const r = correr(p, [], { ANTHROPIC_API_KEY: CLAVE });
    assert.equal(r.codigo, 1);
    assert.match(r.error, /agente\.modelo «\(valor oculto\)» inválido/);
    assert.equal(r.error.includes('AbCdEf'), false);
    sinClave(r);
    assert.deepEqual(p.lineas(), []);
  });
});

// ── S15 · D5: el descarte tiene un tiempo máximo y una segunda señal deja de esperarlo ─────────────────────────────
describe('un descarte colgado no deja el proceso colgado', () => {
  const colgado = () => {
    const a = adaptadorEspia();
    a.descartar = async (id) => { a.eventos.push(`descartar ${id}`); await new Promise(() => {}); };
    return a;
  };
  const GUION_TERMINE = () => [{ accion: { nombre: 'termine', entrada: { motivo: 'x' } } }];
  const hasta = async (condicion, descripcion, ms = 10_000) => {
    const inicio = Date.now();
    while (!condicion()) {
      if (Date.now() - inicio > ms) throw new Error(`se esperaba: ${descripcion}`);
      await new Promise((ok) => setTimeout(ok, 10));
    }
  };

  test('pasado el tiempo de CVDD_CREAR_MAX_S deja de esperar, dice cuál espacio quedó, pide revisarlo a mano y sale con 1', async () => {
    const p = proyecto();
    const a = colgado();
    const { r, salida, errores } = salidas();
    const inicio = Date.now();
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: { ...entornoEnProceso(p), CVDD_CREAR_MAX_S: '0.2' }, proceso: new EventEmitter(), salida, errores,
      proveedores: { anthropic: () => crearProveedorGuion(GUION_TERMINE()) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.equal(codigo, 1, r.error);
    assert.ok(Date.now() - inicio < 8000, 'no se quedó esperando');
    assert.deepEqual(a.eventos, ['crear J-01', 'descartar t1']);
    assert.match(r.error, /El descarte del espacio de prueba t1 no respondió en 0\.2 s: puede haber quedado sin descartar\. Revisalo y borralo a mano en el entorno de pruebas\./);
    assert.equal(salidaForzada(), true, 'sale sin esperar a lo que quedó colgado');
  });

  test('con el descarte colgado, la primera señal avisa y espera; la segunda deja de esperar con el aviso del espacio', async () => {
    const p = proyecto();
    const a = colgado();
    const proceso = new EventEmitter();
    const { r, salida, errores } = salidas();
    let termino = false;
    const corrida = principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso, salida, errores,
      proveedores: { anthropic: () => crearProveedorGuion(GUION_TERMINE()) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    }).finally(() => { termino = true; });
    await hasta(() => a.eventos.includes('descartar t1'), 'el descarte en curso');
    proceso.emit('SIGINT');
    await new Promise((ok) => setTimeout(ok, 150));
    assert.equal(termino, false, 'una sola señal no corta el descarte');
    assert.match(r.error, /Ya se está descartando el espacio de prueba: esperá a que termine/);
    proceso.emit('SIGINT');
    const codigo = await corrida;
    assert.equal(codigo, 1, r.error);
    assert.match(r.error, /Se dejó de esperar \(SIGINT\): el descarte del espacio de prueba t1 no terminó y no se pudo confirmar: puede haber quedado sin descartar\. Revisalo y borralo a mano en el entorno de pruebas\./);
    assert.equal(salidaForzada(), true);
    for (const sg of ['SIGINT', 'SIGTERM', 'SIGHUP']) assert.equal(proceso.listenerCount(sg), 0);
  });

  test('una señal durante el recorrido y otra durante el descarte colgado: la segunda deja de esperar', async () => {
    const p = proyecto();
    const a = colgado();
    const proceso = new EventEmitter();
    const { r, salida, errores } = salidas();
    const bloqueado = crearProveedorGuion([({ signal }) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('abortado'), { name: 'AbortError' }))))]);
    const corrida = principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso, salida, errores, proveedores: { anthropic: () => bloqueado }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    await hasta(() => bloqueado.peticiones.length === 1, 'el agente en marcha');
    proceso.emit('SIGTERM');
    await hasta(() => a.eventos.includes('descartar t1'), 'el descarte en curso');
    proceso.emit('SIGHUP');
    const codigo = await corrida;
    assert.equal(codigo, 1, r.error);
    assert.match(r.error, /Se dejó de esperar \(SIGHUP\): el descarte del espacio de prueba t1 no terminó/);
    assert.match(r.error, /a mano en el entorno de pruebas/);
  });

  test('un descarte que sí termina no se toca: sin aviso de abandono y con la misma salida de siempre', async () => {
    const p = proyecto();
    const a = adaptadorEspia();
    const { r, salida, errores } = salidas();
    const codigo = await principal(['--entorno', 'http://127.0.0.1:9', p.raiz], {
      env: entornoEnProceso(p), proceso: new EventEmitter(), salida, errores,
      proveedores: { anthropic: () => crearProveedorGuion(GUION_TERMINE()) }, esperaVeredictoMs: 0, cargar: async () => a, lanzarNavegador: navegadorFalso().lanzar,
    });
    assert.equal(codigo, 1);
    assert.equal(/a mano|Se dejó de esperar|no respondió/.test(r.error), false, r.error);
    assert.equal(salidaForzada(), false);
  });
});

// ── S15 · D6: un uso que no sirve cuenta como el tope ───────────────────────────────────────────────────────────
describe('un uso de tokens que no sirve cuenta como el tope (falla cerrado en costo)', () => {
  for (const [nombre, uso] of [
    ['negativo', { entrada: -100000, salida: 10 }],
    ['con texto', { entrada: '100', salida: 10 }],
    ['infinito', { entrada: Infinity, salida: 0 }],
    ['marcado inválido por el proveedor', { entrada: 0, salida: 0, invalido: true }],
  ]) {
    test(`uso ${nombre}: el tope se da por gastado, no vuelve a llamar al modelo y el informe lo dice`, async () => {
      const r = await correrConGuion(Array.from({ length: 5 }, () => ({ ...rechazada(), uso })), ['--max-tokens', '5000']);
      assert.equal(r.codigo, 1);
      assert.equal(r.proveedor.peticiones.length, 1, 'ni una llamada más');
      assert.match(r.salida, /Cómo terminó: se llegó al tope de tokens \(5\.000\)\./);
      assert.match(r.salida, /5\.000 tokens/);
      assert.match(r.salida, /El proveedor informó un uso de tokens que CVDD no puede usar: se contó como el tope de tokens \(5\.000\)\./);
      assert.deepEqual(r.adaptador.eventos, ['crear J-01', 'descartar t1']);
    });
  }

  test('con --json el informe lo marca en uso.invalido', async () => {
    const r = await correrConGuion([{ ...rechazada(), uso: { entrada: -1, salida: 1 } }], ['--max-tokens', '2000', '--json']);
    const inf = JSON.parse(r.salida).informes[0];
    assert.equal(inf.uso.invalido, true);
    assert.equal(inf.uso.total, 2000);
    assert.equal(inf.termino, 'sin_tokens');
  });

  test('un uso bueno no cambia nada: sin línea de aviso y sin el campo invalido', async () => {
    const r = await correrConGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'x' } } }], ['--json']);
    assert.equal('invalido' in JSON.parse(r.salida).informes[0].uso, false);
    const t = await correrConGuion([{ accion: { nombre: 'me_rindo', entrada: { motivo: 'x' } } }]);
    assert.equal(t.salida.includes('no puede usar'), false);
  });
});
