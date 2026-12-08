/**
 * E2E del Módulo E: registros biométricos manuales con su evaluación frente
 * al objetivo personal, sincronización con Apple Salud (HealthKit) y Health
 * Connect, equipos Bluetooth (glucómetro y balanza con los bytes GATT que
 * reenvía el teléfono), valores críticos por el outbox, resumen con GMI,
 * permisos y la tarea de particiones.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { nivelCritico } from '../dist/modulos/biometria/evaluacion.js';
import { ParticionesBiometriaService } from '../dist/modulos/biometria/particiones-biometria.service.js';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';

const ZONA = 'America/Argentina/Buenos_Aires';
const APP_PROPIA = 'ar.nexia.app';
const MINUTO = 60_000;
const DIA = 86_400_000;

let entorno: Entorno;
let ana: Cliente, beto: Cliente, dani: Cliente, eva: Cliente, fede: Cliente, gabi: Cliente, publico: Cliente;
const ids: Record<string, string> = {};

const historia = (usuarioId: string) => `/v1/historias/${usuarioId}`;
const registros = (usuarioId: string) => `${historia(usuarioId)}/biometria/registros`;
const dispositivos = (usuarioId: string) => `${historia(usuarioId)}/biometria/dispositivos`;
const sincronizaciones = (usuarioId: string) => `${historia(usuarioId)}/biometria/sincronizaciones`;

/** Instante de hace `minutos`, sin milisegundos (los equipos informan segundos). */
const instanteHace = (minutos: number) => new Date(Math.floor((Date.now() - minutos * MINUTO) / 1000) * 1000);
const hace = (minutos: number) => instanteHace(minutos).toISOString();
const fechaLocal = (instante: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(instante);
const menosDias = (fecha: string, dias: number) => new Date(Date.parse(fecha) - dias * DIA).toISOString().slice(0, 10);

/** Ventana de listado de los últimos 20 días (el máximo es 31). */
const ventana = (extra = '') => `?desde=${hace(20 * 24 * 60)}&hasta=${new Date(Date.now() + MINUTO).toISOString()}${extra}`;

async function registrar(cliente: Cliente, nombre: string) {
  const consentimientos = await consentimientosVigentes(publico);
  const r = await cliente.post('/v1/registro', { nombre, apellido: 'Prueba', fechaNacimiento: '1980-03-14', consentimientos });
  assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
  return (await cliente.get('/v1/cuentas/yo')).cuerpo.id as string;
}

async function listar(cliente: Cliente, usuarioId: string, extra = '') {
  const r = await cliente.get(`${registros(usuarioId)}${ventana(extra)}`);
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  return r.cuerpo.registros as any[];
}

const eventosCriticos = (registroId: string) =>
  entorno.sql(
    `select payload from nucleo.outbox_eventos where tipo = 'clinica.biometria.valor_critico' and payload->>'registro_id' = $1`,
    [registroId],
  );

// --- Bytes GATT (GATT Specification Supplement) -------------------------------------
const u16 = (valor: number) => [valor & 0xff, valor >> 8];
const base64 = (...bytes: number[]) => Buffer.from(bytes).toString('base64');

/** Date Time del equipo: la hora local de la persona en `instante`. */
function fechaEquipo(instante: Date): number[] {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONA,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    })
      .formatToParts(instante)
      .map((p) => [p.type, Number(p.value)]),
  );
  return [...u16(partes['year']!), partes['month']!, partes['day']!, partes['hour']!, partes['minute']!, partes['second']!];
}

/**
 * Glucose Measurement: hora, concentración en kg/L (SFLOAT: mg/dL × 10⁻⁵),
 * sangre capilar de la yema del dedo; `conContexto` avisa que sigue un Glucose Measurement Context.
 */
const glucosa = (secuencia: number, instante: Date, mgDl: number, conContexto = false) =>
  base64(conContexto ? 0x13 : 0x03, ...u16(secuencia), ...fechaEquipo(instante), ...u16(0), mgDl & 0xff, 0xb0 | (mgDl >> 8), 0x11);

/** Contexto: desayuno con 45 g de carbohidratos, antes de comer. */
const contexto = (secuencia: number) => base64(0x03, ...u16(secuencia), 0x01, 0x2d, 0xd0, 0x01);

/** Weight Measurement en kg (resolución 0,005) con hora, usuario, IMC y altura. */
const peso = (instante: Date, usuario: number, kg: number) =>
  base64(0x0e, ...u16(Math.round(kg / 0.005)), ...fechaEquipo(instante), usuario, ...u16(237), ...u16(1750));

// --- Muestras de las plataformas ----------------------------------------------------
const hk = (uuid: string, tipo: string, inicio: string, extra: Record<string, unknown> = {}) => ({
  uuid,
  tipo: `HKQuantityTypeIdentifier${tipo}`,
  inicio,
  app: { id: 'com.medidor.app', nombre: 'Medidor' },
  ...extra,
});

