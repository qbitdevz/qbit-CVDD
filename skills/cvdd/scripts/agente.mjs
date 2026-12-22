// `cvdd agente` — el agente ingenuo (docs/cvdd.md §11.1, §12 v0.5): un modelo con navegador intenta la misión leyendo solo el texto simple del
// journey (`titulo`, cada `dice`, `espera`) y lo que se ve en la pantalla, para detectar textos o pantallas confusas antes del cliente.
//   cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]
// Códigos de salida: 0 el agente llegó al resultado esperado (lo comprobó CVDD en pantalla); 1 no llegó, el modelo se negó, el proveedor falló,
// el proyecto tiene errores de lint o algo se rompió; 2 uso incorrecto o algo que impide correr (CI, falta la clave, producción, falta
// entorno o siembra). Sin dependencias: el proveedor habla por `fetch` y el navegador es el Playwright del proyecto.
//
// · Solo a mano: con la variable CI definida no corre (cuesta plata y manda el contenido de la pantalla a un proveedor externo).
// · Nunca contra producción: la misma guarda que la siembra y las misiones (§7.2); el navegador tampoco sale del origen del espacio de prueba.
// · Un espacio efímero por journey, con el adaptador de siembra del proyecto y su guarda, que SIEMPRE se descarta: al terminar, si algo falla y con
//   SIGINT, SIGTERM o SIGHUP en cualquier momento (misma política que `mision.mjs sesion`: SIGTERM y SIGHUP abandonan al instante la creación en
//   curso; SIGINT la espera una vez y una segunda señal abandona; cada creación tiene un tiempo máximo, CVDD_CREAR_MAX_S, 120 s).
// · El veredicto es de CVDD: la `comprobacion` del journey sobre la pantalla, nunca la opinión del modelo (agente/comprobar.mjs).
// · La clave de la API sale solo de ANTHROPIC_API_KEY del entorno (agente/proveedores.mjs); nunca se muestra ni se escribe.
// El informe va por la salida estándar (texto, o JSON con `--json`); los avisos, por la de error.
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comprobarEnPantalla, pasosVisibles } from './agente/comprobar.mjs';
import { ejecutarAccion, validarAccion } from './agente/acciones.mjs';
import { armarInforme, formatearInformes } from './agente/informe.mjs';
import { construirPrompt, HERRAMIENTAS, textosParaElAgente } from './agente/prompt.mjs';
import { ClaveFaltante, ErrorProveedor, PROVEEDORES } from './agente/proveedores.mjs';
import { crearSeguimiento } from './agente/seguimiento.mjs';
import { miles, unaLinea, valorSeguro } from './agente/texto.mjs';
import { cargarConfig, cargarJourneys, esIdModelo, MENSAJE_ID_MODELO, RE_ID_JOURNEY } from './lib/journey.mjs';
import { lintProyecto } from './lib/lint.mjs';
import { maxSegundosCrear } from './mision.mjs';
import { urlDeNavegacion } from './playwright/ejecutar.mjs';
import { cargarAdaptador, ProduccionError, verificarNoProduccion } from './playwright/siembra.mjs';
import { accesoAbsoluto } from './playwright/traducir.mjs';

export const MAX_ACCIONES_PREDETERMINADO = 20;
export const MAX_ACCIONES_TOPE = 100;
export const MAX_TOKENS_PREDETERMINADO = 80_000;
const MAX_TOKENS_MINIMO = 1000;
const MAX_TOKENS_TOPE = 1_000_000;
const MAX_TOKENS_SALIDA = 300;
const SENALES = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export const USO = `Uso:
  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]
  Un modelo con navegador intenta cada misión leyendo solo el texto del journey y la pantalla; CVDD comprueba el resultado.
  Solo a mano: con la variable CI definida no corre. La clave va en ANTHROPIC_API_KEY (del entorno, nunca de un archivo).
  --journey J-NN     qué journey probar (se puede repetir); sin ella, los que tienen el modo «mision»
  --modelo ID        el modelo (por defecto el de «agente» en cvdd.yaml, claude-haiku-5-5)
  --max-acciones N   tope de acciones por journey, de 1 a 100 (20 si no se dice)
  --max-tokens N     tope de tokens por journey, de 1000 a 1000000 (80000 si no se dice)
  --entorno URL      dónde correr (por defecto CVDD_ENTORNO o «entorno_mision» de cvdd.yaml); nunca producción
  --json             el informe como JSON
  Sale con 0 si el agente llegó al resultado esperado, 1 si no llegó (o el modelo se negó o algo falló) y 2 si no se pudo correr.
`;

