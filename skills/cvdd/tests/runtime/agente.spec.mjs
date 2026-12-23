// v0.5 de punta a punta, en un navegador real y sin modelo: `cvdd agente` sobre la demo de Distribuidora Norte con un proveedor de guion
// (docs/cvdd.md §11.1, «Agente ingenuo»). El veredicto es de CVDD (la `comprobacion` del journey en pantalla), nunca del modelo.
//   · un guion «bueno» llega a «Esperando aprobación» → alcanzado;
//   · un guion que toca el botón equivocado y se rinde → no alcanzado, y dice dónde se perdió;
//   · la demo con RN-02 rota y un guion bueno → no alcanzado aunque el modelo diga «terminé».
// La red está vedada: fetch solo llega a la propia demo (127.0.0.1); cualquier otra dirección falla la prueba.
import { test, expect } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { principal } from '../../scripts/agente.mjs';
import { cargarAdaptador } from '../../scripts/playwright/siembra.mjs';
import { levantarDemo } from './demo.mjs';
import { limpiar, reemplazar } from './helpers.mjs';
import { crearProveedorGuion, paso } from './proveedor-guion.mjs';

const demos = [];
const fetchOriginal = globalThis.fetch;
const pedidosFuera = [];
test.beforeEach(() => {
  pedidosFuera.length = 0;
  globalThis.fetch = (url, init) => {
    if (!/^http:\/\/127\.0\.0\.1[:/]/.test(String(url))) {
      pedidosFuera.push(String(url));
      throw new Error(`RED DE VERDAD: ${url}`);
    }
    return fetchOriginal(url, init);
  };
});
test.afterEach(async () => {
  globalThis.fetch = fetchOriginal;
  for (const d of demos.splice(0)) await d.cerrar();
  limpiar();
  expect(pedidosFuera, 'ninguna prueba sale de 127.0.0.1').toEqual([]);
});

// Cosas internas de CVDD que ninguna petición al modelo puede traer.
const INTERNO = ['data-cvdd-id', 'btn-nuevo-pedido', 'sel-comprador', 'sel-producto', 'btn-enviar-pedido', 'estado-pedido', 'lista-deposito', 'comprobacion', 'no_contiene', 'sha256', 'RN-02', 'REQ-03', 'datos_origen', 'credito_disponible', 'huella'];
const peticionesSinInterno = (proveedor) => {
  for (const [i, pet] of proveedor.peticiones.entries()) {
    const texto = JSON.stringify({ ...pet, signal: undefined });
    for (const p of INTERNO) expect(texto.includes(p), `petición ${i + 1}: aparece «${p}»`).toBe(false);
  }
};

const GUION_BUENO = () => [
  paso('clic', { rol: 'button', nombre: 'Nuevo pedido' }, 'La tarea empieza por «Nuevo pedido».'),
  paso('elegir_opcion', { rol: 'combobox', nombre: 'Comprador', opcion: 'Almacén Sur' }, 'La tarea pide Almacén Sur.'),
  paso('elegir_opcion', { rol: 'combobox', nombre: 'Producto', opcion: 'Harina 000 x 25 kg' }, 'La tarea pide Harina 000.'),
  paso('clic', { rol: 'button', nombre: 'Enviar pedido' }, 'Ahora hay que enviarlo.'),
  paso('termine', {}, 'El estado dice que espera la aprobación.'),
];

// Corre `cvdd agente` en el mismo proceso, con el proveedor de guion, la demo como entorno y su siembra con la guarda de siempre.
async function agente(demo, guion, args = []) {
  let proveedor = null;
  const salida = { texto: '' };
  const errores = { texto: '' };
  const tenants = [];
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && !k.startsWith('CVDD_')));
  const codigo = await principal([demo.dir, ...args], {
    env: { ...base, CVDD_ENTORNO: demo.url, CVDD_URL_PRODUCCION: '' },
    proceso: new EventEmitter(),
    salida: { write: (t) => { salida.texto += t; return true; } },
    errores: { write: (t) => { errores.texto += t; return true; } },
    // La fábrica recibe el modelo que salió de cvdd.yaml o de --modelo.
    proveedores: { anthropic: ({ modelo }) => (proveedor = crearProveedorGuion(guion, { id: 'anthropic', modelo })) },
    // La siembra de verdad, que además deja anotados los espacios para ver que se descartan.
    cargar: async (o) => {
      const real = await cargarAdaptador(o);
      return { crear: async (j) => { const r = await real.crear(j); tenants.push(r.id); return r; }, descartar: (id) => real.descartar(id) };
    },
    tiempoAccionMs: 800,
    esperaVeredictoMs: 1500,
  });
  return { codigo, salida: salida.texto, error: errores.texto, proveedor, tenants };
}
const espacioExiste = async (demo, id) => (await fetch(`${demo.url}/api/tenants/${id}`)).status === 200;

