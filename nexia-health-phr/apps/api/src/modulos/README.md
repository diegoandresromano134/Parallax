# Módulos de dominio

Un módulo NestJS por contexto de dominio. Cada uno es dueño de sus tablas y solo expone servicios; otro módulo no consulta sus tablas directamente. Así se puede separar un módulo en su propio servicio el día que haga falta, sin reescribirlo.

| Carpeta | Módulo | Estado |
|---|---|---|
| `cuentas/` | **A** · Usuarios, familias, roles, invitaciones, permisos de acceso | Esquema completo; endpoint `GET /v1/cuentas/yo` |
| `facturacion/` | **A** · Planes, suscripciones, créditos de IA, up-sell | Esquema completo; `GET /v1/planes`; `CreditosIaService` |
| `historia-clinica/` | **B** · Toggles de cronicidad, eventos médicos, repositorio de estudios | Esquema de `perfil_cronicidad` listo; código pendiente |
| `medicacion/` | **C** · Vademécum, tratamientos, tomas, interacciones | Pendiente |
| `nutricion/` | **D** · OCR de etiquetas, visión de platos, diario nutricional | Pendiente |
| `biometria/` | **E** · Registros manuales e IoT, alertas predictivas | Pendiente |
| `laboratorio/` | **F** · OCR de informes, parseo con LLM, series históricas | Pendiente |

Reglas de este código:

1. Todo acceso a datos clínicos pasa por `ContextoDb.comoUsuario(usuarioId, trx => …)`, que activa RLS.
2. Toda llamada a un proveedor de IA pasa por `CreditosIaService.ejecutarConCreditos`.
3. Al LLM solo llega `TextoDesidentificado` (ver `integraciones/llm/puerto-llm.ts`).
4. Las funciones de seguridad del paciente (alarmas, alertas, interacciones) son deterministas y no consumen créditos.
