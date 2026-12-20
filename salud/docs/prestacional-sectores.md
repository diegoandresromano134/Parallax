# Prestacional / Médico · Los cinco sectores

Documento técnico de cómo se reparte el bloque Prestacional / Médico en cinco roles con su propio menú, qué ve y qué opera cada uno, y las herramientas nuevas: **Internaciones y cirugías**, el **Monitor de internaciones**, el **Buscador de valores y consumo por zona**, la **cobertura puntual** por DNI o CUIL/CUIT y la **cobertura a la fecha de la práctica** en las facturas.

Los convenios, la valorización y la carga con IA siguen descriptos en [prestacional-convenios.md](prestacional-convenios.md); la firma del Director médico, en [direccion-medica.md](direccion-medica.md); la lectura de órdenes, en [autorizaciones-ia.md](autorizaciones-ia.md).

## 1. Roles

Cada sector es un rol de `js/core/modelo.js` con `prestacional: { ve, opera }`: las áreas que ve y las que opera (escribe). Las áreas son `red` (prestadores, convenios, valores y habilitaciones), `autorizaciones`, `internaciones`, `liquidacion` y `auditoria` (débitos y no conformes). Dirección y administración no tiene áreas propias: ve y opera todo.

| Rol (`id`) | Entra a | Menú | Ve | Opera |
|---|---|---|---|---|
| **Prestadores y convenios** (`prestaciones`) | Prestadores y convenios | Prestadores y convenios · Buscador de valores por zona | La red completa, con solapas por empresa (Care Salud, Celius, MyC), zonas y el Comparador entre empresas | Prestadores, convenios (`contratosPrest`), valores, habilitaciones y el estado de las renegociaciones |
| **Autorizaciones (ambulatorio)** (`autorizaciones`) | Autorizaciones ambulatorias (Mesa de entradas) | Autorizaciones | Sus pedidos ambulatorios y la cobertura puntual | Toma cada pedido (exclusivo), autoriza con bono, observa, deriva al Médico Auditor, rechaza y **deriva a Internaciones y cirugías** |
| **Internaciones y cirugías** (`internaciones`) | Internaciones y cirugías | Internaciones y cirugías | Sus internaciones, el directorio de sanatorios y la cobertura puntual | Ingresos, cirugías, prórrogas, sector, materiales y egresos (por el servidor) |
| **Liquidación de facturas** (`liquidacion`) | Liquidación de facturas | Liquidación de facturas | Liquidaciones, valores vigentes (solo lectura) y los débitos de Auditoría médica (solo lectura) | Liquidaciones: control, débitos y envío a la firma del Director médico |
| **Dirección médica / Auditoría médica** (`medico`) | Tablero de Dirección médica | Tablero · Auditoría médica de Fichas · Auditoría de débitos y no conformes · Monitor de internaciones · Buscador de valores · Comparador entre empresas (IA) · Telemedicina | Además, el Monitor, el Buscador y el Comparador entre empresas en solo lectura | Auditoría de débitos (`auditorias`), dictamen de Fichas (etapa 3) y firmas |

Ninguno de los cinco usa el **validador del token en vivo** (`modelo.usaValidador`) ni ve el listado abierto del **Padrón general** (`modelo.PADRON_GENERAL_ROLES = ['admin', 'credenciales']`). El **Buscador de valores** lo abren Prestadores y convenios, Dirección médica y Dirección (`modelo.veBuscadorValores`).

### Qué recibe cada uno del servidor

`GET /api/datos` filtra con `modelo.filtrar(db, rol)` por áreas (`areaDe(colección)`):

| Rol | Recibe | No recibe |
|---|---|---|
| Prestadores y convenios | `prestadores`, `contratosPrest`, `listasValores`, `habilitaciones`, `legalesPrest`, `consumosPrest`, `renegociaciones`, catálogos | Afiliados, autorizaciones, internaciones, liquidaciones, auditorías, firmas. `padronCobertura: []` |
| Autorizaciones | `autorizaciones`, directorio reducido de prestadores (para ver el prestador elegido); en `padronCobertura`, solo la cobertura de las personas de sus pedidos | Afiliados, convenios, valores, liquidaciones, auditorías |
| Internaciones y cirugías | `internaciones`, directorio reducido de prestadores; en `padronCobertura`, solo sus pacientes | Afiliados, autorizaciones, liquidaciones, valores |
| Liquidación de facturas | `liquidaciones`, `auditorias`, valores, prestadores, `firmas` de sus liquidaciones y `historialCobertura` | Afiliados (en su lugar, el historial mínimo), autorizaciones, internaciones. `padronCobertura: []` |
| Dirección médica | Lo de las demás áreas en solo lectura, más sus módulos (Dirección médica, Telemedicina) | El listado abierto del Padrón general |

