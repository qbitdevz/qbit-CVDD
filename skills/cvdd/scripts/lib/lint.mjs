// `cvdd lint` (docs/cvdd.md §11.3, §9). Devuelve { encabezado, errores, avisos } con
// los mensajes ya redactados; la CLI decide cómo imprimirlos y el código de salida.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buscarAnclas } from './anclas.mjs';
import { parseContrato, ContratoError, norm } from './contrato.mjs';
import { cargarConfig, cargarJourneys, RUTA_CONFIG } from './journey.mjs';
import { sellosDeRN } from './sello.mjs';
import { revisarTexto } from './textos.mjs';

const ESTADOS_SIN_MISION = ['a confirmar', 'descartada', 'descartado'];
const RN_ACTIVAS = ['acordada', 'vigente'];
const REQ_ACTIVOS = ['acordado', 'vigente', 'entregado'];

const esMapa = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const lista = (v) => (Array.isArray(v) ? v : []);
const unir = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items.at(-1)}` : items[0]);

const punto = (m) => (/[.!?]$/.test(m) ? m : `${m}.`);

export const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export function lintProyecto(raiz) {
  const errores = [];
  const avisos = [];
  const E = (quien, mensaje) => errores.push(`${quien}: ${mensaje}`);
  const W = (quien, mensaje) => avisos.push(`${quien}: ${mensaje}`);
  const resultado = (encabezado = 'CVDD lint') => ({ encabezado, errores, avisos });

  const { config, problemas: deConfig } = cargarConfig(raiz);
  for (const p of deConfig) E(p.archivo, punto(p.mensaje));
  if (!config) return resultado();

  let contrato;
  try {
    let texto;
    try {
      texto = readFileSync(join(raiz, config.contrato), 'utf8');
    } catch {
      E(RUTA_CONFIG, `no pude leer el contrato ${config.contrato}.`);
      return resultado();
    }
    contrato = parseContrato(texto);
  } catch (e) {
    if (!(e instanceof ContratoError)) throw e;
    E(config.contrato, `${e.message}.`);
    return resultado();
  }

  const rnPorId = new Map(contrato.rn.map((r) => [r.id, r]));
  const reqPorId = new Map(contrato.req.map((r) => [r.id, r]));
  const entradas = cargarJourneys(raiz, config);
  const estado = contrato.estado ? ` (${contrato.estado})` : '';
  const version = contrato.version !== null ? ` v${contrato.version}` : '';
  const encabezado = `CVDD lint · contrato ${config.contrato}${version}${estado} · ${plural(entradas.length, 'journey', 'journeys')}`;

  if (norm(contrato.estado ?? '') === 'borrador') {
    W(config.contrato, 'El contrato está en borrador: no ofrecer misiones al cliente todavía.');
  }

  // Anclas: una sola búsqueda en el código para todo el proyecto.
  let anclas = null;
  if (entradas.some((e) => e.journey)) {
    const busqueda = buscarAnclas(raiz, config.codigo);
    for (const c of busqueda.faltantes) {
      E(RUTA_CONFIG, `la carpeta de código «${c}» no existe; no puedo comprobar las anclas.`);
    }
    if (!busqueda.faltantes.length) anclas = busqueda.anclas;
  }
  const dondeBuscar = config.codigo.join(', ');

  const citadas = new Set();
  for (const entrada of entradas) {
    const j = entrada.journey;
    if (!j) {
      for (const p of entrada.problemas) E(entrada.archivo, punto(p.mensaje));
      continue;
    }
    const id = typeof j.id === 'string' && /^J-\d+$/.test(j.id) ? j.id : entrada.archivo;
    const E_ = (mensaje) => E(id, mensaje);
    const Eaqui = (donde, mensaje) => E(`${id}, ${donde}`, mensaje);

    for (const p of entrada.problemas) {
      const mensaje = punto(p.mensaje);
      if (/^(paso|comprobacion) \d+:/.test(mensaje)) {
        const [donde, ...resto] = mensaje.split(': ');
        Eaqui(donde, resto.join(': '));
      } else E_(mensaje);
    }

    // Citas al contrato.
    const c = esMapa(j.contrato) ? j.contrato : {};
    const rns = lista(c.rn).filter((x) => typeof x === 'string');
    rns.forEach((rn) => citadas.add(rn));
    if (typeof c.req === 'string' && !reqPorId.has(c.req)) E_(`cita ${c.req}, que no existe en el contrato.`);
    const existentes = [];
    for (const rn of rns) {
      const r = rnPorId.get(rn);
      if (!r) E_(`cita ${rn}, que no existe en el contrato.`);
      else {
        existentes.push(r);
        if (ESTADOS_SIN_MISION.includes(norm(r.estado))) {
          E_(`cita ${rn}, que está «${r.estado}» en el contrato; solo las reglas acordadas o vigentes llevan misión.`);
        }
      }
    }

    // Anclas en pantalla.
    if (anclas) {
      lista(j.pasos).forEach((paso, i) => {
        if (esMapa(paso) && typeof paso.ancla === 'string' && paso.ancla.trim() && !anclas.has(paso.ancla)) {
          Eaqui(`paso ${i + 1}`, `el ancla «${paso.ancla}» no aparece como data-cvdd-id en el código (${dondeBuscar}).`);
        }
      });
      lista(j.comprobacion).forEach((item, i) => {
        if (esMapa(item) && typeof item.ancla === 'string' && item.ancla.trim() && !anclas.has(item.ancla)) {
          Eaqui(`comprobacion ${i + 1}`, `el ancla «${item.ancla}» no aparece como data-cvdd-id en el código (${dondeBuscar}).`);
        }
      });
    }

    // Textos para personas (§9).
    if (typeof j.titulo === 'string') for (const m of revisarTexto(j.titulo)) E_(`«titulo» ${m}`);
    lista(j.pasos).forEach((paso, i) => {
      if (esMapa(paso) && typeof paso.dice === 'string') {
        for (const m of revisarTexto(paso.dice)) Eaqui(`paso ${i + 1}`, `«dice» ${m}`);
      }
    });
    if (typeof j.espera === 'string') for (const m of revisarTexto(j.espera)) E_(`«espera» ${m}`);

    // Sello (§6.1): journey vencido si cambió la regla o su ejemplo.
    const cambiados = [];
    for (const r of existentes) {
      if (ESTADOS_SIN_MISION.includes(norm(r.estado))) continue;
      const tenia = esMapa(j.sello) ? j.sello[r.id] : undefined;
      if (!esMapa(tenia)) continue;
      const ahora = sellosDeRN(r);
      if (typeof tenia.regla === 'string' && tenia.regla !== ahora.regla) cambiados.push(`la regla ${r.id}`);
      if (tenia.ejemplo !== undefined && tenia.ejemplo !== ahora.ejemplo) cambiados.push(`el ejemplo de ${r.id}`);
    }
    if (cambiados.length) {
      E_(`venció: desde que se selló cambió ${unir(cambiados)}. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar ${id}».`);
    }

    // Origen de los datos.
    if (j.datos_origen === 'ejemplo-aprobado') {
      const conEjemplo = existentes.filter((r) => r.ejemplo !== undefined);
      if (!conEjemplo.length && existentes.length) {
        E_('«datos_origen» es ejemplo-aprobado, pero ninguna de las reglas que cita tiene un ejemplo en el contrato.');
      }
      for (const r of conEjemplo.filter((x) => !x.ejemploAprobado)) {
        E_(`«datos_origen» es ejemplo-aprobado, pero el ejemplo de ${r.id} termina en «(a confirmar)»: el cliente todavía no lo aprobó.`);
      }
    } else if (j.datos_origen === 'propuesto-por-agente') {
      W(id, 'usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.');
    }
  }

  // Cobertura vista desde los journeys: RN acordada con pantalla, sin journey ni motivo.
  const conPantalla = new Set(contrato.req.filter((q) => REQ_ACTIVOS.includes(norm(q.estado))).flatMap((q) => q.reglas));
  for (const r of contrato.rn) {
    const estadoRn = norm(r.estado);
    if (!RN_ACTIVAS.includes(estadoRn) || !conPantalla.has(r.id)) continue;
    if (citadas.has(r.id) || Object.hasOwn(config.sin_mision, r.id)) continue;
    W(config.contrato, `${r.id} está ${estadoRn} y no tiene journey ni motivo en «sin_mision».`);
  }

  return resultado(encabezado);
}

// Texto que imprime la CLI.
export function formatear({ encabezado, errores, avisos }) {
  const lineas = [encabezado];
  if (!errores.length && !avisos.length) {
    lineas.push('✔ Sin observaciones.');
    return `${lineas.join('\n')}\n`;
  }
  for (const e of errores) lineas.push(`✖ ${e}`);
  for (const a of avisos) lineas.push(`! ${a}`);
  lineas.push('', `${plural(errores.length, 'error', 'errores')}, ${plural(avisos.length, 'advertencia', 'advertencias')}.`);
  return `${lineas.join('\n')}\n`;
}
