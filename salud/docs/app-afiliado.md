# App del afiliado y telemedicina: flujo, pantallas y triage

La App del afiliado reúne la credencial, la cartilla, los trámites, los registros de salud y la **telemedicina** para personas y mascotas. La telemedicina puede ser espontánea (guardia virtual) o con turno.

El panel tiene una **vista previa** con las mismas pantallas, en *Comercial → App del afiliado*. Los médicos y veterinarios atienden desde *Telemedicina → Guardia virtual*.

En la vista previa, el afiliado se busca **solo por CUIL/CUIT o DNI**, con o sin guiones ni puntos; nunca por nombre, para evitar homónimos cuando hay miles de afiliados. La coincidencia tiene que ser exacta. Con un DNI de 7 u 8 dígitos se compara el DNI; con 11 dígitos, el CUIL/CUIT guardado (y, si la persona no lo tiene cargado, el DNI que lleva adentro, solo cuando el CUIL/CUIT es válido). Al encontrarla, el celular muestra su App y debajo del buscador aparece una tarjeta con nombre y apellido, CUIL/CUIT, DNI, unidad de negocio, grupo familiar y estado de cobertura (el mismo del Padrón General). El DNI de un familiar abre la App de su titular, porque es la que tiene la credencial de todo el grupo. Si no hay coincidencia, se avisa «No se encontró ningún afiliado con ese CUIL/CUIT o DNI» y el celular queda vacío. Los tres ejemplos para probar (activo, provisorio y suspendido) se eligen de los datos cargados y evitan a las personas con un caso en Legales.

En pantallas angostas (por ejemplo, el panel abierto en un celular), el teléfono de la vista previa se achica para entrar sin correr la página de costado, y las pantallas de la App se acomodan a ese ancho. La credencial no se reacomoda: si queda con menos de 330 px (su ancho en escritorio), se dibuja a 330 px y se achica entera, en proporción, así se ve igual que en escritorio, solo más chica (`css/credenciales.css`, reglas de `.app-layout` y `.app-carrusel`). Si el navegador no puede hacer esa cuenta, la tarjeta se acomoda sola al ancho disponible. En escritorio no cambia nada. La pantalla Credenciales digitales tiene su propia regla, igual pero a 350 px (`docs/credenciales-digitales.md`, sección 3). Los planes con nombre largo («Plan Care Salud · Génesis Híbrido») pasan a dos renglones dentro de la tarjeta, sin tapar el vínculo; está explicado en `docs/credenciales-digitales.md`, sección 3.

| Pieza | Archivo |
|---|---|
| Cartilla, autorizaciones, triage, fila y espera, consultas, turnos, consentimiento, registros | `js/core/atencion.js` (compartido: App, panel, asistente telefónico y servidor) |
| API de la App y del panel, video (LiveKit), lectura de estudios con IA | `server/atencion.js` |
| Pantallas de la App | `js/app-pantallas.js` (inicio, cartilla, trámites, salud, telemedicina) y `js/vistas/app-afiliado.js` (marco del teléfono y credencial) |
| Buscador de la vista previa: CUIL/CUIT o DNI, tarjeta de la persona y ejemplos | `js/core/app-buscar.js` |
| Guardia virtual (profesionales) y autorizaciones (Prestacional) | `js/vistas/telemedicina.js`, `js/vistas/autorizaciones.js` |
| Servicio del panel (servidor o demostración) | `js/atencion-servicio.js` |
| Pruebas | `test/atencion.test.js` |

## 1. Mapa de la App

