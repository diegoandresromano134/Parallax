# Credenciales digitales

Este documento describe el módulo de credenciales digitales. Lee el padrón del módulo Comercial: titulares en estado **Activo** y su grupo familiar. Expone las APIs que consume la **App del afiliado**.

| Pieza | Archivo |
|---|---|
| Reglas (grupo familiar, estados, emisión, vencimientos, renovación, TOTP, QR) | `js/core/credenciales.js` |
| Servidor: token, QR, validación, revisión programada, App y prestadores | `server/credenciales.js` |
| WhatsApp (Cloud API de Meta o Twilio) y webhook de estados | `server/whatsapp.js` |
| Pantallas: credenciales, validador, vista previa de la App | `js/vistas/credenciales.js`, `js/vistas/validador.js`, `js/vistas/app-afiliado.js` |
| Tarjeta, carrusel 3D, QR y token | `js/credencial-ui.js`, `css/credenciales.css` |
| Generador de QR (MIT, incluido sin cambios) | `js/lib/qrcode.js` |
| Pruebas | `test/credenciales.test.js` |

---

## 1. Estructura de la base de datos

### Titular → grupo familiar

El padrón ya existe en Comercial. Un **titular** es un registro de `afiliados`, y su grupo familiar va en `integrantes`.

Cada integrante tiene un `id` estable, así su credencial no se mezcla si se agrega o se reordena alguien. Al titular le corresponde el número **/00**. El resto recibe /01, /02… en orden de alta, y un número nunca se reutiliza.

En la tarjeta el orden es: titular, cónyuge, hijos del mayor al menor y otros.

### Colecciones nuevas

Las escribe **solo el servidor**: nadie puede extender un vencimiento desde el navegador.

| Colección | Campos principales |
|---|---|
| `credenciales` | `afiliadoId` (titular), `miembroId`, `numero` (AF-010231/01), `version` (sube al renovar o renovar claves e invalida el QR anterior), `estado` (activa · vencida · anulada), `emitidaEn`, `vencimiento`, `vencidaEn`, `avisoPrevioEn`, `avisoVencidaEn` (para no repetir avisos), `renovaciones[]` |
| `tokensCredencial` | historial de tokens: `credencialId`, `codigoHash` (HMAC, **nunca el número**), `creadoEn`, `venceEn`, `estado` (vigente · usado · vencido · anulado), `origen` (app · panel), `dispositivo`, `intentosFallidos`, `usadoEn`, `usadoPor` |
| `validacionesCredencial` | cada validación de un prestador: método (QR o token), resultado, motivo, prestador, fecha, IP |
| `avisosCredencial` | avisos por email y WhatsApp: tipo (vencida · por vencer), canal, destino enmascarado, estado (enviado · entregado · leído · error · sin contacto), id del mensaje, intentos |
| `renovacionesCredencial` | pedidos de renovación desde la App o el portal, con los datos de contacto y salud que informa el afiliado; estado pendiente · aprobada · rechazada |

### Estado efectivo

El estado que se muestra no sale de un solo campo. Combina la credencial, el afiliado y la fecha:

| Estado | Cuándo |
|---|---|
| **Activa** | Vigente y lejos del vencimiento |
| **Por vencer** | Faltan 15 días o menos |
| **Vencida** | Pasó la fecha |
| **Suspendida** | El afiliado está suspendido en el padrón |
| **Baja** | El afiliado se dio de baja o el integrante salió del grupo |

### Esquema recomendado en PostgreSQL

