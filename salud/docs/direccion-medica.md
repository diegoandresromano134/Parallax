# Dirección médica: estadísticas y firma hash

El Director médico ve las estadísticas prestacionales, las liquidaciones, las autorizaciones y las compras de farmacia. Su **firma** es obligatoria para pagar:

- **Liquidaciones de prestadores** (ambulatorio e internación).
- **Compras médicas:** medicamentos, insumos médicos, prestaciones y honorarios médicos.

Sin su firma válida, el servidor **rechaza el pago**.

| Pieza | Archivo |
|---|---|
| Documento canónico, hash, estado de firma, habilitación de pago, estadísticas | `js/core/firmas.js` |
| Servidor: clave del médico, enviar, firmar, observar, retirar, verificar | `server/firmas.js` (conectado en `server/server.js`) |
| Tablero, bandeja y revisión del documento | `js/vistas/direccion.js`, `css/direccion.css` |
| Recuadro de firma y envío desde la liquidación y la compra | `js/firmas-servicio.js` (`SALUD.firmaUI`) |
| Pruebas (circuito completo con usuarios reales e intentos de saltear la firma) | `test/firmas.test.js` |

## Circuito

```
Prestaciones (liquidación)                     Director médico                      Finanzas
o Finanzas (compra)
──────────────────────────                     ───────────────                      ────────
Ficha de la liquidación o compra
  «Enviar a firma del Director médico»  ──▶   Bandeja de firmas
  · se congela el documento canónico          · revisa TODO: prestaciones, valor
    y su hash SHA-256                           de convenio, débitos, auditorías,
  · la liquidación pasa a «En firma»            comprobante, adjuntos (con su huella)
    y ya no se puede modificar                · «Firmar con mi PIN»  ─────────────▶   La factura llega habilitada:
                                              · u «Observar y devolver» ──┐           recién ahí se puede pagar
  ◀──────────────────────────────────────────────────────────────────────┘
  La observación aparece en la ficha; se corrige y se reenvía
```

- **Liquidación.** Al firmarse se **aprueba sola**: se congelan los importes y se crea la factura en *Facturas de gastos*, ya habilitada para pagar. La aprobación directa ya no existe: la firma es la aprobación.
- **Compra.** Contabilidad la carga como siempre. No se puede pagar hasta que el médico la firma. Mientras tanto, la lista muestra «Falta la firma médica», «En firma» u «Observada» en lugar de «Pagar».

## Qué se firma: el documento canónico

`documentoLiquidacion` y `documentoCompra` arman un JSON con las **claves ordenadas** (`canonico`), así el mismo contenido da siempre el mismo texto y el mismo hash.

- **Liquidación:**
  - prestador y su CUIT, período y ámbito;
  - factura;
  - **cada prestación**: fecha, afiliado, código, cantidad, autorización, facturado, valor de convenio, débito y motivo;
  - débitos de auditorías;
  - totales;
  - si se envió sin las auditorías compartidas.
- **Compra:**
  - proveedor y su CUIT, comprobante y categoría;
  - neto, IVA, percepciones y total;
  - ítems;
  - la **huella SHA-256 de cada archivo adjunto**: la factura y el remito quedan atados a la firma.

El hash es `SHA-256(documento canónico)`. Lo que se firma es el texto `SGS-FIRMA-1|<id de la firma>|<tipo>|<id del documento>|<hash>|<fecha de firma>`. Así la firma queda atada a ese documento, a ese pedido y a ese momento, y no se puede reusar en otro.

## La clave del médico

- **Clave propia.** La primera vez, el médico crea su firma con un **PIN de firma** (al menos 6 caracteres, distinto de su contraseña) y su **matrícula**. El servidor genera un par **Ed25519**.
- **La privada queda cifrada.** Se guarda con **AES-256-GCM**, con una clave derivada del PIN por **scrypt** (N = 2¹⁵). Sin el PIN no se puede firmar: tampoco desde Dirección ni con acceso a los archivos del servidor.
- **Límite de intentos.** El PIN admite 5 intentos cada 15 minutos.
- **Verificable sin el sistema.** Cada firma guarda la clave pública y su huella. Cualquiera puede verificarla con OpenSSL o con `crypto.verify` de Node.
- **Cambiar el PIN** exige el PIN actual y genera claves nuevas. Las firmas anteriores siguen siendo verificables, porque cada una tiene su clave pública.

## Integridad: firma invalidada

La firma vale para **ese** documento. Al verificar se recalcula el documento con los datos actuales.

- **Antes de firmar.** Si algo cambió entre el envío y la firma (por ejemplo, un valor de convenio o un importe), el servidor **no deja firmar** y pide reenviarlo.
- **Después de firmar.** Si alguien modifica la compra (importe, proveedor, adjuntos), la firma queda **invalidada** y el pago se vuelve a bloquear hasta que se reenvíe y se vuelva a firmar.
- **Facturas de liquidaciones.** Solo es pagable **la** factura que generó la firma y **por el importe firmado**. Una copia o un importe editado no pasa.

## Dónde se bloquea (servidor)

`server/server.js`, en cada operación:

- **Pagos.** Un pago (`movimientos` de egreso con `gastoId`) se rechaza si la factura requiere firma y no la tiene válida. El mensaje dice por qué: falta la firma, está en la bandeja, fue observada o la firma quedó invalidada.
- **Liquidaciones en firma.** No se modifican ni se borran.
- **Liquidaciones aprobadas.** Solo pueden pasar a «Pagada».
- **Estados reservados.** Nadie puede poner a mano «En firma» ni «Aprobada»: la única vía es la firma.
- **La colección `firmas`.** La escribe solo el servidor.
- **Roles que firman.** Solo el rol **Dirección médica** (`firmaMedica`) firma u observa. Dirección (admin) ve todo, pero no firma por el médico.

## Estructura de la base de datos

Colección `firmas`, un registro por cada envío:

| Campo | Contenido |
|---|---|
| `tipo`, `refId` | `liquidacion` o `compra` y el id del documento |
| `estado` | `pendiente` · `firmada` · `observada` · `anulada` (retirada) · `reemplazada` (se reenvió) |
| `documento`, `hash` | El documento canónico congelado y su SHA-256 |
| `resumen` | Importe, prestador o proveedor, período y detalle (para la bandeja) |
| `enviadoPor`, `enviadoEn`, `mensaje` | Quién lo envió, cuándo y con qué nota |
| `firma` | `algoritmo` (Ed25519), `valor`, `texto` firmado, `firmadoEn`, `huella`, `publicaPem`, `firmante` (nombre, matrícula, usuario) |
| `observacion` | Texto, quién y cuándo, si la devolvió |
| `historial[]` | enviado · firmado · observado · retirado, con fecha y usuario |

Las claves de los médicos están en `data/firmas/claves.json`: clave pública, clave privada cifrada, sal, IV, tag, huella y matrícula.

En PostgreSQL:

```sql
CREATE TABLE firmas_medicas (
  id text PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('liquidacion','compra')),
  ref_id text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('pendiente','firmada','observada','anulada','reemplazada')),
  documento jsonb NOT NULL,
  hash char(64) NOT NULL,
  enviado_por text NOT NULL, enviado_en timestamptz NOT NULL, mensaje text,
  firmante_id text REFERENCES usuarios (id), firmado_en timestamptz,
  algoritmo text, firma text, clave_publica text, huella text,
  observacion jsonb
);
CREATE UNIQUE INDEX una_firma_viva ON firmas_medicas (tipo, ref_id) WHERE estado IN ('pendiente','firmada','observada');
CREATE TABLE claves_firma (usuario_id text PRIMARY KEY, publica text, privada_cifrada bytea, sal bytea, iv bytea, tag bytea, huella text, matricula text, creada timestamptz);
```

## API (`/api/firmas/…`)

| Ruta | Quién | Para qué |
|---|---|---|
| `GET clave` · `POST clave {pin, matricula, pinActual?}` | Director médico | Ver o crear su firma (o cambiar el PIN) |
| `POST enviar {tipo, refId, mensaje}` | Prestaciones (liquidación) · Finanzas (compra) | Enviar a la bandeja |
| `POST :id/firmar {pin}` | Director médico | Firmar (y aprobar la liquidación) |
| `POST :id/observar {texto}` | Director médico | Devolver con observación |
| `POST :id/anular` | Quien lo envió o Dirección | Retirarlo de la bandeja |
| `GET :id/verificar` | Quien lo puede ver | Hash actual contra el firmado y verificación criptográfica de la firma |

## Tablero de la Dirección médica

- **Indicadores:** pendientes de firma (con el importe), firmado en el mes, siniestralidad, porcentaje de débitos en 12 meses y prácticas con autorización previa.
- **Para firmar:** lo más viejo primero.
- **Gráficos:**
  - costo prestacional del mes (liquidaciones, farmacia e insumos);
  - siniestralidad mensual con el máximo recomendado;
  - prestadores con su porcentaje de débito;
  - prácticas más facturadas;
  - autorizaciones (con y sin autorización, y lo debitado);
  - auditorías por resultado;
  - compras de farmacia e insumos por proveedor;
  - validaciones de identidad de las credenciales.

## Validez legal

Es una **firma electrónica** con integridad criptográfica: Ed25519 sobre un hash SHA-256, con clave protegida por PIN y registro de actividad. Para la **firma digital** con plena validez legal (Ley 25.506), hace falta un certificado emitido por un **certificador licenciado**, por ejemplo con un token en el que el médico guarda su certificado.

El circuito ya está preparado para eso. Solo cambia dónde vive la clave privada: en el token del médico en lugar del servidor. El documento canónico, el hash, la bandeja y los bloqueos quedan igual.

## Demostración

En la demostración (y el simulador), el rol **Dirección médica** firma con una firma **HMAC-SHA256 de demostración** marcada como tal. Con el servidor es Ed25519.

El primer ingreso pide crear el PIN y la matrícula. La bandeja trae trabajo para probar el circuito:

- una liquidación del mes en firma;
- una compra de medicamentos en firma;
- una compra de insumos observada, que Contabilidad puede corregir y reenviar.