`historialCobertura` (`prestacional.historialCoberturaPara`) trae solo las personas que figuran en las facturas: número, nombre, DNI, CUIL, alta, baja, motivo y estado, sin cuotas ni datos de contacto.

`padronCobertura` sale de `internaciones.padronDelSector(db, filas, áreas)`: del Padrón general calculado, solo los pares `afiliadoId | miembroId` de los pedidos o internaciones del sector.

## 2. Cobertura puntual por DNI o CUIL/CUIT

Autorizaciones e Internaciones confirman la cobertura de **una** persona antes de emitir la orden o autorizar el ingreso, sin ver el listado ni los totales del padrón.

- `internaciones.coberturaPuntual(db, texto, hoy)` busca por DNI o CUIL/CUIT, con o sin puntos ni guiones (`appBuscar.buscar`), **nunca por nombre**. Devuelve nombre, vínculo, documento, empresa, plan, edad, la cobertura de hoy y un veredicto: verde (se puede emitir la orden), ámbar (provisoria) o rojo (no emitir). No devuelve cuotas, contacto ni el resto del grupo familiar.
- `GET /api/prestacional/cobertura?doc=…` la consulta quien opera Autorizaciones o Internaciones, o Dirección. Los demás reciben 403. Cada consulta queda en el registro de actividad y tiene un límite de 400 por hora por usuario.
- En pantalla es la tarjeta `prestacionalUI.tarjetaCobertura` (`js/prestacional-ui.js`), con tres documentos de prueba en la demostración. Si lo escrito no tiene números (por ejemplo, un apellido), no consulta y borra el resultado anterior, para que no quede a la vista otra persona.

## 3. Autorizaciones ambulatorias y derivación

La consola y la mesa de entradas trabajan solo prácticas ambulatorias: laboratorio, consultas de especialistas, radiografías, ecografías y estudios sin internación ni cirugía. La Mesa (toma exclusiva, resolución trazable, canal de ingreso y detalle del pedido) está en [autorizaciones-mesa.md](autorizaciones-mesa.md).

- `internaciones.requiereInternacion(pedido)` revisa la práctica, el motivo, el diagnóstico y las prácticas leídas: internación, cirugía, quirófano, UTI, prótesis, hemodinamia, cesárea, laparoscopía, entre otras, o un código de módulo de internación (`M###`). Devuelve la frase que lo delata, o `''`. «Stent» cuenta solo como palabra entera (también «stents»), e «internación» no se busca dentro de una palabra más larga («reinternación» sí cuenta): «tos persistente», «asistente» o «Certificado internacional de vacunación» no piden internación. Los términos que terminan en una raíz («colecistectom», «artroscop», «laparosc», «cinecoronariograf») siguen encontrando la palabra completa.
- En la mesa de entradas, esos pedidos muestran «Requiere internación o cirugía» y el botón **«Derivar a Internaciones y Cirugías»** en lugar de Aprobar. En la consola, la lista «Antes de aprobar» no se completa («no se autoriza como ambulatorio») y el recuadro de la orden ofrece el mismo botón. Cualquier otro pedido abierto también se puede derivar.
- `POST /api/prestacional/internaciones/derivar { autorizacionId, notas }` (solo quien opera Autorizaciones, 201). `opsDerivar` crea la internación en estado **Pedido derivado**, con el paciente, la empresa, la práctica, el diagnóstico y el médico de la orden. La autorización queda con `area: 'Internaciones'` y `derivada: { en, por, internacionId, numero }`, fuera de las bandejas de Autorizaciones, y aparece en su historial del día como derivada. Un pedido ya derivado, cerrado o de Legales devuelve 409.

## 4. Internaciones y cirugías

Colección `internaciones` (solo la escribe el servidor, `modelo.SOLO_SERVIDOR`):

