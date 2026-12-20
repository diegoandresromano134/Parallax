# Prestadores y convenios · Comparador entre empresas (IA)

Documento técnico de la solapa **«Comparador entre empresas (IA)»** de Prestadores y convenios: cruza a los prestadores que tienen convenio con 2 o con las 3 empresas del grupo (Care Salud, Celius y MyC), compara lo que paga cada una práctica por práctica, estima el ahorro si las más caras igualan el mejor valor ya negociado y arma la propuesta para pedir la equiparación.

Los convenios, las listas de valores y su aprobación están en [prestacional-convenios.md](prestacional-convenios.md); los cinco sectores del bloque y el Buscador de valores por zona, en [prestacional-sectores.md](prestacional-sectores.md).

## 1. Dónde está y quién lo usa

- **Ubicación:** en la barra de solapas de empresas de Prestadores y convenios (`Todas · Care Salud · Celius · MyC`), a la derecha de MyC. Es un enlace a `#prestadores-comparador` (sub-ruta `comparador` de `js/vistas/prestadores.js`). La cabecera de la pantalla (título, «Buscador de valores por zona», «Exportar» y «+ Nuevo prestador») queda igual; en esta solapa, «Exportar» baja la comparación visible en `comparador-entre-empresas.csv`. Desde el comparador, cada solapa de empresa vuelve al listado con esa empresa elegida.
- **Permisos** (`js/core/modelo.js`, `COMPARADOR_ROLES`):

| Rol | Ve | Opera (cambia el estado y genera la propuesta) |
|---|---|---|
| Prestadores y convenios (`prestaciones`) | ✔ | ✔ |
| Dirección y administración (`admin`) | ✔ | ✔ |
| Dirección médica / Auditoría médica (`medico`) | ✔ (desde su menú, en solo lectura) | — |
| Los demás | — | — |

`modelo.veComparadorEmpresas(rol)`, `modelo.operaComparadorEmpresas(rol)` y `modelo.puedeEscribir(rol, 'renegociaciones')`. El servidor manda la colección `renegociaciones` solo a quienes ven el comparador (`modelo.filtrar`); para el resto llega vacía. En el menú de Dirección médica figura «Comparador entre empresas (IA)» debajo del Buscador de valores.

## 2. Qué compara

Núcleo: `js/core/comparador-empresas.js` (`SALUD.comparadorEmpresas` en el navegador, `require` en Node). Todo se calcula con `analizar(db, { hoy, zona, texto })`.

- **Prestador compartido:** activo (no de baja ni del directorio) y con **convenio vigente** (`vigente`, `por vencer` o `renovado`) con 2 o 3 empresas. Un contrato con `unidad` vale para esa empresa; uno sin `unidad`, para todas las que atiende el prestador (`prestacional.unidadesDe`).
- **Lo que paga cada empresa por un código:** su **lista propia** aprobada y vigente (una lista de valores con `unidad`) o, si no tiene, la **lista general** del prestador. `valorEmpresa(db, prestadorId, empresa, código, fecha)`; la ayuda de cada celda dice de dónde sale (`fuenteValor`).
- **Las listas propias las lee solo el comparador.** `prestacional.listasDe` devuelve solo las generales (sin `unidad`), así que la liquidación de facturas, el Buscador de valores por zona y el legajo del prestador siguen usando la lista general, como antes. `prestacional.listasEmpresaDe(db, prestadorId, empresa)` devuelve las propias.
- **Por cada código** que el prestador tiene en alguna de esas listas, con valor en al menos 2 empresas:
  - **Mejor valor** (`min`) y las empresas que lo tienen (`ref`, la «empresa referencia»).
  - **Brecha máxima** = valor más alto − mejor valor, en $ y en % del mejor valor. Nivel: `sin` (sin diferencia), `ambar` (menos del 15 %) o `rojo` (desde el 15 %, `UMBRAL_ROJO`).
  - **Empresas más caras** (`caras`): cuánto pagan de más (en $ y %), su volumen y su ahorro.
- **Volumen:** lo que derivó cada empresa a ese prestador y código, promedio de los **últimos 6 meses completos** (`MESES_VOLUMEN`), de `consumosPrest`: las filas de una práctica comparable cuentan en su código de referencia; las que traen código propio (como los días de internación), en ese código.
- **Ahorro mensual:** para cada empresa más cara, (su valor − mejor valor) × su volumen mensual. Lo que ya figura como **Equiparado** no suma al ahorro pendiente: queda como «ya acordado». Sin consumo registrado, la diferencia se muestra igual y el ahorro no se estima.

## 3. La pantalla

