/**
 * E2E del Módulo B: toggles de cronicidad y motor de reglas, eventos médicos,
 * repositorio de estudios (con almacenamiento en memoria), permisos,
 * datos reservados y registro de accesos.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';
import { AlmacenFalso, sha256Hex } from './apoyo/almacen-falso.mts';

let entorno: Entorno;
let ana: Cliente, beto: Cliente, dani: Cliente, eli: Cliente, publico: Cliente;
const almacen = new AlmacenFalso();
const ids: Record<string, string> = {};

const historia = (usuarioId: string) => `/v1/historias/${usuarioId}`;
const pdf = (texto: string) => Buffer.from(`%PDF-1.7\n${texto}`);

async function registrar(cliente: Cliente, nombre: string, incluirIa = false) {
  const consentimientos = await consentimientosVigentes(publico, incluirIa);
  const r = await cliente.post('/v1/registro', { nombre, apellido: 'Prueba', fechaNacimiento: '1985-04-12', consentimientos });
  assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
  return (await cliente.get('/v1/cuentas/yo')).cuerpo.id as string;
}

async function accesos(pacienteDe: string, actor: string) {
  return entorno.sql(
    `select r.accion, r.resultado, r.recurso_id, r.detalle
       from trazabilidad.registro_accesos r
       join identidad.usuarios u on u.paciente_id = r.paciente_id
      where u.id = $1 and r.actor_usuario_id = $2
      order by r.ocurrido_en`,
    [pacienteDe, actor],
  );
}

before(async () => {
  const { ALMACEN_ESTUDIOS } = await import('../dist/integraciones/almacenamiento/puerto-almacen.js');
  entorno = await crearEntorno({ sobrescribir: [{ token: ALMACEN_ESTUDIOS, valor: almacen }] });
  publico = entorno.cliente();
  ana = entorno.cliente({ sub: 'idp|ana', email: 'ana@ejemplo.test' });
  beto = entorno.cliente({ sub: 'idp|beto', email: 'beto@ejemplo.test' });
  dani = entorno.cliente({ sub: 'idp|dani', email: 'dani@ejemplo.test' });
  eli = entorno.cliente({ sub: 'idp|eli', email: 'eli@ejemplo.test' });

  // Ana: titular (plan familia) con consentimiento para IA; Cami: su hija dependiente.
  ids.ana = await registrar(ana, 'Ana', true);
  const familia = await ana.post('/v1/familias', { nombre: 'Familia de Ana', plan: 'familia' });
  ids.familia = familia.cuerpo.id;
  const cami = await ana.post(`/v1/familias/${ids.familia}/dependientes`, {
    nombre: 'Cami',
    apellido: 'Prueba',
    fechaNacimiento: '2018-05-02',
    parentesco: 'hijo_a',
    consentimientos: await consentimientosVigentes(publico),
  });
  ids.cami = cami.cuerpo.usuarioId;

  // Beto: permiso de lectura y escritura sobre la historia de Ana, sin datos reservados.
  ids.beto = await registrar(beto, 'Beto');
  const permiso = await ana.post('/v1/permisos', { emailBeneficiario: 'beto@ejemplo.test', alcance: 'lectura_escritura' });
  assert.equal(permiso.estado, 201);

  // Dani: sin relación con Ana. Eli: sin familia ni suscripción.
  ids.dani = await registrar(dani, 'Dani');
  ids.eli = await registrar(eli, 'Eli');
});

after(() => entorno?.cerrar());

describe('catálogo y acceso a las historias', () => {
  it('catálogo público de patologías con esquema de parámetros y reglas válidas', async () => {
    const { esquemaReglas } = await import('../dist/modulos/historia-clinica/motor-reglas.js');
    const r = await publico.get('/v1/patologias');
    assert.equal(r.estado, 200);
    const celiaquia = r.cuerpo.find((p: any) => p.codigo === 'celiaquia');
    assert.equal(celiaquia.esquemaParametros.properties.evitar_trazas.default, true);

    // Toda regla del catálogo es interpretable y solo usa parámetros que existen en el esquema.
    for (const patologia of r.cuerpo) {
      const reglas = esquemaReglas.parse(patologia.reglas);
      const propiedades = Object.keys(patologia.esquemaParametros.properties ?? {});
      const referidos = reglas.flatMap((regla: any) =>
        [regla.si, regla.trazas?.parametro, regla.minimo?.parametro, regla.maximo?.parametro].filter(Boolean),
      );
      for (const parametro of referidos) {
        assert.ok(propiedades.includes(parametro), `${patologia.codigo}: el parámetro ${parametro} no está en el esquema`);
      }
    }
  });

  it('cada persona ve su historia, las de sus dependientes y las compartidas', async () => {
    const deAna = (await ana.get('/v1/historias')).cuerpo;
    assert.deepEqual(
      deAna.map((h: any) => [h.nombre, h.relacion]),
      [['Ana', 'propia'], ['Cami', 'a_cargo']],
    );
    const deBeto = (await beto.get('/v1/historias')).cuerpo;
    assert.deepEqual(
      deBeto.map((h: any) => [h.nombre, h.relacion, h.escritura, h.reservados]),
      [['Beto', 'propia', true, true], ['Ana', 'permiso', true, false]],
    );
    assert.deepEqual((await dani.get('/v1/historias')).cuerpo.map((h: any) => h.nombre), ['Dani']);
  });

  it('sin acceso responde 404 y deja el intento denegado en el registro', async () => {
    const r = await dani.get(historia(ids.ana));
    assert.equal(r.estado, 404);
    assert.equal(r.cuerpo.codigo, 'historia_no_encontrada');
    const registro = await accesos(ids.ana, ids.dani);
    assert.deepEqual(registro.map((f) => [f.accion, f.resultado, f.detalle.motivo]), [
      ['clinica.historia.lectura', 'denegado', 'sin_acceso'],
    ]);
    assert.equal((await ana.get(historia('00000000-0000-4000-8000-000000000000'))).estado, 404);
    assert.equal((await ana.get(historia('no-es-uuid'))).estado, 422);
  });
});

describe('toggles de cronicidad y motor de reglas', () => {
  let huellaInicial: string;

  it('activar celiaquía aplica los valores por defecto y recalcula las reglas en la misma respuesta', async () => {
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, {});
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.cronicidad.activo, true);
    assert.deepEqual(r.cuerpo.cronicidad.parametros, { evitar_trazas: true, intolerancia_lactosa_asociada: false });
    assert.equal(r.cuerpo.cronicidad.esReservado, false);
    assert.equal(r.cuerpo.cronicidad.compartirConIa, true);
    assert.deepEqual(r.cuerpo.reglas.restricciones.ingredientesEvitados, [
      { ingrediente: 'gluten', incluyeTrazas: true, patologias: ['celiaquia'], medicamentos: [] },
    ]);
    assert.equal(r.cuerpo.reglas.contextoIa.habilitado, true);
    assert.deepEqual(r.cuerpo.reglas.contextoIa.patologias.map((p: any) => p.patologia), ['celiaquia']);
    huellaInicial = r.cuerpo.reglas.huella;
  });

  it('valida los parámetros contra el esquema de la patología', async () => {
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/hipertension`, {
      parametros: { sodio_max_mg_dia: 10, inventado: 1 },
    });
    assert.equal(r.estado, 422);
    assert.deepEqual(r.cuerpo.errores.map((e: any) => e.campo).sort(), ['parametros.inventado', 'parametros.sodio_max_mg_dia']);
    assert.equal((await ana.put(`${historia(ids.ana)}/cronicidad/inexistente`, {})).estado, 404);
  });

  it('combina las patologías activas hacia lo más restrictivo', async () => {
    await ana.put(`${historia(ids.ana)}/cronicidad/hipertension`, { parametros: { sodio_max_mg_dia: 1500 } });
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/enfermedad_renal_cronica`, {
      parametros: { estadio: 3, potasio_restringido: true },
    });
    const { restricciones } = r.cuerpo.reglas;
    assert.deepEqual(restricciones.limitesDiarios, [
      { nutriente: 'sodio', unidad: 'mg', maximo: 1500, patologias: ['hipertension'], medicamentos: [] },
    ]);
    assert.deepEqual(
      restricciones.nutrientesVigilados.map((v: any) => v.nutriente),
      ['potasio', 'proteinas', 'sodio'],
    );
    assert.deepEqual(
      restricciones.rangosObjetivo.map((v: any) => [v.medida, v.maximo]),
      [['presion_diastolica', 80], ['presion_sistolica', 130]],
    );
  });

  it('las reglas van con ETag: si nada cambió, 304', async () => {
    const r = await ana.get(`${historia(ids.ana)}/reglas`);
    assert.equal(r.estado, 200);
    assert.equal(r.encabezados.get('etag'), `"${r.cuerpo.huella}"`);
    assert.notEqual(r.cuerpo.huella, huellaInicial);
    const otra = await ana.get(`${historia(ids.ana)}/reglas`, { 'if-none-match': `"${r.cuerpo.huella}"` });
    assert.equal(otra.estado, 304, `${otra.encabezados.get('etag')} ${JSON.stringify(otra.cuerpo)}`);
  });

  it('desactivar el toggle quita sus reglas al instante y queda en el historial', async () => {
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, { activo: false, version: 1 });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.cronicidad.version, 2);
    assert.deepEqual(r.cuerpo.reglas.restricciones.ingredientesEvitados, []);

    const vieja = await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, { activo: true, version: 1 });
    assert.equal(vieja.estado, 409);
    assert.deepEqual(vieja.cuerpo, { codigo: 'conflicto_de_version', versionActual: 2 });

    const historial = await ana.get(`${historia(ids.ana)}/cronicidad/celiaquia/historial`);
    assert.deepEqual(
      historial.cuerpo.map((h: any) => [h.version, h.operacion, h.activo, h.actor?.nombre]),
      [[2, 'modificacion', false, 'Ana'], [1, 'alta', true, 'Ana']],
    );
  });

  it('una patología resuelta no puede quedar activa', async () => {
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, { estadoClinico: 'resuelta', activo: true });
    assert.equal(r.estado, 422);
    assert.equal(r.cuerpo.codigo, 'resuelta_requiere_inactivo');
  });

  it('una patología sensible nace reservada y fuera del contexto de la IA, pero sus reglas de seguridad se aplican', async () => {
    const r = await ana.put(`${historia(ids.ana)}/cronicidad/trastorno_bipolar`, { parametros: { tratamiento_con_litio: true } });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.cronicidad.esReservado, true);
    assert.equal(r.cuerpo.cronicidad.compartirConIa, false);
    assert.deepEqual(r.cuerpo.reglas.restricciones.advertencias.map((a: any) => a.codigo), ['litio_sodio_y_liquidos']);
    assert.ok(!r.cuerpo.reglas.contextoIa.patologias.some((p: any) => p.patologia === 'trastorno_bipolar'));
  });

  it('el permiso sin reservados no ve ni escribe datos reservados, y cada acceso queda registrado', async () => {
    const reglas = await beto.get(`${historia(ids.ana)}/reglas`);
    assert.equal(reglas.estado, 200);
    assert.deepEqual(reglas.cuerpo.restricciones.advertencias, []);
    assert.ok(!reglas.cuerpo.patologiasActivas.some((p: any) => p.patologia === 'trastorno_bipolar'));

    const toggles = await beto.get(`${historia(ids.ana)}/cronicidad`);
    assert.deepEqual(toggles.cuerpo.map((t: any) => t.patologia).sort(), ['celiaquia', 'enfermedad_renal_cronica', 'hipertension']);

    const reservado = await beto.put(`${historia(ids.ana)}/cronicidad/depresion`, {});
    assert.equal(reservado.estado, 403);
    assert.equal(reservado.cuerpo.codigo, 'sin_acceso_a_datos_reservados');
    // Existe pero no lo ve: no puede crearlo de nuevo ni sacarle la reserva.
    const oculto = await beto.put(`${historia(ids.ana)}/cronicidad/trastorno_bipolar`, { esReservado: false });
    assert.equal(oculto.estado, 409);
    assert.equal(oculto.cuerpo.codigo, 'cronicidad_no_editable');

    const escritura = await beto.put(`${historia(ids.ana)}/cronicidad/hipertension`, { parametros: { sodio_max_mg_dia: 1800 } });
    assert.equal(escritura.estado, 200);

    assert.equal((await beto.get(`${historia(ids.ana)}/cronicidad/hipertension/historial`)).cuerpo.codigo, 'requiere_control_pleno');

    const registro = await accesos(ids.ana, ids.beto);
    assert.ok(registro.some((f) => f.accion === 'clinica.historia.escritura' && f.resultado === 'permitido'));
    assert.ok(registro.some((f) => f.resultado === 'denegado' && f.detalle.motivo === 'requiere_control_pleno'));
  });

  it('sin el consentimiento para IA, el contexto de la IA queda vacío pero las restricciones siguen', async () => {
    assert.equal((await ana.delete('/v1/consentimientos/procesamiento_ia')).estado, 204);
    const r = await ana.get(`${historia(ids.ana)}/reglas`);
    assert.deepEqual(r.cuerpo.contextoIa, { habilitado: false, patologias: [], medicamentos: [] });
    assert.equal(r.cuerpo.restricciones.limitesDiarios[0].maximo, 1800);
  });

  it('cada cambio de toggle publica un evento para los consumidores asíncronos', async () => {
    const [fila] = await entorno.sql(
      `select count(*)::int as n from nucleo.outbox_eventos o
         join identidad.usuarios u on u.paciente_id = o.agregado_id
        where o.tipo = 'clinica.perfil_cronicidad.cambiado' and u.id = $1`,
      [ids.ana],
    );
    assert.equal(fila.n, 6);
  });
});

describe('eventos médicos', () => {
  it('registra una vacuna con fecha aproximada y detalles del tipo', async () => {
    const r = await ana.post(`${historia(ids.cami)}/eventos`, {
      tipo: 'vacuna',
      titulo: 'Triple viral',
      fecha: '2019-01-01',
      precisionFecha: 'anio',
      detalles: { dosis: '1ª dosis' },
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.esReservado, false);
    assert.equal(r.cuerpo.cantidadEstudios, 0);
    ids.vacuna = r.cuerpo.id;
  });

  it('valida la coherencia de fechas y los detalles por tipo', async () => {
    const r = await ana.post(`${historia(ids.ana)}/eventos`, {
      tipo: 'vacuna',
      titulo: 'Antigripal',
      fecha: '2024-04-15',
      precisionFecha: 'mes',
      detalles: { marca: 'X' },
    });
    assert.equal(r.estado, 422);
    assert.deepEqual(r.cuerpo.errores.map((e: any) => e.campo), ['fecha', 'detalles.marca']);

    const futura = await ana.post(`${historia(ids.ana)}/eventos`, { tipo: 'consulta', titulo: 'Control', fecha: '2999-01-01' });
    assert.equal(futura.estado, 422);

    const finAntes = await ana.post(`${historia(ids.ana)}/eventos`, {
      tipo: 'internacion',
      titulo: 'Neumonía',
      fecha: '2020-05-10',
      fechaFin: '2020-05-01',
    });
    assert.deepEqual(finAntes.cuerpo.errores, [{ campo: 'fechaFin', mensaje: 'no puede ser anterior a la fecha del evento' }]);
  });

  it('un evento de una patología sensible nace reservado', async () => {
    const r = await ana.post(`${historia(ids.ana)}/eventos`, {
      tipo: 'diagnostico',
      titulo: 'Diagnóstico de depresión',
      fecha: '2019-03-01',
      precisionFecha: 'mes',
      patologia: 'depresion',
    });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.esReservado, true);
    ids.eventoReservado = r.cuerpo.id;

    const cirugia = await ana.post(`${historia(ids.ana)}/eventos`, {
      tipo: 'cirugia',
      titulo: 'Apendicectomía',
      fecha: '2015-06-20',
      institucion: 'Hospital de Clínicas',
      detalles: { anestesia: 'general' },
    });
    ids.cirugia = cirugia.cuerpo.id;

    const deBeto = await beto.get(`${historia(ids.ana)}/eventos`);
    assert.deepEqual(deBeto.cuerpo.map((e: any) => e.titulo), ['Apendicectomía']);
    assert.equal((await beto.get(`${historia(ids.ana)}/eventos/${ids.eventoReservado}`)).estado, 404);
  });

  it('modifica con bloqueo optimista y elimina en forma lógica', async () => {
    const r = await beto.patch(`${historia(ids.ana)}/eventos/${ids.cirugia}`, { profesional: 'Dra. López', version: 1 });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.version, 2);
    assert.equal(r.cuerpo.profesional, 'Dra. López');

    const vieja = await ana.patch(`${historia(ids.ana)}/eventos/${ids.cirugia}`, { titulo: 'Otra', version: 1 });
    assert.equal(vieja.estado, 409);

    const tipoNuevo = await ana.patch(`${historia(ids.ana)}/eventos/${ids.cirugia}`, { tipo: 'internacion' });
    assert.equal(tipoNuevo.estado, 200);
    assert.deepEqual(tipoNuevo.cuerpo.detalles, {}, 'al cambiar de tipo se descartan los detalles del tipo anterior');

    assert.equal((await ana.delete(`${historia(ids.cami)}/eventos/${ids.vacuna}`)).estado, 204);
    assert.equal((await ana.get(`${historia(ids.cami)}/eventos/${ids.vacuna}`)).estado, 404);
    assert.equal((await ana.delete(`${historia(ids.cami)}/eventos/${ids.vacuna}`)).estado, 404);

    const historial = await ana.get(`${historia(ids.cami)}/eventos/${ids.vacuna}/historial`);
    assert.deepEqual(historial.cuerpo.map((h: any) => h.version), [2, 1]);
    assert.ok(historial.cuerpo[0].datos.eliminadoEn);
    assert.equal(historial.cuerpo[0].datos.pacienteId, undefined, 'el historial no expone el seudónimo');
  });
});

describe('repositorio de estudios', () => {
  const hemograma = pdf('hemograma');

  it('carga en dos pasos: URL firmada y confirmación verificada', async () => {
    const r = await ana.post(`${historia(ids.ana)}/estudios`, {
      tipo: 'laboratorio',
      titulo: 'Hemograma',
      fechaEstudio: '2026-11-20',
      archivo: { nombre: 'hemograma.pdf', tipoContenido: 'application/pdf', tamanioBytes: hemograma.length, sha256: sha256Hex(hemograma) },
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.estudio.estado, 'pendiente_carga');
    assert.equal(r.cuerpo.carga.metodo, 'PUT');
    assert.equal(r.cuerpo.carga.encabezados['content-type'], 'application/pdf');
    assert.equal(r.cuerpo.estudio.clave_objeto, undefined);
    ids.hemograma = r.cuerpo.estudio.id;
    const url = r.cuerpo.carga.url;

    const antes = await ana.post(`${historia(ids.ana)}/estudios/${ids.hemograma}/confirmacion`);
    assert.equal(antes.estado, 409);
    assert.equal(antes.cuerpo.codigo, 'archivo_no_cargado');

    const clave = almacen.subir(url, pdf('otro contenido'), 'application/pdf');
    const distinto = await ana.post(`${historia(ids.ana)}/estudios/${ids.hemograma}/confirmacion`);
    assert.equal(distinto.estado, 422);
    assert.equal(distinto.cuerpo.codigo, 'archivo_no_coincide');
    assert.ok(!almacen.objetos.has(clave), 'el objeto que no coincide se descarta');

    almacen.subir(url, hemograma, 'application/pdf');
    const ok = await ana.post(`${historia(ids.ana)}/estudios/${ids.hemograma}/confirmacion`);
    assert.equal(ok.estado, 200);
    assert.equal(ok.cuerpo.estado, 'disponible');
    assert.ok(ok.cuerpo.cargadoEn);
    assert.equal((await ana.post(`${historia(ids.ana)}/estudios/${ids.hemograma}/confirmacion`)).estado, 200);
  });

  it('el mismo archivo no se guarda dos veces; una carga sin terminar se reutiliza', async () => {
    const repetido = await ana.post(`${historia(ids.ana)}/estudios`, {
      tipo: 'otro',
      titulo: 'Copia',
      archivo: { nombre: 'copia.pdf', tipoContenido: 'application/pdf', tamanioBytes: hemograma.length, sha256: sha256Hex(hemograma) },
    });
    assert.equal(repetido.estado, 409);
    assert.deepEqual(repetido.cuerpo, { codigo: 'estudio_duplicado', estudioId: ids.hemograma });

    const rx = Buffer.alloc(2048, 7);
    const archivo = { nombre: 'rx.png', tipoContenido: 'image/png', tamanioBytes: rx.length, sha256: sha256Hex(rx) };
    const primero = await ana.post(`${historia(ids.ana)}/estudios`, { tipo: 'imagen', titulo: 'Rx', archivo });
    const segundo = await ana.post(`${historia(ids.ana)}/estudios`, { tipo: 'imagen', titulo: 'Rx de tórax', archivo });
    assert.equal(segundo.estado, 201);
    assert.equal(segundo.cuerpo.estudio.id, primero.cuerpo.estudio.id);
    assert.equal(segundo.cuerpo.estudio.titulo, 'Rx de tórax');
    ids.rxPendiente = segundo.cuerpo.estudio.id;
  });

  it('valida el archivo declarado', async () => {
    const r = await ana.post(`${historia(ids.ana)}/estudios`, {
      tipo: 'otro',
      titulo: 'Ejecutable',
      archivo: { nombre: '../a.exe', tipoContenido: 'application/x-msdownload', tamanioBytes: 60 * 1024 * 1024, sha256: 'zz' },
    });
    assert.equal(r.estado, 422);
    assert.deepEqual(r.cuerpo.errores.map((e: any) => e.campo).sort(), [
      'archivo.nombre',
      'archivo.sha256',
      'archivo.tamanioBytes',
      'archivo.tipoContenido',
    ]);
  });

  it('descarga con URL firmada; la de un tercero queda en el registro de accesos', async () => {
    const propia = await ana.get(`${historia(ids.ana)}/estudios/${ids.hemograma}/descarga`);
    assert.equal(propia.estado, 200);
    assert.equal(propia.cuerpo.metodo, 'GET');
    assert.equal(propia.cuerpo.nombreArchivo, 'hemograma.pdf');

    const deBeto = await beto.get(`${historia(ids.ana)}/estudios/${ids.hemograma}/descarga?disposicion=attachment`);
    assert.equal(deBeto.estado, 200);
    assert.equal(almacen.descargas.at(-1)?.disposicion, 'attachment');
    const registro = await accesos(ids.ana, ids.beto);
    assert.ok(registro.some((f) => f.accion === 'clinica.estudio.descarga' && f.recurso_id === ids.hemograma));

    assert.equal((await dani.get(`${historia(ids.ana)}/estudios/${ids.hemograma}/descarga`)).estado, 404);
    const pendiente = await ana.get(`${historia(ids.ana)}/estudios/${ids.rxPendiente}/descarga`);
    assert.equal(pendiente.cuerpo.codigo, 'archivo_no_cargado');
  });

  it('un estudio de un evento reservado es reservado', async () => {
    const informe = pdf('informe');
    const r = await ana.post(`${historia(ids.ana)}/estudios`, {
      tipo: 'informe',
      titulo: 'Informe psiquiátrico',
      eventoId: ids.eventoReservado,
      esReservado: false,
      archivo: { nombre: 'informe.pdf', tipoContenido: 'application/pdf', tamanioBytes: informe.length, sha256: sha256Hex(informe) },
    });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.estudio.esReservado, true);
    assert.equal(r.cuerpo.estudio.eventoId, ids.eventoReservado);

    const deBeto = await beto.get(`${historia(ids.ana)}/estudios`);
    assert.ok(!deBeto.cuerpo.some((e: any) => e.titulo === 'Informe psiquiátrico'));
    const evento = await ana.get(`${historia(ids.ana)}/eventos/${ids.eventoReservado}`);
    assert.equal(evento.cuerpo.cantidadEstudios, 1);
  });

  it('el cupo es de la familia: sin suscripción o sin espacio, 402', async () => {
    const archivo = { nombre: 'a.pdf', tipoContenido: 'application/pdf', tamanioBytes: 2 * 1024 * 1024, sha256: 'a'.repeat(64) };
    const sinSuscripcion = await eli.post(`${historia(ids.eli)}/estudios`, { tipo: 'otro', titulo: 'A', archivo });
    assert.equal(sinSuscripcion.estado, 402);
    assert.equal(sinSuscripcion.cuerpo.codigo, 'suscripcion_requerida');

    // Plan de 1 MiB para la familia de Ana (los planes con suscripciones no se editan: versión aparte).
    await entorno.sql(`
      insert into facturacion.planes
        (codigo, version, nombre, precio_mensual, creditos_ia_mensuales, max_cuentas_autonomas, max_dependientes, almacenamiento_mb, publico)
      values ('mini_pruebas', 1, 'Mini', 0, 0, 6, 6, 1, false)`);
    await entorno.sql(
      `update facturacion.suscripciones set plan_id = (select id from facturacion.planes where codigo = 'mini_pruebas')
        where familia_id = $1 and estado in ('prueba', 'activa')`,
      [ids.familia],
    );
    const sinEspacio = await ana.post(`${historia(ids.cami)}/estudios`, { tipo: 'otro', titulo: 'A', archivo });
    assert.equal(sinEspacio.estado, 402);
    assert.equal(sinEspacio.cuerpo.codigo, 'almacenamiento_insuficiente');
    assert.ok(sinEspacio.cuerpo.disponibleBytes < 1024 * 1024);

    await entorno.sql(
      `update facturacion.suscripciones set plan_id = (select id from facturacion.planes where codigo = 'familia' and version = 1)
        where familia_id = $1 and estado in ('prueba', 'activa')`,
      [ids.familia],
    );
  });

  it('resumen de la historia con conteos y cupo', async () => {
    const r = await ana.get(historia(ids.ana));
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.persona.nombre, 'Ana');
    assert.deepEqual(r.cuerpo.acceso, { relacion: 'propia', escritura: true, reservados: true, controlPleno: true });
    assert.equal(r.cuerpo.eventos, 2);
    assert.equal(r.cuerpo.estudios, 3);
    assert.equal(r.cuerpo.almacenamiento.disponibleBytes, 5120 * 1024 * 1024 - r.cuerpo.almacenamiento.usadoBytes);

    const deBeto = await beto.get(historia(ids.ana));
    assert.equal(deBeto.cuerpo.acceso.relacion, 'permiso');
    assert.equal(deBeto.cuerpo.estudios, 2, 'sin el estudio reservado');
  });

  it('modifica, elimina y purga: el archivo se borra del almacenamiento', async () => {
    const cambio = await ana.patch(`${historia(ids.ana)}/estudios/${ids.hemograma}`, { titulo: 'Hemograma completo', version: 2 });
    assert.equal(cambio.estado, 200, JSON.stringify(cambio.cuerpo));
    assert.equal(cambio.cuerpo.version, 3);

    assert.equal((await ana.delete(`${historia(ids.ana)}/estudios/${ids.hemograma}`)).estado, 204);
    assert.equal((await ana.get(`${historia(ids.ana)}/estudios/${ids.hemograma}`)).estado, 404);

    // La carga pendiente de la radiografía "envejece" más de 24 h.
    await entorno.sql(`
      set session_replication_role = replica;
      update clinica.estudios set actualizado_en = now() - interval '2 days' where id = '${ids.rxPendiente}';
      set session_replication_role = origin;`);

    const { PurgaArchivosService } = await import('../dist/modulos/historia-clinica/purga-archivos.service.js');
    const yaEliminados = almacen.eliminados.length;
    const resultado = await entorno.obtener<any>(PurgaArchivosService).ejecutar();
    assert.deepEqual(resultado, { descartadas: 1, purgados: 2 });
    assert.deepEqual(
      almacen.eliminados.slice(yaEliminados).map((c) => c.split('/').at(-1)).sort(),
      [ids.hemograma, ids.rxPendiente].sort(),
    );
    assert.ok(![...almacen.objetos.keys()].some((c) => c.endsWith(ids.hemograma)));

    const [fila] = await entorno.sql(`select archivo_purgado_en is not null as purgado from clinica.estudios where id = $1`, [ids.hemograma]);
    assert.equal(fila.purgado, true);
    assert.deepEqual(await entorno.obtener<any>(PurgaArchivosService).ejecutar(), { descartadas: 0, purgados: 0 });
  });

  it('historial del estudio y registro de accesos para quien tiene control pleno', async () => {
    const historial = await ana.get(`${historia(ids.ana)}/estudios/${ids.hemograma}/historial`);
    assert.deepEqual(
      historial.cuerpo.map((h: any) => [h.version, h.datos.estado]),
      [[5, 'disponible'], [4, 'disponible'], [3, 'disponible'], [2, 'disponible'], [1, 'pendiente_carga']],
    );
    assert.equal(historial.cuerpo[0].datos.claveObjeto, undefined);

    const registro = await ana.get(`${historia(ids.ana)}/accesos?limite=100`);
    assert.equal(registro.estado, 200);
    assert.ok(registro.cuerpo.some((a: any) => a.actor?.nombre === 'Beto' && a.accion === 'clinica.estudio.descarga'));
    assert.ok(registro.cuerpo.some((a: any) => a.actor?.nombre === 'Dani' && a.resultado === 'denegado'));
    assert.equal(registro.cuerpo[0].ip, undefined);

    assert.equal((await beto.get(`${historia(ids.ana)}/accesos`)).estado, 403);
  });
});
