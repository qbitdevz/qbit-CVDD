// Loads and validates cvdd/cvdd.yaml and cvdd/journeys/<rol>/*.yaml
// (docs/cvdd.md §4.1, §5.1, §5.2, §5.3). Every function returns problems instead of
// throwing so `lint` can report them all at once.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parseYaml, YamlError } from './yaml.mjs';
import { pareceClave, valorSeguro } from '../agente/texto.mjs';

export const EVENTOS = ['click', 'cambio', 'visible'];
export const MODOS = ['test', 'mision', 'ayuda'];
export const ORIGENES = ['ejemplo-aprobado', 'propuesto-por-agente'];
export const TIPOS_FUENTE = ['bcdd', 'propia'];
export const RE_SELLO = /^sha256:[0-9a-f]{12}$/;
export const RE_ID_JOURNEY = /^J-\d{2,}$/;
const RE_REQ = /^(?:[A-Z]{2,}-)?REQ-\d+$/;
const RE_RN = /^(?:[A-Z]{2,}-)?RN-\d+$/;

const esTexto = (v) => typeof v === 'string' && v.trim() !== '';
const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

// Clave de `novedades`: la versión del contrato o de las reglas (un entero escrito como se lee: sin ceros a la izquierda, `02` no vale) o la fecha de
// la línea de Cambios (AAAA-MM-DD, existente en el calendario).
export function esClaveDeNovedad(clave) {
  if (/^(?:0|[1-9]\d*)$/.test(clave)) return true;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clave);
  if (!m) return false;
  const f = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return f.getUTCFullYear() === Number(m[1]) && f.getUTCMonth() === Number(m[2]) - 1 && f.getUTCDate() === Number(m[3]);
}

function leerYaml(abs) {
  let texto;
  try {
    texto = readFileSync(abs, 'utf8');
  } catch {
    return { problema: { codigo: 'archivo', mensaje: 'no se pudo leer el archivo' } };
  }
  try {
    return { texto, data: parseYaml(texto) };
  } catch (e) {
    if (e instanceof YamlError) return { texto, problema: { codigo: 'yaml', mensaje: `YAML inválido, ${e.message}` } };
    throw e;
  }
}

export const RUTA_CONFIG = 'cvdd/cvdd.yaml';

// Same-origin path (docs/cvdd.md §5.1): one leading «/», never «//» or «/\», no backslash and no control
// character (the URL parser drops tabs and newlines, so «/<tab>/host» would read as «//host»).
export function esRutaDelSitio(ruta) {
  return typeof ruta === 'string' && ruta.startsWith('/') && !/^\/[\\/]/.test(ruta) && !/[\\\u0000-\u001f\u007f]/.test(ruta);
}

