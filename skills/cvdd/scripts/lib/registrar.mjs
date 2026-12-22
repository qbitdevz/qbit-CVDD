// Registrar (docs/cvdd.md §8, §11.1): la ÚNICA función que convierte el resultado de una misión en un archivo del
// proyecto. La llaman el receptor de `mision.mjs sesion` (el navegador lo envía) y `mision.mjs registrar <archivo>` (lo
// descargó), así que las dos entradas pasan por las mismas validaciones y escriben los mismos formatos:
//   aprobada             → cvdd/aceptaciones/<fecha>-J-NN.json   (§8.2, la evidencia que BCDD cita)
//   no_es_lo_que_quiero  → cvdd/feedback/<fecha>-J-NN.md         (§8.3, con la cita textual entre « »)
//   no_cumple            → cvdd/no-cumple/<fecha>-J-NN.md        (reporte para una tarea ODD con un test en rojo)
// Nunca sobrescribe: si el archivo existe, el nuevo lleva -2, -3… Nunca toca bcdd/: el paso en BCDD solo se propone.
// Un resultado se rechaza (y no se escribe nada) si no cumple el esquema, si el journey ya no existe, si el contrato
// está en borrador, si el journey venció (cambió una regla desde que se selló), si el build o la huella no son los
// que se ofrecieron, si el entorno no es uno donde se permite validacion (o no es el del build ofrecido), si el resultado no
// coincide con la comprobación del journey (también el `ok` de cada una, que se recalcula con lo que se vio), si está fechado
// antes de la corrida en modo test (o antes de la sesión) o si ya se registró: cada resultado se registra una sola vez, venga del
// receptor o de `registrar`, y lo que lo garantiza es una marca en cvdd/registrados/<hash> (el formato de §8.2 no cambia).
// Lo que escribe el navegador (la cita y lo que se vio) nunca puede abrir secciones del Markdown: la cita va como cita (`> `) y
// cada «visto» y «texto» en una sola línea.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { evaluarComprobacion, MAX_VISTO } from '../../runtime/nucleo.mjs';
import { huellaJourney } from '../bundle/bundle.mjs';
import { clasificarEntorno, pareceProduccion } from '../bundle/modo.mjs';
import { dirCorridas, leerCorrida, verificarPublicacion } from '../playwright/publicacion.mjs';
import { norm } from './contrato.mjs';
import { cargarFuente, resolverRegla } from './fuente.mjs';
import { cargarConfig, cargarJourneys } from './journey.mjs';
import { validarResultado } from './resultado.mjs';
import { sellosDeRN } from './sello.mjs';

const ESTADOS_SIN_MISION = ['a confirmar', 'descartada', 'descartado'];
const CARPETAS = { aceptacion: ['cvdd/aceptaciones', 'json'], feedback: ['cvdd/feedback', 'md'], no_cumple: ['cvdd/no-cumple', 'md'] };
const TIPO_DE = { aprobada: 'aceptacion', no_es_lo_que_quiero: 'feedback', no_cumple: 'no_cumple' };
const UN_DIA_MS = 24 * 3_600_000;
const MAX_LINEA = 200;
const LIBRO = 'cvdd/registrados';

