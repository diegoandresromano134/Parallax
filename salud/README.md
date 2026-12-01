# Gestión Salud · Sistema de gestión contable, administrativa y comercial

Sistema web para una empresa de salud que trabaja en **medicina prepaga**, **administración de consultorios médicos** y **venta de planes de salud**. Funciona por internet, con usuarios por área, y trae un **asistente de IA (Claude)** que consulta los datos reales de la empresa para responder preguntas, armar estadísticas, hacer cuentas y dar consejos financieros.

Es una aplicación **independiente**: tiene su propio servidor, su propia base de datos, sus propios usuarios y sus propios estilos y scripts. Todo lo que necesita está dentro de esta carpeta.

## Qué resuelve

| Necesidad | Dónde |
|---|---|
| Saber cuáles son los **gastos fijos y variables reales** de cada mes | *Fijos y variables*: matriz categoría × mes, promedios, evolución, presupuesto contra real, gastos recurrentes y **punto de equilibrio con simulador** |
| **Legajo completo** del personal con sus **recibos de haberes** adjuntos | *Legajos del personal* y *Recibos de haberes* |
| Asistente de **IA** para consultas, estadísticas, cuentas y consejos | *Asistente IA* (y botones «Analizar con IA» en cada reporte) |
| **CRM** | *CRM · Oportunidades*: embudo por etapas, actividades, seguimiento, conversión a afiliado |
| Contabilizar **facturas de gastos**, **entradas y salidas** de dinero | *Facturas de gastos* (con lectura automática de la factura por IA), *Ingresos y egresos*, *Cajas y bancos* |
| Funcionar **por internet** | Servidor Node.js con usuarios, roles, sesiones seguras y datos compartidos |

## Módulos

### Inicio
Tablero que se adapta al rol: ingresos, egresos, resultado, **siniestralidad**, saldo en cajas y bancos, deudas por cobrar y pagos próximos; gráfico de 12 meses; composición fijos/variables; flujo de fondos proyectado; indicadores comerciales y del personal; **alertas** automáticas (pagos y cobranzas vencidas, flujo negativo, siniestralidad alta, presupuesto excedido, matrículas por vencer, recibos faltantes, contratos por vencer, CRM atrasado).

### Finanzas
- **Ingresos y egresos.** Libro de caja y bancos: cobros, pagos y transferencias, con conciliación contra el extracto y exportación CSV.
- **Facturas de gastos.** Comprobantes de proveedores, servicios, impuestos y obligaciones (Factura A/B/C, recibos, notas de crédito…): período de imputación, categoría, fijo o variable, unidad de negocio, IVA y percepciones, vencimiento, adjunto PDF, pagos parciales o totales (también varios a la vez), control de duplicados y **libro IVA Compras**.
  - **Lectura con IA:** subís el PDF o la foto de la factura y el sistema completa proveedor, número, fechas, importes y categoría. Siempre se revisa antes de guardar.
- **Ventas y cobranzas.** Cuotas de afiliados y planes corporativos, cargos de consultorios y otros ingresos; **generación mensual de cuotas** según plan y edades; cobros (individuales o masivos, por ejemplo una acreditación de débito automático); deudores con antigüedad de saldos y **aviso de deuda por WhatsApp**; **libro IVA Ventas**.
- **Fijos y variables.** Matriz de gastos por categoría y mes con mapa de calor, presupuesto mensual contra real, **gastos recurrentes** (alquiler, servicios, seguros, honorarios…) que se registran cada mes con un clic, y **punto de equilibrio**: margen de contribución, cobertura de fijos, cápitas necesarias para cubrir la estructura y simulador «qué pasaría si».
- **Cajas y bancos.** Saldo de cada cuenta, saldo conciliado y evolución del saldo total.
- **Proveedores.** Padrón con CUIT, condición frente al IVA, datos bancarios y cuenta corriente.
- **Reportes.** Estado de resultados mensual (devengado) con apertura por categoría, resultado por unidad de negocio, flujo de fondos percibido y proyectado por semana, e indicadores (siniestralidad, margen, rentabilidad, morosidad). Todo exportable.

### Personal
- **Legajos.** Datos personales, contacto de emergencia, grupo familiar, contratación (modalidad, convenio, categoría, carga horaria, ingreso, egreso), remuneración y **costo total para la empresa**, formación y **matrícula profesional con vencimiento**, licencias, **vacaciones según antigüedad (LCT, art. 150)**, historial de novedades (altas, aumentos, cambios de puesto) y documentación adjunta.
- **Recibos de haberes.** Un recibo por persona y período (mensual, SAC, vacaciones, liquidación final) con bruto, aportes, neto, contribuciones y costo, calculados con las tasas configuradas y corregibles con el recibo real. **PDF adjunto** a cada recibo; **subida masiva** de PDFs que reconoce a cada persona por DNI, CUIL, legajo o apellido en el nombre del archivo; control de firma; y **contabilización** del mes en gastos (haberes netos y cargas sociales F.931) para que el costo entre en el resultado y en el flujo de fondos.

