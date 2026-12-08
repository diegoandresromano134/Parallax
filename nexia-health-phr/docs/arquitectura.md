# Nexia Health PHR · Arquitectura

> Estado (iteración 6):
> - **Módulo A** completo: registro, familias, dependientes, invitaciones, emancipación, permisos de acceso, consentimientos, suscripciones y créditos con Mercado Pago.
> - **Módulo B** completo: toggles de cronicidad con motor de reglas, eventos médicos y repositorio de estudios en S3 con URLs firmadas (sección 6).
> - **Módulo C** completo: buscador del vademécum, tratamientos con alarmas, tomas y adherencia, y motor de interacciones (sección 7). El catálogo de interacciones es una semilla a validar y el vademécum oficial todavía no se importa (D16, D20).
> - **Módulo D** completo: analizador de etiquetas con sellos y azúcares ocultos, escáneres de etiquetas y platos con IA, base nutricional comunitaria y diario nutricional (sección 8). El diccionario de ingredientes es una base a revisar por un profesional (D22, D27).
> - **Módulo E** completo salvo las alertas predictivas: registros biométricos con evaluación frente al objetivo personal, sincronización con Apple Salud y Health Connect, equipos Bluetooth (glucómetros, balanzas, tensiómetros, termómetros, bandas) y avisos de valores críticos (sección 9). Los umbrales clínicos son un punto de partida a revisar por profesionales (D31, D33).
> - Módulo F: estructura creada.
>
> Decisiones de producto y pendientes: [decisiones.md](decisiones.md).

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

## 4. Modelo de datos de los módulos A y B

