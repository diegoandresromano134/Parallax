# Módulo Prestacional · Convenios con prestadores

Documento técnico del módulo de **Convenios** (dentro del **Módulo Prestacional**) del Sistema de Gestión en Salud: estructura de datos, flujo de carga con IA, componentes del frontend, endpoints y su conexión con la **Liquidación de facturas** y con **Administración contable**.

Todo lo que se describe acá está implementado y probado en esta carpeta.

## 1. Qué resuelve

| Requerimiento | Dónde está |
|---|---|
| Alta de prestadores con **tipo editable** (Sanatorio, Clínica, Hospital, Red de Farmacia, Red de Odontología, Médico Particular y los que se agreguen) | Prestadores › Nuevo prestador (`SALUD.forms.prestador`), catálogo `catalogos/tiposPrestador` |
| **Especialidad obligatoria** si es Médico Particular | El campo aparece y pasa a ser obligatorio solo con ese tipo; la especialidad también es un menú editable |
| Legajo con dirección, habilitaciones y números | Pestañas **Datos** y **Habilitaciones** |
| **Habilitaciones leídas con IA** que autocompletan el legajo | Se sube el archivo o la foto → se registra la habilitación y se completan CUIT, domicilio, localidad, provincia y código postal si estaban vacíos; si difieren, queda marcada «Revisar» |
| Contratos firmados | Pestaña **Contratos** (también leídos con IA: vigencia, renovación, preaviso, plazos de pago y de presentación, actualización, tope) y adendas |
| **Planillas de valores con IA → tabla estructurada** | Pestaña **Valores**: Excel, CSV, PDF o foto |
| **Histórico, vigente y comparativo automático ítem por ítem** | Cada planilla crea una **versión** pendiente; al aprobarla la anterior cierra su vigencia y queda en el histórico. Comparativo con el **porcentaje exacto** de cada ítem, nuevos y eliminados, promedio, mediana, ponderado por consumo e impacto mensual estimado; informe imprimible y CSV |
| Legales con el prestador | Pestaña **Legales**: cartas documento, telegramas y notificaciones formales como conversación, con estado, plazos y copia escaneada |
| **Auditorías de terreno y compartidas** vinculadas al prestador | Pantalla **Auditorías** y pestaña del legajo; débitos por auditoría y acta firmada |
| **Liquidación** basada en el valor vigente aprobado | Pantalla **Liquidación de facturas** (ambulatorio e internación) |

## 2. Estructura de la base de datos

### 2.1 Implementación actual (colecciones)

El sistema guarda la base en un archivo JSON con escritura atómica y respaldo diario (`server/server.js`). Cada colección es un arreglo de registros con `id`. El módulo prestacional agrega estas colecciones (definidas en `js/core/modelo.js`, módulo `prestacional`):

