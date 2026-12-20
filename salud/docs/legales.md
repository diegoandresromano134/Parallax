# Legales: expedientes, buzón de notificaciones y bloqueo del afiliado

El módulo de Legales lleva los **expedientes** y el **buzón de notificaciones**.

- **Expedientes:**
  - amparos de salud y medidas cautelares;
  - juicios laborales, causas penales y demandas civiles (mala praxis);
  - reclamos ante la Superintendencia de Servicios de Salud y defensa del consumidor;
  - mediaciones e intimaciones.
- **Buzón de notificaciones:** emails, cartas documento, cédulas y oficios.

Cuando algo involucra a un afiliado, el sistema hace tres cosas solo:

- **Marca el legajo.** El afiliado queda con **alerta** si hay un caso abierto, o con **bloqueo** si hay una medida cautelar vigente.
- **Avisa en todos los canales.** La alerta se ve en el legajo, las credenciales, la App y el asistente telefónico.
- **Deriva los trámites.** Lo que el afiliado pida por la App o el teléfono va al equipo de Legales.

| Pieza | Archivo |
|---|---|
| Catálogos, detección en el texto, estado legal del afiliado, plazos, alertas | `js/core/juridico.js` |
| Webhook del buzón (correo entrante) | `server/juridico.js` |
| Bloqueos en el servidor (bajas, suspensiones, cambio de plan) | `server/server.js` (`applyOp`) |
| Pantallas: expedientes, buzón, plazos, detalle | `js/vistas/expedientes.js`, `css/legales.css` |
| Aviso en el legajo, credenciales, App; expedientes en prestador y empleado | `SALUD.juridicoUI` en `js/vistas/expedientes.js` |
| Pruebas | `test/juridico.test.js` |

## 1. Estructura relacional

```mermaid
erDiagram
  AFILIADOS ||--o{ AFILIADO_INTEGRANTES : "grupo familiar"
  AFILIADOS ||--o{ EXPEDIENTE_PARTES : "es parte"
  AFILIADO_INTEGRANTES ||--o{ EXPEDIENTE_PARTES : "beneficiario"
  PRESTADORES ||--o{ EXPEDIENTE_PARTES : "es parte"
  PRESTADORES ||--o{ CONTRATOS_PREST : "convenio"
  PERSONAL ||--o{ EXPEDIENTE_PARTES : "juicio laboral"
  EXPEDIENTES ||--o{ EXPEDIENTE_PARTES : ""
  EXPEDIENTES ||--o{ EXPEDIENTE_PLAZOS : ""
  EXPEDIENTES ||--o{ EXPEDIENTE_ACTUACIONES : ""
  EXPEDIENTES ||--o| MEDIDAS : "cautelar"
  EXPEDIENTES ||--o{ NOTIFICACIONES_LEGALES : "vinculadas"
  AFILIADOS ||--o{ NOTIFICACIONES_LEGALES : "detectado"
  PRESTADORES ||--o{ NOTIFICACIONES_LEGALES : "detectado"
  PERSONAL ||--o{ NOTIFICACIONES_LEGALES : "detectado"
  NOTIFICACIONES_LEGALES ||--o{ DOCUMENTOS : "adjuntos"
  EXPEDIENTES ||--o{ DOCUMENTOS : "escritos"
  LLAMADAS ||--o| NOTIFICACIONES_LEGALES : "derivación"
  AUTORIZACIONES ||--o| NOTIFICACIONES_LEGALES : "trámite derivado"
```