### Comercial
- **CRM.** Tablero por etapas con arrastrar y soltar (nuevo, contactado, cotización, negociación, ganado, perdido), lista, valor mensual y pipeline ponderado, asesor, próxima acción con fecha, historial de actividades (llamadas, WhatsApp, reuniones, cotizaciones), motivos de pérdida, meta mensual de cápitas y **alta del afiliado** desde la oportunidad ganada.
- **Afiliados.** Padrón de titulares, grupos familiares y convenios corporativos; cuota calculada por **franja de edad** con bonificaciones; altas, bajas con motivo, suspensiones; cuenta corriente y deuda.
- **Planes de salud.** Catálogo con cobertura, copagos, IVA y precios por edad; actualización masiva de precios por porcentaje.
- **Consultorios.** Consultorios y profesionales: alquiler mensual, por módulos o porcentaje; horarios; contratos y vencimientos; ingresos y deuda de cada profesional.

### Organización
- **Agenda y tareas.** Todo lo que vence en un solo lugar (pagos, cobranzas, matrículas, contratos, seguimientos del CRM) y tareas del equipo.
- **Configuración.** Datos de la empresa y su documentación; categorías **fijas o variables** y presupuesto; unidades de negocio; tasas de aportes y contribuciones; alertas; **usuarios y roles**; **registro de actividad**; estado y uso del asistente; respaldo, restauración y vaciado de la base.

## Asistente de IA (Claude)

- **Qué hace:** responde preguntas en lenguaje natural sobre la empresa, compara meses, calcula promedios, márgenes y punto de equilibrio, proyecta la caja, simula escenarios (aumento de cuotas, baja de siniestralidad, nueva contratación) y da recomendaciones priorizadas por impacto en pesos.
- **Cómo:** usa 18 herramientas de **solo lectura** sobre la base (resultado del mes, evolución, fijos y variables, presupuesto, comprobantes, movimientos, deudas, flujo proyectado, proveedores, simulador, personal, legajos, haberes, comercial, afiliados, CRM, consultorios y alertas). Las cifras salen del mismo motor de cálculo que las pantallas.
- **Permisos:** cada usuario solo puede consultar los módulos de su rol (por ejemplo, Comercial no ve haberes). El servidor lo verifica aunque el modelo pida otra herramienta.
- **Privacidad:** la clave de la API queda en el servidor. A la API se envían la pregunta y los resultados de las herramientas que se usan, no la base completa. El bucle del agente corre en tu servidor y las conversaciones se guardan ahí (cada usuario puede borrarlas).
- **Modelo:** `claude-opus-5-5` por defecto, con respuestas en tiempo real (streaming), caché de instrucciones y reintento automático en otro modelo si el principal declina una consulta.

## Roles

| Rol | Finanzas | Personal | Comercial | Modifica | Usuarios y configuración |
|---|---|---|---|---|---|
| Dirección y administración | ✔ | ✔ | ✔ | ✔ | ✔ |
| Contabilidad y finanzas | ✔ | ✔ | ✔ | ✔ | — |
| Recursos humanos | — | ✔ | — | ✔ | — |
| Comercial y ventas | — | — | ✔ | ✔ | — |
| Solo lectura | ✔ | — | ✔ | — | — |

El servidor envía a cada usuario solo los datos de sus módulos y rechaza cualquier cambio fuera de ellos. Los archivos adjuntos siguen el mismo permiso (un recibo de haberes solo lo descarga quien ve Personal).

## Instalación y uso

