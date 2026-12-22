// Las utilidades de las pruebas también se prueban (S10, D4/D5): sin ellas, una prueba que falla a medias deja procesos vivos
// o corre otro Playwright sin sus navegadores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { entornoSinPlaywright, limpiar, registrarProceso } from './helpers.mjs';

test('D5: el entorno para correr otro Playwright conserva PLAYWRIGHT_BROWSERS_PATH y quita las variables con las que corre este', () => {
  const env = {
    PATH: '/usr/bin', HOME: '/home/x', PLAYWRIGHT_BROWSERS_PATH: '/opt/navegadores', PLAYWRIGHT_TEST_BASE_URL: 'http://x', PW_TEST_HTML_REPORT_OPEN: 'never',
    TEST_WORKER_INDEX: '0', NODE_OPTIONS: '--x', FORCE_COLOR: '1', CI: 'true', CIERTO: 'sí',
  };
  assert.deepEqual(entornoSinPlaywright(env), { PATH: '/usr/bin', HOME: '/home/x', PLAYWRIGHT_BROWSERS_PATH: '/opt/navegadores', CIERTO: 'sí' });
  assert.equal('PLAYWRIGHT_BROWSERS_PATH' in entornoSinPlaywright({ PATH: 'x' }), false, 'si no estaba, no se inventa');
});

test('D4: limpiar mata los procesos registrados, aunque la prueba haya fallado antes de terminarlos', async () => {
  const hijo = registrarProceso(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }));
  await new Promise((ok) => setTimeout(ok, 100));
  assert.equal(hijo.exitCode, null);
  const cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => ok(senal)));
  limpiar();
  assert.equal(await cierre, 'SIGKILL');
});
