/**
 * E2E del Módulo D: base de alimentos, análisis determinístico personalizado,
 * lectura de etiquetas y estimación de platos con IA (proveedor falso, con
 * créditos reales), base comunitaria (altas, confirmaciones, propuestas y
 * votos) y diario nutricional.
 *
 * Usa el diccionario de referencia (semilla 003) y las fichas de
 * demostración (semilla de desarrollo 920).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { PROVEEDOR_VISION } from '../dist/integraciones/vision/puerto-vision.js';
import { type Cliente, consentimientosVigentes, crearEntorno, type Entorno } from './apoyo/entorno.mts';
import { VisionFalsa } from './apoyo/vision-falsa.mts';

const ZONA = 'America/Argentina/Buenos_Aires';
const GTIN = {
  galletitas: '2010000000014',
  galletasArroz: '2010000000021',
  yogur: '2010000000038',
  salsa: '2010000000052',
  alfajor: '2010000000069',
  agua: '2010000000076',
};

let entorno: Entorno;
let ana: Cliente, beto: Cliente, dani: Cliente, eva: Cliente, fede: Cliente, publico: Cliente;
const vision = new VisionFalsa();
const ids: Record<string, string> = {};

const historia = (usuarioId: string) => `/v1/historias/${usuarioId}`;
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());

async function registrar(cliente: Cliente, nombre: string, incluirIa = false) {
  const consentimientos = await consentimientosVigentes(publico, incluirIa);
  const r = await cliente.post('/v1/registro', { nombre, apellido: 'Prueba', fechaNacimiento: '1985-05-02', consentimientos });
  assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
  return (await cliente.get('/v1/cuentas/yo')).cuerpo.id as string;
}

// --- Imágenes -----------------------------------------------------------------
const segmentoJpeg = (marcador: number, contenido: Buffer) => {
  const cabecera = Buffer.from([0xff, marcador, 0, 0]);
  cabecera.writeUInt16BE(contenido.length + 2, 2);
  return Buffer.concat([cabecera, contenido]);
};

/** JPEG mínimo con EXIF (ubicación y teléfono) que tiene que desaparecer antes de llegar al proveedor. */
const fotoConExif = (marca = 'datos') =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segmentoJpeg(0xe0, Buffer.from('JFIF\0\x01\x01', 'latin1')),
    segmentoJpeg(0xe1, Buffer.from('Exif\0\0GPS -34.6037,-58.3816 Telefono de Ana', 'latin1')),
    segmentoJpeg(0xdb, Buffer.alloc(65, 1)),
    Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from(marca, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);

const jpeg = (marca?: string) => ({ datos: fotoConExif(marca), tipo: 'image/jpeg', nombre: 'etiqueta.jpg' });

// --- Respuestas del modelo (lo que devolvería Claude con el esquema) ------------
const tabla = (base: '100' | 'porcion', valores: Record<string, number>) => ({
  base,
  valores: {
    energia_kcal: null,
    carbohidratos_g: null,
    azucares_g: null,
    azucares_agregados_g: null,
    proteinas_g: null,
    grasas_totales_g: null,
    grasas_saturadas_g: null,
    grasas_trans_g: null,
    fibra_g: null,
    sodio_mg: null,
    potasio_mg: null,
    fosforo_mg: null,
    ...valores,
  },
});

const lecturaAlfajor = (extra: Record<string, unknown> = {}) => ({
  legible: true,
  gtin: null,
  nombre: 'Alfajor Triple Demo',
  marca: 'Demo',
  es_liquido: false,
  porcion: { cantidad: 50, unidad: 'g', descripcion: '1 alfajor' },
  ingredientes:
    'Harina de trigo, azúcar, dulce de leche (leche, azúcar, jarabe de glucosa), grasa vegetal, cacao, sal. Puede contener trazas de maní.',
  alergenos: ['gluten', 'leche'],
  trazas: ['mani'],
  sin_tacc: false,
  sellos: ['exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_calorias'],
  tabla: tabla('porcion', {
    energia_kcal: 220,
    carbohidratos_g: 31,
    azucares_g: 19,
    azucares_agregados_g: 17,
    proteinas_g: 2.5,
    grasas_totales_g: 9.5,
    grasas_saturadas_g: 4.5,
    grasas_trans_g: 0,
    fibra_g: 1,
    sodio_mg: 90,
  }),
  confianza: 0.93,
  problemas: [],
  ...extra,
});

/** El dorso de las galletitas de la semilla, con otro valor de sodio (reformulación). */
const lecturaGalletitas = (sodio: number, extra: Record<string, unknown> = {}) => ({
  legible: true,
  gtin: GTIN.galletitas,
  nombre: 'Galletitas Dulces Demo',
  marca: 'Demo',
  es_liquido: false,
  porcion: { cantidad: 30, unidad: 'g', descripcion: '3 galletitas' },
  ingredientes:
    'Harina de trigo enriquecida, azúcar, jarabe de maíz de alta fructosa, aceite vegetal, dextrosa, sal, leudantes químicos (bicarbonato de sodio), emulsionante (lecitina de soja). Puede contener trazas de leche.',
  alergenos: ['gluten', 'soja'],
  trazas: ['leche'],
  sin_tacc: false,
  sellos: ['exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_sodio', 'exceso_calorias'],
  tabla: tabla('100', {
    energia_kcal: 460,
    carbohidratos_g: 70,
    azucares_g: 28,
    azucares_agregados_g: 25,
    proteinas_g: 7,
    grasas_totales_g: 17,
    grasas_saturadas_g: 8,
    grasas_trans_g: 0,
    fibra_g: 2,
    sodio_mg: sodio,
  }),
  confianza: 0.95,
  problemas: [],
  ...extra,
});

