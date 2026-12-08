# Nexia Health PHR · Registro de decisiones

Decisiones de producto y de arquitectura, con su motivo y lo que queda abierto: D1–D10 del núcleo de usuarios (Módulo A), D11–D15 de la historia clínica (Módulo B), D16–D20 de medicación (Módulo C), D21–D27 de nutrición (Módulo D), D28–D33 de biometría (Módulo E). Si una decisión cambia, se agrega una entrada nueva en lugar de editar la anterior.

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
| D21 | Nutrición: análisis determinístico; la IA solo lee o estima | Vigente |
| D22 | Diccionario de ingredientes: base inicial a revisar | Vigente; a revisar por un profesional |
| D23 | Sellos: Tabla 1 del Decreto 151/2022 con los criterios del manual de ANMAT | Vigente |
| D24 | Base nutricional comunitaria: la IA propone, las personas confirman | Vigente |
| D25 | Open Food Facts: importación con atribución | Vigente; importación inicial pendiente |
| D26 | Créditos y consentimiento en los escáneres con foto | Vigente |
| D27 | Pendientes deliberados de nutrición | Abierto |
| D28 | Mediciones particionadas por mes | Vigente |
| D29 | Cada origen es la fuente de verdad de sus mediciones | Vigente |
| D30 | Duplicados entre orígenes | Vigente |
| D31 | Evaluación determinística y aviso de valores críticos | Vigente; umbrales a revisar por profesionales |
| D32 | Plataformas y equipos: el teléfono transporta, el servidor interpreta | Vigente; sin pruebas con equipos reales |
| D33 | Pendientes deliberados de biometría | Abierto |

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

### D21 · Nutrición: análisis determinístico; la IA solo lee o estima

- **Lo que decide la aplicación** no pasa por la IA: ingredientes a evitar, azúcares ocultos, sellos, aporte frente a los límites diarios y veredicto. Lo calculan funciones puras (`analizador-etiquetas.ts`, `estimador-platos.ts`) con el diccionario de ingredientes y el motor de reglas (D11). Por código de barras o con la ficha transcripta, el análisis funciona sin consentimiento para IA y sin créditos, como las interacciones (D17).
- **La IA hace dos cosas acotadas:** transcribir una etiqueta y estimar un plato.
  - Responde con salida estructurada (JSON Schema) y la API la valida con Zod; lo que no cumple el esquema es `502 respuesta_ia_invalida` y no se usa.
  - Informa su confianza y los problemas de la foto. Una etiqueta ilegible o una foto sin comida no se cobran.
- **Sin datos de la persona en el pedido:** las instrucciones son fijas y en español; no viajan toggles, medicación, nombre ni identificadores, solo la imagen y un `solicitud_id` aleatorio (riesgo 2). La personalización ocurre en la API, después.
- **Imagen depurada:** JPEG, PNG o WebP de hasta 5 MB. Se quitan EXIF (ubicación, teléfono), XMP, comentarios y fechas sin recomprimir, y la imagen no se guarda.
- **Proveedor:** Amazon Bedrock en la cuenta de AWS (D2), detrás del puerto `ProveedorVision`.
  - El modelo se configura con `IA_BEDROCK_MODELO`.
  - Si el modelo principal declina responder, el pedido se repite con un modelo de respaldo (`IA_BEDROCK_MODELO_RESPALDO`; vacío lo desactiva). El consumo se cobra con la tarifa del modelo que respondió.
  - Sin proveedor configurado (`IA_PROVEEDOR=ninguno`, el valor por defecto), los escáneres con foto responden `503 ia_no_configurada` y el resto del módulo funciona.
- **Consentimiento:** el de `procesamiento_ia` de la persona dueña de la historia, el mismo que habilita el contexto de IA del motor de reglas (D11).
- **Platos:** la estimación se expresa en rangos y siempre lleva el aviso de que no sirve para calcular insulina (riesgo 7).

### D22 · Diccionario de ingredientes: base inicial a revisar

- `nutricion.terminos_ingrediente` (semilla `003_nutricion_referencia.sql`, 190 términos) dice cómo aparece cada ingrediente en un rótulo argentino.
  - Un término puede tener varias categorías: el dulce de leche es azúcar agregado y lactosa.
  - Las frases neutras evitan falsos positivos: "sin azúcar", "harina de arroz", "colorante caramelo".
