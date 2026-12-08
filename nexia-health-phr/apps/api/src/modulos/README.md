# Módulos de dominio

Un módulo NestJS por contexto de dominio. Cada uno es dueño de sus tablas y solo expone servicios; otro módulo no consulta sus tablas directamente. Así se puede separar un módulo en su propio servicio el día que haga falta, sin reescribirlo. (Excepción acotada: `familias/autorizacion-familia.ts` resuelve el rol en una familia y lo usa también `facturacion`.)

| Carpeta | Módulo | Estado |
|---|---|---|
| `cuentas/` | **A** · Registro, perfil, consentimientos | Completo |
| `familias/` | **A** · Familias, dependientes, roles, invitaciones, emancipación, permisos de acceso | Completo |
| `facturacion/` | **A** · Planes, suscripciones (Mercado Pago), paquetes de créditos, créditos de IA | Completo; `CreditosIaService` listo para los módulos de IA |
| `historia-clinica/` | **B** · Toggles de cronicidad y motor de reglas, eventos médicos, repositorio de estudios, registro de accesos | Completo; exporta `AccesoHistoria`, `MotorReglasService` y `CatalogoPatologias` para C–F |
| `medicacion/` | **C** · Vademécum, tratamientos, agenda y tomas, adherencia, motor de interacciones | Completo; aporta la medicación vigente al motor de reglas (`FuenteMedicacion`) |
| `nutricion/` | **D** · Analizador de etiquetas, escáneres de etiquetas y platos con IA, base nutricional comunitaria, diario nutricional | Completo; usa `MotorReglasService` (toggles y medicación) y `CreditosIaService` |
| `biometria/` | **E** · Registros biométricos (manuales, Apple Salud, Health Connect, equipos Bluetooth), evaluación y valores críticos, resumen con GMI | Completo salvo las alertas predictivas; usa `MotorReglasService` (rangos objetivo de los toggles) |
| `laboratorio/` | **F** · OCR de informes, parseo con LLM, series históricas | Pendiente |

Reglas de este código:

1. Todo acceso a datos clínicos pasa por `ContextoDb.comoUsuario(usuarioId, trx => …)`, que activa RLS. Para la historia de una persona, por `AccesoHistoria.ejecutar`, que además resuelve los permisos y registra el acceso.
2. Toda llamada a un proveedor de IA pasa por `CreditosIaService.ejecutarConCreditos`.
3. Al LLM solo llega `TextoDesidentificado` (ver `integraciones/llm/puerto-llm.ts`).
4. Las funciones de seguridad del paciente (alarmas, alertas, interacciones, reglas de los toggles) son deterministas y no consumen créditos.
5. Nunca se llama a un servicio externo (pagos, IA, OCR, almacenamiento) con una transacción abierta.
6. Los cuerpos se validan con esquemas Zod en el parámetro (`@Body({ schema })`); los errores de dominio responden `{ codigo }` en `snake_case`.