const rango = (min: number, max: number) => ({ min, max });
const nutrientesPlato = (sodio: [number, number]) => ({
  energia: rango(350, 480),
  carbohidratos: rango(15, 25),
  azucares: rango(1, 2),
  proteinas: rango(30, 40),
  grasas_totales: rango(18, 28),
  grasas_saturadas: rango(4, 7),
  fibra: rango(1, 2),
  sodio: rango(...sodio),
});

const estimacionPlato = {
  es_comida: true,
  alimentos: [
    {
      nombre: 'Milanesa de carne',
      porcion: '1 milanesa mediana',
      gramos: rango(150, 200),
      ingredientes_probables: ['carne', 'pan rallado', 'huevo', 'aceite'],
      nutrientes: nutrientesPlato([500, 700]),
    },
    {
      nombre: 'Papas fritas',
      porcion: '1 porción',
      gramos: rango(120, 160),
      ingredientes_probables: ['papa', 'aceite', 'sal'],
      nutrientes: nutrientesPlato([300, 500]),
    },
  ],
  reemplazos: [
    { en_lugar_de: 'Papas fritas', sugerencia: 'Ensalada de hojas verdes', mejoras: ['menos_calorias', 'mas_fibra'], motivo: 'Menos fritura.' },
    { en_lugar_de: 'Papas fritas', sugerencia: 'Puré de calabaza sin sal', mejoras: ['menos_sodio'], motivo: 'Menos sodio.' },
    {
      en_lugar_de: 'Milanesa de carne',
      sugerencia: 'Milanesa al horno con pan rallado integral',
      mejoras: ['menos_grasas_saturadas'],
      motivo: 'Sin fritura.',
    },
  ],
  confianza: 0.7,
  problemas: [],
};

const consumo = async (solicitudId: string) =>
  (
    await entorno.sql(
      'select estado, funcionalidad, creditos_cobrados, motivo_liberacion from facturacion.consumo_ia_log where solicitud_id = $1',
      [solicitudId],
    )
  )[0];
const ultimaSolicitud = () => vision.solicitudes.at(-1)!;
const cantidadConsumos = async () => Number((await entorno.sql('select count(*) as n from facturacion.consumo_ia_log'))[0].n);

before(async () => {
  entorno = await crearEntorno({ sobrescribir: [{ token: PROVEEDOR_VISION, valor: vision }] });
  publico = entorno.cliente();
  ana = entorno.cliente({ sub: 'idp|ana', email: 'ana@ejemplo.test' });
  beto = entorno.cliente({ sub: 'idp|beto', email: 'beto@ejemplo.test' });
  dani = entorno.cliente({ sub: 'idp|dani', email: 'dani@ejemplo.test' });
  eva = entorno.cliente({ sub: 'idp|eva', email: 'eva@ejemplo.test' });
  fede = entorno.cliente({ sub: 'idp|fede', email: 'fede@ejemplo.test' });

  // Ana: titular con consentimiento para IA, celiaquía (evita trazas) e hipertensión (sodio ≤ 2000 mg/día).
  ids.ana = await registrar(ana, 'Ana', true);
  ids.familia = (await ana.post('/v1/familias', { nombre: 'Familia de Ana', plan: 'familia' })).cuerpo.id;
  assert.equal((await ana.put(`${historia(ids.ana)}/cronicidad/celiaquia`, {})).estado, 200);
  assert.equal((await ana.put(`${historia(ids.ana)}/cronicidad/hipertension`, {})).estado, 200);
  // Cami: hija dependiente, sin consentimiento para IA.
  const cami = await ana.post(`/v1/familias/${ids.familia}/dependientes`, {
    nombre: 'Cami',
    apellido: 'Prueba',
    fechaNacimiento: '2016-07-20',
    parentesco: 'hijo_a',
    consentimientos: await consentimientosVigentes(publico),
  });
  ids.cami = cami.cuerpo.usuarioId;

  // Beto: lectura y escritura sobre la historia de Ana (sin datos reservados) y sin familia propia.
  ids.beto = await registrar(beto, 'Beto');
  assert.equal((await ana.post('/v1/permisos', { emailBeneficiario: 'beto@ejemplo.test', alcance: 'lectura_escritura' })).estado, 201);
  // Dani y Fede: sin relación con Ana. Eva: su propia familia y consentimiento para IA.
  ids.dani = await registrar(dani, 'Dani');
  ids.fede = await registrar(fede, 'Fede');
  ids.eva = await registrar(eva, 'Eva', true);
  assert.equal((await eva.post('/v1/familias', { nombre: 'Familia de Eva', plan: 'familia' })).estado, 201);
});

