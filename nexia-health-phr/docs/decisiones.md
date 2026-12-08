# Nexia Health PHR · Registro de decisiones

Decisiones de producto y de arquitectura, con su motivo y lo que queda abierto: D1–D10 del núcleo de usuarios (Módulo A), D11–D15 de la historia clínica (Módulo B), D16–D20 de medicación (Módulo C). Si una decisión cambia, se agrega una entrada nueva en lugar de editar la anterior.

| # | Decisión | Estado |
|---|---|---|
| D1 | Mercado inicial: Argentina | Vigente |
| D2 | Nube: AWS, región São Paulo (`sa-east-1`) | Vigente |
| D3 | Cuatro roles familiares, con `miembro` | Vigente |
| D4 | Identidad: Amazon Cognito (OIDC) | Vigente |
| D5 | Consentimientos versionados y probatorios | Vigente |
| D6 | Pagos: Mercado Pago (suscripción + Checkout Pro) | Vigente |
| D7 | Créditos de IA por familia; vencen con el período | Vigente |
| D8 | Emancipación de dependientes desde los 13 años | Vigente |
| D9 | Documento cifrado con índice ciego | Vigente |
| D10 | Pendientes deliberados del núcleo | Abierto |
| D11 | Motor de reglas declarativo y determinístico | Vigente; reglas a validar por profesionales |
| D12 | Estudios en S3 con URLs firmadas y carga verificada | Vigente |
| D13 | Datos reservados y registro de accesos | Vigente |
| D14 | Eliminación lógica con historial de versiones | Vigente |
| D15 | Pendientes deliberados de la historia clínica | Abierto |
| D16 | Vademécum e interacciones: fuentes, licencias y validación | Vigente; catálogo a validar e importar |
| D17 | Alertas graves con confirmación explícita | Vigente |
| D18 | Alarmas locales y aviso de tomas sin registrar | Vigente; envío push pendiente |
| D19 | Aviso anónimo de interacción con medicación reservada | Vigente |
| D20 | Pendientes deliberados de medicación | Abierto |

---

### D1 · Mercado inicial: Argentina

- Moneda `ARS`, documento `DNI`, país y zona horaria por defecto `AR` / `America/Argentina/Buenos_Aires`.
- Marco legal considerado:
  - **Ley 25.326:** los datos de salud son sensibles; requieren consentimiento expreso y registro de la base ante la AAIP.
  - **Ley 26.529:** derechos del paciente e historia clínica.
  - **Código Civil y Comercial, arts. 25 y 26:** capacidad progresiva de adolescentes.
  - **Ley 27.642:** etiquetado frontal, para el módulo D.
- El modelo ya contempla otros países (`pais_residencia`, `documento_pais`, `proveedor_pago`) sin rediseño.

### D2 · Nube: AWS, región São Paulo (`sa-east-1`)

- **Por qué:**
  - Es la región más cercana con todos los servicios que necesitamos: RDS PostgreSQL 16, S3 + KMS, Textract, Bedrock y Cognito.
  - Un solo perímetro de cumplimiento.
- **Consecuencia:** como no hay región en Argentina, alojar datos de salud fuera del país es una **transferencia internacional**.
  - Se cubre con un consentimiento específico (`transferencia_internacional`) y con las cláusulas contractuales modelo de la AAIP con el proveedor.
  - GCP habría sido equivalente; lo importante es elegir uno solo.
- **A validar con asesoría legal** antes del lanzamiento: el registro de bases ante la AAIP y el texto de los documentos.

### D3 · Cuatro roles familiares, con `miembro`

| Rol | Cuenta | Qué puede hacer |
|---|---|---|
| `titular` | Propia (≥ 18) | Todo, incluido el pago, la cancelación y los roles. Una sola familia como titular. |
| `co_admin` | Propia (≥ 18) | Gestiona a los dependientes, invita miembros y comparte accesos de los dependientes. |
| `miembro` | Propia | Adulto o adolescente con app propia, sin administración. Puede comprar créditos para la familia. |
| `dependiente` | Gestionada (sin login) | Menor o adulto a cargo; sus custodios son el titular y los co-admins. |

- Administrar una familia **no** da acceso a la historia de otro adulto: hace falta un permiso explícito (`permisos_acceso`).
- Un dependiente no se quita de la familia (quedaría sin custodio): se lo emancipa. El titular sale solo después de transferir la titularidad.

