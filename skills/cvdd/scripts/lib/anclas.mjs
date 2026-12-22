// Busca los data-cvdd-id del código de la aplicación (docs/cvdd.md §5.2, §11.3).
// Reconoce `data-cvdd-id="x"`, `data-cvdd-id='x'`, `data-cvdd-id={"x"}` (JSX) y
// `'data-cvdd-id': 'x'` (objetos JS). Los ID armados en tiempo de ejecución no se detectan.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const EXTENSIONES = new Set([
  '.html', '.htm', '.xhtml', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.vue', '.svelte',
  '.astro', '.php', '.erb', '.ejs', '.hbs', '.twig', '.cshtml', '.razor',
]);
const IGNORAR = new Set(['node_modules', '.git', 'test-results', 'playwright-report']);
const IGNORAR_EN_RAIZ = new Set(['cvdd', 'bcdd']); // al buscar en todo el proyecto
const RE_ANCLA = /data-cvdd-id["']?\s*[=:]\s*\{?\s*["'`]([^"'`\s]+)["'`]/g;

function recorrer(dir, esRaiz, hallados) {
  for (const nombre of readdirSync(dir).sort()) {
    if (IGNORAR.has(nombre) || (esRaiz && IGNORAR_EN_RAIZ.has(nombre))) continue;
    const abs = join(dir, nombre);
    const st = statSync(abs);
    if (st.isDirectory()) recorrer(abs, false, hallados);
    else if (EXTENSIONES.has(extname(nombre).toLowerCase())) {
      for (const m of readFileSync(abs, 'utf8').matchAll(RE_ANCLA)) hallados.add(m[1]);
    }
  }
}

// carpetas: rutas relativas a `raiz`. Devuelve { anclas: Set, faltantes: carpetas que no existen }.
export function buscarAnclas(raiz, carpetas) {
  const anclas = new Set();
  const faltantes = [];
  for (const c of carpetas) {
    const abs = join(raiz, c);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      faltantes.push(c);
      continue;
    }
    recorrer(abs, c === '.', anclas);
  }
  return { anclas, faltantes };
}
