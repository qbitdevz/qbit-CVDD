// Fuente de reglas de un proyecto (docs/cvdd.md §4.1 y «Fuente de reglas»): un solo cargador para los
// dos modos de `fuente:` en cvdd.yaml, así `lint` y `sellar` no saben de dónde salen las reglas.
//   tipo: bcdd    → el contrato BCDD (bcdd/contrato.md): reglas, requisitos, versión y estado. Si BCDD lo dividió por
//                   módulo, el contrato es un índice: las reglas y requisitos salen de los módulos que enlaza y su tabla
//                   de equivalencias (ID anterior → ID nuevo, formato fijo de BCDD 0.6.0) permite resolver los ID viejos de un journey.
//   tipo: propia  → cvdd/reglas.md: las mismas reglas (misma tabla), versión, sin requisitos ni estado.
// El sello no vive acá: sigue en sello.mjs y vale igual para los dos modos.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { posix } from 'node:path';
import { leerEquivalencias, leerIndice, parseContrato, parseEncabezado, parseReglas, ContratoError, norm } from './contrato.mjs';
import { RUTA_CONFIG } from './journey.mjs';

export const ESTADOS_PROPIA = ['Acordada', 'A confirmar', 'Descartada'];

// Cómo se nombra la fuente en los mensajes de cada modo.
const NOMBRES = {
  bcdd: { en: 'el contrato', leer: 'el contrato' },
  propia: { en: 'las reglas', leer: 'las reglas' },
};

// Devuelve { fuente } o, si no se puede usar, { problema: { archivo, mensaje } } (mensaje sin punto final).
// `fuente`: { modo, ruta, en, version, estado, borrador, reglas: Map, rn: [], requisitos: Map, req: [], equivalencias: Map,
//   cambios, problemas, archivos }  (`equivalencias`: ID anterior → ID nuevo de la tabla de BCDD; vacío en modo propia.
//   `archivos`: [{ ruta, texto, indice }] lo que se leyó —el contrato, y los módulos si está dividido—, para leer sus Cambios.)
// (`cambios`: líneas de «## Cambios» en modo propia, null en bcdd o si falta la sección.)
// `problemas` son errores del archivo que no impiden revisar los journeys: { archivo, mensaje }.
export function cargarFuente(raiz, config) {
  const { tipo, ruta } = config.fuente;
  const nombre = NOMBRES[tipo];
  let texto;
  try {
    texto = readFileSync(join(raiz, ruta), 'utf8');
  } catch {
    return { problema: { archivo: RUTA_CONFIG, mensaje: `no pude leer ${nombre.leer} ${ruta}` } };
  }
  try {
    if (tipo !== 'bcdd') return { fuente: { ...desdeReglas(texto, ruta), archivos: [{ ruta, texto, indice: false }] } };
    const indice = leerIndice(texto);
    const modulos = [];
    const archivos = [{ ruta, texto, indice: Boolean(indice) }];
    for (const modulo of indice?.modulos ?? []) {
      const rutaModulo = posix.join(posix.dirname(ruta), modulo);
      let textoModulo;
      try {
        textoModulo = readFileSync(join(raiz, rutaModulo), 'utf8');
      } catch {
        return { problema: { archivo: RUTA_CONFIG, mensaje: `no pude leer el módulo ${rutaModulo}` } };
      }
      // Solo cuentan los enlaces a contratos BCDD (`bcdd: 1`); cualquier otro .md enlazado no es un módulo.
      if (parseEncabezado(textoModulo).bcdd !== 1) continue;
      try {
        modulos.push(parseContrato(textoModulo));
        archivos.push({ ruta: rutaModulo, texto: textoModulo, indice: false });
      } catch (e) {
        if (e instanceof ContratoError) return { problema: { archivo: rutaModulo, mensaje: e.message } };
        throw e;
      }
    }
    return { fuente: { ...desdeContrato(texto, ruta, indice ? modulos : null), archivos } };
  } catch (e) {
    if (!(e instanceof ContratoError)) throw e;
    return { problema: { archivo: ruta, mensaje: e.message } };
  }
}

// `modulos`: los contratos ya leídos de un contrato dividido por módulo (el archivo es entonces un índice); null si no.
function desdeContrato(texto, ruta, modulos) {
  const c = modulos
    ? { ...parseEncabezado(texto), rn: modulos.flatMap((m) => m.rn), req: modulos.flatMap((m) => m.req) }
    : parseContrato(texto);
  const { mapa: equivalencias, malformada } = leerEquivalencias(texto);
  return {
    modo: 'bcdd',
    ruta,
    en: NOMBRES.bcdd.en,
    version: c.version ?? null,
    estado: c.estado ?? null,
    borrador: norm(c.estado ?? '') === 'borrador',
    reglas: new Map(c.rn.map((r) => [r.id, r])),
    rn: c.rn,
    requisitos: new Map(c.req.map((q) => [q.id, q])),
    req: c.req,
    equivalencias,
    cambios: null,
    // BCDD 0.6.0 fija el formato de la tabla y su lint la valida: acá solo se avisa que está rota y se usan las filas válidas.
    problemas: malformada ? [{ archivo: ruta, mensaje: 'la tabla «Equivalencias de ID» no cumple el formato fijo de BCDD 0.6.0 y CVDD ignora lo que no entiende: corregila con el lint de BCDD (scripts/lint.mjs)' }] : [],
  };
}

function desdeReglas(texto, ruta) {
  const r = parseReglas(texto);
  const problemas = [];
  const P = (mensaje) => problemas.push({ archivo: ruta, mensaje });
  if (r.marca !== 1) P('falta «cvdd-reglas: 1» en el encabezado del archivo');
  if (r.version === null) P('falta «version» (un número entero, 1 o más) en el encabezado del archivo');
  else if (!Number.isInteger(r.version) || r.version < 1) {
    P(`«version» tiene que ser un número entero, 1 o más (dice «${r.version}»)`);
  }
  const validos = ESTADOS_PROPIA.map(norm);
  for (const regla of r.rn) {
    if (!validos.includes(norm(regla.estado))) {
      P(`${regla.id} tiene el estado «${regla.estado}»; los estados son ${ESTADOS_PROPIA.slice(0, -1).join(', ')} o ${ESTADOS_PROPIA.at(-1)}`);
    }
  }
  if (r.cambios === null) P('falta la sección «Cambios»: cada cambio de una regla deja una línea ahí');
  return {
    modo: 'propia',
    ruta,
    en: NOMBRES.propia.en,
    version: r.version,
    estado: null,
    borrador: false,
    reglas: new Map(r.rn.map((x) => [x.id, x])),
    rn: r.rn,
    requisitos: new Map(),
    req: [],
    equivalencias: new Map(),
    cambios: r.cambios,
    problemas,
  };
}

// Busca un ID en la fuente. Si no está, lo busca en la tabla de equivalencias de BCDD (solo modo bcdd).
// Devuelve { item } si existe tal cual, { item, nuevo } si es un ID viejo que la tabla pasa a `nuevo` (y `nuevo` existe),
// o null si no existe ni en el contrato ni en la tabla.
function resolver(mapa, equivalencias, id) {
  const directo = mapa.get(id);
  if (directo) return { item: directo };
  const nuevo = equivalencias.get(id);
  const item = nuevo === undefined ? undefined : mapa.get(nuevo);
  return item ? { item, nuevo } : null;
}

export const resolverRegla = (fuente, id) => resolver(fuente.reglas, fuente.equivalencias, id);
export const resolverRequisito = (fuente, id) => resolver(fuente.requisitos, fuente.equivalencias, id);
