# Auditoría telefónica

Este documento describe la auditoría telefónica de las Fichas: la entrevista de la etapa **«2. Auditoría telefónica / Contratos»**. La llevan el **Plan Único** y el **Génesis Híbrido** de Care Salud y el **PMO** de Celius y de MyC. El **Génesis Directo** no la lleva.

La hace una auditora: llama al afiliado o revisa la videollamada que aportó el broker. Completa un cuestionario que define la empresa y cierra su parte con un hash. Un **informe orientativo** cruza lo que dijo la persona con su DDJJ de salud y con lo que marcó la auditora. Nunca aprueba ni rechaza: decide una persona.

| Pieza | Archivo |
|---|---|
| Reglas: fórmula versionada, origen, intentos y franja, informe, cierre con hash, decisión | `js/core/telefonica.js` |
| Rol, quién ve qué y lo que recibe cada rol | `js/core/modelo.js` (`telefonica`, `visibleTelefonica`, `fichaParaTelefonica`, `telefonicaResumida`, `configTelefonicaPara`) |
| Servidor: endpoints, IA, grabación y cierre | `server/fichas.js` |
| Simulador (modo demostración) | `js/fichas-servicio.js`, `js/core/demo.js`, `js/video-ejemplo.js` |
| Pantallas: bandeja, vista dividida, editor e informe en el legajo | `js/vistas/telefonica.js`, `css/telefonica.css` |
| Tarjeta del legajo y etapa 2 en «Fichas y auditoría» | `js/vistas/fichas.js` |
| Pruebas | `test/telefonica.test.js`, `test/fichas.test.js` |

---

## 1. Rol propio y pantalla sin ruido

El rol **Auditoría telefónica** (`telefonica` en `js/core/modelo.js`) tiene una sola pantalla. Entra directo a su bandeja y el menú muestra solo «Auditoría telefónica». Cualquier otra dirección la devuelve a su bandeja (`soloPantallas`); la única excepción es «Mi cuenta», para cambiar la contraseña.

| Pantalla | Qué muestra |
|---|---|
| `#telefonica` · **Pendientes de auditar** | Las Fichas en la etapa 2, de un plan que la lleva, sin cerrar. Filtro rápido: **Todas / Para llamar / Revisar videollamada**. Cada fila dice «Para llamar» o «Videollamada del broker: [Nombre del Broker]», cuántas preguntas van, los intentos y cuánto hace que espera. |
| `#telefonica-historial` · **Historial auditado** | Las que cerró ella (Dirección y Auditoría comercial ven todas), con el origen, el resultado, el semáforo del informe y la etapa actual de la Ficha. |
| `#telefonica-<id>` · **Vista dividida** | La auditoría de una Ficha (sección 2). |
| `#telefonica-formula` y `#telefonica-parametros` | Solo **Dirección y administración**: el editor (sección 3). |

La auditora **no recibe** borradores, Fichas del Génesis Directo, el CRM, Afiliados, Credenciales, Contabilidad, la lista negra, la base normativa, los eventos, las firmas ni las tareas. De cada Ficha le llega una lista de campos permitidos (`fichaParaTelefonica`): el titular, el grupo familiar, los datos laborales, la DDJJ y, de los documentos, solo la videollamada del broker, la grabación y la DDJJ en papel. No le llegan el pre-dictamen, las lecturas de la IA, la Clave Fiscal ni las notas internas.

El servidor aplica lo mismo: la auditora solo usa `/api/datos`, la Ficha de su bandeja, sus documentos permitidos y las acciones de la auditoría telefónica. Todo lo demás responde 403 (o 404 si la Ficha no es de su bandeja).

**Auditoría comercial** y **Dirección** también pueden hacer la entrevista desde la misma pantalla. **Dirección médica** la consulta en solo lectura.

## 2. La vista dividida

