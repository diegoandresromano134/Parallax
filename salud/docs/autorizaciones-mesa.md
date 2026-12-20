# Autorizaciones (ambulatorio) · Mesa de entradas

Documento técnico de la **Mesa de entradas**: la pantalla principal de Autorizaciones, donde trabajan las auditoras. Cubre la toma exclusiva de cada pedido, la resolución con trazabilidad, el detalle completo del pedido (con la orden y los estudios), el canal de ingreso (App, Mail o Web) y lo que cambia con la **Auditoría IA desactivada por defecto**.

La derivación a Internaciones y cirugías y el buscador de cobertura por DNI o CUIL/CUIT siguen descriptos en [prestacional-sectores.md](prestacional-sectores.md); la lectura de órdenes con IA, en [autorizaciones-ia.md](autorizaciones-ia.md).

## 1. La pantalla

```
Autorizaciones (ambulatorio)
┌ Mesa de entradas ┐ ┌ Auditoría IA  Desactivada por defecto · Activación futura ┐
│                                                                                │
│ Operando como: [Auditora 1 — Sofía Méndez ▾]        Simular ingreso (App / Mail / Web)
│ ¿Tiene cobertura? Buscar por DNI o CUIL/CUIT   (sin cambios)                   │
│ [Recibidas a autorizar] [En auditoría] [Observadas] [Urgentes abiertas]  ← filtran la tabla
│ Buscar · Estado ▾ · Canal ▾                                                    │
│ Pedido │ Canal │ Para │ Prestador │ Estado │ Atención │ Acciones              │
│  clic en la fila o «Abrir pedido» → detalle completo                          │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **Mesa de entradas** es la solapa por defecto (`#autorizaciones`). **Auditoría IA** es la segunda (`#autorizaciones-ia`), con la etiqueta «Desactivada por defecto · Activación futura»: mientras está apagada muestra la consola como vista previa, con casos de ejemplo que no cambian ningún pedido.
- **Las cuatro tarjetas** (`TARJETAS` en el núcleo) son botones: «Recibidas a autorizar» (en espera de toma / autorización), «En auditoría» (en revisión: auditora o auditoría médica), «Observadas» (esperando documentación) y «Urgentes abiertas». Al tocar una, la tabla se filtra, la tarjeta queda con el borde activo (`aria-pressed`) y el desplegable de estado muestra el mismo filtro. Tocarla de nuevo vuelve a «Abiertas».
- **Canal** en cada fila (App, Mail o Web) y en el filtro.
- **Atención**: «Sin tomar», «En atención por: [nombre] · [hora]» para quien lo tomó, o el candado «Tomado por [nombre]» para la compañera.
- **Acciones** en la fila: Tomar pedido / Liberar pedido, Abrir pedido, Autorizar, Observar y Rechazar (habilitados solo para quien lo tomó), Derivar (sin cambios) y Reasignar (Dirección).
- **Simular ingreso (App / Mail / Web)**: crea un pedido nuevo por el canal elegido, con su orden adjunta, y lo abre. Solo en la demostración y el simulador.
- **Operando como**: en la demostración y el simulador, un selector para probar el bloqueo entre las dos auditoras de prueba (Auditora 1 — Sofía Méndez y Auditora 2 — Camila Rojas; Dirección, si se entra como Dirección). Con el servidor, la auditora es el usuario de la sesión.

## 2. Toma exclusiva

Trabajan dos auditoras por empresa. Para que no se pisen:

| Acción | Quién | Qué hace |
|---|---|---|
| **Tomar pedido** | Cualquiera que opere Autorizaciones (y Dirección) | Deja `toma: { porId, por, en }` y un paso en el historial. No cambia el estado. |
| **Liberar pedido** | Solo quien lo tomó | Vuelve a la bandeja sin tomar (`toma: null`), con el motivo opcional. |
| **Reasignar** | Solo Dirección | Lo pasa a otra auditora activa del sector, o lo libera. Deja `toma.asignadoPor`. |
| **Autorizar / Observar / Auditoría médica / Rechazar** | Solo quien lo tomó | Sin tomarlo: «Tomá el pedido antes de resolverlo». Tomado por otra: «Lo tiene tomado [nombre]: solo esa auditora puede resolverlo». |

La compañera ve el candado y los botones deshabilitados con el aviso. Si intenta tomarlo igual: «Lo tomó [nombre] a las [hora]: queda bloqueado para esa auditora hasta que lo libere o Dirección lo reasigne». Node atiende de a un pedido por vez, así que si las dos lo toman al mismo tiempo, una sola se lo queda y la otra recibe ese aviso.

Observar y derivar al Médico Auditor **no sueltan** el pedido: sigue a nombre de quien lo observó, que lo retoma cuando llega la documentación o el visto bueno. Autorizar y rechazar lo cierran (`toma: null`).

## 3. Resolución trazable

Cada paso agrega una entrada al `historial` (nunca se borra ni se reescribe) con `estado`, `en`, `por` (nombre y apellido), `porId`, `tomadaEn`, `decision`, `accion` y `motivo`. La resolución final queda además en `resolucion`.

