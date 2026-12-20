# Importador de altas y bajas del padrón (ARCA / SSS)

Dentro de **Afiliados**, la pestaña **«Importar Altas y Bajas (ARCA / SSS)»** recibe el padrón que informan ARCA y la Superintendencia de Servicios de Salud. Lo cruza por CUIL o DNI con el padrón de afiliados y con las Fichas aprobadas. Antes de tocar nada, muestra el resultado calculado. Al confirmar, aplica las altas, las bajas y los aportes, y guarda el lote en el historial.

| Pieza | Archivo |
|---|---|
| Lectura de archivos, cruce, resumen, aplicación del lote y archivo de ejemplo (el mismo código en el navegador, el servidor y la demostración) | `js/core/padron.js` |
| Ruta del servidor: relee el archivo, aplica y guarda el lote | `server/padron.js` (conectada en `server/server.js`) |
| Servicio del navegador: vista previa local y confirmación (servidor o demostración) | `js/padron-servicio.js` |
| Pantalla: carga, vista previa, confirmación e historial | `js/vistas/afiliados-importar.js` (la pestaña la suma `js/vistas/afiliados.js`) |
| Estilos | `css/padron.css` |
| Permisos y colección `importacionesPadron` | `js/core/modelo.js` |
| Lotes de ejemplo ya aplicados | `js/core/demo.js` (`padronDemo`) |
| Pruebas (formatos, cruce, lote, ejemplo, permisos y servidor) | `test/padron.test.js` y `test/fixtures/padron-prueba.xlsx` · `.xls` |

## Quién lo usa

| Rol | Qué puede hacer |
|---|---|
| Dirección y administración | Carga el archivo, ve la vista previa y **confirma el lote** |
| Contabilidad y finanzas | Ve la pestaña y el historial con el detalle de cada lote (modo consulta: sin cargar ni confirmar) |
| Los demás roles (también Comercial y ventas y Prestacional) | No ven Afiliados, la pestaña ni el historial. El importador es una pestaña de Afiliados, que solo ven Dirección y Contabilidad |

La regla está en `modelo.PADRON_ROLES`. El servidor la vuelve a controlar: solo Dirección puede llamar a `POST /api/padron/lotes`, y nadie escribe el historial por la vía general de operaciones (`importacionesPadron` está en `modelo.SOLO_SERVIDOR`).

## Circuito

1. **Carga.**
   - Se elige la unidad de negocio (Care Salud, Celius o MyC), el período (mes y año) y el tipo de padrón: «Altas y Bajas (Consolidado)», «Solo Altas» o «Solo Bajas».
   - Después se arrastra o se elige el archivo, o se toca **«Probar con archivo de ejemplo ARCA/SSS»**.
2. **Vista previa.** El navegador lee el archivo y lo cruza con el padrón. No cambia nada. Si se cambia la unidad, el período o el tipo, se recalcula sobre el mismo archivo.
3. **Confirmar y aplicar al Padrón.**
   - Con el servidor, el archivo viaja de nuevo y el servidor lo vuelve a leer y cruzar: no confía en la vista previa del navegador.
   - Aplica los cambios y guarda el lote, todo de una vez.
4. **Historial de importaciones.**
   - Cada lote queda con fecha y hora, usuario, unidad, período, archivo, altas, bajas y variación neta.
   - «Ver detalle del lote» abre las mismas tarjetas y la tabla del momento de la importación, con buscador y descarga en CSV.

## Formatos que lee

El formato se reconoce por el contenido, no por la extensión.

| Formato | Detalle |
|---|---|
| TXT separado | Por `;`, `|`, tabulación o comas, con o sin comillas |
| TXT de ancho fijo | Con un diseño de registro (ver abajo). Si no coincide con ninguno, detecta las columnas por los espacios |
| CSV | Con comillas y separador de miles, como lo exporta Excel en Argentina (`"25.000,00"`) |
| Excel `.xlsx` | Todas las hojas. Fechas y números con su tipo real. Una hoja llamada «Altas» o «Bajas» define el movimiento de sus filas |
| Excel 97-2003 `.xls` | Formato BIFF8 |
| `.xls` que en realidad es HTML o XML de Excel 2003 | Como los exportan muchos sistemas |

