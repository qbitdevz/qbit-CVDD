// Lógica del runtime de CVDD sin navegador ni Driver.js (docs/cvdd.md §5, §7, §8.1): textos para la persona,
// comprobación en pantalla, elección del resultado y límites. Todo lo que toca el DOM vive en tour.mjs y mision.mjs;
// aquí se puede probar con node --test.

// §8.1: una misión termina siempre en uno de estos tres resultados.
export const RESULTADOS = ['aprobada', 'no_cumple', 'no_es_lo_que_quiero'];

export const MAX_VISTO = 500;

export function escaparHtml(texto) {
  return String(texto).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const compactar = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

// ── Textos de cada paso ───────────────────────────────────────────────────────────────────────────────────
// Driver.js pone `description` como HTML: el texto del journey se escapa, nunca se interpreta.
export function descripcionPaso(paso, indice, total) {
  return { titulo: `Paso ${indice + 1} de ${total}`, descripcion: escaparHtml(paso.dice) };
}

export function instruccionPaso(paso) {
  if (paso.evento === 'click') return 'Tocá lo que está resaltado para seguir.';
  if (paso.evento === 'cambio') return `Elegí «${escaparHtml(paso.valor)}» para seguir.`;
  return null; // `visible`: la persona solo mira y sigue con el botón.
}

// ¿Lo que la persona eligió o escribió es el `valor` del paso? Se compara el valor y el texto de la opción, sin
// importar mayúsculas, tildes sueltas ni espacios repetidos.
export function valorCoincide(esperado, { value, texto }) {
  const f = (t) => compactar(t).toLowerCase();
  const e = f(esperado);
  return e !== '' && (f(value) === e || f(texto) === e);
}

// ── Comprobación en pantalla (§5.3) ──────────────────────────────────────────────────────────────────────
// `leerTexto(ancla)` devuelve el texto visible del ancla, o null si no está. Un ancla que falta hace fallar la
// comprobación, también `no_contiene`: no puede pasar en vacío (igual que el runner de Playwright).
export function evaluarComprobacion(comprobacion, leerTexto) {
  const salida = [];
  for (const item of comprobacion ?? []) {
    const crudo = leerTexto(item.ancla);
    const visto = crudo === null || crudo === undefined ? null : compactar(crudo).slice(0, MAX_VISTO);
    for (const tipo of ['contiene', 'no_contiene']) {
      if (typeof item[tipo] !== 'string') continue;
      const presente = visto !== null && compactar(crudo).includes(compactar(item[tipo]));
      salida.push({ ancla: item.ancla, tipo, texto: item[tipo], ok: visto !== null && (tipo === 'contiene' ? presente : !presente), visto });
    }
  }
  return salida;
}

// La pantalla puede tardar en reflejar el último paso: se reintenta hasta `esperaMs` y se devuelve lo último que se vio.
export async function esperarComprobacion(comprobacion, leerTexto, {
  esperaMs = 3000, intervaloMs = 100, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), ahora = Date.now,
} = {}) {
  const limite = ahora() + esperaMs;
  for (;;) {
    const r = evaluarComprobacion(comprobacion, leerTexto);
    if (r.every((c) => c.ok) || ahora() >= limite) return r;
    await dormir(intervaloMs);
  }
}

// §8: si la comprobación falla el resultado es «no cumple»; si no, lo elige la persona.
export function decidirResultado({ comprobaciones, eleccion }) {
  if (!comprobaciones.length) throw new Error('la misión no tiene comprobaciones: sin comprobación no se puede decidir el resultado');
  if (comprobaciones.some((c) => !c.ok)) return 'no_cumple';
  if (eleccion !== 'aprobada' && eleccion !== 'no_es_lo_que_quiero') {
    throw new Error('la persona tiene que elegir entre «aprobada» y «no es lo que quiero»');
  }
  return eleccion;
}

// ── Límites (§5.1, §10) ──────────────────────────────────────────────────────────────────────────────────
// `limites` marca fricción, no corta la misión: pasarse del tiempo o de los errores tolerados queda en el resultado.
// El tiempo es el de los pasos guiados: `detener()` (al terminar el último paso) congela el reloj, así que lo que la
// persona tarda después en decidir y escribir su cita no cuenta contra `tiempo_maximo_s` ni en `duracion_s`.
export function crearControlLimites(limites, reloj = Date.now) {
  const inicio = reloj();
  let detenido = null;
  const ahora = () => detenido ?? reloj();
  const maxS = typeof limites?.tiempo_maximo_s === 'number' ? limites.tiempo_maximo_s : null;
  const maxErrores = typeof limites?.errores_tolerados === 'number' ? limites.errores_tolerados : null;
  let errores = 0;
  const marcados = new Map();
  // Los segundos se redondean hacia arriba: 1,05 s contra un límite de 1 s se informa como 2, nunca como «1 de 1».
  const segundos = () => Math.ceil((ahora() - inicio) / 1000);
  const revisar = () => {
    const nuevos = [];
    if (maxErrores !== null && errores > maxErrores && !marcados.has('errores')) nuevos.push({ tipo: 'errores', limite: maxErrores, real: errores });
    if (maxS !== null && ahora() - inicio > maxS * 1000 && !marcados.has('tiempo')) nuevos.push({ tipo: 'tiempo', limite: maxS, real: segundos() });
    for (const n of nuevos) marcados.set(n.tipo, n);
    return nuevos;
  };
  return {
    revisar,
    detener() {
      detenido ??= reloj();
      return revisar();
    },
    registrarError() {
      errores++;
      return revisar();
    },
    cerrar() {
      revisar();
      return { duracion_s: segundos(), errores, friccion: [...marcados.values()] };
    },
  };
}

