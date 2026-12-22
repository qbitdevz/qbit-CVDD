// Fixture: records that it was loaded, so a test can prove the guard runs before the import.
globalThis.__cvddAdaptadorCargado = true;
export function crearAdaptador() {
  globalThis.__cvddAdaptadorCreado = true;
  return { crear: async () => ({ acceso: 'http://127.0.0.1:1/', id: '1' }), descartar: async () => {} };
}