| Decisión | Requisitos | Resultado |
|---|---|---|
| **Autorizar** | Que la credencial no esté bloqueada y que no requiera internación o cirugía. Si se pasa del tope anual, una nota de al menos 10 caracteres explicando la excepción. Opcional: visto bueno del Médico Auditor. | `estado: 'aprobada'`, **bono** `CS|CE|MY-AAAAMMDD-XXXXX` (empresa, día y 5 caracteres) con **30 días** de vigencia (`vence`), aviso al afiliado por el canal de origen. |
| **Observar / Pedir documentación** | Tildar o escribir exactamente qué falta: orden sin firma del médico, sin sello o matrícula, falta diagnóstico, falta estudio previo, falta resumen de historia clínica, orden vencida, foto ilegible, falta la cantidad de sesiones. | `estado: 'observada'`, `observacion: «Pedido observado: …»`, `pedidos`, aviso al afiliado. |
| **Derivar a Auditoría Médica** | Una nota para el Médico Auditor (al menos 10 caracteres). | `estado: 'en_auditoria'`, `auditoriaMedica: { derivadaEn, por, nota }`. |
| **Derivar a Internaciones y Cirugías** | La ruta de siempre (`POST /api/prestacional/internaciones/derivar`), sin cambios. | `area: 'Internaciones'`: sale de la bandeja y lo sigue ese sector. |
| **Rechazar** | Un motivo concreto de la lista (`MOTIVOS_RECHAZO`); con «Otro», explicado. | `estado: 'rechazada'`, `motivoRechazo`, aviso al afiliado. |

`resolucion` guarda: `decision`, `nombre`, `por`, `porId`, `tomadaEn` (hora exacta de toma), `resueltaEn` (hora exacta de resolución), `motivo`, `bono`, `vence`, `envio` y `vistoBueno`.

El aviso (`aviso: { canal, destino, en }`) registra por dónde se le avisó al afiliado: notificación en la App, respuesta por mail a la casilla que escribió, o aviso en el portal web (y por mail, si lo dejó).

## 4. El detalle del pedido

Se abre con un clic en cualquier fila (o Enter sobre ella) o con «Abrir pedido»:

- **Cabecera:** código, canal de ingreso, urgencia, fecha y hora de ingreso, estado y atención (sin tomar / tomado por…).
- **Resolver:** las acciones, habilitadas solo para quien lo tomó; para la compañera, el aviso del bloqueo. El resultado de cada acción (o lo que falta para hacerla, como «Marcá o escribí exactamente qué falta») se muestra ahí mismo, porque el aviso flotante queda detrás de la ventana.
- **Afiliado y cobertura:** nombre, vínculo, DNI y CUIL, empresa (Care Salud, Celius o MyC), plan y estado de cobertura (Activo, Provisorio con los días que le quedan, Suspendido…). Si le falta documentación, dice exactamente qué papel (por ejemplo «Falta partida de nacimiento — provisoria vencida»).
- **Detalle médico:** prácticas con código del nomenclador y cantidad, médico solicitante y matrícula, diagnóstico o presunción, prestador elegido (el rol recibe el directorio reducido de prestadores: nombre, tipo, zona y empresas, sin contratos ni valores) y el **control de tope** cuando aplica («Kinesiología: 10 sesiones usadas de 25 anuales»).
- **Canal de ingreso:** en Mail, la casilla, el remitente, el asunto y los adjuntos; en Web, el portal y el formulario.
- **Adjuntos y estudios:** la orden médica, el resumen de historia clínica, los estudios previos y la captura de la derivación. Cada uno se amplía con un clic (acercar, alejar, ajustar; Esc cierra solo la vista ampliada).
- **Línea de tiempo:** recepción, toma, liberación o reasignación, observaciones, auditoría médica y resolución, con nombre y hora. No se borra.

## 5. Canal de ingreso

`ingreso.canal` es `app`, `mail` o `web` (`M.canalDe`; si falta, se deduce del origen: web → Web, mail o prestador → Mail, el resto → App).

| Canal | Datos en `ingreso` |
|---|---|
| App | — (el pedido lo hizo el afiliado desde la App) |
| Mail | `casilla` (la de autorizaciones de Care Salud, Celius o MyC), `remitente`, `asunto`, `adjuntos` |
| Web | `portal` (el de la empresa), `email` del afiliado, `formulario` |

## 6. Topes anuales

`TOPES` en el núcleo: kinesiología y fonoaudiología, 25 sesiones por año; psicoterapia, 30. `consumo(db, pedido, hoy)` suma las sesiones **aprobadas** de la misma persona en el año y las del pedido: si se pasa, autorizar pide la explicación de la excepción.

