/**
 * E2E de suscripciones y paquetes de créditos con un proveedor de pagos falso:
 * checkout, notificaciones idempotentes, renovación, mora, cancelación,
 * compra de créditos y tareas de vencimiento.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';
import { PagosFalsos } from './apoyo/pagos-falsos.mts';

let entorno: Entorno;
let tita: Cliente, otto: Cliente, eve: Cliente, publico: Cliente;
const pagos = new PagosFalsos();
const ids: Record<string, string> = {};

async function notificar(tipo: string, recursoId: string, id = randomUUID()) {
  return publico.post('/v1/pagos/notificaciones/mercado-pago', { id, tipo, recursoId, firma: 'valida' });
}

/** Simula el paso del tiempo: corre hacia atrás los períodos de la familia. */
async function retroceder(familiaId: string, dias: number) {
  const intervalo = `${dias} days`;
  await entorno.sql(
    `update facturacion.suscripciones
        set periodo_actual_inicio = periodo_actual_inicio - $2::interval,
            periodo_actual_fin = periodo_actual_fin - $2::interval,
            prueba_hasta = prueba_hasta - $2::interval
      where familia_id = $1`,
    [familiaId, intervalo],
  );
  await entorno.sql(
    `update facturacion.saldos_ia
        set periodo_inicio = periodo_inicio - $2::interval, periodo_fin = periodo_fin - $2::interval
      where familia_id = $1`,
    [familiaId, intervalo],
  );
}

async function suscripcion(familiaId: string) {
  const [fila] = await entorno.sql(
    `select id, estado, proveedor_suscripcion_id, periodo_actual_fin, cancelar_al_fin_periodo
       from facturacion.suscripciones where familia_id = $1 order by creado_en desc limit 1`,
    [familiaId],
  );
  return fila;
}

async function registrarConFamilia(cliente: Cliente, nombre: string, plan: string) {
  const consentimientos = await consentimientosVigentes(publico);
  await cliente.post('/v1/registro', { nombre, apellido: 'Prueba', fechaNacimiento: '1980-01-01', consentimientos });
  const familia = await cliente.post('/v1/familias', { nombre: `Familia ${nombre}`, plan });
  assert.equal(familia.estado, 201);
  return familia.cuerpo.id as string;
}

before(async () => {
  const { PROVEEDOR_PAGOS } = await import('../dist/integraciones/pagos/puerto-pagos.js');
  entorno = await crearEntorno({ sobrescribir: [{ token: PROVEEDOR_PAGOS, valor: pagos }] });
  publico = entorno.cliente();
  tita = entorno.cliente({ sub: 'idp|tita', email: 'tita@ejemplo.test' });
  otto = entorno.cliente({ sub: 'idp|otto', email: 'otto@ejemplo.test' });
  eve = entorno.cliente({ sub: 'idp|eve', email: 'eve@ejemplo.test' });
  ids.familia = await registrarConFamilia(tita, 'Tita', 'familia');
  ids.familiaOtto = await registrarConFamilia(otto, 'Otto', 'individual');
});

after(() => entorno?.cerrar());

