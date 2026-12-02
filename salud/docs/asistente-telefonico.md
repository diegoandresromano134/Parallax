# Asistente telefónico con IA: arquitectura e integración en tiempo real

Sofía y Martín atienden el teléfono de la empresa. Son dos agentes porteños de 47 años, cálidos y empáticos, que se alternan llamada por llamada.

Qué hacen:

- **Identifican** al afiliado por el número que llama.
- **Verifican** su identidad con la pregunta obligatoria.
- **Actualizan** sus datos en la base durante la misma llamada.
- **Informan** el estado de las autorizaciones, la cartilla y el vencimiento de las credenciales.
- **Derivan** a una persona, o a Legales ante un reclamo grave o un amparo.

| Pieza | Archivo |
|---|---|
| Agentes, prompt, herramientas, verificación, configuración de Vapi y Retell | `js/core/voz.js` |
| Cartilla, autorizaciones (compartido con la App) | `js/core/atencion.js` |
| Webhooks de Vapi y Retell, probador y configuración | `server/voz.js` (conectado en `server/server.js`) |
| Registro de llamadas, probador del flujo y configuración | `js/vistas/llamadas.js`, `js/voz-servicio.js`, `css/atencion.css` |
| Pruebas (incluye intentos de saltear la verificación y firmas inválidas) | `test/voz.test.js` |

## 1. Arquitectura recomendada

```
                    ┌──────────────────────── Plataforma de voz (Vapi o Retell) ────────────────────────┐
 Afiliado ──PSTN──▶ │ Twilio (número)                                                                     │
   📞               │    │ audio                                                                          │
                    │    ▼                                                                                │
                    │ STT Deepgram (español) ──texto──▶ LLM rápido ──texto──▶ TTS ElevenLabs Flash v2.5   │
                    │                                   │  ▲              (voz porteña de Sofía o Martín) │
                    └───────────────────────────────────┼──┼──────────────────────────────────────────────┘
                                 webhooks HTTPS firmados │  │ resultado de la herramienta (texto para hablar)
                                                         ▼  │
                    ┌────────────────────────── Servidor del sistema (Node) ─────────────────────────────┐
                    │ /api/voz/vapi · /api/voz/retell/*                                                   │
                    │   1. assistant-request: alterna el agente, identifica por el número, arma el saludo │
                    │   2. tool-calls: ejecuta la herramienta con la verificación que exige               │
                    │   3. end-of-call-report: cierra el registro (resumen, transcripción, grabación)     │
                    │                                   │ lectura y escritura en el momento               │
                    │                                   ▼                                                 │
                    │  afiliados · autorizaciones · credenciales · cartilla (prestadores)                 │
                    │  buzón de Legales · registro de llamadas (con el estado de la verificación)         │
                    └─────────────────────────────────────────────────────────────────────────────────────┘
```

### Por qué un pipeline en cascada y no GPT-4o Realtime

Los modelos *speech-to-speech* (como GPT-4o Realtime) generan el audio ellos mismos. Por eso **no pueden hablar con una voz de ElevenLabs**: no se puede elegir el acento porteño ni el timbre de Sofía y Martín.

El pipeline en cascada sí lo permite, con una latencia comparable:

| Etapa | Elección | Por qué |
|---|---|---|
| **Transcripción** | Deepgram Nova 3, `language: es` | Rápida y en streaming |
| **Modelo** | Uno rápido con buen manejo de herramientas | Por defecto `openai:gpt-4o-mini`; se cambia con `SALUD_VOZ_MODELO`, por ejemplo a `anthropic:claude-haiku-5-5` |
| **Voz** | ElevenLabs **Flash v2.5** (`eleven_flash_v2_5`) | Unos 75 ms de generación, multilingüe |

### Presupuesto de latencia (por turno)

| Etapa | Objetivo |
|---|---|
| Fin de la frase → transcripción final | 150–300 ms |
| Modelo: primer token | 200–400 ms |
| Herramienta (lectura en memoria + escritura en disco) | < 50 ms |
| ElevenLabs Flash: primer audio | ~75–150 ms |
| **Total percibido** | **~0,6–1 s** |

Cómo se mantiene bajo:

- **Datos en memoria.** El servidor tiene la base en memoria, así que las herramientas responden en milisegundos.
- **Saludo sin esperar al modelo.** Se arma del lado del servidor y se manda como `firstMessage`, así el saludo sale apenas atiende.
- **Voces sintéticas.** Son más rápidas que una clonación profesional.
- **Retell.** Se activa `speak_during_execution` para que el agente diga «dejame que me fije» mientras consulta.

## 2. Flujo de una llamada