### D4 · Identidad: Amazon Cognito (OIDC)

- La API no guarda contraseñas: verifica el JWT contra el JWKS del IdP y traduce el `sub` al usuario interno. MFA, recuperación y passkeys quedan del lado del IdP.
- El registro y la aceptación de invitaciones exigen `email` y `email_verified` en el token. Con Cognito hay dos opciones:
  - enviar el **ID token** (con `AUTH_AUDIENCIA` = id del app client);
  - agregar esos claims al access token con un trigger *pre token generation*.
- El guard es OIDC genérico: Auth0 o Keycloak funcionan cambiando las variables `AUTH_*`.

### D5 · Consentimientos versionados y probatorios

- **Documentos:**
  - Cuatro obligatorios: `terminos`, `privacidad`, `datos_salud` y `transferencia_internacional`.
  - Uno opcional: `procesamiento_ia`.
  - Las versiones vigentes están en `src/modulos/cuentas/documentos-legales.ts`.
- **Cómo se registra cada aceptación:** con quién la otorgó (la persona o su custodio), la IP y el agente de usuario. El registro es inmutable: no se borra y solo se revoca una vez.
- **Versión nueva:** publicar una versión nueva de un documento hace que `GET /v1/cuentas/yo` lo devuelva en `consentimientosPendientes`.
- **Revocación de los obligatorios:** no se revocan sueltos. Retirarlos equivale a pedir la baja de la cuenta, flujo que queda pendiente (D10).
- **Emancipación:** al emanciparse, la persona consiente por sí misma y se cierran los consentimientos que había dado su representante.

### D6 · Pagos: Mercado Pago

- **Suscripción mensual:** se usa la API de suscripciones **sin plan asociado** (`/preapproval`, estado `pending`). La persona autoriza el débito en el checkout de Mercado Pago.
  - **Durante la prueba gratuita:** el primer débito se programa para el fin de la prueba.
  - **Al volver a suscribirse:** la suscripción queda `pendiente_pago` (ventana de 2 días) hasta el primer débito aprobado.
- **Paquetes de créditos:** Checkout Pro (`/checkout/preferences`).
- **Notificaciones (webhooks):**
  - Se verifica la firma `x-signature` (HMAC-SHA256 con el secreto de la aplicación, en tiempo constante).
  - Se deduplican por id en `facturacion.eventos_pago`.
  - El recurso **siempre se vuelve a consultar** a la API: nunca se confía en el contenido de la notificación.
  - Los cambios de estado los aplican funciones SQL idempotentes. Si algo falla se responde 500 y Mercado Pago reintenta.
- **Estados de la suscripción:**
  - Un débito rechazado después del fin del período la deja `en_mora`; tras la gracia sin cobro, también. Con 30 días en mora, `expirada`.
  - **La falta de pago nunca quita el acceso a la historia clínica.**
- **Cancelación:** se cancela primero en Mercado Pago (para que no haya más débitos) y la suscripción termina al fin del período pagado.
- **Protección contra débitos duplicados o huérfanos:** si llega la autorización de un débito automático para una suscripción que ya no está vigente, o que ya tiene otro medio de pago, se cancela en el proveedor.
- **Configuración en Mercado Pago:** en el panel de la aplicación, en *Webhooks*, activar los tópicos `payment`, `subscription_preapproval` y `subscription_authorized_payment`, apuntando a `POST /v1/pagos/notificaciones/mercado-pago`.
- **Sin credenciales** (desarrollo), los endpoints de pago responden `503 pagos_no_configurados`.
- **No verificado todavía:** el adaptador se probó contra un servidor simulado con la forma documentada de la API, no contra el sandbox. Antes de producción hay que repetir los flujos con credenciales de prueba; en particular, el formato exacto del manifiesto firmado y el campo `start_date`.

### D7 · Créditos de IA por familia; vencen con el período

- El saldo es de la familia y se renueva con cada período pagado. Los créditos comprados se suman al período en curso y **vencen con él**: no se acumulan.
  - Así el pasivo es simple y no hay que llevar créditos de un período a otro.
- El período de prueba trae los créditos completos del plan.
- Las funciones de seguridad del paciente (alarmas, alertas, interacciones) nunca consumen créditos.