```
┌────────────── barra inferior ───────────────┐
│  Inicio · Credencial · Cartilla · Trámites · Salud │
└──────────────────────────────────────────────┘
Inicio ─┬─ aviso de Legales (si hay un caso)
        ├─ consulta activa: «En la sala de espera · 2.º · ~12 min» / «Turno jue 10:00» / «Tu médico te espera»
        ├─ accesos: Médico online · Veterinario online · Pedir autorización · Cartilla
        ├─ últimas autorizaciones con su estado
        └─ credencial (estado y vencimientos)
Credencial ── carrusel del grupo familiar (swipe en bucle) · QR dinámico · token · sin conexión
Cartilla ──── búsqueda en lenguaje natural («me duele la rodilla» → traumatología) + zona + accesos rápidos
              resultado: nombre, especialidad, dirección, horario · Llamar · Cómo llegar
Trámites ──── autorizaciones del grupo: estado, qué falta (observada), vigencia (aprobada)
              «Pedir una autorización»: para quién · foto de la orden o receta (cámara o archivo) · práctica (opcional con foto) · urgente
              la IA lee la orden (también a mano): «Esto es lo que entendimos» · lo ilegible lo revisa una persona
              observada: «Subir una foto nueva» (se vuelve a leer)
Salud ─────── consentimiento (lectura con IA · compartir con telemedicina), revocable
              registros por persona o mascota: estudios leídos con IA (resumen + valores fuera de rango),
              alergias, medicación, vacunas, teleconsultas anteriores · «Cargar un estudio»
```

## 2. Telemedicina: flujo completo

```
Médico online / Veterinario online
   │
   ▼
① ¿Para quién? ── personas del grupo (con su edad) o mascotas (especie, raza, edad)
   ¿Cuándo? ───── Ahora (guardia virtual) · Con turno
   │
   ▼
② TRIAGE ASINCRÓNICO (el bot de la App, una pregunta por vez, en formato chat)
   1. ¿Qué le pasa? ─────────── motivos (fiebre, tos, dolor abdominal… / vómitos, cojea, piel…)
   2. ¿Pasa alguna de estas cosas ahora? ── SIGNOS DE ALARMA (casillas)
   3. ¿Desde cuándo?            4. Intensidad 1-10
   5. ¿Tiene fiebre? (personas) 6. Algo más para el médico (texto libre)
   │
   ├── signo de alarma ─▶ ③a «No esperes la videollamada»: llamar al 107 (SAME) o ir a la guardia
   │                        (para mascotas: guardia veterinaria). La consulta queda registrada como
   │                        «derivada a guardia» y no entra en la fila.
   ├── con turno ───────▶ ③b elegir turno (9 a 19 h; cada 20 min personas, 30 mascotas) → confirmado
   │                        el profesional lo atiende desde 15 minutos antes
   └── ahora ───────────▶ ③c SALA DE ESPERA
                              · posición en la fila («3.º») y espera estimada («~12 min»)
                              · se actualiza sola (cada 5 s); probar cámara y micrófono; salir de la fila
                              │ el profesional toca «Atender»
                              ▼
                          ④ VIDEOLLAMADA (LiveKit: cada uno recibe su token para la misma sala)
                              │ el profesional cierra con diagnóstico, indicaciones, receta, derivación
                              ▼
                          ⑤ FIN: indicaciones y receta en la App · calificación
                              · queda en los registros de salud (si hay consentimiento)
```

### Signos de alarma

Si aparecen, se deriva a la guardia: no se ofrece la videollamada.

| Personas | Mascotas |
|---|---|
| Dolor de pecho opresivo que se va al brazo o la mandíbula | Le cuesta respirar; encías azuladas o muy pálidas |
| Falta de aire importante o labios morados | Comió algo tóxico (veneno, chocolate, medicamentos, uvas) |
| Cara torcida, brazo o pierna sin fuerza, dificultad para hablar (ACV) | Lo atropellaron o tuvo una caída fuerte |
| Desmayo, convulsión o confusión repentina | Convulsiones o no se puede parar |
| Sangrado abundante que no para | Panza hinchada y dura con arcadas sin vomitar |
| Bebé de menos de 3 meses con fiebre (se calcula con la fecha de nacimiento del integrante) | |
| Pensamientos de hacerse daño | |

Se detectan de dos maneras: por las **casillas** que marca el afiliado y por **palabras del texto libre** («me desmayé», «no puedo respirar», «comió chocolate»).

### Prioridad de la fila

El servidor **recalcula** el triage: no confía en lo que manda el teléfono.