const unir = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items.at(-1)}` : items[0]);
const sinEspacios = (t) => t.replace(/\s+/g, ' ').trim();
// Un texto de quien hizo la misión (lo que vio, lo que dice la comprobación) en UNA línea de Markdown: los saltos de línea y los
// espacios repetidos (también U+2028 y U+2029) pasan a un espacio y se corta a `max` caracteres con «…». Así nunca abre una sección.
function unaLinea(texto, max = MAX_LINEA) {
  const linea = sinEspacios(String(texto));
  const letras = [...linea];
  return letras.length > max ? `${letras.slice(0, max - 1).join('')}…` : linea;
}
// La cita de la persona, entre « » y como cita de Markdown: `> ` al principio de CADA línea (también las vacías), así que lo que
// escriba (una «## Lo que vio», una valla, un `---`) queda dentro de la cita y no es una sección del archivo.
function citaMarkdown(cita) {
  const lineas = cita.trim().split(/\r\n|[\n\r\u2028\u2029]/);
  return lineas.map((l, i) => `> ${i === 0 ? '«' : ''}${l}${i === lineas.length - 1 ? '»' : ''}`).join('\n');
}
const dentroDe = (base, destino) => { const r = relative(base, destino); return r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r); };

// Qué identifica a un resultado: la misión (journey, build y huella), cuándo empezó y quién la hizo. La copia que llega al receptor
// y la que se descarga y se ingresa con `registrar` son el mismo resultado: dan la misma clave (32 caracteres hexadecimales).
export function claveDeResultado(r) {
  const inicio = Date.parse(r.inicio);
  const persona = ['nombre', 'rol', 'organizacion'].map((k) => sinEspacios(String(r.persona?.[k] ?? '')));
  const material = JSON.stringify([r.journey, r.build, r.huella, Number.isFinite(inicio) ? new Date(inicio).toISOString() : r.inicio, ...persona]);
  return createHash('sha256').update(material).digest('hex').slice(0, 32);
}

// ── Formatos ─────────────────────────────────────────────────────────────────────────────────────────────
// JSON de una línea por valor, con espacios dentro de las llaves: `{ "ancla": "x", "ok": true }`, `["RN-02"]`.
function enLinea(v) {
  if (Array.isArray(v)) return `[${v.map(enLinea).join(', ')}]`;
  if (v !== null && typeof v === 'object') {
    const partes = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${enLinea(x)}`);
    return partes.length ? `{ ${partes.join(', ')} }` : '{}';
  }
  return JSON.stringify(v);
}

// §8.2: cada campo de primer nivel en su línea, con los valores chicos en una sola línea.
const aJsonDeEvidencia = (campos) => `{\n${Object.entries(campos).map(([k, v]) => `  ${JSON.stringify(k)}: ${enLinea(v)}`).join(',\n')}\n}\n`;