before(async () => {
  process.env['BIOMETRIA_APPS_PROPIAS'] = `${APP_PROPIA}, otra.app.propia`;
  entorno = await crearEntorno();
  publico = entorno.cliente();
  ana = entorno.cliente({ sub: 'idp|ana', email: 'ana@ejemplo.test' });
  beto = entorno.cliente({ sub: 'idp|beto', email: 'beto@ejemplo.test' });
  dani = entorno.cliente({ sub: 'idp|dani', email: 'dani@ejemplo.test' });
  eva = entorno.cliente({ sub: 'idp|eva', email: 'eva@ejemplo.test' });
  fede = entorno.cliente({ sub: 'idp|fede', email: 'fede@ejemplo.test' });
  gabi = entorno.cliente({ sub: 'idp|gabi', email: 'gabi@ejemplo.test' });

  // Ana: diabetes tipo 2 con objetivo personal 80–160 mg/dL e hipertensión (objetivo < 130/80).
  ids.ana = await registrar(ana, 'Ana');
  assert.equal((await ana.post('/v1/familias', { nombre: 'Familia de Ana', plan: 'familia' })).estado, 201);
  const diabetes = await ana.put(`${historia(ids.ana)}/cronicidad/diabetes_tipo_2`, {
    parametros: { glucemia_objetivo_min_mg_dl: 80, glucemia_objetivo_max_mg_dl: 160 },
  });
  assert.equal(diabetes.estado, 200, JSON.stringify(diabetes.cuerpo));
  assert.equal((await ana.put(`${historia(ids.ana)}/cronicidad/hipertension`, {})).estado, 200);

  // Beto: solo lectura (sin datos reservados) sobre la historia de Ana. Dani: sin relación.
  ids.beto = await registrar(beto, 'Beto');
  assert.equal((await ana.post('/v1/permisos', { emailBeneficiario: 'beto@ejemplo.test', alcance: 'lectura' })).estado, 201);
  ids.dani = await registrar(dani, 'Dani');
  // Fede: Apple Salud y Health Connect. Gabi: monitor continuo. Eva: equipos Bluetooth.
  ids.fede = await registrar(fede, 'Fede');
  ids.gabi = await registrar(gabi, 'Gabi');
  ids.eva = await registrar(eva, 'Eva');
});

after(() => entorno?.cerrar());

