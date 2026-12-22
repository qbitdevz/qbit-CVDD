// Identidad del build para la regla de publicación (docs/cvdd.md §7.1): la corrida de `test` y la misión tienen que
// hablar del mismo build. `CVDD_BUILD` manda (en CI, el commit); sin él se usa el commit de git, y si hay cambios sin
// confirmar el id termina en «+sucio» (esos builds no se ofrecen: el mismo id podría ser dos códigos distintos).
import { spawnSync } from 'node:child_process';

export const SUFIJO_SUCIO = '+sucio';
const RE_ID = /^[A-Za-z0-9._+-]{1,64}$/;

function git(raiz, args) {
  const r = spawnSync('git', args, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout.trim() : null;
}

// → el id, o null si no se puede saber (ni CVDD_BUILD ni un repositorio git con un commit).
export function idBuild({ raiz, env = process.env } = {}) {
  const dado = env.CVDD_BUILD?.trim();
  if (dado) {
    if (!RE_ID.test(dado)) throw new Error(`CVDD_BUILD «${dado}» no es un id de build válido (letras, números y . _ + -, hasta 64 caracteres)`);
    return dado;
  }
  const commit = git(raiz, ['rev-parse', '--short=12', 'HEAD']);
  if (!commit) return null;
  const cambios = git(raiz, ['status', '--porcelain']);
  return cambios === null || cambios !== '' ? `${commit}${SUFIJO_SUCIO}` : commit;
}
