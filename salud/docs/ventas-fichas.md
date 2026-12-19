# Ventas y Auditoría de Fichas: base de datos, middleware, firmas y webhooks

La **Ficha** es la solicitud de alta que carga el broker o asesor. El módulo Ventas funciona como el CRM del alta: el broker carga la Ficha y la documentación; Auditoría la revisa por fases; el afiliado, la auditora y el Médico Auditor la firman con hashes encadenados; y la aprobación dispara el padrón, la credencial y la comisión.

Este documento cubre los cuatro entregables:

1. [Arquitectura de la base de datos](#1-arquitectura-de-la-base-de-datos): Fichas, Lista Negra, hashes de firmas y estados del embudo.
2. [Middleware](#2-middleware-enrutamiento-condicional-y-bloqueo-por-lista-negra): enrutamiento condicional y bloqueo por Lista Negra.
3. [Sistema de firmas](#3-sistema-de-firmas-afiliado--auditora--médico-auditor): orquestación de los hashes del afiliado, la auditora y el Médico Auditor.
4. [Webhooks de la aprobación](#4-webhooks-de-la-aprobación-padrón-credenciales-y-comisiones): código y esquema para padrón, credenciales y comisiones.

Además, la [sección 5](#5-ia-pre-dictamen-con-vision-y-consulta-normativa-rag) explica la IA (pre-dictamen con Vision y RAG normativo).

> **Módulo Comercial.** El esquema completo y actualizado está en [modulo-comercial.md](modulo-comercial.md). Cubre las unidades Care Salud, Celius y MyC, los estados 1 a 4, el catálogo de motivos, el override del Administrador Principal, la Clave Fiscal cifrada, el chat privado de cada broker con el bot de avisos y la seguridad por fila. Este documento sigue siendo la referencia del detalle de firmas, webhooks e IA.

| Pieza | Archivo |
|---|---|
| Reglas: modalidades, cotizador, documentos, Lista Negra, embudo, pre-dictamen, documento canónico y cadena de firmas, comisión | `js/core/ventas.js` (compartido: servidor, panel y demostración) |
| Middleware y API, subida de archivos pesados, archivos en espera, lectura con IA, firmas, PDF, Clave Fiscal y QR de ARCA, aprobación | `server/fichas.js` |
| Solo video para el broker (pista de video del contenedor) | `js/core/medios.js` |
| Eventos y webhooks (patrón *outbox*) | `server/eventos.js` |
| RAG normativo: BM25 + embeddings opcionales + citas | `js/core/normativa.js`, `server/normativa.js`, `server/agente.js` (`responderConFuentes`) |
| PDF (contrato, DDJJ, formulario de traspaso con QR) | `server/pdf.js` |
| Pantallas: portal del broker, bandeja y Ficha de Auditoría, Lista Negra, normativa, integraciones | `js/vistas/fichas.js`, `css/ventas.css` |
| Comisiones de brokers (Finanzas) | `js/vistas/comisiones.js` |
| Firma pública del afiliado (celular) | `firma.html`, `js/firma-afiliado.js`, `css/firma.css` |
| Servicio del panel (servidor o demostración) | `js/fichas-servicio.js` |
| Pruebas | `test/fichas.test.js`, `test/medios.test.js`, `test/rnas-pago.test.js` |

**Roles.**
- **Broker**: carga y sigue solo sus Fichas. No ve el pre-dictamen, las notas internas, la grabación de la auditoría, la evidencia de la firma ni la Lista Negra.
- **Auditoría**: audita por turno, envía a firma y firma con su clave. En el Estado 4 es Administración: pide la Clave Fiscal al broker, envía el QR de ARCA y aprueba.
- **Médico Auditor** (rol `medico`): da el dictamen de la DDJJ y la validación final con su hash.
- **Comercial**: ve el embudo, sin cargar Fichas.
- **Dirección** (`admin`): todo, más el reintento de webhooks.

---

## 1. Arquitectura de la base de datos

Hoy el servidor guarda todo en su base JSON (`SALUD_DATA_DIR/db.json`). Los archivos se guardan aparte, en `SALUD_DATA_DIR/fichas/archivos/`. Las colecciones de Ventas son **solo del servidor**: el endpoint genérico de datos no las escribe, y solo cambian por las rutas del middleware. Abajo está el esquema equivalente en **PostgreSQL** (con `pgvector`) para cuando la base pase a un motor relacional: las restricciones de la base repiten las reglas del middleware.

### 1.1 Modelo

```
planes 1───n fichas n───1 usuarios (broker)
                │ 1
   ┌────────────┼──────────────┬───────────────┬──────────────┐
   n            n              n               n              1
ficha_familiares ficha_documentos firmas_ficha  lista_negra   comisiones
                                (cadena 1→2→3) (permanente)   (1 por Ficha)
fichas 1───1 afiliados (al aprobar)    eventos 1───n eventos_entregas
normativa_documentos 1───n normativa_fragmentos (texto + embedding)
```

### 1.2 Tablas

```sql
CREATE TYPE modalidad    AS ENUM ('unico', 'hibrido', 'directo', 'pmo');   -- pmo: Celius y MyC
CREATE TYPE estado_ficha AS ENUM ('borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada',
  'auditoria_telefonica', 'firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'clave_fiscal',
  'por_aprobar', 'aprobada', 'rechazada', 'desistida');   -- auditoria_medica: heredado de datos viejos

CREATE TABLE fichas (
  id                        text PRIMARY KEY,                  -- fic_…
  numero                    text UNIQUE NOT NULL,              -- FI-000123
  modalidad                 modalidad NOT NULL,
  plan_id                   text NOT NULL REFERENCES planes(id),
  estado                    estado_ficha NOT NULL DEFAULT 'borrador',
  estado_antes_de_observar  estado_ficha,                      -- a dónde vuelve después de «observada»
  broker_id                 text NOT NULL REFERENCES usuarios(id),
  asignada_a                text REFERENCES usuarios(id),      -- auditora del turno con menos carga
  turno                     text CHECK (turno IN ('manana', 'tarde')),
  -- Titular
  titular_nombre text NOT NULL, titular_apellido text NOT NULL,
  titular_dni    text NOT NULL, titular_cuit char(11) NOT NULL,
  titular_nacimiento date, titular_edad smallint, titular_email text, titular_celular text,
  titular_domicilio text, titular_localidad text,
  -- Datos laborales (Único e Híbrido)
  cuit_empleador char(11), razon_social_empleador text, aporte_per_capita numeric(12,2), obra_social_actual text,
  ddjj          jsonb NOT NULL DEFAULT '{}',  -- { completada, personas: { titular: { patologias[], medicacion, internaciones }, fam1: … } }
  pre_dictamen  jsonb,                        -- interno: { semaforo, alertas[], requiereMedico, resumen }
  auditoria     jsonb,                        -- { resultado, observacion, checklist, dictamenMedico { resultado, notas, medico, en } }
  telefonica    jsonb,                        -- { medio, fecha, checklist{6}, resultado, grabacionId, grabacionSha256 }
  firma_afiliado jsonb,                       -- { tokenHash, vence, otp { hash, sal, vence, intentos }, documentos[], hashFicha, estado }
  traspaso      jsonb,                        -- { estado, qr, codigo, numeroTramite, fechaEfectiva, historial[] }
  triggers      jsonb,                        -- { eventoId, entregas[] } al aprobar
  afiliado_id   text REFERENCES afiliados(id),
  creado_en timestamptz NOT NULL DEFAULT now(), enviada_en timestamptz,
  aprobada_en timestamptz, cerrada_en timestamptz
);
CREATE INDEX fichas_bandeja ON fichas (estado, turno, asignada_a);
CREATE INDEX fichas_broker  ON fichas (broker_id, creado_en DESC);
CREATE INDEX fichas_cuit    ON fichas (titular_cuit);
CREATE INDEX fichas_dni     ON fichas (titular_dni);

CREATE TABLE ficha_familiares (
  ficha_id text REFERENCES fichas(id) ON DELETE CASCADE,
  id text, nombre text, apellido text, dni text NOT NULL, nacimiento date, edad smallint,
  vinculo text CHECK (vinculo IN ('Cónyuge', 'Concubino/a', 'Hijo/a', 'Hijo/a del cónyuge', 'Menor a cargo', 'Otro')),
  PRIMARY KEY (ficha_id, id)
);
CREATE INDEX ficha_familiares_dni ON ficha_familiares (dni);

CREATE TABLE ficha_documentos (
  id         text PRIMARY KEY,               -- fdo_…  (nombre del archivo en disco u objeto en S3)
  ficha_id   text NOT NULL REFERENCES fichas(id),
  tipo       text NOT NULL,                  -- dni, dni_familiar, partida, codem, sabana, cdil, cert_negativa, ddjj,
                                             -- consentimiento, grabacion_auditoria, contrato, ddjj_firmada,
                                             -- formulario_traspaso, comprobante_traspaso, evidencia_trazo, evidencia_selfie, otro
  nombre text, mime text, tamano bigint,
  sha256     char(64) NOT NULL,              -- se calcula mientras se recibe el archivo (streaming)
  interno    boolean NOT NULL DEFAULT false, -- grabación de la auditoría: el broker no la ve
  generado   boolean NOT NULL DEFAULT false, -- lo arma el sistema (contrato, DDJJ, traspaso, evidencia)
  eliminado  boolean NOT NULL DEFAULT false,
  lectura    jsonb,                          -- lo que leyó la IA (esquema por tipo)
  estado_lectura text CHECK (estado_lectura IN ('pendiente', 'leido', 'error', 'formato', 'sin_ia')),
  subido_por text, subido_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ficha_historial (
  id bigserial PRIMARY KEY, ficha_id text NOT NULL REFERENCES fichas(id),
  en timestamptz NOT NULL DEFAULT now(), por text, accion text, detalle text,
  interno boolean NOT NULL DEFAULT false     -- p. ej. los identificadores que fueron a la Lista Negra
);
```

**Lista Negra** (permanente):

```sql
CREATE TABLE lista_negra (
  id         text PRIMARY KEY,                       -- lng_…
  tipo       text NOT NULL CHECK (tipo IN ('cuit', 'dni')),
  valor      text NOT NULL,                          -- solo dígitos; DNI sin ceros a la izquierda
  de         text,                                   -- «Titular», «Titular (DNI del CUIT)», «Hijo/a: Juan Pérez»
  ficha_id   text NOT NULL REFERENCES fichas(id),
  motivo     text NOT NULL CHECK (length(motivo) >= 10),
  por_usuario text NOT NULL,
  en         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tipo, valor)
);
-- Nadie la modifica ni la borra: ni la aplicación ni un operador con el usuario de la app.
CREATE FUNCTION lista_negra_inmutable() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION 'La lista negra es permanente'; END $$;
CREATE TRIGGER lista_negra_sin_cambios BEFORE UPDATE OR DELETE ON lista_negra
  FOR EACH ROW EXECUTE FUNCTION lista_negra_inmutable();
REVOKE UPDATE, DELETE, TRUNCATE ON lista_negra FROM app_salud;
```

**Hashes de firmas** (cadena por Ficha):

```sql
CREATE TABLE firmas_ficha (
  id             text PRIMARY KEY,                    -- ffi_…
  ficha_id       text NOT NULL REFERENCES fichas(id),
  orden          smallint NOT NULL,                   -- 1, 2, 3
  etapa          text NOT NULL CHECK (etapa IN ('afiliado', 'auditora', 'medico')),
  hash_documento char(64) NOT NULL,                   -- SHA-256 del documento canónico de la Ficha
  hash_evidencia char(64) NOT NULL,                   -- SHA-256 de la evidencia (ceros si no hay)
  hash_anterior  char(64) NOT NULL,                   -- hash_eslabon del eslabón anterior (ceros en el primero)
  firmado_en     timestamptz NOT NULL,
  texto          text NOT NULL,                       -- exactamente lo que se firmó (ver 3.2)
  algoritmo      text NOT NULL DEFAULT 'Ed25519',
  valor          text NOT NULL,                       -- firma en base64
  publica_pem    text NOT NULL, huella text NOT NULL, -- clave pública con la que se verifica
  hash_eslabon   char(64) NOT NULL UNIQUE,            -- SHA-256(texto | valor): lo encadena el siguiente
  firmante       jsonb NOT NULL,                      -- { tipo, nombre, dni | usuario, matricula }
  evidencia      jsonb,                               -- solo el afiliado (ver 3.3)
  estado         text NOT NULL DEFAULT 'valida' CHECK (estado IN ('valida', 'anulada')),
  anulada_en timestamptz, anulada_por text
);
CREATE UNIQUE INDEX firmas_ficha_orden ON firmas_ficha (ficha_id, orden) WHERE estado = 'valida';
```

**Eventos** (*outbox*):

```sql
CREATE TABLE eventos (
  id text PRIMARY KEY, tipo text NOT NULL,           -- evt_…, 'ficha.aprobada'
  payload jsonb NOT NULL, creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE eventos_entregas (
  evento_id text REFERENCES eventos(id), destino text,   -- 'interno:padron' | 'https://…'
  orden smallint NOT NULL,
  estado text NOT NULL CHECK (estado IN ('pendiente', 'ok', 'error', 'fallido')),
  intentos int NOT NULL DEFAULT 0, proximo_intento timestamptz, ultimo_error text,
  resultado jsonb, entregado_en timestamptz,
  PRIMARY KEY (evento_id, destino)
);
CREATE INDEX eventos_entregas_pendientes ON eventos_entregas (estado, proximo_intento);
```

**Comisiones**:

```sql
CREATE TABLE comisiones (
  id text PRIMARY KEY,
  ficha_id text NOT NULL UNIQUE REFERENCES fichas(id),   -- UNIQUE: idempotencia del disparador contable
  broker_id text REFERENCES usuarios(id), modalidad modalidad, capitas smallint,
  base numeric(12,2), monto numeric(12,2), regla jsonb, periodo char(7),
  estado text NOT NULL CHECK (estado IN ('a_liquidar', 'liquidada', 'pagada')),
  gasto_id text REFERENCES gastos(id), creado_en timestamptz NOT NULL DEFAULT now()
);
```

**Normativa** (base vectorial):

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE normativa_documentos (
  id text PRIMARY KEY, titulo text NOT NULL, fuente text,
  tipo text CHECK (tipo IN ('ley', 'resolucion', 'manual')), activo boolean DEFAULT true,
  cargado_por text, creado_en timestamptz DEFAULT now()
);
CREATE TABLE normativa_fragmentos (
  id bigserial PRIMARY KEY, documento_id text REFERENCES normativa_documentos(id) ON DELETE CASCADE,
  n int NOT NULL, texto text NOT NULL,
  embedding vector(1024),                                                    -- voyage-3.5
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('spanish', texto)) STORED   -- parte léxica (BM25 aproximado)
);
CREATE INDEX ON normativa_fragmentos USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON normativa_fragmentos USING gin (tsv);
```

Al aprobar, el afiliado se crea con `modalidad`, `ficha_id`, `origen = 'ficha'`, `aporte_per_capita` y `cuit_empleador`. Así el padrón sabe de qué Ficha salió cada alta.

### 1.3 Estados del embudo

Los estados, su color y el recorrido de cada plan están en [modulo-comercial.md §2.2](modulo-comercial.md#22-máquina-de-estados-condicional). En resumen:
- **Estado 1**: Ingresada / Administración de Auditoría.
- **Estado 2**: auditoría telefónica y/o contrato con DDJJ, según el plan.
- **Estado 3**: Auditoría Médica, con el sello de la auditora y el del Médico Auditor o el override.
- **Estado 4**: Administración. En los planes con traspaso pide la Clave Fiscal al broker (`clave_fiscal`), envía el QR de ARCA y cierra.
- **Observada** (amarillo) y **Rechazada** (rojo, con lista negra). El estado `no_aprobada` de los datos viejos se lee como `rechazada`.

| | Único (Care) | Génesis Híbrido (Care) | Génesis Directo (Care) | PMO (Celius y MyC) |
|---|---|---|---|---|
| Financiación | Aportes (RENAS), sin bolsillo | Aportes + diferencia de bolsillo por edad | 100 % de bolsillo (RENEM) | Aportes (RENAS) |
| Auditoría telefónica | Sí | Sí | No | Sí |
| Contrato + DDJJ que firma el afiliado | **No** | Sí | Sí | Sí (Contrato PMO) |
| Sello de la auditora y del Médico Auditor (u override) | Sí | Sí | Sí | Sí |
| QR de ARCA en el Estado 4 | Sí | Sí | **No** | Sí |

---

## 2. Middleware: enrutamiento condicional y bloqueo por Lista Negra

Toda Ficha cambia **solo** por las rutas de `server/fichas.js`. Cada acción comprueba tres cosas:

1. **Rol**: broker, auditora o Médico Auditor.
2. **Pertenencia**: el broker solo ve sus Fichas. Una ajena responde 404, para no confirmar que existe.
3. **Estado** (`exigir`).

El próximo estado lo decide siempre `ventas.siguiente()`. No hay una ruta "cambiar estado".

### 2.1 Enrutamiento: una sola fuente de verdad

```js
// js/core/ventas.js
const etapasFirma = (f) => (modalidadDe(f).contrato ? ['afiliado', 'auditora', 'medico'] : ['auditora', 'medico']);

function siguiente(f) {
  const m = modalidadDe(f);            // { llamada, contrato, traspaso, aportes, bolsillo }
  const e = f.estado;
  const primeraFirma = () => ESTADO_FIRMA[etapasFirma(f)[0]];
  if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) return m.llamada ? 'auditoria_telefonica' : primeraFirma();
  if (e === 'auditoria_telefonica') return primeraFirma();
  if (e.startsWith('firma_')) {
    const etapas = etapasFirma(f);
    const i = etapas.indexOf(e.slice(6));
    if (i >= 0 && i < etapas.length - 1) return ESTADO_FIRMA[etapas[i + 1]];
    // Después de la última firma, ARCA sigue donde había quedado (si se volvió a firmar en el Estado 4)
    if (!m.traspaso) return 'por_aprobar';
    const arca = estadoArca(f);         // no_solicitada · solicitada · cargada · finalizada
    return arca === 'finalizada' ? 'por_aprobar' : arca === 'solicitada' ? 'clave_fiscal' : 'traspaso';
  }
  if (e === 'clave_fiscal') return 'traspaso';   // el broker cargó la Clave Fiscal o la autogestión
  if (e === 'traspaso') return 'por_aprobar';    // se envió el QR de ARCA
  if (e === 'por_aprobar') return 'aprobada';
  return null;
}
```

### 2.2 Guardas por ruta

```js
// server/fichas.js
const exigir = (f, estados, msg) => {
  if (!estados.includes(f.estado)) throw err(409, msg || `La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`);
};
```

| Ruta (`/api/fichas/:id/…`) | Quién | Estado exigido | Qué controla además |
|---|---|---|---|
| `POST /api/fichas` | broker, admin | — | Lista Negra, límite de 60 por hora. Adjunta los archivos en espera (`previos`) |
| `POST /api/fichas/previos?tipo=` | broker, admin | — | Las mismas reglas que un documento. Quedan a nombre de quien los subió, el DNI se lee enseguida y vencen a las 24 h |
| `PUT /:id` | el broker dueño | `borrador`, `observada` (solo las secciones que habilitó Auditoría al observar) | Lista Negra. En una observada, la unidad, el plan y el medio de pago no cambian y el titular no puede quedar sin nombre, DNI ni CUIL válidos. La obra social se elige del padrón RNAS: un código que no está responde 400. Del medio de pago se guarda solo la modalidad, nunca datos de tarjeta ni CBU. Con `seccion` (la que el broker estaba editando): si Auditoría ya no la tiene habilitada, no se guarda (409) y el broker ve el aviso. **Después de enviar no se edita** (409). Detalle en [Módulo Comercial §2.2](modulo-comercial.md#22-máquina-de-estados-condicional) |
| `POST /:id/previos` | el broker dueño | `borrador`, `observada` (solo lo habilitado) | Adjunta los archivos en espera y quita los marcados (solo en carga y nunca lo del legajo) |
| `POST /:id/documentos?tipo=` | broker dueño / Auditoría | broker: `borrador`, y en `observada` solo los documentos que habilitó Auditoría al observar. Auditoría: hasta `auditoria_telefonica`, y en `traspaso` o `clave_fiscal` solo la constancia. El DNI de los familiares (diferido, para la credencial) lo suma en cualquier etapa, también con la Ficha aprobada; no en una rechazada o desistida. El QR, en `traspaso` con la Clave Fiscal recibida | La videollamada del broker, **solo video** (se mira el contenedor). La grabación de la auditoría, audio o video. Hasta 600 MB los videos y audios; PDF o foto, hasta 25 MB. sha256 mientras llega |
| `POST /:id/enviar` | broker dueño | `borrador`, `observada` | `validarEnvio()`: datos, domicilio completo, CUIT (dígito verificador y que contenga el DNI), fecha de nacimiento de cada integrante, obra social del padrón RNAS (planes con traspaso), modalidad de pago (Génesis), DDJJ, documentación obligatoria y **Lista Negra**. Asigna el turno (mañana 7–14 h, tarde 14–21 h) y la auditora con menos carga |
| `POST /:id/tomar` | Auditoría | `enviada`, `en_auditoria` | — |
| `POST /:id/fase1` `{resultado, checklist}` | Auditoría | `enviada`, `en_auditoria` (y el heredado `auditoria_medica`) | `aprobar`: sin faltantes, todo el control tildado (`checklistIngreso`) y sin `LISTA_NEGRA`. Guarda quién aprobó los papeles y la huella de la Ficha. También `observar` |
| `POST /:id/telefonica` | Auditoría | `auditoria_telefonica` | Guion de 6 puntos con la grabación de la auditora, o la videollamada que aportó el broker (`origen: 'broker'`). Si no es conforme, pasa a `observada` |
| `POST /:id/enviar-firma` | Auditoría | `firma_afiliado` | Genera el contrato y la DDJJ en PDF y el enlace de un solo uso (72 h) por WhatsApp y email |
| `POST /:id/firmar` `{pin, dictamen}` | auditora / Médico Auditor | `firma_auditora` / `firma_medico` | Que sea su etapa, su clave y su PIN. El médico firma con el dictamen: solo `apto` o `apto_preexistencias`, porque las preexistencias no son motivo de rechazo (Ley 26.682, art. 10) |
| `POST /:id/override` `{motivoId, pin}` | Administrador Principal | `firma_medico` | Motivo de la lista cerrada; «caso simple» no, si la DDJJ declara preexistencias |
| `POST /:id/reiniciar-firmas` | Auditoría, Médico Auditor | estados de firma, `traspaso`, `clave_fiscal`, `por_aprobar` | Anula las firmas y vuelve a la primera etapa |
| `POST /:id/solicitar-clave` | Administración (Auditoría) | `traspaso`, en planes con traspaso | Que no se haya enviado el QR. Si había una clave, la destruye |
| `POST /:id/clave-fiscal` | el broker dueño | `clave_fiscal` | Que Administración la haya pedido. La clave (8 a 64 caracteres, letras y números) se cifra con AES-256-GCM, o se informa la autogestión |
| `POST /:id/traspaso` `{accion}` | Auditoría | `traspaso` | `generar` (formulario con QR), `presentado` (n.º de trámite), `aprobado`, `rechazado` (vuelve a `observada`) |
| `POST /:id/aprobar` | Auditoría | `por_aprobar` | Lista Negra, **cadena de firmas válida** y, si el plan tiene traspaso, el QR de ARCA enviado |
| `POST /:id/enlace-pago`, `/:id/adhesion-pago` | Auditoría | `aprobada` | Solo Génesis, con la modalidad elegida. Simulado: no hay pasarela de pago conectada; queda quién, cuándo y por qué canales saldría |
| `POST /:id/observar` `{motivoId, comentario, permisos}` | Auditoría, Médico Auditor | cualquiera abierto | Motivo del catálogo, sin texto libre. `permisos`: lo que el broker puede corregir (secciones de datos, el DNI del titular y documentos). Después de la aprobación médica, o si ya empezó la gestión de ARCA (también cuando la Ficha vuelve a firmarse), solo documentos |
| `POST /:id/permisos` `{permisos}` | Auditoría, Médico Auditor | `observada` | «Cambiar lo que puede corregir»: con las mismas reglas, y queda quién y cuándo |
| `GET /api/fichas/aporte-minimo` | quien ve Ventas (también el broker) | — | El monto vigente del aporte mínimo PMO. Al broker le llega solo el monto; al resto, también quién lo cambió, cuándo y el historial |
| `PUT /api/fichas/aporte-minimo` `{monto}` | Comercial y ventas, Dirección | — | Monto entre $ 1.000 y $ 10.000.000, escrito como se lee («17.000») y redondeado al peso. Queda quién y cuándo. El mismo monto no es un cambio: responde `sinCambios` y no se registra |
| `POST /:id/rechazar` (o `no-aprobar`) | Auditoría, Médico Auditor | cualquiera abierto | Motivo del catálogo y confirmación escrita `RECHAZAR`. El CUIT y los DNIs van a la Lista Negra |
| `POST /:id/desistir` | Auditoría | cualquiera abierto | — |
| `GET /:id/verificar` | staff | — | Verificación de la cadena |
| `POST /api/fichas/verificar` | broker (al escribir) | — | Responde solo `{ bloqueado, mensaje }`: no dice qué dato ni por qué |

Además:
- **Lo que recibe el broker** (`modelo.filtrar` y `fichaParaBroker`): sus Fichas, sin pre-dictamen, lecturas de la IA, historial interno, grabación de la auditoría ni evidencia de la firma. De las firmas recibe solo la etapa y la hora. La Lista Negra, la normativa y los eventos le llegan vacíos. Del aporte mínimo PMO, solo el monto. De una Ficha observada recibe qué le habilitaron y qué secciones ya cambió (`correccion`, sin quién ni cuándo), para que su formulario frene lo mismo que el servidor.
- **Bitácora**: cada descarga de un documento, cada intento con datos de la Lista Negra, cada rechazo y cada consulta de la Clave Fiscal quedan registrados con el usuario.

### 2.3 Lista Negra: qué se bloquea y dónde

**Identificadores de una Ficha**: el DNI del titular, su CUIT, el DNI que está adentro del CUIT (si es distinto, señal de un CUIT ajeno) y el DNI de cada familiar.

```js
function enListaNegra(db, idents) {
  const ln = L(db, 'listaNegra');
  const cuits = new Set(ln.filter((x) => x.tipo === 'cuit').map((x) => x.valor));
  // Un CUIT bloqueado bloquea también el DNI que contiene
  const dnis = new Set(ln.filter((x) => x.tipo === 'dni').map((x) => x.valor).concat([...cuits].map(dniDeCuit)));
  return idents.filter((i) => (i.tipo === 'cuit' ? cuits.has(i.valor) || dnis.has(dniDeCuit(i.valor)) : dnis.has(i.valor)));
}
```

**Dónde corta:**
- al **crear** la Ficha (403, con registro en la bitácora);
- al **guardar** el borrador;
- **en vivo** mientras el broker escribe (`/api/fichas/verificar`);
- al **enviar**;
- en el **Estado 1**: el pre-dictamen la marca `LISTA_NEGRA` en rojo e impide aprobar;
- en la **aprobación definitiva**, por si se agregó mientras tanto.

**Cómo entra:** con "No aprobada". `entradasListaNegra()` agrega el CUIT del titular, su DNI, el DNI del CUIT y el DNI de todos los familiares. Cada entrada lleva el motivo, quién la cargó, la Ficha de origen y `permanente: true`. No hay ninguna ruta para quitar ni editar entradas: el endpoint genérico no escribe esa colección, y en SQL lo impiden el trigger y el `REVOKE`.

El broker nunca ve la Lista Negra ni el motivo. Solo recibe "Alguno de estos datos no puede afiliarse. Consultá con Auditoría.", para no darle pistas a quien intenta un fraude.

---

## 3. Sistema de firmas: afiliado → auditora → Médico Auditor

### 3.1 Qué se firma: el documento canónico

`documentoFicha()` arma un objeto con todo lo que importa del alta:

- modalidad y plan;
- titular, familiares y datos laborales;
- cotización (precio, aportes, bolsillo, cápitas);
- DDJJ de cada persona;
- **sha256 de cada documento** de la carga (DNI, CODEM, sábana, consentimiento…);
- resultado del Estado 1, dictamen médico y resultado de la auditoría telefónica, con el sha256 de su grabación.

Se serializa en **JSON canónico** (claves ordenadas, sin espacios) y su SHA-256 es el `hash_documento`. Si cambia cualquier dato o documento, el hash cambia y **todas las firmas quedan inválidas**. No entran en el hash lo que genera el sistema (contrato, DDJJ en PDF, formulario de traspaso) ni la evidencia de la firma: si entraran, la firma se invalidaría a sí misma.

### 3.2 El eslabón

Cada firma firma este texto exacto:

```
SGS-FICHA-1|<fichaId>|<etapa>|<hash_documento>|<hash_evidencia>|<hash_anterior>|<firmadoEn ISO>
```

y su huella encadena con la siguiente:

```
hash_eslabon = SHA-256( texto | valor_de_la_firma )
```

- **El orden lo fija la modalidad**: `etapasFirma(f)`. Híbrido y Directo: afiliado → auditora → médico. Único (sin contrato): auditora → médico. `eslabon()` rechaza con 409 una firma fuera de turno.
- **Nadie puede sacar, reordenar ni reemplazar una firma**, porque cada eslabón incluye el `hash_eslabon` del anterior.
- **Bloqueo médico**: la Ficha no llega a `por_aprobar` sin el hash final del Médico Auditor, y `aprobar()` exige `verificarCadena().valida`.

```js
// js/core/ventas.js (resumido)
function eslabon(db, f, etapa, { firmadoEn = new Date().toISOString(), evidencia = null } = {}) {
  const previas = firmasDe(db, f.id);
  const etapas = etapasFirma(f);
  if (etapas[previas.length] !== etapa) throw Object.assign(new Error('Ahora corresponde la firma de …'), { status: 409 });
  const datos = { fichaId: f.id, etapa, hashDocumento: hashFicha(db, f), hashEvidencia: hashEvidencia(evidencia),
    hashAnterior: previas.length ? previas[previas.length - 1].hashEslabon : CERO, firmadoEn };
  return Object.assign(datos, { orden: previas.length + 1, texto: textoFirma(datos), evidencia });
}
```

### 3.3 Las tres firmas

**1. Afiliado** (Híbrido y Directo):

1. Auditoría toca **Enviar a firma**. El servidor genera el contrato de adhesión y la DDJJ en PDF, con el hash de la Ficha impreso, y un token aleatorio de 24 bytes. El token se guarda solo como hash y vence en 72 h.
2. El enlace `https://…/firma.html#<token>` sale por WhatsApp (plantilla `firma_ficha`) y por email. El token va después del `#`, así que no queda en los registros de ningún servidor.
3. En el celular, el afiliado abre los dos PDF. Recién entonces pide el **código** de 6 dígitos por SMS o email (vence en 10 min, máximo 5 intentos y 5 pedidos cada 15 min).
4. Dibuja la firma; se guarda el trazo con x, y, milisegundos y presión. Puede sumar una selfie y su ubicación, y acepta.
5. El servidor arma la **evidencia**: IP, User-Agent, dispositivo, ubicación, canal y destino del código, sha256 del trazo y de la selfie, cantidad de puntos y duración, sha256 de los PDF y hora del servidor. Calcula su hash y firma el eslabón con la **clave Ed25519 del sistema** (`sello-ed25519.pem`): es un sello de la evidencia, porque el afiliado no tiene clave propia.
6. Si la Ficha cambió desde el envío, la firma se rechaza. El enlace queda usado y la Ficha pasa a la firma de la auditora.

**2. Auditora.** Firma con su **clave personal Ed25519**. La primera vez que firma, el panel le pide crear un PIN de firma (ventana *Creá tu firma*), distinto de su contraseña; la clave queda cifrada con ese PIN y el servidor la abre solo con él. El firmante lleva su nombre y usuario.

**3. Médico Auditor.** Igual, con su clave y su matrícula. Es el **bloqueo médico**: hasta que firma, la Ficha no sigue.

### 3.4 Verificación, invalidación y QR

- `GET /api/fichas/:id/verificar` recalcula el hash actual. Por cada eslabón comprueba:
  - el orden;
  - el encadenamiento;
  - que el texto sea el que corresponde;
  - el hash de la evidencia;
  - que firme el documento actual;
  - la firma criptográfica.

  Responde `{ hashActual, eslabones[], completa, valida, faltan[] }`. El panel lo muestra eslabón por eslabón.
- Si alguien cambia un dato o un documento después de firmar, la verificación da `documento: false`. Auditoría usa **Reiniciar firmas**: anula las firmas (con fecha y responsable) y la Ficha vuelve a la primera etapa.
- El **formulario de traspaso** lleva un QR a `/api/verificar/ficha/FI-000123?c=<12 primeros del hash>`, una página pública que dice "Ficha válida" solo si el código coincide y la cadena completa verifica. Muestra las iniciales del titular, nunca los datos completos.

### 3.5 Valor legal

Es **firma electrónica** (Ley 25.506, art. 5), con evidencia fuerte: código al celular, trazo, IP, dispositivo, hora y sello del sistema. **No es firma digital** en el sentido del art. 2: esa exige un certificado de un certificador licenciado. Si la prepaga necesita firma digital (por ejemplo, para la auditora y el Médico Auditor), las claves personales pueden reemplazarse por certificados de un certificador licenciado sin cambiar la cadena: el `texto` firmado y la verificación son los mismos. Conviene que el área legal revise el texto del contrato y de la DDJJ antes de usarlos.

---

## 4. Webhooks de la aprobación: padrón, credenciales y comisiones

### 4.1 Flujo

```
POST /api/fichas/:id/aprobar
  └─ exigir('por_aprobar') · Lista Negra · verificarCadena().valida · QR de ARCA enviado (planes con traspaso)
  └─ estado = 'aprobada'
  └─ eventos.emitir('ficha.aprobada', payload, { internos: ['padron', 'credenciales', 'comisiones'] })
        ├─ interno:padron        → crea el afiliado (AF-0000xx) con su grupo familiar      ┐ en orden;
        ├─ interno:credenciales  → emite la credencial digital de todo el grupo             │ si uno falla,
        ├─ interno:comisiones    → crea la comisión del broker (a_liquidar)                 ┘ los siguientes esperan
        └─ https://… (SALUD_WEBHOOKS_URLS) → POST firmado, en segundo plano, con reintentos
```

El evento se **guarda antes** de entregarse (patrón *outbox*). Así ninguna aprobación queda sin sus disparadores, aunque se caiga un destino. Cada entrega guarda estado, intentos, último error y resultado. Las ve Dirección en *Ventas → Integraciones*, que también puede reintentarlas.

### 4.2 Manejadores internos (idempotentes)

```js
// server/fichas.js
const internos = {
  padron: (ev) => {
    const f = ficha(ev.payload.fichaId);
    if (f.afiliadoId && L('afiliados').some((a) => a.id === f.afiliadoId)) return { afiliadoId: f.afiliadoId, ya: true };
    const a = V.afiliadoDesde(o.db(), f, { nuevoId: o.uid, hoy: hoyAR() });   // titular + integrantes, modalidad, aportes, fichaId
    L('afiliados').push(a);
    f.afiliadoId = a.id;
    return { afiliadoId: a.id, numero: a.numero };
  },
  credenciales: (ev) => {
    const f = ficha(ev.payload.fichaId);
    if (!f.afiliadoId) throw new Error('Falta el alta en el padrón.');
    const r = o.credenciales.emitir({ usuario: 'sistema', nombre: 'Aprobación de Ficha' }, [f.afiliadoId]);  // ya emitida: no duplica
    return { emitidas: r.emitidas };
  },
  comisiones: (ev) => {                       // «contable» es el nombre anterior (eventos viejos)
    const f = ficha(ev.payload.fichaId);
    const ya = L('comisiones').find((c) => c.fichaId === f.id);
    if (ya) return { comisionId: ya.id, ya: true };
    const c = V.comisionDe(o.db(), f, { nuevoId: o.uid, hoy: hoyAR() });
    L('comisiones').push(c);
    f.comision = { id: c.id, monto: c.monto, estado: c.estado };
    return { comisionId: c.id, monto: c.monto };
  }
};
```

**Comisión por defecto**, que se puede cambiar en `config.ventas.comisiones`:

| Modalidad | Regla | Ejemplo |
|---|---|---|
| Plan Único | $ 18.000 por cápita | 3 cápitas → $ 54.000 |
| Génesis Híbrido | $ 8.000 por cápita + 80 % del bolsillo del primer mes | 2 cápitas, bolsillo $ 60.000 → $ 64.000 |
| Génesis Directo | 100 % del bolsillo del primer mes | bolsillo $ 120.000 → $ 120.000 |

Finanzas las liquida en *Finanzas → Comisiones de brokers*: crea una factura en *Facturas de gastos* por broker (categoría "Comisiones de venta") y se paga como cualquier gasto. Nadie crea ni borra una comisión a mano, ni le cambia el monto: el servidor solo acepta liquidarla, de a un paso (de `a_liquidar` a `liquidada`, con su factura, y de `liquidada` a `pagada`).

### 4.3 Webhook externo: esquema

```
POST <cada URL de SALUD_WEBHOOKS_URLS>
Content-Type: application/json
X-Care-Evento: ficha.aprobada
X-Care-Id: evt_mx6…                         ← clave de idempotencia
X-Care-Firma: t=1764710927,v1=5f2c…(hex)    ← HMAC-SHA256(SALUD_WEBHOOKS_SECRETO, "<t>.<cuerpo crudo>")
```

```json
{
  "id": "evt_mx6nr79c188f0c3e",
  "tipo": "ficha.aprobada",
  "creadoEn": "2026-12-02T14:05:12.031Z",
  "datos": {
    "fichaId": "fic_mx6n…",
    "numero": "FI-000123",
    "modalidad": "hibrido",
    "planId": "pln_genesis_h",
    "titular": { "nombre": "Laura", "apellido": "Fernández", "dni": "30111222", "cuit": "27301112224" },
    "capitas": 2,
    "broker": { "id": "usr_…", "nombre": "Broker Uno", "usuario": "bro1" },
    "hashFicha": "5592f31a88caf4b52a8d65ab42dc59c622547dc8858c53d89c86c0efe289e901",
    "aprobadaEn": "2026-12-02T14:05:12.020Z"
  }
}
```

- **Datos personales**: el cuerpo lleva el nombre, el DNI y el CUIT del titular, nunca datos de salud. Usá solo URLs `https` de sistemas propios o de encargados de tratamiento con contrato (Ley 25.326).
- **Éxito**: cualquier 2xx. Si no, se reintenta a **1 min, 5 min, 30 min, 2 h y 12 h**; después queda `fallido` y se puede reintentar a mano. El timeout es de 10 s por intento.
- **Sin `SALUD_WEBHOOKS_SECRETO`** no se envía nada sin firmar: la entrega queda en error con ese motivo.

### 4.4 Cómo verificarlo del lado del receptor

```js
// Node.js · Express con el cuerpo crudo
const crypto = require('crypto');
const SECRETO = process.env.CARE_WEBHOOKS_SECRETO;      // el mismo valor que SALUD_WEBHOOKS_SECRETO
const vistos = new Set();                               // en producción: tabla con UNIQUE(evento_id)

app.post('/care', express.raw({ type: 'application/json' }), (req, res) => {
  const cuerpo = req.body.toString('utf8');
  const [, t, v1] = String(req.get('X-Care-Firma') || '').match(/^t=(\d+),v1=([a-f0-9]{64})$/) || [];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return res.sendStatus(400);   // anti-replay: 5 min
  const esperado = crypto.createHmac('sha256', SECRETO).update(`${t}.${cuerpo}`).digest();
  if (!crypto.timingSafeEqual(esperado, Buffer.from(v1, 'hex'))) return res.sendStatus(401);
  const id = req.get('X-Care-Id');
  if (vistos.has(id)) return res.sendStatus(200);       // ya procesado: respondé 2xx igual
  vistos.add(id);
  const ev = JSON.parse(cuerpo);
  // … encolá el trabajo (alta en otro sistema, facturación, CRM) y respondé rápido
  res.sendStatus(200);
});
```

```python
# Python
import hmac, hashlib, time
def verificar_care(cuerpo: bytes, firma: str, secreto: str, tolerancia=300) -> bool:
    partes = dict(p.split("=", 1) for p in firma.split(","))
    t = int(partes.get("t", 0))
    if abs(time.time() - t) > tolerancia:
        return False
    esperado = hmac.new(secreto.encode(), f"{t}.".encode() + cuerpo, hashlib.sha256).hexdigest()
    return hmac.compare_digest(esperado, partes.get("v1", ""))
```

---

## 5. IA: pre-dictamen con Vision y consulta normativa (RAG)

### 5.1 Pre-dictamen

Cada documento con lectura (DNI, CODEM, sábana, CDIL, certificación negativa y DDJJ) entra en una cola. Claude lo lee (PDF o foto) con **salida estructurada**, con un esquema JSON por tipo (`ESQUEMAS` en `server/fichas.js`). Después `preDictamen()` cruza lo leído con lo declarado:

| Código | Nivel | Qué detecta |
|---|---|---|
| `LISTA_NEGRA` | crítica | Algún identificador está en la Lista Negra |
| `CUIT_INVALIDO`, `CUIT_DNI` | crítica | Dígito verificador; el CUIT no contiene el DNI declarado |
| `DNI_TITULAR` | crítica | El DNI del documento no es el declarado |
| `CODEM_CUIL` | crítica | El CUIL del CODEM no es el del titular |
| `DDJJ_DIFERENCIA` | crítica | La DDJJ firmada menciona patologías no declaradas en la Ficha |
| `APORTES` | alerta | **"La sábana no coincide con los aportes declarados"**: promedio de los últimos 3 meses (aporte + contribución) por cápita, con un margen de ±15 % |
| `SABANA_HUECOS`, `SABANA_EMPLEADOR` | alerta | 2 o más meses sin aportes en los últimos 6; empleador distinto |
| `EMPLEADOR`, `OBRA_SOCIAL`, `GRUPO` | alerta | El CODEM no coincide en empleador u obra social (por código RNAS si el CODEM lo trae; si no, por nombre), o un familiar no figura |
| `NEGATIVA` | alerta | La certificación negativa dice "sin relación laboral" y la modalidad requiere aportes |
| `DUPLICADA`, `YA_AFILIADO` | alerta | Otra Ficha abierta con los mismos datos; ya es afiliado activo |
| `NOMBRE_TITULAR`, `NACIMIENTO`, `EDAD`, `DDJJ_SIN_FIRMA`, `DOC_FALTANTE` | alerta | Diferencias menores y faltantes |
| `MEDICO` | info | Declara patologías: se etiqueta para el **Médico Auditor** |

**Semáforo**: rojo si hay una crítica, amarillo si hay alertas, verde si no hay nada. El pre-dictamen es **interno**: el broker no lo ve. **No decide**: la auditora resuelve con la evidencia a la vista.

### 5.2 Consulta normativa (RAG)

- **Base**: leyes, resoluciones de la SSS y manuales de la prepaga, en *Ventas → Consulta normativa*. Auditoría y Dirección cargan texto. Arranca con 7 documentos **orientativos**: Ley 26.682, PMO, opción de cambio, Ley 25.326, Ley 25.506, y los manuales de auditoría y del broker. Reemplazalos por los textos oficiales vigentes.
- **Recuperación**: BM25 en español (sin tildes, sin palabras vacías y con raíces). Si hay `VOYAGE_API_KEY`, se combina con búsqueda vectorial usando embeddings `voyage-3.5` (coseno, vectores en `data/normativa/vectores.json`; en SQL, `pgvector`).
- **Respuesta**: Claude recibe los fragmentos como bloques `search_result` con **citas habilitadas** y responde citando cada afirmación con `[n]`. Si los fragmentos no alcanzan, lo dice. Sin clave de Claude, el panel muestra los fragmentos más relevantes.

---

## 6. Pruebas y demostración

- `npm test` (`test/fichas.test.js`) cubre:
  - cotización por modalidad y franja de edad;
  - enrutamiento de las tres modalidades;
  - Lista Negra (incluido el DNI dentro de un CUIT bloqueado);
  - pre-dictamen con la alerta de aportes;
  - cadena de firmas y sus manipulaciones (evidencia alterada, eslabón quitado, documento cambiado);
  - el circuito completo en el servidor: Híbrido de punta a punta con firma del afiliado (código, trazo, enlace de un solo uso), firmas con PIN, traspaso con QR verificable, aprobación con webhook firmado e idempotente, "No aprobada" con Lista Negra que bloquea Fichas futuras, y Directo sin llamada ni traspaso.
- La página de firma se probó en un celular emulado contra el servidor real: PDFs, código, trazo táctil, constancia, enlace usado y cadena verificada en el panel.
- **Demostración**: usuarios `broker` (portal del broker) y `auditoria` (bandeja de la mañana). 16 Fichas cubren todos los estados: aprobadas con sus disparadores, una "No aprobada" con su Lista Negra, observadas, en firma y en traspaso.

## 7. Puesta en marcha

| Variable | Para qué |
|---|---|
| `SALUD_URL_PUBLICA` | URL pública del sistema para los enlaces de firma y el QR (si falta, se usa el host del pedido) |
| `SALUD_WEBHOOKS_URLS` | URLs que reciben `ficha.aprobada`, separadas por coma |
| `SALUD_WEBHOOKS_SECRETO` | Secreto del HMAC de los webhooks (obligatorio si hay URLs) |
| `VOYAGE_API_KEY`, `SALUD_EMBEDDINGS_MODELO` | Embeddings para la búsqueda vectorial (opcional; por defecto `voyage-3.5`) |
| WhatsApp (`SALUD_WHATSAPP_TOKEN`, `SALUD_WHATSAPP_PHONE_ID` o Twilio), SMTP y SMS | Los mismos de credenciales y verificación en 2 pasos. La plantilla **`firma_ficha`** (parámetros: nombre y enlace) tiene que estar **aprobada en Meta** antes de usarla |

Archivos: `data/fichas/archivos/` (documentos, hasta 600 MB por audio o video) y `data/fichas/sello-ed25519.pem` (clave del sello). Hacé backup de los dos: sin el sello, las firmas existentes se siguen verificando (la clave pública está en cada eslabón), pero las nuevas salen con otra clave.