describe('carga manual', () => {
  it('requiere sesión', async () => {
    assert.equal((await publico.get(`${registros(ids.ana)}${ventana()}`)).estado, 401);
  });

  it('evalúa la glucemia contra el objetivo personal de la diabetes', async () => {
    const r = await ana.post(registros(ids.ana), {
      tipo: 'glucemia',
      medidoEn: hace(30),
      valor: 170,
      detalle: { momento: 'despues_comida', comida: 'almuerzo' },
      nota: 'Después de las pastas',
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    ids.glucemia = r.cuerpo.id;
    assert.equal(r.cuerpo.origen, 'manual');
    assert.equal(r.cuerpo.unidad, 'mg/dL');
    assert.equal(r.cuerpo.version, 1);
    assert.equal(r.cuerpo.zonaHoraria, ZONA);
    assert.deepEqual(r.cuerpo.detalle, { momento: 'despues_comida', comida: 'almuerzo' });
    // 170 está dentro de la referencia general (70–180) pero por encima del objetivo de Ana (160).
    assert.equal(r.cuerpo.evaluacion.nivel, 'alto');
    assert.equal(r.cuerpo.evaluacion.critico, false);
    assert.equal(r.cuerpo.evaluacion.objetivo.fuente, 'personal');
    assert.equal(r.cuerpo.evaluacion.objetivo.minimo, 80);
    assert.equal(r.cuerpo.evaluacion.objetivo.maximo, 160);
    assert.deepEqual(r.cuerpo.evaluacion.objetivo.patologias, ['diabetes_tipo_2']);
  });

  it('la presión se evalúa contra el objetivo "menor que" de la hipertensión', async () => {
    const r = await ana.post(registros(ids.ana), {
      tipo: 'presion_arterial',
      medidoEn: hace(25),
      valor: 130,
      valorSecundario: 78,
      detalle: { pulso: 72, posicion: 'sentado', lugar: 'brazo_izquierdo' },
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.unidad, 'mmHg');
    assert.equal(r.cuerpo.evaluacion.nivel, 'alto');
    assert.deepEqual(
      [r.cuerpo.evaluacion.objetivo.maximo, r.cuerpo.evaluacion.objetivo.maximoSecundario, r.cuerpo.evaluacion.objetivo.fuente],
      [130, 80, 'personal'],
    );
    const normal = await ana.post(registros(ids.ana), { tipo: 'presion_arterial', medidoEn: hace(24), valor: 118, valorSecundario: 76 });
    assert.equal(normal.cuerpo.evaluacion.nivel, 'en_rango');
  });

  it('redondea según el tipo y no evalúa los tipos sin rango (peso)', async () => {
    const r = await ana.post(registros(ids.ana), { tipo: 'peso', medidoEn: hace(60), valor: 68.4567 });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.valor, 68.46);
    assert.equal(r.cuerpo.unidad, 'kg');
    assert.deepEqual(r.cuerpo.evaluacion, { nivel: null, critico: false, objetivo: null });
  });

  it('valida el valor posible, el detalle por tipo, los pasos y las fechas', async () => {
    const casos: Array<[Record<string, unknown>, string]> = [
      [{ tipo: 'glucemia', medidoEn: hace(5), valor: 5.5 }, 'valor'], // ¿mmol/L? En mg/dL no es posible.
      [{ tipo: 'presion_arterial', medidoEn: hace(5), valor: 120 }, 'valorSecundario'],
      [{ tipo: 'presion_arterial', medidoEn: hace(5), valor: 80, valorSecundario: 120 }, 'valor'],
      [{ tipo: 'glucemia', medidoEn: hace(5), valor: 100, detalle: { momento: 'merienda' } }, 'detalle.momento'],
      [{ tipo: 'peso', medidoEn: hace(5), valor: 70, detalle: { balanza: 'x' } }, 'detalle'],
      [{ tipo: 'pasos', medidoEn: hace(60), valor: 3000 }, 'medidoHasta'],
      [{ tipo: 'pasos', medidoEn: hace(60 * 30), medidoHasta: hace(0), valor: 3000 }, 'medidoHasta'],
      [{ tipo: 'peso', medidoEn: new Date(Date.now() + 2 * DIA).toISOString(), valor: 70 }, 'medidoEn'],
      [{ tipo: 'peso', medidoEn: '1999-12-31T23:00:00Z', valor: 70 }, 'medidoEn'],
      [{ tipo: 'peso', medidoEn: hace(5), valor: 70, zonaHoraria: 'Marte/Olympus' }, 'zonaHoraria'],
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await ana.post(registros(ids.ana), cuerpo);
      assert.equal(r.estado, 422, JSON.stringify(cuerpo));
      assert.equal(r.cuerpo.codigo, 'datos_invalidos');
      assert.ok(
        r.cuerpo.errores.some((e: { campo: string }) => e.campo === campo),
        `${JSON.stringify(cuerpo)} → ${JSON.stringify(r.cuerpo.errores)}`,
      );
    }
  });

  it('modifica con control de versión, valida el cambio y guarda el historial', async () => {
    const ruta = `${registros(ids.ana)}/${ids.glucemia}`;
    const cambio = await ana.patch(ruta, { version: 1, valor: 150, nota: 'Corregido: era 150' });
    assert.equal(cambio.estado, 200, JSON.stringify(cambio.cuerpo));
    assert.equal(cambio.cuerpo.version, 2);
    assert.equal(cambio.cuerpo.evaluacion.nivel, 'en_rango');

    const viejo = await ana.patch(ruta, { version: 1, valor: 155 });
    assert.equal(viejo.estado, 409);
    assert.equal(viejo.cuerpo.codigo, 'conflicto_de_version');
    assert.equal(viejo.cuerpo.versionActual, 2);

    assert.equal((await ana.patch(ruta, { valor: 5000 })).cuerpo.codigo, 'valor_fuera_de_rango');
    assert.equal((await ana.patch(ruta, { detalle: { momento: 'merienda' } })).cuerpo.codigo, 'detalle_invalido');

    const historial = await ana.get(`${ruta}/historial`);
    assert.equal(historial.estado, 200);
    assert.deepEqual(
      historial.cuerpo.map((h: any) => [h.version, h.operacion, Number(h.datos.valor), h.actor?.nombre]),
      [
        [2, 'modificacion', 150, 'Ana'],
        [1, 'alta', 170, 'Ana'],
      ],
    );
  });

  it('una glucemia crítica publica el aviso en el outbox una sola vez', async () => {
    const r = await ana.post(registros(ids.ana), { tipo: 'glucemia', medidoEn: hace(10), valor: 48 });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.evaluacion.nivel, 'muy_bajo');
    assert.equal(r.cuerpo.evaluacion.critico, true);
    ids.critica = r.cuerpo.id;

    // Cambiar la nota no repite el aviso.
    assert.equal((await ana.patch(`${registros(ids.ana)}/${ids.critica}`, { nota: 'Con jugo se me pasó' })).estado, 200);
    const eventos = await eventosCriticos(ids.critica);
    assert.equal(eventos.length, 1);
    assert.deepEqual(
      [eventos[0].payload.tipo, eventos[0].payload.nivel, eventos[0].payload.origen],
      ['glucemia', 'muy_bajo', 'manual'],
    );

    // Una medición crítica vieja (más de 24 horas) no avisa: ya no hay nada que hacer en el momento.
    const vieja = await ana.post(registros(ids.ana), { tipo: 'glucemia', medidoEn: hace(3 * 24 * 60), valor: 300 });
    assert.equal(vieja.cuerpo.evaluacion.nivel, 'muy_alto');
    assert.equal((await eventosCriticos(vieja.cuerpo.id)).length, 0);
  });

  it('la baja es lógica, queda en el historial y publica el cambio', async () => {
    const ruta = `${registros(ids.ana)}/${ids.glucemia}`;
    assert.equal((await ana.delete(ruta)).estado, 204);
    assert.equal((await ana.get(ruta)).estado, 404);
    assert.equal((await ana.delete(ruta)).cuerpo.codigo, 'registro_no_encontrado');
    assert.ok(!(await listar(ana, ids.ana)).some((x) => x.id === ids.glucemia));

    const historial = await ana.get(`${ruta}/historial`);
    assert.deepEqual(
      historial.cuerpo.map((h: any) => [h.version, h.datos.motivoBaja]),
      [
        [3, 'usuario'],
        [2, null],
        [1, null],
      ],
    );
    const cambios = await entorno.sql(
      `select payload->>'operacion' as operacion, (payload->>'eliminado')::boolean as eliminado
         from nucleo.outbox_eventos
        where tipo = 'clinica.registro_biometrico.cambiado' and payload->>'registro_id' = $1
        order by (payload->>'version')::int`,
      [ids.glucemia],
    );
    assert.deepEqual(
      cambios.map((c) => [c.operacion, c.eliminado]),
      [
        ['insert', false],
        ['update', false],
        ['update', true],
      ],
    );
  });

  it('pagina con cursor y filtra por tipo', async () => {
    for (const [i, kg] of [68.1, 68.0, 67.9, 67.8, 67.7].entries()) {
      assert.equal((await ana.post(registros(ids.ana), { tipo: 'peso', medidoEn: hace(24 * 60 * (i + 1)), valor: kg })).estado, 201);
    }
    const completos = (await listar(ana, ids.ana)).map((x) => x.id);
    const pesos = await listar(ana, ids.ana, '&tipo=peso');
    assert.equal(pesos.length, 6);
    assert.ok(pesos.every((x) => x.tipo === 'peso'));

    const paginados: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const r = await ana.get(`${registros(ids.ana)}${ventana(`&limite=2${cursor ? `&cursor=${cursor}` : ''}`)}`);
      assert.equal(r.estado, 200);
      assert.ok(r.cuerpo.registros.length <= 2);
      paginados.push(...r.cuerpo.registros.map((x: any) => x.id));
      cursor = r.cuerpo.siguiente;
      paginas++;
    } while (cursor && paginas < 50);
    assert.deepEqual(paginados, completos);
    assert.ok(paginas >= 3);

    const medidos = (await listar(ana, ids.ana)).map((x) => Date.parse(x.medidoEn));
    assert.deepEqual(
      medidos,
      [...medidos].sort((a, b) => b - a),
      'de la más nueva a la más vieja',
    );
    assert.equal((await ana.get(`${registros(ids.ana)}${ventana('&cursor=abc')}`)).cuerpo.codigo, 'cursor_invalido');
    const largo = await ana.get(`${registros(ids.ana)}?desde=${hace(40 * 24 * 60)}&hasta=${hace(0)}`);
    assert.equal(largo.estado, 422);
  });
});