const MENSAJE_CI = 'cvdd agente es solo a mano: con la variable CI definida no corre. Llama a un modelo de pago y manda el contenido de la pantalla a un proveedor externo; correlo desde tu terminal, antes de ofrecer misiones, y no en un job de CI.';

// CI definida (cualquier valor menos vacío, «0» y «false»: así dicen que no es CI).
export const enCI = (env) => {
  const v = typeof env?.CI === 'string' ? env.CI.trim().toLowerCase() : '';
  return v !== '' && v !== '0' && v !== 'false';
};

let forzarSalida = false;
// ¿hay que salir sin esperar a nada más? (una creación abandonada puede dejar un socket abierto)
export const salidaForzada = () => forzarSalida;

// ── Argumentos ───────────────────────────────────────────────────────────────────────────────────────────
// → { opciones: { ids, modelo, maxAcciones, maxTokens, entorno, json, ayuda }, carpeta } o { error } (uso incorrecto).
// `clave`: la de la API (solo para no repetirla en un mensaje si alguien la escribió donde no iba).
export function leerArgumentos(args, { clave } = {}) {
  const o = { ids: [], modelo: undefined, maxAcciones: MAX_ACCIONES_PREDETERMINADO, maxTokens: MAX_TOKENS_PREDETERMINADO, entorno: undefined, json: false, ayuda: false };
  const posicionales = [];
  const eco = (valor, max) => valorSeguro(valor, max, { secreto: clave });
  const entero = (valor, min, max) => (/^\d{1,9}$/.test(valor) && Number(valor) >= min && Number(valor) <= max ? Number(valor) : null);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h' || a === '--help') o.ayuda = true;
    else if (a === '--json') o.json = true;
    else if (a.startsWith('--')) {
      if (!['--journey', '--modelo', '--max-acciones', '--max-tokens', '--entorno'].includes(a)) return { error: '' };
      const valor = args[++i];
      if (valor === undefined || valor.startsWith('--')) return { error: '' };
      if (a === '--journey') {
        if (!RE_ID_JOURNEY.test(valor)) return { error: `--journey «${eco(valor, 40)}» no es válido: tiene que ser un id como J-01.` };
        if (!o.ids.includes(valor)) o.ids.push(valor);
      } else if (a === '--modelo') {
        if (!esIdModelo(valor) || eco(valor, 60) !== unaLinea(valor, 60)) return { error: `--modelo «${eco(valor, 60)}» no es válido: ${MENSAJE_ID_MODELO}.` };
        o.modelo = valor;
      } else if (a === '--max-acciones') {
        const n = entero(valor, 1, MAX_ACCIONES_TOPE);
        if (n === null) return { error: `--max-acciones «${eco(valor, 40)}» no es válido: tiene que ser un número entero de 1 a ${MAX_ACCIONES_TOPE}.` };
        o.maxAcciones = n;
      } else if (a === '--max-tokens') {
        const n = entero(valor, MAX_TOKENS_MINIMO, MAX_TOKENS_TOPE);
        if (n === null) return { error: `--max-tokens «${eco(valor, 40)}» no es válido: tiene que ser un número entero de ${MAX_TOKENS_MINIMO} a ${MAX_TOKENS_TOPE}.` };
        o.maxTokens = n;
      } else {
        let u = null;
        try {
          u = new URL(valor);
        } catch {
          u = null;
        }
        if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return { error: `--entorno «${eco(valor, 80)}» no es válido: tiene que ser una URL http o https.` };
        o.entorno = valor;
      }
    } else if (a.startsWith('-')) return { error: '' };
    else posicionales.push(a);
  }
  if (posicionales.length > 1) return { error: '' };
  return { opciones: o, carpeta: posicionales[0] };
}