```sql
CREATE TABLE afiliados_miembros (            -- titular y grupo familiar
  id            text PRIMARY KEY,
  titular_id    text NOT NULL REFERENCES afiliados (id),   -- el titular apunta a sí mismo
  parentesco    text NOT NULL CHECK (parentesco IN ('Titular','Cónyuge','Conviviente','Hijo/a','Padre','Madre','Otro')),
  nombre text NOT NULL, dni text, nacimiento date,
  salud jsonb                                  -- condiciones, medicación, alergias (declaración)
);
CREATE TABLE credenciales (
  id text PRIMARY KEY,
  miembro_id text NOT NULL REFERENCES afiliados_miembros (id),
  numero text NOT NULL UNIQUE,                 -- AF-010231/01
  version int NOT NULL DEFAULT 1,
  estado text NOT NULL CHECK (estado IN ('activa','vencida','anulada')),
  emitida_en date NOT NULL, vencimiento date NOT NULL, vencida_en date,
  aviso_previo_en date, aviso_vencida_en date
);
CREATE INDEX credenciales_vencimiento ON credenciales (vencimiento) WHERE estado = 'activa';
CREATE TABLE tokens_credencial (
  id text PRIMARY KEY,
  credencial_id text NOT NULL REFERENCES credenciales (id),
  codigo_hmac char(64) NOT NULL,               -- HMAC-SHA256 con clave del servidor
  creado_en timestamptz NOT NULL, vence_en timestamptz NOT NULL,
  estado text NOT NULL CHECK (estado IN ('vigente','usado','vencido','anulado')),
  origen text, dispositivo text, intentos_fallidos int DEFAULT 0,
  usado_en timestamptz, usado_por text
);
CREATE UNIQUE INDEX un_token_vigente ON tokens_credencial (credencial_id) WHERE estado = 'vigente';
CREATE TABLE validaciones_credencial (id text PRIMARY KEY, credencial_id text, prestador_id text, metodo text, resultado text, motivo text, fecha timestamptz, ip inet);
CREATE TABLE avisos_credencial (id text PRIMARY KEY, titular_id text, tipo text, canal text, destino text, estado text, mensaje_id text, intentos int, fecha timestamptz);
CREATE TABLE renovaciones_credencial (id text PRIMARY KEY, titular_id text, origen text, estado text, contacto jsonb, salud jsonb, creado_en timestamptz, revisado_por text, revisado_en timestamptz, motivo_rechazo text);
```

---

## 2. Vencimientos: tarea programada y webhooks

### Revisión programada

Corre a los 10 segundos de arrancar el servidor y después cada hora (`SALUD_CREDENCIALES_REVISION_MIN`). Es **idempotente**: se puede correr cuantas veces haga falta sin duplicar avisos.

1. **Marca las vencidas.** Toda credencial `activa` con `vencimiento < hoy` pasa a `vencida`, y sus tokens vigentes se anulan.
2. **Avisa una vez por familia.** Arma un solo aviso por titular, con todas las credenciales que vencieron, y lo envía por **email** y por **WhatsApp**. Marca `avisoVencidaEn` en cada credencial: ese campo es lo que impide repetir el aviso.
3. **Avisa antes del vencimiento.** Hace lo mismo con las que vencen dentro de los próximos 15 días (`avisoPrevioEn`).
4. **Reintenta los fallidos.** Los avisos con error se reintentan hasta 3 veces, con al menos una hora de separación.
5. **Deja todo registrado.** La revisión queda en el registro de actividad, y cada aviso en `avisosCredencial`.

Desde el panel, *Credenciales → Avisos de vencimiento → Revisar vencimientos ahora* corre la misma revisión. Con varios servidores, conviene que la corra uno solo, con un *lock* en la base o un cron externo que llame a ese mismo endpoint.

### WhatsApp

Los mensajes que inicia la empresa tienen que usar **plantillas aprobadas** en el WhatsApp Manager. Hay que crear dos, en `es_AR`:

- `credencial_vencida`: «Hola {{1}}: la credencial digital de {{2}} venció el {{3}}. Para reactivarla, actualizá tus datos en la App o comunicate con nosotros.»
- `credencial_por_vencer`: igual, avisando que vence el {{3}}.

Se envía con `POST https://graph.facebook.com/v26.0/{PHONE_NUMBER_ID}/messages` y `type: "template"`.

| Variable | Para qué |
|---|---|
| `SALUD_WHATSAPP_TOKEN`, `SALUD_WHATSAPP_PHONE_ID` | Credenciales de la Cloud API |
| `SALUD_WHATSAPP_VERSION` | Versión de la Graph API (por defecto `v26.0`) |
| `TWILIO_WHATSAPP_FROM` | Alternativa: enviar por Twilio |

Mientras no esté configurado, el mensaje se escribe en la consola del servidor.

### Webhook de estados

La ruta `/api/webhooks/whatsapp` recibe los cambios de estado de cada mensaje:

- **Verificación (`GET`):** Meta manda `hub.verify_token` y el servidor lo compara con `SALUD_WHATSAPP_VERIFY_TOKEN`.
- **Estados (`POST`):** cada aviso pasa por *enviado → entregado → leído*, o queda en *error* con el código de Meta.
- **Firma:** se verifica con `X-Hub-Signature-256` (HMAC-SHA256 del cuerpo con `SALUD_WHATSAPP_APP_SECRET`). Sin firma válida, el webhook responde 401.

