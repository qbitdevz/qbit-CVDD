// `cvdd lint` (docs/cvdd.md §11.3, §9). Devuelve { encabezado, errores, avisos } con
// los mensajes ya redactados; la CLI decide cómo imprimirlos y el código de salida. Cuando pudo leer el proyecto suma lo
// que necesita `cvdd informe` (§11.1): `vencidos` ([{ journey, motivo, mensaje }]: `mensaje` es el error del lint) y
// `cobertura` ({ total, conJourney, conMotivo, sinJourney }: las RN acordadas —con pantalla, con BCDD— por cómo se cubren).
import { buscarAnclas } from './anclas.mjs';
import { leerCambios } from './cambios.mjs';
import { norm } from './contrato.mjs';
import { cargarFuente, resolverRegla, resolverRequisito } from './fuente.mjs';
import { cargarConfig, cargarJourneys, RE_ID_JOURNEY, RUTA_CONFIG } from './journey.mjs';
import { sellosDeRN } from './sello.mjs';
import { avisoDeClaveSinCambio, calcularNovedades } from './novedades.mjs';
import { motivoDatosDePersona, revisarTexto } from './textos.mjs';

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

  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) {
    E(cargada.problema.archivo, punto(cargada.problema.mensaje));
    return resultado();
  }
  const { fuente } = cargada;
  for (const p of fuente.problemas) E(p.archivo, punto(p.mensaje));

  const propia = fuente.modo === 'propia';
  const entradas = cargarJourneys(raiz, config);
  const estado = fuente.estado ? ` (${fuente.estado})` : '';
  const version = fuente.version !== null && fuente.version !== undefined ? ` v${fuente.version}` : '';
  const encabezado = `CVDD lint · ${propia ? 'reglas' : 'contrato'} ${fuente.ruta}${version}${estado} · ${plural(entradas.length, 'journey', 'journeys')}`;

  // Solo el contrato BCDD tiene estado: reglas.md no lo tiene.
  if (fuente.borrador) {
    W(fuente.ruta, 'El contrato está en borrador: no ofrecer misiones al cliente todavía.');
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

  // Las claves de `novedades` que no coinciden con ningún cambio de su journey (las mismas que avisa el build): se lee Cambios solo para eso.
  const sinCambio = new Set(calcularNovedades({
    fuentes: fuente.archivos.map((a) => ({ ruta: a.ruta, entradas: leerCambios(a.texto, { modo: fuente.modo }).entradas })),
    journeys: entradas.map((e) => e.journey).filter(Boolean),
    equivalencias: fuente.equivalencias,
    modo: fuente.modo,
  }).sinCambio.map((x) => `${x.journey}\n${x.clave}`));

  const citadas = new Set();
  const vencidos = [];
  // §6.3: el journey cita un ID que BCDD renombró al dividir el contrato; se resuelve con la tabla y se propone el nuevo.
  const avisoDeEquivalencia = (quien, viejo, nuevo) => W(quien, `cita ${viejo}, que en la tabla de equivalencias de ${fuente.ruta} pasó a ${nuevo}: actualizá el journey al ID nuevo.`);
  for (const entrada of entradas) {
    const j = entrada.journey;
    if (!j) {
      for (const p of entrada.problemas) E(entrada.archivo, punto(p.mensaje));
      continue;
    }
    const id = typeof j.id === 'string' && RE_ID_JOURNEY.test(j.id) ? j.id : entrada.archivo;
    // `errorDelJourney` informa bajo «J-NN»; `errorEnParte` bajo «J-NN, paso 2» o «J-NN, comprobacion 1».
    const errorDelJourney = (mensaje) => E(id, mensaje);
    const errorEnParte = (donde, mensaje) => E(`${id}, ${donde}`, mensaje);

    for (const p of entrada.problemas) {
      if (p.donde) errorEnParte(p.donde, punto(p.mensaje));
      else errorDelJourney(punto(p.mensaje));
    }

    // Citas al contrato.
    const c = esMapa(j.contrato) ? j.contrato : {};
    const rns = lista(c.rn).filter((x) => typeof x === 'string');
    rns.forEach((rn) => citadas.add(rn));
    if (propia) {
      if (c.req !== undefined && c.req !== null) errorDelJourney(`cita ${c.req}, pero las reglas propias no tienen requisitos: sacá «contrato.req» del journey.`);
    } else if (typeof c.req === 'string') {
      const q = resolverRequisito(fuente, c.req);
      if (!q) errorDelJourney(`cita ${c.req}, que no existe en el contrato.`);
      else if (q.nuevo) avisoDeEquivalencia(id, c.req, q.nuevo);
    }
    const existentes = [];
    for (const rn of rns) {
      const res = resolverRegla(fuente, rn);
      if (!res) errorDelJourney(`cita ${rn}, que no existe en ${fuente.en}.`);
      else {
        // Con un ID viejo que la tabla de equivalencias pasó a otro, la regla es la nueva pero se nombra con el ID que cita el journey.
        const r = res.nuevo ? { ...res.item, id: rn } : res.item;
        if (res.nuevo) {
          avisoDeEquivalencia(id, rn, res.nuevo);
          citadas.add(res.nuevo);
        }
        existentes.push(r);
        if (ESTADOS_SIN_MISION.includes(norm(r.estado))) {
          errorDelJourney(`cita ${rn}, que está «${r.estado}» en ${fuente.en}; solo las reglas acordadas o vigentes llevan misión.`);
        }
      }
    }

    // Anclas en pantalla.
    if (anclas) {
      lista(j.pasos).forEach((paso, i) => {
        if (esMapa(paso) && typeof paso.ancla === 'string' && paso.ancla.trim() && !anclas.has(paso.ancla)) {
          errorEnParte(`paso ${i + 1}`, `el ancla «${paso.ancla}» no aparece como data-cvdd-id en el código (${dondeBuscar}).`);
        }
      });
      lista(j.comprobacion).forEach((item, i) => {
        if (esMapa(item) && typeof item.ancla === 'string' && item.ancla.trim() && !anclas.has(item.ancla)) {
          errorEnParte(`comprobacion ${i + 1}`, `el ancla «${item.ancla}» no aparece como data-cvdd-id en el código (${dondeBuscar}).`);
        }
      });
    }

    // Textos para personas (§9).
    if (typeof j.titulo === 'string') for (const m of revisarTexto(j.titulo)) errorDelJourney(`«titulo» ${m}`);
    lista(j.pasos).forEach((paso, i) => {
      if (esMapa(paso) && typeof paso.dice === 'string') {
        for (const m of revisarTexto(paso.dice)) errorEnParte(`paso ${i + 1}`, `«dice» ${m}`);
      }
    });
    if (typeof j.espera === 'string') for (const m of revisarTexto(j.espera)) errorDelJourney(`«espera» ${m}`);
    // «novedades» (§5.1): el texto de la tarjeta de novedad, que se ve en producción tal cual. Se revisa como «dice» y, como no tiene
    // que llevar datos de personas, avisa si parece llevarlos (el aviso no repite el texto).
    if (esMapa(j.novedades)) {
      for (const [version, texto] of Object.entries(j.novedades)) {
        if (typeof texto !== 'string') continue;
        for (const m of revisarTexto(texto)) errorDelJourney(`«novedades.${version}» ${m}`);
        const motivo = motivoDatosDePersona(texto);
        if (motivo) W(id, `«novedades.${version}» se ve en producción y no debería llevar datos de una persona (${motivo}): sacalos.`);
        if (sinCambio.has(`${j.id}\n${version}`)) avisos.push(avisoDeClaveSinCambio(j.id, version));
      }
    }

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
      const mensaje = `venció: desde que se selló cambió ${unir(cambiados)}. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar ${id}».`;
      errorDelJourney(mensaje);
      vencidos.push({ journey: id, motivo: `cambió ${unir(cambiados)}`, mensaje: `${id}: ${mensaje}` });
    }

    // Origen de los datos.
    if (j.datos_origen === 'ejemplo-aprobado') {
      const conEjemplo = existentes.filter((r) => r.ejemplo !== undefined);
      if (!conEjemplo.length && existentes.length) {
        errorDelJourney(`«datos_origen» es ejemplo-aprobado, pero ninguna de las reglas que cita tiene un ejemplo en ${fuente.en}.`);
      }
      for (const r of conEjemplo.filter((x) => !x.ejemploAprobado)) {
        errorDelJourney(`«datos_origen» es ejemplo-aprobado, pero el ejemplo de ${r.id} termina en «(a confirmar)»: el cliente todavía no lo aprobó.`);
      }
    } else if (j.datos_origen === 'propuesto-por-agente') {
      W(id, `usa datos propuestos por el agente; pedir ejemplos aprobados en ${propia ? fuente.ruta : 'BCDD'}.`);
    }
  }

  // Cobertura vista desde los journeys: RN acordada sin journey ni motivo. Con contrato BCDD solo cuentan las RN
  // con pantalla (en un REQ activo); en modo propio no hay REQ que lo diga, así que cuentan todas las acordadas.
  // El motivo de «sin_mision» escrito con el ID anterior a la división sigue valiendo para el ID nuevo.
  // Igual que BCDD: solo vale si el ID viejo ya no está en el contrato y la tabla (sin encadenar) lo pasa a este.
  const conMotivo = (rn) => Object.hasOwn(config.sin_mision, rn)
    || Object.keys(config.sin_mision).some((viejo) => resolverRegla(fuente, viejo)?.nuevo === rn);
  const conPantalla = new Set(fuente.req.filter((q) => REQ_ACTIVOS.includes(norm(q.estado))).flatMap((q) => q.reglas));
  const cobertura = { total: 0, conJourney: [], conMotivo: [], sinJourney: [] };
  for (const r of fuente.rn) {
    const estadoRn = norm(r.estado);
    if (!RN_ACTIVAS.includes(estadoRn) || (!propia && !conPantalla.has(r.id))) continue;
    cobertura.total++;
    if (citadas.has(r.id)) cobertura.conJourney.push(r.id);
    else if (conMotivo(r.id)) cobertura.conMotivo.push(r.id);
    else {
      cobertura.sinJourney.push(r.id);
      W(fuente.ruta, `${r.id} está ${estadoRn} y no tiene journey ni motivo en «sin_mision».`);
    }
  }

  return { ...resultado(encabezado), vencidos, cobertura };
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
