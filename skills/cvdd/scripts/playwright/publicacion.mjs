// Regla de publicación (docs/cvdd.md §7.1): «Una misión solo se ofrece al cliente si su journey pasó en modo `test`
// sobre el mismo build». El runner de Playwright deja una corrida por journey (`registrarCorrida`) con el build y la
// huella del journey; `verificarPublicacion` compara con el build de la misión. Solo archivos y comparaciones: sin
// Playwright, para poder probarlo con node --test.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RE_ID_JOURNEY } from '../lib/journey.mjs';
import { SUFIJO_SUCIO } from '../bundle/build-id.mjs';

// Salida de ejecución, no se versiona (igual que `test-results/`): CVDD_CORRIDAS la cambia.
export function dirCorridas(raiz, env = process.env) {
  const dado = env.CVDD_CORRIDAS?.trim();
  return dado ? resolve(dado) : join(raiz, 'test-results', 'cvdd');
}

// `pasos` (opcional): lo que tardó cada paso del journey en esta corrida, [{ ancla, ms }] en orden. Es la referencia de tiempo del informe
// de fricción (docs/cvdd.md §10, hasta que haya misiones). Solo se guardan tiempos válidos (ancla de texto, milisegundos de 0 en adelante),
// enteros; si no queda ninguno el campo no aparece y el registro es el de siempre.
const pasosValidos = (pasos) => (Array.isArray(pasos) ? pasos : [])
  .filter((p) => p !== null && typeof p === 'object' && typeof p.ancla === 'string' && Number.isFinite(p.ms) && p.ms >= 0)
  .map((p) => ({ ancla: p.ancla, ms: Math.round(p.ms) }));

export function registrarCorrida({ dir, journey, huella, build, resultado, fecha = new Date().toISOString(), pasos }) {
  if (typeof journey !== 'string' || !RE_ID_JOURNEY.test(journey)) throw new Error(`«${journey}» no es un id de journey (J-NN)`);
  mkdirSync(dir, { recursive: true });
  const ruta = join(dir, `${journey}.json`);
  const temporal = `${ruta}.${process.pid}.tmp`;
  const tiempos = pasosValidos(pasos);
  const texto = `${JSON.stringify({ cvdd: 1, journey, build: build ?? null, huella, resultado, fecha, ...(tiempos.length ? { pasos: tiempos } : {}) }, null, 2)}\n`;
  writeFileSync(temporal, texto);
  renameSync(temporal, ruta);
  // La última corrida que pasó se guarda aparte (`J-NN.ok.json`): la regla de publicación mira siempre la última de todas, pero la referencia
  // de tiempo del informe de fricción no se pierde porque la corrida siguiente haya fallado.
  if (resultado === 'passed') {
    const rutaOk = join(dir, `${journey}.ok.json`);
    const temporalOk = `${rutaOk}.${process.pid}.tmp`;
    writeFileSync(temporalOk, texto);
    renameSync(temporalOk, rutaOk);
  }
  return ruta;
}

// La corrida de un journey, o null si no hay o el archivo no es una corrida válida (un registro roto no habilita nada).
export function leerCorrida(dir, journey) {
  if (typeof journey !== 'string' || !RE_ID_JOURNEY.test(journey)) return null;
  try {
    const c = JSON.parse(readFileSync(join(dir, `${journey}.json`), 'utf8'));
    return c?.cvdd === 1 && c.journey === journey && typeof c.resultado === 'string' ? c : null;
  } catch {
    return null;
  }
}

// La última corrida de un journey que pasó (aunque después haya fallado otra), o null. Sirve de referencia de tiempo; no habilita ninguna misión.
export function leerCorridaQuePaso(dir, journey) {
  if (typeof journey !== 'string' || !RE_ID_JOURNEY.test(journey)) return null;
  try {
    const c = JSON.parse(readFileSync(join(dir, `${journey}.ok.json`), 'utf8'));
    if (c?.cvdd === 1 && c.journey === journey && c.resultado === 'passed') return c;
  } catch { /* sin copia: puede ser una carpeta de una versión anterior */ }
  const ultima = leerCorrida(dir, journey);
  return ultima?.resultado === 'passed' ? ultima : null;
}

// `journeys`: entradas del bundle de validación ({ id, huella }). → [{ id, ok, motivo? }], uno por journey.
export function verificarPublicacion({ dir, build, journeys }) {
  return journeys.map(({ id, huella }) => {
    const no = (motivo) => ({ id, ok: false, motivo: `${id}: ${motivo}` });
    if (!build) return no('no se sabe cuál es el build (definí CVDD_BUILD, por ejemplo con el commit): no se ofrece la misión.');
    if (build.endsWith(SUFIJO_SUCIO)) return no(`el build ${build} tiene cambios sin confirmar: confirmalos o definí CVDD_BUILD antes de ofrecer la misión.`);
    const corrida = leerCorrida(dir, id);
    if (!corrida) return no('no hay una corrida en modo test sobre este build: corré los journeys en Playwright antes de ofrecer la misión.');
    if (corrida.build !== build) return no(`pasó en modo test sobre el build ${corrida.build ?? 'desconocido'}, no sobre ${build}: corré los journeys otra vez sobre este build.`);
    if (corrida.resultado !== 'passed') return no(`en modo test no pasó sobre el build ${build}: no se ofrece la misión.`);
    if (corrida.huella !== huella) return no('el journey cambió después de la corrida en modo test: corré los journeys otra vez.');
    return { id, ok: true };
  });
}