### D8 · Emancipación de dependientes desde los 13 años

- Un custodio invita al dependiente a tener su propia cuenta. Al aceptar con el email invitado:
  - la cuenta gestionada pasa a autónoma con la identidad del IdP;
  - el rol pasa a `miembro`;
  - **se conserva toda su historia clínica**.
- Si tiene menos de 16 años (CCyC art. 26), sus custodios conservan acceso de lectura y escritura, **sin datos reservados**, hasta el día en que los cumple. El permiso tiene ese vencimiento y queda registrado con su motivo.
- Si quien acepta ya tenía otra cuenta, se rechaza (`cuenta_ya_registrada`): no se fusionan historias clínicas.

### D9 · Documento cifrado con índice ciego

- El DNI se guarda cifrado (AES-256-GCM) junto con un HMAC-SHA256 con clave propia (índice ciego). El índice detecta cuentas duplicadas sin descifrar.
  - Un hash simple no sirve: el espacio de DNI es enumerable.
- **Desarrollo y pruebas:** se usan claves locales (`CIFRADO_CLAVE_*`).
- **Producción:** el adaptador de AWS KMS queda pendiente (D10). Debe implementar el mismo puerto `CifradorCampos`.

### D10 · Pendientes deliberados del núcleo

| Pendiente | Nota |
|---|---|
| Cambio de plan (subir o bajar) | Requiere prorrateo en Mercado Pago y validar límites al bajar. |
| Medio de pago al transferir la titularidad | El débito sigue a nombre del titular anterior hasta que el nuevo cargue el suyo. |
| Factura electrónica (ARCA) por cada cobro aprobado | `cobros_suscripcion` ya guarda el período facturable. |
| Reembolso de paquetes de créditos | Hoy queda registrado para revisión manual; falta la función que descuente los créditos. |
| Baja de cuenta y derecho de supresión | Debe resolver su tensión con la conservación de la historia clínica (Ley 26.529). |
| Relay del outbox y notificaciones | Email de invitación, avisos de 80 % / 100 % de créditos, mora. |
| Adaptador AWS KMS para `CifradorCampos` | — |
| Abuso del período de prueba | Una persona podría transferir la titularidad y crear otra familia con una prueba nueva. |
| Límite de tasa | En registro, invitaciones y búsqueda de beneficiarios por email. |

### D11 · Motor de reglas declarativo y determinístico

- **Dónde viven las reglas:** en el catálogo (`clinica.patologias.reglas`), no en el código.
  - Agregar una patología o ajustar una regla es un cambio de datos, versionado (`version_reglas`) y auditado por el evento `clinica.patologia.reglas_cambiadas`.
  - El motor rechaza una regla mal formada en lugar de ignorarla: es preferible un error a omitir, por ejemplo, la restricción de gluten de una persona celíaca.
- **Cómo se combinan:** siempre hacia lo más restrictivo.
  - Si dos rangos objetivo no se superponen, el motor lo marca como `conflicto` y no elige uno: lo resuelve un profesional.
- **Tiempo real:** las reglas se calculan en cada pedido a partir de los toggles; no hay caché del lado del servidor que invalidar.
  - Los clientes guardan la `huella` (y el `ETag`) para no descargar lo que no cambió.
  - Los consumidores asíncronos (módulos D y E) reciben los eventos del outbox.
- **Seguridad antes que consentimiento:**
  - Las restricciones se aplican con todo toggle activo, aunque la persona no haya aceptado el procesamiento con IA.
  - Lo que puede llegar al LLM (`contextoIa`) exige el consentimiento vigente y `compartirConIa` en cada toggle.
  - Las patologías sensibles empiezan con `compartirConIa = false`.
  - El contexto nunca incluye las notas libres.
- **A validar antes del lanzamiento:** las reglas de la semilla son un punto de partida conservador, escrito sin asesoría médica. Deben revisarlas profesionales de la salud (nutrición, endocrinología, nefrología, psiquiatría), igual que los rangos por defecto de los parámetros.

### D12 · Estudios en S3 con URLs firmadas y carga verificada

- **Carga en dos pasos:** el archivo va directo del dispositivo a S3.
  - La URL de carga dura 5 minutos y firma el tipo de contenido, el tamaño y el SHA-256: S3 rechaza cualquier otro archivo.
  - Al confirmar, la API verifica el objeto (`HEAD`) antes de marcarlo disponible.