// `fuente:` de cvdd.yaml (docs/cvdd.md §4.1): dos modos, nada se detecta solo. Devuelve { tipo, ruta } o null
// si no se puede usar (los problemas ya quedaron anotados con `p`).
function leerFuente(data, p) {
  const viejo = Object.hasOwn(data, 'contrato');
  if (viejo) {
    const ruta = esTexto(data.contrato) ? data.contrato.trim() : 'bcdd/contrato.md';
    p('config', `el campo «contrato» ya no va suelto en cvdd.yaml: movelo dentro de «fuente» («fuente: { tipo: bcdd, contrato: ${ruta} }»)`);
  }
  const f = data.fuente;
  if (f === undefined || f === null) {
    if (!viejo) p('config', 'falta el campo «fuente» en cvdd.yaml: usá «fuente: { tipo: bcdd, contrato: bcdd/contrato.md }» o «fuente: { tipo: propia, reglas: cvdd/reglas.md }»');
    return null;
  }
  if (!esMapa(f)) {
    p('config', 'el campo «fuente» de cvdd.yaml tiene que ser un mapa con «tipo» y la ruta (contrato o reglas)');
    return null;
  }
  let ok = !viejo;
  const tipoValido = esTexto(f.tipo) && TIPOS_FUENTE.includes(f.tipo.trim());
  if (!esTexto(f.tipo)) {
    p('config', `falta «fuente.tipo» en cvdd.yaml (${TIPOS_FUENTE.join(' o ')})`);
    ok = false;
  } else if (!tipoValido) {
    p('config', `fuente.tipo «${f.tipo}» inválido (${TIPOS_FUENTE.join(' o ')})`);
    ok = false;
  }
  const hayContrato = f.contrato !== undefined && f.contrato !== null;
  const hayReglas = f.reglas !== undefined && f.reglas !== null;
  if (hayContrato && hayReglas) {
    p('config', '«fuente» tiene «contrato» y «reglas» a la vez: dejá solo uno, el que corresponde a «tipo»');
    return null;
  }
  if (!tipoValido) return null;
  const tipo = f.tipo.trim();
  if (tipo === 'bcdd' && !esTexto(f.contrato)) {
    p('config', '«fuente.tipo» es bcdd: falta «fuente.contrato» (ruta al contrato BCDD, por ejemplo bcdd/contrato.md)');
    return null;
  }
  if (tipo === 'propia' && !esTexto(f.reglas)) {
    p('config', '«fuente.tipo» es propia: falta «fuente.reglas» (ruta al archivo de reglas, por ejemplo cvdd/reglas.md)');
    return null;
  }
  return ok ? { tipo, ruta: (tipo === 'bcdd' ? f.contrato : f.reglas).trim() } : null;
}