- **Codificación:** UTF-8, Windows-1252 (Latin-1, el habitual de ARCA) y UTF-16 con marca de orden. Se detecta sola, así que la «Ñ» y las tildes llegan bien.
- **Límites:** 15 MB y 50.000 registros por archivo. El detalle guardado de cada lote llega a 2.000 filas: primero lo que cambia y los errores.
- **Encabezados:** se reconocen los nombres habituales, sin importar mayúsculas ni tildes. Por ejemplo, «CUIL», «Nro. Documento», «Apellido y Nombre», «Movimiento», «Novedad», «Fecha de Baja», «Motivo», «Aporte», «Contribución», «Cápitas» o «Período». La lista completa está en `CAMPOS`. Si una columna obligatoria falta en una línea, esa línea va a errores y el resto sigue.

### Diseño de registro de ancho fijo

El diseño incluido (`arca-sss-114`, 114 caracteres por línea) es **de ejemplo**: no es un diseño oficial. Cada empresa carga el suyo en la configuración, sin tocar código (`config.padron.disenos`, con la misma forma):

```json
{ "padron": { "disenos": [ {
  "id": "mi-diseno", "nombre": "Padrón SSS · 120 caracteres", "largo": 120,
  "campos": [
    { "campo": "cuil", "desde": 1, "largo": 11 },
    { "campo": "apellidoNombre", "desde": 12, "largo": 40 },
    { "campo": "movimiento", "desde": 52, "largo": 1 },
    { "campo": "fecha", "desde": 53, "largo": 8, "formato": "AAAAMMDD" },
    { "campo": "aporte", "desde": 61, "largo": 12, "decimales": 2 }
  ] } ] } }
```

- `desde` cuenta desde 1.
- `decimales` indica que el importe viene sin coma: `000001850000` = $ 18.500,00.
- Las fechas aceptan `AAAAMMDD` y `AAAAMM`.
- La pantalla muestra el diseño vigente en «Ver el diseño de registro del ancho fijo».

| Campo | Posición | Largo | Formato |
|---|---|---|---|
| CUIL | 1 | 11 | Números |
| Tipo de documento | 12 | 2 | `DU`, `LC`, `LE`… |
| DNI | 14 | 8 | Con ceros a la izquierda |
| Apellido y nombre | 22 | 40 | `APELLIDO NOMBRES` o `APELLIDO, NOMBRES` |
| Sexo | 62 | 1 | `M`, `F` o `X` |
| Fecha de nacimiento | 63 | 8 | AAAAMMDD |
| Parentesco | 71 | 2 | `00` titular; otros códigos, familiares |
| CUIT del empleador | 73 | 11 | Números |
| Movimiento | 84 | 1 | `A` alta, `B` baja, en blanco continúa |
| Fecha del movimiento | 85 | 8 | AAAAMMDD |
| Motivo de baja | 93 | 2 | Ver la tabla de motivos |
| Aporte | 95 | 12 | Con 2 decimales, sin coma |
| Cápitas | 107 | 2 | Números |
| Período | 109 | 6 | AAAAMM |

### Motivos de baja

Se aceptan el código o el texto, por ejemplo «02», «Cese laboral» o «DESPIDO».

| Código | Motivo | También reconoce |
|---|---|---|
| 01 | Cambio de obra social | opción, traspaso, derivación |
| 02 | Cese laboral | despido, renuncia, fin de contrato |
| 03 | Baja voluntaria | a pedido, solicitud |
| 04 | Fallecimiento | defunción |
| 05 | Jubilación | retiro, pensión |
| 06 | Falta de aportes | mora, sin aportes |
| 09 / 99 | Otro motivo | |

Una baja sin motivo queda como «Sin motivo informado».

## Cruce con el padrón

Cada registro se busca primero por CUIL y, si no tiene, por DNI. Si una persona figura dos veces en el padrón, vale la activa o la más reciente.