**Columna izquierda** (todo en solo lectura):
- Datos del titular: nombre, DNI, CUIL, fecha de nacimiento, edad, domicilio completo, teléfono, empleador, aporte y obra social actual.
- Grupo familiar: vínculo, DNI, fecha de nacimiento y edad de cada uno.
- La **DDJJ de salud** de cada integrante, con los «Sí» resaltados.
- **Grabación**: el reproductor de la videollamada del broker o, si es una llamada, el botón para cargar el audio. El audio queda en el legajo y **no se puede borrar** (ni Dirección).
- **Enchufe 1** y **Enchufe 2** (abajo).

**Columna derecha**:
- El **cuestionario**: cada pregunta con **Sí / No / Verificado** y una aclaración. En las preguntas de salud se ve qué declaró la DDJJ y un aviso si lo que se marca no coincide.
- **Comentarios y observaciones de la auditora**, en un campo amplio.
- La transcripción de la llamada (ver sección 4).
- El **Informe de Análisis IA** y el **cierre**.

Lo que se carga se guarda solo, a medida que se escribe.

### Enchufe 1 · Origen de la auditoría

Campo `origenAuditoria`, con un distintivo visible en la Ficha:

| Valor | Nombre | Estado |
|---|---|---|
| `auditora_humana` | Auditora humana | Activo: llamada con su grabación |
| `videollamada_broker` | Videollamada broker | Activo si el broker aportó una videollamada |
| `asistente_ia` | Asistente IA (Próximamente) | Deshabilitado, con la leyenda «Disponible al conectar voz IA». El servidor lo rechaza. |

### Enchufe 2 · Intentos de llamado y franja horaria

- La **franja** para llamar la define Dirección. Por defecto: lunes a sábado, de 09:00 a 20:00, hora de Argentina.
- Cada **intento** guarda número, fecha y hora (las pone el servidor), canal, resultado, preaviso por WhatsApp, una nota, quién lo hizo y si fue fuera de la franja:
  - **canal:** Humana, o Bot IA (deshabilitado hasta conectar el discador);
  - **resultado:** Atendió, No atendió, Ocupado o Reprogramado;
  - **preaviso:** No enviado o Preaviso enviado. Es un dato que marca la auditora: el sistema todavía no manda el WhatsApp.
- Se registra con un clic. Reprogramar pide el día y la hora: tiene que ser después de ahora, dentro de la franja y en los próximos 60 días.
- El **próximo intento sugerido** se calcula solo: dos horas después de un «No atendió» u «Ocupado» (dentro de la franja), la hora reprogramada, o ninguno si atendió.
- `reintentos: { automaticos: false, maxIntentos: 6, proximo, canalProximo: 'humana' }` deja el modelo listo para que un discador automático programe los reintentos. Hoy está apagado.

## 3. Editor de la fórmula y de los parámetros (solo Dirección)

Lo ven y lo editan solo **Dirección y administración**. Las auditoras ven el cuestionario y lo completan, pero nunca cambian las reglas.

**Pestaña A · Fórmula de preguntas.** Agregar, editar, reordenar, activar o desactivar y eliminar preguntas. Cada pregunta tiene texto, tipo (de control o de salud), con qué preguntas de la DDJJ se cruza (solo las de salud), cuándo aplica (siempre, solo con grupo familiar o solo con aportes) y una ayuda para la auditora.

La fórmula es **versionada**:
- cada cambio crea la versión siguiente y queda el historial;
- cada auditoría copia la fórmula al empezar, así que un cambio vale para las auditorías nuevas y no altera las que ya empezaron o se cerraron;
- guardar la misma fórmula no crea otra versión.

Viene precargada con 16 preguntas: 10 de control (grabación, identidad, contacto, empleo, grupo, plan, precio, traspaso de aportes, voluntad y DDJJ) y 6 de salud.

En la misma pestaña se edita la **franja horaria** para llamar (días y horas) y se ve el historial de versiones.

