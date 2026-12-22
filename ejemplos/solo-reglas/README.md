# Ejemplo mínimo: CVDD sola (`fuente: { tipo: propia }`)

Sin BCDD: las reglas viven en `cvdd/reglas.md` (misma tabla que la sección 3 de un contrato BCDD) y los
journeys las citan con el mismo bloque `contrato:`, pero sin `req`. La página de `app/` es estática: solo
muestra las anclas `data-cvdd-id` que el lint comprueba.

```sh
node skills/cvdd/scripts/cvdd.mjs lint ejemplos/solo-reglas   # 0 errores, 0 advertencias
```
