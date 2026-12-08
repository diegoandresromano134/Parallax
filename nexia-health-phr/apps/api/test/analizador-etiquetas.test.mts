/**
 * Analizador de etiquetas (funciones puras): normalización, coincidencia del
 * término más largo, códigos INS, trazas, azúcares ocultos, sellos de la
 * Ley 27.642 (Tabla 1, segunda etapa) y análisis personalizado.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analizarEtiqueta,
  calcularSellos,
  Diccionario,
  leerIngredientes,
  normalizar,
  segmentar,
} from '../dist/modulos/nutricion/analizador-etiquetas.js';

const t = (termino: string, categoria: string, ingrediente: string | null = null, oculto = false) => ({
  termino,
  categoria,
  ingrediente,
  oculto,
});

/** Subconjunto representativo de la semilla 003 (la completa se prueba en el e2e). */
const diccionario = new Diccionario([
  t('azúcar', 'azucar_agregado'),
  t('dextrosa', 'azucar_agregado', null, true),
  t('jarabe de maíz de alta fructosa', 'azucar_agregado', null, true),
  t('jarabe de glucosa', 'azucar_agregado', null, true),
  t('lactosa', 'azucar_agregado', null, true),
  t('dulce de leche', 'azucar_agregado'),
  t('sin azúcar', 'neutro'),
  t('sin azúcar agregada', 'neutro'),
  t('sucralosa', 'edulcorante'),
  t('INS 955', 'edulcorante'),
  t('INS 950', 'edulcorante'),
  t('cafeína', 'cafeina'),
  t('sal', 'sodio_agregado'),
  t('sodio', 'sodio_agregado'),
  t('aceite', 'grasa_agregada'),
  t('manteca', 'grasa_agregada'),
  t('manteca', 'ingrediente', 'lactosa'),
  t('trigo', 'ingrediente', 'gluten'),
  t('harina', 'ingrediente', 'gluten'),
  t('harina de trigo', 'ingrediente', 'gluten'),
  t('malta', 'ingrediente', 'gluten'),
  t('cerveza', 'ingrediente', 'gluten'),
  t('cerveza', 'ingrediente', 'alcohol'),
  t('harina de arroz', 'neutro'),
  t('sin TACC', 'neutro'),
  t('leche', 'ingrediente', 'lactosa'),
  t('lactosa', 'ingrediente', 'lactosa'),
  t('dulce de leche', 'ingrediente', 'lactosa'),
  t('leche deslactosada', 'neutro'),
  t('pomelo', 'ingrediente', 'pomelo'),
  t('vinagre de alcohol', 'neutro'),
  t('alcohol', 'ingrediente', 'alcohol'),
]);

const sinReglas = {
  ingredientesEvitados: [],
  limitesDiarios: [],
  rangosObjetivo: [],
  nutrientesVigilados: [],
  advertencias: [],
};

const origen = (patologia: string) => ({ patologias: [patologia], medicamentos: [] as string[] });
const celiaquia = (trazas = true) => ({
  ...sinReglas,
  ingredientesEvitados: [{ ingrediente: 'gluten', incluyeTrazas: trazas, ...origen('celiaquia') }],
});

const ficha = (extra: Record<string, unknown> = {}) => ({
  ingredientes: null as string | null,
  alergenos: [] as string[],
  trazas: [] as string[],
  sinTacc: false,
  esLiquido: false,
  porcionCantidad: null as number | null,
  sellos: [] as string[],
  nutrientes: {} as Record<string, number>,
  ...extra,
});