```
Vapi/Retell                         Servidor                                       Base
───────────                         ────────                                       ────
llamada entrante ── assistant-request ──▶ alterna el agente (Sofía/Martín)
   (from: +54 9 11 4226-8639)            identifica por el número ───────────────▶ afiliados
                                         crea el registro de la llamada ─────────▶ llamadas {verificado:false}
                 ◀── asistente + saludo: «Hola, soy Sofía, de …. Veo que te comunicás desde el
                     número terminado en 39. Antes de avanzar, ¿seguís viviendo en Av. Cabildo
                     1234, Belgrano y tu mail es laura punto fernandez arroba gmail punto com?»
«Sí, todo igual» ── tool-calls: confirmar_datos_contacto ──▶ verificado = true ──▶ llamadas, afiliados.contactoValidadoEn
«¿Y mi resonancia?» ─ consultar_autorizaciones ─▶ (exige verificado) ───────────▶ autorizaciones
                 ◀── «La de resonancia de rodilla, pedida el 29 de noviembre, la está revisando auditoría médica…»
«Me mudé» ─────── confirmar(false) → pide DNI → identificar_por_dni → actualizar_datos_contacto ─▶ afiliados (al instante)
«Voy a presentar un amparo» ─ derivar_llamada ─▶ destino: legales ──────────────▶ notificacionesLegales (ticket)
                 ◀── «Te paso con Legales…» → transferCall al número de Legales
fin ─────────────── end-of-call-report ─────▶ cierra: resumen, transcripción, grabación, duración
```

### La verificación la exige el servidor, no el modelo

El estado vive en la colección `llamadas`, una por llamada:

- `identificadoPor`
- `dniConfirmado`
- `verificado` y `verificadoPor`
- `intentosDni`

Cada herramienta declara qué necesita: `nada`, `identificado` o `verificado`. Si el modelo intenta consultar autorizaciones o credenciales sin verificar, **el servidor no devuelve los datos**: le contesta que primero complete la verificación. Así no hay *prompt injection* que la saltee.

| Situación | Qué pasa |
|---|---|
| El número coincide con un afiliado | Saluda con su domicilio y su email para que los confirme |
| El número no está o lo comparten dos grupos | Pide el DNI (`identificar_por_dni`) y después hace la pregunta de verificación |
| Confirma domicilio y email | `verificado` (por `confirmacion`) |
| Algo cambió | Pide el **DNI** antes de cambiar datos y actualiza al instante (`verificado` por `dni+actualizacion`) |
| 3 DNI fallidos | No sigue pidiendo: deriva a una persona |
| Cambia el email | Se avisa por email a la dirección **anterior** (si alguien la cambió sin permiso, el dueño se entera) |

> **Recomendación de seguridad.** En la Argentina el número que llama se puede falsificar y no hay STIR/SHAKEN. Por eso, para **cambiar** datos se pide siempre el DNI (`SALUD_VOZ_DNI_PARA_ACTUALIZAR=1`, por defecto).
>
> Si querés más resguardo, el saludo también puede pedir el DNI antes de leer el domicilio: es un cambio de una línea en `primerMensaje`.

### Herramientas

| Herramienta | Exige | Qué hace |
|---|---|---|
| `identificar_por_dni {dni}` | — | Busca al titular o a un integrante del grupo; máximo 3 intentos |
| `confirmar_datos_contacto {domicilio_correcto, email_correcto}` | identificado | Verifica, o pide el DNI y el dato nuevo |
| `actualizar_datos_contacto {domicilio, localidad, email, telefono}` | identificado + DNI | Valida y guarda en el legajo al instante; entiende el mail dictado («laura punto f arroba gmail punto com») |
| `consultar_autorizaciones {practica?}` | verificado | Estado de las autorizaciones del grupo, con lo que falta si están observadas |
| `buscar_cartilla {especialidad, zona?}` | — | Prestadores y profesionales según el plan («cardiólogo», «ecografía», «guardia») |
| `estado_credencial` | verificado | Estado y vencimiento de las credenciales del grupo; cómo renovarlas |
| `derivar_llamada {destino, motivo, resumen}` | — | Registra la derivación y devuelve a quién transferir |

**Derivación a Legales.** Va a Legales aunque el modelo elija «humano» cuando:

- **El motivo tiene forma legal:** amparo, cautelar, la Superintendencia, defensa del consumidor, mala praxis, abogados, cartas documento o denuncias.
- **El afiliado ya tiene un caso abierto** y quiere hacer un trámite o un reclamo.

Se crea el ticket en el **buzón de Legales** (`origen: telefono`), con el resumen y el estado de la verificación.

**Privacidad.**