describe('suscripción con débito automático', () => {
  it('solo el titular inicia el pago; durante la prueba el primer débito es al terminarla', async () => {
    assert.equal((await otto.post(`/v1/familias/${ids.familia}/suscripcion/pago`, {})).estado, 404);

    const r = await tita.post(`/v1/familias/${ids.familia}/suscripcion/pago`, {});
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.urlPago, 'https://pagos.prueba/suscripcion/pre_1');

    const { pedido } = pagos.suscripciones.get('pre_1')!;
    const sus = await suscripcion(ids.familia);
    assert.equal(pedido.referencia, `suscripcion:${sus.id}`);
    assert.equal(pedido.emailPagador, 'tita@ejemplo.test');
    assert.equal(pedido.moneda, 'ARS');
    assert.equal(pedido.inicio.getTime(), new Date(sus.periodo_actual_fin).getTime());
  });

  it('rechaza notificaciones sin firma válida', async () => {
    const r = await publico.post('/v1/pagos/notificaciones/mercado-pago', { id: 'x', tipo: 'suscripcion', recursoId: 'pre_1' });
    assert.equal(r.estado, 401);
    assert.equal(r.cuerpo.codigo, 'firma_invalida');
  });

  it('la autorización vincula el medio de pago', async () => {
    pagos.suscripciones.get('pre_1')!.estado = 'autorizada';
    assert.equal((await notificar('suscripcion', 'pre_1')).estado, 200);
    assert.equal((await suscripcion(ids.familia)).proveedor_suscripcion_id, 'pre_1');

    const detalle = await tita.get(`/v1/familias/${ids.familia}`);
    assert.equal(detalle.cuerpo.suscripcion.medioDePagoCargado, true);
    const otra = await tita.post(`/v1/familias/${ids.familia}/suscripcion/pago`, {});
    assert.equal(otra.cuerpo.codigo, 'medio_de_pago_ya_cargado');
  });

  it('el débito aprobado al fin de la prueba activa la suscripción y abre el período (una sola vez)', async () => {
    await retroceder(ids.familia, 15);
    pagos.cobros.set('ap_1', { id: 'ap_1', suscripcionId: 'pre_1', estado: 'aprobado', monto: '15000.00', moneda: 'ARS' });

    assert.equal((await notificar('cobro_suscripcion', 'ap_1', 'evento-1')).estado, 200);
    const activa = await suscripcion(ids.familia);
    assert.equal(activa.estado, 'activa');

    // Reintento de la misma notificación y otra notificación del mismo débito: sin efecto.
    await notificar('cobro_suscripcion', 'ap_1', 'evento-1');
    await notificar('cobro_suscripcion', 'ap_1', 'evento-2');
    const despues = await suscripcion(ids.familia);
    assert.equal(new Date(despues.periodo_actual_fin).getTime(), new Date(activa.periodo_actual_fin).getTime());

    const [evento] = await entorno.sql(`select intentos, procesado_en from facturacion.eventos_pago where evento_id = 'evento-1'`);
    assert.equal(evento.intentos, 1);
    assert.ok(evento.procesado_en);
    const [{ n }] = await entorno.sql(`select count(*)::int as n from facturacion.cobros_suscripcion where estado = 'aprobado'`);
    assert.equal(n, 1);

    const yo = await tita.get('/v1/cuentas/yo');
    assert.equal(yo.cuerpo.familias[0].estadoSuscripcion, 'activa');
    assert.equal(yo.cuerpo.familias[0].creditosDisponibles, 1500);
  });

  it('un débito rechazado vencido el período deja la suscripción en mora; el reintento aprobado la recupera', async () => {
    await retroceder(ids.familia, 31);
    pagos.cobros.set('ap_2', { id: 'ap_2', suscripcionId: 'pre_1', estado: 'rechazado', monto: '15000.00', moneda: 'ARS' });
    await notificar('cobro_suscripcion', 'ap_2');
    assert.equal((await suscripcion(ids.familia)).estado, 'en_mora');

    pagos.cobros.get('ap_2')!.estado = 'aprobado';
    await notificar('cobro_suscripcion', 'ap_2');
    assert.equal((await suscripcion(ids.familia)).estado, 'activa');
  });

  it('el débito puede llegar antes que la autorización', async () => {
    const r = await otto.post(`/v1/familias/${ids.familiaOtto}/suscripcion/pago`, {});
    const preId = r.cuerpo.urlPago.split('/').pop();
    pagos.suscripciones.get(preId)!.estado = 'autorizada';
    pagos.cobros.set('ap_3', { id: 'ap_3', suscripcionId: preId, estado: 'pendiente', monto: '9000.00', moneda: 'ARS' });

    assert.equal((await notificar('cobro_suscripcion', 'ap_3')).estado, 200);
    const sus = await suscripcion(ids.familiaOtto);
    assert.equal(sus.proveedor_suscripcion_id, preId);
    assert.equal(sus.estado, 'prueba');
  });

  it('si la notificación no se puede aplicar, responde 500 y queda registrada para el reintento', async () => {
    const r = await notificar('cobro_suscripcion', 'ap_inexistente', 'evento-fallido');
    assert.equal(r.estado, 500);
    const [evento] = await entorno.sql(`select procesado_en, ultimo_error from facturacion.eventos_pago where evento_id = 'evento-fallido'`);
    assert.equal(evento.procesado_en, null);
    assert.match(evento.ultimo_error, /inexistente/);
  });

  it('cancelar: primero en el proveedor, efectiva al fin del período', async () => {
    assert.equal((await tita.post(`/v1/familias/${ids.familia}/suscripcion/cancelacion`)).estado, 204);
    assert.deepEqual(pagos.cancelaciones, ['pre_1']);
    assert.equal((await suscripcion(ids.familia)).cancelar_al_fin_periodo, true);
    assert.equal((await tita.post(`/v1/familias/${ids.familia}/suscripcion/cancelacion`)).cuerpo.codigo, 'sin_suscripcion_cancelable');
  });
});