// ── El navegador ─────────────────────────────────────────────────────────────────────────────────────────
// Se corre en la página (como script de inicio). Un clic en un enlace que lleva a otro origen no navega —así la pantalla queda como estaba— y se
// avisa a CVDD: es la primera defensa; la segunda es abortar la navegación en la red (`route`), que cubre lo que no es un clic en un enlace.
function guardiaDePagina(origen) {
  // La interfaz de CVDD (tarjetas de novedad, menús y paneles: `data-cvdd-ui`) no es de la aplicación: el agente prueba la aplicación sola, sin
  // lo que CVDD le suma encima, y una tarjeta no puede tapar ni cambiar lo que ve.
  const quitar = () => document.querySelectorAll('[data-cvdd-ui]').forEach((n) => n.remove());
  new MutationObserver(quitar).observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', quitar);
  document.addEventListener('click', (ev) => {
    const a = ev.target instanceof Element ? ev.target.closest('a[href]') : null;
    if (!a) return;
    let fuera = true;
    try {
      fuera = new URL(a.href, location.href).origin !== origen;
    } catch {
      fuera = true;
    }
    if (!fuera) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    window.__cvddBloqueo(a.href);
  }, true);
}

// `abrir(url)` → { page, bloqueadas, ventanas, cerrar }: una página nueva y aislada que no sale del origen de `url` (una navegación a otro sitio se aborta y
// queda en `bloqueadas`). Las ventanas nuevas (`window.open`, `target=_blank`) se cierran y quedan en `ventanas`: la primera navegación de una ventana
// nueva ni siquiera tiene un frame todavía, así que se aborta sin más. Lo que pase en la red nunca rompe el proceso: el manejador de la ruta atiende
// sus propios errores (la página o la ventana pudo cerrarse en el medio). `cerrar()` cierra el contexto; el navegador, el `cerrar()` de quien lo lanzó.
// `playwright` es para las pruebas: el módulo de Playwright que se usa en vez del del proyecto.
export async function lanzarChromium({ playwright } = {}) {
  let pw = playwright;
  if (!pw) {
    try {
      pw = await import('@playwright/test');
    } catch {
      throw new Error('hace falta @playwright/test (npm i -D @playwright/test && npx playwright install chromium): el agente maneja un navegador.');
    }
  }
  // Las señales las atiende `principal` (descarta el espacio de prueba antes de salir): Playwright no puede salir por su cuenta.
  const navegador = await (pw.chromium ?? pw.default?.chromium).launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  return {
    async abrir(url) {
      const origen = new URL(url).origin;
      const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', acceptDownloads: false });
      try {
        const bloqueadas = [];
        const ventanas = [];
        await contexto.route('**/*', async (route) => {
          try {
            const pedido = route.request();
            if (pedido.isNavigationRequest()) {
              let principal = false;
              try {
                principal = pedido.frame().parentFrame() === null;
              } catch {
                // La primera navegación de una ventana nueva: todavía no hay frame. La ventana se cierra, no hace falta que cargue nada.
                await route.abort('blockedbyclient');
                return;
              }
              if (principal) {
                let mismo = false;
                try {
                  mismo = new URL(pedido.url()).origin === origen;
                } catch {
                  mismo = false;
                }
                if (!mismo) {
                  bloqueadas.push(pedido.url());
                  await route.abort('blockedbyclient');
                  return;
                }
              }
            }
            await route.continue();
          } catch {
            // La página se cerró mientras se decidía qué hacer con el pedido: no hay nada más que hacer.
          }
        });
        await contexto.exposeFunction('__cvddBloqueo', (destino) => { bloqueadas.push(String(destino)); });
        await contexto.addInitScript(guardiaDePagina, origen);
        const page = await contexto.newPage();
        contexto.on('page', (otra) => {
          if (otra === page) return;
          ventanas.push(otra);
          Promise.resolve().then(() => otra.close()).catch(() => {});
        });
        await page.goto(url, { waitUntil: 'load', timeout: 20_000 });
        return { page, bloqueadas, ventanas, cerrar: () => contexto.close().catch(() => {}) };
      } catch (e) {
        await Promise.resolve(contexto.close()).catch(() => {});
        throw e;
      }
    },
    cerrar: () => navegador.close().catch(() => {}),
  };
}