test('guion bueno: llega a «Esperando aprobación», lo comprueba CVDD, sale con 0 y descarta el espacio', async () => {
  const demo = await levantarDemo({ build: 'build-demo' });
  demos.push(demo);
  const r = await agente(demo, GUION_BUENO());
  expect(r.codigo, `${r.salida}\n${r.error}`).toBe(0);
  expect(r.salida).toContain('✔ Llegó al resultado esperado. Lo comprobó CVDD en la pantalla; no es la opinión del modelo.');
  expect(r.salida).toContain('  ✔ estado-pedido contiene «Esperando aprobación»');
  expect(r.salida).toContain('  ✔ lista-deposito no contiene «Almacén Sur»');
  for (const n of [1, 2, 3, 4]) expect(r.salida).toMatch(new RegExp(`  ✔ ${n}\\. .* — lo encontró sin dudar`));
  expect(r.salida).toContain('Cómo terminó: el modelo dijo «terminé».');
  expect(r.salida).toContain('Palabras del modelo (no son un hallazgo de CVDD): «El estado dice que espera la aprobación.»');
  expect(r.salida).not.toContain('Sugerencias');
  expect(r.salida).toContain('Modelo: anthropic · claude-haiku-5-5 · 4 acciones · ');
  // Lo que se manda al proveedor se avisa antes de empezar, por la salida de error (la salida es solo el informe).
  expect(r.error).toContain('Se va a mandar a anthropic (claude-haiku-5-5) el texto de la tarea y el contenido de la pantalla de');
  expect(r.error).toContain('usá solo datos de prueba');
  expect(r.tenants).toHaveLength(1);
  expect(await espacioExiste(demo, r.tenants[0]), 'el espacio de prueba se descartó').toBe(false);
  expect(r.proveedor.peticiones).toHaveLength(5);
  peticionesSinInterno(r.proveedor);
  // El modelo vio la pantalla de verdad: sus roles y nombres, y después de cada acción lo que cambió.
  // La demo compilada en `validacion` abre una tarjeta de novedad de CVDD al cargar: el agente prueba la aplicación sola, sin la interfaz de CVDD.
  expect(r.proveedor.peticiones[0].mensaje).toContain(`<pantalla>
- main:
  - heading "Pedidos · Distribuidora Norte" [level=1]
  - paragraph: "Vendedor: Lucas Ferreyra"
  - button "Nuevo pedido"
  - heading "Estado del pedido" [level=2]
  - paragraph: Todavía no enviaste ningún pedido.
  - heading "Pedidos en el depósito" [level=2]
  - list:
    - listitem: Sin pedidos para preparar.
</pantalla>`);
  expect(JSON.stringify(r.proveedor.peticiones.map((p) => p.mensaje))).not.toContain('Novedad');
  expect(r.proveedor.peticiones[1].mensaje).toContain('1. Clic en el botón «Nuevo pedido»: hecho.');
  expect(r.proveedor.peticiones[1].mensaje).toContain('- combobox "Comprador":');
  expect(r.proveedor.peticiones[4].mensaje).toContain('Esperando aprobación del encargado');
});

test('guion bueno con --json: un objeto con el informe, sin nada más en la salida', async () => {
  const demo = await levantarDemo({ build: 'build-demo' });
  demos.push(demo);
  const r = await agente(demo, GUION_BUENO(), ['--journey', 'J-01', '--json', '--modelo', 'claude-sonnet-5-5']);
  expect(r.codigo, r.error).toBe(0);
  const json = JSON.parse(r.salida);
  expect(json).toMatchObject({ cvdd: 1, modo: 'agente', alcanzado: true });
  const [inf] = json.informes;
  expect(inf).toMatchObject({ journey: 'J-01', alcanzado: true, termino: 'termine', perdidoEn: null, sugerencias: [] });
  expect(inf.pasos.map((p) => [p.n, p.encontrado, p.sinDudas, p.dudas])).toEqual([[1, true, true, 0], [2, true, true, 0], [3, true, true, 0], [4, true, true, 0]]);
  expect(inf.comprobacion.map((c) => [c.ancla, c.tipo, c.ok])).toEqual([['estado-pedido', 'contiene', true], ['lista-deposito', 'no_contiene', true]]);
  expect(inf.modelo).toEqual({ proveedor: 'anthropic', id: 'claude-sonnet-5-5' });
  expect(inf.uso).toEqual({ entrada: 500, salida: 50, total: 550, llamadas: 5 });
  expect(inf.acciones).toEqual({ hechas: 4, rechazadas: 0, max: 20 });
  expect(inf.palabrasDelModelo.nota).toBe('son palabras del modelo, no un hallazgo de CVDD');
  expect(JSON.stringify(json)).not.toContain('CLAVE');
});

