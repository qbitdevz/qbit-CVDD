// Minimal YAML subset parser for CVDD (zero dependencies).
//
// Supported subset (enough for docs/cvdd.md §4.1, §5 and Annex A.2):
//   - Block mappings (`key: value`, `key:` + indented block) and block sequences
//     (`- item`), nested to any depth. A sequence may sit at the same indent as its key.
//   - Sequence items that are scalars, flow collections, nested sequences or mappings
//     (`- ancla: x` followed by more keys aligned with `ancla`).
//   - Single-line flow mappings `{ a: 1, b: "x" }` and flow sequences `[a, b]`,
//     nested freely, trailing comma allowed.
//   - Scalars: plain, "double-quoted" (escapes \" \\ \/ \n \t \r \uXXXX),
//     'single-quoted' ('' for a quote), integers, decimals, true/false, null/~ and
//     empty values (null).
//   - `#` comments at the start of a line or after whitespace, outside quotes.
//   - Unicode text (« », tildes, ñ) everywhere.
// Rejected with an error that names the line number (YamlError.line):
//   - tab characters anywhere on a line;
//   - anchors, aliases and tags (`&a`, `*a`, `!tag`);
//   - block scalars (`|`, `>`) and any multi-line scalar (plain continuation lines,
//     quotes or flow collections that are not closed on the same line);
//   - document markers (`---`, `...`), duplicate keys and unexpected indentation.

export class YamlError extends Error {
  constructor(line, detalle) {
    super(`línea ${line}: ${detalle}`);
    this.name = 'YamlError';
    this.line = line;
    this.detalle = detalle;
  }
}

function stripComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const prev = i === 0 ? '' : raw[i - 1];
    if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) {
        if (quote === "'" && raw[i + 1] === "'") i++;
        else quote = null;
      }
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(prev))) {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(prev))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function resolvePlain(t) {
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~' || t === '') return null;
  if (/^-?(0|[1-9]\d*)$/.test(t) || /^-?(0|[1-9]\d*)\.\d+$/.test(t)) return Number(t);
  return t;
}

function checkPlainStart(t, n) {
  const c = t[0];
  if (c === '&' || c === '*') throw new YamlError(n, 'anclas y alias de YAML no están soportados');
  if (c === '!') throw new YamlError(n, 'las etiquetas (tags) de YAML no están soportadas');
  if (c === '|' || c === '>') throw new YamlError(n, 'los escalares de bloque (| y >) no están soportados');
}

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', n: '\n', t: '\t', r: '\r' };

// Parses a quoted scalar starting at s[i]; returns { value, end } (end = index after the closing quote).
function parseQuoted(s, i, n) {
  const quote = s[i];
  let out = '';
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (quote === '"' && c === '\\') {
      const e = s[j + 1];
      if (e === 'u') {
        const hex = s.slice(j + 2, j + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new YamlError(n, 'escape \\u inválido');
        out += String.fromCharCode(parseInt(hex, 16));
        j += 5;
      } else if (e !== undefined && Object.hasOwn(ESCAPES, e)) {
        out += ESCAPES[e];
        j += 1;
      } else {
        throw new YamlError(n, `escape inválido «\\${e ?? ''}»`);
      }
    } else if (c === quote) {
      if (quote === "'" && s[j + 1] === "'") {
        out += "'";
        j += 1;
      } else {
        return { value: out, end: j + 1 };
      }
    } else {
      out += c;
    }
  }
  throw new YamlError(n, 'comilla sin cerrar (los escalares multilínea no están soportados)');
}