### Renovación por validación

Una credencial vencida **no se reactiva sola**:

1. El afiliado actualiza su teléfono, email, domicilio y la declaración de salud de cada integrante. Lo hace desde la App (`POST /api/app/v1/renovacion`), desde el portal o por teléfono.
2. Comercial revisa la diferencia entre lo informado y lo que figura en el padrón, y marca que **validó** los datos.
3. Recién entonces se renuevan todas las credenciales del grupo, con una versión nueva y un nuevo vencimiento a 12 meses.

Si el pedido se rechaza, el afiliado ve el motivo en la App.

---

## 3. Carrusel apilado 3D (componentes de pantalla)

En el sistema está en `js/credencial-ui.js` (`SALUD.credUI.carrusel`), en JavaScript con CSS.

- **Pila:** cada tarjeta recibe `--pos` = distancia a la de adelante. El CSS la ubica con `translate3d(0, pos × −14px, 0) scale(1 − pos × 0,055)` y la oscurece con `brightness`. Solo se ven tres, y la animación es por GPU (`transform`).
- **Swipe a la izquierda:** la tarjeta de adelante sale hacia la izquierda con un giro, pasa al fondo y adelanta la siguiente. Después del último integrante vuelve el titular (bucle). El swipe a la derecha trae de vuelta la última.
- **Gestos:** eventos de puntero con `setPointerCapture` (mouse, dedo o lápiz). Durante el arrastre, la tarjeta sigue al dedo con `rotateY` y `rotateZ`. El cambio se dispara pasados los 70 px.
- **Accesibilidad:** las flechas del teclado mueven el carrusel, y hay puntos por integrante, `aria-live` con «Cónyuge: Laura Pérez (2 de 4)» e `inert` en las tarjetas de atrás. Con `prefers-reduced-motion` no se anima.
- **Tarjeta:** formato ID-1 (1,586:1), color por plan, chip, brillo animado y sello «VENCIDA» o «SUSPENDIDA» cuando no es válida.

Para la App móvil se recomienda **React Native** con `react-native-gesture-handler` y `react-native-reanimated`. Las animaciones corren en el hilo de UI a 60 o 120 fps:

```tsx
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';

const UMBRAL = 90; // px de arrastre para pasar a la siguiente

/** Una tarjeta de la pila: pos 0 es la de adelante. */
function Capa({ pos, n, x, children }: { pos: number; n: number; x: SharedValue<number>; children: React.ReactNode }) {
  const estilo = useAnimatedStyle(() => {
    const arrastre = pos === 0 ? x.value : 0;
    // mientras se arrastra la de adelante, las de atrás se acercan
    const avance = pos > 0 ? interpolate(Math.min(Math.max(-x.value, 0), UMBRAL), [0, UMBRAL], [0, 1]) : 0;
    const p = Math.max(0, pos - avance);
    return {
      zIndex: n - pos,
      opacity: pos > 2 ? 0 : 1,
      transform: [{ perspective: 1200 }, { translateX: arrastre }, { translateY: -14 * p }, { scale: 1 - 0.055 * p }, { rotateZ: `${arrastre / 25}deg` }, { rotateY: `${arrastre / 30}deg` }]
    };
  });
  return <Animated.View style={[StyleSheet.absoluteFill, estilo]}>{children}</Animated.View>;
}

export function PilaCredenciales<T extends { credencialId: string }>({ tarjetas, renderTarjeta }: { tarjetas: T[]; renderTarjeta: (t: T) => React.ReactNode }) {
  const [frente, setFrente] = useState(0);
  const x = useSharedValue(0);
  const n = tarjetas.length;
  // bucle: después del último integrante vuelve el titular
  const pasarAtras = () => { setFrente((f) => (f + 1) % n); x.value = 0; };
  const gesto = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .onUpdate((e) => { x.value = e.translationX; })
    .onEnd((e) => {
      if (n > 1 && e.translationX < -UMBRAL) x.value = withTiming(-500, { duration: 220 }, (fin) => { if (fin) runOnJS(pasarAtras)(); });
      else x.value = withSpring(0);
    });
  return (
    <GestureDetector gesture={gesto}>
      <View style={{ aspectRatio: 1.586, marginTop: 28 }}>
        {tarjetas.map((t, i) => (
          <Capa key={t.credencialId} pos={(i - frente + n) % n} n={n} x={x}>{renderTarjeta(t)}</Capa>
        ))}
      </View>
    </GestureDetector>
  );
}
```

