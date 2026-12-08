/**
 * E2E del Módulo C: buscador del vademécum, tratamientos con validación de
 * interacciones (confirmación de alertas graves, aviso anónimo de medicación
 * reservada), aporte al motor de reglas, agenda, tomas idempotentes,
 * adherencia, tomas a demanda, finalización y aviso de tomas sin registrar.
 *
 * Usa el catálogo de referencia (semilla 002) y los productos de
 * demostración (semilla de desarrollo 910).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';

const ZONA = 'America/Argentina/Buenos_Aires';
const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;

let entorno: Entorno;
let ana: Cliente, beto: Cliente, dani: Cliente, publico: Cliente;
const ids: Record<string, string> = {};
/** Productos de demostración por GTIN. */
const producto: Record<string, string> = {};

const historia = (usuarioId: string) => `/v1/historias/${usuarioId}`;
const fechaEn = (instante: number) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(instante);
const ventana = (desde: number, hasta: number) =>
  `desde=${new Date(desde).toISOString()}&hasta=${new Date(hasta).toISOString()}`;

async function registrar(cliente: Cliente, nombre: string, incluirIa = false) {
  const consentimientos = await consentimientosVigentes(publico, incluirIa);
  const r = await cliente.post('/v1/registro', { nombre, apellido: 'Prueba', fechaNacimiento: '1980-03-10', consentimientos });
  assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
  return (await cliente.get('/v1/cuentas/yo')).cuerpo.id as string;
}

before(async () => {
  entorno = await crearEntorno();
  publico = entorno.cliente();
  ana = entorno.cliente({ sub: 'idp|ana', email: 'ana@ejemplo.test' });
  beto = entorno.cliente({ sub: 'idp|beto', email: 'beto@ejemplo.test' });
  dani = entorno.cliente({ sub: 'idp|dani', email: 'dani@ejemplo.test' });

  // Ana: titular (plan familia) con consentimiento para IA; Cami: su hija dependiente.
  ids.ana = await registrar(ana, 'Ana', true);
  ids.familia = (await ana.post('/v1/familias', { nombre: 'Familia de Ana', plan: 'familia' })).cuerpo.id;
  const cami = await ana.post(`/v1/familias/${ids.familia}/dependientes`, {
    nombre: 'Cami',
    apellido: 'Prueba',
    fechaNacimiento: '2016-07-20',
    parentesco: 'hijo_a',
    consentimientos: await consentimientosVigentes(publico),
  });
  ids.cami = cami.cuerpo.usuarioId;

  // Beto: lectura y escritura sobre la historia de Ana, sin datos reservados. Dani: sin relación.
  ids.beto = await registrar(beto, 'Beto');
  assert.equal((await ana.post('/v1/permisos', { emailBeneficiario: 'beto@ejemplo.test', alcance: 'lectura_escritura' })).estado, 201);
  ids.dani = await registrar(dani, 'Dani');
});

after(() => entorno?.cerrar());