1. **Tarjetas de resumen:** *Prestadores compartidos* (con convenio en 2 o más empresas, cuántos con las tres y cuántos con diferencias), *Prácticas con diferencia de valor* (de cuántas comparadas, y cuántas pendientes, en negociación y equiparadas) y *Ahorro mensual estimado* (con el anual y lo ya acordado).
2. **Filtros:** buscador por prestador, localidad, práctica o código (con o sin puntos, sin importar mayúsculas ni tildes), zona (Todas, CABA, Zona Sur, Zona Oeste, Zona Norte, Interior) y el interruptor **«Mostrar solo valores con diferencia»**, activado por defecto. Con el interruptor apagado aparecen también los valores iguales y los ya equiparados.
3. **«Oportunidades detectadas por IA»:** un desplegable por prestador con diferencias pendientes, del que más ahorra al que menos. Cada uno dice qué empresa tiene el valor de referencia, la frase de cada práctica («Celius paga $ 8.500 por Hemograma completo (66.01.01), mientras Care Salud paga $ 11.200 (+31,8 %) y MyC paga $ 10.400 (+22,4 %).»), la recomendación de equiparación («Pedir que Care Salud y MyC bajen a $ 8.500, el valor que ya tiene Celius. Care Salud ahorraría … por mes (… prácticas mensuales) y MyC …») y el ahorro por empresa. Es un análisis automático y orientativo: no cambia valores ni convenios; decide Prestadores y convenios.
4. **Tabla comparativa** (de a 40 filas, con «Mostrar más»): Prestador y zona · Práctica / Nomenclador · Valor Care Salud · Valor Celius · Valor MyC (el más barato en verde, los más caros con su % en ámbar o rojo; «—» si esa empresa no tiene convenio o valor) · **Mejor valor (empresa referencia)** en verde · **Brecha máxima ($ y %)** en ámbar o rojo, con el ahorro mensual · **Estado de renegociación**. En el celular, cada fila se apila en una tarjeta.
5. **Estado de renegociación, en un clic:** Pendiente → En negociación → Equiparado → Pendiente. El botón muestra quién hizo el último cambio y cuándo. Si figura Equiparado pero la lista nueva todavía no se cargó (la brecha sigue), aparece «Acordado: falta cargar la lista nueva». Dirección médica ve el estado sin el botón.

## 4. Propuesta de negociación

El botón **«Generar propuesta / argumento de negociación IA»** de cada oportunidad abre una ventana con:

- **Mail al prestador**, editable y listo para copiar: el valor de referencia vigente dentro del grupo por cada práctica, la brecha, el volumen combinado de las tres empresas («les derivamos unas … prácticas por mes …, unas … por año») y el pedido de equiparar desde el primer día del mes siguiente. **No menciona el ahorro del grupo.**
- **«Argumentos para la reunión»**: cinco puntos (referencia, brecha, volumen combinado, pedido concreto y aumentos futuros negociados una sola vez para las tres empresas), con «Copiar argumentos».
- **«Solo para uso interno»**: el ahorro estimado por mes y por año, y por empresa.
- **«Mejorar la redacción con IA»** (solo donde hay IA disponible, como el simulador en claude.ai): Claude reescribe el mail con `pedidoRedaccion` y la nueva versión se acepta solo si `verificarRedaccion` confirma que tiene **exactamente** los mismos montos y porcentajes, y ningún número nuevo. Si no, queda el borrador original con los números exactos.

`propuesta(db, prestadorId, { hoy, usuario, analisis })` devuelve `{ mail, puntos, textoPuntos, interno, desde, volumen, volumenTotal, ahorroMes, ahorroAnual, porEmpresa }`, o `null` si no queda nada para negociar.

## 5. Datos: colección `renegociaciones`

Un registro por prestador y código (`claveReneg`):

```js
{ id, prestadorId, codigo, descripcion,
  estado: 'pendiente' | 'negociacion' | 'equiparado',
  actualizadoPor, actualizadoEn, creadoEn,
  historial: [{ estado, por, en, nota }] }
```

- Sin registro, una práctica con diferencia está **Pendiente**; el primer clic crea el registro en **En negociación**. `opsEstado(db, { prestadorId, codigo, estado?, usuario, nota })` arma las operaciones (`insert` o `update`).
- **Control del servidor** (`validarOp`, en la vía genérica `/api/ops` de `server/server.js`): no se borra (ni Dirección); una sola por prestador y código; solo se cambia el estado; cada cambio suma **una** entrada al historial sin tocar las anteriores (una entrada anterior reescrita se descarta); **quién y cuándo los pone el servidor**, con el usuario de la sesión, aunque el navegador mande otra cosa.
- En el modo demostración (simulador) las mismas operaciones se aplican en el navegador.

## 6. Datos de ejemplo

`comparadorDemo` (`js/core/demo.js`, versión de datos 20) agrega listas propias de cada empresa a 13 prestadores compartidos, con diferencias reales en consultas, radiografías, laboratorios (hemograma), ecografías, kinesiología, resonancias, mamografías y días de internación y de terapia intensiva (con su consumo mensual por código). Hay 3 casos en negociación y 2 ya equiparados (sin diferencia: los esconde «Mostrar solo valores con diferencia»).

## 7. Archivos

| Archivo | Qué tiene |
|---|---|
| `js/core/comparador-empresas.js` | Convenios por empresa, valores, volumen, comparación, oportunidades, frases, propuesta, control de la redacción y del estado |
| `js/core/prestacional.js` | `listasDe` (solo las generales) y `listasEmpresaDe` (las propias de una empresa) |
| `js/core/modelo.js` | `renegociaciones`, `COMPARADOR_ROLES`, `veComparadorEmpresas`, `operaComparadorEmpresas`, permisos y filtrado |
| `server/server.js` | Control de cada escritura de `renegociaciones` y su etiqueta en la bitácora |
| `js/comparador-ui.js` | La solapa: tarjetas, filtros, oportunidades, tabla, estado en un clic, propuesta y exportación |
| `js/prestacional-ui.js`, `js/vistas/prestadores.js`, `panel.html`, `css/prestacional.css` | La solapa en la barra de empresas, la sub-ruta, el acceso de Dirección médica y los estilos |
| `js/core/demo.js` | Los datos de ejemplo del comparador |
| `test/comparador-empresas.test.js` | Pruebas del cálculo, el estado, la propuesta, los permisos, los datos de ejemplo, la solapa y el servidor |
