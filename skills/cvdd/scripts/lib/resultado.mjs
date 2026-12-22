// Esquema del resultado de una misión (docs/cvdd.md §8): lo que arma el navegador (`armarResultado` de runtime/nucleo.mjs),
// lo que descarga como archivo y lo que POSTea al receptor de la sesión. Es la frontera de entrada de `registrarResultado`:
// llega de un navegador o de un archivo que alguien pudo editar, así que se valida todo, de forma estricta (nada de campos
// que sobren, tipos y largos acotados). → { ok, errores }; `errores` son frases listas para mostrar.
import { validarIdBuild } from '../bundle/build-id.mjs';
import { RE_ID_JOURNEY } from './journey.mjs';

export const RESULTADOS_MISION = ['aprobada', 'no_cumple', 'no_es_lo_que_quiero'];
const CLAVES = ['cvdd', 'modo', 'journey', 'resultado', 'cita', 'contrato', 'build', 'entorno', 'huella', 'persona', 'fecha', 'comprobacion', 'pasos', 'duracion_s', 'errores', 'friccion', 'inicio', 'fin'];
const OPCIONALES = ['espacio'];
const MAX = { persona: 100, cita: 2000, visto: 500, texto: 1000, ancla: 200, entorno: 64, espacio: 200, rn: 64 };
const MAX_PASOS = 200;
const MAX_COMPROBACIONES = 100;
const MAX_FRICCION = 10;
const MAX_RN = 50;

const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);
const largo = (t) => [...t].length;
const CONTROL = /[\p{Cc}]/u;
// Lo que escribe la persona (nombre, rol, organización) va en una sola línea de la evidencia, separado por « · » (§8.3) y, en la
// propuesta para BCDD, en una celda de tabla (`entregado: nombre · fecha · medio`): un salto de línea (también U+2028/U+2029), un
// carácter de control, «|» o «·» lo partirían o falsificarían la fecha y el archivo. Se mira también el texto normalizado (NFC:
// U+0387 pasa a «·»; NFKC: «｜» pasa a «|»), por si algo lo normaliza después.
export const SEPARADORES_DE_PERSONA = /[|·]/;
const CONTROL_DE_LINEA = /[\p{Cc}\p{Zl}\p{Zp}]/u;
export const tieneSeparador = (valor) => SEPARADORES_DE_PERSONA.test(valor) || SEPARADORES_DE_PERSONA.test(valor.normalize('NFKC'));
export const tieneControlDeLinea = (valor) => CONTROL_DE_LINEA.test(valor);