```sql
-- Expediente: un caso judicial o administrativo
CREATE TABLE expedientes (
  id text PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('amparo','cautelar','laboral','penal','civil','sss','consumidor','mediacion','intimacion','otro')),
  caratula text NOT NULL,
  numero text,                         -- N.º de expediente del juzgado u organismo
  fuero text, juzgado text,
  estado text NOT NULL CHECK (estado IN ('Iniciado','En trámite','Con medida cautelar','Con sentencia','Apelado','Cerrado')),
  fecha_inicio date NOT NULL,
  objeto text,
  responsable text,                    -- abogado/a del equipo
  monto_reclamado numeric(16,2) DEFAULT 0,
  prevision text CHECK (prevision IN ('Probable','Posible','Remota')),
  creado_en timestamptz NOT NULL DEFAULT now()
);

-- Partes: vincula el expediente con el Legajo del Afiliado, el Módulo de Convenios (prestadores) y RR. HH.
CREATE TABLE expediente_partes (
  expediente_id text REFERENCES expedientes(id) ON DELETE CASCADE,
  rol text NOT NULL CHECK (rol IN ('actor','demandado','damnificado','tercero','contraparte')),
  afiliado_id text REFERENCES afiliados(id),
  miembro_id text REFERENCES afiliado_integrantes(id),   -- p. ej., el hijo por el que se presenta el amparo
  prestador_id text REFERENCES prestadores(id),           -- convenio del prestador (mala praxis, deuda, etc.)
  personal_id text REFERENCES personal(id),               -- juicio laboral
  nombre_externo text,                                    -- contraparte que no está en el sistema
  abogado text,
  CHECK (num_nonnulls(afiliado_id, prestador_id, personal_id, nombre_externo) >= 1)
);
CREATE INDEX ON expediente_partes (afiliado_id) WHERE afiliado_id IS NOT NULL;
CREATE INDEX ON expediente_partes (prestador_id) WHERE prestador_id IS NOT NULL;

-- Medida sobre el afiliado: «bloqueo» (cautelar: sin baja, suspensión ni cambio de plan) o «alerta»
CREATE TABLE medidas (
  expediente_id text PRIMARY KEY REFERENCES expedientes(id) ON DELETE CASCADE,
  efecto text NOT NULL CHECK (efecto IN ('bloqueo','alerta','ninguna')),
  detalle text,                        -- qué ordena: «cobertura del 100 % de las terapias…»
  desde date NOT NULL, hasta date      -- NULL = hasta nueva orden
);

CREATE TABLE expediente_plazos (id text PRIMARY KEY, expediente_id text REFERENCES expedientes(id) ON DELETE CASCADE, vence date NOT NULL, descripcion text NOT NULL, cumplido boolean NOT NULL DEFAULT false);
CREATE TABLE expediente_actuaciones (id bigserial PRIMARY KEY, expediente_id text REFERENCES expedientes(id) ON DELETE CASCADE, fecha date NOT NULL, tipo text, detalle text, usuario text);

-- Buzón: emails, cartas documento, cédulas, oficios, derivaciones del teléfono y de la App
CREATE TABLE notificaciones_legales (
  id text PRIMARY KEY,
  origen text NOT NULL CHECK (origen IN ('email','carta_documento','cedula','oficio','mesa_entradas','telefono','app')),
  recibida_en timestamptz NOT NULL, remitente text, asunto text, texto text, numero text,
  message_id text UNIQUE,              -- evita duplicados del webhook
  tipo text NOT NULL, prioridad text NOT NULL,
  afiliado_id text REFERENCES afiliados(id), miembro_id text, prestador_id text REFERENCES prestadores(id), personal_id text REFERENCES personal(id),
  coincidencias jsonb,                 -- por qué se identificó: [{por:'dni', valor:'…'}]
  plazo_respuesta date,
  estado text NOT NULL CHECK (estado IN ('nueva','en_curso','vinculada','archivada')),
  asignado_a text, expediente_id text REFERENCES expedientes(id)
);
```

### Estado legal del afiliado

Se calcula, no se guarda: así nunca queda desactualizado.

```sql
CREATE VIEW estado_legal_afiliado AS
SELECT a.id AS afiliado_id,
  CASE
    WHEN EXISTS (SELECT 1 FROM expediente_partes p JOIN expedientes e ON e.id = p.expediente_id JOIN medidas m ON m.expediente_id = e.id
                 WHERE p.afiliado_id = a.id AND e.estado <> 'Cerrado' AND m.efecto = 'bloqueo'
                   AND m.desde <= current_date AND (m.hasta IS NULL OR m.hasta >= current_date)) THEN 'bloqueo'
    WHEN EXISTS (SELECT 1 FROM expediente_partes p JOIN expedientes e ON e.id = p.expediente_id WHERE p.afiliado_id = a.id AND e.estado <> 'Cerrado')
      OR EXISTS (SELECT 1 FROM notificaciones_legales n WHERE n.afiliado_id = a.id AND n.estado IN ('nueva','en_curso')) THEN 'alerta'
    ELSE 'ninguno'
  END AS nivel
FROM afiliados a;

-- El bloqueo también en la base: con una cautelar vigente no se suspende, no se da de baja ni se cambia el plan
CREATE FUNCTION impedir_cambios_con_cautelar() RETURNS trigger AS $$
BEGIN
  IF (SELECT nivel FROM estado_legal_afiliado WHERE afiliado_id = NEW.id) = 'bloqueo'
     AND current_setting('app.rol', true) IS DISTINCT FROM 'legal'
     AND (NEW.estado IN ('suspendido','baja') AND NEW.estado <> OLD.estado OR NEW.plan_id <> OLD.plan_id) THEN
    RAISE EXCEPTION 'Medida cautelar vigente: no se puede suspender, dar de baja ni cambiar el plan del afiliado';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER afiliados_cautelar BEFORE UPDATE ON afiliados FOR EACH ROW EXECUTE FUNCTION impedir_cambios_con_cautelar();
```

En el sistema actual (base JSON), esto mismo lo hacen:

- `juridico.estadoAfiliado()`, que calcula el nivel;
- `juridico.cambioBloqueado()`, que el servidor ejecuta en cada operación sobre `afiliados` y que solo deja pasar a los roles con el módulo `legal`.

## 2. Lógica de negocio

### Detección automática (`nuevaNotificacion`)

Cada notificación pasa por la misma detección: el webhook del correo, la carga manual de una carta documento, la derivación del teléfono y el trámite desde la App.

