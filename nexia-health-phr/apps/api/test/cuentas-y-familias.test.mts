/**
 * E2E del núcleo de usuarios: registro, familias, dependientes, invitaciones,
 * emancipación, permisos de acceso y consentimientos.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';

let entorno: Entorno;
let ana: Cliente, bruno: Cliente, eve: Cliente, leo: Cliente, publico: Cliente;
let consentimientos: Array<{ tipo: string; version: string }>;
const ids: Record<string, string> = {};

const persona = (nombre: string, fechaNacimiento: string, extra: object = {}) => ({
  nombre,
  apellido: 'Pérez',
  fechaNacimiento,
  consentimientos,
  ...extra,
});

before(async () => {
  entorno = await crearEntorno();
  publico = entorno.cliente();
  ana = entorno.cliente({ sub: 'idp|ana', email: 'ana@ejemplo.test' });
  bruno = entorno.cliente({ sub: 'idp|bruno', email: 'Bruno@Ejemplo.test' });
  eve = entorno.cliente({ sub: 'idp|eve', email: 'eve@ejemplo.test' });
  leo = entorno.cliente({ sub: 'idp|leo', email: 'leo@ejemplo.test' });
  consentimientos = await consentimientosVigentes(publico);
});

after(() => entorno?.cerrar());

describe('acceso público y autenticación', () => {
  it('catálogos públicos sin token', async () => {
    const planes = await publico.get('/v1/planes');
    assert.equal(planes.estado, 200);
    assert.ok(planes.cuerpo.some((p: { codigo: string }) => p.codigo === 'familia_plus'));

    const documentos = await publico.get('/v1/documentos-legales');
    assert.equal(documentos.cuerpo.length, 5);
    assert.match(documentos.cuerpo[0].url, /^https:\/\/app\.nexia\.prueba\/legales\//);
  });

  it('sin token 401; token válido sin cuenta 403 registro_pendiente', async () => {
    assert.deepEqual((await publico.get('/v1/cuentas/yo')).cuerpo.codigo, 'token_ausente');
    const yo = await ana.get('/v1/cuentas/yo');
    assert.equal(yo.estado, 403);
    assert.equal(yo.cuerpo.codigo, 'registro_pendiente');
  });
});

describe('registro', () => {
  it('exige los documentos obligatorios en su versión vigente', async () => {
    const sin = await ana.post('/v1/registro', { ...persona('Ana', '1985-04-12'), consentimientos: [] });
    assert.equal(sin.estado, 422);
    assert.equal(sin.cuerpo.codigo, 'consentimientos_faltantes');

    const vieja = await ana.post('/v1/registro', {
      ...persona('Ana', '1985-04-12'),
      consentimientos: consentimientos.map((c) => ({ ...c, version: '2020-01' })),
    });
    assert.equal(vieja.cuerpo.codigo, 'version_desactualizada');
  });

  it('valida los datos y responde 422 con los campos', async () => {
    const r = await ana.post('/v1/registro', { ...persona('', '2999-01-01'), documento: { tipo: 'dni', numero: '12' } });
    assert.equal(r.estado, 422);
    assert.equal(r.cuerpo.codigo, 'datos_invalidos');
    const campos = r.cuerpo.errores.map((e: { campo: string }) => e.campo).sort();
    assert.deepEqual(campos, ['documento.numero', 'fechaNacimiento', 'nombre']);
  });

  it('exige email verificado por el IdP', async () => {
    const sinVerificar = entorno.cliente({ sub: 'idp|nv', email: 'nv@ejemplo.test', email_verified: false });
    const r = await sinVerificar.post('/v1/registro', persona('Nico', '1990-01-01'));
    assert.equal(r.estado, 403);
    assert.equal(r.cuerpo.codigo, 'email_no_verificado');
  });

  it('crea la cuenta con el DNI cifrado y su índice ciego', async () => {
    const r = await ana.post('/v1/registro', persona('Ana', '1985-04-12', { documento: { tipo: 'dni', numero: '30.123.456' } }));
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.tipoCuenta, 'autonoma');
    assert.equal(r.cuerpo.documentoCargado, true);
    assert.equal(r.cuerpo.fechaNacimiento, '1985-04-12');
    assert.deepEqual(r.cuerpo.familias, []);
    assert.deepEqual(r.cuerpo.consentimientosPendientes.map((c: { tipo: string }) => c.tipo), ['procesamiento_ia']);
    ids.ana = r.cuerpo.id;

    const [fila] = await entorno.sql(
      `select encode(documento_cifrado, 'escape') as cifrado, octet_length(documento_hmac) as largo
         from identidad.usuarios where id = $1`,
      [ids.ana],
    );
    assert.ok(!fila.cifrado.includes('30123456'));
    assert.equal(fila.largo, 32);

    const [{ n }] = await entorno.sql(
      `select count(*)::int as n from identidad.consentimientos where usuario_id = $1 and ip is not null`,
      [ids.ana],
    );
    assert.equal(n, 4);
  });

  it('no se registra dos veces ni con un DNI ya usado', async () => {
    assert.equal((await ana.post('/v1/registro', persona('Ana', '1985-04-12'))).cuerpo.codigo, 'cuenta_ya_registrada');
    const duplicado = await bruno.post('/v1/registro', persona('Bruno', '1984-02-02', { documento: { tipo: 'dni', numero: '30123456' } }));
    assert.equal(duplicado.estado, 409);
    assert.equal(duplicado.cuerpo.codigo, 'documento_ya_registrado');
  });

  it('menores de 13 no tienen cuenta propia', async () => {
    const r = await leo.post('/v1/registro', persona('Leo', '2016-01-01'));
    assert.equal(r.cuerpo.codigo, 'edad_insuficiente');
  });

  it('registra a Bruno y a Eve', async () => {
    const b = await bruno.post('/v1/registro', persona('Bruno', '1984-02-02'));
    assert.equal(b.estado, 201);
    assert.equal(b.cuerpo.email, 'bruno@ejemplo.test');
    ids.bruno = b.cuerpo.id;
    ids.eve = (await eve.post('/v1/registro', persona('Eve', '1990-09-09'))).cuerpo.id;
  });
});

describe('familia y dependientes', () => {
  it('crea la familia con período de prueba y créditos del plan', async () => {
    const r = await ana.post('/v1/familias', { nombre: 'Familia Pérez', plan: 'familia_plus' });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.miRol, 'titular');
    assert.equal(r.cuerpo.suscripcion.estado, 'prueba');
    assert.equal(r.cuerpo.suscripcion.medioDePagoCargado, false);
    ids.familia = r.cuerpo.id;

    const yo = await ana.get('/v1/cuentas/yo');
    assert.equal(yo.cuerpo.familias[0].creditosDisponibles, 4000);

    const otra = await ana.post('/v1/familias', { nombre: 'Otra', plan: 'individual' });
    assert.equal(otra.cuerpo.codigo, 'ya_es_titular_de_otra_familia');
    assert.equal((await ana.post('/v1/familias', { nombre: 'X', plan: 'inexistente' })).cuerpo.codigo, 'plan_inexistente');
  });

  it('quien no integra la familia no la ve (404)', async () => {
    const r = await bruno.get(`/v1/familias/${ids.familia}`);
    assert.equal(r.estado, 404);
    assert.equal(r.cuerpo.codigo, 'familia_no_encontrada');
    assert.equal((await bruno.get('/v1/familias/no-es-uuid')).estado, 422);
  });

  it('el titular da de alta dependientes y consiente por ellos', async () => {
    const cami = await ana.post(`/v1/familias/${ids.familia}/dependientes`, {
      ...persona('Cami', '2018-05-02'),
      parentesco: 'hijo_a',
    });
    assert.equal(cami.estado, 201);
    ids.cami = cami.cuerpo.usuarioId;

    const leoDep = await ana.post(`/v1/familias/${ids.familia}/dependientes`, {
      ...persona('Leo', '2012-03-10'),
      parentesco: 'hijo_a',
      sexoBiologico: 'masculino',
    });
    ids.leo = leoDep.cuerpo.usuarioId;

    const [fila] = await entorno.sql(
      `select count(*)::int as n from identidad.consentimientos where usuario_id = $1 and otorgado_por_usuario_id = $2`,
      [ids.cami, ids.ana],
    );
    assert.equal(fila.n, 4);

    const ajeno = await eve.post(`/v1/familias/${ids.familia}/dependientes`, { ...persona('X', '2020-01-01'), parentesco: 'otro' });
    assert.equal(ajeno.estado, 404);
  });

  it('edita los datos de un dependiente', async () => {
    const r = await ana.patch(`/v1/familias/${ids.familia}/dependientes/${ids.cami}`, { nombre: 'Camila' });
    assert.equal(r.estado, 204);
    const detalle = await ana.get(`/v1/familias/${ids.familia}`);
    assert.ok(detalle.cuerpo.integrantes.some((i: { nombre: string }) => i.nombre === 'Camila'));
    assert.equal((await ana.patch(`/v1/familias/${ids.familia}/dependientes/${ids.cami}`, {})).estado, 422);
  });

  it('un dependiente no se quita de la familia', async () => {
    const r = await ana.delete(`/v1/familias/${ids.familia}/integrantes/${ids.cami}`);
    assert.equal(r.cuerpo.codigo, 'dependiente_no_removible');
  });
});

describe('invitaciones', () => {
  let token = '';

  it('el titular invita a un co-admin con un enlace de un solo uso', async () => {
    const r = await ana.post(`/v1/familias/${ids.familia}/invitaciones`, {
      email: 'bruno@ejemplo.test',
      rol: 'co_admin',
      parentesco: 'conyuge',
    });
    assert.equal(r.estado, 201);
    assert.match(r.cuerpo.enlace, /^https:\/\/app\.nexia\.prueba\/invitaciones\/aceptar#token=/);
    token = r.cuerpo.enlace.split('#token=')[1];

    const repetida = await ana.post(`/v1/familias/${ids.familia}/invitaciones`, { email: 'BRUNO@ejemplo.test', rol: 'miembro' });
    assert.equal(repetida.cuerpo.codigo, 'invitacion_pendiente_existente');

    const [evento] = await entorno.sql(
      `select payload from nucleo.outbox_eventos where tipo = 'identidad.invitacion.creada' and agregado_id = $1`,
      [ids.familia],
    );
    assert.equal(evento.payload.email, 'bruno@ejemplo.test');
    assert.ok(!JSON.stringify(evento.payload).includes(token));
  });

  it('solo la acepta quien entra con el email invitado', async () => {
    const ajena = await eve.post('/v1/invitaciones/aceptar', { token });
    assert.equal(ajena.estado, 404);

    const recibidas = await bruno.get('/v1/invitaciones/recibidas');
    assert.equal(recibidas.cuerpo.length, 1);
    assert.equal(recibidas.cuerpo[0].familia, 'Familia Pérez');
    assert.equal(recibidas.cuerpo[0].invitadoPor, 'Ana');

    const r = await bruno.post('/v1/invitaciones/aceptar', { token });
    assert.equal(r.estado, 200);
    assert.deepEqual(r.cuerpo, { familiaId: ids.familia, rol: 'co_admin' });

    assert.equal((await bruno.post('/v1/invitaciones/aceptar', { token })).estado, 410);
    assert.equal((await bruno.get(`/v1/familias/${ids.familia}`)).cuerpo.miRol, 'co_admin');
  });

  it('un co-admin invita miembros pero no co-admins', async () => {
    const coAdmin = await bruno.post(`/v1/familias/${ids.familia}/invitaciones`, { email: 'tia@ejemplo.test', rol: 'co_admin' });
    assert.equal(coAdmin.estado, 403);
    const miembro = await bruno.post(`/v1/familias/${ids.familia}/invitaciones`, { email: 'tia@ejemplo.test', rol: 'miembro' });
    assert.equal(miembro.estado, 201);

    const pendientes = await ana.get(`/v1/familias/${ids.familia}/invitaciones`);
    assert.equal(pendientes.cuerpo.length, 1);
    const revocada = await ana.delete(`/v1/familias/${ids.familia}/invitaciones/${miembro.cuerpo.id}`);
    assert.equal(revocada.estado, 204);
  });

  it('la invitación respeta el cupo de cuentas del plan', async () => {
    const familiaEve = await eve.post('/v1/familias', { nombre: 'Familia Eve', plan: 'individual' });
    ids.familiaEve = familiaEve.cuerpo.id;
    const r = await eve.post(`/v1/familias/${ids.familiaEve}/invitaciones`, { email: 'x@ejemplo.test', rol: 'miembro' });
    assert.equal(r.estado, 402);
    assert.equal(r.cuerpo.codigo, 'limite_cuentas');
  });

  it('la persona invitada puede rechazarla', async () => {
    const inv = await ana.post(`/v1/familias/${ids.familia}/invitaciones`, { email: 'eve@ejemplo.test', rol: 'miembro' });
    assert.equal((await eve.post(`/v1/invitaciones/${inv.cuerpo.id}/rechazar`)).estado, 204);
    assert.equal((await eve.post('/v1/invitaciones/aceptar', { invitacionId: inv.cuerpo.id })).estado, 410);
  });
});

describe('roles y titularidad', () => {
  it('solo el titular cambia roles', async () => {
    const r = await bruno.patch(`/v1/familias/${ids.familia}/integrantes/${ids.bruno}`, { rol: 'miembro' });
    assert.equal(r.estado, 403);
  });

  it('transferir la titularidad deja al anterior como co-admin', async () => {
    assert.equal((await ana.post(`/v1/familias/${ids.familia}/titularidad`, { usuarioId: ids.bruno })).estado, 204);
    assert.equal((await ana.get(`/v1/familias/${ids.familia}`)).cuerpo.miRol, 'co_admin');
    assert.equal((await bruno.get(`/v1/familias/${ids.familia}`)).cuerpo.miRol, 'titular');
    assert.equal((await bruno.post(`/v1/familias/${ids.familia}/titularidad`, { usuarioId: ids.ana })).estado, 204);

    const aMenor = await ana.post(`/v1/familias/${ids.familia}/titularidad`, { usuarioId: ids.cami });
    assert.equal(aMenor.estado, 422);
  });
});

describe('emancipación', () => {
  it('no antes de los 13 años', async () => {
    const r = await ana.post(`/v1/familias/${ids.familia}/dependientes/${ids.cami}/emancipacion`, { email: 'cami@ejemplo.test' });
    assert.equal(r.cuerpo.codigo, 'edad_insuficiente');
  });

  it('el dependiente pasa a tener cuenta propia y conserva su historia', async () => {
    const inv = await ana.post(`/v1/familias/${ids.familia}/dependientes/${ids.leo}/emancipacion`, { email: 'leo@ejemplo.test' });
    assert.equal(inv.estado, 201);
    assert.equal(inv.cuerpo.emancipacion, true);

    const recibidas = await leo.get('/v1/invitaciones/recibidas');
    assert.equal(recibidas.cuerpo[0].emancipacion, true);

    const sinConsentir = await leo.post('/v1/invitaciones/aceptar', { invitacionId: inv.cuerpo.id });
    assert.equal(sinConsentir.cuerpo.codigo, 'consentimientos_faltantes');

    const r = await leo.post('/v1/invitaciones/aceptar', { invitacionId: inv.cuerpo.id, consentimientos });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.rol, 'miembro');

    const yo = await leo.get('/v1/cuentas/yo');
    assert.equal(yo.cuerpo.id, ids.leo);
    assert.equal(yo.cuerpo.tipoCuenta, 'autonoma');
    assert.equal(yo.cuerpo.familias[0].rol, 'miembro');
  });

  it('menor de 16: sus custodios conservan acceso hasta que los cumple', async () => {
    const permisos = await entorno.sql(
      `select beneficiario_usuario_id as b, alcance, incluye_reservados as r, vigente_hasta::date::text as hasta
         from identidad.permisos_acceso where sujeto_usuario_id = $1 order by 1`,
      [ids.leo],
    );
    assert.deepEqual(
      permisos.map((p) => p.b).sort(),
      [ids.ana, ids.bruno].sort(),
    );
    assert.ok(permisos.every((p) => p.alcance === 'lectura_escritura' && p.r === false && p.hasta === '2028-03-10'));

    const consentimientosLeo = await entorno.sql(
      `select otorgado_por_usuario_id = usuario_id as propio, revocado_en is null as vigente
         from identidad.consentimientos where usuario_id = $1`,
      [ids.leo],
    );
    assert.ok(consentimientosLeo.every((c) => c.propio === c.vigente), 'solo quedan vigentes los propios');

    const recibidos = await ana.get('/v1/permisos');
    assert.equal(recibidos.cuerpo.recibidos.length, 1);
  });
});

describe('permisos de acceso', () => {
  it('el custodio comparte la historia de un dependiente', async () => {
    const r = await ana.post('/v1/permisos', { sujetoUsuarioId: ids.cami, emailBeneficiario: 'eve@ejemplo.test' });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.alcance, 'lectura');
    ids.permiso = r.cuerpo.id;

    assert.equal((await eve.get('/v1/permisos')).cuerpo.recibidos.length, 1);
    const otorgadosBruno = (await bruno.get('/v1/permisos')).cuerpo.otorgados;
    assert.ok(otorgadosBruno.some((p: { id: string }) => p.id === ids.permiso), 'el otro custodio también lo ve');

    const duplicado = await ana.post('/v1/permisos', { sujetoUsuarioId: ids.cami, emailBeneficiario: 'eve@ejemplo.test' });
    assert.equal(duplicado.cuerpo.codigo, 'permiso_vigente_existente');
  });

  it('nadie otorga acceso a datos ajenos', async () => {
    const r = await eve.post('/v1/permisos', { sujetoUsuarioId: ids.cami, emailBeneficiario: 'bruno@ejemplo.test' });
    assert.equal(r.estado, 403);
    const desconocido = await ana.post('/v1/permisos', { emailBeneficiario: 'nadie@ejemplo.test' });
    assert.equal(desconocido.cuerpo.codigo, 'beneficiario_no_encontrado');
  });

  it('el beneficiario puede renunciar', async () => {
    assert.equal((await eve.delete(`/v1/permisos/${ids.permiso}`)).estado, 204);
    assert.equal((await eve.delete(`/v1/permisos/${ids.permiso}`)).estado, 404);
  });
});

describe('consentimientos', () => {
  it('el opcional de IA se otorga, se revoca y se vuelve a otorgar', async () => {
    const todos = await consentimientosVigentes(publico, true);
    const soloIa = todos.filter((c) => c.tipo === 'procesamiento_ia');
    assert.equal((await ana.post('/v1/consentimientos', { consentimientos: soloIa })).estado, 204);
    assert.deepEqual((await ana.get('/v1/cuentas/yo')).cuerpo.consentimientosPendientes, []);

    assert.equal((await ana.delete('/v1/consentimientos/procesamiento_ia')).estado, 204);
    assert.equal((await ana.get('/v1/cuentas/yo')).cuerpo.consentimientosPendientes.length, 1);
    assert.equal((await ana.post('/v1/consentimientos', { consentimientos: soloIa })).estado, 204);
    assert.deepEqual((await ana.get('/v1/cuentas/yo')).cuerpo.consentimientosPendientes, []);
  });

  it('los obligatorios no se revocan sueltos y nadie actúa por otro', async () => {
    assert.equal((await ana.delete('/v1/consentimientos/datos_salud')).cuerpo.codigo, 'consentimiento_obligatorio');
    const ajeno = await eve.delete(`/v1/consentimientos/procesamiento_ia?usuarioId=${ids.cami}`);
    assert.equal(ajeno.estado, 403);
    assert.equal(ajeno.cuerpo.codigo, 'sin_representacion');
  });
});

describe('salida de la familia', () => {
  it('un integrante puede irse; el titular no sin transferir', async () => {
    assert.equal((await ana.delete(`/v1/familias/${ids.familia}/integrantes/${ids.ana}`)).cuerpo.codigo, 'transferir_titularidad_primero');
    assert.equal((await bruno.delete(`/v1/familias/${ids.familia}/integrantes/${ids.bruno}`)).estado, 204);
    assert.equal((await bruno.get(`/v1/familias/${ids.familia}`)).estado, 404);
  });
});

describe('pagos sin configurar (desarrollo)', () => {
  it('los pagos responden 503 y las notificaciones se rechazan', async () => {
    const r = await ana.post(`/v1/familias/${ids.familia}/suscripcion/pago`, {});
    assert.equal(r.estado, 503);
    assert.equal(r.cuerpo.codigo, 'pagos_no_configurados');
    const webhook = await publico.post('/v1/pagos/notificaciones/mercado-pago', { type: 'payment', data: { id: '1' } });
    assert.equal(webhook.estado, 401);
  });
});