- **Descarga:** URL firmada de 5 minutos, con el nombre original y `Cache-Control: private, no-store`.
- **Cupo:**
  - Es de la familia (`planes.almacenamiento_mb`) y lo comparten sus integrantes.
  - Las cargas pendientes lo ocupan: así no se lo puede eludir dejando cargas sin confirmar.
  - Una carga por paciente a la vez (advisory lock): el control de cupo no admite carreras.
- **Duplicados:** se detectan por SHA-256 y por paciente.
- **Configuración del bucket en AWS** (fuera de la API, con infraestructura como código):
  - privado, con *Block Public Access*;
  - cifrado por defecto SSE-KMS con *bucket key*;
  - versionado, con una regla de ciclo de vida que borra las versiones no vigentes a los 30 días: es la ventana de recuperación ante un borrado por error;
  - CORS solo para los orígenes del portal web y los métodos `PUT` y `GET`;
  - el rol de la API con `s3:PutObject`, `s3:GetObject` (cubre también `HEAD`) y `s3:DeleteObject`, solo sobre el prefijo `pacientes/`.
- **La URL contiene el seudónimo clínico** del paciente. Solo la reciben quienes ya tienen acceso a esa historia.
- **Sin bucket configurado** (desarrollo), las operaciones con archivos responden `503 almacenamiento_no_configurado`. El resto de la historia clínica funciona igual.

### D13 · Datos reservados y registro de accesos

- **Quién ve los datos reservados:** los ve la propia persona, su custodio y quien tenga un permiso con `incluye_reservados`.
- **Quien no los ve no los recibe en ningún endpoint**, tampoco indirectamente:
  - las reglas excluyen las patologías reservadas;
  - un estudio nunca es menos reservado que el evento al que está vinculado.
- **Qué se registra:** toda lectura, escritura o descarga de una historia ajena (incluida la del custodio sobre su dependiente) queda en `trazabilidad.registro_accesos`.
  - Los intentos denegados se registran en una transacción aparte, para que el rollback no los borre.
  - El paciente ve quién accedió, sin la IP del actor.
- **Sin acceso, `404`:** no se revela si la persona existe.

### D14 · Eliminación lógica con historial de versiones

- **Eventos y estudios:**
  - se eliminan en forma lógica (`eliminado_en`);
  - una vez eliminados quedan congelados;
  - cada alta o modificación guarda la fila completa en `clinica.historial_cambios`, con su autor, por triggers que la API no puede eludir.
- **Archivos:** el de un estudio eliminado se borra del bucket con la tarea periódica (quedan las versiones no vigentes del bucket, D12).
- **Estudios de un evento eliminado:** se conservan y se muestran sin evento.
- **Bloqueo optimista:** las modificaciones aceptan la `version` que conoce el cliente. Si quedó vieja, `409 conflicto_de_version`.

### D15 · Pendientes deliberados de la historia clínica

| Pendiente | Nota |
|---|---|
| Revisión médica de las reglas y parámetros | Ver D11. |
| Escaneo antivirus de los archivos | Por ejemplo, GuardDuty Malware Protection for S3 antes de marcar un estudio como disponible. |
| Verificación del adaptador S3 contra AWS | Se probó la forma de las URLs y una ida y vuelta contra un emulador que no valida firmas ni checksums. Falta un bucket real (y MinIO local, que no se pudo probar en este entorno). |
| Acceso de los workers de IA a eventos y estudios | Se define con los módulos E y F (hoy no tienen privilegios). |
| Miniaturas y visor DICOM | Para la app y el portal. |
| Exportar o compartir la historia (FHIR, PDF) | Interoperabilidad y derecho de acceso. |
| Supresión de archivos en la baja de cuenta | Parte del procedimiento de supresión (D10). |
| Límite de tasa de descargas | Junto con el límite de tasa general (D10). |

### D16 · Vademécum e interacciones: fuentes, licencias y validación