| Campo | Qué guarda |
|---|---|
| `numero`, `estado` | `INT-000001`…; `derivada`, `programada`, `internado`, `egresado` o `cancelada` |
| `tipo`, `urgente` | Internación clínica, Internación por urgencia, Cirugía programada o Cirugía de urgencia |
| `unidad` | Empresa del paciente: `care`, `celius` o `myc` |
| `afiliadoId`, `miembroId`, `paciente` | El integrante y una copia de sus datos (nombre, DNI, CUIL, vínculo, titular, plan, edad) |
| `prestadorId`, `sanatorio`, `sector`, `habitacion` | Dónde está: piso, UTI, unidad coronaria, neonatología o guardia |
| `medicoTratante`, `diagnostico`, `procedimiento`, `cirugia { fecha, procedimiento }` | |
| `ingreso`, `diasAutorizados`, `prorrogas[] { en, dias, motivo, por }` | Días de internación y prórrogas |
| `materiales[] { descripcion, cantidad, proveedor, estado }` | Materiales y prótesis: solicitado, autorizado, entregado o rechazado |
| `egreso { fecha, tipo, nota, por }`, `cancelacion { motivo, por }` | |
| `autorizacionId`, `origen`, `pedido` | El pedido de Autorizaciones o el aviso del sanatorio |
| `historial[] { en, por, texto }` | Cada paso con el nombre de quien lo hizo |

`POST /api/prestacional/internaciones/accion { id, accion, datos }` (solo quien opera Internaciones, o Dirección; Dirección médica recibe 403):

| Acción | Desde | Valida | Efecto |
|---|---|---|---|
| `nueva` | — | Paciente buscado por cobertura puntual, tipo, sanatorio, fecha, días y sector | Ingreso por guardia o cirugía sin pedido previo (201) |
| `programar` | derivada, programada | Fecha desde hoy, sanatorio | Cirugía programada; la autorización de origen queda aprobada por 60 días |
| `ingreso` | derivada, programada | Fecha hasta hoy, sanatorio, días (≥ 1) y sector | Internado; la autorización de origen queda aprobada |
| `prorroga` | internado | Días (1 a 60) y motivo | Suma días autorizados |
| `sector` | internado | Sector | Pase de sector y habitación |
| `editar` | abierta | Algún cambio | Médico, diagnóstico, procedimiento, sanatorio o tipo |
| `material`, `material-estado` | abierta | Descripción, estado | Materiales y prótesis |
| `egreso` | internado | Fecha entre el ingreso y hoy, tipo de egreso | Egresado, con los días de internación |
| `cancelar` | derivada, programada | Motivo | Cancelada; la autorización de origen queda rechazada con el motivo |

Días de internación (`diaInternacion`): mientras está internado, el día que cursa (el del ingreso es el día 1); con el egreso, los días que estuvo. `prorrogaVencida` avisa cuando cursa más días que los autorizados.

Pantalla `js/vistas/internaciones.js` (vista `#internaciones`): indicadores, cobertura del paciente, solapas por empresa, pestañas por estado, filtros y el legajo de cada internación con sus acciones.

### Monitor de internaciones (Dirección médica)

Vista `#internaciones-monitor`, **solo lectura**: no tiene botones de crear, editar, dar el alta ni modificar.

- `internaciones.estadisticas(db, hoy)`: internados activos, en cuidados críticos, por empresa, por sanatorio, cirugías programadas (y las de la semana), pedidos derivados, prórrogas vencidas, egresos del mes y promedio de días.
- Listado de quién está internado y dónde, con búsqueda por nombre o DNI, sanatorio u hospital, diagnóstico y empresa.

## 5. Buscador de valores y consumo por zona

Vista `#valores` (`js/vistas/valores.js`) sobre `valoresZona.analizar(db, { zona, practica, unidad, periodo, hoy })` (`js/core/valores-zona.js`). Solo lee.