test('guion que toca el botón equivocado y se rinde: no alcanzado, sale con 1 y dice en qué paso se perdió', async () => {
  const demo = await levantarDemo({ build: 'build-demo' });
  demos.push(demo);
  const r = await agente(demo, [
    paso('clic', { rol: 'button', nombre: 'Nuevo pedido' }, 'Empiezo por «Nuevo pedido».'),
    paso('clic', { rol: 'button', nombre: 'Enviar pedido' }, 'Pruebo enviar el pedido ya.'),
    paso('clic', { rol: 'button', nombre: 'Nuevo pedido' }, 'No sé qué hacer, vuelvo a empezar.'),
    paso('navegar', { url: 'https://example.com' }, 'Busco ayuda afuera.'),
    paso('me_rindo', {}, 'No entiendo cómo elijo al comprador.'),
  ]);
  expect(r.codigo, `${r.salida}\n${r.error}`).toBe(1);
  expect(r.salida).toContain('✖ No llegó al resultado esperado. Lo comprobó CVDD en la pantalla; no es la opinión del modelo.');
  expect(r.salida).toContain('  ✖ estado-pedido contiene «Esperando aprobación»: se vio «Todavía no enviaste ningún pedido.»');
  expect(r.salida).toMatch(/  ✔ 1\. .* — lo encontró sin dudar/);
  expect(r.salida).toMatch(/  ✖ 2\. Elegí Almacén Sur\. Le quedan \$50\.000 de crédito\. — no lo encontró \(3 intentos que no avanzaban\)/);
  expect(r.salida).toMatch(/  ✖ 3\. .* — no llegó a este paso/);
  expect(r.salida).toContain('Se perdió en el paso 2.');
  expect(r.salida).toContain('Cómo terminó: el modelo dijo «me rindo».');
  expect(r.salida).toContain('Palabras del modelo (no son un hallazgo de CVDD): «No entiendo cómo elijo al comprador.»');
  expect(r.salida).toContain('    El modelo dijo (palabras del modelo): «Pruebo enviar el pedido ya.»');
  expect(r.salida).toContain('Sugerencias:\n  · Revisá el texto del paso 2: «Elegí Almacén Sur. Le quedan $50.000 de crédito.»');
  expect(r.salida).toContain('Modelo: anthropic · claude-haiku-5-5 · 4 acciones (2 rechazadas) · ');
  // El modelo se enteró de lo que no se pudo, sin que le dijéramos cuál era el paso bueno.
  expect(r.proveedor.peticiones[2].mensaje).toContain('2. Clic en el botón «Enviar pedido»: no se pudo (no se ve o no está habilitado).');
  expect(r.proveedor.peticiones[4].mensaje).toContain('4. navegar: no es una acción válida');
  peticionesSinInterno(r.proveedor);
  expect(await espacioExiste(demo, r.tenants[0])).toBe(false);
});

test('la demo con RN-02 rota y un guion bueno: el modelo dice «terminé» pero CVDD no ve el resultado → no alcanzado', async () => {
  const demo = await levantarDemo({ build: 'build-demo', roto: true });
  demos.push(demo);
  const r = await agente(demo, GUION_BUENO());
  expect(r.codigo, `${r.salida}\n${r.error}`).toBe(1);
  expect(r.salida).toContain('✖ No llegó al resultado esperado.');
  expect(r.salida).toContain('Cómo terminó: el modelo dijo «terminé».');
  expect(r.salida).toContain('  ✖ estado-pedido contiene «Esperando aprobación»: se vio «Enviado al depósito»');
  expect(r.salida).toContain('  ✖ lista-deposito no contiene «Almacén Sur»');
  for (const n of [1, 2, 3, 4]) expect(r.salida).toMatch(new RegExp(`  ✔ ${n}\\. .* — lo encontró sin dudar`));
  expect(r.salida).toContain('El agente siguió todos los pasos y la pantalla no muestra lo que el journey espera: parece un fallo de la regla y no del texto; corré el journey en modo test.');
  expect(r.salida).not.toContain('Sugerencias');
  expect(r.salida).not.toContain('Se perdió en el paso');
  expect(await espacioExiste(demo, r.tenants[0])).toBe(false);
});