- **Sin detalles del caso.** El asistente sabe *que* el afiliado tiene un caso legal (`motivoPublico`: «Medida cautelar judicial vigente» o «Caso en curso en el área de Legales»), pero no lo que dice el expediente.
- **DNI recortado.** En el registro, el DNI queda como `•••263` y el número como `•••• 8639`.

## 3. Los dos agentes

| | Sofía | Martín |
|---|---|---|
| Perfil | Mujer de 47 años, porteña, cálida, serena y resolutiva | Hombre de 47 años, porteño, tranquilo, cercano y seguro |
| Voz | ElevenLabs Flash v2.5 · estabilidad 0,45 · similitud 0,8 · estilo 0,15 · *speaker boost* | Ídem |
| Alternancia | Llamadas pares | Llamadas impares |

ElevenLabs no tiene un acento rioplatense de fábrica. Las voces se crean con **Voice Design** (o se eligen de la Voice Library) usando estas descripciones:

- **Sofía:** «Mujer argentina de 47 años, porteña, con acento rioplatense natural (la "ll" y la "y" suenan "sh"). Voz media, cálida y serena, ritmo pausado, entonación amable y empática de atención telefónica, con una sonrisa leve en la voz. Grabación de estudio, sin ruido.»
- **Martín:** «Hombre argentino de 47 años, porteño, con acento rioplatense natural. Voz media-grave, cálida y tranquila, ritmo pausado, tono cercano, seguro y amable de atención telefónica. Grabación de estudio, sin ruido.»
- **Texto de muestra:** «Hola, ¿cómo estás? Te habla Sofía, del equipo de atención al afiliado. Quedate tranquila, que lo vemos juntas: ya me fijo cómo viene tu autorización y te cuento.»

**El prompt** (`instrucciones()` en `js/core/voz.js`):

- **Estilo:** voseo y frases cortas.
- **Validación emocional:** «entiendo, es una situación que preocupa».
- **Un dato por turno,** con las fechas habladas.
- **Sin consejos médicos.**
- **Urgencias:** ante signos de alarma, el **107 (SAME)** o la guardia; ante riesgo de autolesión, la línea **135**.

## 4. Configuración

### Variables de entorno

| Variable | Para qué |
|---|---|
| `SALUD_VOZ_SECRETO` | Secreto de los webhooks de Vapi (cabecera `X-Vapi-Secret` o `Authorization: Bearer`) |
| `RETELL_API_KEY` | Clave de Retell: verifica la firma `X-Retell-Signature` |
| `VAPI_ASISTENTE_MUJER`, `VAPI_ASISTENTE_HOMBRE` | IDs de los asistentes guardados en Vapi (si faltan, se manda el asistente completo «transitorio») |
| `RETELL_AGENTE_MUJER`, `RETELL_AGENTE_HOMBRE` | IDs de los agentes de Retell (alternancia con `override_agent_id`) |
| `ELEVENLABS_VOZ_MUJER`, `ELEVENLABS_VOZ_HOMBRE` | IDs de las voces de ElevenLabs |
| `SALUD_VOZ_DERIVAR_HUMANO`, `SALUD_VOZ_DERIVAR_LEGALES` | Números (E.164) a los que se transfiere |
| `SALUD_VOZ_MODELO` | `proveedor:modelo` (por defecto `openai:gpt-4o-mini`) |
| `SALUD_VOZ_URL_PUBLICA` | URL pública del servidor (si no, se toma del pedido) |
| `SALUD_VOZ_DNI_PARA_ACTUALIZAR` | `1` (por defecto): pide el DNI para cambiar datos |

### Vapi

1. **Número.** Comprá o importá el número de Twilio en Vapi. En el número, **no** asignes asistente: poné la *Server URL* `https://tu-dominio/api/voz/vapi` y el secreto de `SALUD_VOZ_SECRETO`.
2. **Asistentes.** En *Asistente telefónico IA → Agentes y configuración*, copiá el JSON de cada asistente. Creá los dos en Vapi y guardá sus IDs en `VAPI_ASISTENTE_MUJER` y `VAPI_ASISTENTE_HOMBRE`. Si no los creás, el servidor manda el asistente completo en cada llamada.
3. **Llamada entrante.** Vapi manda `assistant-request` y el servidor responde en milisegundos (Vapi exige menos de 7,5 s):
   ```json
   { "assistantId": "…", "assistantOverrides": { "firstMessage": "Hola, soy Sofía…", "variableValues": { "nombre": "Laura Fernández", "domicilio": "…", "situacion_legal": "ninguna" }, "metadata": { "llamadaId": "lla_…" } } }
   ```
