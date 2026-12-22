// Fuente de reglas de un proyecto (docs/cvdd.md §4.1 y «Fuente de reglas»): un solo cargador para los
// dos modos de `fuente:` en cvdd.yaml, así `lint` y `sellar` no saben de dónde salen las reglas.
//   tipo: bcdd    → el contrato BCDD (bcdd/contrato.md): reglas, requisitos, versión y estado.
//   tipo: propia  → cvdd/reglas.md: las mismas reglas (misma tabla), versión, sin requisitos ni estado.
// El sello no vive acá: sigue en sello.mjs y vale igual para los dos modos.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContrato, parseReglas, ContratoError, norm } from './contrato.mjs';
import { RUTA_CONFIG } from './journey.mjs';

export const ESTADOS_PROPIA = ['Acordada', 'A confirmar', 'Descartada'];

// Cómo se nombra la fuente en los mensajes de cada modo.
const NOMBRES = {
  bcdd: { en: 'el contrato', leer: 'el contrato' },
  propia: { en: 'las reglas', leer: 'las reglas' },
};

// Devuelve { fuente } o, si no se puede usar, { problema: { archivo, mensaje } } (mensaje sin punto final).
// `fuente`: { modo, ruta, en, version, estado, borrador, reglas: Map, rn: [], requisitos: Map, req: [], cambios, problemas }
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
    return { fuente: tipo === 'bcdd' ? desdeContrato(texto, ruta) : desdeReglas(texto, ruta) };
  } catch (e) {
    if (!(e instanceof ContratoError)) throw e;
    return { problema: { archivo: ruta, mensaje: e.message } };
  }
}

function desdeContrato(texto, ruta) {
  const c = parseContrato(texto);
  return {
    modo: 'bcdd',
    ruta,
    en: NOMBRES.bcdd.en,
    version: c.version,
    estado: c.estado,
    borrador: norm(c.estado ?? '') === 'borrador',
    reglas: new Map(c.rn.map((r) => [r.id, r])),
    rn: c.rn,
    requisitos: new Map(c.req.map((q) => [q.id, q])),
    req: c.req,
    cambios: null,
    problemas: [],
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
    cambios: r.cambios,
    problemas,
  };
}
