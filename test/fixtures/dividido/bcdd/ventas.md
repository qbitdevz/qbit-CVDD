---
bcdd: 1
proyecto: Pedidos Distribuidora Norte — Ventas
cliente: Distribuidora Norte
version: 3
estado: aprobado
actualizado: 2026-04-10
ultima_fuente: docs/reuniones/2026-04-09-division.md
aprobado_equipo: Ana · 2026-04-10 · v3
aprobado_cliente:
---

# Contrato de negocio — Ventas

## 3. Reglas del negocio

| ID | Regla | Ejemplo | Estado | Fuente |
|---|---|---|---|---|
| VEN-RN-01 | Cada comprador tiene un límite de crédito que fija Administración. | — | Acordada | docs/reuniones/2026-03-03-inicio.md · min 12 |
| VEN-RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | — | Acordada | docs/reuniones/2026-03-17-seguimiento.md · min 8 |
| VEN-RN-06 | Un pedido ya despachado no se modifica; se corrige con un pedido nuevo. | — | A confirmar | equipo |

## 4. Requisitos

| ID | Requisito | Estado | Cambio | Listo cuando | Reglas | Fuente |
|---|---|---|---|---|---|---|
| VEN-REQ-03 | Aprobación de pedidos que superan el límite de crédito | Acordado | Sin cambios | Un pedido sobre el límite no llega al depósito hasta que el encargado lo aprueba | VEN-RN-01, VEN-RN-02 | docs/reuniones/2026-03-17-seguimiento.md · min 8 |

## 5. Cambios

### v3 — 2026-04-10 — división por módulo
- Los ID de este módulo llevan el prefijo VEN-; la tabla de equivalencias está en el índice.
