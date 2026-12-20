# Sistema de Gestión en Salud

Gestión contable, administrativa y comercial.

Sistema web para una empresa de salud que trabaja en **medicina prepaga**, **administración de consultorios médicos** y **venta de planes de salud**. Funciona por internet, con usuarios por área, y trae un **asistente de IA (Claude)** que consulta los datos reales de la empresa para responder preguntas, armar estadísticas, hacer cuentas y dar consejos financieros.

Es una aplicación **independiente**: tiene su propio servidor, su propia base de datos, sus propios usuarios y sus propios estilos y scripts. Todo lo que necesita está dentro de esta carpeta.

## Qué resuelve

| Necesidad | Dónde |
|---|---|
| Saber cuáles son los **gastos fijos y variables reales** de cada mes | *Fijos y variables*: matriz categoría × mes, promedios, evolución, presupuesto contra real, gastos recurrentes y **punto de equilibrio con simulador** |
| **Legajo completo** del personal con sus **recibos de haberes** adjuntos | *Legajos del personal* y *Recibos de haberes* |
| Asistente de **IA** para consultas, estadísticas, cuentas y consejos | *Asistente IA* (y botones «Analizar con IA» en cada reporte) |
| **CRM** | *CRM · Oportunidades*: embudo por etapas, actividades, seguimiento, conversión a afiliado |
| **Altas de afiliados** (Fichas) con auditoría, firmas y lista negra | *Ventas → Fichas y auditoría*: portal del broker, auditoría por fases, firmas encadenadas y aprobación que da el alta, la credencial y la comisión |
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
- **Comisiones de brokers.** Las genera la aprobación de cada Ficha. Se liquidan por broker y quedan como factura en *Facturas de gastos*.
- **Proveedores.** Padrón con CUIT, condición frente al IVA, datos bancarios y cuenta corriente.
- **Reportes.** Estado de resultados mensual (devengado) con apertura por categoría, resultado por unidad de negocio, flujo de fondos percibido y proyectado por semana, e indicadores (siniestralidad, margen, rentabilidad, morosidad). Todo exportable.

### Recursos humanos
- **Legajos.** Solo **Recursos humanos** los crea y modifica; Dirección los ve completos y Contabilidad los ve sin datos de salud. Cada legajo tiene:
  - **Foto** (desde la computadora o la cámara del celular).
  - **Datos personales**, **contacto y domicilio** completo (con entre calles, para encontrar la casa en una emergencia) y grupo familiar.
  - **Emergencias y salud:** varios **contactos de emergencia** con la **persona de confianza** marcada, **cobertura médica** (obra social o prepaga, plan, n.º de afiliado, teléfono de emergencias), grupo sanguíneo, alergias, condiciones y medicación a tener en cuenta, examen preocupacional y vacunas. Botón **Ficha de emergencia**: todo lo necesario en una pantalla, con los teléfonos listos para llamar, la ART y el servicio de emergencias de la empresa.
  - **Planilla de ausencias:** cada falta con fecha, días, motivo, si **trajo justificativo** y la **foto del certificado** (se abre con un clic). Se sube la foto o el PDF del certificado y **la IA lo lee y registra la ausencia sola** (fechas, días de reposo, profesional, matrícula, centro médico); si la falta ya estaba cargada, le adjunta el certificado. Lo dudoso queda marcado «Revisar». Filtros por año, justificadas, sin justificar, con o sin foto, y exportación.
  - **Ingreso y contratación:** fecha de ingreso, fin del **período de prueba** (art. 92 bis LCT, según el convenio) y **fecha de egreso o día de la partida** con motivo y preaviso, a la vista. **Contrato de trabajo:** se genera con la plantilla y los datos del legajo, se imprime y se sube el firmado. Entrevista (fecha, quién entrevistó, cómo llegó, notas) y el **currículum** que trajo. Puesto, **sector**, convenio, categoría con su **básico de convenio**, remuneración y **costo total para la empresa**.
  - **Legales** (los ven Recursos humanos y Dirección): **intercambio de telegramas y cartas documento** como una conversación (enviados y recibidos, a qué responde cada uno, estado, plazo de respuesta y la copia escaneada) y **sanciones y notificaciones** desde plantillas: llamado de atención, apercibimiento, suspensión (controla el máximo de 30 días en un año, art. 220 LCT), sanción, intimación por inasistencias (toma las faltas sin justificar) y notificación de vacaciones. Vista previa en vivo, impresión en hoja A4 y estado de la firma (firmada, pendiente o se negó a firmar) con la constancia escaneada.
  - Formación y **matrícula profesional con vencimiento**, licencias (con las **licencias especiales del convenio**), historial de novedades y documentación adjunta.
- **Vacaciones.** Calendario mensual por sector: se programan tocando el primer y el último día de cada persona. **Dentro de un mismo sector no se pueden superponer** (o no más de las personas a la vez que se configuren para ese sector). Días según la **escala del convenio** de cada persona y la antigüedad; avisos de la LCT (empiezan un lunes, período del 1/10 al 30/4, notificación con 45 días de anticipación) y la **notificación por escrito** generada desde la plantilla. Resumen de días que corresponden, programados y pendientes.
- **Convenios y plantillas.** Convenios de **Sanidad (FATSA)** —CCT 122/75, 108/75, 103/75 y 459/06— y Comercio 130/75, **todos editables**: categorías y básicos, escala de vacaciones, licencias especiales, período de prueba y adicional por antigüedad. Arrancan con los mínimos de la Ley de Contrato de Trabajo (el convenio solo puede mejorarlos): completalos con el texto y las escalas vigentes. Se pueden agregar otros convenios. Las **plantillas legales** también se editan (texto con datos entre llaves que se completan solos) y se pueden crear nuevas.
- **Recibos de haberes.** Un recibo por persona y período (mensual, SAC, vacaciones, liquidación final) con bruto, aportes, neto, contribuciones y costo, calculados con las tasas configuradas y corregibles con el recibo real. **PDF adjunto** a cada recibo; **subida masiva** de PDFs que reconoce a cada persona por DNI, CUIL, legajo o apellido en el nombre del archivo; control de firma; y **contabilización** del mes en gastos (haberes netos y cargas sociales F.931) para que el costo entre en el resultado y en el flujo de fondos.

### Prestacional
- **Cinco sectores, cada uno con su rol y su menú:** Prestadores y convenios, Autorizaciones (ambulatorio), Internaciones y cirugías, Liquidación de facturas y Dirección médica / Auditoría médica. Cada uno ve y opera solo lo suyo; ninguno ve el listado abierto del Padrón general ni valida el token en vivo. Detalle: [docs/prestacional-sectores.md](docs/prestacional-sectores.md).
- **Prestadores y convenios.** Solapas por empresa (Care Salud, Celius y MyC), zona de cobertura y empresas que atiende cada prestador, y convenios por empresa. Alta con **tipo editable** (Sanatorio, Clínica, Hospital, Red de Farmacia, Red de Odontología, Médico Particular y los que se agreguen) y **especialidad obligatoria** para el Médico Particular. Legajo con datos, domicilio, contacto, pago y cartilla; **habilitaciones** leídas con IA desde el archivo o la foto (tipo, número, organismo, fechas y domicilio), que completan el legajo solas; **contratos** leídos con IA (vigencia, renovación, preaviso, plazos de pago y de presentación, cláusula de actualización) y adendas; **legales** (cartas documento, telegramas y notificaciones formales con su copia).
- **Valores con histórico.** Se sube la planilla de valores (Excel, CSV, PDF o foto) y la IA la convierte en una tabla; queda como versión **pendiente** con el **comparativo automático ítem por ítem** contra la vigente (porcentaje exacto, nuevos, eliminados, promedio, mediana, ponderado por consumo e impacto mensual). Al aprobarla pasa a vigente y la anterior queda en el histórico. Aumento general por porcentaje, informe imprimible y consulta del valor vigente a cualquier fecha.
- **Buscador de valores y consumo por zona** (Prestadores y convenios, Dirección médica en solo lectura y Dirección). Por zona, práctica, empresa y período: cuántas prácticas se hicieron, el gasto y el valor promedio; el ranking de prestadores del más económico al más caro con la etiqueta «Más económico en la zona»; y el ahorro mensual si se deriva el volumen al más económico o se renegocian los demás convenios.
- **Comparador entre empresas (IA)** (solapa a la derecha de MyC en Prestadores y convenios; opera Prestadores y convenios y Dirección, Dirección médica lo consulta en solo lectura). Cruza a los prestadores con convenio en 2 o en las 3 empresas y compara lo que paga cada una práctica por práctica: mejor valor (empresa referencia) en verde, brecha máxima en $ y % en ámbar o rojo, y el ahorro mensual si las más caras igualan el mejor valor ya negociado. Filtros por prestador o práctica, zona y «Mostrar solo valores con diferencia»; estado de la renegociación en un clic (Pendiente, En negociación, Equiparado) con historial; **«Oportunidades detectadas por IA»** con la recomendación de equiparación por empresa; y la **propuesta de negociación** lista para copiar (mail y argumentos con el valor de referencia, la brecha y el volumen combinado de las tres empresas). Cada empresa puede tener su lista de valores propia con el prestador; la liquidación y el legajo siguen usando la lista general. Detalle: [docs/comparador-empresas.md](docs/comparador-empresas.md).
- **Auditorías** de débitos y no conformes (Dirección médica / Auditoría médica), de terreno y compartidas, vinculadas al prestador y al período de facturación, con débitos y acta firmada.
- **Liquidación de facturas** (ambulatorio e internación): el detalle se sube (IA), se pega desde Excel o se carga a mano; cada prestación se valoriza con el **valor de convenio aprobado vigente a su fecha** y se calculan los débitos (valor superior, sin convenio, sin autorización, duplicados y auditorías). Las internaciones necesitan su auditoría compartida. Al aprobarla, la factura neta de débitos pasa a **Facturas de gastos** para pagarla y entra en el costo prestacional y la siniestralidad.
  - **Cobertura a la fecha de la práctica**, no la del token de hoy: cada línea muestra «Activo el 14/11/2026» en verde o «Baja previa — Debitar» en rojo, según el alta y la baja del padrón. Un botón debita juntas las prácticas sin cobertura.
  - Los débitos y no conformes de Auditoría médica se leen ahí, sin editarlos. Liquidación no edita convenios ni valores.