function parseFlow(s, n) {
  const st = { i: 0 };
  const skip = () => { while (st.i < s.length && s[st.i] === ' ') st.i++; };
  const unclosed = () => new YamlError(n, 'colección de flujo sin cerrar en la misma línea (las colecciones multilínea no están soportadas)');

  function plain(stops) {
    const start = st.i;
    while (st.i < s.length && !stops.includes(s[st.i])) st.i++;
    const t = s.slice(start, st.i).trim();
    if (t === '') throw new YamlError(n, 'valor vacío en colección de flujo');
    checkPlainStart(t, n);
    if (/:(\s|$)/.test(t)) throw new YamlError(n, 'mapeo anidado sin llaves no soportado en colección de flujo');
    return resolvePlain(t);
  }

  function value() {
    skip();
    if (st.i >= s.length) throw unclosed();
    const c = s[st.i];
    if (c === '{') return map();
    if (c === '[') return seq();
    if (c === '"' || c === "'") {
      const q = parseQuoted(s, st.i, n);
      st.i = q.end;
      return q.value;
    }
    return plain(',]}');
  }

  function map() {
    st.i++;
    const out = {};
    skip();
    if (s[st.i] === '}') { st.i++; return out; }
    for (;;) {
      skip();
      if (st.i >= s.length) throw unclosed();
      let name;
      if (s[st.i] === '"' || s[st.i] === "'") {
        const q = parseQuoted(s, st.i, n);
        st.i = q.end;
        name = q.value;
      } else {
        const start = st.i;
        while (
          st.i < s.length &&
          !(s[st.i] === ':' && (s[st.i + 1] === ' ' || st.i + 1 >= s.length)) &&
          !',{}[]'.includes(s[st.i])
        ) st.i++;
        name = s.slice(start, st.i).trim();
        if (name === '') throw new YamlError(n, 'clave vacía en colección de flujo');
        checkPlainStart(name, n);
      }
      skip();
      if (s[st.i] !== ':') throw new YamlError(n, `se esperaba «:» después de la clave «${name}»`);
      st.i++;
      skip();
      if (name === '__proto__') throw new YamlError(n, 'clave no permitida');
      if (Object.hasOwn(out, name)) throw new YamlError(n, `clave repetida «${name}»`);
      if (s[st.i] === ',' || s[st.i] === '}') out[name] = null;
      else out[name] = value();
      skip();
      if (s[st.i] === ',') {
        st.i++;
        skip();
        if (s[st.i] === '}') { st.i++; return out; }
        continue;
      }
      if (s[st.i] === '}') { st.i++; return out; }
      if (st.i >= s.length) throw unclosed();
      throw new YamlError(n, 'se esperaba «,» o «}»');
    }
  }

  function seq() {
    st.i++;
    const out = [];
    skip();
    if (s[st.i] === ']') { st.i++; return out; }
    for (;;) {
      out.push(value());
      skip();
      if (s[st.i] === ',') {
        st.i++;
        skip();
        if (s[st.i] === ']') { st.i++; return out; }
        continue;
      }
      if (s[st.i] === ']') { st.i++; return out; }
      if (st.i >= s.length) throw unclosed();
      throw new YamlError(n, 'se esperaba «,» o «]»');
    }
  }

  const v = value();
  skip();
  if (st.i < s.length) throw new YamlError(n, 'texto inesperado después de la colección');
  return v;
}

function parseInline(str, n) {
  const t = str.trim();
  if (t === '') return null;
  const c = t[0];
  if (c === '{' || c === '[') return parseFlow(t, n);
  if (c === '"' || c === "'") {
    const q = parseQuoted(t, 0, n);
    if (t.slice(q.end).trim() !== '') throw new YamlError(n, 'texto inesperado después de las comillas');
    return q.value;
  }
  checkPlainStart(t, n);
  if (/:(\s|$)/.test(t)) throw new YamlError(n, 'mapeo anidado en una línea no soportado: usá una línea por clave');
  return resolvePlain(t);
}