// Un texto como valor YAML: tal cual si es seguro (como en el ejemplo de §8.3), entre comillas si no.
const YAML_RIESGOSO = /^[\s\-?:,[\]{}#&*!|>'"%@`]|: |:$| #|\s$|^(?:true|false|null|~|yes|no|on|off)$|^[\d.+-]+$/i;
const yaml = (t) => (YAML_RIESGOSO.test(t) ? JSON.stringify(t) : t);
const contratoYaml = (c) => `{ version: ${c.version}, ${c.req ? `req: ${yaml(c.req)}, ` : ''}rn: [${c.rn.map(yaml).join(', ')}] }`;
const friccionYaml = (f) => `[${f.map((x) => `{ tipo: ${x.tipo}, limite: ${x.limite}, real: ${x.real} }`).join(', ')}]`;
const linea = (clave, valor) => `${clave}: ${valor}\n`;
const personaYaml = (p) => yaml(`${p.nombre} · ${p.rol} · ${p.organizacion}`);

// Una valla de Markdown más larga que cualquier racha de comillas invertidas del contenido.
function valla(texto) {
  const racha = Math.max(0, ...(texto.match(/`+/g) ?? []).map((x) => x.length));
  return '`'.repeat(Math.max(3, racha + 1));
}
const bloque = (lenguaje, texto) => { const v = valla(texto); return `${v}${lenguaje}\n${texto}\n${v}`; };

// ── Escritura ────────────────────────────────────────────────────────────────────────────────────────────
const saleDelProyecto = (carpeta) => ({ ok: false, codigo: 'escritura', motivo: `${carpeta} sale del proyecto (es un enlace a otra carpeta): no se escribe nada.` });

// ¿Se puede escribir en `carpeta` (ruta relativa a la raíz)? Se recorre desde la raíz y cada tramo que ya existe (también un enlace,
// aunque esté roto) tiene que quedar dentro del proyecto. NO crea nada: la carpeta se crea después de esta comprobación (con
// `crearCarpeta`), así que un enlace hacia afuera no deja carpetas fuera del proyecto. → { ok } o { ok: false, codigo, motivo }.
function verificarCarpeta(raiz, carpeta) {
  const base = realpathSync(raiz);
  let actual = raiz;
  for (const parte of carpeta.split('/')) {
    actual = join(actual, parte);
    try { lstatSync(actual); } catch (e) {
      if (e.code === 'ENOENT') break; // lo que falta se crea debajo de una carpeta que ya está dentro
      throw e;
    }
    let real;
    try { real = realpathSync(actual); } catch { return saleDelProyecto(carpeta); } // enlace roto: apunta a algo que no existe
    if (!dentroDe(base, real)) return saleDelProyecto(carpeta);
    if (!statSync(real).isDirectory()) return { ok: false, codigo: 'escritura', motivo: `${carpeta} existe y no es una carpeta: no se escribe nada.` };
  }
  return { ok: true };
}
// Crea la carpeta (ya verificada) y devuelve su ruta real; vuelve a comprobar que quedó dentro por si algo cambió en el medio.
function crearCarpeta(raiz, carpeta) {
  mkdirSync(join(raiz, carpeta), { recursive: true });
  const real = realpathSync(join(raiz, carpeta));
  return dentroDe(realpathSync(raiz), real) ? { ok: true, real } : saleDelProyecto(carpeta);
}

// Escribe `<base>[-N].<ext>` en `real` (la carpeta `carpeta` ya creada) sin pisar nada (flag «wx»: falla si ya existe, también un
// enlace). → { ok, archivo } con la ruta relativa que se escribió.
function escribirSinPisar(real, carpeta, ext, base, contenido) {
  try {
    for (let n = 1; n < 10_000; n++) {
      const nombre = `${base}${n === 1 ? '' : `-${n}`}.${ext}`;
      try {
        writeFileSync(join(real, nombre), contenido, { flag: 'wx' });
        return { ok: true, archivo: `${carpeta}/${nombre}` };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    return { ok: false, codigo: 'escritura', motivo: `${carpeta} ya tiene demasiados archivos de ese día y journey.` };
  } catch (e) {
    return { ok: false, codigo: 'escritura', motivo: `no se pudo escribir en ${carpeta}: ${e.code ?? e.message}.` };
  }
}

// La marca de «este resultado ya se registró»: un archivo vacío `cvdd/registrados/<clave>` que se crea con «wx» (si ya existe,
// no se pisa) ANTES de escribir la evidencia, y después apunta a ella. Es atómica entre procesos (el receptor y `registrar`).
// → { ok: true, ruta } o { ok: false, previo } con el archivo de la evidencia anterior ('' si todavía no se anotó).
function reservarMarca(real, clave) {
  const ruta = join(real, clave);
  try {
    writeFileSync(ruta, '', { flag: 'wx' });
    return { ok: true, ruta };
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let previo = '';
    try { previo = readFileSync(ruta, 'utf8').trim(); } catch { /* ilegible: se dice sin archivo */ }
    return { ok: false, previo: /^[\w./-]{1,200}$/.test(previo) ? previo : '' };
  }
}

// ¿El `ok` de una comprobación es el que dan su tipo, su texto y lo que se vio? Se calcula con la misma función del navegador. `visto`
// guarda como mucho MAX_VISTO caracteres: si llegó al tope, lo que está más allá no se ve ni se puede refutar (un `contiene` marcado
// cumplido, o un `no_contiene` marcado no cumplido, con el texto fuera de lo guardado, vale).
function okCoherente(c) {
  const [calculado] = evaluarComprobacion([{ ancla: c.ancla, [c.tipo]: c.texto }], () => c.visto);
  if (calculado.ok === c.ok) return true;
  if (c.visto === null || c.visto.length < MAX_VISTO) return false;
  return c.tipo === 'contiene' ? c.ok === true : c.ok === false;
}

// ── Registrar ────────────────────────────────────────────────────────────────────────────────────────────
// → { ok: true, tipo, archivo, journey, resultado, persona, bcdd, siguiente } o { ok: false, codigo, motivo }.
//   `bcdd`: solo con BCDD y una misión aprobada: { req, contrato, linea, vigentes }, la línea que BCDD espera en la columna
//   Fuente del REQ (docs/cvdd.md §8.2). CVDD no la aplica: la confirma una persona.
//   `oferta` ({ build, huella }): lo que la sesión ofreció; sin ella se usa la corrida en modo test del build (§7.1).
//   `corridas`: carpeta de las corridas (por defecto la de siempre, también CVDD_CORRIDAS en `env`).
export function registrarResultado({ raiz, resultado, env = process.env, corridas, oferta, ahora = () => new Date() } = {}) {
  const no = (codigo, motivo) => ({ ok: false, codigo, motivo });

  const valido = validarResultado(resultado);
  if (!valido.ok) return no('esquema', `el resultado no es válido: ${valido.errores.join('; ')}.`);
  const id = resultado.journey;
  const persona = Object.fromEntries(['nombre', 'rol', 'organizacion'].map((k) => [k, sinEspacios(resultado.persona[k])]));

  const { config, problemas } = cargarConfig(raiz);
  if (!config || problemas.length) return no('proyecto', `no se pudo leer el proyecto: ${problemas.map((p) => `${p.archivo}: ${p.mensaje}`).join('; ')}`);
  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) return no('proyecto', `no se pudo leer ${cargada.problema.archivo}: ${cargada.problema.mensaje}.`);
  const { fuente } = cargada;

  const entrada = cargarJourneys(raiz, config).find((e) => e.journey?.id === id);
  if (!entrada) return no('journey', `${id}: no hay un journey con ese id en cvdd/journeys/.`);
  if (entrada.problemas.length) return no('journey', `${id}: el journey tiene errores (${entrada.archivo}); corré «cvdd lint» antes de registrar.`);
  const journey = entrada.journey;
  if (!journey.modos.includes('mision')) return no('journey', `${id}: no tiene modo «mision»: no se registra el resultado de un journey que no es de misión.`);

  if (fuente.borrador) return no('borrador', `el contrato BCDD (${fuente.ruta}) está en borrador: no se registra evidencia hasta que se apruebe.`);

  // Vencimiento (§6): una misión sobre reglas que ya cambiaron no es evidencia de nada.
  const cambiados = [];
  const reglas = [];
  for (const rn of journey.contrato.rn) {
    const res = resolverRegla(fuente, rn);
    if (!res) return no('vencido', `${id} cita ${rn}, que ya no existe en ${fuente.en}: no se registra. Revisá el journey y repetí la misión.`);
    if (ESTADOS_SIN_MISION.includes(norm(res.item.estado))) return no('vencido', `${id} cita ${rn}, que está «${res.item.estado}» en ${fuente.en}: no se registra.`);
    reglas.push({ rn, ...res.item });
    const tenia = journey.sello?.[rn];
    const ahoraSello = sellosDeRN(res.item);
    if (typeof tenia?.regla !== 'string' || tenia.regla !== ahoraSello.regla) cambiados.push(`la regla ${rn}`);
    if (tenia?.ejemplo !== undefined && tenia.ejemplo !== ahoraSello.ejemplo) cambiados.push(`el ejemplo de ${rn}`);
  }
  if (cambiados.length) return no('vencido', `${id} venció: desde que se selló cambió ${unir(cambiados)}. Un journey vencido no puede dar evidencia: revisalo y repetí la misión.`);

  // Build y huella: lo que se ofreció, o lo que pasó en modo test (§7.1).
  if (oferta) {
    if (resultado.build !== oferta.build) return no('build', `el resultado es del build «${resultado.build}», pero la misión que se ofreció es del build «${oferta.build}»: no se registra.`);
    if (resultado.huella !== oferta.huella) return no('huella', `el journey ${id} no es el que se ofreció: la huella del resultado (${resultado.huella}) no es la de la oferta (${oferta.huella}).`);
  }
  const huellaDeHoy = huellaJourney(journey);
  if (resultado.huella !== huellaDeHoy) {
    return no('huella', `el journey ${id} no es el que se probó: su huella cambió desde que se hizo la misión (el resultado trae ${resultado.huella} y hoy es ${huellaDeHoy}). Repetí la misión sobre el journey de hoy.`);
  }
  const dirDeCorridas = corridas ? resolve(corridas) : dirCorridas(raiz, env);
  if (!oferta) {
    const [v] = verificarPublicacion({ dir: dirDeCorridas, build: resultado.build, journeys: [{ id, huella: resultado.huella }] });
    if (!v.ok) return no('build', v.motivo);
  }

  // Entorno: uno donde se permite validacion (la regla del build, `clasificarEntorno`) y, en una sesión, el del build que se ofreció.
  let entorno;
  try {
    const e = clasificarEntorno(raiz, resultado.entorno);
    if (!e.permitido) {
      const lista = e.permitidos.join(', ');
      return no('entorno', pareceProduccion(e.nombre)
        ? `el entorno del resultado («${e.nombre}») parece de producción: las misiones solo dan evidencia de un entorno de pruebas (se permite: ${lista}): no se registra.`
        : `el entorno del resultado («${e.nombre}») no es un entorno donde se permita validacion (se permite: ${lista}): no se registra.`);
    }
    entorno = e.normal;
  } catch (e) {
    return no('proyecto', e.message);
  }
  if (typeof oferta?.entorno === 'string' && oferta.entorno.trim() !== '' && oferta.entorno.trim().normalize('NFC').toLowerCase() !== entorno) {
    return no('entorno', `el resultado es del entorno «${entorno}», pero la misión que se ofreció es del entorno «${oferta.entorno.trim().normalize('NFC').toLowerCase()}»: no se registra.`);
  }

  // El resultado tiene que ser el de la comprobación de este journey, y decidido como dice §8.
  const esperadas = journey.comprobacion.flatMap((c) => ['contiene', 'no_contiene'].filter((tipo) => typeof c[tipo] === 'string').map((tipo) => ({ ancla: c.ancla, tipo, texto: c[tipo] })));
  const vistas = resultado.comprobacion;
  if (vistas.length !== esperadas.length || vistas.some((c, i) => c.ancla !== esperadas[i].ancla || c.tipo !== esperadas[i].tipo || c.texto !== esperadas[i].texto)) {
    return no('incoherente', `la comprobación del resultado no es la del journey ${id}: no se registra.`);
  }
  // `ok` no se toma de palabra: se recalcula con el tipo, el texto y lo que se vio (como lo decide el navegador), porque un archivo
  // editado a mano podría decir «aprobada» con una pantalla que no lo cumple.
  const falsa = vistas.find((c) => !okCoherente(c));
  if (falsa) return no('incoherente', `la comprobación ${falsa.ancla} figura como ${falsa.ok ? 'cumplida' : 'no cumplida'}, pero lo que se vio en pantalla dice lo contrario: no se registra.`);
  const fallida = vistas.find((c) => !c.ok);
  if (resultado.resultado !== 'no_cumple' && fallida) return no('incoherente', `el resultado dice «${resultado.resultado}» pero la comprobación ${fallida.ancla} no se cumplió: no se registra.`);
  if (resultado.resultado === 'no_cumple' && !fallida) return no('incoherente', 'el resultado dice «no_cumple» pero todas las comprobaciones se cumplieron: no se registra.');

  const fechaMs = Date.parse(resultado.fecha);
  if (fechaMs > ahora().getTime() + UN_DIA_MS) return no('fecha', `la fecha del resultado (${resultado.fecha}) está en el futuro: no se registra.`);
  // Tampoco puede ser anterior a lo que lo habilitó: la sesión que lo ofreció, o la corrida en modo test sobre este build (§7.1).
  // La fecha del resultado llega a los segundos: se compara con el segundo en que empezó la sesión o pasó la corrida.
  if (oferta?.desde !== undefined) {
    const desde = Date.parse(oferta.desde instanceof Date ? oferta.desde.toISOString() : String(oferta.desde));
    if (Number.isFinite(desde) && fechaMs < Math.floor(desde / 1000) * 1000) {
      return no('fecha', `el resultado es del ${resultado.fecha}, anterior al inicio de la sesión (${new Date(desde).toISOString()}): no se registra.`);
    }
  } else if (!oferta) {
    const corrida = leerCorrida(dirDeCorridas, id);
    const paso = Date.parse(corrida?.fecha);
    if (!Number.isFinite(paso)) return no('fecha', `la corrida en modo test de ${id} no trae una fecha válida: corré los journeys otra vez.`);
    if (fechaMs < Math.floor(paso / 1000) * 1000) {
      return no('fecha', `el resultado es del ${resultado.fecha}, anterior a la corrida en modo test que habilitó la misión (${corrida.fecha}): no se registra.`);
    }
  }

  const tipo = TIPO_DE[resultado.resultado];
  const dia = resultado.fecha.slice(0, 10);
  const contrato = { ...(tipo === 'aceptacion' ? { ruta: fuente.ruta } : {}), version: fuente.version ?? journey.contrato.version, ...(journey.contrato.req ? { req: journey.contrato.req } : {}), rn: [...journey.contrato.rn] };
  const friccion = resultado.friccion.map(({ tipo: t, limite, real }) => ({ tipo: t, limite, real }));
  const comun = { id, contrato, persona, dia, friccion };
  const normalizado = { ...resultado, entorno };
  const contenido = { aceptacion: () => textoAceptacion({ ...comun, journey, resultado: normalizado }), feedback: () => textoFeedback({ ...comun, resultado }), no_cumple: () => textoNoCumple({ ...comun, journey, entrada, resultado: normalizado, reglas, vistas, raiz }) }[tipo]();

  // Primero se comprueba que las dos carpetas (la de la evidencia y la de las marcas) queden dentro del proyecto, y recién entonces
  // se crean; después se reserva la marca de «ya registrado» (atómica) y se escribe la evidencia. Si no se puede escribir, la marca se suelta.
  const [carpeta, ext] = CARPETAS[tipo];
  for (const c of [carpeta, LIBRO]) {
    const v = verificarCarpeta(raiz, c);
    if (!v.ok) return no(v.codigo, v.motivo);
  }
  let destino;
  let libro;
  try {
    destino = crearCarpeta(raiz, carpeta);
    libro = destino.ok ? crearCarpeta(raiz, LIBRO) : destino;
  } catch (e) {
    return no('escritura', `no se pudo escribir en ${carpeta}: ${e.code ?? e.message}.`);
  }
  if (!destino.ok) return no(destino.codigo, destino.motivo);
  if (!libro.ok) return no(libro.codigo, libro.motivo);
  let marca;
  try {
    marca = reservarMarca(libro.real, claveDeResultado(resultado));
  } catch (e) {
    return no('escritura', `no se pudo escribir en ${LIBRO}: ${e.code ?? e.message}.`);
  }
  if (!marca.ok) return no('duplicado', marca.previo ? `ese resultado ya se registró en ${marca.previo}: no se registra otra vez.` : 'ese resultado ya se registró: no se registra otra vez.');

  const escrito = escribirSinPisar(destino.real, carpeta, ext, `${dia}-${id}`, contenido);
  if (!escrito.ok) {
    try { unlinkSync(marca.ruta); } catch { /* la marca era nuestra y está vacía: si no se puede soltar, el resultado queda sin registrar */ }
    return no(escrito.codigo, escrito.motivo);
  }
  try { appendFileSync(marca.ruta, `${escrito.archivo}\n`); } catch { /* la evidencia ya está escrita; la marca queda sin el nombre del archivo */ }

  const { archivo } = escrito;
  const conBcdd = tipo === 'aceptacion' && fuente.modo === 'bcdd';
  const siguiente = {
    aceptacion: conBcdd ? 'Una persona puede pasar el REQ a Entregado citando esta evidencia (CVDD no toca bcdd/).' : 'Modo propia: esta evidencia es el registro; no hay un paso en BCDD.',
    feedback: fuente.modo === 'bcdd' ? `El modo Actualizar de BCDD lo lee como fuente nueva: ${archivo}.` : `Es la fuente para revisar las reglas de ${fuente.ruta}: una persona las cambia y deja una línea en «Cambios».`,
    no_cumple: `Nada cambia en el contrato: es un bug. Abrí una tarea ODD con este reporte; trae el comando que pone el test de Playwright en rojo: ${archivo}.`,
  }[tipo];
  return {
    ok: true, tipo, archivo, journey: id, resultado: resultado.resultado, persona, siguiente,
    bcdd: conBcdd
      ? { req: journey.contrato.req, contrato: fuente.ruta, linea: `entregado: ${persona.nombre} · ${dia} · misión CVDD ${id} · ${archivo}`, vigentes: reglas.filter((r) => norm(r.estado) === 'vigente').map((r) => r.rn) }
      : null,
  };
}

function textoAceptacion({ id, contrato, persona, journey, resultado, friccion }) {
  const sello = Object.fromEntries(journey.contrato.rn.map((rn) => [rn, journey.sello[rn]]));
  return aJsonDeEvidencia({
    cvdd: 1, journey: id, contrato, sello,
    build: { commit: resultado.build, entorno: resultado.entorno },
    persona, fecha: resultado.fecha, resultado: 'aprobada',
    comprobacion: resultado.comprobacion.map(({ ancla, ok }) => ({ ancla, ok })),
    ...(friccion.length ? { friccion } : {}),
  });
}

const cabecera = ({ id, contrato, persona, dia, friccion }, extra = '') => `---\n${linea('cvdd', 1)}${linea('journey', id)}${linea('contrato', contratoYaml(contrato))}${extra}${linea('persona', personaYaml(persona))}${linea('fecha', dia)}${friccion.length ? linea('friccion', friccionYaml(friccion)) : ''}---\n`;

// §8.3. «Lo que vio» sale de lo que la pantalla mostraba en cada ancla de la comprobación: CVDD no lo interpreta.
function textoFeedback({ resultado, ...comun }) {
  const visto = [...new Map(resultado.comprobacion.map((c) => [`${c.ancla}\0${c.visto}`, c])).values()]
    .map((c) => `- ${unaLinea(c.ancla)}: ${c.visto === null ? 'no se encontró en la pantalla' : `«${unaLinea(c.visto)}»`}`);
  return `${cabecera(comun)}\n## Lo que dijo\n${citaMarkdown(resultado.cita)}\n\n## Lo que vio\n${visto.join('\n')}\n`;
}

function textoNoCumple({ id, journey, entrada, resultado, reglas, vistas, raiz, ...comun }) {
  const que = (c) => (c.tipo === 'contiene' ? 'tenía que contener' : 'no tenía que contener');
  const visto = vistas.map((c) => `- ${c.ok ? '✔' : '✖'} ${unaLinea(c.ancla)}: ${que(c)} «${unaLinea(c.texto)}»; ${c.visto === null ? 'no se encontró en la pantalla' : `se vio «${unaLinea(c.visto)}»`}`);
  const datos = JSON.stringify(journey.datos ?? {}, null, 2);
  const config = existsSync(join(raiz, 'cvdd', 'playwright.config.mjs'));
  const tituloTest = `${id} ·`;
  return [
    cabecera({ id, ...comun }, linea('build', `{ commit: ${yaml(resultado.build)}, entorno: ${yaml(resultado.entorno)} }`)),
    `# No cumple: ${id} · ${journey.titulo}`,
    '',
    'El sistema no hace lo que dice la regla. El contrato está bien: es un bug, no un cambio de requisito (docs/cvdd.md §8.1).',
    '',
    '## Regla',
    ...reglas.map((r) => `- ${r.rn}: ${r.regla}`),
    '',
    '## Lo que se esperaba',
    journey.espera,
    '',
    '## Lo que se vio',
    ...visto,
    '',
    '## Datos de prueba',
    `Los que siembra el journey antes de empezar (\`datos\` de ${entrada.archivo}):`,
    '',
    bloque('json', datos),
    '',
    '## Pasos',
    ...journey.pasos.map((p, i) => `${i + 1}. ${p.ancla} (${p.evento}): ${p.dice}`),
    '',
    '## Para ponerlo en rojo',
    `Para la tarea ODD: este comando corre el journey ${id} en modo test y tiene que fallar con la misma comprobación de arriba, antes de arreglar nada.`,
    '',
    '```sh',
    `npx playwright test -c cvdd/playwright.config.mjs --grep "${tituloTest}"`,
    '```',
    ...(config ? [] : ['', 'Este proyecto no tiene cvdd/playwright.config.mjs (docs/cvdd.md §7): usá la configuración de Playwright que corre los journeys.']),
    '',
  ].join('\n');
}

// Lo que imprime la CLI y la sesión después de registrar.
export function formatearRegistro(r) {
  const titulo = { aceptacion: 'Evidencia registrada', feedback: 'Feedback registrado', no_cumple: 'Reporte «no cumple» registrado' }[r.tipo];
  const lineas = [`✔ ${titulo}: ${r.archivo}`, `  ${r.journey} · ${r.resultado} · ${r.persona.nombre} (${r.persona.rol}, ${r.persona.organizacion})`, ''];
  if (r.bcdd) {
    lineas.push('Propuesta para BCDD (CVDD no la aplicó: la confirma una persona):', `  En la columna Fuente de ${r.bcdd.req}, en ${r.bcdd.contrato}:`, `    ${r.bcdd.linea}`);
    if (r.bcdd.vigentes.length) lineas.push(`  ${unir(r.bcdd.vigentes)} ${r.bcdd.vigentes.length === 1 ? 'está Vigente' : 'están Vigentes'}: una persona puede pasarla${r.bcdd.vigentes.length === 1 ? '' : 's'} a Acordada citando esta evidencia.`);
  } else lineas.push(`Siguiente paso: ${r.siguiente}`);
  return `${lineas.join('\n')}\n`;
}