El del módulo C está en la sección 7, el del D en la 8 y el del E en la 9.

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
  USUARIOS ||--o{ CONSENTIMIENTOS : acepta
  SUSCRIPCIONES ||--o{ COBROS_SUSCRIPCION : "débitos mensuales"
  EVENTOS_PAGO }o..o{ COBROS_SUSCRIPCION : "notifica (se re-consulta)"
  PACIENTES ||--o{ EVENTOS_MEDICOS : historia
  PATOLOGIAS |o--o{ EVENTOS_MEDICOS : relaciona
  PACIENTES ||--o{ ESTUDIOS : repositorio
  EVENTOS_MEDICOS |o--o{ ESTUDIOS : adjunta
  EVENTOS_MEDICOS ||--o{ HISTORIAL_CAMBIOS : versiona
  ESTUDIOS ||--o{ HISTORIAL_CAMBIOS : versiona
```

### Archivos

| Migración | Contenido |
|---|---|
| `0001_nucleo.sql` | Extensiones, esquemas, roles, `uuid_generate_v7()`, outbox, utilidades |
| `0002_identidad.sql` | `pacientes`, `usuarios`, `familias`, `miembros_familia`, `invitaciones_familia`, `permisos_acceso` + invariantes |
| `0003_facturacion_ia.sql` | `planes`, `suscripciones`, `saldos_ia`, `tarifas_ia`, `consumo_ia_log`, `paquetes_creditos`, `compras_creditos` + funciones de créditos |
| `0004_clinica_cronicidad.sql` | `patologias`, `perfil_cronicidad`, `perfil_cronicidad_historial` |
| `0005_seguridad.sql` | `registro_accesos`, funciones de acceso, políticas RLS y privilegios |
| `0006_estado_pendiente_pago.sql` | Estado `pendiente_pago` de la suscripción (migración propia por el `ALTER TYPE`) |
| `0007_consentimientos_y_cobros.sql` | `consentimientos`, emancipación en `invitaciones_familia`, `cobros_suscripcion` con renovación/mora/expiración, `eventos_pago`, vencimientos |
| `0008_consentimientos_vigentes_y_eventos.sql` | Consentimientos re-otorgables tras revocarlos; evento `identidad.invitacion.creada` en el outbox |
| `0009_historia_clinica.sql` | Módulo B: `patologias.reglas`, `eventos_medicos`, `estudios`, `historial_cambios`, RLS, cupo de almacenamiento y purga de archivos |
| `0010_medicacion.sql` | Módulo C: esquema `vademecum` (clases, principios, medicamentos, componentes, interacciones), `tratamientos`, `tramos_pauta`, `tomas`, agenda, avisos de tomas sin registrar, RLS |
| `0011_nutricion.sql` | Módulo D: esquema `nutricion` (diccionario de ingredientes, `productos`, `confirmaciones_producto`, `propuestas`, `votos_propuesta`), `diario_nutricional`, RLS |
| `0012_biometria.sql` | Módulo E: `dispositivos_biometricos`, `registros_biometricos` particionada por mes (esquema `particiones`), umbrales críticos y aviso por el outbox, historial, RLS |

## 5. API del núcleo de usuarios

Prefijo `/v1`. Errores: `{ codigo, mensaje?, sugerencia? }`; validación: `422 { codigo: "datos_invalidos", errores: [{ campo, mensaje }] }`.

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /planes` · `GET /paquetes-creditos` · `GET /documentos-legales` | Público | Catálogos y versiones vigentes de los documentos |
| `POST /registro` | Token sin cuenta, email verificado | Crea la cuenta (seudónimo clínico + usuario + consentimientos) |
| `GET /cuentas/yo` | Usuario | Perfil, familias con suscripción y créditos, documentos pendientes |
| `POST /consentimientos` · `DELETE /consentimientos/:tipo` | La persona o su custodio | Aceptar versiones nuevas / revocar el opcional de IA |
| `POST /familias` | Usuario | Crea la familia (titular) con período de prueba y créditos |
| `GET /familias/:id` | Integrante con cuenta | Integrantes, rol propio y suscripción |
| `POST /familias/:id/dependientes` · `PATCH …/dependientes/:usuarioId` | Titular, co-admin | Alta (con consentimiento por representación) y edición |
| `PATCH /familias/:id/integrantes/:usuarioId` | Titular (rol) · admins (parentesco) | Co-admin ↔ miembro |
| `DELETE /familias/:id/integrantes/:usuarioId` | Titular, co-admin (miembros), uno mismo | Baja o salida voluntaria |
| `POST /familias/:id/titularidad` | Titular | Transferencia (el anterior queda co-admin) |
| `POST /familias/:id/invitaciones` · `GET` · `DELETE …/:invitacionId` | Titular (co-admin y miembro), co-admin (miembro) | Invitación con enlace de un solo uso (7 días) |
| `POST /familias/:id/dependientes/:usuarioId/emancipacion` | Titular, co-admin | Invita al dependiente (≥ 13) a tener su propia cuenta |
| `GET /invitaciones/recibidas` · `POST /invitaciones/aceptar` · `POST /invitaciones/:id/rechazar` | Email verificado igual al invitado | Ver, aceptar (por id o token) y rechazar |
| `POST /permisos` · `GET /permisos` · `DELETE /permisos/:id` | La persona o su custodio; el beneficiario puede renunciar | Acceso delegado a la historia clínica |
| `POST /familias/:id/suscripcion/pago` · `POST …/suscripcion/cancelacion` | Titular | Checkout del débito automático / cancelación al fin del período |
| `POST /familias/:id/compras-creditos` | Integrante con cuenta | Checkout de un paquete de créditos |
| `POST /pagos/notificaciones/mercado-pago` | Mercado Pago (firma `x-signature`) | Webhook idempotente |

A quien no integra una familia se le responde `404` (no se revela que existe). Los invariantes los garantiza la base:

- un titular;
- mayoría de edad;
- límites del plan (`402 limite_cuentas` / `limite_dependientes`);
- coherencia entre rol y tipo de cuenta;
- unicidad de email y documento (`409 email_ya_registrado` / `documento_ya_registrado`).

## 6. Módulo B · Historia clínica

### Toggles de cronicidad y motor de reglas

- `PUT /historias/:usuarioId/cronicidad/:patologia` crea o modifica el toggle de una patología y **responde con las reglas ya recalculadas**: activar o desactivar un toggle cambia las reglas en la misma respuesta. Además, cada cambio publica `clinica.perfil_cronicidad.cambiado` en el outbox para los consumidores asíncronos.
- Las reglas son **datos del catálogo** (`clinica.patologias.reglas`), no código. Cinco tipos:
  - `evitar_ingrediente` (con o sin trazas);
  - `limite_diario` (por nutriente);
  - `rango_objetivo` (glucemia, presión, HbA1c);
  - `vigilar`;
  - `advertencia`.
- Cada regla puede depender de un parámetro personal del toggle, que se valida con el JSON Schema de la patología.
- El motor (`motor-reglas.ts`, función pura) combina todos los toggles activos hacia lo más restrictivo:
  - el límite más bajo;
  - la intersección de los rangos;
  - si la intersección queda vacía, `conflicto: true`.
- La respuesta lleva una `huella` (SHA-256), que también va como `ETag`: con `If-None-Match`, `304`.
- **Seguridad antes que consentimiento:** las restricciones se aplican con todo toggle activo. El `contextoIa` (lo que podrá recibir el asistente) exige además el consentimiento `procesamiento_ia` vigente y `compartirConIa` en el toggle. Las patologías sensibles nacen reservadas y fuera del contexto de la IA.
- Cambiar las reglas de una patología en el catálogo sube `version_reglas` y publica `clinica.patologia.reglas_cambiadas`.

### Eventos médicos

- Tipos: cirugía, internación, vacuna, accidente, consulta, diagnóstico y otro.
- Fecha con precisión de día, mes o año, para lo que se recuerda aproximado ("en 2015"). Fecha de fin opcional, para internaciones.
- Detalles propios de cada tipo, validados: vacuna (dosis y lote), cirugía (anestesia) e internación (terapia intensiva).
- Vincular un evento a una patología sensible lo reserva.

### Repositorio de estudios

```mermaid
sequenceDiagram
  participant App
  participant API
  participant S3
  App->>API: POST /estudios (metadatos + nombre, tipo, tamaño, SHA-256)
  API->>API: cupo de la familia, deduplicación, fila pendiente_carga
  API-->>App: URL firmada de PUT (5 min; tipo, tamaño y checksum firmados)
  App->>S3: PUT del archivo (S3 verifica el checksum)
  App->>API: POST /estudios/:id/confirmacion
  API->>S3: HEAD (tamaño, tipo, SHA-256)
  API-->>App: estudio disponible
  App->>API: GET /estudios/:id/descarga
  API-->>App: URL firmada de GET (5 min), registrada si no es la propia persona
```

- **El archivo nunca pasa por la API.**
- La clave del objeto (`pacientes/<seudónimo>/estudios/<id>`) la deriva la base.
- Formatos: PDF, JPEG, PNG, HEIC, WebP y DICOM, hasta 50 MiB.
- **Cupo:** es de la familia (`planes.almacenamiento_mb`) y cuenta también las cargas pendientes. Sin suscripción vigente responde `402 suscripcion_requerida`; sin espacio, `402 almacenamiento_insuficiente`.
- **Mismo archivo:** el mismo archivo no se guarda dos veces para un paciente (`409 estudio_duplicado`). Reintentar una carga sin terminar reutiliza el estudio.
- **Limpieza:** una tarea horaria descarta las cargas no confirmadas en 24 h y borra del bucket los archivos de estudios eliminados.

### Acceso y trazabilidad

- `AccesoHistoria` es la puerta de todos los endpoints. Resuelve los permisos del actor con las mismas funciones que usa RLS:
  - lectura;
  - escritura;
  - datos reservados;
  - control pleno: la propia persona o su custodio.
- Sin acceso responde `404 historia_no_encontrada`, y el intento denegado queda en `trazabilidad.registro_accesos`.
- Toda lectura, escritura o descarga hecha por otra persona queda registrada. El paciente (o su custodio) la consulta en `GET …/accesos`.
- **Eliminación lógica:** eventos y estudios eliminados quedan congelados. Cada versión queda en `clinica.historial_cambios`, con quién hizo el cambio.

### API

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /patologias` | Público | Catálogo con esquema de parámetros y reglas |
| `GET /historias` | Usuario | Historias que puede abrir: propia, a cargo, compartidas |
| `GET /historias/:usuarioId` | Con acceso | Resumen: persona, permisos, toggles activos, conteos, cupo |
| `GET …/cronicidad` · `PUT …/cronicidad/:patologia` | Lectura · escritura | Toggles; el `PUT` devuelve las reglas recalculadas (`version` opcional → `409 conflicto_de_version`) |
| `GET …/cronicidad/:patologia/historial` | Control pleno | Línea de tiempo del toggle |
| `GET …/reglas` | Con acceso | Restricciones y contexto de IA, con `ETag` |
| `GET` · `POST …/eventos` · `GET` · `PATCH` · `DELETE …/eventos/:id` | Lectura · escritura | Eventos médicos (filtros: `tipo`, `desde`, `hasta`) |
| `POST …/estudios` · `POST …/estudios/:id/confirmacion` | Escritura | Carga en dos pasos |
| `GET …/estudios` · `GET` · `PATCH` · `DELETE …/estudios/:id` | Lectura · escritura | Repositorio (filtros: `tipo`, `eventoId`) |
| `GET …/estudios/:id/descarga` | Con acceso | URL firmada de descarga (`disposicion`: `inline` o `attachment`) |
| `GET …/eventos/:id/historial` · `GET …/estudios/:id/historial` | Control pleno | Versiones con autor |
| `GET …/accesos` | Control pleno | Registro de accesos (`limite` ≤ 200) |

`…` = `/historias/:usuarioId`. Quien no ve datos reservados no los recibe en ningún endpoint, tampoco en las reglas. No puede crearlos ni quitarles la reserva: `403 sin_acceso_a_datos_reservados`.

## 7. Módulo C · Vademécum y adherencia

### Vademécum

- Esquema `vademecum`, de referencia: la API y los workers solo lo leen; se carga con semillas o importaciones.
  - `principios_activos` con código ATC y `clases` terapéuticas (AINE, ISRS, antagonistas de la vitamina K…), que permiten reglas por grupo y detectar duplicidades.
  - `medicamentos`: una fila por presentación comercial, con los identificadores del Vademécum Nacional de Medicamentos (certificado ANMAT, troquel, GTIN), condición de venta y excipientes de declaración relevante (`NULL` = sin datos).
  - `componentes`: la composición; un producto puede combinar principios (losartán + hidroclorotiazida).
- **Búsqueda** por nombre comercial o principio activo, sin acentos y tolerante a errores de tipeo (`pg_trgm`), o por el código de barras de la caja (GTIN-13 o GTIN-14, con dígito verificador). La búsqueda por nombre muestra solo lo comercializado; la del código de barras, también lo discontinuado.
- **Contenido actual:** una semilla de referencia (35 principios, 18 clases, 24 interacciones medicamento-medicamento y 10 medicamento-patología, a validar) y, en desarrollo, 30 productos ficticios. El importador del vademécum oficial está pendiente (D16, D20).

### Tratamientos

- Qué se toma, una de tres formas: un producto del vademécum, un principio activo (prescripción por nombre genérico) o un **nombre libre**, que queda fuera de la validación de interacciones. El medicamento no se cambia: otro medicamento es otro tratamiento.
- Dosis (cantidad y unidad), pauta y zona horaria. Pautas:
  - `diaria`: horarios fijos;
  - `dias_semana`;
  - `cada_dias`: cada N días desde el inicio;
  - `cada_horas`: 1, 2, 3, 4, 6, 8 o 12, desde una hora;
  - `segun_necesidad`: sin agenda, con máximo diario e intervalo mínimo opcionales.
- Los horarios son **de la pared** en la zona del tratamiento (por defecto `America/Argentina/Buenos_Aires`): las 08:00 siguen siendo las 08:00 aunque cambie el horario de verano.
- **Tramos:** cada cambio de pauta, dosis o zona abre un tramo (`clinica.tramos_pauta`, lo escribe un trigger). La agenda pasada se calcula con la indicación de entonces y solo desde que el tratamiento se registró.
- **Vigencia:** sin finalizar, sin eliminar y sin fecha de fin pasada. Finalizar (`completado`, `efecto_adverso`…) es definitivo; eliminar es para un registro erróneo.
- Un psicofármaco (principio sensible) o un tratamiento vinculado a una patología sensible **nace reservado** y fuera del contexto de la IA, igual que los toggles (D13).
- Historial de versiones con autor, bloqueo optimista y eventos en el outbox, como eventos y estudios (D14).

### Motor de interacciones

`motor-interacciones.ts` es una función pura y determinística, sin IA ni créditos. Cruza la medicación vigente (y el medicamento que se quiere agregar) con las reglas del vademécum, los toggles activos y los ingredientes que el motor de reglas indica evitar:

| Tipo | Detecta | Severidad |
|---|---|---|
| `interaccion` | Medicamento-medicamento, por principio o por clase | La de la regla más severa del par |
| `duplicidad` | El mismo principio en dos tratamientos (posible dosis repetida) · dos de una clase con alerta de duplicidad | `grave` · `moderada` |
| `patologia` | Medicamento con un toggle activo; la regla puede depender de un parámetro (p. ej. estadio de la enfermedad renal) | La de la regla |
| `excipiente` · `excipientes_sin_datos` | Un excipiente declarado que los toggles piden evitar (gluten con celiaquía) · producto sin datos de excipientes | `grave` · `informativa` |
| `sin_validar` | Medicamento cargado con nombre libre | `informativa` |
| `interaccion_reservada` | Interacción o duplicidad con medicación reservada que el actor no ve (D19) | La más alta, sin más datos |

- **Confirmación:** las alertas `grave` y `contraindicada` bloquean el alta: `409 interacciones_sin_confirmar`, con las alertas y sus claves. Repetir el pedido con esas claves en `confirmarInteracciones` lo registra, y la confirmación queda guardada con el tratamiento (D17).
- Al agregar un toggle, la medicación ya registrada también se revisa: `GET …/interacciones` lista las alertas vigentes y cuáles se confirmaron.

### Agenda, alarmas y tomas

```mermaid
sequenceDiagram
  participant App
  participant API
  participant Tarea as Tarea (cada 5 min)
  participant Outbox
  App->>API: GET /agenda (próximos días)
  API-->>App: horarios con instante, hora local, dosis y configuración de la alarma
  App->>App: programa notificaciones locales con "Tomado" y "Omitido" (funcionan sin conexión)
  App->>API: POST /tomas (horario + estado), idempotente por horario
  Tarea->>API: clinica.avisar_tomas_sin_registrar()
  API->>Outbox: clinica.toma.sin_registrar (una vez por horario vencido, si el tratamiento lo pide)
```

- La **agenda** expande las pautas en instantes concretos (`clinica.tomas_programadas`), con su estado: `programada`, `pendiente` (dentro de la tolerancia), `tomada`, `omitida` o `sin_registrar`.
- La **alarma** la programa el dispositivo (D18): se repite cada `repetirCadaMinutos` hasta `repeticionesMaximas` veces o hasta que la persona responde.
- **Una respuesta por horario:** responder dos veces lo mismo (dos dispositivos, un reintento sin conexión) devuelve la toma existente (`200`); responder distinto es `409 toma_ya_registrada` y se corrige con `PATCH`. Se puede responder hasta 12 h antes del horario.
- **A demanda:** las tomas de una pauta `segun_necesidad` avisan si superan el máximo diario o no respetan el intervalo mínimo, sin bloquear: la toma ya ocurrió.
- **Aviso de tomas sin registrar:** con `avisarOmision`, cada horario cuya tolerancia vence sin respuesta publica `clinica.toma.sin_registrar` en el outbox, una sola vez. El envío push a la persona y sus custodios espera el relay del outbox (D20).
- **Adherencia:** por tratamiento y total, sobre los horarios ya resueltos (con respuesta, o sin ella y con la tolerancia vencida). Las tomas a demanda se informan aparte.

### Integración con el motor de reglas

- El módulo C le aporta a `MotorReglasService` (módulo B) la medicación vigente, sin que B lea sus tablas: un elemento por principio activo, con sus reglas (p. ej. warfarina: vigilar la vitamina K; tramadol: evitar el alcohol).
- `GET …/reglas` las suma a las de los toggles: `medicamentosActivos`, restricciones con origen en `patologias` y `medicamentos`, y `contextoIa.medicamentos` (solo los tratamientos que se comparten con la IA).
- El módulo C usa de B el acceso a la historia (`AccesoHistoria`), los toggles y el catálogo de patologías (`CatalogoPatologias`).

### Modelo

```mermaid
erDiagram
  CLASES }o--o{ PRINCIPIOS_ACTIVOS : agrupa
  MEDICAMENTOS ||--o{ COMPONENTES : contiene
  PRINCIPIOS_ACTIVOS ||--o{ COMPONENTES : "es parte de"
  PRINCIPIOS_ACTIVOS |o--o{ INTERACCIONES : "lado a o b"
  CLASES |o--o{ INTERACCIONES : "lado a o b"
  PATOLOGIAS ||--o{ INTERACCIONES_PATOLOGIA : condiciona
  PACIENTES ||--o{ TRATAMIENTOS : toma
  MEDICAMENTOS |o--o{ TRATAMIENTOS : producto
  PRINCIPIOS_ACTIVOS |o--o{ TRATAMIENTOS : generico
  TRATAMIENTOS ||--o{ TRAMOS_PAUTA : "indicación por período"
  TRATAMIENTOS ||--o{ TOMAS : registra
  TRATAMIENTOS ||--o{ AVISOS_TOMA : "avisos enviados"
  TRATAMIENTOS ||--o{ HISTORIAL_CAMBIOS : versiona
```

### API

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /vademecum/medicamentos?q=` · `?gtin=` | Usuario | Búsqueda por nombre o principio (≥ 3 letras) o por código de barras |
| `GET /vademecum/medicamentos/:id` · `GET /vademecum/principios?q=` | Usuario | Detalle con composición y excipientes · principios activos con sus clases |
| `GET …/tratamientos?estado=` · `POST …/tratamientos` | Lectura · escritura | `vigentes` (por defecto), `finalizados` o `todos` · alta con validación de interacciones (`409 interacciones_sin_confirmar`) |
| `GET` · `PATCH` · `DELETE …/tratamientos/:id` | Lectura · escritura | Detalle, cambio de indicación (`version` → `409 conflicto_de_version`), eliminación lógica |
| `POST …/tratamientos/:id/finalizacion` | Escritura | Finaliza con motivo |
| `GET …/tratamientos/:id/historial` | Control pleno | Versiones con autor |
| `GET …/interacciones` · `POST …/interacciones/verificacion` | Lectura | Alertas de la medicación vigente · qué pasaría al agregar un medicamento (no registra nada) |
| `GET …/agenda?desde=&hasta=` | Lectura | Horarios (ventana ≤ 31 días) con estado y configuración de la alarma |
| `GET` · `POST …/tomas` · `PATCH` · `DELETE …/tomas/:id` | Lectura · escritura | Tomas: respuesta a un horario o a demanda (`201`, o `200` si ya estaba), corrección, eliminación lógica |
| `GET …/adherencia?desde=&hasta=` | Lectura | Adherencia por tratamiento y total (ventana ≤ 366 días) |

`…` = `/historias/:usuarioId`. Quien no ve datos reservados no ve los tratamientos reservados ni sus tomas, y no puede crearlos (`403 sin_acceso_a_datos_reservados`).

## 8. Módulo D · Motor metabólico y nutricional

### Principio

Lo que decide (ingredientes a evitar, azúcares ocultos, sellos, límites diarios) es **determinístico**: `analizador-etiquetas.ts` y `estimador-platos.ts` son funciones puras que cruzan una ficha con las restricciones del motor de reglas (toggles del módulo B y medicación del C). La IA solo **lee** una etiqueta o **estima** un plato, y no recibe datos de la persona (D21).

| Camino | Entrada | IA y créditos |
|---|---|---|
| Código de barras | `gtin` o `productoId` de la base nutricional | No |
| Ficha transcripta | nutrientes, ingredientes, alérgenos y sellos que la persona carga a mano | No |
| Foto de la etiqueta | imagen (y `?gtin=` opcional) | Sí: `ocr_etiqueta`, con el consentimiento `procesamiento_ia` de la persona |
| Foto del plato | imagen | Sí: `vision_plato`, con el mismo consentimiento |

### Analizador de etiquetas

- **Diccionario de ingredientes** (`nutricion.terminos_ingrediente`, semilla de 190 términos, a revisar por un profesional: D22). Cubre:
  - los ingredientes de las reglas del motor (gluten, lactosa, alcohol, pomelo…);
  - azúcares agregados, con la marca `oculto` para los que no dicen "azúcar" (dextrosa, jarabe de maíz de alta fructosa, maltodextrina…);
  - edulcorantes, cafeína, sal y grasas agregadas;
  - frases neutras que no deben leerse como otra cosa ("sin gluten", "harina de arroz").
- **Lectura de la lista:** palabras completas, sin acentos, con el término más largo primero ("harina de arroz" gana sobre "harina"); los códigos INS/E se normalizan. La declaración de trazas ("puede contener…") se separa de la lista.
- **Cruce con la persona:**

| Alerta | Nivel |
|---|---|
| `contiene_ingrediente_evitado` | `evitar` |
| `trazas_de_ingrediente_evitado` | `evitar` si la regla incluye trazas (celiaquía), si no `info` |
| `sin_certificacion_sin_tacc` | `precaucion`: con celiaquía, sin gluten detectado pero sin el logo "Sin TACC" (Ley 26.588) |
| `puede_contener_lactosa` · `probable_ingrediente_evitado` | `precaucion`: alérgeno declarado sin lista de ingredientes · ingrediente probable en un plato |
| `sin_lista_de_ingredientes` | `precaucion` |
| `supera_limite_diario` · `aporte_alto_limite_diario` | `evitar`: una porción supera el límite diario · `precaucion`: aporta el 25 % o más |
| `nutriente_vigilado_en_exceso` | `precaucion` |
| `azucares_ocultos` | `precaucion` si alguna regla limita o vigila el azúcar, si no `info` |
| `contiene_edulcorantes` · `contiene_cafeina` · `sellos_no_coinciden` | `info` |

- **Sellos:** se calculan con la Tabla 1 del Decreto 151/2022 y los criterios del manual de ANMAT: cada nutriente se evalúa solo si se agregó (D23). Se comparan con los impresos en el envase.
- **Veredicto:** `evitar`, `precaucion` o `apto`, con cada alerta, su motivo (`patologias`, `medicamentos`) y el aporte por porción frente a cada límite diario. Informa: no prohíbe ni prescribe.

### Escáneres con IA

```mermaid
sequenceDiagram
  participant App
  participant API
  participant Creditos as Créditos IA
  participant IA as Proveedor de visión
  App->>API: POST …/nutricion/etiquetas (foto)
  API->>API: depura la imagen (sin EXIF/GPS), acceso, consentimiento IA, familia que paga
  API->>Creditos: reserva (solicitud_id)
  API->>IA: imagen + instrucciones fijas + JSON Schema (sin datos de la persona)
  IA-->>API: lectura estructurada con confianza
  API->>Creditos: confirma lo que informó el proveedor (o libera si la foto no sirve)
  API->>API: ficha → analizador con las reglas de la persona
  API->>API: aporte a la base comunitaria (sin bloquear la respuesta)
  API-->>App: lectura, análisis, aporte y créditos cobrados
```

- **Puerto `ProveedorVision`** (`integraciones/vision/`): adaptador Bedrock con salida estructurada (JSON Schema) y validación posterior con Zod. Sin proveedor configurado responde `503 ia_no_configurada`.
- **Imagen depurada:** JPEG, PNG o WebP de hasta 5 MB. Se quitan EXIF (con la ubicación), XMP y comentarios sin recomprimir; otro formato es `422 imagen_formato_no_admitido`.
- **Etiqueta:** la IA transcribe nombre, código de barras, tabla nutricional (por 100 g/ml o por porción), ingredientes, alérgenos, sellos y logo, con un nivel de confianza. Si se conoce el producto, la ficha de la base completa lo que no se vio en la foto. Una etiqueta ilegible es `422 etiqueta_ilegible` y no cobra.
- **Plato:** la IA identifica los componentes y estima porciones y nutrientes **como rangos**. La API marca los ingredientes probables que la persona evita y compara el rango con sus límites. Propone reemplazos (sin ingredientes evitados) y devuelve un `registroSugerido` para el diario. Siempre avisa (`estimacion_aproximada`) que la estimación no sirve para calcular insulina (riesgo 7). Una foto sin comida es `422 imagen_sin_comida` y no cobra.
- **Créditos:** los paga una familia con suscripción vigente de la que el actor es integrante (D26); sin ella, `402 suscripcion_no_habilitada`.

### Base nutricional comunitaria

- **Fichas** (`nutricion.productos`): una por código de barras (EAN-13 y su forma GTIN-14 son el mismo producto). Cada ficha guarda:
  - nutrientes por 100 g o 100 ml, porción, ingredientes, alérgenos, trazas, sellos y logo "Sin TACC";
  - su fuente: `semilla`, `open_food_facts` o `comunidad`;
  - una versión.
- **Estados:** una ficha nace `provisorio` y pasa a `verificado` con dos confirmaciones de personas distintas. Cambiarla abre una versión nueva y la vuelve a `provisorio`.
- **Propuestas** de alta o corrección: manuales o surgidas de una lectura con IA. Se resuelven con votos (D24).
  - Con dos a favor y más a favor que en contra, se aceptan; la ficha cambia y el autor y quienes votaron a favor quedan como confirmaciones.
  - Si la ficha cambió mientras tanto, la propuesta se descarta.
- **Lectura de la etiqueta como aporte:** si coincide con la ficha vigente, confirma; si la mejora, propone; si es la primera, da el alta. Solo con confianza ≥ 0,7 y sin incoherencias graves (energía que no cierra con los macronutrientes, azúcares que superan los carbohidratos…).
- **Open Food Facts:** `npm run db:importar-off` importa productos argentinos desde el volcado JSONL o por código, con atribución ODbL en cada ficha (D25).

### Diario nutricional

- `clinica.diario_nutricional`: qué, cuándo (`consumido_en` y zona horaria), momento (`desayuno`…`colacion`) y origen (`manual`, `codigo_barras`, `etiqueta`, `foto_plato`).
- **Nutrientes como rango** (`{min, max}`; si es exacto, iguales), porque las estimaciones por foto lo son.
  - Con `productoId` y una cantidad (g, ml, porciones o unidades), la API calcula los nutrientes con la ficha y no se editan a mano (`422 nutrientes_calculados_del_producto`).
- Datos reservados, historial de versiones con autor, bloqueo optimista y baja lógica, como eventos y tratamientos.
- **Resumen diario:** totales del día (en la fecha local de la zona) frente a los límites diarios de la persona. Cada límite trae su estado: `dentro`, `cerca` (≥ 80 %), `posible_exceso` (el máximo del rango lo supera) o `excedido`. También trae los nutrientes vigilados.

### Modelo

```mermaid
erDiagram
  TERMINOS_INGREDIENTE }o..o{ PRODUCTOS : "lee la lista (en memoria)"
  PRODUCTOS ||--o{ CONFIRMACIONES_PRODUCTO : "confirma una versión"
  PRODUCTOS |o--o{ PROPUESTAS : "corrección (o alta sin producto)"
  PROPUESTAS ||--o{ VOTOS_PROPUESTA : votos
  PACIENTES ||--o{ DIARIO_NUTRICIONAL : registra
  PRODUCTOS |o--o{ DIARIO_NUTRICIONAL : "calculado con la ficha"
  DIARIO_NUTRICIONAL ||--o{ HISTORIAL_CAMBIOS : versiona
```

El esquema `nutricion` no tiene datos de salud: fichas, propuestas y votos de cualquier usuario, sin RLS de paciente. El diario está en `clinica`, con la misma matriz de RLS que eventos y tratamientos.

### API

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /nutricion/productos?gtin=` · `?q=` | Usuario | Ficha por código de barras o búsqueda por nombre y marca (≥ 2 letras, tolera errores de tipeo) |
| `GET /nutricion/productos/:id` | Usuario | Ficha con su estado, versión y atribución |
| `POST /nutricion/productos/:id/confirmaciones` | Usuario | Confirma la versión vigente (`version` → `409 conflicto_de_version`) |
| `POST /nutricion/propuestas` · `GET /nutricion/propuestas?gtin=` | Usuario | Propone un alta o una corrección · propuestas pendientes de otros |
| `POST /nutricion/propuestas/:id/votos` | Usuario | Vota (`aFavor`); la propia no se vota (`422 propuesta_propia`) |
| `POST …/nutricion/analisis` | Lectura | Análisis personalizado por `gtin`, `productoId` o `ficha` (sin IA) |
| `POST …/nutricion/etiquetas?gtin=` | Lectura | Foto de la etiqueta (`multipart`, campo `imagen`): lectura, análisis y aporte a la base |
| `POST …/nutricion/platos` | Lectura | Foto del plato: estimación en rangos, alertas, reemplazos y registro sugerido |
| `GET …/diario-nutricional?desde=&hasta=` · `POST` | Lectura · escritura | Registros (ventana ≤ 31 días) · alta |
| `GET …/diario-nutricional/resumen?fecha=` | Lectura | Totales del día frente a límites y nutrientes vigilados |
| `GET` · `PATCH` · `DELETE …/diario-nutricional/:id` | Lectura · escritura | Detalle, corrección (`version`), eliminación lógica |
| `GET …/diario-nutricional/:id/historial` | Control pleno | Versiones con autor |

`…` = `/historias/:usuarioId`. Los escáneres con foto, además, requieren el consentimiento para IA de la persona (`403 consentimiento_ia_requerido`) y que quien escanea integre una familia con suscripción, que paga los créditos (`402 suscripcion_no_habilitada`, D26). Quien no ve datos reservados no ve los registros reservados del diario ni puede crearlos.

## 9. Módulo E · IoT y biometría

### Qué entra y por dónde

| Origen | Cómo llega | Identidad de la medición (`origen_id`) |
|---|---|---|
| `manual` | `POST …/biometria/registros` | Ninguna: cada alta es un registro nuevo |
| `healthkit` | La app de iOS lee Apple Salud con una consulta de anclaje y manda lotes a `POST …/biometria/sincronizaciones` | `HKObject.uuid`; pasos: `dia:AAAA-MM-DD` |
| `health_connect` | La app de Android lee Health Connect con el token de cambios y manda lotes al mismo endpoint | `metadata.id`; pasos: `dia:AAAA-MM-DD` |
| `bluetooth` | El teléfono se conecta al equipo y reenvía los bytes de cada notificación a `POST …/biometria/dispositivos/:id/lecturas` | Equipo + tipo + hora (glucómetros: + número de secuencia) |

Tipos: `glucemia` (mg/dL), `peso` y masas (kg), `imc`, `grasa_corporal` (%), `presion_arterial` (sistólica y diastólica, mmHg), `frecuencia_cardiaca` y `frecuencia_cardiaca_reposo` (lpm), `saturacion_oxigeno` (%), `temperatura` (°C) y `pasos` (total de un intervalo de hasta 25 horas). Cada tipo tiene unidad, decimales y un rango posible: lo que cae afuera se rechaza (`valor_fuera_de_rango`), porque casi siempre es un error de unidad (5,5 cargado como mg/dL).

### Apple Salud y Health Connect

- **El teléfono lee y el servidor decide.** La app pide los permisos en el dispositivo y manda las muestras nuevas o cambiadas y los identificadores borrados desde la última lectura. El servidor convierte unidades, guarda sin duplicar y responde qué hizo con cada cosa: `nuevas`, `actualizadas`, `sinCambios`, `omitidas`, `duplicadas`, `eliminadas`, `descartadas` (por motivo) y `criticas`.
- **Contratos por plataforma** (`plataformas/healthkit.ts`, `plataformas/health-connect.ts`): los identificadores de tipo y las unidades de cada plataforma, y sus metadatos (momento de la comida, tipo de muestra, posición, lugar de medición, método de registro). Los porcentajes de HealthKit llegan como fracción (`HKUnit.percent()`, de 0 a 1).
- **Descartes** sin frenar el lote: tipo no soportado, unidad inválida, valor imposible, datos incompletos, intervalo inválido, fecha futura o anterior a 2000, y las muestras que escribió la propia app de Nexia (`BIOMETRIA_APPS_PROPIAS`), que ya están guardadas con su origen real.
- **No se guarda** la serie continua de frecuencia cardíaca (`HKQuantityTypeIdentifierHeartRate`, `HeartRateRecord`): es mucho volumen y el seguimiento usa la de reposo.
- **Pasos:** el teléfono manda el total de cada día calculado con la agregación de la plataforma, que combina las fuentes (teléfono y reloj) sin sumar dos veces.
- **Versiones:** con Health Connect, una muestra con `lastModifiedTime` anterior a la guardada no pisa la guardada.

### Equipos Bluetooth

```mermaid
sequenceDiagram
  participant Equipo
  participant App
  participant API
  App->>API: POST …/dispositivos (servicio, identificador local, usuario del equipo)
  API-->>App: equipo + comandoRacp (glucómetro: "todos los registros")
  App->>Equipo: escribe comandoRacp en el Record Access Control Point
  Equipo-->>App: notificaciones (Glucose Measurement, Context…)
  App->>API: POST …/dispositivos/:id/lecturas (característica, bytes en base64, recibidaEn)
  API->>API: decodifica (GATT Specification Supplement), valida, guarda sin duplicar
  API-->>App: resultado + comandoRacp (glucómetro: "desde la secuencia siguiente")
```

- **Servicios:** glucosa (`2A18` y su contexto `2A34`), balanza (`2A9D`), composición corporal (`2A9C`, y `2A9D` si la balanza lo expone), presión (`2A35`), termómetro (`2A1C`) y frecuencia cardíaca (`2A37`). Los formatos se tomaron de la GATT Specification Supplement del Bluetooth SIG (D32).
- **Hora:** la del reloj del equipo en la zona horaria de la persona; si el equipo no informa hora, la de recepción en el teléfono. Una hora más de 10 minutos posterior a la recepción indica un reloj mal configurado y la lectura se descarta (`hora_invalida`).
- **Glucómetros:**
  - se descartan las mediciones con solución de control y las que el equipo marca con error (tira, muestra insuficiente, sensor);
  - un resultado fuera del rango del equipo ("HI"/"LO") se guarda con su límite (`limiteDelEquipo`);
  - el contexto (comida, carbohidratos, ejercicio, medicación) se une a su medición por número de secuencia;
  - la API guarda la última secuencia recibida y devuelve el comando para pedir solo los registros siguientes; `PATCH …/dispositivos/:id` con `reiniciarSecuencia` vuelve a pedirlos todos.
- **Equipos multiusuario:** si la persona configuró su usuario del equipo, se descartan las mediciones de otros usuarios (`otro_usuario`).
- **Balanzas:** el peso y el IMC se guardan como mediciones separadas; la composición corporal agrega grasa, masa muscular y masa magra.
- **Frecuencia cardíaca:** una medición por minuto con el promedio, el mínimo y el máximo; las lecturas sin contacto con la piel se descartan.
- **Desvincular** un equipo deja sus mediciones y libera el identificador local.

### Duplicados entre orígenes

Una medición del mismo tipo, con ±2 minutos de diferencia y el mismo valor (tolerancia del 1 %), llegada por otro origen, se guarda con `duplicado_de` apuntando a la primera. No cuenta en el listado (salvo `incluirDuplicados=true`) ni en el resumen. Si se da de baja la principal, el duplicado más antiguo pasa a serlo. Los pasos no se comparan (D30).

### Evaluación y valores críticos

- **Evaluación** (`evaluacion.ts`, determinística, sin IA): cada medición sale con su nivel (`muy_bajo`, `bajo`, `en_rango`, `alto`, `muy_alto`) frente al objetivo personal del motor de reglas (rangos de glucemia de la diabetes, objetivo de presión de la hipertensión) o, si no hay uno, frente a una referencia general:

| Tipo | Referencia | Crítico (`muy_`) |
|---|---|---|
| Glucemia | 70–180 mg/dL (consenso internacional de tiempo en rango) | < 54 · > 250 |
| Presión en domicilio | < 135/85 mmHg; el objetivo personal es "menor que" | ≥ 180 o ≥ 120 |
| Saturación de oxígeno | ≥ 95 % | < 90 % |
| Temperatura | 35–37,4 °C | < 35 · ≥ 40 |
| Frecuencia en reposo | 50–100 lpm | < 40 · > 120 |

- **Aviso:** una medición crítica de las últimas 24 horas publica `clinica.biometria.valor_critico` en el outbox (un trigger de la base, con los mismos umbrales que la API) y vuelve en `criticas` de la sincronización o de las lecturas, para que la app avise en el momento. No se repite si la medición cambia sin cambiar de nivel, ni para duplicados (D31).
- **Las alertas predictivas** (tendencia de la glucosa, sugerencia de actividad o de consultar) quedan para la siguiente iteración: necesitan series de monitor continuo y revisión clínica de los criterios.

### Resumen

`GET …/biometria/registros/resumen?tipo=&desde=&hasta=` (días locales, hasta 90): cantidad, mínimo, máximo, promedio, desvío y coeficiente de variación; distribución por nivel (con monitor continuo equivale al tiempo en cada rango); promedios o totales por día (pasos); y, para la glucemia de monitor continuo con 14 días o más y datos en el 70 % de ellos, el GMI (`3,31 + 0,02392 × promedio en mg/dL`), que estima la HbA1c y no la reemplaza.

### Modelo

```mermaid
erDiagram
  PACIENTES ||--o{ DISPOSITIVOS_BIOMETRICOS : vincula
  PACIENTES ||--o{ REGISTROS_BIOMETRICOS : mide
  DISPOSITIVOS_BIOMETRICOS |o--o{ REGISTROS_BIOMETRICOS : "origen bluetooth"
  REGISTROS_BIOMETRICOS |o--o{ REGISTROS_BIOMETRICOS : "duplicado_de"
  REGISTROS_BIOMETRICOS ||--o{ HISTORIAL_CAMBIOS : "manuales y bajas de la persona"
```

- `clinica.registros_biometricos` está **particionada por mes** (UTC, en el esquema `particiones`, al que la API no accede) y es la tabla de más volumen. La migración crea los meses hasta fines de 2027 y una tarea diaria mantiene tres meses por delante (D28).
- Clave `(id, medido_en)`; `medido_en`, el tipo, el origen y su identificador son inmutables: corregir la fecha es dar de baja y volver a cargar.
- `fuente` (app, equipo, método de registro) y `detalle` (momento de la comida, posición, contexto del glucómetro) en JSONB acotado.
- El historial de versiones cubre las cargas manuales y las bajas que hace la persona; las mediciones sincronizadas no tienen versiones propias: su fuente de verdad es la plataforma o el equipo (D29).
- Misma matriz de RLS que eventos y tratamientos: datos reservados, lectura y escritura delegadas, control pleno para el historial.

### API

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET …/biometria/registros?desde=&hasta=` | Lectura | Mediciones con su evaluación (ventana ≤ 31 días; filtros `tipo`, `origen`, `incluirDuplicados`; paginado con `limite` y `cursor`) |
| `POST …/biometria/registros` | Escritura | Carga manual (detalle por tipo; si repite una medición de otro origen, sale con `duplicadoDe`) |
| `GET` · `PATCH` · `DELETE …/biometria/registros/:id` | Lectura · escritura | Detalle, corrección (`version` → `409 conflicto_de_version`; de una sincronizada solo nota y reserva: `409 registro_sincronizado`), baja lógica (no vuelve aunque el origen la reenvíe) |
| `GET …/biometria/registros/:id/historial` | Control pleno | Versiones con autor |
| `GET …/biometria/registros/resumen` | Lectura | Estadísticas, distribución, por día y GMI |
| `POST …/biometria/sincronizaciones` | Escritura | Lote de Apple Salud o Health Connect (≤ 500 muestras y ≤ 1000 borradas) |
| `GET` · `POST …/biometria/dispositivos` | Lectura · escritura | Equipos vinculados (`409 dispositivo_ya_vinculado`) con el comando del glucómetro |
| `PATCH` · `DELETE …/biometria/dispositivos/:id` | Escritura | Datos del equipo, `reiniciarSecuencia` · desvincular |
| `POST …/biometria/dispositivos/:id/lecturas` | Escritura | Bytes de las notificaciones (≤ 2000 por envío); devuelve qué se guardó, qué se descartó y por qué |

`…` = `/historias/:usuarioId`.

## 10. Estructura del repositorio

```
nexia-health-phr/
├── apps/
│   ├── api/                         NestJS (este entregable)
│   ├── mobile/                      React Native + Expo (próximo)
│   └── web/                         React, portal web (próximo)
├── packages/contratos/              esquemas Zod compartidos (próximo)
├── docs/                            arquitectura.md · decisiones.md
└── docker-compose.yml               PostgreSQL 16 + MinIO (S3) locales

apps/api/
├── db/
│   ├── migraciones/                 SQL versionado e inmutable
│   ├── semillas/                    patologías, vademécum y diccionario de ingredientes (+ desarrollo/: planes, tarifas, medicamentos y alimentos demo)
│   ├── pruebas/                     pruebas SQL (una base aislada por archivo)
│   └── docker/                      roles para el contenedor local
├── scripts/                         migrar.mts + lib/migrador.mts (checksums, advisory lock) · importar-open-food-facts.mts
├── test/                            e2e con node:test: IdP falso, base efímera, pagos, almacenamiento y visión falsos
└── src/
    ├── main.ts · aplicacion.ts · app.module.ts
    ├── config/                      variables de entorno validadas con Zod
    ├── nucleo/
    │   ├── base-de-datos/           Kysely + tipos generados + ContextoDb (usuario por transacción → RLS)
    │   ├── autenticacion/           guard OIDC (JWKS) + decoradores de sesión
    │   ├── validacion/              pipe Standard Schema (422) + esquemas comunes
    │   ├── errores/                 SQLSTATE → HTTP sin exponer datos de la fila
    │   ├── tareas/                  tareas periódicas con advisory lock (vencimientos, reservas, purga, avisos de tomas, particiones)
    │   └── monitoreo/               sondas /monitoreo/vivo y /monitoreo/listo
    ├── modulos/
    │   ├── cuentas/          (A)    registro, perfil, consentimientos
    │   ├── familias/         (A)    familias, dependientes, invitaciones, emancipación, permisos
    │   ├── facturacion/      (A)    planes, suscripciones, pagos, créditos de IA
    │   ├── historia-clinica/ (B)    toggles y motor de reglas, eventos médicos, estudios, registro de accesos
    │   ├── medicacion/       (C)    vademécum, tratamientos, agenda y tomas, adherencia, motor de interacciones
    │   ├── nutricion/        (D)    analizador de etiquetas, escáneres con IA, base comunitaria, diario nutricional
    │   ├── biometria/        (E)    registros y evaluación, Apple Salud y Health Connect, equipos Bluetooth (GATT), resumen y GMI
    │   └── laboratorio/      (F)
    └── integraciones/               puertos y adaptadores: almacenamiento/ (S3) cifrado/ pagos/ llm/ ocr/ vision/ (Bedrock) notificaciones/
```

## 11. Próximos pasos

1. **Alertas predictivas (módulo E):** tendencia de la glucosa con monitor continuo (velocidad de cambio y proyección) que sugiera actividad física o consultar al médico, con el motor de reglas, la medicación y el diario nutricional como contexto; criterios a definir con profesionales (D33).
2. **Módulo F:** OCR de laboratorios con LLM.
3. **Transversal:**
   - relay del outbox y notificaciones: push (FCM/APNs) de tomas sin registrar y de valores críticos, email de invitación, avisos de créditos y de mora;
   - id de correlación;
   - logs sin PHI (pino con redacción).
4. **Producción:**
   - adaptador AWS KMS;
   - pruebas de Mercado Pago contra el sandbox;
   - pruebas del adaptador S3 contra un bucket real (firma y checksum);
   - CI con PostgreSQL de servicio (`npm run db:pruebas` + `npm test`);
   - límites de tasa (en particular, de los escáneres con IA);
   - tarifas de IA de los modelos de Bedrock y una prueba real del adaptador de visión (D27).
5. **Medicación:** importador del vademécum oficial y validación del catálogo de interacciones (D16).
6. **Nutrición:** revisión profesional del diccionario de ingredientes (D22) e importación inicial de Open Food Facts (D25).
7. **Biometría:** pruebas con equipos y teléfonos reales (D32) y revisión clínica de los umbrales (D31).
8. Pendientes de producto: ver [decisiones.md](decisiones.md), D10 (núcleo), D15 (historia clínica), D20 (medicación), D27 (nutrición) y D33 (biometría).