// ── Un journey ───────────────────────────────────────────────────────────────────────────────────────────
class Interrumpido extends Error {}
// Un error cualquiera, en una línea y sin los colores ni el «Call log» de Playwright (que puede traer selectores).
const textoDeError = (e, max = 300) => unaLinea(String(e?.message ?? e).split('\n')[0].replace(/\u001b\[[0-9;]*m/g, ''), max);
const ABANDONADA = Symbol('abandonada');
const AGOTADA = Symbol('agotada');
// La promesa de una creación, ABANDONADA si se aborta `abandonar` antes de que vuelva, o AGOTADA si pasan `maxMs` sin que vuelva.
function hastaAbandono(promesa, abandonar, maxMs) {
  const p = Promise.resolve(promesa);
  p.catch(() => {});
  if (abandonar?.aborted) return Promise.resolve(ABANDONADA);
  return new Promise((ok, no) => {
    // Al abandonar o agotarse se apaga el reloj: lo que se dejó colgado no tiene por qué mantener vivo al proceso.
    const abandono = () => { clearTimeout(reloj); ok(ABANDONADA); };
    abandonar?.addEventListener('abort', abandono, { once: true });
    const reloj = setTimeout(() => ok(AGOTADA), maxMs);
    p.then(ok, no).finally(() => {
      clearTimeout(reloj);
      abandonar?.removeEventListener('abort', abandono);
    });
  });
}

// Los tokens que dice haber gastado una respuesta: números finitos y no negativos (lo que falta cuenta 0). Cualquier otra cosa: `invalido`.
function usoDeLaRespuesta(uso) {
  if (uso === undefined || uso === null) return { entrada: 0, salida: 0, invalido: false };
  if (typeof uso !== 'object' || uso.invalido === true) return { entrada: 0, salida: 0, invalido: true };
  const numero = (v) => (v === undefined || v === null ? 0 : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : NaN);
  const entrada = numero(uso.entrada);
  const salida = numero(uso.salida);
  if (!Number.isFinite(entrada + salida)) return { entrada: 0, salida: 0, invalido: true };
  return { entrada, salida, invalido: false };
}

// El recorrido del agente sobre una página ya abierta. → { informe }. Lanza Interrumpido si se abortó (sin veredicto).
async function recorrer({ page, bloqueadas, ventanas, journey, proveedor, limites, signal, tiempoAccionMs, esperaVeredictoMs, entorno }) {
  const textos = textosParaElAgente(journey);
  const anclas = journey.pasos.map((p) => p.ancla);
  const seguimiento = crearSeguimiento(journey.pasos);
  const historial = [];
  const uso = { entrada: 0, salida: 0, llamadas: 0, invalido: false };
  let hechas = 0;
  let rechazadas = 0;
  let sinHerramienta = 0;
  let termino = null;
  let razon = '';
  const asentar = () => page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
  await asentar();

  for (;;) {
    if (signal.aborted) throw new Interrumpido();
    if (hechas >= limites.maxAcciones) { termino = 'sin_acciones'; break; }
    const gastados = uso.entrada + uso.salida;
    if (gastados >= limites.maxTokens) { termino = 'sin_tokens'; break; }
    const vista = await page.locator('body').ariaSnapshot({ timeout: 5000 });
    const { sistema, mensaje } = construirPrompt({ journey, vista, historial, restantes: limites.maxAcciones - hechas });
    const r = await proveedor.decidir({ sistema, mensaje, herramientas: HERRAMIENTAS, maxTokensSalida: Math.min(MAX_TOKENS_SALIDA, limites.maxTokens - gastados), signal });
    if (signal.aborted) throw new Interrumpido();
    // Un uso que no sirve (negativo, texto, infinito) se cuenta como el tope: ninguna respuesta puede devolver tokens ni dejar de gastarlos.
    const gasto = usoDeLaRespuesta(r.uso);
    if (gasto.invalido) {
      uso.invalido = true;
      uso.entrada += limites.maxTokens;
    } else {
      uso.entrada += gasto.entrada;
      uso.salida += gasto.salida;
    }
    uso.llamadas++;
    if (r.rechazo) { termino = 'rechazo'; razon = r.texto; break; }
    if (!r.accion) {
      hechas++;
      rechazadas++;
      sinHerramienta++;
      razon = r.texto;
      seguimiento.registrar({ tipo: 'clic', rechazada: 'sin herramienta', motivoModelo: r.texto });
      historial.push({ descripcion: '(no usaste ninguna herramienta)', resultado: 'no es una acción válida' });
      if (sinHerramienta >= 3) { termino = 'sin_accion'; break; }
      continue;
    }
    sinHerramienta = 0;
    const v = validarAccion(r.accion, { textos });
    if (v.ok && (v.tipo === 'me_rindo' || v.tipo === 'termine')) { termino = v.tipo; razon = v.motivoModelo; break; }
    hechas++;
    if (!v.ok) {
      rechazadas++;
      seguimiento.registrar({ tipo: 'clic', rechazada: v.resultado, motivoModelo: unaLinea(r.accion?.entrada?.motivo) });
      historial.push({ descripcion: v.descripcion, resultado: v.resultado });
      continue;
    }
    const res = await ejecutarAccion(page, v, { anclas, bloqueadas, ventanas, tiempoMs: tiempoAccionMs, asentar });
    if (!res.ok) rechazadas++;
    seguimiento.registrar({ tipo: v.tipo, ancla: res.ancla, valor: res.valor, rechazada: res.ok ? null : res.resultado, motivoModelo: v.motivoModelo });
    historial.push({ descripcion: v.descripcion, resultado: res.resultado });
  }

  if (signal.aborted) throw new Interrumpido();
  await asentar();
  const comprobacion = await comprobarEnPantalla(page, journey.comprobacion, { esperaMs: esperaVeredictoMs });
  const visibles = await pasosVisibles(page, journey.pasos);
  if (signal.aborted) throw new Interrumpido();
  return armarInforme({
    journey, entorno, modelo: { proveedor: proveedor.id, id: proveedor.modelo }, uso, limites,
    seguimiento: seguimiento.resumen({ visibles }), comprobacion, termino, razon, acciones: { hechas, rechazadas },
  });
}

// Un espacio de prueba, el recorrido y el descarte. Nunca lanza por lo que pasó en el recorrido:
//   → { informe } | { interrumpido: true, creado } | { error: mensaje } | { abandonado: { journey, agotado } },
//   más `descarte: { n, error, abandonado? }` (cuántos espacios se descartaron y por qué no se pudo, si no se pudo; `abandonado: { id, agotado }` si se dejó
//   de esperar a un descarte que no volvía: `agotado` son los segundos del tiempo máximo si se acabó, o null si lo abandonó `abandonarDescarte`).
// `alCrearse` y `alDescartar` avisan en qué fase está (para las señales). El descarte tiene el mismo tiempo máximo que la creación (`maxCrearS`).
export async function correrJourney({ journey, adaptador, navegador, proveedor, destino, produccion, env, limites, signal, abandonar, abandonarDescarte, maxCrearS, tiempoAccionMs, esperaVeredictoMs, alCrearse, alDescartar }) {
  const pendiente = Promise.resolve().then(() => adaptador.crear(journey));
  const espacio = await hastaAbandono(pendiente, abandonar, Math.round(maxCrearS * 1000)).catch((e) => ({ falloCrear: e }));
  if (espacio === ABANDONADA || espacio === AGOTADA) {
    // Un `crear` colgado no se puede cancelar: si vuelve tarde, se lo descarta si todavía hay quien lo haga.
    pendiente.then((tarde) => (tarde?.id === undefined ? undefined : adaptador.descartar(tarde.id)), () => {}).catch(() => {});
    return { abandonado: { journey: journey.id, agotado: espacio === AGOTADA ? maxCrearS : null }, descarte: { n: 0, error: null } };
  }
  if (espacio?.falloCrear) return { error: `no se pudo crear el espacio de prueba de ${journey.id}: ${textoDeError(espacio.falloCrear, 200)}`, descarte: { n: 0, error: null } };

  let resultado;
  let sesion = null;
  let corrio = false;
  const alAbortar = () => { sesion?.cerrar(); };
  signal.addEventListener('abort', alAbortar, { once: true });
  try {
    accesoAbsoluto(espacio.acceso);
    verificarNoProduccion(espacio.acceso, { produccion, env });
    const url = urlDeNavegacion({ ruta: journey.ruta, acceso: espacio.acceso, base: destino, produccion, env });
    alCrearse?.();
    if (signal.aborted) throw new Interrumpido();
    sesion = await navegador.abrir(url);
    if (signal.aborted) throw new Interrumpido();
    corrio = true;
    const informe = await recorrer({ page: sesion.page, bloqueadas: sesion.bloqueadas ?? [], ventanas: sesion.ventanas ?? [], journey, proveedor, limites, signal, tiempoAccionMs, esperaVeredictoMs, entorno: new URL(destino).origin });
    resultado = { informe };
  } catch (e) {
    if (signal.aborted) resultado = { interrumpido: true, antesDeCorrer: !corrio };
    else resultado = { error: `${journey.id}: ${e instanceof ErrorProveedor || e instanceof ProduccionError ? e.message : textoDeError(e)}` };
  } finally {
    signal.removeEventListener('abort', alAbortar);
    await sesion?.cerrar();
  }
  alDescartar?.();
  let descarte = { n: 0, error: null };
  const descartando = Promise.resolve().then(() => adaptador.descartar(espacio.id));
  const fin = await hastaAbandono(descartando, abandonarDescarte, Math.round(maxCrearS * 1000)).catch((e) => ({ falloDescartar: e }));
  if (fin === ABANDONADA || fin === AGOTADA) {
    // Un descarte colgado no se puede cancelar: se deja de esperar y queda dicho cuál espacio puede haber quedado.
    descarte = { n: 0, error: null, abandonado: { id: espacio.id, agotado: fin === AGOTADA ? maxCrearS : null } };
  } else if (fin?.falloDescartar) {
    descarte = { n: 0, error: `no se pudo descartar el espacio ${espacio.id}: ${textoDeError(fin.falloDescartar, 200)}` };
  } else {
    descarte = { n: 1, error: null };
  }
  return { ...resultado, descarte };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const descartaron = (n) => (n === 0 ? 'no había ningún espacio de prueba que descartar' : `se ${n === 1 ? 'descartó' : 'descartaron'} ${plural(n, 'espacio', 'espacios')} de prueba`);

// `deps` es para las pruebas: el entorno, el proceso (las señales), las salidas, los proveedores, el adaptador, el navegador y las esperas.
export async function principal(argv, deps = {}) {
  const {
    env = process.env, proceso = process, salida = process.stdout, errores = process.stderr, proveedores = PROVEEDORES,
    cargar = cargarAdaptador, lanzarNavegador = lanzarChromium, tiempoAccionMs = 3000, esperaVeredictoMs = 2000,
  } = deps;
  const decir = (t) => errores.write(`${t}\n`);
  const uso = (motivo) => {
    errores.write(`${motivo ? `${motivo}\n` : ''}${USO}`);
    return 2;
  };
  forzarSalida = false;

  const leidos = leerArgumentos(argv, { clave: typeof env?.ANTHROPIC_API_KEY === 'string' ? env.ANTHROPIC_API_KEY.trim() : '' });
  if (leidos.opciones?.ayuda) {
    salida.write(USO);
    return 0;
  }
  if (enCI(env)) {
    decir(MENSAJE_CI);
    return 2;
  }
  if (leidos.error !== undefined) return uso(leidos.error);
  const { opciones, carpeta } = leidos;
  const raiz = resolve(carpeta ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) {
    decir(`No existe la carpeta ${carpeta}.`);
    return 2;
  }

  const lint = lintProyecto(raiz);
  if (lint.errores.length) {
    for (const e of lint.errores) decir(`✖ ${e}`);
    decir('Corregí el lint (cvdd lint) antes de correr el agente.');
    return 1;
  }
  const { config } = cargarConfig(raiz);
  const entradas = cargarJourneys(raiz, config).filter((e) => e.journey);
  let elegidos;
  if (opciones.ids.length) {
    elegidos = [];
    for (const id of opciones.ids) {
      const e = entradas.find((x) => x.journey.id === id);
      if (!e) {
        decir(`${id}: no hay un journey con ese id en cvdd/journeys.`);
        return 2;
      }
      elegidos.push(e.journey);
    }
  } else {
    elegidos = entradas.map((e) => e.journey).filter((j) => j.modos.includes('mision'));
    if (!elegidos.length) {
      decir('no hay journeys con el modo «mision» para probar: elegí uno con --journey J-NN.');
      return 2;
    }
  }

  const destino = opciones.entorno ?? (env.CVDD_ENTORNO?.trim() || config.entorno_mision);
  if (!destino) {
    decir('falta el entorno donde correr el agente: «entorno_mision» en cvdd.yaml, CVDD_ENTORNO o --entorno.');
    return 2;
  }
  try {
    verificarNoProduccion(destino, { produccion: config.produccion, env });
  } catch (e) {
    decir(e.message);
    return 2;
  }
  const ruta = env.CVDD_SIEMBRA ? resolve(env.CVDD_SIEMBRA) : typeof config.siembra === 'string' && config.siembra.trim() ? resolve(raiz, config.siembra) : null;
  if (!ruta) {
    decir('falta el adaptador de siembra («siembra» en cvdd.yaml o CVDD_SIEMBRA): el agente usa un espacio efímero (docs/cvdd.md §7.2).');
    return 2;
  }
  let maxCrearS;
  try {
    maxCrearS = maxSegundosCrear({ env });
  } catch (e) {
    return uso(e.message);
  }

  const nombreProveedor = config.agente.proveedor;
  const modelo = opciones.modelo ?? config.agente.modelo;
  let proveedor;
  try {
    proveedor = proveedores[nombreProveedor]({ modelo, env });
  } catch (e) {
    if (!(e instanceof ErrorProveedor)) throw e;
    decir(e.message);
    return 2;
  }

  decir(`Se va a mandar a ${proveedor.id} (${proveedor.modelo}) el texto de la tarea y el contenido de la pantalla de ${new URL(destino).origin}: usá solo datos de prueba. Hasta ${plural(opciones.maxAcciones, 'acción', 'acciones')} y ${miles(opciones.maxTokens)} tokens por journey${elegidos.length > 1 ? `, y son ${elegidos.length} journeys` : ''}.`);

  // Las señales se atienden desde antes de lanzar el navegador y de crear el primer espacio, y hasta salir. Fases:
  //   preparando  · todavía no hay espacio: la señal corta apenas el navegador esté.
  //   sembrando   · SIGTERM y SIGHUP abandonan al instante la creación en curso (puede estar colgada); SIGINT la espera una vez y una
  //                 segunda señal, la que sea, abandona.
  //   corriendo   · la señal corta el recorrido (sin veredicto), cierra el navegador y descarta el espacio.
  //   descartando · la primera señal avisa y espera (el descarte no se corta); una segunda, la que sea, deja de esperarlo (puede estar colgado, y tiene
  //                 el mismo tiempo máximo que la creación) y avisa qué espacio puede haber quedado.
  let fase = 'preparando';
  const control = new AbortController();
  const abandono = new AbortController();
  const abandonoDescarte = new AbortController();
  let recibida = null;
  let abandonoPor = null;
  let descartePor = null;
  const alSenal = (senal) => {
    if (!recibida) {
      recibida = senal;
      control.abort();
      if (fase === 'descartando') {
        errores.write('Ya se está descartando el espacio de prueba: esperá a que termine. Si no termina, mandá otra señal (Ctrl+C) para dejar de esperar.\n');
      } else if (fase === 'sembrando' && senal !== 'SIGINT') {
        abandonoPor = senal;
        abandono.abort();
      } else if (fase === 'sembrando') {
        errores.write(`Recibí ${senal}: la siembra se detiene en cuanto termine la creación en curso y se descarta el espacio de prueba. Si esa creación no termina, mandá otra señal (Ctrl+C) para dejar de esperar.\n`);
      }
    } else if (fase === 'sembrando' && !abandonoPor) {
      abandonoPor = senal;
      abandono.abort();
    } else if (fase === 'descartando' && !descartePor) {
      descartePor = senal;
      abandonoDescarte.abort();
    } else {
      errores.write('Ya se está descartando el espacio de prueba: esperá a que termine.\n');
    }
  };
  const manejadores = SENALES.map((s) => [s, () => alSenal(s)]);
  for (const [s, f] of manejadores) proceso.on(s, f);

  const informes = [];
  let avisado = false;
  let codigo = 0;
  let navegador = null;
  try {
    try {
      navegador = await lanzarNavegador();
    } catch (e) {
      decir(`no se pudo abrir el navegador: ${textoDeError(e)}`);
      return 1;
    }
    if (control.signal.aborted) {
      decir(`Interrumpido (${recibida}) antes de correr el agente: no se creó ningún espacio de prueba.`);
      return 1;
    }
    let adaptador;
    try {
      adaptador = await cargar({ ruta, entorno: destino, produccion: config.produccion, env });
    } catch (e) {
      decir(`no se pudo cargar el adaptador de siembra: ${textoDeError(e)}`);
      return 1;
    }

    const limites = { maxAcciones: opciones.maxAcciones, maxTokens: opciones.maxTokens };
    for (const [i, journey] of elegidos.entries()) {
      if (control.signal.aborted) break;
      if (elegidos.length > 1) decir(`Probando ${journey.id} (${i + 1} de ${elegidos.length})…`);
      fase = 'sembrando';
      const r = await correrJourney({
        journey, adaptador, navegador, proveedor, destino, produccion: config.produccion, env, limites, signal: control.signal, abandonar: abandono.signal, abandonarDescarte: abandonoDescarte.signal,
        maxCrearS, tiempoAccionMs, esperaVeredictoMs, alCrearse: () => { fase = 'corriendo'; }, alDescartar: () => { fase = 'descartando'; },
      });
      fase = 'descartando';
      if (r.descarte?.error) {
        decir(`CVDD: ${r.descarte.error}`);
        codigo = 1;
      }
      let colgado = false;
      if (r.descarte?.abandonado) {
        // Un descarte que no vuelve deja el proceso sin poder esperar más: se dice cuál espacio quedó y se sale con 1 sin probar los que faltan.
        forzarSalida = true;
        colgado = true;
        const { id, agotado } = r.descarte.abandonado;
        if (agotado !== null) decir(`El descarte del espacio de prueba ${id} no respondió en ${agotado} s: puede haber quedado sin descartar. Revisalo y borralo a mano en el entorno de pruebas.`);
        else decir(`Se dejó de esperar (${descartePor ?? recibida}): el descarte del espacio de prueba ${id} no terminó y no se pudo confirmar: puede haber quedado sin descartar. Revisalo y borralo a mano en el entorno de pruebas.`);
        codigo = 1;
      }
      if (r.abandonado) {
        forzarSalida = true;
        const { journey: id, agotado } = r.abandonado;
        if (agotado !== null) decir(`La creación del espacio de prueba de ${id} no respondió en ${agotado} s: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.`);
        else decir(`Se dejó de esperar (${abandonoPor ?? recibida}): la creación del journey ${id} estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.`);
        avisado = true;
        codigo = 1;
        break;
      }
      if (r.interrumpido) {
        const dicho = r.descarte.error || r.descarte.abandonado ? 'el espacio de prueba no se pudo descartar' : descartaron(r.descarte.n);
        decir(r.antesDeCorrer ? `Interrumpido (${recibida}) antes de correr el agente: ${dicho}.` : `Interrumpido (${recibida}): no hay veredicto; ${dicho}.`);
        avisado = true;
        codigo = 1;
        break;
      }
      if (r.error) {
        decir(`✖ ${r.error}`);
        codigo = 1;
      } else {
        informes.push(r.informe);
        if (!r.informe.alcanzado) codigo = 1;
      }
      if (colgado) {
        if (i < elegidos.length - 1) decir('No se probaron los journeys que faltaban.');
        break;
      }
    }
    if (recibida && !avisado) {
      decir(`Interrumpido (${recibida}): no se probaron los journeys que faltaban.`);
      codigo = 1;
    }
  } finally {
    for (const [s, f] of manejadores) proceso.off(s, f);
    await navegador?.cerrar();
  }
  if (informes.length) salida.write(formatearInformes(informes, { json: opciones.json }));
  return codigo;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  principal(process.argv.slice(2)).then((codigo) => {
    process.exitCode = codigo;
    if (forzarSalida) process.exit(codigo);
  });
}