En una web o PWA con React, lo mismo se hace con **Framer Motion**: `drag="x"` con `onDragEnd` y `animate={{ y: -14 * pos, scale: 1 - 0.055 * pos }}`.

---

## 4. Token dinámico y QR: arquitectura y validación

Hay **dos mecanismos que se complementan**.

| | QR dinámico | Token numérico |
|---|---|---|
| Para qué | El prestador lo escanea: sin tipeo | Se dicta o se tipea, sin cámara |
| Algoritmo | **TOTP** (RFC 6238), HMAC-SHA-256, 8 dígitos, pasos de 30 s | 6 dígitos aleatorios del servidor (`crypto.randomInt`) |
| Lo genera | El **teléfono**, con su secreto (sirve incluso sin señal, si la App lo guardó) | El **servidor**, a pedido (necesita conexión) |
| Validez | Paso actual ±1 (tolera relojes desfasados) | 5 minutos (configurable de 3 a 5) |
| Reuso | Un mismo QR sirve en un solo prestador | Un solo uso; se anula a los 5 intentos fallidos |
| Se guarda | Nada: se recalcula | Solo `HMAC(clave, credencial:código)` |

- **Secretos sin base de datos.** El secreto TOTP de cada credencial es `HMAC(clave maestra, "qr:" + id + ":" + versión)`, así que no hay que guardarlo. Renovar la credencial, o «renovar claves» si se pierde el teléfono, sube la versión y deja inservibles los QR anteriores.
- **Contenido del QR.** Es `SGS1.<número sin símbolos>.<paso>.<código>`, solo con letras, números y puntos. Así lo leen bien los lectores de mano, que tipean con cualquier distribución de teclado.
- **Validación del prestador.** Se valida con `POST /api/validacion/v1` y `Authorization: Bearer pv_…` (una clave por prestador, revocable y guardada solo como hash). El cuerpo lleva el QR (`{ "qr": … }`) o el número y el token (`{ "numero": …, "token": … }`).
  - Aceptada: responde con nombre, número, plan, parentesco, vencimiento y DNI parcial.
  - Rechazada: responde solo con el motivo, sin datos personales. Así nadie puede adivinar afiliados.
- **Desde el panel.** *Prestacional → Validar credencial* hace lo mismo con la sesión del personal.
- **Modo sin conexión.** `GET /api/app/v1/credenciales` devuelve el paquete de la credencial firmado con **Ed25519**; la App verifica la firma con `GET /api/app/v1/clave-publica`. La App lo guarda cifrado:
  - En iOS y Android, con el Keychain o el Keystore.
  - En la web, con AES-GCM y una clave no exportable en IndexedDB.

  Sin señal se muestra la credencial; el token necesita conexión, y el QR puede seguir funcionando porque lo calcula el teléfono.
- **Probado contra el RFC.** La implementación de TOTP se prueba con los vectores oficiales del RFC 6238 en `test/credenciales.test.js`.

### API de la App del afiliado (`/api/app/v1`)

| Ruta | Para qué |
|---|---|
| `POST sesion/codigo` `{documento}` | Envía un código por email o SMS. Responde lo mismo exista o no el DNI |
| `POST sesion` `{desafio, codigo, dispositivo}` | Devuelve el token de sesión (Bearer, 90 días) |
| `GET credenciales` | Grupo familiar en orden de tarjeta, estado, secreto TOTP de cada credencial vigente y paquete sin conexión firmado |
| `POST credenciales/:id/token` | Token de 6 dígitos (solo credenciales vigentes) |
| `GET credenciales/:id/estado` | Activa · por vencer · vencida · suspendida |
| `GET/POST renovacion` | Estado del último pedido / enviar datos actualizados |
| `GET clave-publica` | Clave Ed25519 para verificar el paquete sin conexión |
| `DELETE sesion` | Cerrar sesión |

Más adelante, en la misma App: `autorizaciones` y `reintegros`.

La App y los prestadores autentican con un token Bearer, no con cookies. Por eso estas rutas aceptan pedidos de otro origen (CORS) sin abrir el panel a CSRF.
