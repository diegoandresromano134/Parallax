# Integraciones (puertos y adaptadores)

Cada servicio externo se define como una interfaz (puerto) que usan los módulos de dominio, con uno o más adaptadores intercambiables. El dominio nunca importa el SDK de un proveedor.

| Carpeta | Puerto | Adaptadores previstos |
|---|---|---|
| `llm/` | `ProveedorLlm`, `Desidentificador` | LLM vía Bedrock / Azure OpenAI / Vertex (dentro del perímetro cloud); Presidio para desidentificar |
| `ocr/` | `MotorOcr` | Extracción de la capa de texto del PDF primero; Textract o Document AI solo para escaneados |
| `vision/` | `ProveedorVision` | **Amazon Bedrock** (salida estructurada con JSON Schema, modelo de respaldo ante una negativa); sin proveedor, `VisionNoConfigurada` (503). Solo recibe imágenes depuradas con `depurarImagen` (sin EXIF, XMP ni comentarios) |
| `almacenamiento/` | `AlmacenEstudios` | **Amazon S3** (URLs firmadas de 5 minutos; la de carga fija tipo, tamaño y SHA-256; cifrado SSE-KMS del bucket); sin bucket, `AlmacenNoConfigurado` (503) |
| `cifrado/` | `CifradorCampos` | **Local** (AES-256-GCM + HMAC, desarrollo y pruebas); AWS KMS para producción |
| `pagos/` | `ProveedorPagos` | **Mercado Pago** (suscripciones sin plan, Checkout Pro, webhooks con `x-signature`); sin credenciales, `PagosNoConfigurados` (503); Stripe para otros mercados |
| `notificaciones/` | `Notificador` | FCM / APNs (push), email transaccional. Pendiente: lo usará el relay del outbox, p. ej. para `clinica.toma.sin_registrar` (módulo C) y `clinica.biometria.valor_critico` (módulo E) |