4. **Herramientas.** Llegan como `tool-calls` con `message.toolCallList[]`. La respuesta es siempre HTTP 200 con `{ "results": [{ "toolCallId": "…", "result": "texto para hablar" }] }`.
5. **Cierre.** `end-of-call-report` guarda el resumen, la transcripción, la grabación y la duración.

### Retell

1. **Webhook de entrada.** En el número, el *Inbound Webhook* es `https://tu-dominio/api/voz/retell/entrante`. Responde `{ call_inbound: { override_agent_id, dynamic_variables, metadata: { llamadaId } } }`; las variables van siempre como texto.
2. **Funciones propias.** Cada herramienta usa `https://tu-dominio/api/voz/retell/funcion/<nombre>`. El JSON del agente con todas las funciones está en la pantalla de configuración.
3. **Eventos.** El webhook del agente es `https://tu-dominio/api/voz/retell/eventos` (`call_ended`, `call_analyzed`).
4. **Firma.** Todo llega firmado con `X-Retell-Signature: v=<ms>,d=<HMAC-SHA256(clave, cuerpo + ms)>`. El servidor la verifica contra el **cuerpo crudo** y rechaza las firmas de más de 5 minutos.

## 5. Base de datos: registro de llamadas

Colección `llamadas` (la escribe solo el servidor). En PostgreSQL:

```sql
CREATE TABLE llamadas (
  id text PRIMARY KEY,
  proveedor text NOT NULL CHECK (proveedor IN ('vapi','retell','simulador')),
  call_id text,                                   -- id de Vapi o de Retell
  desde text NOT NULL,                            -- enmascarado: «•••• 8639»
  terminacion char(2),
  agente text NOT NULL CHECK (agente IN ('mujer','hombre')),
  inicio timestamptz NOT NULL, fin timestamptz, estado text NOT NULL,
  afiliado_id text REFERENCES afiliados(id), miembro_id text,
  identificado_por text,                          -- telefono · dni · telefono+dni
  dni_confirmado boolean NOT NULL DEFAULT false,
  verificado boolean NOT NULL DEFAULT false, verificado_por text,
  intentos_dni smallint NOT NULL DEFAULT 0,
  situacion_legal text,                           -- solo el motivo público
  derivacion jsonb,                               -- {destino, motivo, resumen, ticket}
  resumen text, transcript text, grabacion_url text, motivo_fin text, duracion_seg int
);
CREATE UNIQUE INDEX llamadas_call ON llamadas (proveedor, call_id) WHERE call_id <> '';
CREATE TABLE llamada_herramientas (llamada_id text REFERENCES llamadas(id), nombre text, en timestamptz, ok boolean, args jsonb);   -- DNI recortado
CREATE TABLE llamada_cambios (llamada_id text REFERENCES llamadas(id), campo text, antes text, despues text, en timestamptz);
```

Cada cambio de datos también queda en la **bitácora** («asistente telefónico: datos de contacto actualizados») y en el afiliado (`contactoValidadoEn`, `contactoValidadoPor`).

## 6. En el panel

En **Comercial → Asistente telefónico IA**:

- **Registro.** Cada llamada con:
  - el agente, el afiliado y la verificación;
  - qué consultó y el resultado (resuelta, derivada a una persona o a Legales);
  - la transcripción, las herramientas usadas (y las que rechazó el servidor), los datos cambiados y la grabación.
- **Probar el flujo.** Corre **la misma lógica** que atiende a Vapi y Retell sobre la base: identificación, verificación, cambios de datos, autorizaciones, cartilla y derivaciones. Al lado muestra el estado de la verificación en el servidor y el JSON del último webhook (pedido y respuesta). El saludo se puede escuchar con la voz del navegador.
- **Agentes y configuración.** Qué variables faltan, las URL de los webhooks y el JSON listo para cargar en Vapi o en Retell.

## Fuentes

- **Vapi:**
  - [eventos del Server URL](https://docs.vapi.ai/server-url/events)
  - [herramientas propias](https://docs.vapi.ai/tools/custom-tools)
  - [errores frecuentes de herramientas](https://docs.vapi.ai/tools/custom-tools-troubleshooting.md)
  - [overrides y variables](https://docs.vapi.ai/assistants/assistant-overrides.md)
- **Retell:**
  - [funciones propias](https://docs.retellai.com/build/custom-function)
  - [webhook de llamada entrante](https://docs.retellai.com/features/inbound-call-webhook.md)
  - [firma de los webhooks](https://docs.retellai.com/features/secure-webhook.md)
- **ElevenLabs:**
  - [modelos](https://elevenlabs.io/docs/models)
  - [Flash](https://elevenlabs.io/blog/meet-flash)
  - [optimizar la latencia](https://elevenlabs.io/docs/eleven-api/guides/how-to/best-practices/latency-optimization)