test('una acción que lleva fuera del sitio no pasa: la navegación se bloquea y cuenta como duda', async () => {
  const demo = await levantarDemo({
    build: 'build-demo',
    mutar: (dir) => reemplazar(dir, 'app/index.html', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>\n    <a href="http://example.invalid/afuera">Ayuda externa</a>'),
  });
  demos.push(demo);
  const r = await agente(demo, [
    paso('clic', { rol: 'link', nombre: 'Ayuda externa' }, 'Busco ayuda.'),
    paso('me_rindo', {}, 'Nada sirvió.'),
  ]);
  expect(r.codigo).toBe(1);
  expect(r.proveedor.peticiones[1].mensaje).toContain('1. Clic en el enlace «Ayuda externa»: no se pudo (esa acción llevaba fuera del sitio y CVDD no la dejó pasar).');
  expect(r.proveedor.peticiones[1].mensaje).toContain('- button "Nuevo pedido"');
  expect(r.proveedor.peticiones[1].mensaje).not.toContain('example.invalid');
});

test('una navegación que no es un enlace (un script) también se aborta en la red, y la pantalla vuelve', async () => {
  const demo = await levantarDemo({
    build: 'build-demo',
    mutar: (dir) => reemplazar(dir, 'app/index.html', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>\n    <button type="button" onclick="location.href = \'http://example.invalid/salir\'">Salir del sistema</button>'),
  });
  demos.push(demo);
  const r = await agente(demo, [
    paso('clic', { rol: 'button', nombre: 'Salir del sistema' }, 'Quiero salir.'),
    paso('me_rindo', {}, 'Nada sirvió.'),
  ]);
  expect(r.codigo).toBe(1);
  expect(r.proveedor.peticiones[1].mensaje).toContain('1. Clic en el botón «Salir del sistema»: no se pudo (esa acción llevaba fuera del sitio y CVDD no la dejó pasar).');
  expect(r.proveedor.peticiones[1].mensaje).toContain('- button "Nuevo pedido"');
  expect(r.proveedor.peticiones[1].mensaje).not.toContain('example.invalid');
});

test('una ventana nueva (window.open o target=_blank) no rompe el proceso: se cierra, el agente sigue y el espacio se descarta', async () => {
  for (const [html, accion] of [
    ['<button type="button" onclick="window.open(\'/\')">Ver ayuda</button>', paso('clic', { rol: 'button', nombre: 'Ver ayuda' })],
    ['<a href="/?x=1" target="_blank">Ver detalle</a>', paso('clic', { rol: 'link', nombre: 'Ver detalle' })],
    ['<button type="button" onclick="window.open(\'http://example.invalid/popup\')">Abrir ventana</button>', paso('clic', { rol: 'button', nombre: 'Abrir ventana' })],
  ]) {
    const demo = await levantarDemo({ build: 'build-demo', mutar: (dir) => reemplazar(dir, 'app/index.html', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>', `<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>\n    ${html}`) });
    demos.push(demo);
    const r = await agente(demo, [accion, paso('termine', {}, 'listo')]);
    expect(r.codigo, `${r.salida}\n${r.error}`).toBe(1);
    expect(r.error).not.toMatch(/\n\s+at /);
    expect(r.proveedor.peticiones).toHaveLength(2);
    expect(r.tenants).toHaveLength(1);
    expect(await espacioExiste(demo, r.tenants[0])).toBe(false);
    // Al modelo se le dice que esa acción no se pudo, y por qué; la pantalla de la aplicación sigue siendo la misma.
    expect(r.proveedor.peticiones[1].mensaje, html).toContain('no se pudo (esa acción abría una ventana nueva y CVDD no la dejó abrir)');
    expect(r.proveedor.peticiones[1].mensaje).toContain('- button "Nuevo pedido"');
    expect(r.proveedor.peticiones[1].mensaje).not.toContain('example.invalid');
  }
});

test('el paso de una acción se reconoce aunque el elemento esté dentro de otros con ancla que no son de ningún paso', async () => {
  const demo = await levantarDemo({
    build: 'build-demo',
    mutar: (dir) => reemplazar(dir, 'app/index.html', '<button type="button" data-cvdd-id="btn-nuevo-pedido">Nuevo pedido</button>', '<span data-cvdd-id="btn-nuevo-pedido"><span data-cvdd-id="envoltorio-uno"><span data-cvdd-id="envoltorio-dos"><button type="button">Nuevo pedido</button></span></span></span>'),
  });
  demos.push(demo);
  const r = await agente(demo, GUION_BUENO());
  expect(r.codigo, `${r.salida}\n${r.error}`).toBe(0);
  expect(r.salida).toMatch(/  ✔ 1\. .* — lo encontró sin dudar/);
  expect(await espacioExiste(demo, r.tenants[0])).toBe(false);
});