describe('vademécum', () => {
  it('requiere sesión', async () => {
    assert.equal((await publico.get('/v1/vademecum/medicamentos?q=ibuprofeno')).estado, 401);
  });

  it('busca por nombre sin acentos, por principio activo y con errores de tipeo; solo comercializados', async () => {
    const r = await ana.get('/v1/vademecum/medicamentos?q=IBUPROFENO');
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    const nombres = r.cuerpo.map((m: any) => m.nombreComercial);
    assert.deepEqual(nombres.slice(0, 2), ['Ibuprofeno Demo 400', 'Ibuprofeno Demo 600']);
    assert.ok(!nombres.includes('Ibuprofeno Demo Retard 800'), 'los discontinuados no salen en la búsqueda por nombre');
    assert.deepEqual(r.cuerpo[0].principios.map((p: any) => [p.codigo, p.cantidad, p.unidad, p.clases]), [['ibuprofeno', 400, 'mg', ['aine']]]);

    const tipeo = await ana.get('/v1/vademecum/medicamentos?q=ibuprofno');
    assert.ok(tipeo.cuerpo.some((m: any) => m.nombreComercial === 'Ibuprofeno Demo 400'));

    const porPrincipio = await ana.get('/v1/vademecum/medicamentos?q=hidroclorotiazida');
    assert.ok(porPrincipio.cuerpo.some((m: any) => m.nombreComercial.startsWith('Losartán + Hidroclorotiazida')));
  });

  it('busca por código de barras (también con ceros adelante e incluso discontinuados) y valida el dígito verificador', async () => {
    for (const [clave, gtin] of Object.entries({
      ibuprofeno400: '2000000000015',
      ibuprofeno600: '2000000000022',
      diclofenacGluten: '2000000000039',
      paracetamolGotas: '2000000000053',
      sertralina: '2000000000213',
    })) {
      const r = await ana.get(`/v1/vademecum/medicamentos?gtin=${gtin}`);
      assert.equal(r.cuerpo.length, 1, gtin);
      producto[clave] = r.cuerpo[0].id;
    }
    const conCeros = await ana.get('/v1/vademecum/medicamentos?gtin=02000000000015');
    assert.equal(conCeros.cuerpo[0].id, producto.ibuprofeno400);
    const discontinuado = await ana.get('/v1/vademecum/medicamentos?gtin=2000000000305');
    assert.equal(discontinuado.cuerpo[0].comercializado, false);

    const invalido = await ana.get('/v1/vademecum/medicamentos?gtin=2000000000016');
    assert.equal(invalido.estado, 422);
    assert.equal((await ana.get('/v1/vademecum/medicamentos?q=ibu&gtin=2000000000015')).estado, 422);
    assert.equal((await ana.get('/v1/vademecum/medicamentos?q=ib')).estado, 422);

    const detalle = await ana.get(`/v1/vademecum/medicamentos/${producto.diclofenacGluten}`);
    assert.deepEqual(detalle.cuerpo.excipientes, ['gluten']);
    assert.equal((await ana.get('/v1/vademecum/medicamentos/00000000-0000-4000-8000-000000000000')).cuerpo.codigo, 'medicamento_no_encontrado');
  });

  it('busca principios activos con sus clases', async () => {
    const r = await ana.get('/v1/vademecum/principios?q=sertra');
    assert.deepEqual(r.cuerpo, [{ codigo: 'sertralina', nombre: 'Sertralina', atc: 'N06AB06', clases: ['isrs'] }]);
  });
});