| Resultado | Cuándo |
|---|---|
| **Alta · con Ficha aprobada** | Ya está activo porque su Ficha se aprobó, y el padrón lo confirma |
| **Alta sin ficha previa** | No está en el padrón ni tiene Ficha: entra al plan PMO de la unidad |
| **Alta · reingreso** | Estaba de baja: vuelve a Activo, con su plan si es de la unidad o, si no, con el PMO |
| **Baja** | Activo en la unidad: pasa a Baja con fecha, motivo y «Pendiente baja de credencial» |
| **Baja · ya estaba de baja** | No cambia |
| **Continúa** | Activo en la unidad: se actualiza el último aporte (cambio de aporte, primer aporte o sin cambios). Si está suspendido, el estado no cambia |
| **Error** | Ver la tabla de errores |

Los errores se muestran aparte y no frenan el resto del lote:

| Error | Qué significa |
|---|---|
| CUIL inválido | El dígito verificador no coincide o no tiene 11 números. Se muestra el CUIL tal como vino |
| DNI inválido o distinto del CUIL | El DNI no es un número de 6 a 8 cifras o no coincide con el del CUIL |
| Columna faltante | Falta el CUIL y el DNI, el apellido y nombre de un alta nueva o una columna en la línea |
| Duplicado en el archivo | La misma persona aparece de nuevo: vale la primera vez |
| Movimiento desconocido | No es alta (A) ni baja (B) |
| Aporte inválido | El importe no se puede leer |
| No corresponde al tipo de padrón | Una baja en «Solo Altas», o un alta en «Solo Bajas» |
| Baja de alguien que no está en el padrón | |
| Activo en otra unidad | Está activo en otra unidad de negocio: hay que revisar la unidad del lote |
| Medida cautelar | Legales tiene una medida que impide darlo de baja |
| Lista negra | Tiene una Ficha rechazada: no se da de alta |
| Ficha en curso | Su Ficha todavía no se aprobó: el alta se confirma cuando se apruebe |
| Ficha aprobada sin alta | Su Ficha está aprobada pero no tiene el alta en el padrón: hay que revisarla en Fichas y auditoría |
| Sin plan PMO de la unidad | No hay un plan PMO cargado para dar el alta |
| Familiar | Los familiares se cargan y se dan de baja a mano desde el grupo familiar del titular |

La **fecha del movimiento** es la del archivo si cae dentro del período elegido. Si no la trae, o cae fuera, se usa el primer día del período y se avisa en la observación.

También se avisa cuando:
- el período que informa el archivo no coincide con el elegido;
- el archivo no tiene columna de movimiento (en el consolidado, las bajas no se pueden deducir);
- falta el plan PMO de la unidad;
- el mismo archivo (la misma huella SHA-256) ya se aplicó en otro lote para esa unidad y período.

## Tarjetas de la vista previa

| Tarjeta | Cálculo |
|---|---|
| Registros leídos | Todas las filas con datos del archivo |
| Altas nuevas | Total, con el desglose: con Ficha aprobada, sin ficha previa y reingresos |
| Bajas detectadas | Total y cantidad por motivo |
| Variación neta del padrón | Activos de la unidad antes del lote + altas sin ficha + reingresos − bajas efectivas. Se muestra como `+14 afiliados / +3,2 %`, en verde si sube y en rojo si baja. Las altas con Ficha no cambian la cantidad: esas personas ya estaban activas. Si la unidad no tenía activos, va sin porcentaje |
| Aportes del lote | Suma de los aportes informados (aporte más contribución, si vienen separados) de las altas y de los que continúan. El promedio por cápita divide esa suma por las cápitas. Avisa cuántos afiliados de planes PMO quedan por debajo del **aporte mínimo PMO** vigente ($ 17.000 por defecto, el mismo parámetro que usan las Fichas) |
| Registros con error | Total y cantidad por tipo |

La tabla de la vista previa tiene las pestañas «Todas», «Altas nuevas», «Bajas», «Continúan / Cambio de aporte» y «Errores», y un buscador. Sus columnas son:
- CUIL/DNI;
- Nombre y Apellido;
- Unidad/Plan;
- Aporte informado;
- Estado anterior → Estado nuevo;
- Observación del cruce.