- **Autorizaciones · Lectura de órdenes con IA (también escritas a mano) — desactivada por defecto, para una activación futura.** Mientras está apagada, el pedido con foto entra a la Mesa de entradas y lo resuelve una auditora. Encendida: el afiliado saca una foto de la orden o la receta desde la App (Trámites → Pedir autorización); no hace falta que escriba la práctica. Claude la pasa a texto renglón por renglón, con la confianza de cada dato y de cada práctica. Lo que no puede leer **no lo completa**: lo marca «no se pudo leer» y el caso va a una persona, que lo ve en la foto. El código decide con un **semáforo**:
  - **verde**, legible, cubierta, vigente y del paciente correcto: se autoriza sola (vence a los 60 días);
  - **rojo**, solo con causas ciertas (afiliado suspendido o de baja, o todas las prácticas excluidas leídas con seguridad): se rechaza sola;
  - **amarillo**, todo lo demás (partes ilegibles o dudosas, alta complejidad, oncología, DNI que no coincide, orden vencida, foto mala): decide una persona.

  Sin IA configurada o si la lectura falla, el caso va a auditoría: nunca se aprueba nada sin lectura. El afiliado ve en la App «esto es lo que entendimos de tu orden» y, si le piden otra foto, la sube desde ahí.
- **Autorizaciones · Consola de auditoría (humano en el medio).** Es la segunda solapa, «Auditoría IA» («Desactivada por defecto · Activación futura»); apagada, se ve como vista previa con casos de ejemplo.
  - Arriba, tres contadores del día: **Autorizadas**, **Pendientes de revisión** y **Rechazadas**, con cuántas resolvió la IA y cuántas auditoría.
  - La **bandeja** lista los amarillos (urgentes primero). Al abrir uno, la consola se parte **50 / 50**:
    - a la izquierda, la **foto original** con zoom (botones, Ctrl + rueda, pellizco, doble clic), arrastre, rotación y las **marcas de dónde leyó la IA**: verde, amarillo si duda y rojo si no pudo leer;
    - a la derecha, la **transcripción de la orden pasada a máquina**, donde lo ilegible es un botón rojo «no se pudo leer» que acerca la foto a esa zona;
    - debajo, las **prácticas una por una**: lo escrito, lo que entendió la IA, el código editable, las alternativas que propone, Confirmar, Quitar y Agregar práctica;
    - por último, el **diagnóstico, la fecha y el DNI**, editables, con su confianza.
  - **Aprobar N prácticas** solo se habilita con la lista «Antes de aprobar» completa:
    - lo ilegible, resuelto mirando la foto;
    - lo dudoso, confirmado o corregido;
    - cada práctica con un código válido y cubierto;
    - el DNI igual al del paciente;
    - la orden vigente (30 días);
    - los controles propios del caso (por ejemplo, oncología).

    **Rechazar** pide motivo y explicación para el afiliado. **Solicitar nueva foto / Más info** deja el trámite observado. **Volver a leer con IA** relee sin resolver sola.
  - Cada decisión pasa al **historial del día** con quién la tomó y las **correcciones hechas a la lectura** (la IA leyó «X», quedó «Y»), y se abre solo el próximo caso. Atajos: **A** aprobar, **R** rechazar, **F** pedir foto, **J / K** casos, **+ / −** zoom, **Esc** volver.
  - Con el servidor, la bandeja muestra los pedidos reales. En la demostración se suman casos de ejemplo, entre ellos una orden de laboratorio a mano con un análisis ilegible.
  - Detalle técnico (lectura, semáforo, API y límites): [docs/autorizaciones-ia.md](docs/autorizaciones-ia.md).
- **Autorizaciones · Mesa de entradas (la solapa principal).** Los pedidos que entran por la **App**, el **Mail** (la casilla de autorizaciones de Care Salud, Celius o MyC) o la **Web** (el portal de cada empresa), con el canal en cada fila y en el filtro.
  - **Cuatro tarjetas que filtran la tabla:** Recibidas a autorizar, En auditoría, Observadas y Urgentes abiertas (la elegida queda marcada y el desplegable muestra lo mismo).
  - **Toma exclusiva** entre las dos auditoras de cada empresa: «Tomar pedido» lo deja a su nombre con la hora; la compañera ve el candado «Tomado por …» y no lo puede tomar, autorizar, observar ni rechazar. Lo libera quien lo tomó, o Dirección lo reasigna. Sin tomarlo, no se resuelve.
  - **Detalle completo** con un clic en la fila o «Abrir pedido»: canal, urgencia, ingreso, afiliado y cobertura (con el papel exacto que le falta), prácticas con código y cantidad, médico y matrícula, diagnóstico, prestador, tope anual («Kinesiología: 10 sesiones usadas de 25 anuales»), los adjuntos con vista ampliada y la línea de tiempo.
  - **Decisiones:** Autorizar (bono o código con 30 días de vigencia y aviso por el canal de origen), Observar (qué falta, tildado o escrito), Derivar a Auditoría Médica (con nota), Derivar a Internaciones y Cirugías y Rechazar (motivo concreto). Cada paso queda con nombre y apellido, hora de toma, hora de resolución, decisión y motivo; no se borra.
  - En la demostración: «Operando como» (Sofía Méndez o Camila Rojas) para probar el bloqueo y «Simular ingreso (App / Mail / Web)».
  - Detalle técnico: [docs/autorizaciones-mesa.md](docs/autorizaciones-mesa.md).
- **Autorizaciones · Solo ambulatorio.** Laboratorios, consultas de especialistas, radiografías, ecografías y estudios. Arriba, un buscador por **DNI o CUIL/CUIT** confirma la cobertura de esa persona antes de emitir la orden, sin mostrar el padrón. Lo que requiere internación o cirugía no se aprueba ahí: el botón **«Derivar a Internaciones y Cirugías»** lo pasa a ese sector.
- **Internaciones y cirugías.** El sector que opera con hospitales y sanatorios, separado por empresa: pedidos derivados, cirugías programadas y de urgencia, ingresos por guardia, sanatorio, habitación o UTI, médico tratante, diagnóstico, días autorizados y prórrogas, materiales y prótesis, y egresos. Programar la cirugía o registrar el ingreso deja aprobada la autorización de origen. Tiene su propio buscador de cobertura por DNI o CUIL/CUIT.
- Detalle técnico (estructura de datos, flujo de la IA, componentes y endpoints): [docs/prestacional-convenios.md](docs/prestacional-convenios.md).

### Dirección médica
- **Firma hash del Director médico.** Las liquidaciones de prestadores y las compras de medicamentos, insumos y prestaciones se envían a firmar desde su propia ficha. El médico las recibe en su **bandeja**, revisa todo (cada prestación con su valor de convenio y su débito, auditorías, comprobante y adjuntos) y las **firma con su PIN**: Ed25519 sobre el hash SHA-256 del documento. O las **observa** y vuelven al área con el motivo.
- **Sin firma no se paga.** La liquidación firmada se aprueba sola y pasa a Facturas de gastos habilitada. Finanzas no puede registrar el pago de nada que requiera firma y no la tenga, y el servidor lo rechaza. Si el documento cambia después de firmado, la firma queda invalidada.
- **Tablero:** siniestralidad, costo prestacional y compras de farmacia por mes, prestadores y débitos, prácticas más facturadas, autorizaciones, auditorías y validaciones de credenciales.
- **Monitor de internaciones y cirugías (solo lectura).** Internados activos, por empresa y por sanatorio u hospital, cirugías programadas y prórrogas vencidas. Lista de quién está internado y dónde, con búsqueda por nombre o DNI, sanatorio, diagnóstico y empresa. No tiene botones para crear ni modificar.
- **Auditoría médica:** la de las Fichas de ingreso (etapa 3) y la de débitos y no conformes sobre las prestaciones. También abre el Buscador de valores, sin editar convenios ni valores.
- Detalle técnico: [docs/direccion-medica.md](docs/direccion-medica.md).