describe('tratamientos e interacciones', () => {
  it('registra un tratamiento del vademécum con su pauta, dosis y alarmas', async () => {
    const r = await ana.post(`${historia(ids.ana)}/tratamientos`, {
      medicamentoId: producto.ibuprofeno400,
      dosis: { cantidad: 1, unidad: 'comprimido' },
      pauta: { tipo: 'diaria', horarios: ['20:00', '08:00'] },
      // Empezó hace 3 días (la agenda igual se cuenta desde que se registró).
      fechaInicio: fechaEn(Date.now() - 3 * DIA_MS),
      indicaciones: 'Con las comidas',
      alarmas: { repetirCadaMinutos: 5 },
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    const t = r.cuerpo.tratamiento;
    ids.ibuprofeno = t.id;
    assert.deepEqual(r.cuerpo.alertas, []);
    assert.equal(t.nombre, 'Ibuprofeno Demo 400');
    assert.equal(t.medicamento.concentracion, '400 mg');
    assert.deepEqual(t.principios.map((p: any) => p.codigo), ['ibuprofeno']);
    assert.deepEqual(t.dosis, { cantidad: 1, unidad: 'comprimido' });
    assert.deepEqual(t.pauta, { tipo: 'diaria', horarios: ['08:00', '20:00'] });
    assert.equal(t.zonaHoraria, ZONA);
    assert.deepEqual(t.alarmas, { activas: true, repetirCadaMinutos: 5, repeticionesMaximas: 6 });
    assert.equal(t.vigente, true);
    assert.equal(t.esReservado, false);
    assert.equal(t.compartirConIa, true);
    assert.equal(t.version, 1);
  });

  it('una interacción grave hay que confirmarla, y la confirmación queda con el tratamiento', async () => {
    const pedido = {
      principioActivo: 'warfarina',
      dosis: { cantidad: 5, unidad: 'mg' },
      pauta: { tipo: 'diaria', horarios: ['18:00'] },
      prescriptor: 'Dra. Prueba',
    };
    const sinConfirmar = await ana.post(`${historia(ids.ana)}/tratamientos`, pedido);
    assert.equal(sinConfirmar.estado, 409);
    assert.equal(sinConfirmar.cuerpo.codigo, 'interacciones_sin_confirmar');
    const clave = `interaccion:avk_aine:${ids.ibuprofeno}`;
    assert.deepEqual(sinConfirmar.cuerpo.requierenConfirmacion, [clave]);
    const alerta = sinConfirmar.cuerpo.alertas[0];
    assert.equal(alerta.severidad, 'grave');
    assert.deepEqual(alerta.tratamientos, [ids.ibuprofeno]);
    assert.deepEqual(alerta.principios, ['ibuprofeno', 'warfarina']);
    assert.equal(alerta.titulo, 'Ibuprofeno Demo 400 + Warfarina');
    assert.equal(
      (await entorno.sql(`select count(*)::int as n from clinica.tratamientos where nombre_libre is null and principio_activo_id is not null`))[0].n,
      0,
      'no se registró nada',
    );

    const confirmado = await ana.post(`${historia(ids.ana)}/tratamientos`, { ...pedido, confirmarInteracciones: [clave] });
    assert.equal(confirmado.estado, 201, JSON.stringify(confirmado.cuerpo));
    ids.warfarina = confirmado.cuerpo.tratamiento.id;
    assert.equal(confirmado.cuerpo.tratamiento.nombre, 'Warfarina');
    assert.equal(confirmado.cuerpo.tratamiento.principioActivo, 'warfarina');
    assert.equal(confirmado.cuerpo.tratamiento.medicamento, null);
    assert.equal(confirmado.cuerpo.alertas[0].confirmada, true);
    assert.deepEqual(confirmado.cuerpo.tratamiento.interaccionesConfirmadas, [
      { clave, severidad: 'grave', titulo: 'Ibuprofeno Demo 400 + Warfarina' },
    ]);

    const listado = await ana.get(`${historia(ids.ana)}/interacciones`);
    assert.deepEqual(
      listado.cuerpo.alertas.map((a: any) => [a.tipo, a.regla, a.confirmada, [...a.tratamientos].sort()]),
      [['interaccion', 'avk_aine', true, [ids.ibuprofeno, ids.warfarina].sort()]],
    );
  });

  it('un psicofármaco nace reservado y fuera del contexto de la IA; sus interacciones moderadas no bloquean', async () => {
    const r = await ana.post(`${historia(ids.ana)}/tratamientos`, {
      medicamentoId: producto.sertralina,
      dosis: { cantidad: 1, unidad: 'comprimido' },
      pauta: { tipo: 'diaria', horarios: ['09:00'] },
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    ids.sertralina = r.cuerpo.tratamiento.id;
    assert.equal(r.cuerpo.tratamiento.esReservado, true);
    assert.equal(r.cuerpo.tratamiento.compartirConIa, false);
    // Misma severidad: por título ("Ibuprofeno… + Sertralina…", "Warfarina + Sertralina…").
    assert.deepEqual(r.cuerpo.alertas.map((a: any) => [a.regla, a.severidad]), [
      ['isrs_aine', 'moderada'],
      ['avk_isrs', 'moderada'],
    ]);
  });

  it('valida qué se toma, la patología y las fechas', async () => {
    const base = { dosis: { cantidad: 1, unidad: 'comprimido' }, pauta: { tipo: 'diaria', horarios: ['08:00'] } };
    const dos = await ana.post(`${historia(ids.ana)}/tratamientos`, { ...base, principioActivo: 'paracetamol', nombreLibre: 'X' });
    assert.equal(dos.estado, 422);
    const casos: Array<[object, string]> = [
      [{ medicamentoId: '00000000-0000-4000-8000-000000000000' }, 'medicamento_no_encontrado'],
      [{ principioActivo: 'inexistente' }, 'principio_activo_no_encontrado'],
      [{ principioActivo: 'paracetamol', patologia: 'inexistente' }, 'patologia_no_encontrada'],
      [{ principioActivo: 'paracetamol', fechaInicio: '2026-05-10', fechaFin: '2026-05-01' }, 'datos_invalidos'],
    ];
    for (const [datos, codigo] of casos) {
      const r = await ana.post(`${historia(ids.ana)}/tratamientos`, { ...base, ...datos });
      assert.equal(r.estado, 422, JSON.stringify(datos));
      assert.equal(r.cuerpo.codigo, codigo);
    }
    const pauta = await ana.post(`${historia(ids.ana)}/tratamientos`, {
      ...base,
      principioActivo: 'paracetamol',
      pauta: { tipo: 'cada_horas', cada: 5, desde: '08:00' },
    });
    assert.equal(pauta.estado, 422);
  });

  it('quien no ve los reservados recibe un aviso anónimo de interacción con ellos', async () => {
    const vistos = await beto.get(`${historia(ids.ana)}/tratamientos`);
    assert.equal(vistos.estado, 200);
    assert.deepEqual(vistos.cuerpo.map((t: any) => t.nombre).sort(), ['Ibuprofeno Demo 400', 'Warfarina']);

    const verificacion = await beto.post(`${historia(ids.ana)}/interacciones/verificacion`, { principioActivo: 'tramadol' });
    assert.equal(verificacion.estado, 200, JSON.stringify(verificacion.cuerpo));
    assert.deepEqual(verificacion.cuerpo.alertas.map((a: any) => [a.tipo, a.severidad, a.regla, a.tratamientos]), [
      ['interaccion_reservada', 'grave', null, []],
    ]);
    assert.deepEqual(verificacion.cuerpo.requierenConfirmacion, ['interaccion_reservada']);

    // Ana sí ve el tratamiento reservado: la alerta es la concreta.
    const deAna = await ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { principioActivo: 'tramadol' });
    assert.deepEqual(deAna.cuerpo.requierenConfirmacion, [`interaccion:isrs_tramadol:${ids.sertralina}`]);

    const pedido = {
      principioActivo: 'tramadol',
      dosis: { cantidad: 50, unidad: 'mg' },
      pauta: { tipo: 'segun_necesidad', maximo_diario: 4 },
    };
    assert.equal((await beto.post(`${historia(ids.ana)}/tratamientos`, pedido)).estado, 409);
    const registrado = await beto.post(`${historia(ids.ana)}/tratamientos`, { ...pedido, confirmarInteracciones: ['interaccion_reservada'] });
    assert.equal(registrado.estado, 201, JSON.stringify(registrado.cuerpo));
    ids.tramadol = registrado.cuerpo.tratamiento.id;
    assert.deepEqual(registrado.cuerpo.tratamiento.interaccionesConfirmadas.map((c: any) => c.clave), ['interaccion_reservada']);

    // Lo que Beto aceptó fue el aviso anónimo: para Ana la interacción concreta sigue sin confirmar.
    const listado = await ana.get(`${historia(ids.ana)}/interacciones`);
    const concreta = listado.cuerpo.alertas.find((a: any) => a.regla === 'isrs_tramadol');
    assert.equal(concreta.severidad, 'grave');
    assert.equal(concreta.confirmada, false);

    const reservado = await beto.post(`${historia(ids.ana)}/tratamientos`, {
      medicamentoId: producto.sertralina,
      dosis: { cantidad: 1, unidad: 'comprimido' },
      pauta: { tipo: 'diaria', horarios: ['09:00'] },
    });
    assert.equal(reservado.estado, 403);
    assert.equal(reservado.cuerpo.codigo, 'sin_acceso_a_datos_reservados');

    const [registro] = await entorno.sql(
      `select count(*)::int as n from trazabilidad.registro_accesos r
        where r.actor_usuario_id = $1 and r.detalle->>'recurso' = 'interacciones' and r.detalle->>'operacion' = 'verificacion'`,
      [ids.beto],
    );
    assert.equal(registro.n, 1, 'la verificación queda en el registro de accesos');
  });

  it('la medicación vigente suma sus reglas al motor de reglas, con la visibilidad del actor', async () => {
    const r = await ana.get(`${historia(ids.ana)}/reglas`);
    assert.equal(r.estado, 200);
    assert.deepEqual(r.cuerpo.medicamentosActivos.map((m: any) => m.medicamento), ['ibuprofeno', 'sertralina', 'tramadol', 'warfarina']);
    const { restricciones } = r.cuerpo;
    assert.deepEqual(restricciones.nutrientesVigilados, [{ nutriente: 'vitamina_k', patologias: [], medicamentos: ['warfarina'] }]);
    assert.deepEqual(restricciones.ingredientesEvitados, [
      { ingrediente: 'alcohol', incluyeTrazas: false, patologias: [], medicamentos: ['tramadol'] },
    ]);
    assert.deepEqual(restricciones.advertencias.map((a: any) => a.codigo), ['anticoagulante_vitamina_k']);
    // La sertralina (reservada) no se comparte con la IA.
    assert.deepEqual(r.cuerpo.contextoIa.medicamentos.map((m: any) => m.medicamento), ['ibuprofeno', 'tramadol', 'warfarina']);

    const deBeto = await beto.get(`${historia(ids.ana)}/reglas`);
    assert.ok(!deBeto.cuerpo.medicamentosActivos.some((m: any) => m.medicamento === 'sertralina'));
    assert.notEqual(deBeto.cuerpo.huella, r.cuerpo.huella);
  });

  it('cruza excipientes con los toggles y medicamentos con patologías según sus parámetros', async () => {
    assert.equal((await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, {})).estado, 200);

    const diclofenac = await ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { medicamentoId: producto.diclofenacGluten });
    assert.deepEqual(
      diclofenac.cuerpo.alertas.map((a: any) => [a.tipo, a.severidad, a.clave]),
      [
        ['excipiente', 'grave', 'excipiente:gluten'],
        ['interaccion', 'grave', `interaccion:avk_aine:${ids.warfarina}`],
        ['duplicidad', 'moderada', `duplicidad:clase:aine:${ids.ibuprofeno}`],
        ['interaccion', 'moderada', `interaccion:isrs_aine:${ids.sertralina}`],
      ],
    );
    assert.deepEqual(diclofenac.cuerpo.requierenConfirmacion.sort(), ['excipiente:gluten', `interaccion:avk_aine:${ids.warfarina}`].sort());

    const otroIbuprofeno = await ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { medicamentoId: producto.ibuprofeno600 });
    const duplicidad = otroIbuprofeno.cuerpo.alertas.find((a: any) => a.tipo === 'duplicidad');
    assert.equal(duplicidad.severidad, 'grave', 'el mismo principio activo es una posible dosis repetida');

    const gotas = await ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { medicamentoId: producto.paracetamolGotas });
    assert.deepEqual(gotas.cuerpo.alertas.map((a: any) => [a.tipo, a.severidad]), [['excipientes_sin_datos', 'informativa']]);
    assert.deepEqual(gotas.cuerpo.requierenConfirmacion, []);

    const libre = await ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { nombreLibre: 'Té de hierbas' });
    assert.deepEqual(libre.cuerpo.alertas.map((a: any) => a.tipo), ['sin_validar']);

    const erc = (estadio: number) => ana.put(`${historia(ids.ana)}/cronicidad/enfermedad_renal_cronica`, { parametros: { estadio } });
    assert.equal((await erc(3)).estado, 200);
    const metformina = () => ana.post(`${historia(ids.ana)}/interacciones/verificacion`, { principioActivo: 'metformina' });
    const patologia = async () => (await metformina()).cuerpo.alertas.find((a: any) => a.tipo === 'patologia');
    assert.deepEqual(await patologia().then((a: any) => [a.regla, a.severidad]), ['metformina_enfermedad_renal_cronica', 'moderada']);
    assert.equal((await erc(4)).estado, 200);
    assert.deepEqual(await patologia().then((a: any) => [a.regla, a.severidad]), ['metformina_erc_avanzada', 'contraindicada']);

    // La medicación ya registrada también se revisa contra el toggle nuevo.
    const listado = await ana.get(`${historia(ids.ana)}/interacciones`);
    const aine = listado.cuerpo.alertas.find((a: any) => a.regla === 'aine_enfermedad_renal_cronica');
    assert.deepEqual([aine.severidad, aine.tratamientos, aine.confirmada], ['grave', [ids.ibuprofeno], false]);
  });

  it('modifica la indicación con control de versión y guarda el historial', async () => {
    const ruta = `${historia(ids.ana)}/tratamientos/${ids.warfarina}`;
    const r = await ana.patch(ruta, { dosis: { cantidad: 7.5, unidad: 'mg' }, version: 1 });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.version, 2);
    assert.deepEqual(r.cuerpo.dosis, { cantidad: 7.5, unidad: 'mg' });

    const vieja = await ana.patch(ruta, { indicaciones: 'x', version: 1 });
    assert.equal(vieja.estado, 409);
    assert.deepEqual(vieja.cuerpo, { codigo: 'conflicto_de_version', versionActual: 2 });

    const [tramos] = await entorno.sql(`select count(*)::int as n from clinica.tramos_pauta where tratamiento_id = $1`, [ids.warfarina]);
    assert.equal(tramos.n, 2, 'un tramo nuevo por cambio de dosis');

    const historial = await ana.get(`${ruta}/historial`);
    assert.deepEqual(historial.cuerpo.map((h: any) => [h.version, h.operacion, h.datos.dosisCantidad]), [
      [2, 'modificacion', 7.5],
      [1, 'alta', 5],
    ]);
    assert.equal((await beto.get(`${ruta}/historial`)).cuerpo.codigo, 'requiere_control_pleno');
    assert.equal((await dani.get(`${historia(ids.ana)}/tratamientos`)).estado, 404);
  });
});