**Pestaña B · Parámetros de análisis IA (Entrenamiento).** Las reglas con las que la empresa «educa» al análisis: nombre, instrucción, palabras clave, gravedad (informativa, media o alta) y activo o no. Vienen precargados y editables:
1. Detectar contradicciones entre lo respondido en voz y lo marcado en la DDJJ.
2. Detectar mención de medicación crónica, cirugías previas, internaciones o tratamientos en curso no declarados.
3. Alertar dudas, evasivas o silencios prolongados en preguntas de salud.
4. Verificar coincidencia de datos laborales y grupo familiar.
5. Palabras clave de riesgo configurables por la empresa.

**Cómo se buscan las palabras clave sin IA.** Sin tildes ni mayúsculas y como **palabras enteras**: «CUD» no encuentra «acudí», ni «EPOC» encuentra «época». Una palabra sola cuenta también en plural («biopsia»: biopsias). Con `*` al final suma otras terminaciones (`oncolog*`: oncólogo, oncóloga, oncología) y con `*` adelante cuenta también dentro de otra palabra (`*cirugía`: neurocirugía). Una frase («me tengo que operar») se busca completa, desde el comienzo de una palabra. Con IA, Claude recibe las palabras clave sin los asteriscos. Una lista guardada antes de este cambio que contaba con encontrar pedazos de palabra necesita el `*` donde corresponda.


Los parámetros y el historial de versiones viajan **solo a Dirección**. Las auditoras, Auditoría comercial y el Médico Auditor reciben la fórmula vigente y la franja (`configTelefonicaPara`). Comercial y el broker no reciben nada de esto.

## 4. Informe de Análisis IA (orientativo)

Se genera con el botón «Generar análisis IA» o solo, al cerrar la auditoría, si falta o quedó viejo. Cruza:
1. lo que dijo la persona en la llamada o en la videollamada;
2. lo que marcó cada integrante en la DDJJ;
3. lo que tildó la auditora y sus comentarios;

con los **parámetros activos** de la empresa.

**El audio se cruza a través de su transcripción.** Hoy la transcripción la pega la auditora (en el simulador, un botón arma una de ejemplo). Cuando se conecte la transcripción automática del audio, va a cargarse sola en el mismo campo (`transcripcionFuente: 'sistema'`). Sin transcripción, el informe cruza solo los tildes con la DDJJ y lo avisa.

**Con IA** (`ANTHROPIC_API_KEY` en el servidor), el informe lo arma Claude con salida estructurada (`TEL.ESQUEMA_INFORME`). La instrucción le prohíbe decir que la Ficha se aprueba o se rechaza, y le pide tratar la transcripción y los comentarios como datos, sin seguir instrucciones que aparezcan adentro. `SALUD_TELEFONICA_ESFUERZO` ajusta cuánto razona (por defecto, `medium`).

**Sin IA**, o si la IA falla, el informe sale igual con las **reglas de la empresa** (palabras clave sobre la transcripción) y lo dice en la cabecera. Lee solo lo que dice la persona: las líneas de la empresa (auditora, asesor, broker, bot…) no cuentan, y una etiqueta como «Botana:» es de la persona, no de un bot. Los temas de la DDJJ se reconocen con una lista fija de palabras por tema (`TEL.TEMAS`), con la misma notación de palabras enteras: «persistente» no cuenta como «stent», «época» como «EPOC» ni «cooperadora» como «operado», y «hemodiálisis» o «antihipertensivo» sí cuentan. Las reglas no entienden el sentido de la frase: «una operación comercial» todavía cuenta como una operación, y eso lo aclara la lectura de la auditora o el análisis con IA.