// Returns { name, rest } when `text` is a `key: value` line, otherwise null.
function keyMatch(text, n) {
  const c = text[0];
  if (c === '{' || c === '[') return null;
  if (c === '"' || c === "'") {
    const q = parseQuoted(text, 0, n);
    const after = text.slice(q.end);
    const m = /^\s*:(\s+|$)/.exec(after);
    if (!m) return null;
    return { name: q.value, rest: after.slice(m[0].length) };
  }
  const m = /:(\s|$)/.exec(text);
  if (!m || m.index === 0) return null;
  const name = text.slice(0, m.index).trim();
  checkPlainStart(name, n);
  return { name, rest: text.slice(m.index + 1).trim() };
}

const isSeqItem = (text) => text === '-' || text.startsWith('- ');

export function parseYaml(text) {
  const raw = String(text).replace(/^﻿/, '').split(/\r?\n/);
  const lines = [];
  raw.forEach((line, idx) => {
    const n = idx + 1;
    if (line.includes('\t')) throw new YamlError(n, 'las tabulaciones no están permitidas (usá espacios)');
    const content = stripComment(line).replace(/\s+$/, '');
    if (content.trim() === '') return;
    const indent = content.length - content.trimStart().length;
    const t = content.trim();
    if (t === '---' || t === '...' || t.startsWith('--- ')) {
      throw new YamlError(n, 'los marcadores de documento no están soportados');
    }
    lines.push({ n, indent, text: t });
  });
  if (lines.length === 0) return null;

  let p = 0;

  const multiline = (l) => new YamlError(l.n, 'escalar multilínea no soportado (cada valor va en una sola línea)');

  function endCheck(indent) {
    if (p < lines.length && lines[p].indent > indent) {
      throw new YamlError(lines[p].n, 'indentación inesperada');
    }
  }

  function parseBlock(indent) {
    const l = lines[p];
    if (isSeqItem(l.text)) return parseSeq(indent);
    if (keyMatch(l.text, l.n)) return parseMap(indent);
    p++;
    return parseInline(l.text, l.n);
  }

  function parseSeq(indent) {
    const out = [];
    while (p < lines.length && lines[p].indent === indent && isSeqItem(lines[p].text)) {
      const l = lines[p];
      const rest = l.text.slice(1);
      const trimmed = rest.trimStart();
      if (trimmed === '') {
        p++;
        const nx = lines[p];
        out.push(nx && nx.indent > indent ? parseBlock(nx.indent) : null);
      } else if (isSeqItem(trimmed) || keyMatch(trimmed, l.n)) {
        const col = indent + 1 + (rest.length - trimmed.length);
        lines[p] = { n: l.n, indent: col, text: trimmed };
        out.push(parseBlock(col));
      } else {
        p++;
        out.push(parseInline(trimmed, l.n));
        if (p < lines.length && lines[p].indent > indent) throw multiline(lines[p]);
      }
    }
    endCheck(indent);
    return out;
  }

  function parseMap(indent) {
    const out = {};
    while (p < lines.length && lines[p].indent === indent) {
      const l = lines[p];
      const kv = keyMatch(l.text, l.n);
      if (!kv) throw new YamlError(l.n, 'se esperaba «clave: valor»');
      if (kv.name === '__proto__') throw new YamlError(l.n, 'clave no permitida');
      if (Object.hasOwn(out, kv.name)) throw new YamlError(l.n, `clave repetida «${kv.name}»`);
      p++;
      let value;
      if (kv.rest === '') {
        const nx = lines[p];
        if (nx && nx.indent > indent) value = parseBlock(nx.indent);
        else if (nx && nx.indent === indent && isSeqItem(nx.text)) value = parseSeq(indent);
        else value = null;
      } else {
        value = parseInline(kv.rest, l.n);
        if (p < lines.length && lines[p].indent > indent) throw multiline(lines[p]);
      }
      out[kv.name] = value;
    }
    endCheck(indent);
    return out;
  }

  const v = parseBlock(lines[0].indent);
  if (p < lines.length) throw new YamlError(lines[p].n, 'indentación inesperada');
  return v;
}
