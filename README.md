# PARALLAX · Coworking corporativo

> **¿Por dónde empiezo?** Abrí `centro.html` (o corré `npm run demo` y entrá a http://localhost:8080). Reúne el panel de administración del coworking, la contabilidad, el sitio de ventas, el Área de Miembros y el simulador, todo con datos de ejemplo.

Aplicación web de PARALLAX, coworking de alto nivel dedicado a la provisión de infraestructura y servicios compartidos corporativos. Tiene tres interfaces:

| Interfaz | Archivo | Para quién |
|---|---|---|
| **Sitio público** | `index.html` | Personas y profesionales que todavía no conocen el coworking |
| **Área de Miembros** | `ingresar.html` → `miembros.html` | Clientes de PARALLAX, que ingresan con usuario y contraseña, como en un club |
| **Panel de Gestoría** | `ingresar.html` → `gestoria.html` | Equipo de administración de PARALLAX |
| **PARALLAX Suite · Landing de ventas** | `suite.html` | Dueños de coworking que pueden suscribirse al software (SaaS) |
| **PARALLAX Suite · Panel SaaS** | `suite.html` → `suite-panel.html` | Dueño de cada coworking suscripto (multi-tenant) |

## Dos formas de usarla

### 1. Demostración (sin instalar nada)

Abrí `index.html` en el navegador. Todo funciona, pero los datos quedan **solo en ese navegador** y el inicio de sesión es ilustrativo (no es seguro). Usuarios de prueba:

| Rol | Usuario | Contraseña |
|---|---|---|
| Administración | `admin` | `parallax` |
| Miembro | `CL-0005` (o cualquier número de cliente de la demo) | `demo1234` |

### 2. Servidor (uso real)

Hace falta [Node.js](https://nodejs.org) 18 o superior. No requiere instalar dependencias.

```bash
PARALLAX_ADMIN_PASSWORD='una-clave-segura' npm start
# o bien: node server/server.js
```

Después entrá a `http://localhost:3000`. Si no definís `PARALLAX_ADMIN_PASSWORD`, el servidor crea el usuario `admin` con una contraseña aleatoria y la muestra **una sola vez** en la consola.

Con el servidor en marcha:

- Las contraseñas se guardan cifradas (scrypt) y la sesión viaja en una cookie `HttpOnly`.
- Los datos son los mismos para todos los dispositivos: recepción, administración y miembros.
- Cada miembro recibe solo su propia información y sus propios documentos.
- Los contratos firmados y demás archivos adjuntos se guardan en el servidor.
- Las consultas del sitio público llegan al panel desde cualquier dispositivo.
- Los intentos de ingreso tienen límite, para frenar ataques de fuerza bruta.

| Variable | Para qué sirve | Valor por defecto |
|---|---|---|
| `PORT` | Puerto | `3000` |
| `PARALLAX_DATA_DIR` | Carpeta de datos (base, usuarios, archivos) | `./data` |
| `PARALLAX_ADMIN_USER` | Usuario administrador inicial | `admin` |
| `PARALLAX_ADMIN_PASSWORD` | Contraseña inicial del administrador | se genera y se muestra en la consola |
| `PARALLAX_COOKIE_SECURE` | `1` para marcar la cookie como segura (obligatorio con HTTPS) | — |
| `ARCA_CUIT` · `ARCA_CERT` · `ARCA_KEY` · `ARCA_PUNTO_VENTA` | Factura electrónica (ver más abajo) | — |
| `ARCA_PRODUCCION` | `1` para facturar en producción | homologación |

**Para publicarla en internet** sirve cualquier proveedor que ejecute Node.js (un VPS, Render, Railway, Fly.io, etc.). Hay tres requisitos:

1. Servirla por **HTTPS** y definir `PARALLAX_COOKIE_SECURE=1`.
2. Que la carpeta `PARALLAX_DATA_DIR` esté en un **disco persistente**.
3. Hacer **copias de seguridad** de esa carpeta. También podés descargar un respaldo desde *Configuración → Datos y respaldo*.

La carpeta `data/` está excluida del repositorio a propósito: ahí viven los datos personales y las contraseñas cifradas.

## PARALLAX Suite (SaaS multi-tenant)

El mismo sistema de Gestoría de PARALLAX, empaquetado para vender suscripciones mensuales a otros dueños de coworking. Abrí `suite.html`.

### Landing de ventas (`suite.html`)

Hero, el problema, la solución (Gestoría de contratos, control exacto de utilería, facturación AR conectada, registro de accesos), caso de éxito PARALLAX, precios, preguntas frecuentes y tres diálogos: **demostración**, **prueba gratuita** (alta de un coworking nuevo) e **ingreso**.

| Plan | Precio | Incluye |
|---|---|---|
| **Base** | $0/mes | Hasta 5 abonos de membresía, Gestoría básica en pantalla, resumen con marca de agua, sin exportación contable |
| **Ejecutivo** | USD 15 / ARS 20.000 por mes | Locatarios ilimitados, historial completo, facturación AFIP activada, exportación a Excel/CSV, soporte y Asesoría técnica, panel «White Label» con logo propio |

### Panel SaaS (`suite-panel.html`)

Es el Panel de Gestoría completo de PARALLAX (legajos, inventario, check-in/check-out, reservas, contratos con firma electrónica, consumos, gastos, cobros), más:

- **Datos aislados por cuenta (tenant).** Cada suscriptor tiene su propio espacio de datos, usuarios y archivos (`PLX_NS`, ver `store.js` y `backend.js`).
- **Cierre Mensual** (`#cierre`). Por locatario, en tres pasos: resumen de gastos numerado → factura ARCA/AFIP → archivo contable (CSV). «Cerrar el mes» hace los pasos pendientes de todos.
- **Suscripción y marca** (`#suscripcion`). Plan, estado, comparativa, historial de pagos, **White Label** (nombre y logo propios en el panel, los resúmenes y los contratos) y consultas a Asesoría técnica.
- **Estado de la suscripción: Activa / Trial / Impaga.** Un banner informa el estado y avisa que, si no se abonan los USD 15, se suspenderá la Gestoría del panel. En estado **Impaga** (o prueba vencida) el panel queda bloqueado hasta regularizar o pasar al Plan Base.
- **Límites del Plan Base.** Máximo de 5 abonos vigentes, historial de 3 meses, resúmenes con marca de agua, sin exportación CSV y sin factura AFIP; cada límite ofrece pasar al Plan Ejecutivo.
- **Prueba gratuita** de 14 días con todas las funciones del Plan Ejecutivo.

Cuentas de demostración (contraseña `demo1234`, o con un clic desde «Ver el panel en funcionamiento»):

| Cuenta | Email | Plan · Estado |
|---|---|---|
| Parallax Coworking | `demo@parallax.example` | Ejecutivo · Activa, con aviso de cobro próximo |
| Nodo Norte Cowork | `base@nodonorte.example` | Base · Activa |
| Estudio Delta | `trial@estudiodelta.example` | Ejecutivo · Trial (quedan pocos días) |
| Faro Hub | `impago@farohub.example` | Ejecutivo · Impaga (panel bloqueado) |

Dentro del panel, el selector **Simular** del banner cambia el estado de una cuenta de demostración para ver cada caso.

### Dos modos: demostración y servidor Suite

| | Demostración (abrir `suite.html`) | Servidor Suite (`PARALLAX_MODE=suite`) |
|---|---|---|
| Registro e ingreso | Simulados, en el navegador | Reales: cuenta por coworking, contraseña cifrada (scrypt), cookie `HttpOnly` |
| Datos | En el navegador | En el servidor, **una carpeta aislada por cuenta** |
| Cobro de la suscripción | Simulado | **Mercado Pago** (débito mensual) con webhook firmado |
| Facturación AFIP | Simulada (sin CAE) | **CUIT, certificado y punto de venta propios de cada cuenta** |
| Suspensión por impago y límites del Plan Base | En la pantalla | **También en el servidor** (HTTP 402 / 403) |

## Servidor Suite (multi-tenant)

```bash
PARALLAX_MODE=suite \
SUITE_SECRET='una-clave-larga-y-secreta' \
SUITE_BASE_URL='https://suite.tudominio.com' \
MP_ACCESS_TOKEN='APP_USR-…' \
MP_WEBHOOK_SECRET='…' \
npm run start:suite
```

Requiere Node.js 18+ y `openssl` instalado (firma de los pedidos a ARCA y generación de claves). Sin dependencias npm.

| Variable | Para qué sirve |
|---|---|
| `PARALLAX_MODE=suite` | Activa el modo multi-tenant |
| `PARALLAX_DATA_DIR` | Carpeta de datos (disco persistente). Cada cuenta vive en `suite/cuentas/<id>/` |
| `SUITE_SECRET` | Clave con la que se **cifran las claves privadas de ARCA** (AES-256-GCM). Si falta, se genera en `suite/secreto.key`. **Guardala aparte de los respaldos**: sin ella no se pueden descifrar las claves |
| `SUITE_BASE_URL` | URL pública con HTTPS; se usa como retorno del pago |
| `SUITE_PRECIO_ARS` | Precio mensual del Plan Ejecutivo (por defecto 20000) |
| `MP_ACCESS_TOKEN` | Access token de tu aplicación de Mercado Pago |
| `MP_WEBHOOK_SECRET` | Clave secreta de los webhooks de Mercado Pago |
| `PARALLAX_COOKIE_SECURE=1` | Obligatorio con HTTPS |
| `MAIL_URL` · `MAIL_FROM` | Correo saliente (ver «Correo» más abajo) |

### Aislamiento entre cuentas

- Cada suscriptor tiene su carpeta (`db.json`, `usuarios.json`, `archivos/`). La cuenta sale **de la sesión del servidor**, nunca de un dato que mande el navegador.
- El dueño ingresa con su email. Los locatarios ingresan por `ingresar.html?cuenta=<slug>` (el enlace aparece en *Suscripción y marca*) con el usuario de su legajo.
- Las claves privadas de ARCA se guardan cifradas y no se envían nunca al navegador.

### Cobro con Mercado Pago

1. Creá una aplicación en [Mercado Pago Developers](https://www.mercadopago.com.ar/developers) y copiá el **Access token** (`MP_ACCESS_TOKEN`).
2. En *Tu aplicación → Webhooks* configurá la URL `https://TU-DOMINIO/api/suite/webhook/mercadopago`, con el evento **Planes y suscripciones** (y el de pagos de suscripción). Copiá la **clave secreta** (`MP_WEBHOOK_SECRET`).
3. Probá primero con credenciales y usuarios de **prueba** de Mercado Pago, y recién después pasá a producción.

Cómo funciona: «Activar Plan Ejecutivo» crea una *suscripción* (`/preapproval`) de $20.000 ARS por mes y lleva al dueño a Mercado Pago para autorizarla. Mercado Pago avisa por webhook; el servidor **valida la firma `x-signature` y vuelve a consultar el estado a la API** antes de cambiar nada (un aviso falso no activa cuentas). Si el cobro falla o la suscripción se cancela o pausa, la cuenta pasa a *Impaga* y el panel se bloquea. Hay 3 días de gracia sobre el próximo cobro.

> Mercado Pago cobra en la moneda de la cuenta vendedora (ARS en Argentina). Los **USD 15** son una referencia comercial; el débito real es el valor en pesos de `SUITE_PRECIO_ARS`.

### Facturación AFIP/ARCA por cuenta

Cada dueño conecta **su** CUIT desde *Suscripción y marca → Facturación AFIP / ARCA* (Plan Ejecutivo):

1. **Datos fiscales:** CUIT, razón social, punto de venta y entorno. El servidor genera la clave privada y el pedido de certificado (CSR); el dueño lo descarga.
2. **Certificado:** en ARCA, *Administración de Certificados Digitales* → subir el CSR y descargar el `.crt`; en el *Administrador de Relaciones de Clave Fiscal* asociarlo al servicio **wsfe**; dar de alta un punto de venta *Factura electrónica · Web Services*. Pegar el certificado en el panel (el servidor verifica que corresponda a la clave y que no esté vencido).
3. **Probar la conexión:** autentica contra ARCA y comprueba que el punto de venta exista y esté habilitado.

Desde ahí, *Cierre Mensual → Cerrar* factura con el CUIT, el certificado y el punto de venta de esa cuenta. Empezá siempre en **homologación** (certificado de testing) antes de pasar a producción.

### Pruebas

```bash
npm test      # 38 pruebas (24 del servidor, 14 de contabilidad): aislamiento, suscripción, webhook firmado, bloqueo, plan Base, ARCA por cuenta, correo, recuperación de contraseña, factura propia y copias de seguridad
```

Las pruebas levantan el servidor real y **simulan** Mercado Pago, ARCA y el servidor de correo (SMTP) con servidores locales (también verifican que el pedido a ARCA esté firmado con el certificado de la cuenta). **No prueban contra los servicios reales**: antes de salir a producción hay que hacer una prueba de punta a punta con la cuenta de prueba de Mercado Pago y con homologación de ARCA.

### Correo: confirmación de email y recuperación de contraseña

- Al registrarse, el dueño recibe un enlace para **confirmar su email** (vale 7 días). Sin confirmarlo puede usar la prueba gratuita, pero **no puede activar el Plan Ejecutivo ni conectar ARCA**.
- «¿Olvidaste tu contraseña?» envía un enlace de **1 hora y de un solo uso**. La respuesta es la misma exista o no la cuenta (no permite averiguar quién está registrado), y al cambiar la contraseña **se cierran todas las sesiones abiertas**.
- Los enlaces se guardan solo como hash; con límites de pedidos por IP y por email.

Se configuran con `MAIL_URL` (`smtps://usuario:clave@smtp.proveedor.com:465` o `smtp://…:587` con STARTTLS) y `MAIL_FROM`. Sirve cualquier proveedor SMTP (Amazon SES, Brevo, Mailgun, SendGrid, Google Workspace, el correo del hosting). **Sin `MAIL_URL` los correos no se envían**: se escriben en la consola y en `DATA_DIR/suite/correos.log`, para probar sin configurar nada.

### Facturación propia del servicio

Cada cobro acreditado de Mercado Pago genera un comprobante en la cuenta del suscriptor (`FS-0001`…). El suscriptor carga sus **datos fiscales** (CUIT, razón social, condición frente al IVA) en *Suscripción y marca → Facturas de tu suscripción*; entonces el servidor emite la **factura electrónica con el CUIT, el certificado y el punto de venta del operador** (A si el suscriptor es Responsable Inscripto, B en otro caso), la guarda con su CAE y se la envía por email. Si falta algo, queda pendiente y se reintenta sola cada hora.

| Variable | Para qué sirve |
|---|---|
| `SUITE_ARCA_CUIT` · `SUITE_ARCA_CERT` · `SUITE_ARCA_KEY` · `SUITE_ARCA_PUNTO_VENTA` | CUIT, certificado, clave y punto de venta **del operador** (quien vende PARALLAX Suite) |
| `SUITE_ARCA_PRODUCCION=1` | Facturar en producción (por defecto, homologación) |
| `SUITE_EMISOR_IVA` | Condición del operador (por defecto «Responsable Inscripto»; con «Monotributo» emite Factura C sin IVA) |
| `SUITE_IVA` | Alícuota incluida en el precio (21) |

El precio del plan se toma **con IVA incluido**. Es el mismo mecanismo de ARCA que usan los suscriptores, con las credenciales del operador: para obtenerlas se siguen los mismos pasos de «Facturación AFIP/ARCA por cuenta», con el CUIT del operador.

### Copias de seguridad

El servidor hace una copia **cada 24 horas** de toda la carpeta de datos (`.tar.gz`, cifrada con AES-256-GCM si definís `BACKUP_PASSPHRASE`) y conserva las últimas 14.

| Variable | Para qué sirve |
|---|---|
| `BACKUP_PASSPHRASE` | Contraseña de cifrado de las copias (muy recomendado; sin ella se guardan sin cifrar y el servidor lo avisa) |
| `BACKUP_DIR` | Destino (por defecto `DATA_DIR/respaldos`) |
| `BACKUP_EVERY_HOURS` | Frecuencia (24; `0` desactiva) |
| `BACKUP_KEEP` | Cuántas conservar (14) |
| `BACKUP_HOOK` | Comando que recibe la ruta de cada copia: sirve para **llevarla fuera del servidor** (rclone, `aws s3 cp`, scp) |

```bash
npm run respaldo                                   # crea una copia ahora
BACKUP_PASSPHRASE='…' npm run restaurar -- ./data/respaldos/parallax-20261128-030000.tar.gz.enc ./data-restaurada
```

Una copia en el mismo disco no protege de perder el disco: usá `BACKUP_HOOK`. Guardá también `SUITE_SECRET` y `BACKUP_PASSPHRASE` **en un lugar aparte**: sin ellas no se pueden descifrar las claves de ARCA ni las copias.

### Términos y privacidad

`terminos.html` y `privacidad.html` (enlazados en el pie del sitio). Al crear la cuenta hay que **aceptarlos**: el servidor lo exige y guarda la versión aceptada, la fecha y la IP (`LEGAL_VERSION` en `server/suite.js`). El texto incluye el rol de PARALLAX Suite como **encargado del tratamiento** de los datos de los locatarios (Ley 25.326, art. 25), los 3 días de gracia y la suspensión por falta de pago, la responsabilidad del suscriptor sobre su certificado de ARCA y la limitación de responsabilidad.

> **Son modelos.** Completá los datos entre corchetes (razón social, CUIT, domicilio, email de contacto, proveedores) y hacelos revisar por un abogado. Evaluá además la inscripción de la base ante la AAIP.

### Lo que todavía falta para operar un servicio comercial

- **Conexiones reales** (se hacen con tus cuentas): Mercado Pago, certificado de ARCA del operador y de prueba, proveedor de correo, y una prueba de punta a punta con cada uno. Las pruebas automáticas usan servicios simulados.
- **Despliegue:** HTTPS, disco persistente, proxy inverso y, en el mismo servidor, `openssl` y `tar`.
- **Escala:** los datos son archivos y el servidor es **una sola instancia de Node**. Para varias instancias o muchos suscriptores hay que pasar a una base de datos.
- **Soporte:** las consultas de Asesoría técnica quedan registradas en la cuenta pero no hay una bandeja del operador para responderlas.
- **Datos del operador:** completar los textos legales y revisarlos con un abogado.

### Contabilidad

Del menú **Contabilidad** (disponible en el Panel de Gestoría y en el panel de PARALLAX Suite). Todo sale de los datos que ya carga el sistema: no hay que volver a escribir nada.

| Pantalla | Qué hace |
|---|---|
| **Tesorería** | Cuentas (caja chica, banco operativo, cuenta de impuestos, las que agregues) con su saldo, y todos los movimientos. Transferencias entre cuentas propias, aportes y retiros de socios, pagos de impuestos y comisiones bancarias. |
| **Caja chica** | Fondo fijo que se **renueva cada semana**: entradas y salidas con ticket, **arqueo semanal** (efectivo contado frente al sistema), diferencia registrada como sobrante o faltante y **reposición** desde el banco hasta el fondo fijo. Avisa de las semanas anteriores sin cierre. |
| **Gastos y compras** | Cada ticket o factura con su **foto** (se reduce antes de guardarla), proveedor, CUIT, rubro y cuenta de pago. Separa **neto, IVA y percepciones**; solo la **Factura A con CUIT del proveedor** da **crédito fiscal**; detecta comprobantes duplicados. |
| **Impuestos y reserva** | Al cobrar, calcula **cuánto separar** (IVA débito fiscal del propio cobro, Ingresos Brutos, Ganancias estimada y tasas, con porcentajes que configurás), **por contrato** y **por cuenta de destino**. Indica «transferí esto a esta cuenta» con su alias y CBU, y registra el traspaso. Se puede dividir en varias cuentas. Muestra la posición mensual de IVA. |
| **Libros y balance** | **Balance general**, **estado de resultados** (con el año anterior), **libros de IVA ventas y compras**, **posición de IVA** con saldo a favor que se arrastra, **libro diario**, **mayor**, **sumas y saldos**, y **Para el contador**: lista de control previa al cierre y un **.zip** con 14 planillas, un instructivo y las fotos de los comprobantes. |
| **Estadísticas** | Ingresos, gastos y resultado mes a mes, clientes que más facturan, mix de servicios, gasto por rubro, días promedio de cobro, saldo a cobrar e IVA del año. |

**Cómo se calcula.** Los asientos no se guardan: se generan siempre desde los datos, así que si corregís un cobro o un gasto cambian solos todos los libros. Las ventas se registran por **lo devengado** (al emitir el resumen de gastos de cada cliente: Deudores contra Ingresos e IVA débito) y los cobros cancelan Deudores. Los gastos van a su rubro; el IVA computable va a crédito fiscal. El balance verifica que **Activo = Pasivo + Patrimonio neto**.

**Qué no hace el sistema** (lo practica el contador): liquidación mensual de IVA, amortización de bienes de uso, ajuste por inflación, intereses por mora en los asientos, y el Libro IVA Digital en el formato de ARCA (el paquete trae los mismos datos en planilla). Los porcentajes de Ingresos Brutos, Ganancias y tasas son **valores de referencia**: confirmalos con tu contador según tu actividad y jurisdicción.

En el Plan Base de PARALLAX Suite están la caja chica, los gastos, la tesorería y la reserva de impuestos; los libros, el balance y el paquete del contador son del Plan Ejecutivo.

## Panel de Gestoría

El menú sigue el orden de trabajo diario.

### Operación diaria

1. **Legajos.** La ficha de cada cliente (persona o empresa) incluye:
   - número de cliente automático (`CL-0001`);
   - nombre, apellido, documento y CUIT;
   - fecha de nacimiento, con la **edad calculada sola**;
   - teléfono, email y fecha de contrato.

   Desde la ficha también podés:
   - **adjuntar el contrato firmado** y otros documentos (PDF, imagen o Word, hasta 15 MB);
   - ver los contratos del cliente;
   - administrar sus **personas autorizadas** con credencial;
   - crear su **usuario y contraseña para el Área de Miembros**.
2. **Inventario.** Todo lo que PARALLAX alquila, presta o cobra, cargado a mano:
   - espacios: oficinas, escritorios, salas;
   - equipos numerados: computadoras, monitores, proyectores;
   - mobiliario: sillas, lockers;
   - papelería: resmas, hojas impresas;
   - otros insumos y horas adicionales.

   Cada recurso tiene precio y unidad de cobro: día, mes, hora, resma, hoja, etc. Hay tres tipos:
   - **Unidad numerada**: se asigna o se presta y se devuelve.
   - **Consumible**: se entrega y no vuelve, con stock opcional.
   - **Por tiempo**: horas o bloques.

   «Cargar varias unidades» crea, por ejemplo, `PC-01` a `PC-06` de una vez. El estado de cada unidad se ve en vivo: disponible, asignada por contrato, en uso o en mantenimiento.
3. **Check-in / Check-out.** Es la planilla del Control de Accesos.
   - **Al entrar:** escribís el número de cliente o la credencial. Se registra quién ingresó y a qué hora, se le asigna un espacio (por ejemplo `ESC-07`) y se anota lo que solicita (por ejemplo `PC-03` o 2 resmas).
   - **Al salir:** el check-out muestra cada recurso prestado para marcarlo como *Devuelto completo*, *Faltante* o *Con daños*. Podés agregar un detalle y, si corresponde, un cargo por reposición.
   - **Si algo falta:** el registro queda *Con observaciones* hasta resolverlo.
   - **Consumos:** lo solicitado se carga solo como consumo del cliente.

### Gestoría

- **Gestoría de Contratos.** Contratos de locación de servicios (Abonos de Membresía). Cada contrato elige del inventario:
  - las **unidades asignadas** (oficina, escritorio, locker);
  - las **cantidades incluidas por mes** (horas de sala, resmas, hojas).
- **Gestoría de Consumos.** Todos los consumos del período, con un medidor de *usado / incluido* por cliente.
- **Gastos y Facturación.** Consolida, por cliente y por mes:
  - el abono, con prorrateo si el contrato empieza o termina en el mes;
  - los consumos y **excedentes**: se descuenta primero lo incluido en el abono y se factura solo lo que se usó de más;
  - el IVA.

  Emite resúmenes numerados (`RG-AAAAMM-NNNN`) y exporta en CSV (separador `;` y coma decimal) o JSON para el programa contable. El resumen no reemplaza la factura electrónica.

### Comunicación y Sistema

- **Consultas y solicitudes.** Reúne:
  - las consultas del formulario del sitio, que con un clic se convierten en un legajo;
  - las solicitudes que envían los miembros (reservas de sala, insumos, etc.).
- **Configuración.** Datos del prestador, alícuota de IVA, plan de cuentas, usuarios de administración, cambio de contraseña, respaldo y restauración.

### Firma electrónica de contratos

Desde *Gestoría de Contratos*, en la columna **Firma**, se abre el panel de cada contrato.

1. **Enviar a firmar.** Se genera el texto del contrato con los datos actuales y se calcula su **huella SHA-256**. Con ella se arma un **código de verificación** de 12 caracteres. El contrato queda pendiente de firma.
2. **Avisar al cliente.** El mensaje se manda por WhatsApp o email; el cliente ve un aviso al ingresar al Área de Miembros.
3. **Firma del cliente.** El cliente lee el contrato completo, dibuja su firma, confirma nombre y DNI, acepta las cláusulas y **reingresa su contraseña**.
4. **Constancia del servidor.** El servidor registra la fecha y hora, la IP y el dispositivo.
5. **Contrafirma.** PARALLAX firma desde el mismo panel y el contrato queda *Firmado por ambas partes*.
6. **Verificación.** Al abrir el panel se recalcula la huella del texto, la cadena de eventos y la huella de la firma. Si alguien alterara el texto, se ve en rojo.
7. **Firma digital opcional.** Se puede adjuntar el **PDF firmado digitalmente**, por ejemplo con la firma digital remota gratuita de [firmar.gob.ar](https://firmar.gob.ar). Queda registrado con su propia huella.

Si el contrato cambia después de enviarlo, el panel lo avisa y permite **enviar una nueva versión**. La anterior queda anulada en el registro.

### Cobros

- **Configuración** (*Configuración → Cobros y medios de pago*):
  - medios de pago aceptados;
  - banco, titular, CBU y alias;
  - día de vencimiento;
  - **interés por mora** (% mensual, calculado por día);
  - días de gracia, recargo fijo y días para suspender servicios.
- **Cuenta corriente** por cliente: resúmenes emitidos, vencimiento, pagos, intereses y saldo.
  - Cada pago se imputa primero a intereses y después a capital (art. 903 del Código Civil y Comercial).
  - Desde la cuenta del cliente se envía el **aviso de deuda** por WhatsApp o email.
- **Pagos informados:** el miembro informa su pago desde el Área de Miembros, con comprobante opcional. Administración lo confirma o lo rechaza.

### Reservas de salas

- Hay un **calendario semanal por sala**.
  - Los miembros reservan solos y ven los horarios ocupados por otros como «Ocupado», sin nombres.
  - Administración ve todo y puede reservar para cualquier cliente.
- Cada reserva se carga como consumo. **Las horas de sala incluidas en el contrato se descuentan solas** y se cobra solo el excedente.
- Las reglas se configuran en *Configuración → Salas y reservas*:
  - horario de apertura y cierre;
  - bloques de 15, 30 o 60 minutos;
  - duración máxima;
  - días habilitados;
  - **cancelación sin cargo hasta N horas antes**; si se cancela más tarde, se mantiene el cargo.

### Factura electrónica ARCA

Desde *Gastos y Facturación → Resúmenes emitidos → Facturar en ARCA*, el servidor pide el **CAE** a ARCA por los servicios web oficiales (WSAA + WSFEv1).

- **Tipo de comprobante:**
  - Factura **A** si PARALLAX y el cliente son Responsables Inscriptos;
  - Factura **B** para Monotributo, Exento o Consumidor Final;
  - Factura **C** si PARALLAX no es Responsable Inscripto.
- **Datos que envía:**
  - concepto «Servicios», con el período facturado y la fecha de vencimiento;
  - la **condición frente al IVA del receptor** (`CondicionIVAReceptorId`), obligatoria según la RG 5616;
  - el detalle del IVA.
- **Al autorizarse:** guarda el CAE, su vencimiento y el **código QR** del comprobante.

Configuración, una sola vez, con la clave fiscal de PARALLAX:

1. Generar la clave y el pedido de certificado:
   `openssl genrsa -out parallax.key 2048`
   `openssl req -new -key parallax.key -subj "/C=AR/O=PARALLAX/CN=parallax/serialNumber=CUIT 30XXXXXXXXX" -out parallax.csr`
2. En ARCA, ir a **Administración de Certificados Digitales**: subir el CSR y descargar el certificado (`.crt`).
3. En el **Administrador de Relaciones de Clave Fiscal**, asociar el certificado al servicio **wsfe**.
4. Crear un **punto de venta** del tipo *Factura Electrónica · Web Services*.
5. Iniciar el servidor con `ARCA_CUIT`, `ARCA_CERT`, `ARCA_KEY` y `ARCA_PUNTO_VENTA`. Primero se prueba en homologación, con el certificado de testing. Después se pasa a producción con `ARCA_PRODUCCION=1`.

El servidor necesita `openssl` instalado. Sin servidor (demo), el botón **simula** el comprobante: muestra los datos que se enviarían, pero no pide CAE y no tiene validez.

## Área de Miembros

Cada miembro ingresa con el usuario y la contraseña que le genera la administración desde su legajo. Al ingresar ve:

- **Mi membresía:** credencial digital con su número de cliente, si está en el espacio y qué tiene que devolver, su contrato, lo que incluye su abono, cuánto le queda del mes y el estimado del mes.
- **Consumos:** lo que usó en cada período, con lo incluido y los excedentes.
- **Resúmenes:** los resúmenes de gastos emitidos.
- **Documentos:** su contrato firmado y la documentación compartida.
- **Solicitudes:** pedidos a recepción, que llegan al panel.
- **Mis datos:** su legajo; puede actualizar su teléfono y su email, y cambiar su contraseña.

## Marco legal (Argentina) · revisalo con tu asesor legal y tu contador

| Tema | Norma | Qué implica para PARALLAX |
|---|---|---|
| Firma electrónica y digital | Ley 25.506 y Decreto 182/2019 | La firma del Área de Miembros es **firma electrónica** (art. 5). Es válida, pero si alguien la desconoce, quien la invoca debe probarla; por eso se guardan la huella, la IP, el dispositivo y el registro de eventos. La **firma digital** (art. 2), con certificado de un certificador licenciado, tiene presunción de autoría e integridad. |
| Forma y prueba de los contratos | Código Civil y Comercial, arts. 284 a 288 y 319 | Hay libertad de formas. El art. 288 exige firma digital para tener por cumplida la firma en instrumentos electrónicos; la doctrina discute si alcanza la firma electrónica. La recomendación es: firma electrónica para la operación diaria y firma digital (o firma en papel) para los contratos de mayor monto o duración. |
| Contrato de servicios | CCyC, arts. 1251 y siguientes | El contrato es de locación de servicios entre partes independientes. |
| Mora e intereses | CCyC, arts. 768, 771, 886 y 903 | La mora es automática al vencer el plazo. Los intereses punitorios pactados pueden ser reducidos por un juez si son excesivos. Los pagos se imputan primero a intereses. |
| Datos personales | Ley 25.326 | Los legajos (DNI, fecha de nacimiento, etc.) se usan solo para el contrato. Hay que informar a los titulares sus derechos y consultar con la AAIP si corresponde inscribir la base. |
| Factura electrónica | RG 4291, RG 5616 y normas de ARCA | Se emite factura electrónica con CAE y código QR, informando la condición frente al IVA del receptor. |

El texto del contrato que genera el sistema es un **modelo**: revisalo y adaptalo con tu abogado antes de usarlo.

## Cuentas principales

Las tres unidades de negocio que operan en el espacio vienen precargadas en la demostración:

- **Celius Salud** · Balro S.A.
- **Nivel Salud** · Care Salud S.A.
- **M&C Salud** · razón social a confirmar

El CUIT y los datos del titular quedan **pendientes de carga**, para no inventar información legal; el panel los señala. Con el servidor, la base arranca vacía: solo trae la configuración y las modalidades de abono. El inventario de ejemplo se carga con un clic desde *Inventario*.

## Naturaleza del vínculo

Todo el sistema refleja una relación **estrictamente comercial** de locación de servicios:

- PARALLAX es el prestador y cada cliente es un locatario.
- Las personas que ingresan son *personas autorizadas* que designa cada cliente.
- La planilla de check-in registra el uso de las instalaciones y de los recursos prestados.
- Cada cliente organiza su actividad con plena autonomía.

## Estructura

```
index.html · ingresar.html · miembros.html · gestoria.html
suite.html · suite-panel.html   PARALLAX Suite: landing de ventas y panel SaaS
server/server.js             Servidor (Node.js, sin dependencias): modo clásico o Suite
server/cuenta.js             Espacio de datos de una cuenta (base, usuarios, archivos)
server/suite.js              Modo Suite: cuentas, suscripción, webhook y ARCA por cuenta
server/mercadopago.js        Cobro mensual con Mercado Pago (suscripciones)
server/correo.js             Correo saliente (cliente SMTP sin dependencias)
server/respaldo.js           Copias de seguridad cifradas y restauración
terminos.html · privacidad.html   Textos legales (modelos)
server/arca.js               Factura electrónica ARCA (WSAA + WSFEv1), una instancia por CUIT
test/                        Pruebas del servidor multi-tenant y de las copias de seguridad
assets/css/                  base, landing, panel, miembros, suite, suite-panel
assets/js/core/
  contable.js                Núcleo contable: reserva de impuestos, caja chica, IVA, asientos y balance
  zip.js                     Creación de .zip para el paquete del contador
  util.js                    Formatos es-AR, fechas, edad, CSV, validación de CUIT
  store.js                   Capa de datos (operaciones locales o hacia el servidor)
  backend.js                 Modo servidor/demostración, sesión, usuarios, archivos
  scope.js                   Qué datos ve cada miembro (lo usan navegador y servidor)
  reglas.js                  SHA-256, contrato y firma, reservas, cuenta corriente, factura
  agenda.js                  Calendario semanal de salas
  firma-vista.js             Constancia de firma (panel y Área de Miembros)
  billing.js                 Resumen de gastos: abonos, incluidos, excedentes, IVA
  seed.js                    Datos de demostración e inventario de ejemplo
  icons.js                   Íconos SVG
assets/js/landing.js · login.js · miembros.js
assets/js/saas/              registry (tenants, planes, suscripción), landing y capa SaaS del panel
assets/js/panel/             Panel: interfaz, ayudantes, enrutador y módulos (views/)
scripts/verificar-terminologia.sh
```

## Identidad visual

- Fondo oscuro con textura metálica.
- Acentos neón **cyan** `#3FE6F5` y **magenta** `#E04CF0`, tomados del logo.
- Tipografías *Michroma* (títulos), *Exo 2* (texto) y *JetBrains Mono* (cifras y códigos).

## Reglas de terminología

Para la administración y el soporte corporativo se usa **siempre** «Asesoría» o «Gestoría». Hay términos restringidos que no pueden aparecer en el código, los datos ni la interfaz. Para comprobarlo:

```bash
bash scripts/verificar-terminologia.sh   # o: npm run verificar
```

El script revisa:

- los términos restringidos (guardados codificados, así el repositorio no los contiene);
- el vocabulario propio de una relación laboral.

También corre de forma automática en cada push mediante GitHub Actions.