| Qué | Cómo |
|---|---|
| **Tipo** | Palabras clave, en orden: cautelar → amparo / Ley 16.986 → laboral (despido, LCT) → penal (fiscalía, estafa) → civil (mala praxis) → SSS → consumidor (Ley 24.240) → mediación → intimación |
| **Afiliado** | N.º de afiliado (`AF-…`), DNI del titular o de **un integrante del grupo** (identifica al miembro), o el nombre completo si coincide con una sola persona |
| **Prestador** | CUIT o nombre (vínculo con el **Módulo de Convenios**) |
| **Empleado** | DNI, CUIL o nombre (juicio laboral: vínculo con el **legajo de RR. HH.**) |
| **Plazo** | «dentro del plazo de 5 días», «48 horas», «diez días» → fecha de respuesta |
| **Prioridad** | Alta en amparos, cautelares, laborales, penales y SSS |

### Qué pasa en cada caso

```
Notificación (email · CD · cédula · oficio · teléfono · App)
   │ detecta tipo, partes y plazo
   ▼
¿involucra a un afiliado? ── no ──▶ buzón de Legales (con el prestador o el empleado vinculado)
   │ sí
   ▼
ALERTA en el afiliado ─▶ legajo (banner) · credenciales · App («Tu caso está siendo atendido por Legales»)
   │                     · asistente telefónico (situación legal: deriva los trámites a Legales)
   ▼
Legales abre el expediente desde la notificación (tipo, partes y plazo precargados)
   │ amparo o cautelar ─▶ medida «bloqueo»
   ▼
BLOQUEO ─▶ el servidor rechaza baja, suspensión y cambio de plan (salvo Legales y Dirección)
        ─▶ los trámites de la App y del teléfono se derivan a Legales con un ticket en el buzón
   │ al cerrar el expediente o vencer la medida
   ▼
vuelve a «alerta» o a «ninguno» (se recalcula, no hay que acordarse de destrabar)
```

### Privacidad: necesidad de saber

- **Qué ve cada área.** Solo Legales y Dirección ven los expedientes y el buzón. Comercial, Prestaciones, la App y el asistente telefónico reciben **solo el nivel** y un motivo sin detalles: «Medida cautelar judicial vigente» o «Caso en curso en el área de Legales». Ningún objeto del amparo ni diagnóstico.
- **Campo calculado.** El servidor agrega `estadoLegal` a cada afiliado al mandar los datos a esas áreas y nunca lo guarda: si llega en una escritura, lo descarta.

## 3. Integración con los demás módulos

| Módulo | Qué ve |
|---|---|
| **Legajo del afiliado** (Comercial) | Banner de alerta o bloqueo. Con bloqueo, los botones de baja y el cambio de plan se rechazan (también en el servidor) |
| **Credenciales** | El mismo banner en la ficha |
| **App del afiliado** | «Tu caso está siendo atendido por el área de Legales». Sus pedidos de autorización llevan `area: Legales` y generan un ticket en el buzón |
| **Asistente telefónico** | La situación legal va en las variables del prompt. Los reclamos y trámites se derivan a Legales con un ticket (`origen: telefono`) |
| **Prestadores (Módulo de Convenios)** | La pestaña Legales del prestador lista sus expedientes (mala praxis, deudas, intimaciones) junto a las cartas documento propias del convenio |
| **Legajo del empleado** (RR. HH.) | La pestaña Legales lista los juicios laborales. El rol Legales la ve en solo lectura |
| **Inicio** | Alertas: buzón con notificaciones nuevas y plazos que vencen en 5 días o menos |

## 4. Buzón por correo (webhook)

`POST /api/legales/buzon`. Sirve con el *inbound* de Postmark (JSON) o con cualquier reenvío que mande `{ de, asunto, texto, html, adjuntos: [{ nombre, tipo, contenido (base64) }] }`.

| Tema | Cómo funciona |
|---|---|
| **Autenticación** | `SALUD_LEGALES_BUZON_SECRETO`: Bearer, usuario y clave en la URL (Basic) o `?clave=` |
| **Duplicados** | Se descartan por `MessageID` |
| **Origen** | Se deduce del asunto: carta documento, cédula u oficio |
| **Adjuntos** | Se guardan como documentos del sistema, con su huella SHA-256 |
| **Límite** | 600 mensajes por hora |

## 5. Pantallas

**Legales → Expedientes y buzón:**

- **Indicadores:** buzón sin tomar, expedientes abiertos, afiliados con cautelar, plazos en 7 días y contingencia probable.
- **Expedientes:** búsqueda por carátula, número, juzgado, afiliado, empleado o prestador.
- **Buzón:**
  - cada notificación con lo detectado, por qué se identificó y el plazo;
  - acciones: «Tomarla», «Corregir datos», «Abrir expediente» (con todo precargado; la fecha de inicio es el día, en hora local, en que llegó la notificación), «Vincular a uno existente» y «Archivar»;
  - carga manual de cartas documento, que pasan por la misma detección.
- **Plazos:** vencimientos procesales de expedientes y notificaciones, lo vencido primero.
- **Detalle del expediente:** partes con enlaces al legajo, las credenciales, el convenio o el legajo del empleado; medida vigente; plazos tildables; actuaciones; notificaciones vinculadas y escritos.

El rol **Legales** escribe expedientes y el buzón, y ve afiliados, prestadores y legajos (sin datos de salud del personal) en solo lectura.
