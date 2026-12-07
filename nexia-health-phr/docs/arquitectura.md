# Nexia Health PHR · Arquitectura (iteración 1: núcleo de cuentas)

> Estado: Módulo A (cuentas, nodos familiares, facturación por créditos de IA) y `perfil_cronicidad` implementados y probados en PostgreSQL 16. Módulos B–F: estructura creada, a desarrollar en las próximas iteraciones.

## 1. Alcance

| Módulo | Contexto de dominio | Tipo de dato | Riesgo |
|---|---|---|---|
| A · Cuentas, familias, facturación IA | `identidad`, `facturacion` | PII + datos de pago | Medio |
| B · Historia clínica y cronicidad | `clinica` | PHI | Alto |
| C · Vademécum y adherencia | `clinica` + catálogo | PHI | **Muy alto**: interacciones y alarmas |
| D · Motor metabólico y nutricional | `clinica` + catálogo comunitario | PHI + contenido de usuarios | Alto |
| E · IoT y biometría | `clinica` (series de tiempo) | PHI de alto volumen | **Muy alto**: alertas predictivas |
| F · OCR de laboratorios + LLM | `clinica` + terceros de IA | PHI que sale del perímetro | **Muy alto**: privacidad y exactitud |

Ecosistema: API (NestJS + PostgreSQL), app móvil (React Native), portal web (React), workers de OCR/IA.

## 2. Opinión sobre el stack

| Pieza | Veredicto | Notas |
|---|---|---|
| **PostgreSQL** | Muy buena elección | RLS, JSONB, `EXCLUDE`, triggers diferidos, particionado. El modelo relacional encaja con familias, permisos y facturación. Para series biométricas: particionado mensual + índices BRIN (TimescaleDB no está disponible en RDS/Cloud SQL). Para búsqueda semántica en el vademécum: `pgvector`. |
| **Node.js → NestJS** | NestJS | A esta escala Express termina reinventando Nest: módulos por contexto, inyección de dependencias para cambiar de proveedor de LLM/OCR/pagos sin tocar el dominio, guards y filtros transversales. Nest 12 es ESM y valida con Zod (Standard Schema). |
| **Acceso a datos** | Kysely + SQL primero | Las garantías críticas (RLS por transacción, índices parciales, `EXCLUDE`, triggers, funciones `SECURITY DEFINER`) se expresan en SQL. Prisma/TypeORM las esconden o no las soportan bien. |
| **Arquitectura** | Monolito modular + workers | Un solo código con dos procesos: API HTTP y workers (OCR, LLM, outbox) sobre una cola (SQS o BullMQ). Microservicios recién cuando un módulo lo justifique. |
| **React Native** | Sí, con Expo (dev builds) | BLE (`react-native-ble-plx`), HealthKit / Health Connect, cámara y códigos de barras, notificaciones locales. Datos offline en SQLite cifrada. |
| **React (portal)** | Sí | Monorepo (pnpm + Turborepo) con `packages/contratos`: esquemas Zod compartidos entre API, app y web. |
| **Cloud** | **AWS** (GCP es equivalente; elegir uno solo) | RDS/Aurora PostgreSQL, S3 + KMS + URLs prefirmadas de ≤ 5 min, Textract, KMS para cifrado de campos, y LLMs dentro de la cuenta vía Bedrock. Un único perímetro de cumplimiento, con servicios elegibles para datos de salud y acuerdo de tratamiento de datos. |
| **OCR** | Texto nativo primero | Muchos informes de laboratorio son PDF digitales: extraer la capa de texto es gratis y exacto. Textract / Document AI solo para escaneados y fotos. |
| **LLM (OpenAI/Anthropic)** | Sí, detrás de un puerto | Consumirlos vía Bedrock / Azure OpenAI / Vertex para no sacar PHI del perímetro; retención cero; salida estructurada con JSON Schema y validación posterior; set de evaluación con informes reales desidentificados antes de cada cambio de modelo. |

## 3. Riesgos que conviene resolver ahora

1. **Regulación de software médico.** Las alertas predictivas de glucosa, el motor de interacciones y "derivar al médico" son funciones de soporte a decisiones clínicas: en Argentina pueden encuadrar como producto médico ante ANMAT (y FDA/CE si se exporta). Recomendación: lanzar primero como PHR + recordatorios + registro, y construir el motor clínico con trazabilidad desde el día uno (IEC 62304, ISO 14971) para certificarlo después. Datos de salud = datos sensibles (Ley 25.326): consentimiento expreso, registro de bases ante la AAIP y análisis de transferencia internacional si el LLM procesa fuera del país. Validar con un abogado especializado; también la tensión entre el derecho de supresión y la conservación de la historia clínica (Ley 26.529).