describe('lectura de ingredientes', () => {
  it('normaliza igual que vademecum.normalizar', () => {
    assert.equal(normalizar('  Azúcar,  ÑANDÚ (INS-955)! '), 'azucar nandu ins 955');
  });

  it('prefiere el término más largo: "harina de arroz" y "sin azúcar" no delatan gluten ni azúcar', () => {
    const lectura = leerIngredientes('Harina de arroz, sin azúcar agregada, sal.', diccionario);
    assert.deepEqual([...lectura.contiene.keys()], []);
    assert.deepEqual(lectura.azucares, []);
    assert.equal(lectura.agregados.sodio, true);

    const trigo = leerIngredientes('Harina de trigo enriquecida, azúcar.', diccionario);
    assert.deepEqual([...trigo.contiene.get('gluten')!], ['harina de trigo']);
    assert.deepEqual(trigo.azucares, [{ termino: 'azúcar', oculto: false }]);
  });

  it('un término con varias categorías cuenta en todas (cerveza: gluten y alcohol; dulce de leche: azúcar y lactosa)', () => {
    const lectura = leerIngredientes('Carne, cerveza, dulce de leche.', diccionario);
    assert.deepEqual([...lectura.contiene.keys()].sort(), ['alcohol', 'gluten', 'lactosa']);
    assert.deepEqual(lectura.azucares, [{ termino: 'dulce de leche', oculto: false }]);
  });

  it('lee los códigos de aditivos en sus variantes (INS955, INS 950, E-955)', () => {
    for (const texto of ['edulcorantes (INS955, INS 950)', 'edulcorante E-955', 'edulcorante e955']) {
      assert.ok(leerIngredientes(texto, diccionario).edulcorantes.includes('INS 955'), texto);
    }
  });

  it('señala los azúcares ocultos', () => {
    const lectura = leerIngredientes('Azúcar, jarabe de maíz de alta fructosa, dextrosa, vinagre de alcohol.', diccionario);
    assert.deepEqual(
      lectura.azucares.filter((a: { oculto: boolean }) => a.oculto).map((a: { termino: string }) => a.termino),
      ['jarabe de maíz de alta fructosa', 'dextrosa'],
    );
    assert.equal(lectura.contiene.has('alcohol'), false, 'el vinagre de alcohol no es alcohol');
  });

  it('separa las trazas: hasta el fin de la oración o del paréntesis donde empiezan', () => {
    const { ingredientes, trazas } = segmentar(
      'Azúcar (puede contener trazas de leche), harina de trigo 0.5%. Elaborado en una planta que procesa cebada. Sal.',
    );
    assert.deepEqual(ingredientes, ['azucar', 'harina de trigo 0 5', 'sal']);
    assert.deepEqual(trazas, ['puede contener trazas de leche', 'elaborado en una planta que procesa cebada']);

    const lectura = leerIngredientes('Harina de arroz, azúcar. Puede contener trazas de trigo y leche.', diccionario);
    assert.equal(lectura.contiene.has('gluten'), false);
    assert.deepEqual([...lectura.trazas.keys()].sort(), ['gluten', 'lactosa']);
  });

  it('detecta "Sin TACC" en la lista', () => {
    assert.equal(leerIngredientes('Harina de arroz. Sin TACC.', diccionario).declaraSinTacc, true);
  });
});