| Prioridad | Cuándo |
|---|---|
| **Alarma** | Cualquier signo de alarma → guardia, fuera de la fila |
| **Alta** | Intensidad ≥ 8, temperatura ≥ 39,5 °C, o menor de 2 años con ≥ 38,5 °C |
| **Media** | Intensidad ≥ 5, temperatura ≥ 38 °C, o más de 72 h con el síntoma |
| **Baja** | El resto (por ejemplo, renovar una receta) |

**Orden de la fila:** primero la prioridad y, dentro de cada una, la hora de llegada. Hay una fila para personas y otra para mascotas.

**Espera estimada:**

```
espera = ⌊ personas antes ÷ profesionales conectados ⌋ × duración promedio
         + (si todos están atendiendo) lo que le falta a la consulta en curso
```

La duración promedio es de 12 min para personas y 15 para mascotas. Los profesionales conectados se configuran en `config.telemedicina`. Con un sistema de presencia se tomarían de los conectados en el chat interno.

## 3. Pantalla del profesional (Guardia virtual)

- **Indicadores:** personas y mascotas esperando, en consulta, atendidas hoy (con la espera media), turnos del día y derivadas a guardia.
- **Las dos filas:**
  - cada paciente con su posición, el resumen del triage y la prioridad;
  - cuánto hace que espera y si autorizó compartir su historia;
  - «Atender».
- **En consulta:**
  - la sala de video;
  - el triage completo;
  - la **historia**: estudios leídos con IA (con los valores fuera de rango destacados), alergias, medicación y consultas anteriores. Solo si el afiliado lo autorizó, y solo mientras se lo atiende;
  - el cierre: diagnóstico presuntivo, indicaciones, receta, derivación, «derivar a guardia» o «no se conectó».

**Reglas que aplica el servidor:**

- Una consulta la toma **un solo** profesional, y cada uno atiende una por vez.
- La historia y los archivos de los estudios los ve **solo quien atiende**, durante la consulta. Cada acceso queda en la bitácora.
- Dirección y la Dirección médica ven la fila y los indicadores, pero no las notas clínicas: les llegan como «reservado».

## 4. Consentimiento y procesamiento con IA

**Qué autoriza el afiliado.** Desde *Salud*, por separado y con la fecha y la versión del texto aceptado (`salud-v1`):

- **Lectura con IA:** los estudios se resumen y se marcan los valores para consultar. Se procesan solo para el afiliado y los profesionales que lo atienden, y no se usan para entrenar modelos.
- **Compartir con telemedicina:** el profesional ve sus registros y consultas anteriores durante la consulta.

**Revocación.** El afiliado lo puede revocar cuando quiera. Queda el historial de cambios.

**Sin consentimiento para la IA, el estudio se guarda pero no se procesa.** Con consentimiento, el servidor le manda a Claude solo el archivo y pide un JSON con:

- el tipo de estudio, la fecha y un resumen en palabras simples;
- los valores, con su referencia y si están fuera de rango;
- los medicamentos y lo que conviene consultar.

**Dónde viven los registros.** Los registros de salud **no viajan** con los datos del panel (`/api/datos`), ni para Dirección. Sus archivos no aparecen en la lista general de documentos: solo se abren por la App (el afiliado) o por la consulta (el profesional que atiende).

**Marco legal de referencia** (revisalo con tu asesor):

- **Ley 25.326:** protección de datos personales. Los datos de salud son sensibles.
- **Ley 26.529:** derechos del paciente e historia clínica.
- **Ley 27.553:** recetas electrónicas y teleasistencia.

## 5. Video

El servidor emite tokens de **LiveKit** firmados con HS256, con la concesión `video`:

```json
{ "iss": "<LIVEKIT_API_KEY>", "sub": "prof-<id>", "nbf": …, "exp": …,
  "video": { "room": "sgs-<consulta>", "roomJoin": true, "canPublish": true, "canSubscribe": true, "roomAdmin": true } }
```

**Cómo se reparten.** El profesional recibe el suyo al tocar «Atender» (`roomAdmin`). El afiliado recibe el suyo al consultar el estado de la consulta en curso, sin `roomAdmin`.

