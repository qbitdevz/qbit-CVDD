// Lo que el agente ingenuo puede hacer (docs/cvdd.md §11.1): un conjunto cerrado de acciones resueltas por rol + nombre accesible
// (clic, elegir una opción por su texto visible, escribir un texto que la tarea pide, «me rindo», «terminé»). Cualquier otra cosa se
// rechaza y cuenta como duda. Los resultados que se le devuelven al modelo son textos de CVDD: nunca el error de Playwright, un selector
// ni si la acción era «el paso correcto».
import { ROLES_CLIC, ROLES_LISTA, ROLES_TEXTO } from './prompt.mjs';
import { unaLinea } from './texto.mjs';

export const NOMBRES_DE_ACCION = ['clic', 'elegir_opcion', 'escribir_texto', 'me_rindo', 'termine'];
const MAX_NOMBRE = 200;

// Cómo se nombra cada rol al describir una acción: [artículo, nombre].
const ROL_ES = {
  button: ['el', 'botón'], link: ['el', 'enlace'], checkbox: ['la', 'casilla'], radio: ['la', 'opción de radio'], tab: ['la', 'pestaña'],
  menuitem: ['el', 'elemento de menú'], switch: ['el', 'interruptor'], option: ['la', 'opción'], combobox: ['la', 'lista desplegable'],
  listbox: ['la', 'lista'], textbox: ['el', 'campo de texto'], searchbox: ['el', 'campo de búsqueda'], spinbutton: ['el', 'campo numérico'],
};
const rolEs = (rol) => (ROL_ES[rol] ?? ['el', 'elemento']).join(' ');

const normal = (s) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const esAlfanum = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
// `texto` aparece en alguna de las fuentes como palabra o número entero (no dentro de «$50.000» ni de «Almacén»), sin importar
// mayúsculas ni espacios de más.
function aparece(texto, fuentes) {
  const t = normal(texto);
  if (!t) return false;
  for (const f of fuentes.map(normal)) {
    for (let i = f.indexOf(t); i !== -1; i = f.indexOf(t, i + 1)) {
      const antes = f[i - 1];
      const despues = f[i + t.length];
      const sigue = esAlfanum(despues) || ((despues === '.' || despues === ',') && esAlfanum(f[i + t.length + 1]));
      const viene = esAlfanum(antes) || ((antes === '.' || antes === ',') && esAlfanum(f[i - 2]));
      if (esAlfanum(t[0]) && viene) continue;
      if (esAlfanum(t.at(-1)) && sigue) continue;
      return true;
    }
  }
  return false;
}

const texto = (v) => (typeof v === 'string' && v.trim() !== '' && v.trim().length <= MAX_NOMBRE ? v.trim() : null);

// → { ok: true, tipo, rol?, nombre?, opcion?, texto?, motivoModelo, descripcion } o { ok: false, descripcion, resultado }.
// `textos`: lo que se le dijo al modelo (textosParaElAgente): lo único que puede escribir.
export function validarAccion(accion, { textos }) {
  const tipo = typeof accion?.nombre === 'string' ? accion.nombre : null;
  const e = accion?.entrada !== null && typeof accion?.entrada === 'object' && !Array.isArray(accion.entrada) ? accion.entrada : null;
  if (!NOMBRES_DE_ACCION.includes(tipo)) {
    return { ok: false, descripcion: unaLinea(String(accion?.nombre ?? '(sin nombre)'), 60), resultado: `no es una acción válida (las acciones son: ${NOMBRES_DE_ACCION.join(', ')})` };
  }
  const motivoModelo = unaLinea(e?.motivo);
  if (tipo === 'me_rindo') return { ok: true, tipo, motivoModelo, descripcion: 'Rendirse' };
  if (tipo === 'termine') return { ok: true, tipo, motivoModelo, descripcion: 'Dar la tarea por terminada' };

  const roles = tipo === 'clic' ? ROLES_CLIC : tipo === 'elegir_opcion' ? ROLES_LISTA : ROLES_TEXTO;
  const rol = typeof e?.rol === 'string' && roles.includes(e.rol) ? e.rol : null;
  const nombre = texto(e?.nombre);
  const invalida = (que) => ({ ok: false, descripcion: tipo, resultado: `no es una acción válida (${que})` });
  if (!rol || !nombre) return invalida(`${tipo} pide el rol del elemento (${roles.join(', ')}) y su nombre, tal como se ven en la pantalla`);

  const que = unaLinea(nombre, 80);
  if (tipo === 'clic') return { ok: true, tipo, rol, nombre, motivoModelo, descripcion: `Clic en ${rolEs(rol)} «${que}»` };
  if (tipo === 'elegir_opcion') {
    const opcion = texto(e.opcion);
    if (!opcion) return invalida('elegir_opcion pide el texto de la opción');
    return { ok: true, tipo, rol, nombre, opcion, motivoModelo, descripcion: `Elegir «${unaLinea(opcion, 80)}» en ${rolEs(rol)} «${que}»` };
  }
  const escrito = texto(e.texto);
  if (!escrito) return invalida('escribir_texto pide el texto a escribir');
  const descripcion = `Escribir «${unaLinea(escrito, 80)}» en ${rolEs(rol)} «${que}»`;
  const permitidas = [textos.titulo, ...textos.dice, textos.espera];
  if (!aparece(escrito, permitidas)) return { ok: false, descripcion, resultado: 'no permitido (solo podés escribir textos que la tarea te pide)' };
  return { ok: true, tipo, rol, nombre, texto: escrito, motivoModelo, descripcion };
}