### Telemedicina
- **Guardia virtual para personas y mascotas.** El afiliado pide la consulta desde la App, ahora o con turno.
- **Triage asincrónico.** Un bot pregunta el motivo, los **signos de alarma**, desde cuándo, la intensidad y la fiebre.
  - Con un signo de alarma no hay videollamada: lo manda al **107** o a la guardia.
  - Si no, entra en la **sala de espera**, con su lugar en la fila y la espera estimada.
- **Fila por prioridad y llegada.** El médico o el veterinario toma al siguiente, abre la **videollamada** (LiveKit) y ve el triage.
- **Historia con consentimiento.** El profesional ve los estudios leídos con IA y las consultas anteriores solo si el afiliado lo autorizó, y solo mientras lo atiende.
- **Cierre.** Termina con diagnóstico, indicaciones y receta, que el afiliado ve en la App.
- Flujo, pantallas, triage, API y base de datos: [docs/app-afiliado.md](docs/app-afiliado.md).

### Legales
- **Expedientes:**
  - amparos y medidas cautelares;
  - juicios laborales, causas penales y civiles (mala praxis);
  - reclamos ante la Superintendencia y defensa del consumidor;
  - mediaciones e intimaciones.

  Cada uno tiene sus partes (afiliado e integrante, empleado, prestador), plazos, actuaciones, escritos y contingencia.
- **Buzón de notificaciones.** Recibe emails por webhook, cartas documento, cédulas y oficios. El sistema **detecta** el tipo, el afiliado (por DNI, N.º o integrante), el prestador (CUIT), el empleado y el plazo.
- **Alerta o bloqueo automático del afiliado.** Con un caso abierto, el afiliado queda en alerta. Con una **medida cautelar**, queda bloqueado: no se lo puede suspender, dar de baja ni cambiar de plan, y el servidor lo rechaza. Lo ven el legajo, las credenciales, la App y el asistente telefónico, y sus trámites se derivan a Legales.
- Estructura relacional y vínculos con el legajo y los convenios: [docs/legales.md](docs/legales.md).

### Comercial
- **CRM.** Tablero por etapas con arrastrar y soltar (nuevo, contactado, cotización, negociación, ganado, perdido), lista, valor mensual y pipeline ponderado, asesor, próxima acción con fecha, historial de actividades (llamadas, WhatsApp, reuniones, cotizaciones), motivos de pérdida, meta mensual de cápitas y **alta del afiliado** desde la oportunidad ganada.
- **Afiliados.** Padrón de titulares, grupos familiares y convenios corporativos; cuota calculada por **franja de edad** con bonificaciones; altas, bajas con motivo, suspensiones; cuenta corriente y deuda. Solo la ven **Dirección y administración** y **Contabilidad y finanzas** (ver *Roles*).
- **Importar Altas y Bajas (ARCA / SSS).** Pestaña de Afiliados para el padrón que informan ARCA y la Superintendencia:
  - **Carga:** unidad de negocio, período, tipo de padrón (consolidado, solo altas o solo bajas) y el archivo: TXT separado o de ancho fijo, CSV, o Excel `.xlsx` o `.xls`. También se puede probar con un archivo de ejemplo.
  - **Vista previa:** cruza por CUIL o DNI con el padrón y las Fichas aprobadas, sin cambiar nada. Muestra altas (con Ficha, sin ficha previa y reingresos), bajas por motivo, variación neta del padrón, aportes con la alerta del mínimo PMO y, aparte, los registros con error.
  - **Confirmar:** da las altas, las bajas (con «Pendiente baja de credencial») y actualiza el último aporte. Con el servidor, el archivo se vuelve a leer antes de aplicar.
  - **Historial:** cada lote queda con fecha y hora, usuario, unidad, período, archivo, altas, bajas y variación neta, y su detalle.

  La opera Dirección y la consulta Contabilidad, los dos roles que ven Afiliados. Detalle técnico: [docs/padron-arca-sss.md](docs/padron-arca-sss.md).
- **Planes de salud.** Catálogo con cobertura, copagos, IVA y precios por edad; actualización masiva de precios por porcentaje.
- **Credenciales digitales.** Para los afiliados activos y su grupo familiar:
  - **carrusel apilado 3D**: deslizando a la izquierda pasa al cónyuge, a cada hijo y vuelve al titular;
  - **QR dinámico** (TOTP, cambia cada 30 s);
  - **token de 6 dígitos** de un solo uso;
  - **vencimiento** con aviso automático por email y WhatsApp;
  - **renovación solo por validación** de los datos de contacto y salud.

  Incluye el **validador** del prestador (lector de QR, cámara o token, con API y clave propia por prestador).

  **Circuito de altas** (módulo propio, *Credenciales digitales*):
  - **Alta automática por plan.** El titular pasa solo a **Activa definitiva**:
    - Plan Único de Care Salud y PMO de Celius y MyC: con la Ficha Aprobada, el QR y el aporte validado.
    - Génesis Híbrido: con QR, contrato firmado y 1.ª cuota paga.
    - Génesis Directo: con contrato firmado y 1.ª cuota paga.

    Cada titular muestra por qué está habilitado o qué le falta («Esperando acreditación de 1.ª cuota»).
  - **Provisorias de 15 días** para cada familiar con papeles pendientes: DNI frente y dorso, más la partida o el certificado de su vínculo. La tarjeta lleva el sello «PROVISORIA» y la cuenta regresiva. El día 15 sin papeles validados se suspende sola y su token queda bloqueado.
  - **Robot de seguimiento automático** por mail y WhatsApp: kit de bienvenida (día 1), recordatorio (día 7), alerta urgente (día 12) y aviso de suspensión (día 15), con la lista exacta de papeles y un enlace seguro. En el servidor corre solo cada hora. Muestra la cola, el historial de envíos y «Ejecutar barrido automático ahora».
  - **Enlace seguro del afiliado** (`papeles.html`): sin usuario ni clave, validado con el DNI del titular. Muestra solo los casilleros que faltan y deja subir las fotos desde el celular.
  - **Validación:** Credenciales aprueba (la provisoria pasa a definitiva y el robot se detiene) u observa con motivo (el robot vuelve a avisar). También hay carga manual por operador.
  - **Tilde manual de alta y baja** en el legajo, para el titular y cada integrante, con confirmación, motivo e historial. La baja bloquea el token al instante; el alta lo reactiva con la etiqueta interna «Habilitación manual».
  - **Bajas pendientes:** lee las bajas del importador ARCA/SSS («Pendiente baja de credencial») y las ejecuta, con fecha, usuario y motivo.
  - **Padrón General**, con la cobertura de cada persona: Activo definitivo (verde), Provisorio con los días restantes (ámbar), y Suspendido por falta de documentación, Baja manual o Baja (rojo, bloqueado). El listado abierto lo ven solo Dirección y Credenciales digitales. Autorizaciones e Internaciones consultan a una persona por DNI o CUIL/CUIT, y Telemedicina ve la cobertura de sus pacientes.
  - **Autorizaciones** muestra esa etiqueta en cada pedido. Con la credencial suspendida o dada de baja, el pedido no se puede aprobar, y la lectura automática de la orden lo rechaza con el aviso para regularizarla.
  - **Rol propio del área:** *Credenciales digitales (operativo)* opera todo el circuito y entra directo al módulo. Ve el Padrón General y los Afiliados en solo lectura; no ve las Fichas, Finanzas ni Recursos humanos.

  Detalle técnico: [docs/credenciales-digitales.md](docs/credenciales-digitales.md).
- **App del afiliado** (vista previa con las mismas pantallas que la App):
  - **Buscar al afiliado:** solo por CUIL/CUIT o DNI, con o sin guiones ni puntos; nunca por nombre, para evitar homónimos. Muestra una tarjeta con nombre y apellido, CUIL/CUIT, DNI, unidad de negocio, grupo familiar y estado de cobertura. El DNI de un familiar abre la App de su titular. Tres ejemplos para probar: uno activo, uno provisorio y uno suspendido.
  - **Inicio:** accesos a médico y veterinario online, autorizaciones y credencial.
  - **Credencial:** carrusel, QR, token y modo sin señal.
  - **Cartilla interactiva:** búsqueda en lenguaje natural por zona y plan.
  - **Trámites:** autorizaciones con la foto de la orden o la receta (también escrita a mano). La IA la lee y la App muestra lo que entendió; si falta algo, se sube una foto nueva.
  - **Salud:** registros de salud leídos con IA, **con consentimiento previo y revocable**.
  - **Telemedicina** completa.