describe('paquetes de créditos', () => {
  it('catálogo público', async () => {
    const r = await publico.get('/v1/paquetes-creditos');
    assert.deepEqual(r.cuerpo.map((p: { codigo: string }) => p.codigo), ['extra_500', 'extra_2000']);
  });

  it('el pago aprobado acredita los créditos en el período en curso', async () => {
    const compra = await tita.post(`/v1/familias/${ids.familia}/compras-creditos`, { paquete: 'extra_500' });
    assert.equal(compra.estado, 201);
    assert.equal(pagos.preferencias.at(-1)!.pedido.referencia, `compra:${compra.cuerpo.compraId}`);

    pagos.pagos.set('pay_1', { id: 'pay_1', referencia: `compra:${compra.cuerpo.compraId}`, estado: 'aprobado' });
    await notificar('pago', 'pay_1');
    const yo = await tita.get('/v1/cuentas/yo');
    assert.equal(yo.cuerpo.familias[0].creditosDisponibles, 2000);
  });

  it('el pago rechazado deja la compra rechazada', async () => {
    const compra = await tita.post(`/v1/familias/${ids.familia}/compras-creditos`, { paquete: 'extra_2000' });
    pagos.pagos.set('pay_2', { id: 'pay_2', referencia: `compra:${compra.cuerpo.compraId}`, estado: 'rechazado' });
    await notificar('pago', 'pay_2');
    const [fila] = await entorno.sql(`select estado from facturacion.compras_creditos where id = $1`, [compra.cuerpo.compraId]);
    assert.equal(fila.estado, 'rechazada');
    assert.equal((await tita.post(`/v1/familias/${ids.familia}/compras-creditos`, { paquete: 'no_existe' })).estado, 422);
  });
});

describe('vencimientos y nueva suscripción', () => {
  it('la tarea de vencimientos cierra la suscripción cancelada al terminar el período', async () => {
    await retroceder(ids.familia, 40);
    const { TareasProgramadasService } = await import('../dist/nucleo/tareas/tareas-programadas.service.js');
    const resultado = await entorno.obtener<{ ejecutarTodas(): Promise<Record<string, number | null>> }>(TareasProgramadasService).ejecutarTodas();
    assert.ok((resultado.vencer_suscripciones ?? 0) >= 1);
    assert.equal((await suscripcion(ids.familia)).estado, 'cancelada');
    // La historia y la cuenta siguen accesibles sin suscripción.
    assert.equal((await tita.get('/v1/cuentas/yo')).estado, 200);
  });

  it('volver a suscribirse exige elegir plan y empieza pendiente de pago', async () => {
    assert.equal((await tita.post(`/v1/familias/${ids.familia}/suscripcion/pago`, {})).cuerpo.codigo, 'plan_requerido');
    const r = await tita.post(`/v1/familias/${ids.familia}/suscripcion/pago`, { plan: 'familia' });
    assert.equal(r.estado, 201);
    assert.equal((await suscripcion(ids.familia)).estado, 'pendiente_pago');
    const preId = r.cuerpo.urlPago.split('/').pop();
    assert.equal(pagos.suscripciones.get(preId)!.pedido.inicio, null);
  });

  it('una autorización para una suscripción que ya no está vigente se cancela en el proveedor', async () => {
    ids.familiaEve = await registrarConFamilia(eve, 'Eve', 'individual');
    const r = await eve.post(`/v1/familias/${ids.familiaEve}/suscripcion/pago`, {});
    const preId = r.cuerpo.urlPago.split('/').pop();
    await entorno.sql(`update facturacion.suscripciones set estado = 'expirada' where familia_id = $1`, [ids.familiaEve]);

    pagos.suscripciones.get(preId)!.estado = 'autorizada';
    assert.equal((await notificar('suscripcion', preId)).estado, 200);
    assert.ok(pagos.cancelaciones.includes(preId));
  });
});
