# Integraciones (puertos y adaptadores)

Cada servicio externo se define como una interfaz (puerto) que usan los módulos de dominio, con uno o más adaptadores intercambiables. El dominio nunca importa el SDK de un proveedor.

| Carpeta | Puerto | Adaptadores previstos |
|---|---|---|
| `llm/` | `ProveedorLlm`, `Desidentificador` | LLM vía Bedrock / Azure OpenAI / Vertex (dentro del perímetro cloud); Presidio para desidentificar |
| `ocr/` | `MotorOcr` | Extracción de la capa de texto del PDF primero; Textract o Document AI solo para escaneados |
| `almacenamiento/` | `AlmacenEstudios` | S3 o GCS con cifrado KMS y URLs firmadas de pocos minutos |
| `cifrado/` | `CifradorCampos` | **Local** (AES-256-GCM + HMAC, desarrollo y pruebas); AWS KMS para producción |
| `pagos/` | `ProveedorPagos` | **Mercado Pago** (suscripciones sin plan, Checkout Pro, webhooks con `x-signature`); sin credenciales, `PagosNoConfigurados` (503); Stripe para otros mercados |
| `notificaciones/` | `Notificador` | FCM / APNs (push), email transaccional |
