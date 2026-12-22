// Adaptador de siembra de pruebas (docs/cvdd.md §7.2): lento y con registro. Cada paso deja una línea en el archivo
// CVDD_LOG_SIEMBRA, para que una prueba vea qué se creó y qué se descartó y en qué orden.
//   CREANDO <journey>        empezó a crear (todavía no devolvió)
//   CREAR <id>               devolvió el espacio
//   DESCARTANDO <id> / DESCARTAR <id>
// CVDD_SIEMBRA_MS: cuánto tarda `crear` (600); CVDD_DESCARTE_MS: cuánto tarda `descartar` (0).
// CVDD_DESCARTE_FALLA=<prefijo>: el `descartar` de los espacios cuyo id empieza así falla (después de CVDD_DESCARTE_MS).
// CVDD_SIEMBRA_LENTA=<journey>=<ms>: el `crear` de ese journey tarda esos ms en vez de CVDD_SIEMBRA_MS.
// CVDD_SIEMBRA_COLGAR=<journey>: el `crear` de ese journey no vuelve nunca (como un backend colgado) y deja un
// temporizador vivo, igual que un socket abierto: solo una señal lo saca del paso.
import { appendFileSync } from 'node:fs';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export function crearAdaptador({ env = process.env } = {}) {
  const log = (linea) => appendFileSync(env.CVDD_LOG_SIEMBRA, `${linea}\n`);
  let n = 0;
  return {
    async crear(journey) {
      log(`CREANDO ${journey.id}`);
      if (env.CVDD_SIEMBRA_COLGAR === journey.id) {
        setInterval(() => {}, 1 << 30);
        return new Promise(() => {});
      }
      const [lento, msLento] = (env.CVDD_SIEMBRA_LENTA ?? '').split('=');
      await dormir(Number(lento === journey.id ? msLento : (env.CVDD_SIEMBRA_MS ?? 600)));
      const id = `${journey.id}-${++n}`;
      log(`CREAR ${id}`);
      return { id, acceso: `http://127.0.0.1:9/?espacio=${id}` };
    },
    async descartar(id) {
      log(`DESCARTANDO ${id}`);
      await dormir(Number(env.CVDD_DESCARTE_MS ?? 0));
      if (env.CVDD_DESCARTE_FALLA && String(id).startsWith(env.CVDD_DESCARTE_FALLA)) {
        log(`FALLO DESCARTAR ${id}`);
        throw new Error('el entorno de pruebas no respondió');
      }
      log(`DESCARTAR ${id}`);
    },
  };
}
