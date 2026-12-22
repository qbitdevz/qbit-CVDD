// Reads a BCDD contract (bcdd/contrato.md) or the standalone rules file (cvdd/reglas.md) — read-only.
// Tables are located by header name, never by column position, so BCDD can reorder or add columns.
//   Section "Reglas del negocio": ID, Regla, Estado, Fuente, optional Ejemplo (both files, same parser).
//   Section "Requisitos":         ID, Requisito, Estado, ..., Reglas (BCDD contract only).
//   Section "Cambios":            cvdd/reglas.md only, read tolerantly (any lines under the heading).
// A contract split by module (BCDD «Proyectos grandes») is an index: no rules or requirements of its own,
// links to the module contracts (`bcdd/<módulo>.md`) and a table of ID equivalences (ID anterior → ID nuevo, fixed
// format since BCDD 0.6.0).
import { readFileSync } from 'node:fs';
import { normalizar as norm } from './sello.mjs';

export class ContratoError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ContratoError';
  }
}

// Lowercase, no accents, trimmed: used to compare headers and estados. Same function as the seal's (sello.mjs),
// so the two can never drift apart.
export { norm };

const ID_RN = /(?:[A-Z]{2,}-)?RN-\d+/g;
const SIN_VALOR = /^[—–-]*$/;

function parseFrontmatter(lineas) {
  const fm = {};
  if (lineas[0]?.trim() !== '---') return { fm, resto: 0 };
  let fin = -1;
  for (let i = 1; i < lineas.length; i++) {
    if (lineas[i].trim() === '---') { fin = i; break; }
  }
  if (fin === -1) return { fm, resto: 0 };
  for (let i = 1; i < fin; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lineas[i]);
    if (!m) continue;
    let v = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
    if (/^\d+$/.test(v)) v = Number(v);
    fm[m[1]] = v === '' ? null : v;
  }
  return { fm, resto: fin + 1 };
}