- **Asistente telefónico con IA.** Sofía y Martín, dos agentes porteños con voz de ElevenLabs, atienden por Vapi o Retell.
  - **Verificación obligatoria.** Identifican por el número y preguntan: «Hola, soy Sofía… Veo que te comunicás desde el número terminado en 39. Antes de avanzar, ¿seguís viviendo en … y tu mail es …?».
  - **Datos al instante.** Actualizan el legajo en la misma llamada.
  - **Consultas.** Informan autorizaciones, cartilla y credenciales.
  - **Derivaciones.** Pasan a una persona, o a Legales ante un amparo o un reclamo grave.
  - **Panel.** Registro de llamadas, probador del flujo y configuración lista para cada plataforma: [docs/asistente-telefonico.md](docs/asistente-telefonico.md).
- **Consultorios.** Consultorios y profesionales: alquiler mensual, por módulos o porcentaje; horarios; contratos y vencimientos; ingresos y deuda de cada profesional.

### Módulo Comercial: Portal de Brokers y Auditoría de Fichas
Cada ingreso de un titular es una **Ficha**. El módulo atiende a las tres unidades de negocio del holding, cada una con su contrato:

| Unidad | Planes | Contrato |
|---|---|---|
| **Care Salud** | Plan Único (PMO, solo aportes, RENAS) | sin contrato |
| | Génesis Híbrido (aportes + diferencia de bolsillo por edad) | Contrato Génesis Híbrido |
| | Génesis Directo (prepago puro, RENEM) | Contrato Génesis Directo |
| **Celius** y **MyC** | PMO | Contrato PMO de cada una |

**Portal del broker.** Cada broker entra con su usuario y ve **solo sus Fichas**.
- **Titular:** CUIL/CUIT y DNI validados entre sí, fecha de nacimiento con la **edad calculada** (no se tipea), domicilio, localidad, **provincia**, **código postal** y **país** (Argentina por defecto), y CUIT del empleador.
- **DNI:** visor con **giro 3D** entre frente y dorso. Se sube **desde la Ficha nueva, sin guardar el borrador**: la IA lo lee y avisa cada diferencia con lo tipeado.
- **Grupo familiar:** el titular siempre suma 1. Cada familiar lleva su fecha de nacimiento, con la edad calculada, y una **DDJJ de salud Sí/No**.
- **Documentación** en dos grupos: **obligatoria para enviar a auditoría** (DNI del titular, partidas si hay familiares y, con aportes, CODEM, sábana, CDIL y certificación negativa) y **opcional / diferida** (DNI de los familiares, DDJJ en papel y la **videollamada de respaldo, solo video**: el broker no puede subir audios).
- **Borrador en solo lectura:** una Ficha «En carga» se revisa bloqueada; cada sección se corrige con su lápiz «Editar», con «Guardar cambios» o «Cancelar».
- **Clave Fiscal ARCA:** no se pide en la carga. Cuando Administración la solicita (Estado 4), el broker recibe el aviso en el tablero y en el chat, y recién ahí la carga (cifrada con AES-256) o tilda «Autogestión realizada por el afiliado».
- **Tablero de Estados:** buscador y filtros, actualizado en tiempo real. Una Ficha enviada ya no se edita.
- **Correcciones de una Ficha observada:** el broker solo corrige lo que la administrativa tildó al observarla (secciones y documentos). La unidad, el plan y el medio de pago no cambian nunca después del envío, y después de la aprobación médica (o una vez empezada la gestión de ARCA: Clave Fiscal pedida, formulario de traspaso o QR) solo se habilitan documentos. Lo que el broker ya cambió se controla igual al reenviar, aunque después le saquen el permiso.
- **Aporte mínimo PMO:** $ 17.000 por defecto, para el Plan Único de Care Salud y el PMO de Celius y MyC. Si el aporte por cápita no llega, la Ficha no se envía como PMO. El broker ve solo el monto; lo cambian solo Comercial y ventas y Dirección, desde la bandeja de Fichas, escrito como se lee («17.000»), y queda registrado quién y cuándo (guardar el mismo monto no cuenta como cambio).
- **Obra social actual (padrón RNAS):** en «Datos laborales» se elige con un buscador que encuentra por código RNAS, sigla o nombre (sin importar mayúsculas ni tildes) y muestra «Código · Sigla — Nombre». Se guardan el código, la sigla y el nombre oficiales. Es obligatoria en los planes con traspaso de aportes; en el Génesis Directo es opcional, con «Sin obra social / Particular». El padrón completo de la SSS se carga sin tocar código: `npm run importar-rnas -- padron.csv`.
- **Medio de pago de la cuota:** en el Plan Único y los PMO, «Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)». En los Génesis, el broker elige la modalidad (débito automático con tarjeta de crédito, de débito o CBU, Mercado Pago, Rapipago / Pago Fácil o transferencia) y nunca carga datos de tarjeta ni CBU. Con la Ficha aprobada, Administración envía al afiliado el enlace seguro para adherir su medio de pago (por ahora, simulado) y sigue la adhesión en el legajo.

**Estados.**
- **1 · Ingresada / Administración de Auditoría.**
- **2 · Enrutamiento según el plan:**
  - Único: telefónica.
  - Híbrido y PMO: telefónica, contrato y DDJJ.
  - Directo: contrato y DDJJ.
- **3 · Auditoría Médica:** primero sella la auditora con su hash y después aprueba el Médico Auditor con el suyo. El **override** permite que el Administrador Principal apruebe en su lugar, con un hash a su nombre.
- **4 · Administración:** «Solicitar Clave Fiscal», QR de ARCA y cierre. El Directo saltea la Clave Fiscal y el QR. Si la Ficha vuelve a firmarse en esta etapa (por ejemplo, por un documento nuevo), retoma la Clave Fiscal donde estaba.

**Observada y Rechazada.**
- El motivo sale de un **desplegable obligatorio**, que edita solo el Administrador Principal. El comentario es opcional.
- Rechazar manda el CUIT y todos los DNIs a la **lista negra**.

**Afiliado.** Recibe el contrato y la DDJJ precompletada por email y WhatsApp. Firma en el celular con código, trazo y aclaración. La firma queda sellada con un hash de su IP, su dispositivo y la hora.

**QR de ARCA.** Se envía solo y la Clave Fiscal se destruye. El aviso de que ya puede cambiarla va **solo** si no hubo autogestión.

**Legajo.** Grabaciones, contratos, DDJJ y QR no se pueden borrar ni sobrescribir. Cada cambio de estado queda en el **audit log** con fecha, hora y usuario. La **trazabilidad** muestra el nombre y apellido de quien hizo cada paso, con fecha, hora y hash: quién aprobó los papeles, quién hizo la auditoría telefónica (o si fue la videollamada del broker, y quién la auditó), el Médico Auditor o «Aprobado por Diego Andrés Romano — Gerencia», quién pidió y cargó la Clave Fiscal, quién envió el QR y quién cerró. Las Fichas demoradas generan una **alerta de SLA**.

**Aprobación.** Da el alta en el **padrón**, emite las **credenciales** y pasa la **comisión** del broker a liquidación. También envía un webhook firmado.

**IA, solo interna:**
- **pre-dictamen** que lee el CODEM, las sábanas y la DDJJ;
- **chat normativo (RAG)** sobre las normas de la Superintendencia, con citas.

Detalle técnico:
- esquema SQL completo, aislamiento, máquina de estados, QR y Clave Fiscal, bot de avisos y componentes: [docs/modulo-comercial.md](docs/modulo-comercial.md);
- firmas, webhooks e IA: [docs/ventas-fichas.md](docs/ventas-fichas.md).

### Auditoría telefónica
Pantalla propia para las auditoras telefónicas, sin el resto del sistema.

- **Bandeja sin ruido.** La auditora ve solo las Fichas que ya pasaron la «1. Revisión administrativa» y están en «2. Auditoría telefónica / Contratos» con llamada: Plan Único de Care Salud, PMO de Celius y de MyC, y Génesis Híbrido. No ve borradores, Génesis Directo (no lleva llamada), CRM, Afiliados, Credenciales, Contabilidad ni otros módulos. Tiene dos pestañas: **Pendientes de auditar** (Todas / Para llamar / Revisar videollamada) e **Historial auditado**. Las que traen video dicen «Videollamada del broker: [nombre del broker]».
- **Vista dividida.**
  - A la izquierda: los datos del titular y del grupo familiar en solo lectura, la DDJJ con los «Sí» y «No» resaltados, y la grabación (el video del broker o el audio de la llamada, que una vez guardado no se borra).
  - También a la izquierda, dos campos preparados para la futura voz IA: el **origen de la auditoría** (Auditora humana, Videollamada broker o Asistente IA, deshabilitado hasta conectar la voz IA) y el **historial de intentos de llamado** con la franja horaria (por defecto, de lunes a sábado de 09:00 a 20:00).
  - A la derecha: el cuestionario para tildar en vivo (Sí / No / Verificado, con una aclaración por pregunta) y los comentarios de la auditora.