describe('sellos de advertencia (Decreto 151/2022, Tabla 1, segunda etapa)', () => {
  const agregados = (azucares: boolean, grasas: boolean, sodio: boolean) => ({ azucares, grasas, sodio });
  const sellos = (nutrientes: Record<string, number>, extra: Record<string, unknown> = {}) =>
    calcularSellos({
      nutrientes,
      esLiquido: false,
      agregados: agregados(true, true, true),
      edulcorantes: false,
      cafeina: false,
      ...extra,
    }).sellos;

  it('coinciden con los de las fichas de demostración', () => {
    // Galletitas: 21,7 % de azúcares, 33 % de grasas, 15,7 % de saturadas, 380 mg de sodio (≥ 300), 460 kcal.
    assert.deepEqual(
      sellos({ energia: 460, azucares_agregados: 25, grasas_totales: 17, grasas_saturadas: 8, sodio: 380 }),
      ['exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_sodio', 'exceso_calorias'],
    );
    // Galletas de arroz: sal agregada, pero nada supera los umbrales; sin sello crítico no hay sello de calorías.
    assert.deepEqual(
      sellos(
        { energia: 387, azucares_agregados: 0, grasas_totales: 3, grasas_saturadas: 0.6, sodio: 290 },
        { agregados: agregados(false, false, true) },
      ),
      [],
    );
    // Yogur bebible: solo se le agregó azúcar, así que las grasas saturadas de la leche (12 % de la
    // energía) no se evalúan; bebida ≥ 25 kcal con sello de azúcares.
    assert.deepEqual(
      sellos(
        { energia: 75, azucares_agregados: 6, grasas_totales: 1.5, grasas_saturadas: 1, sodio: 50 },
        { esLiquido: true, porcion: 200, agregados: agregados(true, false, false), edulcorantes: true },
      ),
      ['exceso_azucares', 'exceso_calorias', 'contiene_edulcorantes'],
    );
    // Gaseosa zero: bebida sin energía, sodio < 40 mg/100 ml.
    assert.deepEqual(
      sellos(
        { energia: 0, azucares_agregados: 0, grasas_totales: 0, grasas_saturadas: 0, sodio: 15 },
        { esLiquido: true, porcion: 250, agregados: agregados(false, false, true), edulcorantes: true, cafeina: true },
      ),
      ['contiene_edulcorantes', 'contiene_cafeina'],
    );
  });

  it('evalúa cada nutriente solo si se agregó (manual de ANMAT, Disposición 11362/2024)', () => {
    const n = { energia: 500, azucares_agregados: 20, grasas_totales: 25, grasas_saturadas: 10, sodio: 600 };
    assert.deepEqual(sellos(n, { agregados: agregados(true, false, false) }), ['exceso_azucares', 'exceso_calorias']);
    assert.deepEqual(sellos(n, { agregados: agregados(false, true, false) }), [
      'exceso_grasas_totales',
      'exceso_grasas_saturadas',
      'exceso_calorias',
    ]);
    // Solo sodio: sin sello de azúcares ni de grasas tampoco hay sello de calorías.
    assert.deepEqual(sellos(n, { agregados: agregados(false, false, true) }), ['exceso_sodio']);
  });

  it('aplica los umbrales justo en el límite', () => {
    // 10 % de la energía en azúcares añadidos: 100 kcal con 2,5 g.
    assert.deepEqual(sellos({ energia: 100, azucares_agregados: 2.5 }), ['exceso_azucares']);
    assert.deepEqual(sellos({ energia: 100, azucares_agregados: 2.4 }), []);
    // Sodio: 1 mg/kcal.
    assert.deepEqual(sellos({ energia: 200, sodio: 200 }), ['exceso_sodio']);
    // 300 mg cada 100 g o 100 ml, cualquiera sea la energía.
    assert.deepEqual(sellos({ energia: 400, sodio: 300 }), ['exceso_sodio']);
    assert.deepEqual(sellos({ energia: 400, sodio: 299 }), []);
    assert.deepEqual(sellos({ energia: 400, sodio: 300 }, { esLiquido: true }), ['exceso_sodio']);
    // Bebida sin energía: 40 mg/100 ml.
    assert.deepEqual(sellos({ energia: 0, sodio: 40 }, { esLiquido: true }), ['exceso_sodio']);
    assert.deepEqual(sellos({ energia: 0, sodio: 39 }, { esLiquido: true }), []);
    // Sin energía es hasta 4 kcal por porción: 1,6 kcal/100 ml en un vaso de 250 ml son 4 kcal.
    assert.deepEqual(sellos({ energia: 1.6, sodio: 39 }, { esLiquido: true, porcion: 250 }), []);
    assert.deepEqual(sellos({ energia: 1.7, sodio: 39 }, { esLiquido: true, porcion: 250 }), ['exceso_sodio']);
  });

  it('en una bebida sin energía, hasta 0,5 g de azúcares añadidos por porción cuentan como cero', () => {
    const bebida = { esLiquido: true, porcion: 250 };
    assert.deepEqual(sellos({ energia: 1.6, azucares_agregados: 0.2, sodio: 0 }, bebida), []);
    assert.deepEqual(sellos({ energia: 1.6, azucares_agregados: 0.4, sodio: 0 }, bebida), ['exceso_azucares']);
  });

  it('el sello de calorías acompaña a uno de azúcares o grasas', () => {
    assert.deepEqual(sellos({ energia: 300, sodio: 400, azucares_agregados: 0, grasas_totales: 0, grasas_saturadas: 0 }), [
      'exceso_sodio',
    ]);
  });

  it('sin agregados de azúcar, grasa ni sodio no lleva sellos de exceso', () => {
    // Maní tostado sin sal: mucha grasa, pero propia del alimento.
    assert.deepEqual(
      sellos({ energia: 600, grasas_totales: 50, grasas_saturadas: 7, sodio: 5 }, { agregados: agregados(false, false, false) }),
      [],
    );
  });

  it('sin lista de ingredientes asume agregados y lo informa como estimado; sin azúcares añadidos usa los totales', () => {
    const resultado = calcularSellos({
      nutrientes: { energia: 100, azucares: 5, grasas_totales: 0, grasas_saturadas: 0, sodio: 0 },
      esLiquido: false,
      agregados: null,
      edulcorantes: false,
      cafeina: false,
    });
    assert.deepEqual(resultado.sellos, ['exceso_azucares']);
    assert.equal(resultado.estimado, true);
  });
});

