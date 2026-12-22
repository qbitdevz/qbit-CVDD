// Único punto de contacto de la aplicación con CVDD (docs/cvdd.md §7.3). `__CVDD_MODO__` es una constante de
// compilación que define el plugin de Vite: con `off` esta rama es código muerto y no queda nada de CVDD en el bundle.
// El `typeof` deja que el código fuente también corra sin compilar (sin el plugin la constante no existe).
if (typeof __CVDD_MODO__ !== 'undefined' && __CVDD_MODO__ !== 'off') import('virtual:cvdd');