describe('Apple Salud (HealthKit)', () => {
  const ayer = () => menosDias(fechaLocal(new Date()), 1);
  const pasos = (total: number) => ({
    uuid: `dia:${ayer()}`,
    tipo: 'HKQuantityTypeIdentifierStepCount',
    inicio: `${ayer()}T00:00:00-03:00`,
    fin: `${fechaLocal(new Date())}T00:00:00-03:00`,
    valor: total,
    unidad: 'count',
  });
  const glucemia1 = (valor: number) =>
    hk('hk-g1', 'BloodGlucose', hace(120), { valor, unidad: 'mg/dL', momentoComida: 'preprandial', zonaHoraria: 'America/Santiago' });
  const lote = () => [
    glucemia1(98),
    hk('hk-g2', 'BloodGlucose', hace(90), { valor: 5.5, unidad: 'mmol/L' }),
    hk('hk-p1', 'BodyMass', hace(2 * 24 * 60), { valor: 72500, unidad: 'g', dispositivo: { nombre: 'Balanza', fabricante: 'Demo' } }),
    hk('hk-f1', 'BodyFatPercentage', hace(2 * 24 * 60), { valor: 0.253, unidad: '%' }),
    {
      uuid: 'hk-pa1',
      tipo: 'HKCorrelationTypeIdentifierBloodPressure',
      inicio: hace(30),
      sistolica: 185,
      diastolica: 95,
      unidad: 'mmHg',
    },
    pasos(8000),
    hk('hk-fc', 'HeartRate', hace(5), { valor: 80, unidad: 'count/min' }),
    hk('hk-propia', 'BloodGlucose', hace(15), { valor: 101, unidad: 'mg/dL', app: { id: APP_PROPIA } }),
    hk('hk-unidad', 'BloodGlucose', hace(14), { valor: 101, unidad: 'mg' }),
    hk('hk-futura', 'BodyMass', new Date(Date.now() + 3 * DIA).toISOString(), { valor: 72, unidad: 'kg' }),
  ];

  it('guarda las muestras con conversión de unidades y descarta lo que no corresponde', async () => {
    const r = await fede.post(sincronizaciones(ids.fede), { plataforma: 'healthkit', zonaHoraria: ZONA, muestras: lote() });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.recibidas, 10);
    assert.equal(r.cuerpo.nuevas, 6);
    assert.equal(r.cuerpo.duplicadas, 0);
    assert.deepEqual(r.cuerpo.descartadas.porMotivo, { tipo_no_soportado: 1, app_propia: 1, unidad_invalida: 1, fecha_futura: 1 });
    assert.deepEqual(
      r.cuerpo.descartadas.detalle.map((d: any) => d.id),
      ['hk-fc', 'hk-propia', 'hk-unidad', 'hk-futura'],
    );

    // La presión de 185/95 es crítica y reciente: la app puede avisar en el momento, y queda el evento.
    assert.equal(r.cuerpo.criticas.length, 1);
    assert.deepEqual([r.cuerpo.criticas[0].tipo, r.cuerpo.criticas[0].nivel], ['presion_arterial', 'muy_alto']);
    const [evento] = await eventosCriticos(r.cuerpo.criticas[0].registroId);
    assert.equal(evento.payload.origen, 'healthkit');

    const todos = await listar(fede, ids.fede, '&origen=healthkit');
    const por = (tipo: string) => todos.filter((x) => x.tipo === tipo);
    assert.deepEqual(
      por('glucemia').map((x) => [x.valor, x.detalle]),
      [
        [99, {}], // 5,5 mmol/L × 18,0156
        [98, { momento: 'antes_comida' }],
      ],
    );
    assert.equal(por('glucemia').find((x) => x.valor === 98).zonaHoraria, 'America/Santiago');
    assert.equal(por('peso')[0].valor, 72.5);
    assert.deepEqual(por('peso')[0].fuente.dispositivo, { nombre: 'Balanza', fabricante: 'Demo' });
    assert.equal(por('grasa_corporal')[0].valor, 25.3);
    assert.deepEqual([por('presion_arterial')[0].valor, por('presion_arterial')[0].valorSecundario], [185, 95]);
    assert.equal(por('pasos')[0].valor, 8000);
    assert.equal(por('pasos')[0].fuente.app, undefined);
  });

  it('reenviar el mismo lote no duplica ni repite avisos', async () => {
    const r = await fede.post(sincronizaciones(ids.fede), { plataforma: 'healthkit', muestras: lote() });
    assert.equal(r.estado, 200);
    assert.deepEqual([r.cuerpo.nuevas, r.cuerpo.actualizadas, r.cuerpo.sinCambios], [0, 0, 6]);
    assert.deepEqual(r.cuerpo.criticas, []);
    assert.equal((await listar(fede, ids.fede, '&origen=healthkit')).length, 6);
  });

  it('actualiza lo que cambió y da de baja lo que se borró en el teléfono', async () => {
    const r = await fede.post(sincronizaciones(ids.fede), {
      plataforma: 'healthkit',
      muestras: [glucemia1(101), pasos(9000), hk('hk-g3', 'BloodGlucose', hace(5), { valor: 120, unidad: 'mg/dL' })],
      // hk-g3 llega y se borra en el mismo lote: vale el borrado.
      eliminadas: ['hk-g2', 'hk-g3', 'hk-inexistente'],
    });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual([r.cuerpo.recibidas, r.cuerpo.nuevas, r.cuerpo.actualizadas, r.cuerpo.eliminadas], [3, 0, 2, 1]);

    const glucemias = await listar(fede, ids.fede, '&tipo=glucemia');
    assert.deepEqual(
      glucemias.map((x) => x.valor),
      [101],
    );
    const filas = await entorno.sql(
      `select r.origen_id, r.motivo_baja
         from clinica.registros_biometricos r
         join identidad.usuarios u on u.paciente_id = r.paciente_id
        where u.id = $1 and r.origen_id in ('hk-g2', 'hk-g3')`,
      [ids.fede],
    );
    assert.deepEqual(
      filas.map((f) => [f.origen_id, f.motivo_baja]),
      [['hk-g2', 'origen']],
    );
  });

  it('si cambia la fecha de una muestra, se reemplaza el registro', async () => {
    const antes = (await listar(fede, ids.fede, '&tipo=grasa_corporal'))[0];
    const r = await fede.post(sincronizaciones(ids.fede), {
      plataforma: 'healthkit',
      muestras: [hk('hk-f1', 'BodyFatPercentage', hace(2 * 24 * 60 - 3), { valor: 0.253, unidad: '%' })],
    });
    assert.deepEqual([r.cuerpo.nuevas, r.cuerpo.actualizadas], [0, 1]);
    const despues = await listar(fede, ids.fede, '&tipo=grasa_corporal');
    assert.equal(despues.length, 1);
    assert.notEqual(despues[0].id, antes.id);
    assert.equal(Date.parse(despues[0].medidoEn) - Date.parse(antes.medidoEn), 3 * MINUTO);
  });

  it('una medición sincronizada solo admite nota y reserva; si la persona la borra, no vuelve', async () => {
    const [glucemia] = await listar(fede, ids.fede, '&tipo=glucemia');
    const ruta = `${registros(ids.fede)}/${glucemia.id}`;
    const valor = await fede.patch(ruta, { valor: 110 });
    assert.equal(valor.estado, 409);
    assert.equal(valor.cuerpo.codigo, 'registro_sincronizado');
    const nota = await fede.patch(ruta, { nota: 'Medida en ayunas', esReservado: true });
    assert.equal(nota.estado, 200);
    assert.deepEqual([nota.cuerpo.nota, nota.cuerpo.esReservado, nota.cuerpo.valor], ['Medida en ayunas', true, 101]);

    const [pesoHk] = await listar(fede, ids.fede, '&tipo=peso');
    assert.equal((await fede.delete(`${registros(ids.fede)}/${pesoHk.id}`)).estado, 204);
    const r = await fede.post(sincronizaciones(ids.fede), { plataforma: 'healthkit', muestras: lote().slice(2, 3) });
    assert.deepEqual([r.cuerpo.nuevas, r.cuerpo.omitidas], [0, 1]);
    assert.equal((await listar(fede, ids.fede, '&tipo=peso')).length, 0);
  });

  it('valida el lote', async () => {
    const vacio = await fede.post(sincronizaciones(ids.fede), { plataforma: 'healthkit', muestras: [] });
    assert.equal(vacio.estado, 422);
    const otra = await fede.post(sincronizaciones(ids.fede), { plataforma: 'google_fit', muestras: [hk('x', 'BodyMass', hace(1))] });
    assert.equal(otra.estado, 422);
    const campoDeOtraPlataforma = await fede.post(sincronizaciones(ids.fede), {
      plataforma: 'healthkit',
      muestras: [{ ...hk('x', 'BodyMass', hace(1), { valor: 70, unidad: 'kg' }), metodoRegistro: 1 }],
    });
    assert.equal(campoDeOtraPlataforma.estado, 422);
    const muchas = Array.from({ length: 501 }, (_, i) => hk(`m${i}`, 'BodyMass', hace(i), { valor: 70, unidad: 'kg' }));
    assert.equal((await fede.post(sincronizaciones(ids.fede), { plataforma: 'healthkit', muestras: muchas })).estado, 422);
  });

  it('resume los pasos por total diario', async () => {
    const r = await fede.get(`${registros(ids.fede)}/resumen?tipo=pasos`);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.dias, 14);
    assert.equal(r.cuerpo.hasta, fechaLocal(new Date()));
    assert.deepEqual(r.cuerpo.porDia, [{ fecha: ayer(), mediciones: 1, total: 9000 }]);
    assert.equal(r.cuerpo.estadisticas.promedio, 9000);
    assert.equal(r.cuerpo.distribucion, null);
  });
});