describe('análisis personalizado', () => {
  const galletitas = ficha({
    ingredientes:
      'Harina de trigo, azúcar, jarabe de maíz de alta fructosa, aceite vegetal, dextrosa, sal. Puede contener trazas de leche.',
    alergenos: ['gluten', 'soja'],
    trazas: ['leche'],
    porcionCantidad: 30,
    sellos: ['exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_sodio', 'exceso_calorias'],
    nutrientes: { energia: 460, carbohidratos: 70, azucares: 28, azucares_agregados: 25, grasas_totales: 17, grasas_saturadas: 8, sodio: 380 },
  });

  it('celiaquía: el gluten de la lista es "evitar", con el término y la patología', () => {
    const a = analizarEtiqueta(galletitas, diccionario, celiaquia());
    assert.equal(a.veredicto, 'evitar');
    const alerta = a.alertas[0];
    assert.equal(alerta.codigo, 'contiene_ingrediente_evitado');
    assert.deepEqual(alerta.terminos, ['harina de trigo']);
    assert.deepEqual(alerta.patologias, ['celiaquia']);
    assert.deepEqual(a.sellos.calculados, galletitas.sellos);
    assert.equal(a.sellos.coinciden, true);
    assert.deepEqual(a.nutrientes.porPorcion.sodio, 114);
  });

  it('celiaquía con trazas: sin el logo "Sin TACC" queda en precaución; con el logo, apto; con trazas de trigo, evitar', () => {
    const arroz = ficha({ ingredientes: 'Harina de arroz, sal.', nutrientes: { energia: 380, sodio: 200 } });
    assert.equal(analizarEtiqueta(arroz, diccionario, celiaquia()).veredicto, 'precaucion');
    assert.equal(analizarEtiqueta(arroz, diccionario, celiaquia()).alertas[0].codigo, 'sin_certificacion_sin_tacc');
    assert.equal(analizarEtiqueta({ ...arroz, sinTacc: true }, diccionario, celiaquia()).veredicto, 'apto');
    assert.equal(analizarEtiqueta(arroz, diccionario, celiaquia(false)).veredicto, 'apto', 'sin evitar trazas no hace falta el logo');

    const conTrazas = { ...arroz, ingredientes: 'Harina de arroz. Elaborado en una planta que procesa trigo.' };
    const a = analizarEtiqueta(conTrazas, diccionario, celiaquia());
    assert.equal(a.veredicto, 'evitar');
    assert.equal(a.alertas[0].codigo, 'trazas_de_ingrediente_evitado');
    // Si la regla no pide evitar trazas, es solo informativo.
    assert.equal(analizarEtiqueta(conTrazas, diccionario, celiaquia(false)).veredicto, 'apto');
  });

  it('un alérgeno declarado cuenta aunque no haya lista; sin lista ni alérgeno, precaución', () => {
    const declarado = analizarEtiqueta(ficha({ alergenos: ['gluten'] }), diccionario, celiaquia());
    assert.equal(declarado.veredicto, 'evitar');
    assert.deepEqual(declarado.alertas[0].terminos, ['gluten (alérgeno declarado)']);

    const sinDatos = analizarEtiqueta(ficha(), diccionario, {
      ...sinReglas,
      ingredientesEvitados: [{ ingrediente: 'pomelo', incluyeTrazas: false, patologias: [], medicamentos: ['atorvastatina'] }],
    });
    assert.equal(sinDatos.veredicto, 'precaucion');
    assert.equal(sinDatos.alertas[0].codigo, 'sin_lista_de_ingredientes');
    assert.deepEqual(sinDatos.alertas[0].medicamentos, ['atorvastatina']);
  });

  it('lactosa: la leche declarada sin lista es precaución; la leche deslactosada en la lista, apto', () => {
    const reglas = { ...sinReglas, ingredientesEvitados: [{ ingrediente: 'lactosa', incluyeTrazas: false, ...origen('celiaquia') }] };
    assert.equal(analizarEtiqueta(ficha({ alergenos: ['leche'] }), diccionario, reglas).alertas[0].codigo, 'puede_contener_lactosa');
    assert.equal(
      analizarEtiqueta(ficha({ ingredientes: 'Leche deslactosada, fermentos.', alergenos: ['leche'] }), diccionario, reglas).veredicto,
      'apto',
    );
  });

  it('compara cada porción con los límites diarios (precaución desde el 25 %, evitar si lo supera)', () => {
    const limite = (maximo: number) => ({
      ...sinReglas,
      limitesDiarios: [{ nutriente: 'sodio', unidad: 'mg', maximo, ...origen('hipertension') }],
    });
    const holgado = analizarEtiqueta(galletitas, diccionario, limite(2000));
    assert.deepEqual(holgado.limites, [
      { nutriente: 'sodio', unidad: 'mg', maximo: 2000, aporte: 114, porcentaje: 6, patologias: ['hipertension'], medicamentos: [] },
    ]);
    assert.ok(!holgado.alertas.some((x: { nutriente?: string }) => x.nutriente === 'sodio'));
    assert.equal(analizarEtiqueta(galletitas, diccionario, limite(400)).alertas[0].codigo, 'aporte_alto_limite_diario');
    const supera = analizarEtiqueta(galletitas, diccionario, limite(100));
    assert.equal(supera.veredicto, 'evitar');
    assert.equal(supera.alertas[0].codigo, 'supera_limite_diario');
    assert.match(supera.alertas[0].mensaje, /Una porción \(30 g\) aporta 114 mg de sodio: supera tu límite diario de 100 mg/);

    // Un límite en gramos de sodio se convierte.
    const enGramos = analizarEtiqueta(galletitas, diccionario, {
      ...sinReglas,
      limitesDiarios: [{ nutriente: 'sodio', unidad: 'g', maximo: 2, patologias: [], medicamentos: [] }],
    });
    assert.equal(enGramos.limites[0].aporte, 0.1);
  });

  it('azúcares ocultos: precaución si alguna regla vigila los azúcares; si no, informativo', () => {
    const conRegla = analizarEtiqueta(galletitas, diccionario, {
      ...sinReglas,
      nutrientesVigilados: [{ nutriente: 'carbohidratos', ...origen('diabetes_tipo_2') }],
    });
    const ocultos = conRegla.alertas.find((x: { codigo: string }) => x.codigo === 'azucares_ocultos');
    assert.equal(ocultos.nivel, 'precaucion');
    assert.deepEqual(ocultos.terminos, ['jarabe de maíz de alta fructosa', 'dextrosa']);
    assert.deepEqual(ocultos.patologias, ['diabetes_tipo_2']);

    const sinRegla = analizarEtiqueta(galletitas, diccionario, sinReglas);
    assert.equal(sinRegla.alertas.find((x: { codigo: string }) => x.codigo === 'azucares_ocultos').nivel, 'info');
    assert.equal(sinRegla.veredicto, 'apto');
  });

  it('un nutriente vigilado con sello de exceso pide precaución', () => {
    const a = analizarEtiqueta(galletitas, diccionario, {
      ...sinReglas,
      nutrientesVigilados: [{ nutriente: 'sodio', ...origen('hipertension') }],
    });
    assert.equal(a.veredicto, 'precaucion');
    assert.equal(a.alertas[0].codigo, 'nutriente_vigilado_en_exceso');
  });

  it('informa si los sellos del envase no coinciden con la tabla', () => {
    const a = analizarEtiqueta({ ...galletitas, sellos: ['exceso_sodio'] }, diccionario, sinReglas);
    assert.equal(a.sellos.coinciden, false);
    assert.ok(a.alertas.some((x: { codigo: string }) => x.codigo === 'sellos_no_coinciden'));
  });
});