after(() => entorno?.cerrar());

describe('base de alimentos', () => {
  it('requiere sesión', async () => {
    assert.equal((await publico.get(`/v1/nutricion/productos?gtin=${GTIN.galletitas}`)).estado, 401);
  });

  it('busca por código de barras (también con ceros adelante) y por nombre con errores de tipeo', async () => {
    const r = await ana.get(`/v1/nutricion/productos?gtin=${GTIN.galletitas}`);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.length, 1);
    const g = r.cuerpo[0];
    ids.galletitas = g.id;
    assert.equal(g.nombre, 'Galletitas Dulces Demo');
    assert.equal(g.porcionCantidad, 30);
    assert.deepEqual(g.alergenos, ['gluten', 'soja']);
    assert.equal(g.nutrientes.sodio, 380);
    assert.equal(g.estado, 'verificado');
    assert.equal(g.fuente, 'semilla');
    assert.equal(g.atribucion, null);
    assert.equal((await ana.get(`/v1/nutricion/productos?gtin=0${GTIN.galletitas}`)).cuerpo[0].id, g.id);

    const tipeo = await ana.get('/v1/nutricion/productos?q=galetitas%20dulces');
    assert.equal(tipeo.cuerpo[0].id, g.id);
    assert.deepEqual((await ana.get(`/v1/nutricion/productos?gtin=${GTIN.alfajor}`)).cuerpo, []);

    assert.equal((await ana.get('/v1/nutricion/productos?gtin=2010000000015')).estado, 422);
    assert.equal((await ana.get('/v1/nutricion/productos')).estado, 422);
    assert.equal((await ana.get(`/v1/nutricion/productos?q=galletitas&gtin=${GTIN.galletitas}`)).estado, 422);
    assert.equal((await ana.get(`/v1/nutricion/productos/${g.id}`)).cuerpo.gtin, GTIN.galletitas);
    assert.equal((await ana.get('/v1/nutricion/productos/00000000-0000-4000-8000-000000000000')).cuerpo.codigo, 'producto_no_encontrado');
  });
});

describe('análisis sin IA (código de barras o ficha a mano)', () => {
  const analizar = (cliente: Cliente, usuarioId: string, cuerpo: unknown) =>
    cliente.post(`${historia(usuarioId)}/nutricion/analisis`, cuerpo);

  it('galletitas para Ana: evitar por el gluten, con azúcares ocultos y lo que aporta una porción de sodio', async () => {
    const r = await analizar(ana, ids.ana, { gtin: GTIN.galletitas });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    const { producto, analisis } = r.cuerpo;
    assert.equal(producto.id, ids.galletitas);
    assert.equal(analisis.veredicto, 'evitar');
    assert.deepEqual(analisis.alertas[0], {
      nivel: 'evitar',
      codigo: 'contiene_ingrediente_evitado',
      mensaje: 'Contiene gluten: harina de trigo.',
      ingrediente: 'gluten',
      terminos: ['harina de trigo'],
      patologias: ['celiaquia'],
      medicamentos: [],
    });
    assert.deepEqual(analisis.azucaresAgregados.ocultos, ['jarabe de maíz de alta fructosa', 'dextrosa']);
    assert.deepEqual(analisis.ingredientes.trazas, [{ ingrediente: 'lactosa', terminos: ['leche'] }]);
    assert.deepEqual(analisis.sellos.calculados, analisis.sellos.declarados);
    assert.deepEqual(analisis.limites, [
      { nutriente: 'sodio', unidad: 'mg', maximo: 2000, aporte: 114, porcentaje: 6, patologias: ['hipertension'], medicamentos: [] },
    ]);
  });

  it('galletas de arroz "Sin TACC": aptas; la salsa barbacoa tiene gluten por la malta', async () => {
    assert.equal((await analizar(ana, ids.ana, { gtin: GTIN.galletasArroz })).cuerpo.analisis.veredicto, 'apto');
    const salsa = (await analizar(ana, ids.ana, { gtin: GTIN.salsa })).cuerpo.analisis;
    assert.equal(salsa.veredicto, 'evitar');
    assert.deepEqual(salsa.alertas[0].terminos, ['extracto de malta']);
  });

  it('ficha cargada a mano: sin el logo "Sin TACC", precaución para una persona celíaca', async () => {
    const r = await analizar(ana, ids.ana, {
      ficha: { ingredientes: 'Harina de arroz, azúcar, sal.', nutrientes: { energia: 380, sodio: 250 }, porcionCantidad: 20 },
    });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.producto, null);
    assert.equal(r.cuerpo.analisis.veredicto, 'precaucion');
    assert.equal(r.cuerpo.analisis.alertas[0].codigo, 'sin_certificacion_sin_tacc');
  });

  it('Beto analiza para Ana (queda en el registro de accesos); Dani no ve la historia; producto desconocido 404', async () => {
    const r = await analizar(beto, ids.ana, { productoId: ids.galletitas });
    assert.equal(r.cuerpo.analisis.veredicto, 'evitar');
    const accesos = await entorno.sql(
      `select resultado, detalle->>'recurso' as recurso, recurso_id from trazabilidad.registro_accesos
        where actor_usuario_id = $1 order by ocurrido_en desc limit 1`,
      [ids.beto],
    );
    assert.deepEqual(accesos[0], { resultado: 'permitido', recurso: 'nutricion.analisis', recurso_id: ids.galletitas });

    assert.equal((await analizar(dani, ids.ana, { gtin: GTIN.galletitas })).cuerpo.codigo, 'historia_no_encontrada');
    const desconocido = await analizar(ana, ids.ana, { gtin: GTIN.alfajor });
    assert.equal(desconocido.estado, 404);
    assert.equal(desconocido.cuerpo.codigo, 'producto_no_encontrado');
    assert.equal((await analizar(ana, ids.ana, { gtin: GTIN.galletitas, productoId: ids.galletitas })).estado, 422);
  });
});