// «2026-04-02T15:20:00-03:00» (o con Z): una fecha de calendario que existe, con hora y zona.
const RE_FECHA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:Z|([+-])(\d{2}):(\d{2}))$/;
export function fechaValida(texto) {
  const m = typeof texto === 'string' ? RE_FECHA.exec(texto) : null;
  if (!m) return false;
  const [anio, mes, dia, hora, min, seg] = m.slice(1, 7).map(Number);
  const [zh, zm] = [Number(m[8] ?? 0), Number(m[9] ?? 0)];
  if (mes < 1 || mes > 12 || hora > 23 || min > 59 || seg > 59 || zh > 23 || zm > 59) return false;
  return dia >= 1 && dia <= new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

export function validarResultado(r) {
  const errores = [];
  const E = (m) => { if (errores.length < 20) errores.push(m); };
  if (!esMapa(r)) return { ok: false, errores: ['tiene que ser un objeto JSON'] };

  for (const k of Object.keys(r)) if (![...CLAVES, ...OPCIONALES].includes(k)) E(`«${k}» no es un campo del resultado`);
  for (const k of CLAVES) if (!Object.hasOwn(r, k)) E(`falta «${k}»`);

  const texto = (valor, nombre, { max, vacio = false, saltos = false, persona = false } = {}) => {
    if (typeof valor !== 'string') return E(`«${nombre}» tiene que ser un texto`);
    if (!vacio && valor.trim() === '') return E(`«${nombre}» no puede estar vacío`);
    if (max && largo(valor) > max) return E(`«${nombre}» tiene más de ${max} caracteres`);
    if (persona ? tieneControlDeLinea(valor) : CONTROL.test(saltos ? valor.replace(/[\n\t\r]/g, '') : valor)) {
      return E(saltos ? `«${nombre}» tiene caracteres de control` : `«${nombre}» no puede tener saltos de línea ni caracteres de control`);
    }
    if (persona && tieneSeparador(valor)) return E(`«${nombre}» no puede tener «|» ni «·» (separan los campos de la evidencia)`);
    return undefined;
  };
  const lista = (valor, nombre, { min = 0, max }) => {
    if (!Array.isArray(valor) || valor.length < min) { E(`«${nombre}» tiene que tener entre ${min} y ${max} elementos`); return null; }
    if (valor.length > max) { E(`«${nombre}» tiene más de ${max} elementos`); return null; }
    return valor;
  };
  const numero = (valor, nombre) => { if (!esNumero(valor) || valor < 0) E(`«${nombre}» tiene que ser un número de 0 o más`); };
  const claves = (valor, permitidas, nombre, de) => { for (const k of Object.keys(valor)) if (!permitidas.includes(k)) E(`«${nombre}.${k}» no es un campo ${de}`); };

  if (Object.hasOwn(r, 'cvdd') && r.cvdd !== 1) E('«cvdd» tiene que ser 1');
  if (Object.hasOwn(r, 'modo') && r.modo !== 'mision') E('«modo» tiene que ser «mision»');
  if (Object.hasOwn(r, 'journey') && !(typeof r.journey === 'string' && RE_ID_JOURNEY.test(r.journey))) E('«journey» no es un id de journey (J-NN)');
  if (Object.hasOwn(r, 'resultado') && !RESULTADOS_MISION.includes(r.resultado)) E('«resultado» tiene que ser aprobada, no_cumple o no_es_lo_que_quiero');

  if (Object.hasOwn(r, 'cita') && r.cita !== null) texto(r.cita, 'cita', { max: MAX.cita, saltos: true });
  if (r.resultado === 'no_es_lo_que_quiero' && (typeof r.cita !== 'string' || r.cita.trim() === '')) E('el resultado «no_es_lo_que_quiero» necesita la cita de la persona (lo que esperaba)');

  if (Object.hasOwn(r, 'contrato')) {
    if (!esMapa(r.contrato)) E('«contrato» tiene que ser un objeto');
    else {
      claves(r.contrato, ['version', 'req', 'rn'], 'contrato', 'del contrato');
      if (!esNumero(r.contrato.version)) E('«contrato.version» tiene que ser un número');
      if (Object.hasOwn(r.contrato, 'req')) texto(r.contrato.req, 'contrato.req', { max: MAX.rn });
      if (!Array.isArray(r.contrato.rn) || r.contrato.rn.length < 1 || r.contrato.rn.length > MAX_RN) E(`«contrato.rn» tiene que ser una lista de reglas (de 1 a ${MAX_RN})`);
      else r.contrato.rn.forEach((x, i) => texto(x, `contrato.rn[${i}]`, { max: MAX.rn }));
    }
  }

  if (Object.hasOwn(r, 'build') && (typeof r.build !== 'string' || !(() => { try { validarIdBuild(r.build); return true; } catch { return false; } })())) {
    E('«build» no es un id de build válido (letras, números y . _ + -, hasta 64 caracteres)');
  }
  if (Object.hasOwn(r, 'entorno')) texto(r.entorno, 'entorno', { max: MAX.entorno });
  if (Object.hasOwn(r, 'huella') && !(typeof r.huella === 'string' && /^[0-9a-f]{16}$/.test(r.huella))) E('«huella» tiene que ser 16 caracteres hexadecimales');
  if (Object.hasOwn(r, 'espacio') && r.espacio !== null) texto(r.espacio, 'espacio', { max: MAX.espacio });

  if (Object.hasOwn(r, 'persona')) {
    if (!esMapa(r.persona)) E('«persona» tiene que ser un objeto con nombre, rol y organizacion');
    else {
      claves(r.persona, ['nombre', 'rol', 'organizacion'], 'persona', 'de la persona');
      for (const k of ['nombre', 'rol', 'organizacion']) {
        if (!Object.hasOwn(r.persona, k)) E(`falta «persona.${k}»`);
        else texto(r.persona[k], `persona.${k}`, { max: MAX.persona, persona: true });
      }
    }
  }

  if (Object.hasOwn(r, 'fecha') && !fechaValida(r.fecha)) E('«fecha» tiene que ser una fecha con hora y zona (2026-04-02T15:20:00-03:00)');
  for (const k of ['inicio', 'fin']) {
    if (Object.hasOwn(r, k) && !(typeof r[k] === 'string' && r[k].length <= 40 && Number.isFinite(Date.parse(r[k])))) E(`«${k}» tiene que ser una fecha`);
  }
  // El orden de los tres instantes, al segundo (la `fecha` solo llega a los segundos): la misión empieza, termina y se fecha.
  const alSegundo = (v) => (typeof v === 'string' && v.length <= 40 ? Math.floor(Date.parse(v) / 1000) : Number.NaN);
  const [segInicio, segFin, segFecha] = [r.inicio, r.fin, fechaValida(r.fecha) ? r.fecha : null].map(alSegundo);
  if (segInicio > segFin) E('«inicio» no puede ser posterior a «fin»');
  if (segFin > segFecha) E('«fin» no puede ser posterior a «fecha»');

  if (Object.hasOwn(r, 'comprobacion')) {
    const items = lista(r.comprobacion, 'comprobacion', { min: 1, max: MAX_COMPROBACIONES });
    items?.forEach((c, i) => {
      const n = `comprobacion[${i}]`;
      if (!esMapa(c)) return E(`«${n}» tiene que ser un objeto`);
      claves(c, ['ancla', 'tipo', 'texto', 'ok', 'visto'], n, 'de la comprobación');
      texto(c.ancla, `${n}.ancla`, { max: MAX.ancla });
      if (c.tipo !== 'contiene' && c.tipo !== 'no_contiene') E(`«${n}.tipo» tiene que ser contiene o no_contiene`);
      texto(c.texto, `${n}.texto`, { max: MAX.texto, vacio: true, saltos: true });
      if (typeof c.ok !== 'boolean') E(`«${n}.ok» tiene que ser true o false`);
      if (c.visto !== null) texto(c.visto, `${n}.visto`, { max: MAX.visto, vacio: true, saltos: true });
      return undefined;
    });
  }
  if (Object.hasOwn(r, 'pasos')) {
    lista(r.pasos, 'pasos', { max: MAX_PASOS })?.forEach((p, i) => {
      const n = `pasos[${i}]`;
      if (!esMapa(p)) return E(`«${n}» tiene que ser un objeto`);
      claves(p, ['ancla', 'evento', 'ms'], n, 'del paso');
      texto(p.ancla, `${n}.ancla`, { max: MAX.ancla });
      if (!['click', 'cambio', 'visible'].includes(p.evento)) E(`«${n}.evento» tiene que ser click, cambio o visible`);
      numero(p.ms, `${n}.ms`);
      return undefined;
    });
  }
  if (Object.hasOwn(r, 'duracion_s')) numero(r.duracion_s, 'duracion_s');
  if (Object.hasOwn(r, 'errores')) numero(r.errores, 'errores');
  if (Object.hasOwn(r, 'friccion')) {
    lista(r.friccion, 'friccion', { max: MAX_FRICCION })?.forEach((f, i) => {
      const n = `friccion[${i}]`;
      if (!esMapa(f)) return E(`«${n}» tiene que ser un objeto`);
      claves(f, ['tipo', 'limite', 'real'], n, 'de la fricción');
      if (f.tipo !== 'tiempo' && f.tipo !== 'errores') E(`«${n}.tipo» tiene que ser tiempo o errores`);
      numero(f.limite, `${n}.limite`);
      numero(f.real, `${n}.real`);
      return undefined;
    });
  }
  return { ok: errores.length === 0, errores };
}