- **Criterios conservadores:**
  - Gluten = trigo, avena, cebada y centeno (TACC, [Ley 26.588](https://www.argentina.gob.ar/normativa/nacional/162428/texto)); "harina" sin especificar el cereal se toma como trigo.
  - Con celiaquía, un producto sin gluten detectado pero sin el logo "Sin TACC" lleva un aviso de precaución: no detectar no es certificar.
  - Azúcares añadidos con el alcance de la ley y del manual de ANMAT (D23): jarabes, miel, maltodextrinas, jugos, pulpas, purés y la lactosa agregada como tal.
- **Límite:** un ingrediente que el diccionario no conoce no se detecta. Por eso, cuando no hay lista de ingredientes, el análisis lo dice (`sin_lista_de_ingredientes`) en lugar de dar el producto por apto.
- **Revisión pendiente:** el diccionario se escribió sin asesoría bromatológica. Antes del lanzamiento lo revisa un profesional en nutrición. La semilla es idempotente y la API lo recarga cada 10 minutos, así que una corrección no requiere desplegar la API.

### D23 · Sellos: Tabla 1 del Decreto 151/2022 con los criterios del manual de ANMAT

- **Umbrales** (segunda etapa, los definitivos de la [Tabla 1 del Decreto 151/2022](https://www.argentina.gob.ar/normativa/nacional/362577/texto)):

| Sello | Se calcula si se agregó | Umbral |
|---|---|---|
| Exceso en azúcares | Azúcar | Azúcares añadidos ≥ 10 % de la energía |
| Exceso en grasas totales · saturadas | Grasa | ≥ 30 % · ≥ 10 % de la energía |
| Exceso en sodio | Sodio | ≥ 1 mg/kcal o ≥ 300 mg cada 100 g o 100 ml; bebidas sin aporte energético: ≥ 40 mg cada 100 ml |
| Exceso en calorías | — | Con un sello de azúcares o grasas: ≥ 275 kcal cada 100 g, o ≥ 25 kcal cada 100 ml |
| Contiene edulcorantes · cafeína | — | Siempre que estén en la lista (la cafeína también de café, té, yerba mate o guaraná) |

- **Cada nutriente se evalúa solo si se agregó.** Lo dice el manual de aplicación aprobado por la Disposición ANMAT 11362/2024 ([texto del manual](http://www.legisalud.gov.ar/pdf/anmatdis11362_2024anexo.pdf), [copia](https://www.ocla.org.ar/noticias/32136104-anexo-i-disposicion-11362-2024-anmat-etiquetado-frontal)), título V: si a un alimento solo se le agregó azúcar, solo se verifica el criterio de azúcar añadido, y lo mismo vale para el sodio y las grasas. Un yogur con azúcar agregado no lleva el sello de grasas saturadas por la grasa de la leche.
- **Bebidas sin aporte energético:** hasta 4 kcal por porción. En ellas, hasta 0,5 g de azúcares añadidos por porción cuentan como cero.
- **Datos incompletos:**
  - Sin lista de ingredientes se asume que se agregaron los tres nutrientes.
  - Si el rótulo no informa los azúcares añadidos, se usan los totales (cota superior).
  - En los dos casos el resultado se marca `estimados`. Si falta un nutriente, ese sello no se evalúa y no se acusa una diferencia.
- **Para qué se usa:** completar la información de un producto sin sellos en la base y avisar (`sellos_no_coinciden`, nivel informativo) si los impresos no coinciden con la tabla. No reemplaza la [calculadora oficial de sellos](https://argentina.gob.ar/sites/default/files/instructivo_calculadora_de_sellos_empresa_v4_0.pdf) ni tiene valor oficial. No se modelan:
  - la primera etapa;
  - los productos no alcanzados (sin procesar, miel o yerba mate envasadas como tales);
  - los que se reconstituyen o se preparan;
  - la excepción de los edulcorantes de mesa;
  - la grasa propia de la leche en los lácteos.

### D24 · Base nutricional comunitaria: la IA propone, las personas confirman

- **Fuentes:** semilla, Open Food Facts (D25) y comunidad. Cada ficha guarda su fuente y una versión; el código de barras es inmutable.
- **Verificación:** una versión pasa de `provisorio` a `verificado` con dos confirmaciones de personas distintas (una por persona y versión). Corregirla abre una versión nueva, que vuelve a `provisorio`.
- **Propuestas:** de alta o de corrección, manuales o surgidas de una lectura con IA.
  - Una pendiente por persona y producto. La propia no se vota. Las pendientes de otros se muestran sin su autor.
  - **Resolución:** con 2 votos a favor y más a favor que en contra se acepta: la ficha cambia, y el autor y quienes votaron a favor quedan como confirmaciones de la versión nueva. Con 2 en contra y más en contra que a favor, se rechaza.
  - Si la ficha cambió desde que se hizo la propuesta, se descarta, en vez de pisar una versión que nadie revisó.
- **Revisión por IA de una lectura antes de que entre a la base:**
  - Confianza ≥ 0,7 y tabla con base conocida (por 100 g/ml o por porción).
  - Controles de coherencia: energía contra macronutrientes (Atwater, ±25 %), azúcares que no superan los carbohidratos ni los añadidos a los totales, saturadas y trans que no superan las totales, macronutrientes que no superan los 100 g (con margen de redondeo).
  - Con una incoherencia grave, la lectura se le muestra a la persona pero no entra a la base.
- **Qué hace una lectura que pasa:**
  - si coincide con la ficha vigente, la confirma (con la tolerancia de redondeo de los rótulos: 5 kcal, 0,5 g, 10 mg o 5 %);
  - si otra persona ya propuso lo mismo, cuenta como voto a favor;
  - si difiere, abre una propuesta con las diferencias;
  - si el producto no existe, lo da de alta como `provisorio` con la confirmación de quien lo escaneó.
- **Sin datos de salud:** el esquema `nutricion` guarda fichas, propuestas y votos con el usuario que los hizo, nunca qué consumió ni para quién escaneó.
- **Robustez:** si registrar el aporte falla, el escaneo igual responde (la persona ya pagó la lectura) y el error queda en el log.

### D25 · Open Food Facts: importación con atribución

- `npm run db:importar-off` carga productos desde el volcado JSONL (también comprimido) o por código de barras con la API v2 ([documentación](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
  - Se identifica con un User-Agent genérico y no envía datos de usuarios.
  - Inserta o actualiza por código de barras solo las fichas que vienen de Open Food Facts: nunca pisa una de la comunidad ni de la semilla.
- **Filtro:** productos vendidos en Argentina (etiqueta `en:argentina`), con código válido, nombre, y lista de ingredientes o algún nutriente. Se informan los descartes por motivo.
- **Conversión:** sodio, potasio y fósforo de g a mg; energía en kcal (o kJ / 4,184). Los alérgenos se toman de las etiquetas de Open Food Facts que corresponden a los del Código Alimentario Argentino.
  - "Sin TACC" solo con la etiqueta argentina (`es:sin-tacc` y sus variantes), nunca deducido de un "sin gluten" de otro país, porque el umbral y la certificación difieren.
  - Los sellos no se importan: los calcula el analizador (D23).
- **Licencia:** la base de Open Food Facts es [ODbL](https://wiki.openfoodfacts.org/ODBL_License).
  - Cada ficha importada muestra la atribución y el enlace al producto de origen.
  - Si se distribuye una base derivada, sus mejoras deben compartirse con la misma licencia; conviene confirmarlo con un abogado antes de publicar datos.
- Las fichas importadas nacen `provisorio`: las verifica la comunidad como a las demás.

### D26 · Créditos y consentimiento en los escáneres con foto

- **Quién paga:** una familia con suscripción en prueba o activa de la que quien escanea es integrante activo y no dependiente. Se elige, en este orden:
  1. una familia que comparte con la persona escaneada;
  2. la familia de la que quien escanea es titular;
  3. la más antigua.
  Sin ninguna, `402 suscripcion_no_habilitada`. Un dependiente no usa los créditos de la familia: el escaneo con foto lo hace quien lo cuida.
- **Orden de los controles, antes de reservar créditos:** proveedor configurado, imagen válida, acceso a la historia, consentimiento para IA de la persona (`403 consentimiento_ia_requerido`) y familia que paga. Un pedido rechazado no reserva nada.
- **Cobro real:**
  - Se reservan 20 créditos (etiqueta) o 25 (plato) y se confirma lo que informa el proveedor (tokens y unidades) con la tarifa del modelo que respondió.
  - Si la foto no sirve (etiqueta ilegible, sin comida) o la respuesta es inválida, la reserva se libera.
- **Acceso:** basta con lectura de la historia, porque el escaneo no modifica la historia: el registro en el diario es un paso aparte (`registroSugerido`), que exige escritura.

### D27 · Pendientes deliberados de nutrición

| Pendiente | Nota |
|---|---|
| Tarifas de Bedrock | `facturacion.tarifas_ia` solo tiene las tarifas de desarrollo (`llm_demo`). En producción hacen falta filas para `ocr_etiqueta` y `vision_plato` con el proveedor `bedrock` y los modelos configurados (principal y de respaldo); sin ellas no se puede confirmar el consumo y la reserva queda sin cerrar. |
| Prueba real del adaptador de visión | Se probó con un proveedor falso. Falta una llamada real a Bedrock y un set de evaluación con etiquetas y platos argentinos antes de cada cambio de modelo (ver arquitectura, stack). |
| Revisión del diccionario | Por un profesional en nutrición (D22). |
| Límite de tasa de los escáneres | Además de los créditos, un límite por persona (D10). |
| Casos de sellos no modelados | Ver D23. |
| Importación inicial de Open Food Facts | Correr el importador con el volcado completo y programar su actualización (D25). |
| Moderación de abusos | Hoy cualquier usuario propone y vota. Con volumen, ponderar por reputación y permitir reportar fichas. |
| Escaneo en la app | Lector de códigos de barras y cámara en React Native; el análisis por código funciona sin conexión si la app guarda las fichas. |

### D28 · Mediciones particionadas por mes

- `clinica.registros_biometricos` es la tabla de más volumen (un monitor continuo que mide cada 5 minutos genera 288 lecturas por día). Se particiona por rango de `medido_en`, un mes UTC por partición, sin TimescaleDB (no está en RDS, ver arquitectura).
- **Particiones en un esquema aparte** (`particiones`): la API no tiene permiso sobre él, así que solo lee y escribe por la tabla madre, con su RLS.
- **Creación:** la migración deja todos los meses hasta fines de 2027 (y una partición `historico` para lo anterior a 2026). Una tarea diaria (`asegurar_particiones_biometria`, `SECURITY DEFINER`, con advisory lock) mantiene tres meses por delante; no acepta fechas a más de dos años.
- **Consecuencias:**
  - la clave primaria es `(id, medido_en)`, y `medido_en` no se modifica (mover una fila de partición la borraría y la volvería a insertar);
  - la unicidad por origen no se puede expresar con un índice único entre particiones: la garantiza un advisory lock por persona y origen durante el guardado (D29).

### D29 · Cada origen es la fuente de verdad de sus mediciones

- **Identidad:** cada medición sincronizada o de un equipo tiene `(origen, origen_id)`: el UUID de HealthKit, el id de Health Connect o, para Bluetooth, el equipo, el tipo y la hora (y la secuencia en los glucómetros). Reenviar el mismo lote no duplica.
- **Cambios:**
  - si el valor o el detalle cambian, se actualiza;
  - si cambian el tipo o la fecha, se da de baja la anterior (`motivo_baja = 'origen'`) y se crea otra;
  - una versión de Health Connect más vieja (`lastModifiedTime`) no pisa la guardada;
  - lo que la plataforma informa como borrado se da de baja.
- **Lo que decide la persona prevalece:** una medición que la persona dio de baja en Nexia no vuelve aunque la plataforma o el equipo la reenvíen (`omitidas`). Una sincronizada solo admite nota y reserva (`409 registro_sincronizado`): el valor se corrige en el origen.
- **Historial:** las cargas manuales tienen versiones con autor, como los eventos (D14). De las sincronizadas solo queda en el historial la baja que hizo la persona: sus versiones las lleva la plataforma.
- **Contratos con la app** (D32): la app de iOS lee Apple Salud con `HKAnchoredObjectQuery`, que también devuelve los objetos borrados ([HKAnchoredObjectQuery](https://developer.apple.com/documentation/healthkit/hkanchoredobjectquery), [HKDeletedObject](https://developer.apple.com/documentation/healthkit/hkdeletedobject)). La de Android usa el token de cambios de Health Connect ([sincronizar datos](https://developer.android.com/health-and-fitness/guides/health-connect/develop/sync-data)).

### D30 · Duplicados entre orígenes

- La misma glucemia puede llegar cargada a mano, desde el glucómetro por Bluetooth y desde Apple Salud (si la app del glucómetro también escribe ahí). Se reconoce como duplicada una medición del mismo tipo, de **otro origen**, con ±2 minutos de diferencia y el mismo valor (tolerancia del 1 % o 0,1; en la diastólica, 1 % o 1 mmHg).
- El duplicado se guarda con `duplicado_de` y no se descarta: si se da de baja la principal, el duplicado más antiguo pasa a serlo y el dato sigue contando en los resúmenes.
- Los pasos no se comparan: son totales diarios de cada plataforma, que ya combinan sus fuentes.
- Las muestras que escribe la propia app de Nexia en Apple Salud o Health Connect se descartan al sincronizar (`BIOMETRIA_APPS_PROPIAS`): ya están guardadas con su origen real.

### D31 · Evaluación determinística y aviso de valores críticos

- **Evaluación** de cada medición frente al objetivo personal del motor de reglas (D11) o, si no hay uno, frente a una referencia general. Sin IA. Es un punto de partida conservador que deben revisar profesionales antes del lanzamiento:
  - **Glucemia:** < 54 mg/dL muy baja, 54–69 baja, 70–180 en rango, 181–250 alta, > 250 muy alta, del [consenso internacional de tiempo en rango](https://pmc.ncbi.nlm.nih.gov/articles/PMC6973648/) (Battelino y col., Diabetes Care 2019). El rango personal de la diabetes reemplaza 70–180 salvo que esté en conflicto.
  - **Presión en domicilio:** ≥ 135/85 mmHg es alta, el umbral para mediciones en casa del [documento de posición de la Sociedad Europea de Hipertensión de 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC9904446/); ≥ 180 o ≥ 120 muy alta; < 90/60 baja. Los objetivos personales de presión son "menor que", así que alcanzarlos ya es alto.
  - **Saturación de oxígeno:** < 90 % muy baja, < 95 % baja. **Temperatura:** < 35 °C muy baja, ≥ 37,5 °C alta, ≥ 40 °C muy alta. **Frecuencia en reposo:** < 40 muy baja, < 50 baja, > 100 alta, > 120 muy alta.
- **Aviso:** los niveles `muy_` son críticos. Los mismos umbrales están en la base (`clinica.nivel_critico_biometrico`, con una prueba que los compara con los de la API). Un trigger publica `clinica.biometria.valor_critico` en el outbox, y la respuesta de la sincronización o de las lecturas los trae en `criticas`, para que la app avise en el momento. No avisa:
  - por mediciones de más de 24 horas (una sincronización atrasada no debe disparar avisos viejos);
  - por duplicados;
  - otra vez si la medición cambia sin cambiar de nivel.
- **GMI:** solo con glucemia de monitor continuo (muestra intersticial), 14 días o más y datos en el 70 % de ellos, el mínimo del mismo consenso. Fórmula de [Bergenstal y col., Diabetes Care 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC6196826/): `3,31 + 0,02392 × promedio (mg/dL)`. Se informa como estimación, no como HbA1c.
- **Informa, no prescribe:** derivar al médico o sugerir actividad son las alertas predictivas, que quedan pendientes (D33) por el riesgo regulatorio (arquitectura, riesgo 1).

### D32 · Plataformas y equipos: el teléfono transporta, el servidor interpreta

- **Apple Salud y Health Connect:** la app manda las muestras con los identificadores y unidades de cada plataforma y el servidor convierte. Así una corrección de unidades o de mapeo no necesita una versión nueva de la app.
  - HealthKit: `HKUnit.percent()` va de 0 a 1 ([HKUnit](https://developer.apple.com/documentation/healthkit/hkunit)); la presión llega como correlación con sus dos muestras ([HKCorrelationTypeIdentifier.bloodPressure](https://developer.apple.com/documentation/healthkit/hkcorrelationtypeidentifier/bloodpressure)); el momento de la glucemia, de [HKMetadataKeyBloodGlucoseMealTime](https://developer.apple.com/documentation/healthkit/hkmetadatakeybloodglucosemealtime).
  - Health Connect: las constantes enteras de [BloodGlucoseRecord](https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/BloodGlucoseRecord) y de los demás registros ([tipos de datos](https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types)) se traducen al vocabulario de Nexia.
  - La serie continua de frecuencia cardíaca no se guarda (volumen alto y poco uso clínico en un PHR); sí la de reposo.
- **Bluetooth:** la app no decodifica; reenvía los bytes de cada notificación con la característica y la hora de recepción, y el servidor los interpreta con los formatos de la [GATT Specification Supplement](https://www.bluetooth.com/specifications/gss/) del Bluetooth SIG (glucosa y su contexto, peso, composición corporal, presión, temperatura y frecuencia cardíaca, con los valores especiales de SFLOAT y FLOAT).
  - **Glucómetros:** se piden solo los registros nuevos con el Record Access Control Point del [Glucose Service](https://www.bluetooth.com/specifications/specs/glucose-service-1-0-1/) ("registros con secuencia ≥ n"). Si el equipo se reinicia y la numeración vuelve a empezar, `reiniciarSecuencia` los pide todos; el identificador incluye la hora, así que no se mezclan con los anteriores.
  - **Reloj del equipo:** su hora local en la zona de la persona. Si está más de 10 minutos adelantado respecto de la recepción, la lectura se descarta: guardarla con una hora equivocada sería peor que perderla.
  - **Frecuencia cardíaca:** una medición por minuto con promedio, mínimo y máximo, en lugar de una por latido.
  - **Oxímetros** (Pulse Oximeter Service): no se implementaron; sus formatos no están en la GATT Specification Supplement y no se pudieron verificar.
- **Tamaño de los envíos:** hasta 500 muestras y 1000 borradas por sincronización, y 2000 lecturas por envío Bluetooth; el límite del cuerpo JSON de la API es 1 MB.

### D33 · Pendientes deliberados de biometría

| Pendiente | Nota |
|---|---|
| Alertas predictivas | Tendencia de la glucosa con monitor continuo (velocidad de cambio y proyección) que sugiera actividad física o consultar al médico, con el diario nutricional y la medicación como contexto. Requiere criterios clínicos definidos con profesionales y el análisis regulatorio (riesgo 1). |
| Revisión clínica de los umbrales | Los de D31 son un punto de partida a revisar por profesionales, incluidos los de niños y embarazadas, que hoy no se distinguen. |
| Notificación de valores críticos | El evento queda en el outbox; falta el relay que lo envíe por push a la persona y a quien la cuida (con su permiso). |
| Pruebas con equipos y teléfonos reales | Los decodificadores se probaron con bytes armados según la especificación, y las plataformas con muestras armadas según su documentación. Faltan pruebas con glucómetros, balanzas y tensiómetros reales y con la app en iOS y Android. |
| Identificadores y unidades de HealthKit | El contrato asume los nombres de los identificadores (`HKQuantityTypeIdentifier…`) y las unidades como texto (`mg/dL`, `count/min`); la app debe mandarlos así. |
| Composición corporal en varios paquetes | La unión de mediciones que el equipo parte en varios paquetes y el valor que indica una medición fallida no figuran en la GATT Specification Supplement y no se pudieron verificar: probar con equipos reales. |
| Oxímetros | Pulse Oximeter Service sin implementar (D32); la saturación llega por Apple Salud y Health Connect. |
| Monitores continuos por API del fabricante | Hoy llegan por Apple Salud y Health Connect (riesgo 4); las APIs de los fabricantes requieren acuerdos comerciales. |
| Conservación | Sin política de purga de mediciones viejas: las particiones permiten archivar meses completos cuando se defina. |