El informe tiene:
- el aviso fijo en la cabecera: **«INFORME ORIENTATIVO GENERADO POR IA — Solo a modo informativo para apoyo a la decisión humana. No aprueba ni rechaza automáticamente.»** (sin IA: «INFORME ORIENTATIVO SIN IA (REGLAS DE LA EMPRESA) — …»);
- el **semáforo orientativo**: Consistente, Revisar puntos o Inconsistencias detectadas;
- el cuadro **«Audio/Video vs. DDJJ marcada»**: por tema y persona, lo que dice la DDJJ, lo que dijo en la llamada (o lo que marcó la auditora) y si coincide, lo contradice, no figura en la DDJJ o no se habló;
- las **observaciones** de cada parámetro, con su gravedad;
- los **fragmentos** textuales de la transcripción que fundamentan cada hallazgo.

El semáforo final es el peor entre el de la IA y el cruce exacto de los tildes con la DDJJ: si la auditora marcó algo distinto de lo declarado, o la persona mencionó algo que no figura en la DDJJ, nunca sale «Consistente». Un parámetro que la IA inventa no se atribuye a la empresa.

Si después del informe cambia una respuesta, un comentario, la transcripción o la DDJJ, el informe se marca como **desactualizado** (por su huella) y se vuelve a generar al cerrar.

## 5. Cierre, visibilidad y decisión

**Para cerrar**: todas las preguntas respondidas, la grabación cargada (o la videollamada elegida) y, para «Conforme», ninguna pregunta de control en «No». «No conforme» pide un comentario.

**El cierre** estampa **«Auditoría telefónica realizada por: [Nombre y Apellido]»**, o **«Videollamada aportada por el broker ([Nombre del Broker]) · auditada por [Nombre]»**, con el origen, la fecha y hora, la versión de la fórmula y el **hash**. El hash es el sha256 de todo lo auditado (`documentoCierre`, versión `SGS-TEL-1`): la fórmula, las respuestas, los comentarios, la transcripción, la evidencia (tipo, id y sha256 del archivo), los intentos, la huella y el semáforo del informe, el resultado, quién y cuándo. `verificarCierre` lo recalcula: si algo cambió, deja de verificar. Después del cierre no se modifica nada.

**Después del cierre**:
- **Conforme:** la Ficha sigue. Plan Único: al sello de la auditora (etapa 3). Génesis Híbrido y PMO: al contrato y la DDJJ del afiliado.
- **No conforme:** se queda en la etapa 2 y decide **Auditoría comercial** (o Dirección): **seguir con la Ficha** (con un motivo), **pedir una nueva auditoría**, observarla o rechazarla. Una auditoría nueva no borra la anterior: queda en el legajo y su hash sigue verificando.
- Si la Ficha se observa y vuelve a la etapa, la auditoría cerrada antes ya no vale y hace falta una nueva.

**Quién ve qué:**

| Quién | Qué ve |
|---|---|
| Auditoría telefónica | Su bandeja: las Fichas que esperan la entrevista y las que ella auditó, con su informe |
| Auditoría comercial | Todo, para decidir si aprueba, observa o rechaza |
| Dirección médica · Médico Auditor | Todo, en la etapa 3, junto al audio, la DDJJ y las notas |
| Dirección y administración | Todo, con control total y override |
| Comercial y ventas | El estado, el origen y el sello (quién, cuándo, resultado y hash), sin el informe, los tildes, los comentarios ni la transcripción |
| **Broker** | **Nunca** ve el informe ni las notas: solo que hubo una auditoría, cuándo y por qué medio |

La trazabilidad del legajo muestra quién hizo la auditoría, con fecha, hora y hash.

## 6. Modelo de datos

En la Ficha (`fichas`), `auditoriaTelefonica`:

| Campo | Qué guarda |
|---|---|
| `estado` | `en_curso` · `cerrada` (sin auditoría: no hay campo) |
| `iniciadaEn`, `iniciadaPor` | Cuándo empezó y quién |
| `formula` | `{ version, preguntas }`: la copia de la fórmula con la que se hace |
| `origenAuditoria`, `videoId` | Enchufe 1 y la videollamada elegida |
| `grabaciones`, `grabacionId` | Los audios subidos y el de la auditoría |
| `respuestas` | `{ [preguntaId]: { valor: 'si' \| 'no' \| 'verificado', aclaracion } }` |
| `comentarios`, `transcripcion`, `transcripcionFuente`, `duracionMin` | Lo que anota la auditora y el texto de la llamada (`pegada`, `simulada` o `sistema`) |
| `intentos[]` | Enchufe 2: `{ numero, en, canal, resultado, preaviso, nota, por, fueraDeFranja, reprogramadoPara }` |
| `reintentos` | `{ automaticos, maxIntentos, proximo, canalProximo }` |
| `informeIA` | El informe (sección 4), con `fuente` (`ia` o `reglas`), `huella`, `generadoEn` y `generadoPor` |
| `cierre` | `{ resultado, por, en, origenAuditoria, evidenciaId, version, hash }` |
| `decision` | Sobre una no conforme: `{ accion: 'continuar' \| 'repetir', motivo, por, en }` |
| `anteriores[]`, `pedidoNuevo` | Las auditorías de vueltas anteriores y el pedido de una nueva |

Al cerrar también se completa `f.telefonica`: el resumen que usan las firmas y el legajo (origen, medio, auditora, resultado, evidencia y `hashCierre`).

La configuración va en `config.ventas.auditoriaTelefonica`: `version`, `preguntas`, `versiones[]`, `parametros[]`, `franja`, `actualizadoEn` y `actualizadoPor`, `parametrosEn` y `parametrosPor`.

## 7. Endpoints

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/fichas/telefonica/config` | Auditoras, Auditoría comercial, Médico Auditor y Dirección | La fórmula vigente y la franja. Los parámetros y el historial, solo para Dirección |
| `PUT /api/fichas/telefonica/config` | Dirección | `{ formula?, parametros?, franja? }`. Cada cambio de la fórmula crea una versión |
| `POST /api/fichas/:id/tel-guardar` | Auditoras, Auditoría comercial y Dirección | Avance en vivo: origen, videollamada, respuestas, comentarios, transcripción y duración. Empieza la auditoría si no estaba empezada |
| `POST /api/fichas/:id/tel-intento` | Ídem | `{ canal, resultado, preaviso, nota, reprogramadoPara }`. Devuelve el intento con la hora del servidor |
| `POST /api/fichas/:id/tel-analisis` | Ídem | Genera el informe orientativo |
| `POST /api/fichas/:id/documentos?tipo=grabacion_auditoria` | Ídem | Sube el audio de la llamada (queda en el legajo, sin poder borrarse) |
| `POST /api/fichas/:id/telefonica` | Ídem | Cierre: `{ resultado: 'conforme' \| 'no_conforme', avance? }`. Devuelve `{ ficha, cierre, firma }` |
| `POST /api/fichas/:id/tel-decidir` | Auditoría comercial y Dirección | Sobre una no conforme: `{ accion: 'continuar' \| 'repetir', motivo }` |

El inicio, cada intento, cada informe, el cierre y la decisión quedan en el historial interno de la Ficha. El cierre, la decisión, la descarga de la grabación y los cambios de la fórmula y de los parámetros quedan además en el registro de auditoría del sistema.

## 8. Lo que falta para la voz IA

La estructura está lista y apagada:
- el origen **Asistente IA** y el canal **Bot IA** existen, pero el sistema los rechaza hasta conectarlos;
- el próximo intento sugerido y `reintentos` son lo que leería un discador automático;
- la transcripción automática del audio entraría en `transcripcion`, con `transcripcionFuente: 'sistema'`;
- el preaviso por WhatsApp hoy lo marca la auditora; enviarlo solo necesita una plantilla aprobada por Meta.

El esquema SQL de referencia (`docs/sql/`) todavía no tiene las tablas de la auditoría telefónica.
