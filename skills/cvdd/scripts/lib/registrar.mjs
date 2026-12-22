// Registrar (docs/cvdd.md §8, §11.1): la ÚNICA función que convierte el resultado de una misión en un archivo del
// proyecto. La llaman el receptor de `mision.mjs sesion` (el navegador lo envía) y `mision.mjs registrar <archivo>` (lo
// descargó), así que las dos entradas pasan por las mismas validaciones y escriben los mismos formatos:
//   aprobada             → cvdd/aceptaciones/<fecha>-J-NN.json   (§8.2, la evidencia que BCDD cita)
//   no_es_lo_que_quiero  → cvdd/feedback/<fecha>-J-NN.md         (§8.3, con la cita textual entre « »)
//   no_cumple            → cvdd/no-cumple/<fecha>-J-NN.md        (reporte para una tarea ODD con un test en rojo)
// Nunca sobrescribe: si el archivo existe, el nuevo lleva -2, -3… Nunca toca bcdd/: el paso en BCDD solo se propone.
// Un resultado se rechaza (y no se escribe nada) si no cumple el esquema, si el journey ya no existe, si el contrato
// está en borrador, si el journey venció (cambió una regla desde que se selló), si el build o la huella no son los
// que se ofrecieron o si el resultado no coincide con la comprobación del journey.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { huellaJourney } from '../bundle/bundle.mjs';
import { dirCorridas, verificarPublicacion } from '../playwright/publicacion.mjs';
import { norm } from './contrato.mjs';
import { cargarFuente, resolverRegla } from './fuente.mjs';
import { cargarConfig, cargarJourneys } from './journey.mjs';
import { validarResultado } from './resultado.mjs';
import { sellosDeRN } from './sello.mjs';

const ESTADOS_SIN_MISION = ['a confirmar', 'descartada', 'descartado'];
const CARPETAS = { aceptacion: ['cvdd/aceptaciones', 'json'], feedback: ['cvdd/feedback', 'md'], no_cumple: ['cvdd/no-cumple', 'md'] };
const TIPO_DE = { aprobada: 'aceptacion', no_es_lo_que_quiero: 'feedback', no_cumple: 'no_cumple' };
const UN_DIA_MS = 24 * 3_600_000;

const unir = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items.at(-1)}` : items[0]);
const sinEspacios = (t) => t.replace(/\s+/g, ' ').trim();

// ── Formatos ─────────────────────────────────────────────────────────────────────────────────────────────
// JSON de una línea por valor, con espacios dentro de las llaves: `{ "ancla": "x", "ok": true }`, `["RN-02"]`.
function enLinea(v) {
  if (Array.isArray(v)) return `[${v.map(enLinea).join(', ')}]`;
  if (v !== null && typeof v === 'object') {
    const partes = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${enLinea(x)}`);
    return partes.length ? `{ ${partes.join(', ')} }` : '{}';
  }
  return JSON.stringify(v);
}

// §8.2: cada campo de primer nivel en su línea, con los valores chicos en una sola línea.
const aJsonDeEvidencia = (campos) => `{\n${Object.entries(campos).map(([k, v]) => `  ${JSON.stringify(k)}: ${enLinea(v)}`).join(',\n')}\n}\n`;