| Colección | Qué guarda | Campos principales |
|---|---|---|
| `prestadores` | Legajo del prestador | `codigo`, `tipo`, `especialidad`, `matricula`, `razonSocial`, `nombreFantasia`, `cuit`, `condicionIva`, `iibb`, `estado` (Activo, En alta, Suspendido, Baja), `complejidad`, `camas`, `zona` (CABA, Zona Sur, Zona Oeste, Zona Norte o Interior), `unidades` (empresas que atiende: care, celius, myc), domicilio (`domicilio`, `localidad`, `partido`, `provincia`, `cp`), `contacto` {teléfono, email, web, emailFacturacion, responsable}, `banco`, `cbu`, `planes` (cartilla), `proveedorId` (vínculo con Administración) |
| `catalogos` | Menús editables | `id` (`tiposPrestador`, `especialidades`), `agregados[]`, `quitados[]` |
| `habilitaciones` | Habilitaciones, matrículas, pólizas | `prestadorId`, `tipo`, `organismo`, `numero`, `expediente`, `fechaOtorgamiento`, `vencimiento`, `domicilio`, `alcance`, `documentoId`, `origen` (ia, manual), `revisar`, `observaciones` |
| `contratosPrest` | Contratos | `prestadorId`, `unidad` (empresa del convenio; vacío: todas las del prestador), `numero`, `estado`, `modalidad`, `objeto`, `vigenciaDesde`, `vigenciaHasta`, `renovacionAutomatica`, `preavisoDias`, `plazoPagoDias`, `plazoPresentacionDias`, `topeMensual`, `actualizacion`, `documentoId`, `adendas[]` |
| `listasValores` | **Versiones** de valores | `prestadorId`, `unidad` (vacío: la lista general del prestador, la que usan la liquidación, el Buscador por zona y el legajo; con empresa: la lista propia que negoció esa empresa, que lee solo el [Comparador entre empresas](comparador-empresas.md)), `grupo` (p. ej. «Módulos de internación»), `version`, `estado` (pendiente, aprobada, rechazada), `vigenciaDesde`, `vigenciaHasta`, `items[]` {`codigo`, `descripcion`, `valor`, `ambito`, `tipo`, `requiereAutorizacion`}, `comparativo` (resumen contra la versión anterior), `documentoId` (planilla original), `origen`, `conIA`, `confianza`, `aprobadaPor`, `aprobadaEn` |
| `legalesPrest` | Comunicaciones formales | `prestadorId`, `fecha`, `sentido` (enviado, recibido), `medio`, `numero`, `asunto`, `estado`, `plazo`, `respondeA`, `resumen`, `archivoId` |
| `auditorias` | Auditorías | `tipo` (Terreno, Compartida), `prestadorId`, `fecha`, `periodo` (mes de facturación), `ambito`, `afiliado`, `internacion` {ingreso, egreso, diagnóstico, días facturados y reconocidos}, `auditor`, `auditorPrestador`, `resultado`, `hallazgos`, `debitos[]` {código, concepto, importe, motivo}, `actaId`, `liquidacionId` |
| `liquidaciones` | Facturas de prestadores | `prestadorId`, `periodo`, `tipo` (Ambulatorio, Internación), `estado` (Borrador, En revisión, Aprobada, Pagada), `factura` {tipo, punto de venta, número, fecha, importe}, `lineas[]` {fecha, afiliado, código, descripción, cantidad, importe, autorización, débito manual y motivo}, `documentoId`, `valorizacion` (congelada al aprobar), `gastoId` |
| `consumosPrest` | Consumo por zona (lo escribe el servidor al aprobar cada liquidación) | `periodo`, `prestadorId`, `practica` (radiografías, laboratorios…), `cantidad`, `importe` (pagado neto de débitos), `porUnidad` {care, celius, myc}, `liquidacionId` |
| `internaciones` | Internaciones y cirugías (solo el servidor) | Ver [prestacional-sectores.md](prestacional-sectores.md) |
| `documentos` (general) | Archivos | `entidad: 'prestador'`, `entidadId`, `categoria` (Contrato, Adenda, Habilitación, Planilla de valores, Acta de auditoría, Carta documento, Factura, Detalle de facturación…) |

**Versionado de valores.** Una versión aprobada no se modifica: cuando se aprueba una nueva del mismo `grupo`, la anterior recibe `vigenciaHasta = nuevaDesde − 1 día`. Así cada prestación se valoriza con la versión que regía en su fecha, aunque la liquidación se haga meses después.

### 2.2 Esquema relacional recomendado (para escalar)

Cuando el volumen lo pida (nomencladores de miles de ítems, decenas de prestadores y millones de prestaciones por año), conviene pasar a PostgreSQL. Estas tablas reflejan uno a uno el modelo actual:

```sql
CREATE TABLE prestadores (
  id uuid PRIMARY KEY, codigo text UNIQUE NOT NULL, tipo text NOT NULL, especialidad text,
  matricula text, razon_social text NOT NULL, nombre_fantasia text, cuit char(11) UNIQUE,
  condicion_iva text, iibb text, estado text NOT NULL DEFAULT 'En alta',
  complejidad text, camas int, zona text,
  domicilio text, localidad text, partido text, provincia text, cp text,
  telefono text, email text, email_facturacion text, responsable text,
  banco text, cbu varchar(22), proveedor_id uuid REFERENCES proveedores(id),
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT especialidad_medico CHECK (tipo <> 'Médico Particular' OR especialidad IS NOT NULL)
);
CREATE TABLE catalogo_valores (catalogo text, valor text, activo bool DEFAULT true, PRIMARY KEY (catalogo, valor));
CREATE TABLE prestador_planes (prestador_id uuid REFERENCES prestadores, plan_id uuid REFERENCES planes, PRIMARY KEY (prestador_id, plan_id));

CREATE TABLE habilitaciones (
  id uuid PRIMARY KEY, prestador_id uuid NOT NULL REFERENCES prestadores, tipo text NOT NULL,
  organismo text, numero text, expediente text, otorgada date, vence date,
  domicilio text, alcance text, documento_id uuid REFERENCES documentos,
  origen text NOT NULL DEFAULT 'manual', revisar bool NOT NULL DEFAULT false, observaciones text
);
CREATE INDEX ON habilitaciones (vence) WHERE vence IS NOT NULL;

CREATE TABLE contratos_prestador (
  id uuid PRIMARY KEY, prestador_id uuid NOT NULL REFERENCES prestadores, numero text, estado text,
  modalidad text, objeto text, vigencia daterange NOT NULL, renovacion_automatica bool,
  preaviso_dias int, plazo_pago_dias int, plazo_presentacion_dias int, tope_mensual numeric(14,2),
  actualizacion text, documento_id uuid REFERENCES documentos
);
CREATE TABLE contrato_adendas (id uuid PRIMARY KEY, contrato_id uuid REFERENCES contratos_prestador, fecha date, detalle text, documento_id uuid);

CREATE TABLE listas_valores (
  id uuid PRIMARY KEY, prestador_id uuid NOT NULL REFERENCES prestadores, grupo text NOT NULL,
  version int NOT NULL, estado text NOT NULL CHECK (estado IN ('pendiente','aprobada','rechazada')),
  vigencia daterange NOT NULL, documento_id uuid REFERENCES documentos, origen text, con_ia bool,
  confianza text, comparativo jsonb, aprobada_por text, aprobada_en timestamptz,
  UNIQUE (prestador_id, grupo, version),
  -- dos versiones aprobadas del mismo grupo no pueden regir el mismo día
  EXCLUDE USING gist (prestador_id WITH =, grupo WITH =, vigencia WITH &&) WHERE (estado = 'aprobada')
);
CREATE TABLE lista_valores_items (
  lista_id uuid REFERENCES listas_valores ON DELETE CASCADE, codigo text NOT NULL, codigo_norm text NOT NULL,
  descripcion text, valor numeric(14,2) NOT NULL, ambito text, tipo text, requiere_autorizacion bool,
  PRIMARY KEY (lista_id, codigo_norm)
);
-- Valor vigente aprobado de un código en una fecha
CREATE FUNCTION valor_vigente(p uuid, cod text, f date) RETURNS numeric AS $$
  SELECT i.valor FROM listas_valores l JOIN lista_valores_items i ON i.lista_id = l.id
  WHERE l.prestador_id = p AND l.estado = 'aprobada' AND l.vigencia @> f AND i.codigo_norm = cod
  ORDER BY lower(l.vigencia) DESC LIMIT 1
$$ LANGUAGE sql STABLE;

CREATE TABLE legales_prestador (
  id uuid PRIMARY KEY, prestador_id uuid REFERENCES prestadores, fecha date, sentido text, medio text,
  numero text, asunto text, estado text, plazo date, responde_a uuid REFERENCES legales_prestador,
  resumen text, archivo_id uuid REFERENCES documentos
);

CREATE TABLE auditorias (
  id uuid PRIMARY KEY, tipo text CHECK (tipo IN ('Terreno','Compartida')), prestador_id uuid REFERENCES prestadores,
  fecha date, periodo char(7), ambito text, afiliado_id uuid REFERENCES afiliados, afiliado_texto text,
  ingreso date, egreso date, diagnostico text, dias_facturados int, dias_reconocidos int,
  auditor text, auditor_prestador text, resultado text, hallazgos text,
  acta_id uuid REFERENCES documentos, liquidacion_id uuid REFERENCES liquidaciones
);
CREATE TABLE auditoria_debitos (id uuid PRIMARY KEY, auditoria_id uuid REFERENCES auditorias ON DELETE CASCADE, codigo text, concepto text, importe numeric(14,2), motivo text);

CREATE TABLE liquidaciones (
  id uuid PRIMARY KEY, prestador_id uuid REFERENCES prestadores, periodo char(7), tipo text, estado text,
  factura_tipo text, punto_venta text, numero text, fecha date, importe_declarado numeric(14,2),
  documento_id uuid, totales jsonb, aprobada_por text, aprobada_en timestamptz, gasto_id uuid REFERENCES gastos,
  UNIQUE (prestador_id, punto_venta, numero)
);
CREATE TABLE liquidacion_lineas (
  id bigserial PRIMARY KEY, liquidacion_id uuid REFERENCES liquidaciones ON DELETE CASCADE,
  fecha date, afiliado_texto text, afiliado_id uuid, codigo text, codigo_norm text, descripcion text,
  cantidad numeric(10,2), importe numeric(14,2), autorizacion text,
  -- se congelan al aprobar
  lista_id uuid, valor_unitario numeric(14,2), importe_convenio numeric(14,2), debito numeric(14,2), motivo text
);
CREATE INDEX ON liquidacion_lineas (liquidacion_id);
CREATE INDEX ON liquidacion_lineas (codigo_norm, fecha);
```