// ── Persona ──────────────────────────────────────────────────────────────────────────────────────────────
// La misión pregunta quién la hace antes del primer paso (docs/cvdd.md §7.2, §8.2): nombre, rol y organización van en la
// evidencia. Cada campo es una línea de texto: se juntan los espacios y los saltos de línea, se recortan los extremos y se
// rechazan los caracteres de control, «|» y «·». → { ok: true, persona } o { ok: false, campo, motivo } con el primer problema.
export const PERSONA_MAX = 100;
// «|» y «·» separan los campos de la evidencia (la línea `persona:` y la propuesta `entregado: nombre · fecha · medio` para BCDD): se
// rechazan acá, antes de enviar, con la misma regla del esquema del resultado (scripts/lib/resultado.mjs); también si una normalización
// Unicode los produciría (NFC: U+0387 → «·»; NFKC: «｜» → «|»).
const SEPARADORES = /[|·]/;
const CAMPOS_PERSONA = [['nombre', 'tu nombre'], ['rol', 'tu rol'], ['organizacion', 'tu organización']];

export function validarPersona(dada) {
  const persona = {};
  for (const [campo, etiqueta] of CAMPOS_PERSONA) {
    const crudo = dada !== null && typeof dada === 'object' && typeof dada[campo] === 'string' ? dada[campo] : '';
    const texto = crudo.replace(/\s+/g, ' ').trim();
    const Etiqueta = `${etiqueta[0].toUpperCase()}${etiqueta.slice(1)}`;
    if (texto === '') return { ok: false, campo, motivo: `Escribí ${etiqueta} para empezar.` };
    if (/\p{Cc}/u.test(texto)) return { ok: false, campo, motivo: `${Etiqueta} tiene caracteres que no se pueden usar.` };
    if (SEPARADORES.test(texto) || SEPARADORES.test(texto.normalize('NFKC'))) return { ok: false, campo, motivo: `${Etiqueta} no puede tener «|» ni «·»: escribilo sin esos caracteres.` };
    if ([...texto].length > PERSONA_MAX) return { ok: false, campo, motivo: `${Etiqueta} es demasiado largo (${PERSONA_MAX} caracteres como máximo).` };
    persona[campo] = texto;
  }
  return { ok: true, persona };
}

// ── Resultado de la misión ───────────────────────────────────────────────────────────────────────────────
// El objeto que recibe `alTerminar`, que se descarga como archivo y que se envía al receptor de la sesión: de él sale la
// evidencia (§8.2), el feedback (§8.3) o el reporte «no cumple» que escribe `registrarResultado` (v0.3). `persona`,
// `entorno` (para qué entorno se compiló el build), `espacio` (el espacio de prueba del enlace) y `fecha` (con hora y zona
// de quien hizo la misión) se suman solo si se dan; la huella sale del journey del bundle de validacion.
export function armarResultado({ journey, build = null, resultado, cita, comprobaciones, pasos, cierre, inicio, fin, persona, entorno, espacio, fecha }) {
  if (!RESULTADOS.includes(resultado)) throw new Error(`resultado «${resultado}» inválido (${RESULTADOS.join(', ')})`);
  const c = journey.contrato;
  const texto = typeof cita === 'string' ? cita.trim() : '';
  return {
    cvdd: 1,
    modo: 'mision',
    journey: journey.id,
    resultado,
    cita: texto === '' ? null : texto,
    contrato: { version: c.version, ...(c.req ? { req: c.req } : {}), rn: [...c.rn] },
    build,
    ...(entorno === undefined ? {} : { entorno }),
    ...(journey.huella ? { huella: journey.huella } : {}),
    ...(persona === undefined ? {} : { persona: { ...persona } }),
    ...(fecha === undefined ? {} : { fecha }),
    ...(espacio === undefined ? {} : { espacio }),
    comprobacion: comprobaciones,
    pasos,
    duracion_s: cierre.duracion_s,
    errores: cierre.errores,
    friccion: cierre.friccion,
    inicio,
    fin,
  };
}