// Un texto como valor YAML: tal cual si es seguro (como en el ejemplo de §8.3), entre comillas si no.
const YAML_RIESGOSO = /^[\s\-?:,[\]{}#&*!|>'"%@`]|: |:$| #|\s$|^(?:true|false|null|~|yes|no|on|off)$|^[\d.+-]+$/i;
const yaml = (t) => (YAML_RIESGOSO.test(t) ? JSON.stringify(t) : t);
const contratoYaml = (c) => `{ version: ${c.version}, ${c.req ? `req: ${yaml(c.req)}, ` : ''}rn: [${c.rn.map(yaml).join(', ')}] }`;
const friccionYaml = (f) => `[${f.map((x) => `{ tipo: ${x.tipo}, limite: ${x.limite}, real: ${x.real} }`).join(', ')}]`;
const linea = (clave, valor) => `${clave}: ${valor}\n`;
const personaYaml = (p) => yaml(`${p.nombre} · ${p.rol} · ${p.organizacion}`);

// Una valla de Markdown más larga que cualquier racha de comillas invertidas del contenido.
function valla(texto) {
  const racha = Math.max(0, ...(texto.match(/`+/g) ?? []).map((x) => x.length));
  return '`'.repeat(Math.max(3, racha + 1));
}
const bloque = (lenguaje, texto) => { const v = valla(texto); return `${v}${lenguaje}\n${texto}\n${v}`; };

// ── Escritura ────────────────────────────────────────────────────────────────────────────────────────────
// Escribe `<base>[-N].<ext>` en `carpeta` sin pisar nada (flag «wx»: falla si ya existe, también un enlace) y solo si la
// carpeta queda dentro del proyecto. → { ok, archivo } con la ruta relativa que se escribió.
function escribirSinPisar(raiz, [carpeta, ext], base, contenido) {
  const dir = join(raiz, carpeta);
  try {
    mkdirSync(dir, { recursive: true });
    const real = realpathSync(dir);
    const dentro = relative(realpathSync(raiz), real);
    if (dentro.startsWith('..') || isAbsolute(dentro)) {
      return { ok: false, codigo: 'escritura', motivo: `${carpeta} sale del proyecto (es un enlace a otra carpeta): no se escribe nada.` };
    }
    for (let n = 1; n < 10_000; n++) {
      const nombre = `${base}${n === 1 ? '' : `-${n}`}.${ext}`;
      try {
        writeFileSync(join(real, nombre), contenido, { flag: 'wx' });
        return { ok: true, archivo: `${carpeta}/${nombre}` };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    return { ok: false, codigo: 'escritura', motivo: `${carpeta} ya tiene demasiados archivos de ese día y journey.` };
  } catch (e) {
    return { ok: false, codigo: 'escritura', motivo: `no se pudo escribir en ${carpeta}: ${e.code ?? e.message}.` };
  }
}

// ── Registrar ────────────────────────────────────────────────────────────────────────────────────────────
// → { ok: true, tipo, archivo, journey, resultado, persona, bcdd, siguiente } o { ok: false, codigo, motivo }.
//   `bcdd`: solo con BCDD y una misión aprobada: { req, contrato, linea, vigentes }, la línea que BCDD espera en la columna
//   Fuente del REQ (docs/cvdd.md §8.2). CVDD no la aplica: la confirma una persona.
//   `oferta` ({ build, huella }): lo que la sesión ofreció; sin ella se usa la corrida en modo test del build (§7.1).
//   `corridas`: carpeta de las corridas (por defecto la de siempre, también CVDD_CORRIDAS en `env`).
export function registrarResultado({ raiz, resultado, env = process.env, corridas, oferta, ahora = () => new Date() } = {}) {
  const no = (codigo, motivo) => ({ ok: false, codigo, motivo });

  const valido = validarResultado(resultado);
  if (!valido.ok) return no('esquema', `el resultado no es válido: ${valido.errores.join('; ')}.`);
  const id = resultado.journey;
  const persona = Object.fromEntries(['nombre', 'rol', 'organizacion'].map((k) => [k, sinEspacios(resultado.persona[k])]));

  const { config, problemas } = cargarConfig(raiz);
  if (!config || problemas.length) return no('proyecto', `no se pudo leer el proyecto: ${problemas.map((p) => `${p.archivo}: ${p.mensaje}`).join('; ')}`);
  const cargada = cargarFuente(raiz, config);
  if (cargada.problema) return no('proyecto', `no se pudo leer ${cargada.problema.archivo}: ${cargada.problema.mensaje}.`);
  const { fuente } = cargada;

  const entrada = cargarJourneys(raiz, config).find((e) => e.journey?.id === id);
  if (!entrada) return no('journey', `${id}: no hay un journey con ese id en cvdd/journeys/.`);
  if (entrada.problemas.length) return no('journey', `${id}: el journey tiene errores (${entrada.archivo}); corré «cvdd lint» antes de registrar.`);
  const journey = entrada.journey;
  if (!journey.modos.includes('mision')) return no('journey', `${id}: no tiene modo «mision»: no se registra el resultado de un journey que no es de misión.`);

  if (fuente.borrador) return no('borrador', `el contrato BCDD (${fuente.ruta}) está en borrador: no se registra evidencia hasta que se apruebe.`);

  // Vencimiento (§6): una misión sobre reglas que ya cambiaron no es evidencia de nada.
  const cambiados = [];
  const reglas = [];
  for (const rn of journey.contrato.rn) {
    const res = resolverRegla(fuente, rn);
    if (!res) return no('vencido', `${id} cita ${rn}, que ya no existe en ${fuente.en}: no se registra. Revisá el journey y repetí la misión.`);
    if (ESTADOS_SIN_MISION.includes(norm(res.item.estado))) return no('vencido', `${id} cita ${rn}, que está «${res.item.estado}» en ${fuente.en}: no se registra.`);
    reglas.push({ rn, ...res.item });
    const tenia = journey.sello?.[rn];
    const ahoraSello = sellosDeRN(res.item);
    if (typeof tenia?.regla !== 'string' || tenia.regla !== ahoraSello.regla) cambiados.push(`la regla ${rn}`);
    if (tenia?.ejemplo !== undefined && tenia.ejemplo !== ahoraSello.ejemplo) cambiados.push(`el ejemplo de ${rn}`);
  }
  if (cambiados.length) return no('vencido', `${id} venció: desde que se selló cambió ${unir(cambiados)}. Un journey vencido no puede dar evidencia: revisalo y repetí la misión.`);

  // Build y huella: lo que se ofreció, o lo que pasó en modo test (§7.1).
  if (oferta) {
    if (resultado.build !== oferta.build) return no('build', `el resultado es del build «${resultado.build}», pero la misión que se ofreció es del build «${oferta.build}»: no se registra.`);
    if (resultado.huella !== oferta.huella) return no('huella', `el journey ${id} no es el que se ofreció: la huella del resultado (${resultado.huella}) no es la de la oferta (${oferta.huella}).`);
  }
  const huellaDeHoy = huellaJourney(journey);
  if (resultado.huella !== huellaDeHoy) {
    return no('huella', `el journey ${id} no es el que se probó: su huella cambió desde que se hizo la misión (el resultado trae ${resultado.huella} y hoy es ${huellaDeHoy}). Repetí la misión sobre el journey de hoy.`);
  }
  if (!oferta) {
    const [v] = verificarPublicacion({ dir: corridas ? resolve(corridas) : dirCorridas(raiz, env), build: resultado.build, journeys: [{ id, huella: resultado.huella }] });
    if (!v.ok) return no('build', v.motivo);
  }

  // El resultado tiene que ser el de la comprobación de este journey, y decidido como dice §8.
  const esperadas = journey.comprobacion.flatMap((c) => ['contiene', 'no_contiene'].filter((tipo) => typeof c[tipo] === 'string').map((tipo) => ({ ancla: c.ancla, tipo, texto: c[tipo] })));
  const vistas = resultado.comprobacion;
  if (vistas.length !== esperadas.length || vistas.some((c, i) => c.ancla !== esperadas[i].ancla || c.tipo !== esperadas[i].tipo || c.texto !== esperadas[i].texto)) {
    return no('incoherente', `la comprobación del resultado no es la del journey ${id}: no se registra.`);
  }
  const fallida = vistas.find((c) => !c.ok);
  if (resultado.resultado !== 'no_cumple' && fallida) return no('incoherente', `el resultado dice «${resultado.resultado}» pero la comprobación ${fallida.ancla} no se cumplió: no se registra.`);
  if (resultado.resultado === 'no_cumple' && !fallida) return no('incoherente', 'el resultado dice «no_cumple» pero todas las comprobaciones se cumplieron: no se registra.');

  if (new Date(resultado.fecha).getTime() > ahora().getTime() + UN_DIA_MS) return no('fecha', `la fecha del resultado (${resultado.fecha}) está en el futuro: no se registra.`);

  const tipo = TIPO_DE[resultado.resultado];
  const dia = resultado.fecha.slice(0, 10);
  const contrato = { ...(tipo === 'aceptacion' ? { ruta: fuente.ruta } : {}), version: fuente.version ?? journey.contrato.version, ...(journey.contrato.req ? { req: journey.contrato.req } : {}), rn: [...journey.contrato.rn] };
  const friccion = resultado.friccion.map(({ tipo: t, limite, real }) => ({ tipo: t, limite, real }));
  const comun = { id, contrato, persona, dia, friccion };
  const contenido = { aceptacion: () => textoAceptacion({ ...comun, journey, resultado }), feedback: () => textoFeedback({ ...comun, resultado }), no_cumple: () => textoNoCumple({ ...comun, journey, entrada, resultado, reglas, vistas, raiz }) }[tipo]();

  const escrito = escribirSinPisar(raiz, CARPETAS[tipo], `${dia}-${id}`, contenido);
  if (!escrito.ok) return no(escrito.codigo, escrito.motivo);

  const { archivo } = escrito;
  const conBcdd = tipo === 'aceptacion' && fuente.modo === 'bcdd';
  const siguiente = {
    aceptacion: conBcdd ? 'Una persona puede pasar el REQ a Entregado citando esta evidencia (CVDD no toca bcdd/).' : 'Modo propia: esta evidencia es el registro; no hay un paso en BCDD.',
    feedback: fuente.modo === 'bcdd' ? `El modo Actualizar de BCDD lo lee como fuente nueva: ${archivo}.` : `Es la fuente para revisar las reglas de ${fuente.ruta}: una persona las cambia y deja una línea en «Cambios».`,
    no_cumple: `Nada cambia en el contrato: es un bug. Abrí una tarea ODD con este reporte; trae el comando que pone el test de Playwright en rojo: ${archivo}.`,
  }[tipo];
  return {
    ok: true, tipo, archivo, journey: id, resultado: resultado.resultado, persona, siguiente,
    bcdd: conBcdd
      ? { req: journey.contrato.req, contrato: fuente.ruta, linea: `entregado: ${persona.nombre} · ${dia} · misión CVDD ${id} · ${archivo}`, vigentes: reglas.filter((r) => norm(r.estado) === 'vigente').map((r) => r.rn) }
      : null,
  };
}

function textoAceptacion({ id, contrato, persona, journey, resultado, friccion }) {
  const sello = Object.fromEntries(journey.contrato.rn.map((rn) => [rn, journey.sello[rn]]));
  return aJsonDeEvidencia({
    cvdd: 1, journey: id, contrato, sello,
    build: { commit: resultado.build, entorno: resultado.entorno },
    persona, fecha: resultado.fecha, resultado: 'aprobada',
    comprobacion: resultado.comprobacion.map(({ ancla, ok }) => ({ ancla, ok })),
    ...(friccion.length ? { friccion } : {}),
  });
}

const cabecera = ({ id, contrato, persona, dia, friccion }, extra = '') => `---\n${linea('cvdd', 1)}${linea('journey', id)}${linea('contrato', contratoYaml(contrato))}${extra}${linea('persona', personaYaml(persona))}${linea('fecha', dia)}${friccion.length ? linea('friccion', friccionYaml(friccion)) : ''}---\n`;

// §8.3. «Lo que vio» sale de lo que la pantalla mostraba en cada ancla de la comprobación: CVDD no lo interpreta.
function textoFeedback({ resultado, ...comun }) {
  const visto = [...new Map(resultado.comprobacion.map((c) => [`${c.ancla}\0${c.visto}`, c])).values()]
    .map((c) => `- ${c.ancla}: ${c.visto === null ? 'no se encontró en la pantalla' : `«${c.visto}»`}`);
  return `${cabecera(comun)}\n## Lo que dijo\n«${resultado.cita.trim()}»\n\n## Lo que vio\n${visto.join('\n')}\n`;
}

function textoNoCumple({ id, journey, entrada, resultado, reglas, vistas, raiz, ...comun }) {
  const que = (c) => (c.tipo === 'contiene' ? 'tenía que contener' : 'no tenía que contener');
  const visto = vistas.map((c) => `- ${c.ok ? '✔' : '✖'} ${c.ancla}: ${que(c)} «${c.texto}»; ${c.visto === null ? 'no se encontró en la pantalla' : `se vio «${c.visto}»`}`);
  const datos = JSON.stringify(journey.datos ?? {}, null, 2);
  const config = existsSync(join(raiz, 'cvdd', 'playwright.config.mjs'));
  const tituloTest = `${id} ·`;
  return [
    cabecera({ id, ...comun }, linea('build', `{ commit: ${yaml(resultado.build)}, entorno: ${yaml(resultado.entorno)} }`)),
    `# No cumple: ${id} · ${journey.titulo}`,
    '',
    'El sistema no hace lo que dice la regla. El contrato está bien: es un bug, no un cambio de requisito (docs/cvdd.md §8.1).',
    '',
    '## Regla',
    ...reglas.map((r) => `- ${r.rn}: ${r.regla}`),
    '',
    '## Lo que se esperaba',
    journey.espera,
    '',
    '## Lo que se vio',
    ...visto,
    '',
    '## Datos de prueba',
    `Los que siembra el journey antes de empezar (\`datos\` de ${entrada.archivo}):`,
    '',
    bloque('json', datos),
    '',
    '## Pasos',
    ...journey.pasos.map((p, i) => `${i + 1}. ${p.ancla} (${p.evento}): ${p.dice}`),
    '',
    '## Para ponerlo en rojo',
    `Para la tarea ODD: este comando corre el journey ${id} en modo test y tiene que fallar con la misma comprobación de arriba, antes de arreglar nada.`,
    '',
    '```sh',
    `npx playwright test -c cvdd/playwright.config.mjs --grep "${tituloTest}"`,
    '```',
    ...(config ? [] : ['', 'Este proyecto no tiene cvdd/playwright.config.mjs (docs/cvdd.md §7): usá la configuración de Playwright que corre los journeys.']),
    '',
  ].join('\n');
}

// Lo que imprime la CLI y la sesión después de registrar.
export function formatearRegistro(r) {
  const titulo = { aceptacion: 'Evidencia registrada', feedback: 'Feedback registrado', no_cumple: 'Reporte «no cumple» registrado' }[r.tipo];
  const lineas = [`✔ ${titulo}: ${r.archivo}`, `  ${r.journey} · ${r.resultado} · ${r.persona.nombre} (${r.persona.rol}, ${r.persona.organizacion})`, ''];
  if (r.bcdd) {
    lineas.push('Propuesta para BCDD (CVDD no la aplicó: la confirma una persona):', `  En la columna Fuente de ${r.bcdd.req}, en ${r.bcdd.contrato}:`, `    ${r.bcdd.linea}`);
    if (r.bcdd.vigentes.length) lineas.push(`  ${unir(r.bcdd.vigentes)} ${r.bcdd.vigentes.length === 1 ? 'está Vigente' : 'están Vigentes'}: una persona puede pasarla${r.bcdd.vigentes.length === 1 ? '' : 's'} a Acordada citando esta evidencia.`);
  } else lineas.push(`Siguiente paso: ${r.siguiente}`);
  return `${lineas.join('\n')}\n`;
}