2. **Un "hash anónimo" no alcanza.**
   - El hash de un DNI se revierte por fuerza bruta (el espacio es enumerable). Al LLM no debe viajar **ningún** identificador derivado del paciente: solo un `solicitud_id` aleatorio que se resuelve en nuestra base (`facturacion.consumo_ia_log`).
   - El riesgo real está en el **contenido**: el PDF de laboratorio trae nombre, DNI, fecha de nacimiento, médico, obra social y número de protocolo. El texto del OCR se desidentifica **antes** del LLM (NER con Microsoft Presidio en español + reglas para DNI/CUIT/matrículas). El puerto `ProveedorLlm` solo acepta `TextoDesidentificado`, así que olvidarlo es un error de compilación.
   - En la base: PII en `identidad`, PHI en `clinica` bajo un seudónimo (`paciente_id`, UUID v4), roles distintos para API y workers.

3. **El LLM no es la fuente de verdad clínica.** Interacciones medicamentosas: base curada/licenciada + reglas deterministas; el LLM solo explica. Valores de laboratorio: validación de unidad y rango plausible + confirmación del usuario. Diagnósticos inferidos (HbA1c alta → prediabetes): nunca se activan sin confirmación humana (lo garantiza un `CHECK` en `perfil_cronicidad`).

4. **IoT realista.** Los monitores continuos de glucosa no se leen por BLE directo (protocolos cerrados): integrar vía HealthKit / Health Connect y APIs de fabricantes. Glucómetros capilares y balanzas sí: perfiles Bluetooth estándar (Glucose 0x1808, Weight Scale 0x181D).

5. **Alarmas de medicación.** Notificaciones **locales** programadas en el dispositivo (funcionan sin conexión); el push del servidor sirve para escalar al cuidador ("Dora no confirmó la toma de las 8:00"). iOS no permite alarmas persistentes sin la autorización de Critical Alerts de Apple.

6. **Monetización sin comprometer la seguridad.** La falta de créditos nunca bloquea alarmas, alertas ni interacciones (son deterministas y no pasan por el medidor), y la mora nunca quita el acceso a la historia clínica.

7. **Fotos de platos.** La estimación calórica por visión tiene error alto: mostrar rangos y no usarla jamás para calcular dosis de insulina.

8. **Base nutricional comunitaria.** Partir de Open Food Facts (licencia ODbL: obliga a compartir mejoras de la base) + reglas deterministas para azúcares ocultos (sinónimos: jarabe de maíz de alta fructosa, dextrosa, maltodextrina…), sellos de la Ley 27.642 y logo "Sin TACC". El LLM propone; un umbral de confianza y la comunidad confirman.

## 4. Modelo de datos del Módulo A + cronicidad

### Decisiones

- **Persona ≠ cuenta ≠ pertenencia.** `clinica.pacientes` (seudónimo clínico) ↔ `identidad.usuarios` (PII, con o sin login) ↔ `identidad.miembros_familia` (rol dentro de una familia). Un usuario puede estar en varias familias: hijo de padres separados, hijo adulto que co-administra la familia de sus padres.
- **Roles:** `titular`, `co_admin`, `dependiente` y un cuarto rol, `miembro` (adulto o adolescente con app propia y sin permisos de administración). Administrar la familia **no** da acceso a la historia de otro adulto: eso requiere un permiso explícito (`identidad.permisos_acceso`), con alcance y con o sin datos reservados (p. ej. salud mental).
- **Invariantes en la base (no solo en la API):** exactamente un titular activo por familia, titular de una sola familia, dependiente ⇒ cuenta gestionada, titular y co-admin mayores de edad, límites del plan con bloqueo de la familia para altas concurrentes. Los que involucran varias filas se verifican al `COMMIT` (triggers diferidos), lo que permite emancipar a un dependiente o transferir la titularidad en una transacción.
- **Créditos, no tokens.** El usuario ve créditos; `tarifas_ia` convierte tokens, páginas o imágenes en créditos por funcionalidad y modelo. Saldo por familia y período (`saldos_ia`, sin solapamientos por `EXCLUDE`). Flujo reservar → confirmar/liberar con idempotencia por `solicitud_id`. La reserva es un `UPDATE` condicional atómico: 40 reservas simultáneas sobre 730 créditos aceptaron exactamente 14 de 50, sin sobregiro. Al cruzar 80 % y 100 % se emite un evento para el up-sell.
- **Toggles con historia.** `perfil_cronicidad` tiene una fila por (paciente, patología), con `activo`, parámetros personales validados por un JSON Schema del catálogo, `es_reservado` y `compartir_con_ia` (consentimiento granular). Cada cambio escribe un historial inmutable y un evento en el outbox, en la misma transacción, para que el motor de reglas invalide su caché al instante.
- **Seguridad en profundidad.** RLS sobre `clinica` y `trazabilidad` con el usuario fijado por transacción. Saldos, historial y outbox solo se modifican mediante funciones `SECURITY DEFINER`. La API no tiene `DELETE` sobre datos clínicos. El worker clínico no ve el esquema `identidad` y solo ve los toggles que el paciente compartió con la IA.
- **Convenciones:** nombres en `snake_case` minúscula (sin comillas en PostgreSQL), UUID v7 para PK (índices compactos) y v4 para el seudónimo clínico (v7 expone la fecha de creación), `creado_en`/`actualizado_en` automáticos, bajas lógicas.