describe('Health Connect', () => {
  const instanteManual = instanteHace(46);
  const hcGlucemia = (valor: number, modificadoEn: string) => ({
    id: 'hc-g1',
    tipo: 'BloodGlucoseRecord',
    inicio: new Date(instanteManual.getTime() + 30_000).toISOString(),
    valor,
    unidad: 'mg/dL',
    metodoRegistro: 2,
    fuenteMuestra: 2,
    relacionComida: 4,
    tipoComida: 2,
    modificadoEn,
    app: { id: 'com.otro.medidor' },
  });

  it('reconoce la misma medición cargada a mano y no la cuenta dos veces', async () => {
    const manual = await fede.post(registros(ids.fede), { tipo: 'glucemia', medidoEn: instanteManual.toISOString(), valor: 140 });
    assert.equal(manual.estado, 201);
    ids.manualFede = manual.cuerpo.id;

    const r = await fede.post(sincronizaciones(ids.fede), {
      plataforma: 'health_connect',
      muestras: [
        hcGlucemia(140, hace(40)),
        { id: 'hc-pa1', tipo: 'BloodPressureRecord', inicio: hace(35), sistolica: 121, diastolica: 79, unidad: 'mmHg', posicionCuerpo: 2 },
        { id: 'hc-o2', tipo: 'OxygenSaturationRecord', inicio: hace(34), valor: 97, unidad: '%' },
        { id: 'hc-fc', tipo: 'HeartRateRecord', inicio: hace(33), valor: 80, unidad: 'count/min' },
      ],
    });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual([r.cuerpo.nuevas, r.cuerpo.duplicadas, r.cuerpo.descartadas.total], [3, 1, 1]);
    assert.deepEqual(r.cuerpo.descartadas.porMotivo, { tipo_no_soportado: 1 });

    const visibles = await listar(fede, ids.fede, '&tipo=glucemia&origen=health_connect');
    assert.equal(visibles.length, 0, 'el duplicado no aparece por defecto');
    const [duplicado] = await listar(fede, ids.fede, '&tipo=glucemia&origen=health_connect&incluirDuplicados=true');
    assert.equal(duplicado.duplicadoDe, ids.manualFede);
    assert.deepEqual(duplicado.detalle, { muestra: 'capilar', momento: 'despues_comida', comida: 'almuerzo' });
    assert.equal(duplicado.fuente.app, 'com.otro.medidor');

    const [presion] = await listar(fede, ids.fede, '&tipo=presion_arterial&origen=health_connect');
    assert.deepEqual([presion.valor, presion.valorSecundario, presion.detalle.posicion], [121, 79, 'sentado']);
  });

  it('ignora una versión anterior y aplica una más nueva (lastModifiedTime)', async () => {
    const vieja = await fede.post(sincronizaciones(ids.fede), { plataforma: 'health_connect', muestras: [hcGlucemia(150, hace(50))] });
    assert.deepEqual([vieja.cuerpo.sinCambios, vieja.cuerpo.actualizadas], [1, 0]);
    const nueva = await fede.post(sincronizaciones(ids.fede), { plataforma: 'health_connect', muestras: [hcGlucemia(141, hace(1))] });
    assert.deepEqual([nueva.cuerpo.sinCambios, nueva.cuerpo.actualizadas], [0, 1]);
  });

  it('si se borra la principal, el duplicado pasa a contar', async () => {
    assert.equal((await fede.delete(`${registros(ids.fede)}/${ids.manualFede}`)).estado, 204);
    const [promovida] = await listar(fede, ids.fede, '&tipo=glucemia&origen=health_connect');
    assert.equal(promovida.duplicadoDe, null);
    assert.equal(promovida.valor, 141);

    const r = await fede.post(sincronizaciones(ids.fede), { plataforma: 'health_connect', eliminadas: ['hc-o2'] });
    assert.equal(r.cuerpo.eliminadas, 1);
    assert.equal((await listar(fede, ids.fede, '&tipo=saturacion_oxigeno')).length, 0);
  });
});