describe('lectura de etiquetas con IA', () => {
  const leer = (cliente: Cliente, usuarioId: string, archivo?: Parameters<Cliente['postArchivo']>[1], gtin?: string) =>
    cliente.postArchivo(`${historia(usuarioId)}/nutricion/etiquetas${gtin ? `?gtin=${gtin}` : ''}`, archivo);

  it('controles previos sin reservar créditos: foto faltante o inválida, consentimiento y suscripción', async () => {
    const antes = await cantidadConsumos();
    const sinFoto = await leer(ana, ids.ana);
    assert.equal(sinFoto.estado, 422);
    assert.equal(sinFoto.cuerpo.codigo, 'imagen_requerida');
    const gif = await leer(ana, ids.ana, { datos: Buffer.from('GIF89a.....'), tipo: 'image/gif' });
    assert.equal(gif.cuerpo.codigo, 'imagen_formato_no_admitido');
    const grande = await leer(ana, ids.ana, { datos: Buffer.alloc(3_600_000, 0xff), tipo: 'image/jpeg' });
    assert.equal(grande.estado, 413);

    // Cami no tiene consentimiento para IA.
    const cami = await leer(ana, ids.cami, jpeg());
    assert.equal(cami.estado, 403);
    assert.equal(cami.cuerpo.codigo, 'consentimiento_ia_requerido');
    // Beto puede ver la historia de Ana, pero no integra ninguna familia que pague.
    const beto402 = await leer(beto, ids.ana, jpeg());
    assert.equal(beto402.estado, 402);
    assert.equal(beto402.cuerpo.codigo, 'suscripcion_no_habilitada');
    assert.equal((await leer(dani, ids.ana, jpeg())).estado, 404);
    assert.equal((await leer(ana, ids.ana, jpeg(), '2010000000015')).estado, 422);

    assert.equal(await cantidadConsumos(), antes);
    assert.equal(vision.solicitudes.length, 0);
  });

  it('producto nuevo: análisis personalizado, cobro real y alta provisoria en la base comunitaria', async () => {
    vision.responder(lecturaAlfajor());
    const r = await leer(ana, ids.ana, jpeg(), GTIN.alfajor);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));

    // Al proveedor solo viajó la imagen depurada y las instrucciones fijas.
    const solicitud = ultimaSolicitud();
    const enviado = solicitud.imagen.datos.toString('latin1');
    assert.ok(!enviado.includes('GPS') && !enviado.includes('Exif') && !enviado.includes('Ana'));
    assert.ok(enviado.includes('datos'));
    assert.doesNotMatch(solicitud.instrucciones, /Ana|celiaqu|hipertens/i);
    assert.ok(!JSON.stringify(solicitud).includes(ids.ana));

    const { lectura, producto, analisis, comunidad, creditosCobrados } = r.cuerpo;
    assert.equal(lectura.gtin, GTIN.alfajor);
    assert.deepEqual(lectura.ficha.nutrientes, {
      energia: 440,
      carbohidratos: 62,
      azucares: 38,
      azucares_agregados: 34,
      proteinas: 5,
      grasas_totales: 19,
      grasas_saturadas: 9,
      grasas_trans: 0,
      fibra: 2,
      sodio: 180,
    });
    assert.equal(producto, null);
    assert.equal(analisis.veredicto, 'evitar');
    assert.deepEqual(analisis.sellos.calculados, lecturaAlfajor().sellos);
    assert.deepEqual(analisis.azucaresAgregados.ocultos, ['dulce de leche', 'jarabe de glucosa']);
    assert.equal(comunidad.accion, 'alta');
    // 2000 tokens de entrada (3) + 500 de salida (3) + 1 imagen (1), tarifa demo.
    assert.equal(creditosCobrados, 7);
    assert.deepEqual(await consumo(solicitud.solicitudId), {
      estado: 'confirmado',
      funcionalidad: 'ocr_etiqueta',
      creditos_cobrados: 7,
      motivo_liberacion: null,
    });

    const alta = (await ana.get(`/v1/nutricion/productos?gtin=${GTIN.alfajor}`)).cuerpo[0];
    ids.alfajor = alta.id;
    assert.equal(alta.id, comunidad.productoId);
    assert.equal(alta.fuente, 'comunidad');
    assert.equal(alta.estado, 'provisorio');
    assert.equal(alta.confirmaciones, 1);
    assert.equal(alta.nombre, 'Alfajor Triple Demo');
  });

  it('otra persona lee el mismo envase: confirma la ficha, que queda verificada', async () => {
    vision.responder(lecturaAlfajor({ confianza: 0.88 }));
    const r = await leer(eva, ids.eva, jpeg(), GTIN.alfajor);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual(r.cuerpo.comunidad, { accion: 'confirmacion', productoId: ids.alfajor, version: 1 });
    assert.equal(r.cuerpo.analisis.veredicto, 'apto', 'Eva no tiene restricciones');
    const producto = (await eva.get(`/v1/nutricion/productos/${ids.alfajor}`)).cuerpo;
    assert.equal(producto.estado, 'verificado');
    assert.equal(producto.confirmaciones, 2);
  });

  it('un envase que difiere de la ficha abre una propuesta; otra lectura igual la vota; un voto más la acepta', async () => {
    vision.responder(lecturaGalletitas(450));
    const r = await leer(ana, ids.ana, jpeg(), GTIN.galletitas);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.comunidad.accion, 'propuesta');
    ids.propuestaSodio = r.cuerpo.comunidad.propuestaId;
    // El análisis usa lo que dice el envase que tiene en la mano.
    assert.equal(r.cuerpo.analisis.nutrientes.cada100.sodio, 450);
    assert.equal(r.cuerpo.producto.nutrientes.sodio, 380);

    const pendientes = (await fede.get(`/v1/nutricion/propuestas?gtin=${GTIN.galletitas}`)).cuerpo;
    assert.equal(pendientes.length, 1);
    assert.equal(pendientes[0].id, ids.propuestaSodio);
    assert.deepEqual(pendientes[0].diferencias, ['nutrientes.sodio']);
    assert.equal(pendientes[0].origen, 'lectura_ia');
    assert.equal(pendientes[0].confianzaIa, 0.95);
    assert.equal(pendientes[0].propia, false);
    assert.equal('autorUsuarioId' in pendientes[0], false, 'no se revela quién propuso');
    assert.deepEqual((await ana.get('/v1/nutricion/propuestas')).cuerpo, [], 'las propias no se listan para votar');

    vision.responder(lecturaGalletitas(452));
    const voto = await leer(eva, ids.eva, jpeg(), GTIN.galletitas);
    assert.deepEqual(voto.cuerpo.comunidad, { accion: 'voto', propuestaId: ids.propuestaSodio, estado: 'pendiente' });

    const aceptada = await fede.post(`/v1/nutricion/propuestas/${ids.propuestaSodio}/votos`, { aFavor: true });
    assert.equal(aceptada.estado, 201, JSON.stringify(aceptada.cuerpo));
    assert.equal(aceptada.cuerpo.estado, 'aceptada');
    assert.equal(aceptada.cuerpo.votosAFavor, 2);
    assert.equal(aceptada.cuerpo.miVoto, true);

    const producto = (await fede.get(`/v1/nutricion/productos/${ids.galletitas}`)).cuerpo;
    assert.equal(producto.version, 2);
    assert.equal(producto.nutrientes.sodio, 450);
    assert.equal(producto.nutrientes.energia, 460, 'lo no observado se conserva');
    assert.equal(producto.estado, 'verificado', 'quien propuso y quienes votaron a favor confirman la versión nueva');
    assert.equal(producto.confirmaciones, 3);

    const tarde = await dani.post(`/v1/nutricion/propuestas/${ids.propuestaSodio}/votos`, { aFavor: false });
    assert.equal(tarde.estado, 409);
    assert.equal(tarde.cuerpo.codigo, 'propuesta_resuelta');
  });

  it('una lectura poco confiable se muestra y se cobra, pero no entra a la base', async () => {
    vision.responder(lecturaGalletitas(999, { confianza: 0.4 }));
    const r = await leer(ana, ids.ana, jpeg(), GTIN.galletitas);
    assert.equal(r.estado, 200);
    assert.deepEqual(r.cuerpo.comunidad, { accion: 'ninguna', motivo: 'lectura_no_concluyente' });
    assert.equal(r.cuerpo.creditosCobrados, 7);
    assert.deepEqual((await fede.get(`/v1/nutricion/propuestas?gtin=${GTIN.galletitas}`)).cuerpo, []);
  });

  it('una etiqueta ilegible o una respuesta fuera del esquema no se cobran', async () => {
    vision.responder({ ...lecturaAlfajor(), legible: false });
    const ilegible = await leer(ana, ids.ana, jpeg());
    assert.equal(ilegible.estado, 422);
    assert.equal(ilegible.cuerpo.codigo, 'etiqueta_ilegible');
    assert.equal((await consumo(ultimaSolicitud().solicitudId)).estado, 'liberado');

    vision.responder({ legible: true, ingredientes: 42 });
    const invalida = await leer(ana, ids.ana, jpeg());
    assert.equal(invalida.estado, 502);
    assert.equal(invalida.cuerpo.codigo, 'respuesta_ia_invalida');
    assert.equal((await consumo(ultimaSolicitud().solicitudId)).estado, 'liberado');
  });
});