## Qué cambia al confirmar

| Caso | En el afiliado |
|---|---|
| Alta sin ficha previa | Afiliado nuevo con número propio, nombre y apellido, DNI, CUIL, sexo, plan PMO de la unidad, alta con la fecha del período, medio de pago «Aportes», país «Argentina» y `origen: 'padron'` |
| Alta con Ficha aprobada | Queda confirmado en el padrón (`padronArca`) |
| Reingreso | Vuelve a Activo con la nueva fecha de alta; se borran la baja y el motivo |
| Baja | Estado Baja, fecha, motivo, `bajaPadron` y la marca **`pendienteBajaCredencial`** (la etiqueta «Pendiente baja de credencial»), lista para el módulo de Credenciales |
| Continúa | Actualiza el último aporte informado (`ultimoAporte`) y queda confirmado |

En las altas, reingresos y bajas también se suma un renglón a `historialPadron` (con los últimos 24).

Los datos de contacto (teléfono, email, domicilio) quedan vacíos si el archivo no los trae. Los padrones de ARCA no los informan, así que la ficha del afiliado muestra «—» hasta que se completen.

### El lote (`db.importacionesPadron`)

```js
{
  id, numero: 'LOT-000004', creadoEn,                         // fecha y hora
  usuario: { id, nombre, usuario },                           // quién lo importó
  unidad, unidadNombre, periodo: '2026-12', periodoNombre, tipo, tipoNombre,
  archivo: { nombre, tamano, hash /* SHA-256 */, formato, detalle },
  columnas, resumen /* las tarjetas */, avisos,
  aplicado: { en, altas, confirmadas, reingresos, bajas, aportes },
  filas /* detalle compacto, hasta 2.000 */, recortadas
}
```

El servidor además deja el lote en el registro de actividad («padrón ARCA/SSS: lote aplicado»), con el usuario, el archivo y los totales.

## API

`POST /api/padron/lotes` (con sesión de Dirección y administración)

```json
{ "unidad": "care", "periodo": "2026-12", "tipo": "consolidado",
  "archivo": { "nombre": "padron-care-202612.txt", "contenido": "<base64>" } }
```

| Respuesta | Cuándo |
|---|---|
| `201 { lote }` | Lote aplicado y guardado |
| `400` | Falta el archivo, está vacío, no se reconoce (por ejemplo, un PDF), no tiene registros, o la unidad, el período o el tipo no son válidos. El período puede ir hasta dos meses hacia adelante |
| `401` / `403` | Sin sesión, o un rol que no es Dirección (Contabilidad solo consulta) |
| `413` | Más de 15 MB o de 50.000 registros |
| `429` | Más de 20 importaciones en 10 minutos por usuario |

Todo lo que va del cruce al guardado corre sin pausas, así que dos importaciones simultáneas no se pisan los números de lote ni los de afiliado.

## Demostración

- El simulador trae tres lotes ya aplicados, uno por unidad, importados por Diego Andrés Romano.
- «Probar con archivo de ejemplo ARCA/SSS» arma un archivo de ancho fijo con personas del padrón cargado. Incluye:
  - altas con y sin Ficha, un reingreso y bajas con distintos motivos;
  - aportes que cambian, algunos por debajo del mínimo PMO;
  - errores: siempre un duplicado y una línea sin CUIL ni DNI; con altas, un CUIL inválido; con bajas, la baja de alguien que no está; y lista negra, Ficha en curso y medida cautelar cuando hay un caso así en esa unidad.
- El ejemplo siempre sale igual para la misma unidad, período y tipo, y no tiene fechas futuras.
- No da de baja a afiliados con trámites en otros módulos (autorizaciones, telemedicina, legales…), para no cortar esos recorridos.

## Pendiente

- **Diseño oficial.** Cargar el diseño de registro oficial de cada unidad en `config.padron.disenos`, si el que se recibe es de ancho fijo.
- **Esquema SQL.** El esquema SQL de referencia (`docs/sql`) todavía no tiene la tabla de lotes.
- **Credenciales.** La baja de la credencial queda marcada como pendiente; el módulo de Credenciales todavía no la toma solo.