describe('resumen y GMI', () => {
  it('con 14 días de monitor continuo informa el GMI y el tiempo en rango', async () => {
    // Una lectura por día a partir de hace una hora, alternando 140 y 160 mg/dL (promedio 150).
    const muestras = Array.from({ length: 14 }, (_, k) =>
      hk(`cgm-${k}`, 'BloodGlucose', hace(60 + k * 24 * 60), { valor: k % 2 ? 160 : 140, unidad: 'mg/dL', muestra: 'intersticial' }),
    );
    const s = await gabi.post(sincronizaciones(ids.gabi), { plataforma: 'healthkit', muestras });
    assert.equal(s.cuerpo.nuevas, 14);

    const hasta = fechaLocal(instanteHace(60));
    const r = await gabi.get(`${registros(ids.gabi)}/resumen?tipo=glucemia&desde=${menosDias(hasta, 13)}&hasta=${hasta}`);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual([r.cuerpo.dias, r.cuerpo.mediciones, r.cuerpo.diasConDatos], [14, 14, 14]);
    assert.deepEqual(r.cuerpo.estadisticas, { minimo: 140, maximo: 160, promedio: 150, desvio: 10.4, coeficienteVariacion: 6.9 });
    // GMI = 3,31 + 0,02392 × 150 = 6,898 → 6,9 %.
    assert.deepEqual(r.cuerpo.gmi, { valor: 6.9, promedio: 150, diasConDatos: 14 });
    assert.equal(r.cuerpo.distribucion.en_rango, 100);
    assert.equal(r.cuerpo.objetivo.fuente, 'referencia');
    assert.equal(r.cuerpo.porDia.length, 14);

    // Con menos de 14 días no hay GMI.
    const corto = await gabi.get(`${registros(ids.gabi)}/resumen?tipo=glucemia&desde=${menosDias(hasta, 12)}&hasta=${hasta}`);
    assert.equal(corto.cuerpo.gmi, null);
    const largo = await gabi.get(`${registros(ids.gabi)}/resumen?tipo=glucemia&desde=${menosDias(hasta, 90)}&hasta=${hasta}`);
    assert.equal(largo.estado, 422);
  });
});

