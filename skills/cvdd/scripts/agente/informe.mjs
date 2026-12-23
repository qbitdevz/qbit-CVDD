// El informe del agente ingenuo (docs/cvdd.md §11.1): lo que CVDD comprobó en la pantalla, qué pasos encontró el agente sin dudar, dónde
// se perdió, lo que dijo el modelo (citado y marcado como suyo) y una sugerencia por paso. Nunca reescribe el journey.
import { miles, unaLinea } from './texto.mjs';

export { unaLinea };

const NOTA_DEL_MODELO = 'son palabras del modelo, no un hallazgo de CVDD';
const AVISO_REGLA = 'El agente siguió todos los pasos y la pantalla no muestra lo que el journey espera: parece un fallo de la regla y no del texto; corré el journey en modo test.';
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const intentos = (n) => `${n} ${n === 1 ? 'intento que no avanzaba' : 'intentos que no avanzaban'}`;

// → el informe de un journey (el mismo objeto que sale con `--json`).
//   `seguimiento`: lo que devuelve `crearSeguimiento(...).resumen()`; `comprobacion`: [{ ancla, tipo, texto, ok, visto }] de lo que CVDD vio.
//   `termino`: termine | me_rindo | sin_acciones | sin_tokens | rechazo | sin_accion; `razon`: el motivo del modelo en su última acción.
export function armarInforme({ journey, entorno = null, modelo, uso, limites, seguimiento, comprobacion, termino, razon = '', acciones }) {
  const alcanzado = comprobacion.length > 0 && comprobacion.every((c) => c.ok);
  const pasos = seguimiento.pasos;
  const primeroSinEncontrar = pasos.find((p) => !p.encontrado)?.n ?? null;
  const sugerir = pasos.filter((p) => p.dudas > 0 || p.n === primeroSinEncontrar);
  const palabras = unaLinea(razon);
  const total = (uso.entrada ?? 0) + (uso.salida ?? 0);
  return {
    journey: journey.id,
    titulo: journey.titulo,
    entorno,
    alcanzado,
    termino,
    comprobacion,
    pasos,
    perdidoEn: seguimiento.perdidoEn,
    sugerencias: sugerir.map((p) => `Revisá el texto del paso ${p.n}: «${p.dice}»`),
    aviso: !alcanzado && pasos.every((p) => p.encontrado && p.sinDudas) ? AVISO_REGLA : null,
    palabrasDelModelo: palabras ? { motivo: palabras, nota: NOTA_DEL_MODELO } : null,
    modelo: { proveedor: modelo.proveedor, id: modelo.id },
    uso: { entrada: uso.entrada ?? 0, salida: uso.salida ?? 0, total, llamadas: uso.llamadas ?? 0, ...(uso.invalido ? { invalido: true } : {}) },
    acciones: { hechas: acciones.hechas, rechazadas: acciones.rechazadas, max: limites.maxAcciones },
    limites: { maxAcciones: limites.maxAcciones, maxTokens: limites.maxTokens },
  };
}

const COMO_TERMINO = {
  termine: () => 'el modelo dijo «terminé».',
  me_rindo: () => 'el modelo dijo «me rindo».',
  sin_acciones: (inf) => `se acabaron las acciones permitidas (${inf.limites.maxAcciones}).`,
  sin_tokens: (inf) => `se llegó al tope de tokens (${miles(inf.limites.maxTokens)}).`,
  rechazo: () => 'el modelo se negó a seguir.',
  sin_accion: () => 'el modelo dejó de usar las herramientas.',
};

function textoDeUno(inf) {
  const l = [];
  l.push(`CVDD agente · ${inf.journey} · ${inf.titulo}`);
  const { hechas, rechazadas } = inf.acciones;
  l.push(`Modelo: ${inf.modelo.proveedor} · ${inf.modelo.id} · ${plural(hechas, 'acción', 'acciones')}${rechazadas ? ` (${plural(rechazadas, 'rechazada', 'rechazadas')})` : ''} · ${miles(inf.uso.total)} tokens (${miles(inf.uso.entrada)} de entrada, ${miles(inf.uso.salida)} de salida) en ${plural(inf.uso.llamadas, 'llamada', 'llamadas')}`);
  if (inf.uso.invalido) l.push(`⚠ El proveedor informó un uso de tokens que CVDD no puede usar: se contó como el tope de tokens (${miles(inf.limites.maxTokens)}).`);
  l.push('');
  l.push(`${inf.alcanzado ? '✔ Llegó al resultado esperado.' : '✖ No llegó al resultado esperado.'} Lo comprobó CVDD en la pantalla; no es la opinión del modelo.`);
  for (const c of inf.comprobacion) {
    const que = `${c.ancla} ${c.tipo === 'contiene' ? 'contiene' : 'no contiene'} «${c.texto}»`;
    l.push(`  ${c.ok ? '✔' : '✖'} ${que}${c.ok ? '' : `: se vio «${c.visto}»`}`);
  }
  l.push('');
  l.push('Pasos (lo que encontró el agente usando solo el texto de cada paso):');
  for (const p of inf.pasos) {
    let nota;
    if (p.evento === 'visible') nota = p.encontrado ? 'se ve en la pantalla' : 'no se ve en la pantalla';
    else if (p.encontrado && p.sinDudas) nota = 'lo encontró sin dudar';
    else if (p.encontrado) nota = `lo encontró, pero dudó (${intentos(p.dudas)})`;
    else if (inf.perdidoEn !== null && p.n > inf.perdidoEn && p.dudas === 0) nota = 'no llegó a este paso';
    else nota = `no lo encontró${p.dudas ? ` (${intentos(p.dudas)})` : ''}`;
    l.push(`  ${p.encontrado ? (p.sinDudas ? '✔' : '!') : '✖'} ${p.n}. ${p.dice} — ${nota}`);
    for (const m of p.motivosDelModelo) l.push(`    El modelo dijo (palabras del modelo): «${m}»`);
  }
  l.push('');
  if (inf.perdidoEn !== null) {
    const paso = inf.pasos[inf.perdidoEn - 1];
    l.push(paso.encontrado ? `Dudó en el paso ${inf.perdidoEn}.` : `Se perdió en el paso ${inf.perdidoEn}.`);
  }
  l.push(`Cómo terminó: ${(COMO_TERMINO[inf.termino] ?? (() => inf.termino))(inf)}`);
  if (inf.palabrasDelModelo) l.push(`Palabras del modelo (no son un hallazgo de CVDD): «${inf.palabrasDelModelo.motivo}»`);
  if (inf.aviso) l.push(inf.aviso);
  if (inf.sugerencias.length) l.push('Sugerencias:', ...inf.sugerencias.map((s) => `  · ${s}`));
  return l.join('\n');
}

// El texto del informe de uno o varios journeys, o, con `json`, un único objeto { cvdd, modo, alcanzado, informes }.
export function formatearInformes(informes, { json = false } = {}) {
  const alcanzado = informes.length > 0 && informes.every((i) => i.alcanzado);
  if (json) return `${JSON.stringify({ cvdd: 1, modo: 'agente', alcanzado, informes }, null, 2)}\n`;
  const partes = informes.map(textoDeUno);
  if (informes.length > 1) partes.push(`Resumen: ${informes.filter((i) => i.alcanzado).length} de ${plural(informes.length, 'journey', 'journeys')} llegaron al resultado esperado.`);
  return `${partes.join('\n\n')}\n`;
}