- **Fórmula y parámetros IA**, solo para Dirección: las preguntas (versionadas: un cambio vale para las auditorías nuevas), la franja horaria y los parámetros con que la empresa «educa» al análisis.
- **Informe de Análisis IA, orientativo.** Cruza la grabación (a través de su transcripción), la DDJJ y lo que tildó y escribió la auditora, con los parámetros de la empresa. Muestra un semáforo, el cuadro «Audio/Video vs. DDJJ marcada», las observaciones de cada parámetro y los fragmentos clave. No aprueba ni rechaza: decide una persona. Si la IA no está configurada o falla, el informe sale de las reglas de la empresa.
- **Cierre con hash.** La auditora cierra con «Auditoría telefónica realizada por: [nombre y apellido]», el origen, la fecha, la hora y el hash. El legajo sigue con la grabación, el cuestionario, los comentarios y el informe. Si cierra «no conforme», la Ficha queda en la etapa 2 y Auditoría comercial decide si se repite la auditoría o si sigue.
- **Quién ve el informe y las notas:** Auditoría comercial, el Médico Auditor y Dirección. Comercial ve solo el estado y el sello del cierre. El broker no ve nada de esto.

Detalle técnico: [docs/auditoria-telefonica.md](docs/auditoria-telefonica.md).

### Chat interno (en todas las pantallas)
- **Burbuja flotante** abajo a la derecha. Se arrastra a cualquier parte de la pantalla (con el mouse, el dedo o las flechas del teclado) y recuerda dónde la dejó cada persona. Un clic abre el panel. Muestra los mensajes sin leer, y el título de la pestaña también.
- **Personas y Grupos de trabajo** en secciones separadas. Todos los usuarios del sistema aparecen con su área y un **puntito de estado en tiempo real**:
  - 🟢 **Activo**;
  - 🟡 **No molestar**, que elige la persona, o **Ausente**, tras 10 minutos sin actividad;
  - 🔴 **Inactivo**, tras 60 minutos sin actividad, o **Desconectado**.
- **Mensajes de texto, archivos** (PDF, planillas, documentos), **imágenes** (JPG, PNG) y **notas de voz** grabadas con el micrófono. Además: «escribiendo…», doble tilde de leído (en grupos, «leído por 3 de 5»), arrastrar o pegar archivos y sonido de aviso. Los mensajes no se editan ni se eliminan: el historial queda completo.
- **Grupos de trabajo** (por ejemplo Credenciales, Autorizaciones, Recepción, Auditoría): los **crea y edita solo el Administrador Principal** (Dirección). **Ningún grupo se elimina**, ni siquiera Dirección: su historial queda completo. En cada grupo, cada integrante puede leer y escribir o tener **solo lectura**. El resto de los usuarios ve sus grupos y participa.
- **Brokers aislados:** cada broker ve un único chat, con «Equipo Comercial», y no ve empleados, grupos ni otros brokers. Comercial tiene un chat separado por broker. Cada cambio de estado de una Ficha llega solo a ese chat: Afiliado, CUIT, Nuevo Estado con su color y, si fue Observada o Rechazada, Motivo / Detalle.
- **100 % interno.** Funciona por WebSocket en el mismo servidor. Mensajes, archivos y notas de voz quedan en la carpeta de datos de la empresa.
- Detalle técnico (estructura de datos, burbuja arrastrable, presencia por WebSocket, protocolo y seguridad): [docs/chat-interno.md](docs/chat-interno.md).

### Organización
- **Agenda y tareas.** Todo lo que vence en un solo lugar (pagos, cobranzas, matrículas, contratos, seguimientos del CRM) y tareas del equipo.
- **Configuración.** Datos de la empresa y su documentación; categorías **fijas o variables** y presupuesto; unidades de negocio; tasas de aportes y contribuciones; alertas; **usuarios y roles** (con email y celular para la verificación en 2 pasos); **seguridad** (estado del envío de códigos por email y SMS, con prueba de envío); **registro de actividad**; estado y uso del asistente; respaldo, restauración y vaciado de la base.

## Asistente de IA (Claude)

- **Qué hace:** responde preguntas en lenguaje natural sobre la empresa, compara meses, calcula promedios, márgenes y punto de equilibrio, proyecta la caja, simula escenarios (aumento de cuotas, baja de siniestralidad, nueva contratación) y da recomendaciones priorizadas por impacto en pesos.
- **Cómo:** usa 19 herramientas de **solo lectura** sobre la base (resultado del mes, evolución, fijos y variables, presupuesto, comprobantes, movimientos, deudas, flujo proyectado, proveedores, simulador, personal, legajos, ausencias, haberes, comercial, afiliados, CRM, consultorios y alertas). Las ausencias se informan por cantidad y días, nunca con diagnósticos. Las cifras salen del mismo motor de cálculo que las pantallas.
- **Permisos:** cada usuario solo puede consultar los módulos de su rol (por ejemplo, Comercial no ve haberes). El servidor lo verifica aunque el modelo pida otra herramienta.
- **Privacidad:** la clave de la API queda en el servidor. A la API se envían la pregunta y los resultados de las herramientas que se usan, no la base completa. El bucle del agente corre en tu servidor y las conversaciones se guardan ahí (cada usuario puede borrarlas).
- **Modelo:** `claude-opus-5-5` por defecto, con respuestas en tiempo real (streaming), caché de instrucciones y reintento automático en otro modelo si el principal declina una consulta.

## Roles

| Rol | Finanzas | Recursos humanos | Prestacional | Comercial | Modifica | Usuarios y configuración |
|---|---|---|---|---|---|---|
| Dirección y administración | ✔ | Ve los legajos completos (no los modifica) | ✔ | ✔ | ✔ | ✔ |
| Contabilidad y finanzas | ✔ | Ve los legajos sin datos de salud; carga recibos | Solo ve | ✔ | ✔ | — |
| Recursos humanos | — | **Crea y modifica los legajos**, salud y certificados | — | — | ✔ | — |
| **Prestadores y convenios** | — | — | Prestadores, convenios, valores, habilitaciones y Comparador entre empresas | — | ✔ | — |
| **Autorizaciones (ambulatorio)** | — | — | Autorizaciones ambulatorias | — | Autoriza y deriva | — |
| **Internaciones y cirugías** | — | — | Internaciones y cirugías | — | Opera las internaciones | — |
| **Liquidación de facturas** | — | — | Liquidaciones (ve valores y débitos sin editarlos) | — | Liquida y envía a firma | — |
| **Dirección médica / Auditoría médica** | Solo ve | — | Solo ve · Monitor · audita débitos · **firma** | Solo ve | Audita y firma | — |
| **Legales** | — | Solo ve (sin salud) | Solo ve | Solo ve | Expedientes y buzón | — |
| **Telemedicina** (médicos y veterinarios) | — | — | — | — | Atiende la guardia virtual | — |
| Comercial y ventas | — | — | — | ✔ | ✔ | — |
| **Broker / asesor** | — | — | — | Solo sus Fichas | Carga sus Fichas | — |
| **Auditoría de Fichas** | — | — | — | Solo ve | Audita, firma, pide la Clave Fiscal, envía el QR y aprueba Fichas | — |
| **Auditoría telefónica** | — | — | — | Solo las Fichas de su bandeja | Audita por teléfono o videollamada y cierra con su hash | — |
| **Credenciales digitales (operativo)** | — | — | — | Solo ve (sin las Fichas) | Opera el circuito de credenciales: altas, papeles, tildes, bajas y robot | — |
| Solo lectura | ✔ | — | Solo ve | ✔ | — | — |

Los cinco sectores de Prestacional / Médico, Auditoría de Fichas, Comercial y ventas, Credenciales digitales (operativo) y Auditoría telefónica tienen su propio menú (`menu` en `js/core/modelo.js`). Cada sector de Prestacional entra directo a su pantalla; Dirección médica, a su tablero. Auditoría entra directo a «Fichas y auditoría» y solo ve Fichas y auditoría, Consulta normativa y Agenda y tareas. Comercial y ventas entra directo al CRM; su menú empieza por CRM · Oportunidades, Seguimiento de Fichas y Brokers. Credenciales digitales (operativo) entra directo a Credenciales digitales; su menú tiene solo Credenciales digitales (con «Ver como la App»), Padrón general (cobertura) y Agenda y tareas. Auditoría telefónica entra directo a su bandeja y su menú tiene solo «Auditoría telefónica»; no abre ninguna otra pantalla, salvo «Mi cuenta» (`soloPantallas`). Lo que no está en el menú de los demás roles sigue abriéndose desde los enlaces de sus pantallas, salvo Afiliados.

