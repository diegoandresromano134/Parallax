# Chat interno en tiempo real

Este documento describe el widget de chat que aparece en todas las pantallas del sistema una vez que la persona inicia sesión. Va en el orden de los tres entregables: base de datos, burbuja arrastrable y presencia por WebSockets.

| Pieza | Archivo |
|---|---|
| Reglas compartidas (presencia, permisos, validaciones, tipos de archivo) | `js/core/chat.js` |
| Servidor en tiempo real (WebSocket, historial, grupos, adjuntos) | `server/chat.js` (conectado en `server/server.js`) |
| Widget: burbuja, panel, conversación, notas de voz, administración de grupos | `js/chat.js` |
| Estilos | `css/chat.css` |
| Pruebas (reglas y servidor con dos usuarios reales por WebSocket) | `test/chat.test.js` |

## Decisiones

- **Es 100 % interno.** El WebSocket corre en el mismo servidor y el mismo puerto que el sistema (`/api/chat/ws`). Mensajes, archivos y notas de voz quedan en la carpeta de datos de la empresa. No interviene ningún servicio externo.
- **Usa `ws`, no Socket.io.** Los navegadores ya traen `WebSocket`, así que no hay que cargar ninguna biblioteca en el navegador. Del lado del servidor, `ws` es una sola dependencia chica. Las salas, las confirmaciones y la reconexión que daría Socket.io están resueltas en unas pocas líneas: cada mensaje lleva un identificador temporal (`tmp`) que el servidor devuelve, y el navegador se reconecta con espera creciente. Pasar a Socket.io solo convendría con varios servidores detrás de un balanceador (ver [Escalar](#escalar)).
- **Comparte la sesión del sistema.** Entra quien tiene la cookie `HttpOnly` de su sesión. Además se exige que el pedido venga del mismo origen, lo que evita el secuestro de WebSocket entre sitios. Al cerrar sesión, al desactivar a la persona o al cambiarle la contraseña, su conexión se corta en el acto (código 4001).
- **Vanilla JS, igual que el resto del sistema.** El sistema no usa framework, así que el widget tampoco. Más abajo está la misma burbuja escrita en React con Tailwind, por si el frontend se migra a Next.js.
- **Brokers aislados.** El chat también lo usan los brokers externos, con aislamiento total: cada uno tiene un único canal privado con el equipo Comercial, al que llegan los avisos automáticos de sus Fichas. Ver [Brokers: canal privado y bot de avisos](#brokers-canal-privado-y-bot-de-avisos).

---

## 1. Estructura de la base de datos

### Tal como funciona hoy (archivos en `data/chat/`)

El sistema guarda todo en archivos JSON con escritura atómica. El chat sigue el mismo criterio.

| Archivo | Contenido | Equivale a la tabla |
|---|---|---|
| `conversaciones.json` | Chats individuales y grupos: tipo, nombre, descripción, color, ícono, **integrantes con su rol en el grupo**, último número de mensaje (`seq`) y vista previa del último | `chat_conversaciones` + `chat_integrantes` |
| `mensajes/<conversación>.jsonl` | Historial: un renglón por mensaje. Solo se agregan renglones; nunca se reescribe. Los mensajes no se editan ni se eliminan | `chat_mensajes` |
| `archivos/<id>` | Bytes de cada adjunto (imágenes, PDF, planillas, notas de voz) | almacenamiento de archivos |
| `adjuntos.json` | Nombre, tipo real, tamaño, duración (audio), SHA-256, quién lo subió, a qué conversación pertenece | `chat_adjuntos` |
| `lecturas.json` | Hasta qué mensaje leyó cada persona en cada conversación | `chat_integrantes.leido_hasta` |
| `preferencias.json` | «No molestar» y última conexión de cada persona | `chat_preferencias` |
| `eliminados/` | Solo en instalaciones anteriores: los grupos que se eliminaron antes de que el chat fuera inmutable, con todo su historial. Hoy ningún grupo se elimina | — |

Las altas y los cambios de grupos quedan además en el **registro de actividad** del sistema (`actividad.jsonl`). Los grupos no se eliminan.

### Recomendada para crecer (PostgreSQL)

El modelo de arriba pasa uno a uno a tablas. Los **roles y permisos** viven en dos niveles:

- **En el sistema:** `usuarios.rol = 'admin'` es el **Administrador Principal**. Es el único que crea y edita grupos. Ningún grupo se elimina, para nadie: el historial queda completo.
- **En cada grupo:** `chat_integrantes.rol` vale `miembro`, que lee y escribe, o `lector`, que solo lee. El rol `lector` sirve para grupos de avisos.

```sql
-- Conversaciones: chats individuales y grupos de trabajo
CREATE TABLE chat_conversaciones (
  id              text PRIMARY KEY,                 -- 'dm_<a>_<b>' (estable para el par) o 'grp_…'
  tipo            text NOT NULL CHECK (tipo IN ('directo', 'grupo')),
  nombre          text,                             -- solo grupos
  descripcion     text,
  color           text,
  icono           text,
  seq             bigint NOT NULL DEFAULT 0,        -- número del último mensaje (para «sin leer»)
  creado_por      text REFERENCES usuarios (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz,
  CHECK (tipo = 'directo' OR nombre IS NOT NULL)
);
-- Ninguna conversación se borra, para nadie: sin políticas de DELETE y un trigger que lo frena para todos (como
-- salas_permanentes en docs/sql/modulo-comercial.sql).
CREATE UNIQUE INDEX chat_grupo_nombre_unico ON chat_conversaciones (lower(nombre))
  WHERE tipo = 'grupo';

-- Integrantes, su permiso dentro del grupo y hasta dónde leyeron
CREATE TABLE chat_integrantes (
  conversacion_id text NOT NULL REFERENCES chat_conversaciones (id),
  usuario_id      text NOT NULL REFERENCES usuarios (id),
  rol             text NOT NULL DEFAULT 'miembro' CHECK (rol IN ('miembro', 'lector')),
  leido_hasta     bigint NOT NULL DEFAULT 0,        -- seq del último mensaje leído
  agregado_por    text REFERENCES usuarios (id),
  agregado_en     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversacion_id, usuario_id)
);
CREATE INDEX chat_integrantes_usuario ON chat_integrantes (usuario_id);

-- Adjuntos: el archivo va al disco o a un almacenamiento de objetos propio; acá, sus datos
CREATE TABLE chat_adjuntos (
  id              text PRIMARY KEY,
  conversacion_id text REFERENCES chat_conversaciones (id),  -- NULL mientras no se envió
  nombre          text NOT NULL,
  mime            text NOT NULL,                    -- tipo REAL (por la firma del contenido)
  clase           text NOT NULL CHECK (clase IN ('imagen', 'archivo', 'audio')),
  tamano          integer NOT NULL CHECK (tamano <= 15 * 1024 * 1024),
  duracion_seg    integer CHECK (duracion_seg <= 305), -- notas de voz
  sha256          char(64) NOT NULL,
  ruta            text NOT NULL,
  subido_por      text NOT NULL REFERENCES usuarios (id),
  subido_en       timestamptz NOT NULL DEFAULT now(),
  eliminado       boolean NOT NULL DEFAULT false
);

-- Mensajes (historial)
CREATE TABLE chat_mensajes (
  id              text PRIMARY KEY,
  conversacion_id text NOT NULL REFERENCES chat_conversaciones (id),
  seq             bigint NOT NULL,                  -- 1, 2, 3… dentro de la conversación
  autor_id        text NOT NULL REFERENCES usuarios (id),
  tipo            text NOT NULL CHECK (tipo IN ('texto', 'imagen', 'archivo', 'audio', 'sistema')),
  texto           text CHECK (char_length(texto) <= 4000),
  adjunto_id      text REFERENCES chat_adjuntos (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversacion_id, seq)
);
-- Inmutable: ningún mensaje se edita ni se borra. Sin políticas de UPDATE ni de DELETE, y un trigger que los frena
-- para todos (como chat_inmutable en docs/sql/modulo-comercial.sql).
CREATE INDEX chat_mensajes_historial ON chat_mensajes (conversacion_id, seq DESC);

-- Preferencias y última conexión (el estado en vivo NO va a la base: vive en memoria o en Redis)
CREATE TABLE chat_preferencias (
  usuario_id  text PRIMARY KEY REFERENCES usuarios (id),
  manual      text NOT NULL DEFAULT 'auto' CHECK (manual IN ('auto', 'ocupado')),
  visto_en    timestamptz,
  sonido      boolean NOT NULL DEFAULT true
);
```

Consultas frecuentes:

```sql
-- Lista de chats de una persona, con «sin leer»
SELECT c.*, c.seq - i.leido_hasta AS no_leidos
FROM chat_integrantes i JOIN chat_conversaciones c ON c.id = i.conversacion_id
WHERE i.usuario_id = $1
ORDER BY c.actualizado_en DESC;

-- Página del historial (50 mensajes antes de un seq)
SELECT * FROM chat_mensajes
WHERE conversacion_id = $1 AND seq < $2
ORDER BY seq DESC LIMIT 50;

-- Enviar un mensaje (en una transacción): numerarlo, guardarlo y marcarlo leído para quien lo envía
UPDATE chat_conversaciones SET seq = seq + 1, actualizado_en = now() WHERE id = $1 RETURNING seq;
INSERT INTO chat_mensajes (id, conversacion_id, seq, autor_id, tipo, texto, adjunto_id) VALUES (…);
UPDATE chat_integrantes SET leido_hasta = $seq WHERE conversacion_id = $1 AND usuario_id = $autor;
```

**¿Por qué un número `seq` por conversación?** Con ese número, «sin leer» es una resta (`seq − leido_hasta`), el historial se pagina sin depender de fechas, y las tildes de leído se resuelven comparando números. En grupos, eso permite mostrar «leído por 3 de 5».

**Reglas que el servidor verifica siempre**, aunque el navegador se las saltee:

- Solo los integrantes de una conversación pueden leerla, escribir en ella o descargar sus archivos. El administrador tampoco lee chats ajenos.
- Un `lector` no escribe.
- Solo el rol `admin` puede crear y editar grupos. Ningún grupo se elimina, ni siquiera el Administrador Principal: el historial queda completo.
- Ningún mensaje se edita ni se elimina, ni siquiera el propio recién escrito: el historial queda completo.

---

## 2. Burbuja flotante y arrastrable

### Cómo funciona (en `js/chat.js`: `instalarArrastre`, `moverBurbuja`, `ubicarPanel`)

- **Arrastre con eventos de puntero.** `pointerdown`, `pointermove` y `pointerup` sirven igual para mouse, dedo y lápiz. La burbuja captura el puntero (`setPointerCapture`), así que el arrastre no se corta si el cursor se sale de ella.
- **Clic o arrastre.** Si el puntero se mueve menos de **6 px** es un clic y abre el panel. Si se mueve más, es un arrastre y no lo abre.
- **Límites.** Nunca sale de la pantalla: queda a 12 px de cada borde. `touch-action: none` evita que el celular desplace la página mientras se arrastra.
- **Recuerda la posición de cada usuario.** Se guarda como fracción del ancho y del alto de la pantalla, así sigue en el mismo lugar relativo si la ventana cambia de tamaño. «Volver la burbuja a su lugar» la devuelve a la esquina inferior derecha.
- **Teclado.** Con la burbuja enfocada, las flechas la mueven 20 px; con Mayús, 80 px.
- **El panel se abre hacia donde hay lugar.** Si la burbuja está en la mitad de abajo, el panel se abre arriba de ella; si está arriba, se abre abajo. Lo mismo a izquierda y derecha. Si no entra, se abre al costado. En el celular ocupa toda la pantalla.
- **Avisos.** La burbuja muestra la cantidad de mensajes sin leer y el puntito de estado propio. Cuando hay mensajes nuevos late, y el título de la pestaña muestra «(3) …». Suena un aviso suave, salvo que la persona esté en «No molestar» o lo haya silenciado. Los navegadores no dejan sonar nada hasta que la persona toca la página: el primer clic, toque o tecla habilita el sonido (`despertarAudio`). Hasta entonces avisan el latido, el contador y el «(3)» del título.

### La misma burbuja en React + Tailwind (Next.js)

Si más adelante el frontend se migra a React o Next.js, este es el equivalente. El hook guarda la última posición en una `ref` para no depender del estado del render anterior.

```tsx
'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

type Pos = { x: number; y: number };
const MARGEN = 12;   // distancia mínima a los bordes
const UMBRAL = 6;    // por debajo de 6 px es un clic, no un arrastre

export function useBurbujaArrastrable(clave: string, tam = 56) {
  const [pos, setPos] = useState<Pos | null>(null);
  const posRef = useRef<Pos | null>(null);
  const ini = useRef<{ px: number; py: number; x: number; y: number; id: number } | null>(null);
  const movio = useRef(false);

  const limitar = useCallback((x: number, y: number): Pos => ({
    x: Math.min(Math.max(MARGEN, x), window.innerWidth - tam - MARGEN),
    y: Math.min(Math.max(MARGEN, y), window.innerHeight - tam - MARGEN),
  }), [tam]);
  const mover = (p: Pos) => { posRef.current = p; setPos(p); };

  // Posición guardada como fracción de la pantalla: sobrevive a cambios de tamaño
  useEffect(() => {
    const ubicar = () => {
      let g: { fx: number; fy: number } | null = null;
      try { g = JSON.parse(localStorage.getItem(clave) || 'null'); } catch { /* sin guardar */ }
      const w = window.innerWidth - tam, h = window.innerHeight - tam;
      mover(limitar(g ? g.fx * w : w - 24, g ? g.fy * h : h - 24));
    };
    ubicar();
    window.addEventListener('resize', ubicar);
    return () => window.removeEventListener('resize', ubicar);
  }, [clave, tam, limitar]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !posRef.current) return;
    ini.current = { px: e.clientX, py: e.clientY, ...posRef.current, id: e.pointerId };
    movio.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const i = ini.current;
    if (!i || e.pointerId !== i.id) return;
    const dx = e.clientX - i.px, dy = e.clientY - i.py;
    if (!movio.current && Math.hypot(dx, dy) < UMBRAL) return;
    movio.current = true;
    mover(limitar(i.x + dx, i.y + dy));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const i = ini.current;
    if (!i) return;
    ini.current = null;
    e.currentTarget.releasePointerCapture(i.id);
    if (movio.current && posRef.current) {
      const w = window.innerWidth - tam, h = window.innerHeight - tam;
      localStorage.setItem(clave, JSON.stringify({ fx: posRef.current.x / w, fy: posRef.current.y / h }));
    }
  };
  /** El clic que llega después de un arrastre no debe abrir el panel. */
  const fueArrastre = () => { const m = movio.current; movio.current = false; return m; };
  const moverConTeclado = (e: React.KeyboardEvent) => {
    const paso = e.shiftKey ? 80 : 20;
    const d = ({ ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] } as Record<string, number[]>)[e.key];
    if (!d || !posRef.current) return;
    e.preventDefault();
    mover(limitar(posRef.current.x + d[0], posRef.current.y + d[1]));
  };

  return { pos, fueArrastre, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown: moverConTeclado } };
}

const PUNTO = { verde: 'bg-emerald-400', amarillo: 'bg-amber-400', rojo: 'bg-rose-500' } as const;

export function BurbujaChat({ usuarioId, noLeidos, color, onAbrir }: {
  usuarioId: string; noLeidos: number; color: keyof typeof PUNTO; onAbrir: () => void;
}) {
  const { pos, handlers, fueArrastre } = useBurbujaArrastrable(`chat.burbuja.${usuarioId}`);
  if (!pos) return null;
  return (
    <button
      type="button"
      aria-label={`Chat interno${noLeidos ? `, ${noLeidos} sin leer` : ''}`}
      title="Chat interno · arrastrala para moverla"
      {...handlers}
      onClick={() => { if (!fueArrastre()) onAbrir(); }}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-50 grid h-14 w-14 cursor-grab touch-none select-none place-items-center rounded-full
                 bg-gradient-to-br from-teal-300 to-teal-600 text-slate-950 shadow-2xl ring-1 ring-white/20
                 transition-transform hover:scale-105 active:cursor-grabbing focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      <svg viewBox="0 0 24 24" className="pointer-events-none h-7 w-7" fill="none" stroke="currentColor" strokeWidth={1.9}>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />
      </svg>
      {noLeidos > 0 && (
        <span className="pointer-events-none absolute -right-1 -top-1 min-w-[22px] rounded-full bg-rose-600 px-1.5 text-center text-xs font-bold leading-[22px] text-white ring-2 ring-slate-950">
          {noLeidos > 99 ? '99+' : noLeidos}
        </span>
      )}
      <span className={`pointer-events-none absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full ring-2 ring-teal-900 ${PUNTO[color]}`} />
    </button>
  );
}
```

---

## 3. Presencia en tiempo real (verde, amarillo y rojo) por WebSockets

### Estados

| Puntito | Estado | Cuándo |
|---|---|---|
| 🟢 Verde | `activo` | Tiene el sistema abierto y tuvo actividad en los últimos **10 minutos** |
| 🟡 Amarillo | `ocupado` | Eligió **«No molestar»**. Manda mientras esté conectado, y además silencia sus avisos |
| 🔴 Rojo | `inactivo` | Tiene el sistema abierto, pero sin actividad hace más de **10 minutos**. Se ve «Inactivo · sin actividad hace 25 min» |
| 🔴 Rojo | `desconectado` | No tiene ninguna pestaña abierta. Se guarda la hora para mostrar «visto hoy a las 09:40» |

Cada color dice una sola cosa. El amarillo aparece solo cuando la persona elige «No molestar»; la falta de actividad nunca se ve en amarillo, pasa directo a rojo.

El tiempo se cambia con `SALUD_CHAT_INACTIVO_MIN` (10 por defecto). Si solo está definido `SALUD_CHAT_AUSENTE_MIN`, de la versión anterior, se usa ese valor.

La regla está en **una sola función**, `calcularPresencia` en `js/core/chat.js`. La usan el servidor, la demostración y las pruebas:

```js
function calcularPresencia({ conectado, manual, ultimaActividad, ahora, inactivoMs }) {
  if (!conectado) return 'desconectado';
  if (manual === 'ocupado') return 'ocupado'; // amarillo: solo si la persona lo eligió
  const quieto = ahora - ultimaActividad;
  return quieto >= inactivoMs ? 'inactivo' : 'activo';
}
```

### Lógica del servidor (en `server/chat.js`)

```
navegador                                   servidor
─────────                                   ────────
abre /api/chat/ws (cookie de sesión) ───▶  upgrade(): ¿mismo origen? ¿sesión válida? → acepta
                                   ◀─────  hola: personas con su estado, chats y «sin leer»
                                           conectar(): suma la pestaña a clientes[usuario],
                                           anula la gracia pendiente, actividad = ahora
                                           actualizarPresencia() → si cambió: difundir «presencia»
clic / tecla / scroll (cada 20 s) ─────▶  actividad: actividad = ahora → recalcula
elige «No molestar» ───────────────────▶  estado: manual = 'ocupado' (se guarda) → difunde
                                           cada 15 s: recalcula a todos (activo → inactivo)
                                           cada 30 s: ping a cada pestaña; la que no responde,
                                           se corta. Sesión vencida o cerrada → se corta (4001)
cierra la última pestaña ──────────────▶  desconectar(): espera 8 s de gracia (recargar no
                                           cuenta) → sin pestañas: «desconectado», guarda visto_en
```

Las partes clave:

- **Varias pestañas.** Las conexiones se guardan por persona (`clientes: Map<usuario, Set<WebSocket>>`). Alguien está conectado mientras tenga al menos una pestaña abierta, y la actividad de cualquiera de ellas cuenta.
- **Gracia de 8 segundos.** Al recargar la página o al cambiar de red, la persona no se ve en rojo. Se configura con `SALUD_CHAT_GRACIA_SEG`.
- **Solo se difunde si el estado cambia.** `actualizarPresencia` compara el estado nuevo con el anterior. Así, la actividad que llega cada 20 segundos no genera tráfico hacia los demás.
- **El navegador solo informa actividad.** No decide su propio color, así que nadie puede figurar «activo» si no lo está.
- **Conexiones muertas.** Cada 30 segundos hay un `ping`/`pong` a nivel WebSocket y otro a nivel aplicación, que mantiene la conexión viva a través de proxies. Si se corta, el navegador se reconecta con espera creciente (1 s, 2 s, 4 s… hasta 30 s) y al volver recibe otra vez el estado completo (`hola`).

### Protocolo (mensajes JSON por el WebSocket)

| Del navegador al servidor | Para qué |
|---|---|
| `{ t: 'actividad' }` | La persona tuvo actividad (como mucho cada 20 s) |
| `{ t: 'estado', manual: 'ocupado' \| 'auto' }` | Activar o quitar «No molestar» |
| `{ t: 'mensaje', conv \| para, texto?, adjunto?, tmp }` | Enviar. `para` abre el chat individual la primera vez. `tmp` vuelve en la respuesta |
| `{ t: 'leido', conv, seq }` | Leyó hasta ese mensaje (doble tilde azul para el resto) |
| `{ t: 'escribiendo', conv }` | «está escribiendo…» (como mucho cada 2 s) |
| `{ t: 'borrar', conv, id }` | Ya no se acepta: responde con un error, porque los mensajes no se editan ni se eliminan |
| `{ t: 'ping' }` | Mantener viva la conexión |

| Del servidor al navegador | Para qué |
|---|---|
| `hola` | Estado completo al conectarse: personas y su presencia, chats, «sin leer», límites |
| `presencia` | Cambió el estado de alguien |
| `mensaje` | Mensaje nuevo, con el resumen del chat para esa persona |
| `leido` · `escribiendo` | Tildes y «escribiendo…» |
| `conversacion` · `conversacion-eliminada` | Un grupo se creó o cambió, o la persona dejó de integrarlo |
| `usuarios` | Cambió la lista de usuarios (alta, nombre, área, rol, baja) |
| `error` | Algo no se pudo hacer (incluye el `tmp` para marcar el mensaje como no enviado) |

### API REST complementaria

| Ruta | Quién | Para qué |
|---|---|---|
| `GET /api/chat/conversaciones/:id/mensajes?antes=&limite=` | integrantes | Historial paginado |
| `POST /api/chat/archivos?nombre=&duracion=` | todos | Subir un adjunto o una nota de voz. Devuelve el `id` que se envía en el mensaje |
| `GET /api/chat/archivos/:id` | integrantes | Ver o descargar. Admite rangos de bytes, que Safari necesita para el audio |
| `GET /api/chat/grupos` | Administrador Principal | Todos los grupos, con sus integrantes |
| `POST /api/chat/grupos` · `PUT /api/chat/grupos/:id` | Administrador Principal | Crear y editar grupos |
| `DELETE /api/chat/grupos/:id` | nadie | Responde 403: los grupos no se eliminan |

### Escalar

Con un solo servidor alcanza para cientos de personas conectadas. Para varios servidores detrás de un balanceador:

- La presencia y la difusión de eventos pasan a **Redis** (pub/sub). Con Socket.io, eso es `@socket.io/redis-adapter`.
- El historial pasa a PostgreSQL, con el esquema de arriba.
- Los archivos pasan a un almacenamiento de objetos propio, por ejemplo MinIO, compatible con S3.
- El balanceador tiene que mantener a cada pestaña en el mismo servidor o soportar WebSocket sin cortes.

---

## Brokers: canal privado y bot de avisos

Los brokers son usuarios externos, así que el chat los aísla por completo. Las reglas están en `js/core/chat.js` y el servidor las aplica en cada acción.

**Qué ve el broker.** Al abrir la burbuja, ve un único chat: «Equipo Comercial», con la presencia agregada del equipo. No ve:
- el directorio de empleados;
- los grupos de trabajo;
- a los otros brokers.

Los mensajes del equipo le llegan firmados como «Equipo Comercial», nunca con el nombre de quien respondió (`autorParaBroker`). Nadie le puede escribir por privado y él tampoco puede escribirle a nadie (`puedenChatear`). Si lo intenta, la respuesta es siempre «Ese chat no está disponible.», exista o no la otra persona: el chat no sirve para averiguar qué usuarios hay.

**El canal.**
- Su id es `brk_<brokerId>` (`idCanalBroker`) y lo crea el servidor solo.
- Lo integran el broker y el equipo Comercial activo: los usuarios `comercial` y `admin`.
- Cuando cambian los usuarios, los integrantes se recalculan (`refrescarCanales`).
- Un broker nunca integra un grupo: `aplicarGrupo` lo filtra.
- Si un empleado pasa a ser broker, sale de sus grupos en cuanto se guarda el cambio (`sacarBrokersDeGrupos`; el servidor lo repite al arrancar). El grupo ve «Nombre ya no integra el grupo.» y a él se le quita el grupo sin que le llegue su nombre: a un broker nunca le llega el nombre de un grupo.

**Qué ve el equipo Comercial.** Una pestaña «Brokers», con un chat separado por cada broker.

**Bot de avisos.**
- Cada cambio de estado de una Ficha llama a `chat.avisoFicha(brokerId, aviso)` desde `server/fichas.js`. En el uso diario, ese es el único camino para cambiar un estado (`mover`).
- El aviso usa la plantilla fija:
  - Afiliado;
  - CUIT;
  - Nuevo Estado, con su color;
  - Motivo / Detalle, solo en Observada o Rechazada.
- Viaja por el WebSocket como un mensaje de tipo `bot` con el payload de la Ficha. El widget lo muestra como una tarjeta de color con el botón «Ver Ficha».
- Al broker le suma al contador rojo y suena siempre, aunque ya tenga otros avisos sin leer. Si está mirando el canal, suena igual y el aviso queda leído. Solo no suena si silenció los avisos.
- Para el equipo es un registro: no le suma «sin leer» a quien estaba al día.

**Excepción: restaurar un respaldo.** «Restaurar respaldo» (en Configuración, solo Dirección) y la carga de datos de demostración reemplazan la base entera, Fichas incluidas, sin pasar por `mover`. Si una Ficha vuelve con otro estado, el bot no avisa: el broker ve el estado nuevo en la Ficha, pero no le llega nada al chat. Después de restaurar, conviene que el equipo Comercial avise por el canal a los brokers con Fichas afectadas.

El esquema SQL de las salas, con el trigger que impide que un broker integre otra sala, está en [modulo-comercial.md §1.10](modulo-comercial.md#110-salas-de-chat).

## Seguridad

- **Acceso.** Hace falta la sesión iniciada y el mismo origen. Los permisos se verifican en el servidor en cada acción. El administrador no puede leer chats de los que no es integrante. Un broker que pide un canal ajeno recibe 404.
- **Archivos.**
  - Se acepta el **tipo real**, leído de la firma del contenido: un HTML disfrazado de `.png` se rechaza.
  - Tipos admitidos: PDF, Excel, CSV, Word, OpenDocument, texto, JPG, PNG, WEBP, GIF y audio (WEBM, OGG, M4A, MP3, WAV).
  - Tamaño máximo: 15 MB. Las notas de voz duran hasta 5 minutos.
  - Se sirven con `nosniff` y con una CSP `sandbox`, así que un archivo nunca puede ejecutar código dentro del sistema.
- **Límites de uso.** Hasta 40 mensajes cada 20 segundos y 80 archivos por hora por persona. Cada mensaje del WebSocket ocupa como máximo 64 KB, y cada persona puede tener hasta 12 pestañas conectadas a la vez.
- **Navegador.** El micrófono queda permitido solo para las páginas del sistema (`Permissions-Policy: microphone=(self)`). Los textos se escapan y los enlaces se abren con `rel="noopener noreferrer"`.
- **Auditoría.** Las altas y los cambios de grupos quedan en el registro de actividad. Los mensajes no se editan ni se eliminan, así que el historial queda completo. Los que se eliminaron antes de este cambio siguen ocultos como «Mensaje eliminado», con el original en el historial del servidor. Ningún grupo se elimina, para nadie; los que se eliminaron antes de este cambio siguen en `eliminados/` con todo su historial.

## Demostración (sin servidor)

En la demostración, el chat simula el servidor dentro del navegador:

- Trae grupos de ejemplo (Credenciales, Autorizaciones, Recepción, Auditoría) y compañeros ficticios con distintos estados, que van cambiando y a veces responden.
- Se pueden abrir dos pestañas con roles distintos (por ejemplo Dirección y RR. HH.) y hablarse en tiempo real: las pestañas se comunican por `BroadcastChannel`.
- El chat se guarda en `localStorage`. Con varias ventanas, Chrome puede entregar el aviso de `BroadcastChannel` antes de que la otra pestaña vea lo guardado. Por eso cada aviso lleva una foto de la conversación y de sus lecturas (`foto`, `conFoto`): el último mensaje y el contador de «sin leer» quedan al día igual. Además, cuando otra pestaña guarda (evento `storage`), se recalculan los resúmenes y el contador.
- Los adjuntos quedan en el navegador (IndexedDB).