describe('equipos Bluetooth', () => {
  it('vincula un glucómetro y devuelve el comando para pedir todos los registros', async () => {
    const r = await eva.post(dispositivos(ids.eva), {
      servicio: 'glucosa',
      nombre: 'Glucómetro',
      identificadorLocal: 'AA:BB:CC:DD:EE:01',
      fabricante: 'Demo',
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    ids.glucometro = r.cuerpo.id;
    assert.equal(r.cuerpo.ultimaSecuencia, null);
    assert.equal(r.cuerpo.comandoRacp, base64(0x01, 0x01)); // Report stored records: all records

    const repetido = await eva.post(dispositivos(ids.eva), { servicio: 'glucosa', nombre: 'Otro', identificadorLocal: 'AA:BB:CC:DD:EE:01' });
    assert.equal(repetido.estado, 409);
    assert.equal(repetido.cuerpo.codigo, 'dispositivo_ya_vinculado');
  });

  it('decodifica las mediciones, une el contexto, avisa la crítica y pide desde la siguiente secuencia', async () => {
    const t1 = instanteHace(30);
    const t2 = instanteHace(10);
    const lecturas = {
      zonaHoraria: ZONA,
      lecturas: [
        { caracteristica: '2A18', datos: glucosa(7, t1, 110, true), recibidaEn: hace(0) },
        { caracteristica: '2A34', datos: contexto(7), recibidaEn: hace(0) },
        { caracteristica: '2A18', datos: glucosa(8, t2, 45), recibidaEn: hace(0) },
      ],
    };
    const r = await eva.post(`${dispositivos(ids.eva)}/${ids.glucometro}/lecturas`, lecturas);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual([r.cuerpo.recibidas, r.cuerpo.nuevas, r.cuerpo.ultimaSecuencia], [3, 2, 8]);
    assert.deepEqual(r.cuerpo.descartadas, []);
    assert.equal(r.cuerpo.comandoRacp, base64(0x01, 0x03, 0x01, 9, 0)); // registros con secuencia >= 9
    assert.deepEqual(
      r.cuerpo.criticas.map((c: any) => [c.tipo, c.nivel]),
      [['glucemia', 'muy_bajo']],
    );
    assert.equal((await eventosCriticos(r.cuerpo.criticas[0].registroId))[0].payload.origen, 'bluetooth');

    const medidas = await listar(eva, ids.eva, '&origen=bluetooth&tipo=glucemia');
    assert.deepEqual(
      medidas.map((x) => [x.valor, x.medidoEn, x.dispositivoId]),
      [
        [45, t2.toISOString(), ids.glucometro],
        [110, t1.toISOString(), ids.glucometro],
      ],
    );
    assert.deepEqual(medidas[1].detalle, {
      secuencia: 7,
      muestra: 'capilar',
      lugar: 'dedo',
      momento: 'antes_comida',
      comida: 'desayuno',
      carbohidratosG: 45,
    });

    // Reenviar las mismas lecturas no duplica.
    const otra = await eva.post(`${dispositivos(ids.eva)}/${ids.glucometro}/lecturas`, lecturas);
    assert.deepEqual([otra.cuerpo.nuevas, otra.cuerpo.sinCambios, otra.cuerpo.criticas.length], [0, 2, 0]);

    const [equipo] = (await eva.get(dispositivos(ids.eva))).cuerpo;
    assert.equal(equipo.ultimaSecuencia, 8);
    assert.ok(equipo.ultimaLecturaEn);
  });

  it('reiniciar la secuencia vuelve a pedir todos los registros', async () => {
    const r = await eva.patch(`${dispositivos(ids.eva)}/${ids.glucometro}`, { reiniciarSecuencia: true, firmware: '2.1' });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual([r.cuerpo.ultimaSecuencia, r.cuerpo.firmware, r.cuerpo.comandoRacp], [null, '2.1', base64(0x01, 0x01)]);
  });

  it('balanza multiusuario: toma solo las pesadas de la persona, con su IMC', async () => {
    const balanza = await eva.post(dispositivos(ids.eva), { servicio: 'balanza', nombre: 'Balanza del baño', usuarioEquipo: 1 });
    assert.equal(balanza.estado, 201);
    assert.equal(balanza.cuerpo.comandoRacp, null);
    const t = instanteHace(5);
    const r = await eva.post(`${dispositivos(ids.eva)}/${balanza.cuerpo.id}/lecturas`, {
      lecturas: [
        { caracteristica: '2A9D', datos: peso(t, 1, 72.5), recibidaEn: hace(0) },
        { caracteristica: '2A9D', datos: peso(t, 2, 90), recibidaEn: hace(0) },
        { caracteristica: '2A18', datos: glucosa(1, t, 100), recibidaEn: hace(0) },
      ],
    });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.nuevas, 2);
    assert.deepEqual(r.cuerpo.descartadas, [
      { indice: 1, motivo: 'otro_usuario' },
      { indice: 2, motivo: 'caracteristica_no_corresponde' },
    ]);
    assert.deepEqual([r.cuerpo.ultimaSecuencia, r.cuerpo.comandoRacp], [null, null]);

    const medidas = await listar(eva, ids.eva, '&origen=bluetooth');
    const pesada = medidas.find((x) => x.tipo === 'peso');
    assert.deepEqual([pesada.valor, pesada.detalle, pesada.medidoEn], [72.5, { alturaM: 1.75 }, t.toISOString()]);
    assert.equal(medidas.find((x) => x.tipo === 'imc').valor, 23.7);

    const datosMalos = await eva.post(`${dispositivos(ids.eva)}/${balanza.cuerpo.id}/lecturas`, {
      lecturas: [{ caracteristica: '2A9D', datos: 'no es base64!', recibidaEn: hace(0) }],
    });
    assert.equal(datosMalos.estado, 422);
  });

  it('desvincular deja las mediciones y libera el identificador', async () => {
    const ruta = `${dispositivos(ids.eva)}/${ids.glucometro}`;
    assert.equal((await eva.delete(ruta)).estado, 204);
    const tarde = await eva.post(`${ruta}/lecturas`, { lecturas: [{ caracteristica: '2A18', datos: glucosa(9, instanteHace(1), 100), recibidaEn: hace(0) }] });
    assert.equal(tarde.estado, 404);
    assert.equal(tarde.cuerpo.codigo, 'dispositivo_no_encontrado');
    assert.equal((await listar(eva, ids.eva, '&origen=bluetooth&tipo=glucemia')).length, 2);
    const otraVez = await eva.post(dispositivos(ids.eva), { servicio: 'glucosa', nombre: 'Glucómetro', identificadorLocal: 'AA:BB:CC:DD:EE:01' });
    assert.equal(otraVez.estado, 201);
    assert.deepEqual(
      (await eva.get(dispositivos(ids.eva))).cuerpo.map((d: any) => d.servicio),
      ['balanza', 'glucosa'],
    );
  });
});

describe('permisos', () => {
  it('con permiso de lectura se ve la historia pero no se escribe ni se ve el historial', async () => {
    const propios = (await listar(ana, ids.ana)).map((x) => x.id);
    const deBeto = (await listar(beto, ids.ana)).map((x) => x.id);
    assert.deepEqual(deBeto, propios);

    const alta = await beto.post(registros(ids.ana), { tipo: 'peso', medidoEn: hace(1), valor: 70 });
    assert.deepEqual([alta.estado, alta.cuerpo.codigo], [403, 'sin_permiso_de_escritura']);
    const sync = await beto.post(sincronizaciones(ids.ana), { plataforma: 'healthkit', muestras: [hk('b', 'BodyMass', hace(1), { valor: 70, unidad: 'kg' })] });
    assert.deepEqual([sync.estado, sync.cuerpo.codigo], [403, 'sin_permiso_de_escritura']);
    const equipo = await beto.post(dispositivos(ids.ana), { servicio: 'termometro', nombre: 'Termómetro' });
    assert.equal(equipo.estado, 403);
    assert.equal((await beto.get(dispositivos(ids.ana))).estado, 200);
    const historial = await beto.get(`${registros(ids.ana)}/${ids.critica}/historial`);
    assert.deepEqual([historial.estado, historial.cuerpo.codigo], [403, 'requiere_control_pleno']);
  });

  it('lo reservado no lo ve quien no tiene acceso a datos reservados', async () => {
    const r = await ana.post(registros(ids.ana), { tipo: 'temperatura', medidoEn: hace(3), valor: 38.2, esReservado: true });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.evaluacion.nivel, 'alto');
    assert.ok(!(await listar(beto, ids.ana)).some((x) => x.id === r.cuerpo.id));
    assert.equal((await beto.get(`${registros(ids.ana)}/${r.cuerpo.id}`)).estado, 404);
  });

  it('sin relación con la persona la historia no existe', async () => {
    const r = await dani.get(`${registros(ids.ana)}${ventana()}`);
    assert.deepEqual([r.estado, r.cuerpo.codigo], [404, 'historia_no_encontrada']);
    assert.equal((await dani.post(sincronizaciones(ids.ana), { plataforma: 'healthkit', eliminadas: ['x'] })).estado, 404);
    assert.equal((await dani.get(dispositivos(ids.ana))).estado, 404);
  });
});