describe('estimación de platos con IA', () => {
  it('estima el plato, avisa lo probable y personaliza los reemplazos', async () => {
    vision.responder(estimacionPlato);
    const r = await ana.postArchivo(`${historia(ids.ana)}/nutricion/platos`, jpeg('plato'));
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    const { estimacion, registroSugerido, creditosCobrados } = r.cuerpo;
    assert.equal(creditosCobrados, 8);
    assert.equal(estimacion.veredicto, 'precaucion');
    assert.deepEqual(
      estimacion.alertas.map((a: any) => a.codigo),
      ['probable_ingrediente_evitado', 'aporte_alto_limite_diario', 'estimacion_aproximada'],
    );
    assert.deepEqual(estimacion.total.sodio, { min: 800, max: 1200 });
    assert.deepEqual(
      estimacion.reemplazos.map((x: any) => x.sugerencia),
      ['Puré de calabaza sin sal', 'Ensalada de hojas verdes'],
      'sin el reemplazo con pan rallado; primero el que baja el sodio',
    );
    assert.deepEqual(registroSugerido, {
      origen: 'foto_plato',
      descripcion: 'Milanesa de carne, Papas fritas',
      nutrientes: estimacion.total,
    });
    ids.platoSugerido = JSON.stringify(registroSugerido);
    assert.equal((await consumo(ultimaSolicitud().solicitudId)).funcionalidad, 'vision_plato');
  });

  it('una foto sin comida no se cobra', async () => {
    vision.responder({ ...estimacionPlato, es_comida: false, alimentos: [] });
    const r = await ana.postArchivo(`${historia(ids.ana)}/nutricion/platos`, jpeg());
    assert.equal(r.estado, 422);
    assert.equal(r.cuerpo.codigo, 'imagen_sin_comida');
    assert.equal((await consumo(ultimaSolicitud().solicitudId)).estado, 'liberado');
  });
});