## 3. Flujo de carga de archivos con IA

```
Navegador                         Servidor                                 Claude (API)
─────────                         ────────                                 ────────────
1. Elige el archivo  ──────────►  POST /api/archivos?entidad=prestador     (guarda el archivo en data/archivos
   (las fotos se achican          → documentoId                             y lo registra en la actividad)
   a 2.400 px antes de subir)
2. Pide la lectura   ──────────►  POST /api/ia/prestacional
                                  {tipo, documentoId, prestadorId}
                                  ├─ verifica permiso y límite de uso
                                  ├─ Excel o CSV (valores o facturas):
                                  │    lee la planilla sin dependencias ──► muestra de 40 filas por hoja
                                  │    (server/planillas.js)                 → fila de encabezados y columnas
                                  │    aplica el mapeo a TODAS las filas  ◄── (JSON con esquema)
                                  │    → ítems o líneas con importes exactos
                                  └─ PDF o foto (habilitación, contrato,
                                       valores, factura)              ──► documento/imagen + instrucciones
                                       → JSON validado por esquema    ◄── (salida estructurada, streaming)
3. Recibe los datos  ◄──────────  {datos}
4. Crea los registros en la base:
   · habilitación → registro + autocompletado del legajo (si hay diferencias, «Revisar»)
   · contrato → registro con vigencia, plazos y cláusula de actualización
   · valores → versión PENDIENTE + comparativo contra la vigente (no se usa hasta aprobarla)
   · factura → líneas de la liquidación, valorizadas al instante
```

Detalles importantes:

- **Modelo**: `claude-opus-5-5` con salida estructurada (`output_config.format` con esquema JSON), esfuerzo `low` y reintento automático en otro modelo si el principal declina (`fallbacks: "default"`). Se usa **streaming** para que una planilla larga en PDF no corte por tiempo; si la salida no entra, se pide subirla en Excel o CSV. Código: `server/ia-prestacional.js` y `extraerJson` en `server/agente.js`.
- **Planillas Excel/CSV**: la IA no transcribe los valores, solo identifica la estructura; el servidor aplica ese mapeo a todas las filas. Así los importes son exactos y una planilla de miles de ítems se procesa en segundos. Si la IA no está configurada, la estructura se detecta por los nombres de las columnas («Código», «Descripción», «Total», «Valor»…).
- **Revisión humana donde importa**: las habilitaciones y contratos se registran solos, marcados «Revisar» si la confianza no es alta o si hay diferencias con el legajo. Los valores **quedan pendientes** hasta que Prestaciones o Dirección los aprueban: la liquidación nunca usa valores sin aprobar.
- **Privacidad y trazabilidad**: al modelo se envía solo el documento; los cruces con la base (CUIT, domicilio, afiliados) se hacen en el servidor. Cada lectura queda en el registro de actividad.

