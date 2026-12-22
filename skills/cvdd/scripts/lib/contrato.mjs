// Reads a BCDD contract (bcdd/contrato.md) — read-only. Tables are located by header
// name, never by column position, so BCDD can reorder or add columns.
//   Section "Reglas del negocio": ID, Regla, Estado, Fuente, optional Ejemplo.
//   Section "Requisitos":         ID, Requisito, Estado, ..., Reglas.
import { readFileSync } from 'node:fs';

export class ContratoError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ContratoError';
  }
}

// Lowercase, no accents, trimmed: used to compare headers and estados.
export function norm(texto) {
  return String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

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
function tablaDeSeccion(lineas, titulo, desde) {
  let ini = -1;
  let nivel = 0;
  for (let i = desde; i < lineas.length; i++) {
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(lineas[i]);
    if (m && norm(m[2].replace(/^\d+(\.\d+)*\.?\s*/, '')) === titulo) { ini = i + 1; nivel = m[1].length; break; }
  }
  if (ini === -1) throw new ContratoError(`no encontré la sección «${titulo}» en el contrato`);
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

export function parseContrato(texto) {
  const lineas = String(texto).replace(/^﻿/, '').split(/\r?\n/);
  const { fm } = parseFrontmatter(lineas);

  const t3 = tablaDeSeccion(lineas, 'reglas del negocio', 0);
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

export function leerContrato(ruta) {
  let texto;
  try {
    texto = readFileSync(ruta, 'utf8');
  } catch {
    throw new ContratoError(`no pude leer el contrato ${ruta}`);
  }
  return parseContrato(texto);
}
