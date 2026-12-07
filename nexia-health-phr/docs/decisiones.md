# Nexia Health PHR · Registro de decisiones

Decisiones de producto y de arquitectura tomadas durante el núcleo de usuarios, con su motivo y lo que queda abierto. Si una decisión cambia, se agrega una entrada nueva en lugar de editar la anterior.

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