describe('base comunitaria: propuestas manuales y votos', () => {
  const fichaAgua = {
    nombre: 'Agua Saborizada Demo Pomelo',
    marca: 'Demo',
    esLiquido: true,
    porcionCantidad: 250,
    ingredientes: 'Agua, jugo concentrado de pomelo, acidulante, edulcorante (sucralosa).',
    nutrientes: { energia: 4, carbohidratos: 1, azucares: 1, sodio: 12 },
  };

  it('propuesta de un producto nuevo: pendiente, sin autor visible, sin voto propio ni duplicada', async () => {
    const r = await dani.post('/v1/nutricion/propuestas', { gtin: GTIN.agua, ficha: fichaAgua });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.accion, 'propuesta');
    const propuesta = r.cuerpo.propuesta;
    ids.propuestaAgua = propuesta.id;
    assert.equal(propuesta.estado, 'pendiente');
    assert.equal(propuesta.producto, null);
    assert.equal(propuesta.propia, true);
    assert.equal(propuesta.origen, 'manual');
    assert.equal(propuesta.ficha.esLiquido, true);
    assert.deepEqual(propuesta.observaciones, []);

    const propio = await dani.post(`/v1/nutricion/propuestas/${ids.propuestaAgua}/votos`, { aFavor: true });
    assert.equal(propio.estado, 422);
    assert.equal(propio.cuerpo.codigo, 'propuesta_propia');
    const duplicada = await dani.post('/v1/nutricion/propuestas', { gtin: GTIN.agua, ficha: { ...fichaAgua, nombre: 'Otra' } });
    assert.equal(duplicada.estado, 409);
    assert.equal(duplicada.cuerpo.codigo, 'propuesta_pendiente_existente');
  });

  it('con dos votos a favor se da de alta, verificada', async () => {
    const primero = await eva.post(`/v1/nutricion/propuestas/${ids.propuestaAgua}/votos`, { aFavor: true });
    assert.equal(primero.cuerpo.estado, 'pendiente');
    // Cambiar el voto mientras está pendiente.
    assert.equal((await eva.post(`/v1/nutricion/propuestas/${ids.propuestaAgua}/votos`, { aFavor: false })).cuerpo.votosEnContra, 1);
    assert.equal((await eva.post(`/v1/nutricion/propuestas/${ids.propuestaAgua}/votos`, { aFavor: true })).cuerpo.votosAFavor, 1);
    const aceptada = await fede.post(`/v1/nutricion/propuestas/${ids.propuestaAgua}/votos`, { aFavor: true });
    assert.equal(aceptada.cuerpo.estado, 'aceptada');

    const agua = (await dani.get(`/v1/nutricion/productos?gtin=${GTIN.agua}`)).cuerpo[0];
    ids.agua = agua.id;
    assert.equal(agua.nombre, 'Agua Saborizada Demo Pomelo');
    assert.equal(agua.estado, 'verificado');
    assert.equal(agua.confirmaciones, 3);
  });

  it('una propuesta igual a la ficha vigente cuenta como confirmación; con dos votos en contra se rechaza', async () => {
    const igual = await beto.post('/v1/nutricion/propuestas', { gtin: GTIN.agua, ficha: fichaAgua });
    assert.equal(igual.estado, 201, JSON.stringify(igual.cuerpo));
    assert.equal(igual.cuerpo.accion, 'confirmacion');
    assert.equal(igual.cuerpo.producto.confirmaciones, 4);

    const cambio = await beto.post('/v1/nutricion/propuestas', {
      gtin: GTIN.agua,
      ficha: { ...fichaAgua, nutrientes: { ...fichaAgua.nutrientes, sodio: 900 } },
    });
    assert.equal(cambio.cuerpo.accion, 'propuesta');
    assert.deepEqual(cambio.cuerpo.propuesta.diferencias, ['nutrientes.sodio']);
    await dani.post(`/v1/nutricion/propuestas/${cambio.cuerpo.propuesta.id}/votos`, { aFavor: false });
    const rechazada = await fede.post(`/v1/nutricion/propuestas/${cambio.cuerpo.propuesta.id}/votos`, { aFavor: false });
    assert.equal(rechazada.cuerpo.estado, 'rechazada');
    assert.equal((await beto.get(`/v1/nutricion/productos/${ids.agua}`)).cuerpo.nutrientes.sodio, 12);
  });

  it('observa fichas incoherentes y confirma por versión', async () => {
    const incoherente = await fede.post('/v1/nutricion/propuestas', {
      gtin: GTIN.yogur,
      ficha: { nombre: 'Yogur', nutrientes: { energia: 46, carbohidratos: 5, azucares: 10, proteinas: 3, grasas_totales: 1.5 } },
    });
    assert.deepEqual(
      incoherente.cuerpo.propuesta.observaciones.map((o: any) => [o.codigo, o.grave]),
      [
        ['azucares_superan_carbohidratos', true],
        ['sin_ingredientes', false],
      ],
    );
    const yogur = (await fede.get(`/v1/nutricion/productos?gtin=${GTIN.yogur}`)).cuerpo[0];
    const vieja = await fede.post(`/v1/nutricion/productos/${yogur.id}/confirmaciones`, { version: yogur.version + 1 });
    assert.equal(vieja.estado, 409);
    assert.equal(vieja.cuerpo.codigo, 'conflicto_de_version');
    const confirmada = await fede.post(`/v1/nutricion/productos/${yogur.id}/confirmaciones`, { version: yogur.version });
    assert.equal(confirmada.cuerpo.confirmaciones, 1);
    assert.equal((await fede.post('/v1/nutricion/propuestas', { gtin: GTIN.yogur, ficha: { nombre: '' } })).estado, 422);
  });
});