function celdas(linea) {
  const t = linea.trim().replace(/^\|/, '').replace(/\|$/, '');
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

// Finds the first table under the heading whose normalized title (without numbering) is `titulo`.
// `donde` completes the error messages: «en el contrato» for BCDD, «en las reglas» for cvdd/reglas.md.
function tablaDeSeccion(lineas, titulo, desde, donde = 'el contrato') {
  let ini = -1;
  let nivel = 0;
  for (let i = desde; i < lineas.length; i++) {
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(lineas[i]);
    if (m && norm(m[2].replace(/^\d+(\.\d+)*\.?\s*/, '')) === titulo) { ini = i + 1; nivel = m[1].length; break; }
  }
  if (ini === -1) throw new ContratoError(`no encontré la sección «${titulo}» en ${donde}`);
  const filas = [];
  for (let i = ini; i < lineas.length; i++) {
    const m = /^(#{1,6})\s/.exec(lineas[i]);
    if (m && m[1].length <= nivel) break;
    if (lineas[i].trim().startsWith('|')) filas.push(lineas[i]);
    else if (filas.length) break;
  }
  if (filas.length < 2) throw new ContratoError(`la sección «${titulo}» no tiene una tabla`);
  return { cabecera: celdas(filas[0]).map(norm), filas: filas.slice(2).map(celdas) };
}

function columnas(cabecera, requeridas, seccion) {
  const idx = {};
  for (const nombre of requeridas) {
    const i = cabecera.indexOf(nombre);
    if (i === -1) throw new ContratoError(`la tabla de «${seccion}» no tiene la columna «${nombre}»`);
    idx[nombre] = i;
  }
  return idx;
}

export function esEjemploAprobado(ejemplo) {
  return ejemplo !== undefined && !/\(\s*a confirmar\s*\)\s*\.?\s*$/i.test(ejemplo);
}

const lineasDe = (texto) => String(texto).replace(/^﻿/, '').split(/\r?\n/);

// Section 3 of the BCDD contract and the rules table of cvdd/reglas.md share this parser.
function leerReglasDelNegocio(lineas, donde) {
  const t3 = tablaDeSeccion(lineas, 'reglas del negocio', 0, donde);
  const c3 = columnas(t3.cabecera, ['id', 'regla', 'estado'], 'Reglas del negocio');
  const iEj = t3.cabecera.indexOf('ejemplo');
  const rn = [];
  for (const f of t3.filas) {
    const id = (f[c3.id] ?? '').trim();
    if (!id) continue;
    const r = { id, regla: f[c3.regla] ?? '', estado: f[c3.estado] ?? '' };
    if (iEj !== -1) {
      const e = (f[iEj] ?? '').trim();
      if (!SIN_VALOR.test(e)) {
        r.ejemplo = e;
        r.ejemploAprobado = esEjemploAprobado(e);
      }
    }
    rn.push(r);
  }
  return rn;
}

// Frontmatter of a contract file (also of the index of a split contract, which has no sections to parse).
export function parseEncabezado(texto) {
  return parseFrontmatter(lineasDe(texto)).fm;
}

export function parseContrato(texto) {
  const lineas = lineasDe(texto);
  const { fm } = parseFrontmatter(lineas);
  const rn = leerReglasDelNegocio(lineas, 'el contrato');

  const t4 = tablaDeSeccion(lineas, 'requisitos', 0);
  const c4 = columnas(t4.cabecera, ['id', 'requisito', 'estado', 'reglas'], 'Requisitos');
  const req = [];
  for (const f of t4.filas) {
    const id = (f[c4.id] ?? '').trim();
    if (!id) continue;
    req.push({
      id,
      requisito: f[c4.requisito] ?? '',
      estado: f[c4.estado] ?? '',
      reglas: (f[c4.reglas] ?? '').match(ID_RN) ?? [],
    });
  }

  return { bcdd: fm.bcdd ?? null, version: fm.version ?? null, estado: fm.estado ?? null, rn, req };
}

// The «Cambios» section of cvdd/reglas.md: `null` when the heading is missing; otherwise the non-empty
// lines under it (whatever their shape: list, table or prose).
function seccionCambios(lineas) {
  let nivel = 0;
  let ini = -1;
  for (let i = 0; i < lineas.length; i++) {
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(lineas[i]);
    if (m && norm(m[2].replace(/^\d+(\.\d+)*\.?\s*/, '')) === 'cambios') { ini = i + 1; nivel = m[1].length; break; }
  }
  if (ini === -1) return null;
  const out = [];
  for (let i = ini; i < lineas.length; i++) {
    const m = /^(#{1,6})\s/.exec(lineas[i]);
    if (m && m[1].length <= nivel) break;
    if (lineas[i].trim()) out.push(lineas[i].trim());
  }
  return out;
}

// cvdd/reglas.md: frontmatter `cvdd-reglas: 1` and `version: N`, the rules table of BCDD section 3, «## Cambios».
export function parseReglas(texto) {
  const lineas = lineasDe(texto);
  const { fm } = parseFrontmatter(lineas);
  return {
    marca: fm['cvdd-reglas'] ?? null,
    version: fm.version ?? null,
    rn: leerReglasDelNegocio(lineas, 'las reglas'),
    cambios: seccionCambios(lineas),
  };
}

// The index of a contract split by module: no «Reglas del negocio» section but links to `.md` files.
// Returns { modulos } (relative paths of the linked files, in order, without repeats) or null when it is not an index.
export function leerIndice(texto) {
  const lineas = lineasDe(texto);
  if (lineas.some((l) => /^#{1,6}\s/.test(l) && norm(l.replace(/^#+\s+/, '').replace(/^\d+(\.\d+)*\.?\s*/, '')) === 'reglas del negocio')) return null;
  const modulos = [];
  for (const l of lineas) {
    for (const m of l.matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g)) {
      const ruta = m[1].replace(/^\.\//, '');
      // Solo rutas relativas y dentro de la carpeta del contrato: el contrato es un dato, no una orden de leer otra cosa.
      if (/^[a-z][a-z0-9+.-]*:/i.test(ruta) || ruta.startsWith('/') || ruta.split('/').includes('..')) continue;
      if (!modulos.includes(ruta)) modulos.push(ruta);
    }
  }
  return modulos.length ? { modulos } : null;
}

// Table of ID equivalences of a split contract, in the FIXED format of BCDD 0.6.0 (references/redaccion.md,
// «Proyectos grandes»). Same rules as BCDD's lint.mjs (readEquivalences) and cobertura.mjs (equivalences):
//   - the first table under the heading «Equivalencias de ID» / «ID equivalences» (any level, optional numbering,
//     compared lowercase and without accents), outside code blocks and HTML comments;
//   - columns «ID anterior | ID nuevo» / «Previous ID | New ID» (same comparison); no other names are accepted;
//   - a row is usable when both cells (backticks removed) are IDs of the same kind (rule→rule, requirement→requirement)
//     and old ≠ new; for a repeated old ID the first row wins; there is no chaining (A→B, B→C does not make A→C).
// Returns { mapa: Map old ID → new ID, malformada }. `malformada` is true when the section exists but is not valid
// (wrong columns, no table, a bad row or a repeated old ID): BCDD's lint reports it, CVDD only reports that it is
// broken and keeps using the valid rows. `null` map semantics: no section → empty map, not malformed.
const TITULOS_EQUIVALENCIAS = ['equivalencias de id', 'id equivalences'];
const ID_REGLA = /^([A-Z]{2,5}-)?RN-\d+$/;
const ID_REQUISITO = /^([A-Z]{2,5}-)?REQ-\d+$/;
const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function leerEquivalencias(texto) {
  const mapa = new Map();
  const ls = String(texto)
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---/, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/);
  const nivel = (l) => /^(#{1,6})\s+\S/.exec(l)?.[1].length ?? 0;
  const en = ls.findIndex((l) => nivel(l) && TITULOS_EQUIVALENCIAS.includes(sinTildes(l.replace(/^#+\s+/, '').replace(/^\d+\.\s*/, ''))));
  if (en < 0) return { mapa, malformada: false };
  let fin = ls.length;
  for (let i = en + 1; i < ls.length; i++) if (nivel(ls[i]) && nivel(ls[i]) <= nivel(ls[en])) { fin = i; break; }
  const cuerpo = ls.slice(en + 1, fin);
  const ini = cuerpo.findIndex((l) => /^\s*\|/.test(l));
  const filas = [];
  for (let i = ini; ini >= 0 && i < cuerpo.length && /^\s*\|/.test(cuerpo[i]); i++) {
    const cs = cuerpo[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!cs.every((c) => /^:?-{2,}:?$/.test(c))) filas.push(cs);
  }
  const nombres = (filas[0] ?? []).map((h) => sinTildes(h).replace(/\s+/g, ' '));
  const iViejo = nombres.findIndex((n) => ['id anterior', 'previous id'].includes(n));
  const iNuevo = nombres.findIndex((n) => ['id nuevo', 'new id'].includes(n));
  if (iViejo < 0 || iNuevo < 0 || iViejo === iNuevo) return { mapa, malformada: true };
  let malformada = false;
  const vistos = new Set();
  for (const f of filas.slice(1)) {
    const viejo = (f[iViejo] ?? '').replace(/`/g, '').trim();
    const nuevo = (f[iNuevo] ?? '').replace(/`/g, '').trim();
    const mismoTipo = (ID_REGLA.test(viejo) && ID_REGLA.test(nuevo)) || (ID_REQUISITO.test(viejo) && ID_REQUISITO.test(nuevo));
    if (!mismoTipo || viejo === nuevo || vistos.has(viejo)) malformada = true;
    vistos.add(viejo);
    if (mismoTipo && viejo !== nuevo && !mapa.has(viejo)) mapa.set(viejo, nuevo);
  }
  return { mapa, malformada };
}

export function leerContrato(ruta) {
  let texto;
  try {
    texto = readFileSync(ruta, 'utf8');
  } catch {
    throw new ContratoError(`no pude leer el contrato ${ruta}`);
  }
  return parseContrato(texto);
}