## 4. Endpoints

| Método y ruta | Qué hace | Permiso |
|---|---|---|
| `POST /api/archivos?entidad=prestador&entidadId=…&categoria=…` | Sube un archivo al legajo del prestador | Escritura en el módulo prestacional |
| `POST /api/ia/prestacional` `{tipo, documentoId, prestadorId}` | Lee una habilitación, contrato, planilla de valores o detalle de factura | Escritura en la colección correspondiente |
| `POST /api/ops` | Altas y cambios de prestadores, habilitaciones, contratos, versiones de valores (incluida la aprobación), auditorías, legales y líneas de liquidación | Escritura en el módulo prestacional |
| `POST /api/prestacional/aprobar-liquidacion` `{id, forzar}` | Revaloriza en el servidor, aprueba, congela los importes, aplica las auditorías del período y crea la factura neta en Facturas de gastos (y el proveedor si no existía) | Escritura en liquidaciones; `forzar` (sin auditorías compartidas) solo Dirección |

Roles: el módulo se reparte en cinco sectores ([prestacional-sectores.md](prestacional-sectores.md)). **Prestadores y convenios** modifica prestadores, convenios, valores y habilitaciones; **Liquidación de facturas**, las liquidaciones; **Dirección médica / Auditoría médica**, las auditorías de débitos; **Autorizaciones** e **Internaciones y cirugías**, sus pedidos. **Dirección** modifica todo; **Contabilidad** y **Solo lectura** ven el módulo sin modificarlo (y sin diagnósticos ni hallazgos de auditoría).

Rutas de los sectores nuevos (detalle en [prestacional-sectores.md](prestacional-sectores.md)): `GET /api/prestacional/cobertura?doc=…` (cobertura puntual), `POST /api/prestacional/internaciones/derivar` y `POST /api/prestacional/internaciones/accion`.

## 5. Componentes del frontend

| Componente | Archivo | Qué hace |
|---|---|---|
| Padrón de prestadores | `js/vistas/prestadores.js` | Solapas por empresa (Care Salud, Celius, MyC), tarjetas por zona, indicadores (activos, convenios vigentes, habilitaciones, valores para aprobar), alertas, búsqueda y filtros por zona, tipo y estado, tabla con zona, empresas, convenio por empresa, habilitaciones y valores (los débitos, solo para quien ve Liquidación) |
| Formulario de alta (`SALUD.forms.prestador`) | ídem | Tipo y especialidad con menú editable («＋ Agregar otro…»), especialidad y matrícula solo para Médico Particular, datos fiscales, domicilio, contacto, pago y cartilla |
| Administrador de catálogos | ídem | Agregar o quitar tipos y especialidades |
| Legajo con pestañas | ídem | Datos · Habilitaciones · Contratos · Valores · Auditorías · Liquidaciones · Legales · Documentación, con indicadores del prestador (facturado 12 meses, % de débito, aumento acumulado) |
| Zona de carga con IA (`zonaIA`) | ídem | Arrastrar o elegir archivos; muestra «Leyendo con IA…» |
| Línea de tiempo de versiones | ídem | Cada versión con estado (vigente, pendiente, programada, histórica, rechazada) y variación promedio |
| Comparativo de valores | ídem | Indicadores (promedio, mediana, ponderado por consumo, impacto mensual, suben/bajan/nuevos/eliminados, extremos), filtros, búsqueda, edición de ítems pendientes, informe imprimible y CSV |
| Barra de aprobación | ídem | Fecha de vigencia, «Reemplaza a», Aprobar o Rechazar |
| Herramientas de valores | ídem | Aumento general por porcentaje, lista a mano, consulta del valor vigente de un código en una fecha |
| Hilo de legales | ídem | Conversación enviada/recibida con estado, plazos y copia |
| Auditorías | `js/vistas/auditorias.js` | Pantalla con indicadores y filtros; formulario de terreno o compartida con datos de internación, hallazgos y débitos; acta firmada |
| Liquidación de facturas | `js/vistas/liquidaciones.js` | Listado e indicadores; detalle con carga del detalle (IA, pegar desde Excel o a mano), valorización línea por línea, débitos editables con motivo, alertas, débitos de auditoría, aprobación, informe de débitos imprimible y CSV |
| Núcleo de cálculo | `js/core/prestacional.js` | Lo usan el navegador, el servidor y el asistente: valor vigente, comparativo, valorización, aprobaciones y alertas |