- **Productos:** la fuente oficial es el Vademécum Nacional de Medicamentos (VNM) de ANMAT. `vademecum.medicamentos` sigue sus identificadores (certificado, troquel, GTIN) y guarda el origen de cada fila (`fuente`, `fuente_id`), para que una importación sea repetible.
  - El importador **no está construido**. El conjunto publicado en datos abiertos ([datos.gob.ar](https://datos.gob.ar/dataset/salud-actualizaciones-vademecun-nacional-medicamentos-vnm)) muestra como última actualización la de diciembre de 2018, y desde este entorno no se pudo descargar (error de certificado, respuestas 503 y tiempos agotados), así que no se pudo verificar su formato. Escribir el importador a ciegas sería adivinar las columnas.
  - Alternativas a evaluar: el VNM publicado en el sitio de ANMAT, que según la prensa se actualiza en forma trimestral ([Aire de Santa Fe](https://www.airedesantafe.com.ar/actualidad/anmat-actualizo-vademecum-nacional-y-elimino-60-medicamentos-la-lista-n602210)), o una base comercial licenciada, que además trae excipientes y presentaciones al día.
- **Desarrollo:** 30 productos **ficticios** ("Ibuprofeno Demo 400", "Laboratorio de Demostración"), sin certificado ni troquel, con GTIN de prefijo 200. GS1 reserva los prefijos 20 a 29 para números de circulación restringida ([GS1](https://www.gs1.org/prefixes)): no chocan con productos reales.
- **Interacciones:** no hay una fuente pública, legible por máquina y con licencia de reutilización. Las bases completas (de vademécum comercial o internacionales) requieren licencia.
  - La semilla `002_vademecum_referencia.sql` trae 24 interacciones medicamento-medicamento y 10 medicamento-patología, de conocimiento farmacológico general, escritas en forma conservadora **sin revisión profesional**. Cada regla lo declara en su `fuente`.
  - Antes del lanzamiento: revisión por farmacología clínica y, con más cobertura, una base licenciada. El esquema la admite sin cambios: cada lado de la regla es un principio o una clase, con severidad, efecto, recomendación y fuente.
- **Prescripción por nombre genérico:** el tratamiento puede indicarse por principio activo, como manda la Ley 25.649; su texto actual exige expresar exclusivamente el nombre genérico ([Decreto 63/2024](https://www.argentina.gob.ar/normativa/nacional/396144/texto)). El producto concreto se puede elegir después, al comprarlo.
- **Encuadre regulatorio:** el motor de interacciones es soporte a decisiones clínicas (ver arquitectura, riesgo 1). Informa y exige confirmar; no prescribe ni cambia dosis.

### D17 · Alertas graves con confirmación explícita

- **Severidades:** `contraindicada`, `grave`, `moderada`, `leve` (del catálogo) e `informativa` (datos faltantes o medicamento fuera del vademécum).
- **Las graves y contraindicadas bloquean el alta** del tratamiento hasta que se confirman. Una persona puede tener una indicación médica que justifique la combinación: la aplicación no prohíbe, pero tampoco deja pasar la alerta sin una decisión explícita.
  - La confirmación se hace con la clave de cada alerta. Es estable (no depende del orden de los tratamientos) y relativa al tratamiento nuevo (`interaccion:avk_aine:<id del otro>`).
  - Queda guardada con el tratamiento (`interacciones_confirmadas`), con su severidad y título, y versionada en el historial: se sabe quién aceptó qué y cuándo.
- **Por par, la regla más severa:** un par de tratamientos no produce una alerta por cada regla que coincide.
- **Duplicidad:** el mismo principio activo en dos tratamientos es `grave`, porque suele ser una dosis repetida con otro nombre comercial. Dos de la misma clase es `moderada`, solo en las clases marcadas.
- **Excipientes:** se cruzan con lo que piden evitar los **toggles** (celiaquía, intolerancias). Si el producto no informa excipientes, o se indicó por nombre genérico, la alerta es `informativa`: no se sabe.
- **Sin IA ni créditos:** el motor es determinístico. Las alertas funcionan sin consentimiento para IA y sin saldo, como el motor de reglas (D11).
- **Concurrencia:** las altas de tratamientos de una persona se serializan (advisory lock), para que dos altas simultáneas no se salteen la validación entre sí.

### D18 · Alarmas locales y aviso de tomas sin registrar

- **Las alarmas las programa el dispositivo** como notificaciones locales, a partir de la agenda: instantes concretos, con la hora local, la dosis y la configuración de repetición. Suenan sin conexión y no dependen de la entrega de un push.
  - iOS admite hasta 64 notificaciones locales pendientes por app ([foro de Apple](https://developer.apple.com/forums/thread/811171)). La app programa solo los próximos horarios y los renueva al abrirse; por eso la agenda se pide por ventana (≤ 31 días).
  - Que la alarma suene en modo silencio en iOS requiere la autorización de *Critical Alerts*, que Apple concede a pedido y en forma restringida ([foro de Apple](https://developer.apple.com/forums/thread/106042)). Se pide junto con la app móvil.
- **Botones "Tomado" y "Omitido":** registran la toma del horario. La respuesta es idempotente por horario (índice único): dos dispositivos o un reintento sin conexión dejan una sola toma.
- **Escalamiento:** con `avisarOmision`, una tarea cada 5 minutos publica `clinica.toma.sin_registrar` en el outbox cuando vence la tolerancia de un horario sin respuesta.
  - Cada horario se avisa una sola vez (`clinica.avisos_toma`). Solo se miran las últimas 6 horas: un aviso más viejo ya no sirve.
  - El relay del outbox lo enviará por push a la persona y a sus custodios. Mientras no exista (D20), el evento queda en el outbox.
- **La agenda se calcula, no se guarda:** se expande de la pauta en cada pedido.
  - Los cambios de pauta abren tramos (`clinica.tramos_pauta`): el pasado conserva la indicación de entonces.
  - Solo se esperan tomas desde que el tratamiento se registró: cargar hoy un tratamiento que empezó hace un año no genera un año de tomas sin registrar.
  - Los horarios son de la pared en la zona del tratamiento. Al viajar, la persona decide si cambia la zona (abre un tramo) o mantiene la hora de origen.

### D19 · Aviso anónimo de interacción con medicación reservada

- **El conflicto:** quien no ve datos reservados no ve, por ejemplo, un antidepresivo (D13). Pero si le agrega tramadol a esa persona, la interacción es real (riesgo de síndrome serotoninérgico).
- **La solución:** una función `SECURITY DEFINER` devuelve **solo la severidad más alta** de las interacciones y duplicidades con tratamientos reservados vigentes, nunca el medicamento ni la regla. La API la convierte en la alerta `interaccion_reservada` ("posible interacción con medicación reservada: consultar con la persona o su médico"), que se confirma como cualquier otra.
- **Lo que se acepta revelar:** que existe alguna medicación reservada que interactúa. Se prefiere a callar un riesgo grave. Solo lo recibe quien ya tiene acceso a la historia; quien ve los reservados recibe la alerta concreta.
- **Límites:** no cubre las reglas medicamento-patología con toggles reservados ni los excipientes que piden evitar toggles reservados: eso revelaría más sobre la patología. La confirmación del aviso anónimo no confirma la interacción concreta: quien ve los reservados la sigue viendo sin confirmar.

### D20 · Pendientes deliberados de medicación

| Pendiente | Nota |
|---|---|
| Importador del vademécum oficial | Ver D16: verificar el formato y la vigencia de la fuente, o licenciar una base. Incremental por `fuente` y `fuente_id`, sin borrar productos discontinuados. |
| Validación del catálogo de interacciones | Revisión por farmacología clínica; evaluar una base licenciada (D16). |
| Relay del outbox y adaptador push (FCM/APNs) | Envía `clinica.toma.sin_registrar` a la persona y sus custodios (D18), además de los avisos del núcleo (D10). |
| Programación de alarmas en la app móvil | Notificaciones locales con acciones, renovación de la ventana, pedido de *Critical Alerts* (D18). |
| Rangos de dosis | Hoy no se valida la dosis contra máximos por principio, edad o peso: importante en pediatría. Requiere datos licenciados y validados. |
| Stock y reposición | Avisar cuando se acaba la medicación o vence la receta. |
| Receta electrónica | Integrar plataformas de prescripción ([Ley 27.553](https://www.argentina.gob.ar/justicia/derechofacil/leysimple/recetas-electronicas)) para cargar tratamientos desde la receta. |
| Cobertura de las reglas reservadas | Ver los límites de D19. |
| Rendimiento de la agenda | Se calcula en cada pedido. Si el volumen lo pide, materializar los próximos días. |
