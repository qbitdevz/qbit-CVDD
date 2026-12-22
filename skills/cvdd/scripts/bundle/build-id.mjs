// Identidad del build para la regla de publicación (docs/cvdd.md §7.1): la corrida de `test` y la misión tienen que
// hablar del mismo build. `CVDD_BUILD` manda (en CI, el commit); sin él se usa el commit de git, y si hay cambios sin
// confirmar el id termina en «+sucio» (esos builds no se ofrecen: el mismo id podría ser dos códigos distintos).
// Las corridas que deja el runner de Playwright (`test-results/cvdd` del proyecto, CVDD_CORRIDAS o `--corridas`) no
// cuentan como cambios: son la salida de probar este mismo build, no parte de él.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const SUFIJO_SUCIO = '+sucio';
const RE_ID = /^[A-Za-z0-9._+-]{1,64}$/;

// El id de build que pasa la persona (CVDD_BUILD, --build): lanza un error de una línea si no sirve.
export function validarIdBuild(id, origen = 'CVDD_BUILD') {
  if (!RE_ID.test(id)) throw new Error(`${origen} «${id}» no es un id de build válido (letras, números y . _ + -, hasta 64 caracteres)`);
  return id;
}

function git(raiz, args) {
  const r = spawnSync('git', args, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Cambios sin confirmar del repositorio, sin los que están dentro de `ignorar` (rutas absolutas): null si no se puede saber.
function hayCambios(raiz, ignorar) {
  const arriba = git(raiz, ['rev-parse', '--show-toplevel']);
  const r = spawnSync('git', ['status', '--porcelain', '-z', '-uall'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || arriba === null) return null;
  const dentro = (ruta) => ignorar.some((d) => ruta === d || ruta.startsWith(d + sep));
  const partes = r.stdout.split('\0').filter(Boolean);
  for (let i = 0; i < partes.length; i++) {
    const estado = partes[i].slice(0, 2);
    const ruta = resolve(arriba, partes[i].slice(3));
    if (/[RC]/.test(estado)) i++; // renombrado o copiado: la ruta de origen viene aparte
    if (!dentro(ruta)) return true;
  }
  return false;
}

// → el id, o null si no se puede saber (ni CVDD_BUILD ni un repositorio git con un commit).
// `corridas`: carpeta de las corridas (--corridas), además de `test-results/cvdd` y CVDD_CORRIDAS.
export function idBuild({ raiz, env = process.env, corridas } = {}) {
  const dado = env.CVDD_BUILD?.trim();
  if (dado) return validarIdBuild(dado);
  const commit = git(raiz, ['rev-parse', '--short=12', 'HEAD']);
  if (!commit) return null;
  const ignorar = [join(raiz, 'test-results', 'cvdd'), env.CVDD_CORRIDAS?.trim() && resolve(env.CVDD_CORRIDAS.trim()), corridas && resolve(corridas)].filter(Boolean);
  // git da las rutas con los enlaces simbólicos ya resueltos: las carpetas a ignorar también (las que existen).
  const real = (d) => { try { return realpathSync(d); } catch { return resolve(d); } };
  const cambios = hayCambios(raiz, ignorar.map(real));
  return cambios === null || cambios ? `${commit}${SUFIJO_SUCIO}` : commit;
}