**Afiliados** (afiliados activos, altas y bajas del mes, cuota promedio por cápita, facturación mensual estimada, la columna de cuota, la exportación del padrón y el importador) es solo para **Dirección y administración** y **Contabilidad y finanzas** (`modelo.veAfiliados`). Para los demás roles no está en el menú; la dirección escrita a mano muestra un aviso y los enlaces de otras pantallas (por ejemplo, el afiliado de una oportunidad del CRM) no navegan a ella. Esos indicadores tampoco aparecen en su Inicio ni en las respuestas del asistente, que para ellos solo informa el embudo del CRM.

El servidor envía a cada usuario solo los datos de sus módulos y rechaza cualquier cambio fuera de ellos. Los archivos adjuntos siguen el mismo permiso (un recibo de haberes solo lo descarga quien ve Personal).

El **importador de altas y bajas del padrón** (ARCA / SSS) lo opera Dirección. Contabilidad y finanzas ve la pestaña y el historial de lotes, sin cargar ni confirmar.

Solo **Dirección médica** firma liquidaciones y compras médicas: Dirección (admin) ve las firmas pero no firma por el médico. Las **credenciales digitales** son de Comercial. Los sectores de Prestacional no validan el token en vivo: Autorizaciones e Internaciones confirman la cobertura de una persona por DNI o CUIL/CUIT, y Liquidación de facturas la mira a la fecha de cada práctica. El **circuito de altas de credenciales** (cuota, papeles, tildes, bajas y robot) lo operan Dirección, el rol **Credenciales digitales (operativo)** y los usuarios con **permiso de Credenciales** (*Configuración → Usuarios → Permisos especiales*). Comercial sin ese permiso y Contabilidad lo ven en solo lectura, y Auditoría comercial no lo ve. El listado abierto del **Padrón general** (cobertura) lo ven solo Dirección y Credenciales digitales (`modelo.PADRON_GENERAL_ROLES`). Autorizaciones e Internaciones reciben solo la cobertura de las personas de sus propios pedidos e internaciones, y Telemedicina la de sus pacientes.

Los **expedientes y el buzón legal** los ven Legales y Dirección; las demás áreas, la App y el asistente telefónico solo saben *que* el afiliado tiene un caso (alerta o medida cautelar), sin los detalles. Los **registros de salud** del afiliado no viajan con los datos del panel: el profesional de telemedicina los ve solo durante la consulta y con el consentimiento del afiliado.

En **Ventas**:
- El broker ve solo sus Fichas, sin el pre-dictamen, las notas internas, las grabaciones ni la evidencia de las firmas.
- Auditoría trabaja la bandeja de su turno.
- La auditora telefónica ve solo su bandeja: sin el pre-dictamen, la Clave Fiscal, las firmas ni la lista negra.
- El Médico Auditor dictamina y valida.
- Comercial ve el embudo sin cargar Fichas.
- La Lista Negra no se puede borrar.

En el **chat interno** participan todos los roles. Solo Dirección (el Administrador Principal) crea y edita los grupos de trabajo, y ningún grupo se elimina.

## Instalación y uso