// Nombres de producción (docs/cvdd.md §7.3): la única definición de qué parece producción, para `entornos_validacion` de
// cvdd.yaml y para el build (modo.mjs). Un nombre «parece producción» si alguna de sus palabras es una de estas, sin
// importar mayúsculas ni tildes. Las palabras son los tramos de letras o de números: se corta en todo lo que no sea
// letra a-z o dígito 0-9 (`production-eu`, `prod_us`, `live.eu`, `prodø`) y también entre una letra y un número (`prod1`, `live2`,
// `eu-production1`). Antes se normaliza con NFKC (`ｐｒｏｄ` de ancho completo es `prod`; `producción` en NFC o NFD es la
// misma palabra) y se quitan los caracteres de ancho cero (U+200B–U+200D, U+2060, U+FEFF). Una palabra de producción
// pegada a otra palabra (`prodeu`, `liveeu`) no se detecta, porque no se puede cortar sin falsos positivos
// (`product`, `olive`); tampoco los parecidos de otro alfabeto (una `р` cirílica). Por eso la lista de
// `entornos_validacion` no debe tener nombres así.
export const NOMBRES_PRODUCCION = ['prod', 'production', 'produccion', 'producción', 'prd', 'live'];
// Minúsculas y sin tildes (NFKC, sin caracteres de formato Unicode —`\p{Cf}`: ancho cero, U+00AD, U+180E, U+2061…— y NFD
// sin marcas combinantes), para comparar.
export const normalizarNombreEntorno = (nombre) =>
  String(nombre).normalize('NFKC').replace(/\p{Cf}/gu, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const PALABRAS_PRODUCCION = new Set(NOMBRES_PRODUCCION.map(normalizarNombreEntorno));
// Las palabras son tramos de letras a-z o de dígitos 0-9, después de normalizar: cualquier otro carácter (también una letra
// no ASCII que no se descompone, como `ø` o `名`) corta la palabra, así `prodø` sigue pareciendo producción.
export const pareceProduccion = (nombre) => (normalizarNombreEntorno(nombre).match(/[a-z]+|[0-9]+/g) ?? []).some((palabra) => PALABRAS_PRODUCCION.has(palabra));

// Cómo se compara el nombre de un entorno en todo CVDD (el build, la lista `entornos_validacion`, la evidencia y lo que ofrece una
// sesión): recortado, NFC y en minúsculas. Algo que no es un texto es ''.
export const normalizarEntorno = (nombre) => (typeof nombre === 'string' ? nombre.trim().normalize('NFC').toLowerCase() : '');

// `entornos_validacion` de cvdd.yaml (docs/cvdd.md §7.3): para qué entornos se puede compilar `validacion`. Compara sin
// mayúsculas ni espacios (y NFC/NFD da igual); una lista vacía, algo que no sea una lista de nombres o un nombre que
// parece producción (`pareceProduccion`) no valen.
// → { lista } (normalizada; null si no está declarada) o { problema }.
export function leerEntornosValidacion(valor) {
  if (valor === undefined || valor === null) return { lista: null };
  if (!Array.isArray(valor) || valor.length === 0 || !valor.every(esTexto)) {
    return { problema: '«entornos_validacion» tiene que ser una lista de nombres de entorno (por ejemplo [staging, uat]).' };
  }
  const lista = [...new Set(valor.map(normalizarEntorno))];
  const prod = lista.find(pareceProduccion);
  if (prod) return { problema: `«entornos_validacion» no puede incluir producción («${prod}»): validacion nunca se compila para producción.` };
  return { lista };
}

export const PROVEEDORES_TELEMETRIA = ['posthog', 'ninguno'];
const CLAVES_TELEMETRIA = ['proveedor', 'consentimiento'];

// `telemetria` de cvdd.yaml (docs/cvdd.md §4.1, §10): `proveedor` posthog o ninguno y, con posthog, `consentimiento: requerido`
// (el único valor: CVDD no envía nada sin el consentimiento previo de la persona). Sin el bloque es «ninguno». Una clave que no
// existe es un error: un tipeo no puede dejar el consentimiento sin leer.
// → { telemetria } normalizada ({ proveedor, consentimiento? }) o { problemas: [mensaje] }.
export function leerTelemetria(valor) {
  if (valor === undefined || valor === null) return { telemetria: { proveedor: 'ninguno' } };
  if (!esMapa(valor)) return { problemas: ['el campo «telemetria» de cvdd.yaml tiene que ser un mapa con «proveedor» y «consentimiento»'] };
  const problemas = [];
  for (const k of Object.keys(valor)) {
    if (!CLAVES_TELEMETRIA.includes(k)) problemas.push(`telemetria.${k} no existe (las claves son «proveedor» y «consentimiento»)`);
  }
  const proveedor = typeof valor.proveedor === 'string' ? valor.proveedor.trim() : valor.proveedor;
  if (valor.proveedor === undefined || valor.proveedor === null) problemas.push(`falta «telemetria.proveedor» en cvdd.yaml (${PROVEEDORES_TELEMETRIA.join(' o ')})`);
  else if (!PROVEEDORES_TELEMETRIA.includes(proveedor)) problemas.push(`telemetria.proveedor «${valor.proveedor}» inválido (${PROVEEDORES_TELEMETRIA.join(' o ')})`);
  const consentimiento = typeof valor.consentimiento === 'string' ? valor.consentimiento.trim() : valor.consentimiento;
  if (valor.consentimiento !== undefined && valor.consentimiento !== null && consentimiento !== 'requerido') {
    problemas.push(`telemetria.consentimiento «${valor.consentimiento}» inválido: el único valor es «requerido» (sección 10)`);
  } else if (proveedor === 'posthog' && consentimiento !== 'requerido') {
    problemas.push('con «telemetria.proveedor: posthog» falta «telemetria.consentimiento: requerido»: CVDD no envía nada sin el consentimiento previo de la persona (sección 10)');
  }
  if (problemas.length) return { problemas };
  return { telemetria: { proveedor, ...(consentimiento === 'requerido' ? { consentimiento } : {}) } };
}

export const PROVEEDORES_AGENTE = ['anthropic'];
export const AGENTE_PREDETERMINADO = { proveedor: 'anthropic', modelo: 'claude-haiku-5-5' };
const CLAVES_AGENTE = ['proveedor', 'modelo'];
// El id de un modelo (`claude-haiku-5-5`, `gpt-x:latest`): una sola palabra de letras, números y `. _ : -`, sin espacios.
export const RE_ID_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
// Un id de modelo válido que además no parece una clave de API: una clave pegada donde va el modelo no se acepta (ni se repite en un mensaje).
export const esIdModelo = (valor) => typeof valor === 'string' && RE_ID_MODELO.test(valor) && !pareceClave(valor);
export const MENSAJE_ID_MODELO = 'tiene que ser el id de un modelo, sin espacios (por ejemplo claude-haiku-5-5)';

// `agente` de cvdd.yaml (docs/cvdd.md §4.1, §11.1): qué proveedor y qué modelo usa el agente ingenuo (`cvdd agente`). Sin el bloque, o con
// una sola de las dos claves, valen anthropic y claude-haiku-5-5. La clave de la API nunca va acá: una clave que no existe es un error
// (y el mensaje no repite el valor) y la clave se lee solo de la variable de entorno del proveedor.
// → { agente } normalizado ({ proveedor, modelo }) o { problemas: [mensaje] }.
export function leerAgente(valor) {
  if (valor === undefined || valor === null) return { agente: { ...AGENTE_PREDETERMINADO } };
  if (!esMapa(valor)) return { problemas: ['el campo «agente» de cvdd.yaml tiene que ser un mapa con «proveedor» y «modelo»'] };
  const problemas = [];
  for (const k of Object.keys(valor)) {
    if (!CLAVES_AGENTE.includes(k)) {
      problemas.push(`agente.${valorSeguro(k, 40)} no existe (las claves son «proveedor» y «modelo»${/clave|key|token|secret/i.test(k) ? '; la clave de la API va solo en la variable de entorno del proveedor' : ''})`);
    }
  }
  let proveedor = AGENTE_PREDETERMINADO.proveedor;
  if (valor.proveedor !== undefined && valor.proveedor !== null) {
    const dado = typeof valor.proveedor === 'string' ? valor.proveedor.trim() : valor.proveedor;
    if (!PROVEEDORES_AGENTE.includes(dado)) problemas.push(`agente.proveedor «${valorSeguro(valor.proveedor, 40)}» inválido (${PROVEEDORES_AGENTE.join(' o ')})`);
    else proveedor = dado;
  }
  let modelo = AGENTE_PREDETERMINADO.modelo;
  if (valor.modelo !== undefined && valor.modelo !== null) {
    const dado = typeof valor.modelo === 'string' ? valor.modelo.trim() : null;
    if (dado === null || !esIdModelo(dado)) problemas.push(`agente.modelo «${valorSeguro(valor.modelo, 60)}» inválido: ${MENSAJE_ID_MODELO}`);
    else modelo = dado;
  }
  if (problemas.length) return { problemas };
  return { agente: { proveedor, modelo } };
}

export function cargarConfig(raiz) {
  const abs = join(raiz, RUTA_CONFIG);
  const problemas = [];
  const p = (codigo, mensaje) => problemas.push({ archivo: RUTA_CONFIG, codigo, mensaje });
  if (!existsSync(abs)) {
    p('config', 'no existe el archivo (configuración del proyecto: contrato y roles).');
    return { config: null, problemas };
  }
  const { data, problema } = leerYaml(abs);
  if (problema) {
    p(problema.codigo, problema.mensaje);
    return { config: null, problemas };
  }
  if (!esMapa(data)) {
    p('config', 'cvdd.yaml tiene que ser un mapa de claves');
    return { config: null, problemas };
  }
  if (data.cvdd !== 1) p('config', 'falta «cvdd: 1» en cvdd.yaml');
  const fuente = leerFuente(data, p);
  if (!Array.isArray(data.roles) || data.roles.length === 0 || !data.roles.every(esTexto)) {
    p('config', 'el campo «roles» de cvdd.yaml tiene que ser una lista de nombres');
  }
  const sinMision = {};
  if (data.sin_mision !== undefined && data.sin_mision !== null) {
    if (!esMapa(data.sin_mision)) {
      p('config', 'el campo «sin_mision» de cvdd.yaml tiene que ser un mapa «RN-NN: motivo»');
    } else {
      for (const [rn, motivo] of Object.entries(data.sin_mision)) {
        if (!RE_RN.test(rn)) p('config', `sin_mision: «${rn}» no es un ID de regla`);
        else if (!esTexto(motivo)) p('config', `sin_mision: falta el motivo de ${rn}`);
        else sinMision[rn] = motivo;
      }
    }
  }
  // `codigo`: carpeta o lista de carpetas (relativas al proyecto) donde se buscan los data-cvdd-id.
  // Sin `codigo` se busca en todo el proyecto (menos cvdd/, bcdd/ y node_modules/).
  let codigo = ['.'];
  if (data.codigo !== undefined && data.codigo !== null) {
    const lista = Array.isArray(data.codigo) ? data.codigo : [data.codigo];
    const valida = (c) => esTexto(c) && !isAbsolute(c) && !c.split(/[\\/]/).includes('..');
    if (lista.length === 0 || !lista.every(valida)) {
      p('config', 'el campo «codigo» de cvdd.yaml tiene que ser una carpeta (o lista de carpetas) relativa al proyecto');
    } else codigo = lista.map((c) => c.trim());
  }
  const { problema: deEntornos } = leerEntornosValidacion(data.entornos_validacion);
  if (deEntornos) p('config', deEntornos);
  const { telemetria, problemas: deTelemetria } = leerTelemetria(data.telemetria);
  for (const m of deTelemetria ?? []) p('config', m);
  const { agente, problemas: deAgente } = leerAgente(data.agente);
  for (const m of deAgente ?? []) p('config', m);
  const config = {
    ...data,
    fuente,
    roles: Array.isArray(data.roles) ? data.roles.filter(esTexto) : [],
    sin_mision: sinMision,
    codigo,
    // Con la telemetría mal escrita no se asume nada: sin consentimiento claro, CVDD no envía (y el error ya cortó el lint y el build).
    telemetria: telemetria ?? { proveedor: 'ninguno' },
    // Con el agente mal escrito no se asume nada raro: los valores por defecto (el error ya cortó el lint).
    agente: agente ?? { ...AGENTE_PREDETERMINADO },
  };
  // Sin una fuente usable no hay contra qué comprobar los journeys: tampoco hay config.
  return { config: fuente ? config : null, problemas };
}

// Each problem is { codigo, mensaje } plus `donde` («paso 2», «comprobacion 1») when it belongs to one step or
// check: the location travels as data and `mensaje` does not repeat it. `textoProblema` joins both back for
// whoever prints the raw text.
export const textoProblema = (p) => (p.donde ? `${p.donde}: ${p.mensaje}` : p.mensaje);

// Validates the shape of one parsed journey. Returns { journey, problemas } where `journey`
// has the defaults applied (ruta "/", modos = all three). `modo` is the `fuente.tipo` of cvdd.yaml:
// `contrato.req` is required with «bcdd» and optional with «propia» (there are no requirements there;
// citing one is reported by `cvdd lint`, which knows the source).
export function validarJourney(data, roles, modo = 'bcdd') {
  const problemas = [];
  const p = (codigo, mensaje, donde) => problemas.push(donde ? { codigo, donde, mensaje } : { codigo, mensaje });
  if (!esMapa(data)) {
    p('forma', 'el journey tiene que ser un mapa de claves');
    return { journey: null, problemas };
  }
  if (data.cvdd !== 1) p('forma', 'falta «cvdd: 1»');
  if (data.id === undefined || data.id === null) p('forma', 'falta el campo «id»');
  else if (typeof data.id !== 'string' || !RE_ID_JOURNEY.test(data.id)) p('id', `id «${data.id}» inválido (formato J-NN)`);
  if (!esTexto(data.titulo)) p('forma', 'falta el campo «titulo»');
  if (!esTexto(data.espera)) p('forma', 'falta el campo «espera»');
  if (!esTexto(data.rol)) p('forma', 'falta el campo «rol»');
  else if (roles.length && !roles.includes(data.rol)) {
    p('rol', `el rol «${data.rol}» no está en cvdd.yaml (${roles.join(', ')})`);
  }

  const c = data.contrato;
  let rns = [];
  if (!esMapa(c)) p('forma', modo === 'propia' ? 'falta el campo «contrato» con version y rn' : 'falta el campo «contrato» con version, req y rn');
  else {
    if (!esNumero(c.version)) p('forma', 'falta «contrato.version» (número)');
    if (modo !== 'propia' && (!esTexto(c.req) || !RE_REQ.test(c.req))) p('forma', 'falta «contrato.req» (por ejemplo REQ-03)');
    if (!Array.isArray(c.rn) || c.rn.length === 0 || !c.rn.every(esTexto)) {
      p('forma', 'falta «contrato.rn» (lista de reglas, por ejemplo [RN-02])');
    } else rns = c.rn;
  }

  if (!esMapa(data.sello)) p('forma', 'falta el campo «sello»');
  else {
    for (const rn of rns) {
      const s = data.sello[rn];
      if (!esMapa(s) || !esTexto(s.regla)) p('forma', `falta el sello de ${rn} (sello.${rn}.regla)`);
      else if (!RE_SELLO.test(s.regla)) p('forma', `el sello de ${rn} no tiene el formato sha256:<12 hex>`);
      if (esMapa(s) && s.ejemplo !== undefined && !(typeof s.ejemplo === 'string' && RE_SELLO.test(s.ejemplo))) {
        p('forma', `el sello del ejemplo de ${rn} no tiene el formato sha256:<12 hex>`);
      }
    }
  }

  if (!esMapa(data.datos)) p('forma', 'falta el campo «datos»');
  if (data.datos_origen === undefined) p('forma', 'falta el campo «datos_origen»');
  else if (!ORIGENES.includes(data.datos_origen)) {
    p('forma', `datos_origen «${data.datos_origen}» inválido (${ORIGENES.join(' o ')})`);
  }

  if (data.ruta !== undefined) {
    if (!(typeof data.ruta === 'string' && data.ruta.startsWith('/'))) {
      p('forma', `ruta «${data.ruta}» inválida (tiene que empezar con /)`);
    } else if (!esRutaDelSitio(data.ruta)) {
      // «//host/» y «/\host/» los lee el navegador como otro sitio: la ruta no puede sacar al journey del entorno.
      p('forma', `ruta «${data.ruta}» inválida (tiene que ser una ruta de este sitio: una sola / al principio, sin \\ ni caracteres de control)`);
    }
  }

  if (!Array.isArray(data.pasos) || data.pasos.length === 0) p('forma', 'falta el campo «pasos» (lista de pasos)');
  else {
    data.pasos.forEach((paso, i) => {
      const donde = `paso ${i + 1}`;
      if (!esMapa(paso)) return p('forma', 'tiene que ser un mapa con ancla, dice y evento', donde);
      if (!esTexto(paso.ancla)) p('forma', 'falta «ancla»', donde);
      if (!esTexto(paso.dice)) p('forma', 'falta «dice»', donde);
      if (!EVENTOS.includes(paso.evento)) {
        p('forma', `evento «${paso.evento ?? ''}» inválido (${EVENTOS.join(', ')})`, donde);
      } else if (paso.evento === 'cambio' && !(esTexto(paso.valor) || esNumero(paso.valor))) {
        p('forma', 'falta «valor» (obligatorio con evento cambio)', donde);
      }
    });
  }

  if (!Array.isArray(data.comprobacion) || data.comprobacion.length === 0) {
    p('falta-comprobacion', 'falta «comprobacion» (cómo se verifica el resultado en pantalla)');
  } else {
    data.comprobacion.forEach((item, i) => {
      const donde = `comprobacion ${i + 1}`;
      if (!esMapa(item) || !esTexto(item.ancla)) return p('forma', 'falta «ancla»', donde);
      if (typeof item.contiene !== 'string' && typeof item.no_contiene !== 'string') {
        p('forma', 'falta «contiene» o «no_contiene»', donde);
      }
    });
  }

  if (data.limites !== undefined && data.limites !== null) {
    if (!esMapa(data.limites)) p('forma', 'limites tiene que ser un mapa (tiempo_maximo_s, errores_tolerados)');
    else {
      for (const k of ['tiempo_maximo_s', 'errores_tolerados']) {
        if (data.limites[k] !== undefined && !esNumero(data.limites[k])) p('forma', `limites.${k} tiene que ser un número`);
      }
    }
  }

  // `novedades` (docs/cvdd.md §5.1): el texto de la tarjeta de novedad, que escribe el equipo, por versión (un número) o por fecha.
  // Lo único que va a producción de un cambio del contrato: el texto de los Cambios nunca viaja.
  if (data.novedades !== undefined && data.novedades !== null) {
    if (!esMapa(data.novedades)) p('forma', 'novedades tiene que ser un mapa «versión: texto» (por ejemplo «2: "Ahora el pedido espera al encargado."»)');
    else {
      for (const [clave, texto] of Object.entries(data.novedades)) {
        if (!esClaveDeNovedad(clave)) p('forma', `novedades: la clave «${clave}» no es una versión (un número como 2) ni una fecha AAAA-MM-DD`);
        else if (!esTexto(texto)) p('forma', `novedades.${clave} tiene que ser un texto`);
      }
    }
  }

  if (data.modos !== undefined) {
    if (!Array.isArray(data.modos) || data.modos.length === 0) p('forma', `modos tiene que ser una lista (${MODOS.join(', ')})`);
    else {
      for (const m of data.modos) {
        if (!MODOS.includes(m)) p('forma', `modos: «${m}» inválido (${MODOS.join(', ')})`);
      }
    }
  }

  const journey = { ...data, ruta: data.ruta ?? '/', modos: Array.isArray(data.modos) ? data.modos : [...MODOS] };
  return { journey, problemas };
}

// Reads cvdd/journeys/<rol>/*.yaml and *.yml. Each entry: { archivo, abs, texto, journey, problemas }.
export function cargarJourneys(raiz, config) {
  const base = join(raiz, 'cvdd', 'journeys');
  const entradas = [];
  if (!existsSync(base)) return entradas;
  const archivos = [];
  for (const rol of readdirSync(base).sort()) {
    const dir = join(base, rol);
    // Un symlink roto o en bucle no es una carpeta de rol: se saltea en vez de cortar el lint.
    let nombres;
    try {
      if (!statSync(dir).isDirectory()) continue;
      nombres = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const f of nombres) {
      if (f.endsWith('.yaml') || f.endsWith('.yml')) archivos.push({ rel: `cvdd/journeys/${rol}/${f}`, abs: join(dir, f) });
    }
  }
  const roles = config?.roles ?? [];
  const idsVistos = new Map();
  for (const { rel, abs } of archivos) {
    const { texto, data, problema } = leerYaml(abs);
    if (problema) {
      entradas.push({ archivo: rel, abs, texto, journey: null, problemas: [problema] });
      continue;
    }
    const { journey, problemas } = validarJourney(data, roles, config?.fuente?.tipo);
    if (journey && typeof journey.id === 'string' && RE_ID_JOURNEY.test(journey.id)) {
      if (idsVistos.has(journey.id)) {
        problemas.push({ codigo: 'id', mensaje: `el id ${journey.id} está repetido (también en ${idsVistos.get(journey.id)})` });
      } else idsVistos.set(journey.id, rel);
    }
    entradas.push({ archivo: rel, abs, texto, journey, problemas });
  }
  return entradas;
}