describe('diario nutricional', () => {
  const diario = (usuarioId: string) => `${historia(usuarioId)}/diario-nutricional`;
  const ahora = () => new Date().toISOString();

  it('registra un producto por porciones (calcula con la ficha) y una estimación de plato (rangos)', async () => {
    const r = await ana.post(diario(ids.ana), {
      consumidoEn: ahora(),
      momento: 'merienda',
      productoId: ids.galletitas,
      cantidad: 2,
      unidad: 'porcion',
    });
    assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
    ids.registroGalletitas = r.cuerpo.id;
    assert.equal(r.cuerpo.descripcion, 'Galletitas Dulces Demo (Demo)');
    assert.equal(r.cuerpo.origen, 'codigo_barras');
    assert.deepEqual(r.cuerpo.producto, { id: ids.galletitas, nombre: 'Galletitas Dulces Demo', marca: 'Demo' });
    // Versión 2 de la ficha: 450 mg de sodio cada 100 g; 60 g.
    assert.deepEqual(r.cuerpo.nutrientes.sodio, { min: 270, max: 270 });
    assert.equal(r.cuerpo.zonaHoraria, ZONA);
    assert.equal(r.cuerpo.version, 1);

    const sugerido = JSON.parse(ids.platoSugerido!);
    const plato = await ana.post(diario(ids.ana), { consumidoEn: ahora(), momento: 'almuerzo', ...sugerido });
    assert.equal(plato.estado, 201, JSON.stringify(plato.cuerpo));
    assert.deepEqual(plato.cuerpo.nutrientes.sodio, { min: 800, max: 1200 });

    const manual = await beto.post(diario(ids.ana), {
      consumidoEn: ahora(),
      descripcion: 'Mate cocido con leche',
      nutrientes: { sodio: 60, energia: { min: 60, max: 90 } },
    });
    assert.equal(manual.estado, 201, JSON.stringify(manual.cuerpo));
    assert.deepEqual(manual.cuerpo.nutrientes.sodio, { min: 60, max: 60 });
    ids.registroBeto = manual.cuerpo.id;
  });

  it('valida los datos', async () => {
    const base = { consumidoEn: ahora() };
    const casos: Array<[unknown, string]> = [
      [{ ...base, productoId: ids.galletitas, cantidad: 2 }, 'cantidad'],
      [{ ...base, productoId: ids.galletitas, nutrientes: { sodio: 1 } }, 'nutrientes'],
      [{ ...base, descripcion: 'x', origen: 'etiqueta' }, 'origen'],
      [{ ...base, productoId: ids.galletitas, origen: 'foto_plato' }, 'origen'],
      [{ ...base }, 'descripcion'],
      [{ ...base, descripcion: 'x', nutrientes: { sodio: { min: 5, max: 1 } } }, 'nutrientes.sodio'],
      [{ ...base, descripcion: 'x', nutrientes: { vitamina_c: 1 } }, 'nutrientes'],
      [{ consumidoEn: new Date(Date.now() + 3 * 86_400_000).toISOString(), descripcion: 'x' }, 'consumidoEn'],
      [{ consumidoEn: '2026-12-08 10:00', descripcion: 'x' }, 'consumidoEn'],
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await ana.post(diario(ids.ana), cuerpo);
      assert.equal(r.estado, 422, JSON.stringify(cuerpo));
      assert.ok(
        r.cuerpo.errores.some((e: any) => e.campo === campo),
        `${JSON.stringify(cuerpo)} -> ${JSON.stringify(r.cuerpo.errores)}`,
      );
    }
    const unidad = await ana.post(diario(ids.ana), { ...base, productoId: ids.galletitas, cantidad: 1, unidad: 'unidad' });
    assert.equal(unidad.cuerpo.codigo, 'unidad_no_calculable');
    const sinPorcion = await ana.post(diario(ids.ana), { ...base, productoId: ids.alfajor, cantidad: 1, unidad: 'porcion' });
    assert.equal(sinPorcion.estado, 201, 'el alfajor tiene porción declarada');
  });

  it('resume el día frente al límite de sodio', async () => {
    const r = await ana.get(`${diario(ids.ana)}/resumen`);
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.fecha, hoy());
    assert.equal(r.cuerpo.registros, 4);
    // 270 + (800..1200) + 60 + 90 (alfajor: 50 g con 180 mg/100 g).
    assert.deepEqual(r.cuerpo.total.sodio, { min: 1220, max: 1620 });
    assert.deepEqual(r.cuerpo.limites, [
      {
        nutriente: 'sodio',
        unidad: 'mg',
        maximo: 2000,
        consumido: { min: 1220, max: 1620 },
        estado: 'cerca',
        patologias: ['hipertension'],
        medicamentos: [],
      },
    ]);

    const lista = await ana.get(`${diario(ids.ana)}?desde=${hoy()}&hasta=${hoy()}`);
    assert.equal(lista.cuerpo.length, 4);
    assert.equal((await ana.get(`${diario(ids.ana)}?desde=2026-01-01&hasta=2026-03-01`)).estado, 422);
    assert.deepEqual((await ana.get(`${diario(ids.ana)}?desde=2020-01-01&hasta=2020-01-05`)).cuerpo, []);
  });

  it('modifica con control de versión, recalcula con la ficha y guarda el historial', async () => {
    const url = `${diario(ids.ana)}/${ids.registroGalletitas}`;
    const r = await ana.patch(url, { version: 1, cantidad: 1, unidad: 'porcion', nota: 'Solo una' });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.deepEqual(r.cuerpo.nutrientes.sodio, { min: 135, max: 135 });
    assert.equal(r.cuerpo.version, 2);
    assert.equal((await ana.patch(url, { version: 1, nota: 'vieja' })).cuerpo.codigo, 'conflicto_de_version');
    assert.equal((await ana.patch(url, { nutrientes: { sodio: 1 } })).cuerpo.codigo, 'nutrientes_calculados_del_producto');

    const historial = await ana.get(`${url}/historial`);
    assert.deepEqual(historial.cuerpo.map((v: any) => [v.version, v.operacion]), [
      [2, 'modificacion'],
      [1, 'alta'],
    ]);
    assert.equal((await beto.get(`${url}/historial`)).estado, 403, 'el historial requiere control pleno');

    const delBeto = await ana.get(`${diario(ids.ana)}/${ids.registroBeto}/historial`);
    assert.equal(delBeto.cuerpo[0].actor.usuarioId, ids.beto);
  });

  it('respeta los permisos: datos reservados, personas sin acceso y baja lógica', async () => {
    const reservado = await beto.post(diario(ids.ana), { consumidoEn: ahora(), descripcion: 'x', esReservado: true });
    assert.equal(reservado.estado, 403);
    assert.equal(reservado.cuerpo.codigo, 'sin_acceso_a_datos_reservados');
    assert.equal((await dani.get(diario(ids.ana))).cuerpo.codigo, 'historia_no_encontrada');

    const propio = await ana.post(diario(ids.ana), { consumidoEn: ahora(), descripcion: 'Registro reservado', esReservado: true });
    assert.equal(propio.estado, 201);
    const visibles = (await beto.get(diario(ids.ana))).cuerpo.map((x: any) => x.id);
    assert.ok(!visibles.includes(propio.cuerpo.id), 'Beto no ve lo reservado (RLS)');
    assert.equal((await beto.get(`${diario(ids.ana)}/${propio.cuerpo.id}`)).estado, 404);

    assert.equal((await ana.delete(`${diario(ids.ana)}/${propio.cuerpo.id}`)).estado, 204);
    assert.equal((await ana.get(`${diario(ids.ana)}/${propio.cuerpo.id}`)).estado, 404);
    assert.equal((await ana.delete(`${diario(ids.ana)}/${propio.cuerpo.id}`)).estado, 404);

    const eventos = await entorno.sql(
      `select count(*)::int as n from nucleo.outbox_eventos where tipo = 'clinica.diario_nutricional.cambiado'`,
    );
    assert.ok(eventos[0].n >= 6);
  });
});