describe('agenda, tomas y adherencia', () => {
  const ahora = Date.now();
  let horarios: any[];

  before(async () => {
    // La agenda solo espera tomas desde que se registró el tratamiento: se adelanta su primer tramo.
    await entorno.sql(`update clinica.tramos_pauta set vigente_desde = vigente_desde - interval '3 days' where tratamiento_id = $1`, [
      ids.ibuprofeno,
    ]);
  });

  it('expande la pauta en horarios con hora local, estado y alarma', async () => {
    const r = await ana.get(`${historia(ids.ana)}/agenda?${ventana(ahora - 2 * DIA_MS, ahora + DIA_MS)}`);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    horarios = r.cuerpo.horarios.filter((h: any) => h.tratamientoId === ids.ibuprofeno);
    // 08:00 y 20:00 todos los días: 6 horarios en 72 horas.
    assert.equal(horarios.length, 6);
    assert.deepEqual([...new Set(horarios.map((h: any) => h.horaLocal))].sort(), ['08:00', '20:00']);
    for (const h of horarios) {
      const pasado = Date.parse(h.programadaPara) <= Date.now();
      assert.ok(pasado ? ['pendiente', 'sin_registrar'].includes(h.estado) : h.estado === 'programada', h.estado);
      assert.deepEqual(h.alarma, { activa: true, repetirCadaMinutos: 5, repeticionesMaximas: 6 });
      assert.deepEqual(h.dosis, { cantidad: 1, unidad: 'comprimido' });
      assert.equal(h.toma, null);
    }
    assert.ok(!r.cuerpo.horarios.some((h: any) => h.tratamientoId === ids.tramadol), 'según necesidad no tiene agenda');

    const larga = await ana.get(`${historia(ids.ana)}/agenda?${ventana(ahora, ahora + 40 * DIA_MS)}`);
    assert.equal(larga.estado, 422);
  });

  it('"Tomado" y "Omitido": una respuesta por horario, idempotente', async () => {
    const [h0, h1, h2, h3, , h5] = horarios;
    const tomas = `${historia(ids.ana)}/tomas`;

    const tomada = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h0.programadaPara, estado: 'tomada' });
    assert.equal(tomada.estado, 201, JSON.stringify(tomada.cuerpo));
    assert.equal(tomada.cuerpo.toma.dosisCantidad, 1);
    const repetida = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h0.programadaPara, estado: 'tomada' });
    assert.equal(repetida.estado, 200, 'el reintento devuelve la misma toma');
    assert.equal(repetida.cuerpo.toma.id, tomada.cuerpo.toma.id);
    const contraria = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h0.programadaPara, estado: 'omitida' });
    assert.equal(contraria.estado, 409);
    assert.equal(contraria.cuerpo.codigo, 'toma_ya_registrada');

    const omitida = await ana.post(tomas, {
      tratamientoId: ids.ibuprofeno,
      programadaPara: h1.programadaPara,
      estado: 'omitida',
      motivoOmision: 'olvido',
    });
    assert.equal(omitida.estado, 201);
    assert.equal(omitida.cuerpo.toma.tomadaEn, null);

    // Una toma registrada por error se elimina y el horario se vuelve a responder.
    const erronea = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h2.programadaPara, estado: 'tomada' });
    assert.equal((await ana.delete(`${tomas}/${erronea.cuerpo.toma.id}`)).estado, 204);
    assert.equal(
      (await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h2.programadaPara, estado: 'tomada', dosisCantidad: 0.5 })).estado,
      201,
    );

    // Corrección de una toma con control de versión.
    const t3 = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h3.programadaPara, estado: 'omitida' });
    const corregida = await ana.patch(`${tomas}/${t3.cuerpo.toma.id}`, { estado: 'tomada', nota: 'La tomé tarde', version: 1 });
    assert.equal(corregida.estado, 200, JSON.stringify(corregida.cuerpo));
    assert.equal(corregida.cuerpo.version, 2);
    assert.equal(corregida.cuerpo.dosisCantidad, 1);
    assert.ok(corregida.cuerpo.tomadaEn);
    assert.equal((await ana.patch(`${tomas}/${t3.cuerpo.toma.id}`, { nota: 'x', version: 1 })).estado, 409);

    // Fuera de la agenda, o un horario a más de 12 horas.
    const fuera = await ana.post(tomas, {
      tratamientoId: ids.ibuprofeno,
      programadaPara: new Date(Date.parse(h0.programadaPara) + 7 * 60_000).toISOString(),
      estado: 'tomada',
    });
    assert.equal(fuera.cuerpo.codigo, 'toma_fuera_de_agenda');
    const lejana = await ana.post(tomas, { tratamientoId: ids.ibuprofeno, programadaPara: h5.programadaPara, estado: 'tomada' });
    assert.equal(lejana.estado, 422);
    const futura = await ana.post(tomas, {
      tratamientoId: ids.ibuprofeno,
      estado: 'tomada',
      tomadaEn: new Date(Date.now() + HORA_MS).toISOString(),
    });
    assert.equal(futura.estado, 422);
    // Beto no ve la sertralina: para él no existe.
    const oculta = await beto.post(tomas, { tratamientoId: ids.sertralina, estado: 'tomada' });
    assert.equal(oculta.estado, 404);
  });

  it('la agenda muestra las respuestas y la adherencia cuenta los horarios resueltos', async () => {
    const r = await ana.get(`${historia(ids.ana)}/agenda?${ventana(ahora - 2 * DIA_MS, ahora + DIA_MS)}`);
    const propios = r.cuerpo.horarios.filter((h: any) => h.tratamientoId === ids.ibuprofeno);
    assert.deepEqual(
      propios.slice(0, 4).map((h: any) => [h.estado, h.toma?.dosisCantidad ?? null]),
      [
        ['tomada', 1],
        ['omitida', null],
        ['tomada', 0.5],
        ['tomada', 1],
      ],
    );
    assert.equal(typeof propios[0].toma.tomadaEn, 'string');

    const adherencia = await ana.get(`${historia(ids.ana)}/adherencia?${ventana(ahora - 2 * DIA_MS, ahora + DIA_MS)}`);
    assert.equal(adherencia.estado, 200, JSON.stringify(adherencia.cuerpo));
    const ibuprofeno = adherencia.cuerpo.tratamientos.find((t: any) => t.tratamientoId === ids.ibuprofeno);
    assert.deepEqual(ibuprofeno, {
      tratamientoId: ids.ibuprofeno,
      nombre: 'Ibuprofeno Demo 400',
      programadas: 4,
      tomadas: 3,
      omitidas: 1,
      sinRegistrar: 0,
      aDemanda: 0,
      porcentaje: 75,
    });

    const lista = await ana.get(`${historia(ids.ana)}/tomas?tratamientoId=${ids.ibuprofeno}`);
    assert.equal(lista.cuerpo.length, 4, 'la toma eliminada no se lista');
  });

  it('a demanda: avisa si se supera el máximo diario o no se respeta el intervalo, sin bloquear', async () => {
    const r = await ana.post(`${historia(ids.cami)}/tratamientos`, {
      principioActivo: 'paracetamol',
      dosis: { cantidad: 5, unidad: 'ml' },
      pauta: { tipo: 'segun_necesidad', maximo_diario: 2, intervalo_minimo_horas: 4 },
      indicaciones: 'Si tiene fiebre',
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    ids.paracetamol = r.cuerpo.tratamiento.id;
    const tomas = `${historia(ids.cami)}/tomas`;

    const primera = await ana.post(tomas, { tratamientoId: ids.paracetamol, estado: 'tomada' });
    assert.equal(primera.estado, 201);
    assert.deepEqual(primera.cuerpo.advertencias, []);
    assert.equal(primera.cuerpo.toma.programadaPara, null);
    assert.equal(primera.cuerpo.toma.dosisCantidad, 5);

    const segunda = await ana.post(tomas, { tratamientoId: ids.paracetamol, estado: 'tomada' });
    assert.deepEqual(segunda.cuerpo.advertencias.map((a: any) => a.codigo), ['intervalo_minimo_no_respetado']);
    const tercera = await ana.post(tomas, { tratamientoId: ids.paracetamol, estado: 'tomada' });
    assert.deepEqual(tercera.cuerpo.advertencias.map((a: any) => a.codigo), ['maximo_diario_superado', 'intervalo_minimo_no_respetado']);

    assert.equal((await ana.post(tomas, { tratamientoId: ids.paracetamol, estado: 'omitida' })).estado, 422, 'a demanda solo se registra lo tomado');

    const adherencia = await ana.get(`${historia(ids.cami)}/adherencia?${ventana(Date.now() - DIA_MS, Date.now() + HORA_MS)}`);
    assert.deepEqual(adherencia.cuerpo.total, {
      programadas: 0,
      tomadas: 0,
      omitidas: 0,
      sinRegistrar: 0,
      aDemanda: 3,
      porcentaje: null,
    });
  });

  it('finalizar es definitivo: deja de estar vigente y no admite cambios ni tomas nuevas', async () => {
    const ruta = `${historia(ids.cami)}/tratamientos/${ids.paracetamol}`;
    const r = await ana.post(`${ruta}/finalizacion`, { motivo: 'completado' });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.vigente, false);
    assert.equal(r.cuerpo.motivoFinalizacion, 'completado');
    assert.equal((await ana.post(`${ruta}/finalizacion`, { motivo: 'otro' })).cuerpo.codigo, 'tratamiento_finalizado');
    assert.equal((await ana.patch(ruta, { indicaciones: 'x' })).cuerpo.codigo, 'tratamiento_finalizado');
    assert.equal(
      (await ana.post(`${historia(ids.cami)}/tomas`, { tratamientoId: ids.paracetamol, estado: 'tomada' })).cuerpo.codigo,
      'tratamiento_finalizado',
    );

    assert.deepEqual((await ana.get(`${historia(ids.cami)}/tratamientos`)).cuerpo, []);
    const finalizados = await ana.get(`${historia(ids.cami)}/tratamientos?estado=finalizados`);
    assert.deepEqual(finalizados.cuerpo.map((t: any) => t.id), [ids.paracetamol]);

    // Un registro erróneo se elimina (lógicamente).
    assert.equal((await ana.delete(ruta)).estado, 204);
    assert.equal((await ana.get(ruta)).estado, 404);
    assert.deepEqual((await ana.get(`${historia(ids.cami)}/tratamientos?estado=todos`)).cuerpo, []);
  });

  it('avisa una sola vez cada horario que vence sin respuesta, por el outbox', async () => {
    const r = await ana.post(`${historia(ids.cami)}/tratamientos`, {
      nombreLibre: 'Antibiótico (receta en papel)',
      dosis: { cantidad: 5, unidad: 'ml' },
      pauta: { tipo: 'cada_horas', cada: 1, desde: '00:00' },
      fechaInicio: fechaEn(Date.now() - DIA_MS),
      avisarOmision: true,
      toleranciaMinutos: 15,
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    assert.deepEqual(r.cuerpo.alertas.map((a: any) => a.tipo), ['sin_validar']);
    await entorno.sql(`update clinica.tramos_pauta set vigente_desde = vigente_desde - interval '1 day' where tratamiento_id = $1`, [
      r.cuerpo.tratamiento.id,
    ]);

    const { AvisosTomasService } = await import('../dist/modulos/medicacion/avisos-tomas.service.js');
    const avisos = entorno.obtener<{ ejecutar(): Promise<number | null> }>(AvisosTomasService);
    // Un horario por hora: en las últimas 6 horas vencieron 6 tolerancias.
    assert.equal(await avisos.ejecutar(), 6);
    assert.equal(await avisos.ejecutar(), 0, 'cada horario se avisa una sola vez');

    const eventos = await entorno.sql(
      `select o.payload from nucleo.outbox_eventos o
         join identidad.usuarios u on u.paciente_id = o.agregado_id
        where o.tipo = 'clinica.toma.sin_registrar' and u.id = $1`,
      [ids.cami],
    );
    assert.equal(eventos.length, 6);
    assert.ok(eventos.every((e) => e.payload.tratamiento_id === r.cuerpo.tratamiento.id));
  });
});