### Diagrama

```mermaid
erDiagram
  PLANES ||--o{ SUSCRIPCIONES : contrata
  FAMILIAS ||--o{ SUSCRIPCIONES : tiene
  FAMILIAS ||--o{ MIEMBROS_FAMILIA : agrupa
  USUARIOS ||--o{ MIEMBROS_FAMILIA : "rol por familia"
  USUARIOS ||--|| PACIENTES : seudonimo
  FAMILIAS ||--o{ INVITACIONES_FAMILIA : invita
  USUARIOS ||--o{ PERMISOS_ACCESO : "otorga y recibe"
  SUSCRIPCIONES ||--o{ SALDOS_IA : "saldo por periodo"
  SALDOS_IA ||--o{ CONSUMO_IA_LOG : descuenta
  TARIFAS_IA ||--o{ CONSUMO_IA_LOG : valoriza
  PAQUETES_CREDITOS ||--o{ COMPRAS_CREDITOS : vende
  SALDOS_IA ||--o{ COMPRAS_CREDITOS : acredita
  PACIENTES ||--o{ PERFIL_CRONICIDAD : toggles
  PATOLOGIAS ||--o{ PERFIL_CRONICIDAD : cataloga
  PERFIL_CRONICIDAD ||--o{ PERFIL_CRONICIDAD_HISTORIAL : versiona
```

### Archivos

| Migración | Contenido |
|---|---|
| `0001_nucleo.sql` | Extensiones, esquemas, roles, `uuid_generate_v7()`, outbox, utilidades |
| `0002_identidad.sql` | `pacientes`, `usuarios`, `familias`, `miembros_familia`, `invitaciones_familia`, `permisos_acceso` + invariantes |
| `0003_facturacion_ia.sql` | `planes`, `suscripciones`, `saldos_ia`, `tarifas_ia`, `consumo_ia_log`, `paquetes_creditos`, `compras_creditos` + funciones de créditos |
| `0004_clinica_cronicidad.sql` | `patologias`, `perfil_cronicidad`, `perfil_cronicidad_historial` |
| `0005_seguridad.sql` | `registro_accesos`, funciones de acceso, políticas RLS y privilegios |

## 5. Estructura del repositorio

```
nexia-health-phr/
├── apps/
│   ├── api/                         NestJS (este entregable)
│   ├── mobile/                      React Native + Expo (próximo)
│   └── web/                         React, portal web (próximo)
├── packages/contratos/              esquemas Zod compartidos (próximo)
├── docs/arquitectura.md
└── docker-compose.yml               PostgreSQL 16 local

apps/api/
├── db/
│   ├── migraciones/                 SQL versionado e inmutable
│   ├── semillas/                    catálogo de patologías (+ desarrollo/: planes y tarifas demo)
│   ├── pruebas/                     pruebas SQL de invariantes, créditos y RLS
│   └── docker/                      roles para el contenedor local
├── scripts/migrar.mts               runner con checksums y advisory lock
└── src/
    ├── main.ts · app.module.ts
    ├── config/                      variables de entorno validadas con Zod
    ├── nucleo/
    │   ├── base-de-datos/           Kysely + ContextoDb (usuario por transacción → RLS)
    │   ├── autenticacion/           guard OIDC (JWKS) + decoradores
    │   ├── errores/                 SQLSTATE → HTTP sin exponer datos de la fila
    │   └── monitoreo/               sondas /monitoreo/vivo y /monitoreo/listo
    ├── modulos/
    │   ├── cuentas/          (A)    GET /v1/cuentas/yo
    │   ├── facturacion/      (A)    GET /v1/planes · CreditosIaService
    │   ├── historia-clinica/ (B)
    │   ├── medicacion/       (C)
    │   ├── nutricion/        (D)
    │   ├── biometria/        (E)
    │   └── laboratorio/      (F)
    └── integraciones/               puertos: llm/ ocr/ almacenamiento/ pagos/ notificaciones/
```

## 6. Próximos pasos del núcleo de usuarios

1. Registro: alta de titular + familia + suscripción de prueba + período de créditos, en una transacción (`@PermitirSinRegistro`).
2. Alta de dependientes, invitaciones de co-admin (token por email), permisos de acceso, emancipación y transferencia de titularidad.
3. Webhooks del proveedor de pagos (renovación → `abrir_periodo_creditos`, compra → `acreditar_compra`) y tarea periódica `liberar_reservas_vencidas`.
4. Relay del outbox, registro de accesos por interceptor, id de correlación y logs sin PHI (pino con redacción).
5. Tipos Kysely generados con `kysely-codegen`, pruebas e2e en CI con PostgreSQL de servicio.