- **Filtros**: zona (Todas, CABA, Zona Sur, Zona Oeste, Zona Norte, Interior: `prestacional.zonaDe`, por la zona cargada o por la localidad y el partido), práctica (`prestacional.PRACTICAS_ZONA`, con búsqueda por texto: radiografías, laboratorios, ecografías, resonancias / TAC, consultas de especialistas, kinesiología, mamografías y electrocardiogramas), empresa (Todas, Care Salud, Celius, MyC) y período (mes actual, últimos 3 o 6 meses, año).
- **Consumo**: cantidad de prácticas, gasto total y valor promedio pagado por práctica en la zona y en general. Sale de `consumosPrest`, que suma cada liquidación al aprobarse (`prestacional.consumoDeLiquidacion`): por mes, prestador y práctica, lo pagado neto de débitos y cuántas fueron de cada empresa.
- **Ranking**: los prestadores activos de la zona que atienden a esa empresa, del más económico al más caro según su **valor convenido vigente** del código de referencia de la práctica (el mismo código para todos, así la comparación es justa). Con lo derivado a cada uno en el período, la diferencia contra el promedio y la etiqueta **«Más económico en la zona»** en el primer puesto.
- **Oportunidad de ahorro**: por cada prestador, lo que se pagó de más contra el más económico **de su misma zona**, `gasto × (1 − mínimo ÷ valor)`, llevado a un mes. El mes en curso cuenta por los días transcurridos. La suma es el ahorro mensual si se deriva el volumen al más económico, o si se renegocian los demás convenios a ese valor.
- La demostración trae 13 meses de consumo y entre 4 y 7 prestadores comparables por práctica en CABA y en las tres zonas del conurbano.

## 6. Liquidación de facturas: cobertura a la fecha de la práctica

- `prestacional.coberturaEnFecha(personas, textoDeLaLinea, fecha)` identifica a la persona de cada línea por número de afiliado, CUIL/CUIT o DNI (titular o familiar) y, sin números, por nombre (si coincide con más de una, no elige). Mira el **alta y la baja del padrón**, no el token ni la credencial de hoy. La baja corre desde el día siguiente a su fecha.
- Resultados: «Activo el dd/mm/aaaa» (verde), «Baja previa — Debitar» y «Sin alta a esa fecha — Debitar» (rojo), «No identificado — Revisar» y «Sin fecha de práctica — Revisar» (gris).
- El detalle de la liquidación muestra la columna **«Cobertura a la fecha»** y el botón **«Debitar las prácticas sin cobertura»**, que debita el 100 % con el motivo «Afiliado sin cobertura a la fecha de la práctica». El listado avisa cuántas prácticas sin cobertura tiene cada liquidación abierta.
- La sección de auditorías pasa a ser **«Débitos y no conformes resueltos por Auditoría médica»**, en solo lectura para Liquidación.

## 7. Prestadores y convenios por empresa

- El prestador tiene `zona` (una de las cinco) y `unidades` (las empresas que atiende; sin dato, las tres). Cada convenio puede tener `unidad` (sin dato, vale para todas las empresas del prestador).
- La pantalla tiene solapas Todas · Care Salud · Celius · MyC (y, a la derecha, **Comparador entre empresas (IA)**: [comparador-empresas.md](comparador-empresas.md)), tarjetas por zona, alertas de la empresa elegida y la columna Convenio por empresa. Ya no muestra «Liquidaciones sin aprobar»: muestra **Convenios vigentes**.
- El legajo muestra la zona y las empresas, y las pestañas de Auditorías y Liquidaciones solo a quien ve esas áreas. Quien no puede editar valores (Liquidación, Dirección médica) ve una lista pendiente como «Valores pendientes de aprobación», sin los botones Aprobar y Rechazar.

## 8. Archivos

| Archivo | Qué tiene |
|---|---|
| `js/core/modelo.js` | Los cinco roles, áreas (`areasDe`, `veArea`, `operaArea`), `vePadronGeneral`, `veBuscadorValores`, `usaValidador` y el filtrado por área |
| `js/core/prestacional.js` | Empresas, zonas, prácticas comparables, cobertura a la fecha, historial mínimo y consumo por liquidación |
| `js/core/internaciones.js` | Derivación, acciones, internación nueva, cobertura puntual, estadísticas y padrón del sector |
| `js/core/valores-zona.js` | Consumo, ranking y ahorro por zona |
| `server/internaciones.js` | Rutas de cobertura puntual, derivación y acciones |
| `js/internaciones-servicio.js` | Las mismas operaciones contra el servidor o en la demostración |
| `js/prestacional-ui.js`, `css/prestacional.css` | Solapas por empresa, tarjeta de cobertura y estilos |
| `js/vistas/internaciones.js`, `js/vistas/valores.js` | Sector, Monitor y Buscador |
| `test/prestacional-sectores.test.js` | Pruebas de permisos, cobertura, buscador, internaciones y rutas |