## 7. API

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/mesa/:id/paciente` | Autorizaciones y Dirección | Datos y cobertura de la persona, qué papel le falta, consumo del año, bloqueo y si requiere internación |
| `POST /api/mesa/:id/tomar` | Autorizaciones y Dirección | Toma exclusiva (409 si ya la tiene otra) |
| `POST /api/mesa/:id/liberar` `{ motivo }` | Quien lo tomó | Lo devuelve a la bandeja |
| `POST /api/mesa/:id/reasignar` `{ destino, motivo }` | Dirección | A otra auditora activa del sector (`destino`: su id) o lo libera (`destino: null`) |
| `POST /api/mesa/:id/resolver` `{ decision, datos }` | Quien lo tomó | `autorizar { nota, vistoBueno }`, `observar { faltantes, detalle }`, `auditoria_medica { nota }`, `rechazar { motivo, detalle }` |
| `GET /api/mesa/auditoras` | Dirección | Auditoras activas, para reasignar |

Los errores de regla vuelven con 409 y el mensaje para la pantalla; otros roles reciben 403. Cada acción queda en la bitácora («autorización: pedido tomado», «autorización: Autorizada», «autorización: pedido reasignado a …»). Límite: 900 acciones por hora por usuario.

**Por la vía general** (`/api/ops`), `validarOp` impide saltear la Mesa: los pedidos no se borran; solo Dirección los da de alta (entran por la App, el mail o la web); nadie escribe por ahí `toma`, `resolucion`, `bono`, `aviso`, `auditoriaMedica`, `ingreso`, `documentacion` ni los datos que identifican el pedido; el historial solo crece. Una auditora solo puede escribir por ahí desde la consola de Auditoría IA, cuando está activada, y sin pisar la toma de otra.

## 8. Lo que ve el afiliado

`paraAfiliado(pedido)` arma lo que recibe la App: el estado, el bono y su vigencia, y lo que falta si está observado. Sin la toma, sin la nota para el Médico Auditor, sin los adjuntos internos ni el nombre de quien lo resolvió; los pasos de la Mesa aparecen en el historial como «Mesa de autorizaciones». El asistente telefónico informa solo el estado, la vigencia y lo que falta.

## 9. Auditoría IA desactivada por defecto

La lectura automática de la orden con IA y su consola quedan para una **activación futura** (`config.autorizaciones.auditoriaIA`, apagado por defecto):

- El pedido con foto que llega de la App **no se lee ni se resuelve solo**: entra a la Mesa como «Recibida a autorizar», con la foto adjunta.
- «Volver a leer con IA» responde 409 («La Auditoría IA está desactivada…»).
- La solapa Auditoría IA muestra la consola como vista previa, con casos de ejemplo que no tocan pedidos reales.

Para encenderla hay que poner `auditoriaIA: true` en `config.autorizaciones` (Dirección, con la operación de configuración). Todavía no hay un interruptor en pantalla.

## 10. Demostración y simulador

- Las auditoras de prueba **Sofía Méndez** y **Camila Rojas** existen solo en la demostración y el simulador. Con el servidor, son los usuarios reales con el rol Autorizaciones.
- Los datos de ejemplo (versión 21) completan **todos** los pedidos: canal de ingreso, empresa, prácticas con código y cantidad, médico y matrícula, diagnóstico, un prestador de la empresa que hace esa práctica (laboratorio, centro de imágenes, rehabilitación o consultorios) y adjuntos (orden, historia clínica, estudio previo, captura de la derivación). Cada tarjeta tiene varios pedidos para abrir: recibidos sin tomar, tomados por Sofía y por Camila, urgentes, en auditoría médica con su nota y observados con lo que falta (la orden sin firma, sin diagnóstico o sin la cantidad de sesiones se ve así en la imagen). Los resueltos tienen la toma, la resolución, el bono y el aviso.
- Ejemplos para probar: el pedido de kinesiología de Joaquín Ponce muestra «Kinesiología: 10 sesiones usadas de 25 anuales» (y su credencial provisoria con los días que le quedan); el de Daniela Suárez no se puede autorizar porque su credencial está suspendida por documentación vencida; otro pedido de kinesiología se pasa del tope.

## 11. Límites

- **Mail y Web no están conectados todavía:** en la demostración se simulan con «Simular ingreso». Falta leer la casilla de autorizaciones de cada empresa y recibir el formulario del portal web.
- **El aviso al afiliado se registra pero no se envía** por mail ni WhatsApp: el afiliado ve el estado y el bono en la App.
- **La derivación a Internaciones** (ruta sin cambios) no controla la toma en el servidor: en la pantalla, el botón queda deshabilitado para la compañera.

## 12. Archivos

| Archivo | Qué hace |
|---|---|
| `js/core/mesa-autorizaciones.js` | Núcleo compartido: tarjetas y filtros, canal, toma, resolución, bono, topes, datos del paciente, validación de la vía general, lo que ve el afiliado y datos de ejemplo |
| `server/mesa-autorizaciones.js` | Rutas `/api/mesa/…` |
| `js/autorizaciones-servicio.js` | Servidor o demostración (incluye «Operando como» y «Simular ingreso») |
| `js/mesa-autorizaciones-ui.js` | Pantalla: tarjetas, tabla, detalle, visor de adjuntos y simular ingreso |
| `js/vistas/autorizaciones.js` | Solapas Mesa de entradas y Auditoría IA |
| `test/mesa-autorizaciones.test.js` | Pruebas del núcleo, de los datos de ejemplo y del servidor con dos auditoras |