## 6. Interconexión

- **Valores → Liquidación**: cada línea se valoriza con `valorVigente(prestador, código, fecha de la prestación)`, que solo considera versiones **aprobadas** cuya vigencia cubre esa fecha.
- **Auditorías → Liquidación**: los débitos de las auditorías del período se aplican solos; en internación, cada afiliado facturado necesita su **auditoría compartida** (si falta, no se puede aprobar; Dirección puede forzar y queda registrado).
- **Liquidación → Administración contable**: al aprobar, la factura neta de débitos entra en **Facturas de gastos** (categoría Prestaciones, Medicamentos u Honorarios médicos según el tipo), con vencimiento según el plazo de pago del contrato; desde ahí se paga, entra en el flujo de fondos y en el **costo prestacional y la siniestralidad**.
- **Prestador ↔ Proveedor**: el prestador se vincula con su proveedor de Administración (o se crea al aprobar la primera liquidación).
- **Alertas**: habilitaciones vencidas o por vencer, contratos por vencer (con preaviso), valores para aprobar y liquidaciones sin aprobar aparecen en Inicio, en la Agenda y en el menú.
- **Asistente de IA**: herramientas `resumen_prestacional` y `valor_convenio` (valor vigente y evolución de una práctica en un prestador).

## 7. Reglas de la valorización

| Caso | Débito sugerido | Motivo |
|---|---|---|
| Código sin valor aprobado a esa fecha | 100 % | Práctica sin valor en el convenio |
| El ítem requiere autorización y la línea no la informa | 100 % | Sin autorización previa |
| Mismo afiliado, código y fecha repetidos | 100 % de la repetida | Prestación duplicada |
| Importe facturado mayor al valor × cantidad | La diferencia | Valor superior al convenio |
| Débitos de auditorías del período | Su importe | Débito de auditoría |

Cada débito se puede ajustar a mano con su motivo. Al aprobar, la valorización queda **congelada**: si después cambian los valores, la liquidación aprobada no se mueve.

## 8. Sumado al pedido

Cosas habituales en los sistemas de las prepagas grandes que ya quedaron hechas:

- **Aumento general por porcentaje** sobre la lista vigente (versión nueva para aprobar).
- **Variación ponderada por consumo** e **impacto mensual estimado** del aumento, con lo liquidado en los últimos 6 meses.
- **Consulta del valor vigente** de cualquier código a cualquier fecha.
- **Contratos** con preaviso, plazos de pago y de presentación, tope mensual, cláusula de actualización y adendas; aviso de **facturas presentadas fuera de plazo**.
- **Informe de débitos** para enviar al prestador.
- **Cartilla**: en qué planes está cada prestador.
- **Agenda** con vencimientos de habilitaciones y el último día de preaviso de cada contrato.

Próximos pasos sugeridos:

1. **Autorizaciones previas**: módulo de órdenes con número; la liquidación ya valida que exista.
2. **Nomenclador de referencia** (Nomenclador Nacional / PMO) para normalizar los códigos de todos los prestadores y comparar precios entre prestadores.
3. **Descargos y refacturación**: que el prestador responda los débitos y se registre lo recuperado.
4. **Validación de la factura electrónica** (CAE) contra ARCA.
5. **Cartilla pública** y **calificación de prestadores** (débitos, reclamos, auditorías no conformes).
6. Pasar a PostgreSQL con el esquema de la sección 2.2 cuando el volumen lo pida.