**Configuración.** Las variables son `LIVEKIT_URL`, `LIVEKIT_API_KEY` y `LIVEKIT_API_SECRET`. Sin ellas, la sala es de demostración.

**En la App.** La App instalada se conecta con el SDK de LiveKit para React Native (`@livekit/react-native`), con `url` y `token`.

**Twilio Video.** También se puede usar: [sigue siendo un producto independiente](https://www.twilio.com/en-us/changelog/-twilio-video-will-remain-a-standalone-product) ([contexto](https://bloggeek.me/twilio-programmable-video-back/)). Solo cambia la función `sala()` de `server/atencion.js`: el token de Twilio usa la concesión `video.room` con `cty: twilio-fpa;v=1`.

## 6. API de la App

La App usa la sesión que ya tiene para las credenciales (`Authorization: Bearer <token>`, que se obtiene con el DNI y un código por email o SMS). Las respuestas incluyen CORS.

| Método y ruta | Para qué |
|---|---|
| `GET /api/app/v1/inicio` | Grupo, mascotas, consentimiento, credenciales, últimas autorizaciones, consulta activa (con posición y video), aviso legal, motivos y signos de alarma del triage |
| `GET /api/app/v1/cartilla?q=&zona=` | Cartilla según el plan |
| `GET` · `POST /api/app/v1/autorizaciones` | Listar · pedir (`{ miembroId, practica?, prestadorId?, observacion?, urgente?, orden: { nombre, tipo, contenido base64 } }`). Con la foto, la práctica es opcional: la IA lee la orden en segundo plano y aplica el semáforo ([autorizaciones-ia.md](autorizaciones-ia.md)). Si el afiliado tiene un caso legal, se deriva a Legales |
| `POST /api/app/v1/autorizaciones/:id/orden` | Foto nueva de la orden (pendiente, en auditoría u observada): se vuelve a leer |
| `POST /api/app/v1/consentimiento` | `{ ia, telemedicina }` |
| `GET` · `POST /api/app/v1/registros` | Listar · cargar (`{ pacienteId, tipo, titulo, fecha, archivo }`); con consentimiento, lo lee la IA |
| `GET /api/app/v1/registros/:id/archivo` | El archivo del estudio (solo el propio) |
| `GET /api/app/v1/tele/turnos?servicio=humano\|mascota` | Turnos libres |
| `POST /api/app/v1/tele/consultas` | `{ pacienteId, servicio, modalidad, turno?, triage: { motivo, alarmas[], desdeHoras, intensidad, temperatura, texto } }` → `en_espera` (con posición), `programada` o `derivada_guardia` |
| `GET /api/app/v1/tele/consultas/:id` | Estado, posición, espera y, en curso, `video: { url, token }` (sondeo cada 5 s) |
| `POST /api/app/v1/tele/consultas/:id/cancelar` | Salir de la fila o cancelar el turno |

**Panel (con sesión):**

- `/api/atencion/app/:afiliadoId/…` (lo mismo, en nombre del afiliado). Solo para Atención al afiliado, y queda en la bitácora.
- `/api/atencion/tele/cola`.
- `/api/atencion/tele/:id/tomar · historia · archivo/:doc · finalizar · ausente`.

## 7. Base de datos

```sql
CREATE TABLE mascotas (
  id text PRIMARY KEY, afiliado_id text NOT NULL REFERENCES afiliados(id),
  nombre text NOT NULL, especie text CHECK (especie IN ('perro','gato','otro')), raza text, sexo char(1),
  nacimiento date, peso numeric(5,1), castrado boolean, vacunas jsonb, activa boolean DEFAULT true
);
CREATE TABLE autorizaciones (
  id text PRIMARY KEY, numero text UNIQUE NOT NULL,
  afiliado_id text NOT NULL REFERENCES afiliados(id), miembro_id text NOT NULL, beneficiario text,
  practica text NOT NULL, codigo text, prestador_id text REFERENCES prestadores(id),
  origen text CHECK (origen IN ('app','mostrador','prestador','telefono','web')), urgente boolean DEFAULT false,
  estado text NOT NULL CHECK (estado IN ('pendiente','en_auditoria','observada','aprobada','rechazada')),
  solicitada_en timestamptz NOT NULL, resuelta_en timestamptz, vence date,
  observacion text, area text,               -- 'Legales' si el afiliado tiene un caso legal
  adjuntos text[],                           -- fotos de la orden (documentos)
  lectura jsonb,                             -- lo que leyó la IA: transcripción, datos, prácticas, confianza
  semaforo jsonb,                            -- { color: 'verde'|'amarillo'|'rojo', motivos, confianza }
  resolvio text CHECK (resolvio IN ('ia','humano')), auditoria_ia jsonb,  -- correcciones de auditoría
  historial jsonb
);
CREATE TABLE consultas_tele (
  id text PRIMARY KEY, numero text UNIQUE NOT NULL,
  servicio text NOT NULL CHECK (servicio IN ('humano','mascota')),
  modalidad text NOT NULL CHECK (modalidad IN ('espontanea','programada')),
  afiliado_id text NOT NULL REFERENCES afiliados(id), paciente_id text NOT NULL,   -- titular, integrante o mascota
  paciente jsonb NOT NULL,                   -- nombre, edad, especie, raza, peso (para la fila sin abrir el padrón)
  triage jsonb NOT NULL,                     -- motivo, síntomas, intensidad, temperatura, alarmas, prioridad, resumen
  prioridad text NOT NULL CHECK (prioridad IN ('alarma','alta','media','baja')),
  estado text NOT NULL CHECK (estado IN ('programada','en_espera','en_curso','finalizada','derivada_guardia','cancelada','ausente')),
  ingreso_fila timestamptz, turno timestamptz,
  compartir_registros boolean NOT NULL,      -- consentimiento vigente al pedir la consulta
  profesional_id text REFERENCES usuarios(id), inicio_atencion timestamptz, fin_atencion timestamptz, sala text,
  nota jsonb,                                -- diagnóstico, indicaciones, receta, derivación (reservado)
  calificacion smallint, historial jsonb
);
CREATE INDEX fila ON consultas_tele (servicio, prioridad, ingreso_fila) WHERE estado = 'en_espera';
CREATE UNIQUE INDEX un_turno ON consultas_tele (servicio, turno) WHERE estado = 'programada';
CREATE TABLE registros_salud (
  id text PRIMARY KEY, afiliado_id text NOT NULL REFERENCES afiliados(id), paciente_id text NOT NULL,
  tipo text NOT NULL, titulo text, fecha date, notas text,
  documento_id text REFERENCES documentos(id), extraido jsonb, procesado_con_ia boolean DEFAULT false, origen text
);
-- En afiliados: consentimiento_salud jsonb  { ia, telemedicina, en, version, historial[] }
```

**Quién escribe qué:**

- **Solo el servidor:** `consultas_tele` y `registros_salud`. Nadie puede reordenar la fila ni tocar una historia por la API genérica.
- **Prestacional:** `autorizaciones`, con aprobar, observar y rechazar en *Prestacional → Autorizaciones* (consola de auditoría con la foto y la lectura de la IA, y mesa de entradas).

## 8. Notas para la App nativa (React Native)

- **Navegación:**
  - pestañas inferiores (`@react-navigation/bottom-tabs`);
  - el flujo de telemedicina en un *stack* modal (`paciente → triage → turno | espera → video → fin`).
- **Sala de espera:** sondeo cada 5 s (o una notificación push cuando el profesional toca «Atender»). La pantalla se mantiene encendida con `expo-keep-awake`.
- **Video:** `@livekit/react-native`, con permisos de cámara y micrófono pedidos en la sala de espera («Probar cámara y micrófono»).
- **Archivos:** foto de la orden o del estudio con la cámara (`expo-image-picker`), enviada en base64 (hasta 10 MB).
- **Credencial sin conexión:** ya documentada en `docs/credenciales-digitales.md`, con el carrusel en Reanimated y la caché cifrada.