Requiere [Node.js](https://nodejs.org) 20 o superior.

```bash
cd salud
npm install                      # instala el SDK de Claude y el envío de emails
SALUD_ADMIN_PASSWORD='una-clave-larga' SALUD_ADMIN_EMAIL='direccion@tuempresa.com.ar' ANTHROPIC_API_KEY='sk-ant-…' npm start
```

Entrá a `http://localhost:3100`. Si no definís `SALUD_ADMIN_PASSWORD`, el servidor crea el usuario `admin` con una contraseña aleatoria y la muestra **una sola vez** en la consola. Después de la contraseña, el sistema pide el **código de verificación**: mientras no configures el email o los SMS (ver abajo), el código aparece en la consola del servidor. La base arranca vacía: desde *Configuración → Datos y respaldo* podés cargar los datos de demostración para conocer el sistema y después vaciarla para empezar con los datos reales.

### Variables de entorno

| Variable | Para qué | Por defecto |
|---|---|---|
| `PORT` | Puerto | `3100` |
| `TZ` | Zona horaria del servidor: el «hoy» de vencimientos y plazos, y las fechas de los textos que arma (avisos y nombre del respaldo). Los registros se guardan en UTC; las pantallas muestran la fecha y la hora en la zona de quien las mira, y el PDF firmado de la DDJJ, siempre en hora de Argentina | `America/Argentina/Buenos_Aires` |
| `SALUD_DATA_DIR` | Carpeta de datos (base, usuarios, archivos, conversaciones, respaldos) | `salud/data` |
| `SALUD_ADMIN_USER` / `SALUD_ADMIN_PASSWORD` | Usuario de dirección inicial | `admin` / aleatoria |
| `SALUD_ADMIN_NOMBRE` | Nombre del Administrador Principal (firma los override de Fichas a su nombre) | `Dirección` |
| `SALUD_ADMIN_EMAIL` / `SALUD_ADMIN_CELULAR` | Email o celular del usuario inicial, para el código de verificación (si no se definen, se piden en el primer ingreso) | — |
| `SALUD_DOS_PASOS` | `0` desactiva la verificación en 2 pasos (no recomendado) | activa |
| `SALUD_SMTP_HOST` / `SALUD_SMTP_PORT` | Servidor de correo saliente para enviar los códigos por email | — / `587` |
| `SALUD_SMTP_SEGURO` | `1` si el servidor usa SSL directo (puerto 465) | — |
| `SALUD_SMTP_USUARIO` / `SALUD_SMTP_CLAVE` | Usuario y contraseña del correo (en Gmail, una *contraseña de aplicación*) | — |
| `SALUD_SMTP_REMITENTE` | Dirección que figura como remitente | el usuario SMTP |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | Cuenta de [Twilio](https://www.twilio.com) para enviar los códigos por SMS | — |
| `TWILIO_FROM` o `TWILIO_MESSAGING_SERVICE_SID` | Número que envía los SMS, o servicio de mensajería de Twilio | — |
| `SALUD_COOKIE_SECURE` | `1` para cookie segura (obligatorio con HTTPS) | — |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude ([console.anthropic.com](https://console.anthropic.com)) para activar el asistente y la lectura de órdenes, facturas y documentos | — |
| `SALUD_IA_MODELO` | Modelo de Claude | `claude-opus-5-5` |
| `SALUD_IA_ESFUERZO` | Profundidad de razonamiento: `low`, `medium`, `high`, `xhigh`, `max` | `medium` |
| `SALUD_ORDENES_ESFUERZO` | Profundidad de razonamiento para leer órdenes y recetas (también manuscritas) | `high` |
| `SALUD_TELEFONICA_ESFUERZO` | Profundidad de razonamiento del informe orientativo de la auditoría telefónica | `medium` |
| `SALUD_CREDENCIALES_CLAVE` | Clave maestra de las credenciales (QR y tokens). Si no se define, se genera una y se guarda en `credenciales/` | generada |
| `SALUD_CREDENCIALES_REVISION_MIN` | Cada cuántos minutos se revisan los vencimientos de credenciales | `60` |
| `SALUD_CLAVES_KEY` | Clave maestra (32 bytes en hex o base64) con la que se cifra la Clave Fiscal de ARCA de las Fichas (AES-256-GCM). Conviene definirla fuera del disco de datos. Si no se define, se genera una y se guarda en `fichas/claves-arca.key` (permisos 600) | generada |
| `SALUD_WHATSAPP_TOKEN` / `SALUD_WHATSAPP_PHONE_ID` | WhatsApp Cloud API de Meta para los avisos de vencimiento (plantillas `credencial_vencida` y `credencial_por_vencer`) y del robot de altas (`credencial_bienvenida`, `credencial_papeles_recordatorio`, `credencial_papeles_urgente`, `credencial_suspendida_documentacion` y `credencial_papel_observado`) | — |
| `SALUD_WHATSAPP_VERSION` / `SALUD_WHATSAPP_IDIOMA` | Versión de la Graph API e idioma de las plantillas | `v26.0` / `es_AR` |
| `SALUD_WHATSAPP_VERIFY_TOKEN` / `SALUD_WHATSAPP_APP_SECRET` | Verificación y firma del webhook de estados (`/api/webhooks/whatsapp`) | — |
| `TWILIO_WHATSAPP_FROM` | Alternativa: WhatsApp por Twilio | — |
| `SALUD_CHAT_INACTIVO_MIN` | Chat: minutos sin actividad para pasar a 🔴 Inactivo (si falta, se usa `SALUD_CHAT_AUSENTE_MIN`, de la versión anterior) | `10` |
| `SALUD_CHAT_GRACIA_SEG` | Chat: segundos de espera antes de mostrar a alguien desconectado (recargar la página no cuenta) | `8` |
| `SALUD_LEGALES_BUZON_SECRETO` | Legales: clave del webhook del buzón de correo (`/api/legales/buzon`) | — |
| `SALUD_VOZ_SECRETO` | Asistente telefónico: secreto de los webhooks de Vapi (`/api/voz/vapi`) | — |
| `RETELL_API_KEY` | Asistente telefónico: clave de Retell para verificar la firma de sus webhooks | — |
| `VAPI_ASISTENTE_MUJER` / `VAPI_ASISTENTE_HOMBRE` | IDs de los asistentes de Vapi (si faltan, se mandan completos en cada llamada) | — |
| `RETELL_AGENTE_MUJER` / `RETELL_AGENTE_HOMBRE` | IDs de los agentes de Retell | — |
| `ELEVENLABS_VOZ_MUJER` / `ELEVENLABS_VOZ_HOMBRE` | Voces de ElevenLabs de Sofía y Martín | — |
| `SALUD_VOZ_DERIVAR_HUMANO` / `SALUD_VOZ_DERIVAR_LEGALES` | Números (E.164) a los que transfiere el asistente | — |
| `SALUD_VOZ_MODELO` | Modelo del asistente telefónico, `proveedor:modelo` | `openai:gpt-4o-mini` |
| `SALUD_VOZ_URL_PUBLICA` | URL pública del servidor para las herramientas del asistente | la del pedido |
| `SALUD_VOZ_DNI_PARA_ACTUALIZAR` | `0` permite cambiar datos por teléfono sin pedir el DNI (no recomendado) | `1` |
| `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | Videollamadas de telemedicina (LiveKit Cloud o propio) | demostración |
| `SALUD_URL_PUBLICA` | URL pública para los enlaces de firma del afiliado, el QR del traspaso y el enlace de carga de papeles de Credenciales | la del pedido |
| `SALUD_WEBHOOKS_URLS` | Ventas: URLs (separadas por coma) que reciben `ficha.aprobada` | — |
| `SALUD_WEBHOOKS_SECRETO` | Ventas: secreto del HMAC con que se firman los webhooks (obligatorio si hay URLs) | — |
| `VOYAGE_API_KEY` / `SALUD_EMBEDDINGS_MODELO` | Consulta normativa: embeddings para la búsqueda vectorial (sin clave, búsqueda por palabras) | — / `voyage-3.5` |

### Verificación en 2 pasos (email o SMS)

Cada ingreso se confirma con un **código de 6 dígitos** que llega por email o por SMS, según lo que elija cada usuario:

- El código vence a los **10 minutos**, sirve **una sola vez** y se bloquea después de **5 intentos** fallidos. Se puede reenviar cada 30 segundos.
- Si un usuario todavía no tiene email ni celular, en su primer ingreso elige dónde recibir el código y lo verifica en ese momento.
- **¿Olvidaste tu contraseña?** envía un código al email o celular registrado. Al cambiar la contraseña se cierran las sesiones abiertas. La respuesta es siempre la misma, exista o no el usuario, para no revelar quién tiene cuenta.
- Dirección carga el email y el celular de cada usuario en *Configuración → Usuarios y roles*, y en *Configuración → Seguridad* ve si el envío está configurado y puede mandarse una **prueba**. Cada usuario elige por dónde recibir el código en *Configuración → Mi cuenta*.

Para configurar el envío:

- **Email (Gmail o Google Workspace):** `SALUD_SMTP_HOST=smtp.gmail.com`, `SALUD_SMTP_USUARIO=tu-cuenta@gmail.com`, `SALUD_SMTP_CLAVE=` una [contraseña de aplicación](https://myaccount.google.com/apppasswords) (no la contraseña normal). **Microsoft 365:** `smtp.office365.com`. También sirve el correo de tu hosting.
- **SMS:** creá una cuenta en Twilio, comprá o verificá un número que pueda enviar SMS a Argentina y definí `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` y `TWILIO_FROM`. Los celulares se guardan en formato internacional (`+54 9 11 2345-6789`); se pueden escribir con o sin 0 y 15.

Mientras un medio no esté configurado, los códigos de ese medio se escriben en la consola del servidor, para poder ponerlo en marcha.

### Modo demostración (sin servidor)

Publicando esta carpeta en un servidor estático cualquiera (por ejemplo GitHub Pages) y abriendo `index.html`, el sistema funciona con datos de ejemplo guardados en el navegador y permite entrar con cada rol para ver qué muestra a cada área (usuarios `direccion`, `contable`, `rrhh`, `prestaciones`, `autorizaciones`, `internaciones`, `liquidacion`, `medico`, `legales`, `telemedicina`, `comercial`, `broker`, `auditoria`, `telefonica`, `credenciales` o `consulta`, contraseña `demo1234`; el código de verificación se muestra en la pantalla). El asistente de IA necesita el servidor.

### Publicarlo en internet

Sirve cualquier proveedor que ejecute Node.js (VPS, Render, Railway, Fly.io…):

1. **HTTPS** y `SALUD_COOKIE_SECURE=1`.
2. `SALUD_DATA_DIR` en un **disco persistente**.
3. **Copias de seguridad** de esa carpeta. El servidor guarda además una copia diaria automática de la base (últimos 30 días) en `respaldos/`, y Dirección puede descargar un respaldo desde *Configuración*. El historial y los archivos del chat están en `chat/`, dentro de la misma carpeta.
4. **WebSocket del chat.** Si hay un proxy adelante (nginx, Apache, un balanceador), tiene que dejar pasar WebSocket en `/api/chat/ws`. En nginx:
   ```nginx
   location /api/chat/ws {
     proxy_pass http://127.0.0.1:3100;
     proxy_http_version 1.1;
     proxy_set_header Upgrade $http_upgrade;
     proxy_set_header Connection "upgrade";
     proxy_set_header Host $host;
     proxy_read_timeout 120s;
   }
   ```

La carpeta de datos está excluida del repositorio: ahí viven datos personales, contraseñas cifradas y archivos.

## Seguridad

- **Verificación en 2 pasos** por email o SMS en cada ingreso, y recuperación de contraseña con código.
- Contraseñas cifradas con scrypt, códigos guardados solo como hash, sesión en cookie `HttpOnly` y `SameSite=Strict`, límite de intentos de ingreso y de envíos de códigos.
- Permisos por rol verificados en el servidor para datos, operaciones, archivos y herramientas del asistente.
- Protección contra CSRF (mismo origen), política de seguridad de contenido (CSP) y encabezados de seguridad.
- Solo se publican las páginas, estilos, scripts e imágenes de la aplicación: nunca la base, el servidor, las pruebas ni las dependencias.
- **Datos de salud del personal** (cobertura, datos para emergencias, certificados y diagnósticos) visibles solo para Recursos humanos y Dirección: el servidor no se los envía a los demás roles y los certificados no se pueden abrir ni por dirección directa. Al leer un certificado con IA se envía solo la imagen: el nombre del legajo se compara en el servidor.
- **Firma de la Dirección médica.**
  - La clave Ed25519 de cada médico se guarda cifrada con su PIN (scrypt + AES-256-GCM): nadie puede firmar por él.
  - Lo firmado es el hash SHA-256 del documento completo.
  - Ningún pago de lo que requiere firma pasa sin una firma válida.
- **Credenciales digitales.**
  - Los tokens se guardan solo como HMAC, y los QR cambian cada 30 segundos y sirven en un solo prestador.
  - La App y los prestadores usan su propio token, no la cookie del panel.
  - Una validación rechazada no muestra datos del afiliado: solo la etiqueta roja de cobertura.
  - El enlace para cargar papeles se guarda solo como hash SHA-256 y vence a los 30 días. El afiliado entra con el DNI del titular, en una sesión de 30 minutos y con límite de intentos. Los archivos se aceptan por su contenido real (imagen o PDF, hasta 8 MB).
- **Chat interno.**
  - Solo entra quien tiene la sesión iniciada y desde el mismo origen. Al cerrar sesión se corta la conexión.
  - Cada conversación la leen solo sus integrantes, ni siquiera Dirección lee chats ajenos.
  - Los archivos se aceptan por su tipo real y se sirven aislados, sin poder ejecutar código.
  - El micrófono se permite solo para las notas de voz del sistema.
- **Registro de actividad** de ingresos, altas, modificaciones, bajas, descargas de archivos, consultas de certificados médicos y consultas al asistente.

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
  index.html · panel.html       Ingreso (con verificación en 2 pasos) y panel
  css/base.css                  Tokens (colores, tipografía), botones, formularios, badges y avisos
  css/acceso.css                Pantalla de ingreso
  css/panel.css                 Estructura del panel: menú, barra superior, tablas, ventanas, fichas
  css/salud.css                 Componentes del sistema: gráficos, matriz, CRM, legajo, asistente
  css/chat.css                  Chat interno: burbuja, panel, mensajes, notas de voz
  css/credenciales.css          Credencial, carrusel 3D, QR, token, validador y vista de la App
  css/direccion.css             Dirección médica: recuadro de firma, revisión y sello
  css/legales.css               Legales: buzón, plazos
  css/atencion.css              App del afiliado, telemedicina y asistente telefónico
  css/ventas.css · firma.css    Ventas: stepper, semáforo, cadena de firmas; firma del afiliado en el celular
  css/padron.css                Afiliados: importador de altas y bajas (carga, tarjetas, tabla e historial)
  css/telefonica.css            Auditoría telefónica: bandeja, vista dividida, cuestionario, editor e informe
  css/prestacional.css          Prestacional: solapas por empresa, cobertura, internaciones, Monitor, Buscador de valores y Comparador entre empresas
  firma.html                    Página pública de firma del afiliado (enlace por WhatsApp o email)
  papeles.html · css/papeles.css Página pública del afiliado para cargar los papeles de las provisorias
  img/icono.svg                 Ícono de la aplicación
  js/lib/util.js                Formatos es-AR, fechas, CSV, validación de CUIT
  js/lib/iconos.js              Íconos SVG
  js/lib/ui.js                  Ventanas, formularios, tablas, indicadores y pestañas
  js/core/modelo.js             Colecciones, módulos, roles, permisos y configuración inicial
  js/core/calculos.js           Motor de cálculos (navegador, servidor y asistente)
  js/core/rrhh.js               Convenios (Sanidad y otros) y plantillas legales
  js/core/prestacional.js       Prestadores: valor vigente, comparativos, valorización, aprobaciones, empresas, zonas y cobertura a la fecha
  js/core/internaciones.js      Internaciones y cirugías: derivación, ingreso, prórrogas, egreso, cobertura puntual y Monitor
  js/core/mesa-autorizaciones.js Mesa de entradas: canal, toma exclusiva, resolución trazable, bono, topes y validación
  js/core/valores-zona.js       Buscador de valores y consumo por zona: consumo, ranking y ahorro
  js/core/comparador-empresas.js Comparador entre empresas: valores por empresa, brecha, ahorro, renegociaciones y propuesta
  js/core/chat.js               Chat: presencia (verde, amarillo, rojo), permisos y tipos de archivo
  js/core/credenciales.js       Credenciales: grupo familiar, estados, vencimientos, renovación, TOTP y QR
  js/core/credenciales-alta.js  Altas de credenciales: regla por plan, provisorias de 15 días, papeles, robot, tildes y Padrón General
  js/core/app-buscar.js         App del afiliado: búsqueda por CUIL/CUIT o DNI, tarjeta de la persona y ejemplos para probar
  js/core/firmas.js             Dirección médica: documento canónico, hash, estado de firma y de pago, estadísticas
  js/core/juridico.js           Legales: detección en el texto, estado legal del afiliado (alerta o bloqueo), plazos
  js/core/atencion.js           Cartilla, autorizaciones, triage, fila de telemedicina, consentimiento y registros
  js/core/ordenes.js            Lectura de órdenes: nomenclador de ejemplo, esquema e instrucciones para la IA, semáforo
  js/core/voz.js                Asistente telefónico: agentes, prompt, herramientas y verificación obligatoria
  js/core/ventas.js             Fichas: modalidades, cotizador, embudo, lista negra, pre-dictamen, cadena de firmas, comisión, Clave Fiscal, trazabilidad
  js/core/medios.js             Fichas: ¿el archivo tiene video? (la videollamada del broker, solo video)
  js/core/normativa.js          Consulta normativa: fragmentos, BM25 en español y base inicial
  js/core/padron.js             Padrón ARCA/SSS: lectura de TXT, CSV y Excel, cruce, resumen, lote y archivo de ejemplo
  js/core/telefonica.js         Auditoría telefónica: fórmula versionada, franja, intentos, informe orientativo y cierre con hash
  js/lib/qrcode.js              Generador de QR (qrcode-generator, MIT)
  js/core/demo.js               Datos de demostración (12 meses, empresa ficticia)
  js/core/datos.js              Datos, sesión y archivos en el navegador (servidor o demo)
  js/ayudantes.js · graficos.js Formatos, adjuntos, Markdown y gráficos SVG
  js/vistas/                    Pantallas (inicio, finanzas, personal, comercial, IA, configuración)
  js/ingreso.js                 Ingreso, código de verificación y recuperación de contraseña
  js/chat.js                    Chat interno: burbuja arrastrable, panel, mensajes, notas de voz y grupos
  js/credencial-ui.js           Tarjeta, carrusel apilado, QR vivo y token
  js/credenciales-servicio.js   Credenciales: servidor o demostración
  js/credencial-alta-ui.js      Altas de credenciales: etiquetas de cobertura, legajo con tildes y ventanas de cuota, papeles y motivo
  js/papeles-afiliado.js        Página del afiliado: ingreso con DNI y carga de papeles desde el celular
  js/firmas-servicio.js         Firmas: servidor o demostración, y recuadro de firma
  js/atencion-servicio.js       App del afiliado y guardia virtual: servidor o demostración
  js/app-pantallas.js           App: inicio, cartilla, trámites, salud y telemedicina (triage, sala de espera, video)
  js/voz-servicio.js            Asistente telefónico: configuración y probador del flujo
  js/fichas-servicio.js         Fichas: servidor o demostración (subida con progreso, acciones, normativa)
  js/padron-servicio.js         Importador del padrón: vista previa en el navegador y confirmación (servidor o demostración)
  js/internaciones-servicio.js  Internaciones y cobertura puntual: servidor o demostración
  js/autorizaciones-servicio.js Mesa de entradas: servidor o demostración («Operando como» y «Simular ingreso»)
  js/prestacional-ui.js         Solapas por empresa y tarjeta de cobertura por DNI o CUIL/CUIT
  js/comparador-ui.js           Comparador entre empresas (IA): tarjetas, filtros, oportunidades, tabla, estado y propuesta
  js/mesa-autorizaciones-ui.js  Mesa de entradas: tarjetas que filtran, tabla, toma, detalle del pedido y adjuntos
  js/video-ejemplo.js           Video corto de ejemplo para la videollamada del broker (solo en el modo demostración)
  js/firma-afiliado.js          Firma del afiliado: documentos, código, trazo, selfie y constancia
  js/app.js                     Enrutador y armazón
  server/server.js              Servidor (Node.js)
  server/mensajeria.js          Envío de códigos por email (SMTP) y SMS (Twilio)
  server/chat.js                Chat en tiempo real: WebSocket, presencia, historial, grupos y adjuntos
  server/credenciales.js        Credenciales: token, QR, validación, vencimientos y avisos, API de la App y de prestadores
  server/credenciales-alta.js   Altas de credenciales: barrido del robot, enlace seguro, papeles, tildes y bajas del padrón
  server/whatsapp.js            WhatsApp Cloud API (Meta) o Twilio, y webhook de estados
  server/firmas.js              Firma hash del Director médico (Ed25519 con PIN) y aprobación al firmar
  server/juridico.js            Legales: webhook del buzón de correo
  server/atencion.js            App del afiliado (API) y telemedicina: fila, video LiveKit, historia con consentimiento
  server/voz.js                 Asistente telefónico: webhooks de Vapi y Retell, verificación y registro de llamadas
  server/fichas.js              Ventas: middleware del embudo, archivos pesados y en espera, lectura con IA, firmas, Clave Fiscal, QR y aprobación
  server/padron.js              Padrón ARCA/SSS: relee el archivo, aplica el lote y lo guarda en el historial
  server/internaciones.js       Internaciones y cirugías: cobertura puntual, derivación desde Autorizaciones y acciones del sector
  server/mesa-autorizaciones.js Mesa de entradas: tomar, liberar, reasignar y resolver
  server/eventos.js             Eventos y webhooks firmados (outbox con reintentos)
  server/normativa.js           Consulta normativa: búsqueda híbrida y respuesta con citas
  server/pdf.js                 PDF sin dependencias (contrato, DDJJ, formulario con QR)
  server/ia-prestacional.js     Lectura con IA de habilitaciones, contratos, planillas de valores y facturas
  server/planillas.js           Lectura de Excel (.xlsx) y CSV sin dependencias
  docs/                         Documentación técnica de los módulos
  server/agente.js              Asistente de IA: herramientas, bucle con streaming y lectura de facturas
  test/                         Pruebas (npm test)
```

Para llevarla a otro repositorio o a otro servidor alcanza con copiar esta carpeta (sin `data/` ni `node_modules/`).