describe('base de datos', () => {
  it('los umbrales críticos de la base y de la API son los mismos', async () => {
    const casos: Array<[string, number, number | null]> = [
      ['glucemia', 53, null],
      ['glucemia', 54, null],
      ['glucemia', 250, null],
      ['glucemia', 251, null],
      ['presion_arterial', 179, 119],
      ['presion_arterial', 180, 90],
      ['presion_arterial', 150, 120],
      ['saturacion_oxigeno', 89, null],
      ['saturacion_oxigeno', 90, null],
      ['temperatura', 34.9, null],
      ['temperatura', 35, null],
      ['temperatura', 39.9, null],
      ['temperatura', 40, null],
      ['frecuencia_cardiaca_reposo', 39, null],
      ['frecuencia_cardiaca_reposo', 40, null],
      ['frecuencia_cardiaca_reposo', 120, null],
      ['frecuencia_cardiaca_reposo', 121, null],
      ['frecuencia_cardiaca', 200, null],
      ['peso', 300, null],
    ];
    for (const [tipo, valor, secundario] of casos) {
      const [fila] = await entorno.sql(
        'select clinica.nivel_critico_biometrico($1::clinica.tipo_biometrico, $2::numeric, $3::numeric) as nivel',
        [tipo, valor, secundario],
      );
      assert.equal(fila.nivel, nivelCritico(tipo as never, valor, secundario), `${tipo} ${valor}/${secundario}`);
    }
  });

  it('la tarea de particiones es idempotente y deja al menos tres meses por delante', async () => {
    const tarea = entorno.obtener<ParticionesBiometriaService>(ParticionesBiometriaService);
    const creadas = await tarea.ejecutar();
    assert.equal(typeof creadas, 'number');
    assert.equal(await tarea.ejecutar(), 0);
    const [{ hasta }] = await entorno.sql(`
      select max(substring(pg_get_expr(c.relpartbound, c.oid) from 'TO \\(''([0-9-]+)'))::date::text as hasta
        from pg_inherits i join pg_class c on c.oid = i.inhrelid
       where i.inhparent = 'clinica.registros_biometricos'::regclass`);
    const [{ minimo }] = await entorno.sql(`select (current_date + 92)::text as minimo`);
    assert.ok(hasta > minimo, `${hasta} > ${minimo}`);
  });
});