// Se evalúa en la página sobre el elemento elegido: la ancla de CVDD que le corresponde (la suya, la de un ancestro o la de un
// descendiente) entre las de los pasos del journey, o null. El modelo nunca la ve: es CVDD quien sabe qué paso era.
function anclaDe(el, anclas) {
  const atributo = 'data-cvdd-id';
  const de = (n) => (n && anclas.includes(n.getAttribute(atributo)) ? n.getAttribute(atributo) : null);
  const propia = de(el) ?? de(el.closest(`[${atributo}]`));
  if (propia) return propia;
  for (const n of el.querySelectorAll(`[${atributo}]`)) {
    const d = de(n);
    if (d) return d;
  }
  return null;
}
// Lo que quedó en el elemento después de la acción: el valor y, en una lista, el texto de la opción elegida.
function valorDe(el) {
  if (el.tagName === 'SELECT') return { valor: el.value, etiqueta: (el.selectedOptions[0]?.textContent ?? '').trim() };
  return { valor: 'value' in el ? String(el.value) : String(el.textContent ?? '').trim(), etiqueta: '' };
}

// Ejecuta una acción ya validada sobre la página. → { ok, resultado, ancla, valor }.
// `anclas`: las de los pasos del journey (para saber qué paso era); `bloqueadas`: las navegaciones fuera del sitio que el navegador
// frenó (se mira si creció durante la acción); `tiempoMs`: cuánto espera cada acción a que el elemento se pueda usar.
export async function ejecutarAccion(page, v, { anclas = [], bloqueadas = [], tiempoMs = 3000, asentar = async () => {} } = {}) {
  const no = (porque) => ({ ok: false, resultado: `no se pudo (${porque})`, ancla: null, valor: null });
  const [articulo, rolNombre] = rolEs(v.rol).split(/ (.+)/);
  const loc = page.getByRole(v.rol, { name: v.nombre, exact: true });
  let cuantos = 0;
  try {
    cuantos = await loc.count();
  } catch {
    cuantos = 0;
  }
  if (cuantos === 0) return no(`no hay en la pantalla ${articulo} ${rolNombre} llamado «${unaLinea(v.nombre, 80)}»`);
  if (cuantos > 1) return no(`hay ${cuantos} elementos así: no se sabe cuál`);
  const antes = bloqueadas.length;
  let ancla = null;
  try {
    ancla = await loc.evaluate(anclaDe, anclas);
    if (v.tipo === 'clic') await loc.click({ timeout: tiempoMs });
    else if (v.tipo === 'elegir_opcion') await loc.selectOption({ label: v.opcion }, { timeout: tiempoMs });
    else await loc.fill(v.texto, { timeout: tiempoMs });
  } catch (e) {
    const m = String(e?.message ?? '');
    if (/did not find some options/i.test(m)) return no('no hay esa opción en la lista');
    if (/not an <input>|not editable|cannot be filled|not fillable/i.test(m)) return no('ahí no se puede escribir');
    if (/select element|<select>/i.test(m)) return no('ese elemento no es una lista');
    return no('no se ve o no está habilitado');
  }
  await asentar();
  if (bloqueadas.length > antes) {
    // Un enlace no navega (guardia de la página); si fue otra cosa (un script) y el navegador quedó en su página de error, se vuelve atrás.
    if (String(page.url?.() ?? '').startsWith('chrome-error:')) await page.goBack({ timeout: tiempoMs }).catch(() => {});
    return no('esa acción llevaba fuera del sitio y CVDD no la dejó pasar');
  }
  let valor = null;
  if (v.tipo !== 'clic') {
    try {
      valor = await loc.evaluate(valorDe);
    } catch {
      valor = null;
    }
  }
  return { ok: true, resultado: 'hecho', ancla, valor };
}