Requiere [Node.js](https://nodejs.org) 20 o superior.

```bash
cd salud
npm install                      # instala el SDK de Claude (@anthropic-ai/sdk)
SALUD_ADMIN_PASSWORD='una-clave-larga' ANTHROPIC_API_KEY='sk-ant-…' npm start
```

Entrá a `http://localhost:3100`. Si no definís `SALUD_ADMIN_PASSWORD`, el servidor crea el usuario `admin` con una contraseña aleatoria y la muestra **una sola vez** en la consola. La base arranca vacía: desde *Configuración → Datos y respaldo* podés cargar los datos de demostración para conocer el sistema y después vaciarla para empezar con los datos reales.

### Variables de entorno

| Variable | Para qué | Por defecto |
|---|---|---|
| `PORT` | Puerto | `3100` |
| `SALUD_DATA_DIR` | Carpeta de datos (base, usuarios, archivos, conversaciones, respaldos) | `salud/data` |
| `SALUD_ADMIN_USER` / `SALUD_ADMIN_PASSWORD` | Usuario de dirección inicial | `admin` / aleatoria |
| `SALUD_COOKIE_SECURE` | `1` para cookie segura (obligatorio con HTTPS) | — |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude ([console.anthropic.com](https://console.anthropic.com)) para activar el asistente | — |
| `SALUD_IA_MODELO` | Modelo de Claude | `claude-opus-5-5` |
| `SALUD_IA_ESFUERZO` | Profundidad de razonamiento: `low`, `medium`, `high`, `xhigh`, `max` | `medium` |

### Modo demostración (sin servidor)

Publicando esta carpeta en un servidor estático cualquiera (por ejemplo GitHub Pages) y abriendo `index.html`, el sistema funciona con datos de ejemplo guardados en el navegador y permite entrar con cada rol para ver qué muestra a cada área. El asistente de IA necesita el servidor.

### Publicarlo en internet

Sirve cualquier proveedor que ejecute Node.js (VPS, Render, Railway, Fly.io…):

1. **HTTPS** y `SALUD_COOKIE_SECURE=1`.
2. `SALUD_DATA_DIR` en un **disco persistente**.
3. **Copias de seguridad** de esa carpeta. El servidor guarda además una copia diaria automática de la base (últimos 30 días) en `respaldos/`, y Dirección puede descargar un respaldo desde *Configuración*.

La carpeta de datos está excluida del repositorio: ahí viven datos personales, contraseñas cifradas y archivos.

## Seguridad

- Contraseñas cifradas con scrypt, sesión en cookie `HttpOnly` y `SameSite=Strict`, límite de intentos de ingreso.
- Permisos por rol verificados en el servidor para datos, operaciones, archivos y herramientas del asistente.
- Protección contra CSRF (mismo origen), política de seguridad de contenido (CSP) y encabezados de seguridad.
- Solo se publican las páginas, estilos, scripts e imágenes de la aplicación: nunca la base, el servidor, las pruebas ni las dependencias.
- **Registro de actividad** de ingresos, altas, modificaciones, bajas, descargas de archivos y consultas al asistente.

## Criterios contables

- **Devengado** (resultado, fijos y variables): cada comprobante se imputa al mes al que corresponde.
- **Percibido** (caja): los movimientos reales de dinero.
- Si la empresa es Responsable Inscripta, el resultado se calcula **sin IVA** ni percepciones.
- **Siniestralidad** = costo prestacional (prestaciones, medicamentos, honorarios médicos) ÷ ingresos por cuotas.
- **Punto de equilibrio** = gastos fijos ÷ (1 − gastos variables ÷ ingresos).

Las tasas de aportes y contribuciones, las alícuotas de IVA de los planes y los criterios de imputación son **configurables**: validalos con tu estudio contable.

## Marco legal (Argentina) · revisalo con tu asesor

| Tema | Norma | Qué implica |
|---|---|---|
| Datos personales y de salud | Ley 25.326 | Los datos de salud son **sensibles**. Informá a los titulares, limitá el acceso por rol (el sistema lo hace) e inscribí la base ante la AAIP si corresponde. |
| Medicina prepaga | Ley 26.682 y normas de la SSS | Registro en la Superintendencia de Servicios de Salud (RNEMP), aumentos de cuotas autorizados, padrones. |
| Contrato de trabajo | LCT 20.744 | Vacaciones (art. 150), recibos (arts. 138 a 146) y conservación de la documentación del legajo. |
| Facturación | RG 4291, RG 5616 y normas de ARCA | Los comprobantes del sistema son internos; la factura electrónica se emite por ARCA (podés anotar su número en cada comprobante). |

## Estructura

```
salud/
  index.html · panel.html       Ingreso y panel
  css/base.css                  Tokens (colores, tipografía), botones, formularios, badges y avisos
  css/panel.css                 Estructura del panel: menú, barra superior, tablas, ventanas, fichas
  css/salud.css                 Componentes del sistema: gráficos, matriz, CRM, legajo, asistente
  img/icono.svg                 Ícono de la aplicación
  js/lib/util.js                Formatos es-AR, fechas, CSV, validación de CUIT
  js/lib/iconos.js              Íconos SVG
  js/lib/ui.js                  Ventanas, formularios, tablas, indicadores y pestañas
  js/core/modelo.js             Colecciones, módulos, roles, permisos y configuración inicial
  js/core/calculos.js           Motor de cálculos (navegador, servidor y asistente)
  js/core/demo.js               Datos de demostración (12 meses, empresa ficticia)
  js/core/datos.js              Datos, sesión y archivos en el navegador (servidor o demo)
  js/ayudantes.js · graficos.js Formatos, adjuntos, Markdown y gráficos SVG
  js/vistas/                    Pantallas (inicio, finanzas, personal, comercial, IA, configuración)
  js/app.js                     Enrutador y armazón
  server/server.js              Servidor (Node.js)
  server/agente.js              Asistente de IA: herramientas, bucle con streaming y lectura de facturas
  test/                         Pruebas (npm test)
```

Para llevarla a otro repositorio o a otro servidor alcanza con copiar esta carpeta (sin `data/` ni `node_modules/`).
