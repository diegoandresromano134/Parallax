/**
 * Funciones puras del motor nutricional: conversión de la lectura de la IA a
 * una ficha, controles de coherencia, comparación de fichas, personalización
 * de la estimación de un plato y conversión de productos de Open Food Facts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Diccionario } from '../dist/modulos/nutricion/analizador-etiquetas.js';
import { estadoLimite, nutrientesDeProducto } from '../dist/modulos/nutricion/diario.service.js';
import { personalizarPlato } from '../dist/modulos/nutricion/estimador-platos.js';
import {
  combinarFicha,
  diferenciasFicha,
  FICHA_VACIA,
  fichaAJson,
  fichaDesdeJson,
  fichaDesdeLectura,
  revisarCoherencia,
} from '../dist/modulos/nutricion/fichas.js';
import { esquemaEstimacionPlato, esquemaLecturaEtiqueta } from '../dist/modulos/nutricion/instrucciones-ia.js';
import { convertirProductoOff } from '../scripts/lib/open-food-facts.mts';

const diccionario = new Diccionario([
  { termino: 'pan rallado', categoria: 'ingrediente', ingrediente: 'gluten', oculto: false },
  { termino: 'pan', categoria: 'ingrediente', ingrediente: 'gluten', oculto: false },
  { termino: 'harina de trigo', categoria: 'ingrediente', ingrediente: 'gluten', oculto: false },
  { termino: 'azúcar', categoria: 'azucar_agregado', ingrediente: null, oculto: false },
  { termino: 'sal', categoria: 'sodio_agregado', ingrediente: null, oculto: false },
  { termino: 'aceite', categoria: 'grasa_agregada', ingrediente: null, oculto: false },
]);

const valores = (v: Record<string, number | null> = {}) => ({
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
  ...v,
});

const lecturaIa = (extra: Record<string, unknown> = {}) =>
  esquemaLecturaEtiqueta.parse({
    legible: true,
    gtin: '2010000000069',
    nombre: 'Alfajor Prueba',
    marca: null,
    es_liquido: false,
    porcion: { cantidad: 50, unidad: 'g', descripcion: '1 alfajor' },
    ingredientes: 'Harina de trigo, azúcar, aceite, sal.',
    alergenos: ['gluten'],
    trazas: [],
    sin_tacc: false,
    sellos: [],
    tabla: {
      base: 'porcion',
      valores: valores({ energia_kcal: 220, carbohidratos_g: 31, azucares_g: 19, proteinas_g: 2.5, grasas_totales_g: 9.5, sodio_mg: 90 }),
    },
    confianza: 0.92,
    problemas: [],
    ...extra,
  });

describe('fichas', () => {
  it('pasa la tabla por porción a cada 100 g y separa lo que se vio en la foto', () => {
    const leida = fichaDesdeLectura(lecturaIa());
    assert.deepEqual(leida.ficha.nutrientes, {
      energia: 440,
      carbohidratos: 62,
      azucares: 38,
      proteinas: 5,
      grasas_totales: 19,
      sodio: 180,
    });
    assert.equal(leida.gtin, '2010000000069');
    assert.equal(leida.tablaSinBase, false);
    assert.deepEqual(Object.keys(leida.observado).sort(), [
      'alergenos',
      'esLiquido',
      'ingredientes',
      'nombre',
      'nutrientes',
      'porcionCantidad',
      'porcionDescripcion',
      'trazas',
    ]);

    const sinPorcion = fichaDesdeLectura(lecturaIa({ porcion: null }));
    assert.equal(sinPorcion.tablaSinBase, true);
    assert.deepEqual(sinPorcion.ficha.nutrientes, {});
  });

  it('valida la salida del modelo: dígitos del código, listas sin repetir, porción imposible descartada', () => {
    const lectura = lecturaIa({ gtin: '2 010000 000069', alergenos: ['gluten', 'gluten'], porcion: { cantidad: 0, unidad: 'g', descripcion: null } });
    assert.equal(lectura.gtin, '2010000000069');
    assert.deepEqual(lectura.alergenos, ['gluten']);
    assert.equal(lectura.porcion, null);
    assert.equal(esquemaLecturaEtiqueta.safeParse({ ...lectura, confianza: 3 }).success, false);
    assert.equal(esquemaLecturaEtiqueta.safeParse({ ...lectura, alergenos: ['mariscos'] }).success, false);
  });

  it('controles de coherencia: energía, azúcares, grasas y suma de macronutrientes', () => {
    const coherente = fichaDesdeLectura(lecturaIa()).ficha;
    assert.deepEqual(
      revisarCoherencia(coherente, diccionario).filter((o: { grave: boolean }) => o.grave),
      [],
    );
    const codigos = (nutrientes: Record<string, number>) =>
      revisarCoherencia({ ...coherente, nutrientes }, diccionario).map((o: { codigo: string }) => o.codigo);
    assert.ok(codigos({ energia: 900, carbohidratos: 62, proteinas: 5, grasas_totales: 19 }).includes('energia_incoherente'));
    assert.ok(codigos({ carbohidratos: 10, azucares: 20 }).includes('azucares_superan_carbohidratos'));
    assert.ok(codigos({ azucares: 5, azucares_agregados: 8 }).includes('agregados_superan_azucares'));
    assert.ok(codigos({ grasas_totales: 5, grasas_saturadas: 4, grasas_trans: 2 }).includes('grasas_parciales_superan_totales'));
    assert.ok(codigos({ carbohidratos: 80, proteinas: 30 }).includes('macronutrientes_superan_100'));
    // Con la tabla completa, los sellos declarados se comparan con los calculados.
    const completa = { ...coherente, nutrientes: { ...coherente.nutrientes, azucares_agregados: 30, grasas_saturadas: 9 } };
    assert.deepEqual(
      revisarCoherencia({ ...completa, sellos: ['exceso_sodio'] }, diccionario).map((o: { codigo: string }) => o.codigo),
      ['sellos_no_coinciden'],
    );
    const correctos = ['exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_calorias'];
    assert.deepEqual(revisarCoherencia({ ...completa, sellos: correctos }, diccionario), []);
    // Si falta un nutriente para evaluarlos, no se observa nada.
    assert.deepEqual(revisarCoherencia({ ...coherente, sellos: ['exceso_sodio'] }, diccionario), []);
  });

  it('compara solo lo observado, con la tolerancia de redondeo de los rótulos', () => {
    const actual = { ...FICHA_VACIA, ...fichaDesdeLectura(lecturaIa()).ficha };
    assert.deepEqual(diferenciasFicha(actual, { nutrientes: { sodio: 185, energia: 444 } }), []);
    assert.deepEqual(diferenciasFicha(actual, { nutrientes: { sodio: 250 } }), ['nutrientes.sodio']);
    assert.deepEqual(diferenciasFicha(actual, { nombre: 'ALFAJOR  prueba' }), []);
    assert.deepEqual(diferenciasFicha(actual, { ingredientes: 'harina de trigo, azucar, aceite, sal' }), []);
    assert.deepEqual(diferenciasFicha(actual, { ingredientes: 'Harina de arroz, miel.' }), ['ingredientes']);
    assert.deepEqual(diferenciasFicha(actual, { alergenos: ['gluten', 'leche'], sinTacc: true }), ['alergenos', 'sinTacc']);

    const combinada = combinarFicha(actual, { nutrientes: { sodio: 250 }, sinTacc: true });
    assert.equal(combinada.nutrientes.sodio, 250);
    assert.equal(combinada.nutrientes.energia, 440);
    assert.equal(combinada.sinTacc, true);
    assert.deepEqual(fichaDesdeJson(JSON.parse(JSON.stringify(fichaAJson({ esLiquido: true, porcionCantidad: 200 })))), {
      esLiquido: true,
      porcionCantidad: 200,
    });
  });
});

describe('diario: cálculo con la ficha', () => {
  it('calcula por gramos o por porciones y valora el consumo frente al límite', () => {
    const producto = { nutrientes: { energia: 460, sodio: 380, azucares_agregados: 25 }, porcionCantidad: 30 };
    assert.deepEqual(nutrientesDeProducto(producto, 2, 'porcion'), {
      energia: { min: 276, max: 276 },
      sodio: { min: 228, max: 228 },
      azucares_agregados: { min: 15, max: 15 },
    });
    assert.deepEqual(nutrientesDeProducto(producto, 50, 'g').sodio, { min: 190, max: 190 });
    assert.throws(() => nutrientesDeProducto({ ...producto, porcionCantidad: null }, 1, 'porcion'), /Unprocessable/);
    assert.throws(() => nutrientesDeProducto(producto, 1, 'unidad'), /Unprocessable/);

    assert.equal(estadoLimite({ min: 100, max: 200 }, 2000), 'dentro');
    assert.equal(estadoLimite({ min: 1500, max: 1700 }, 2000), 'cerca');
    assert.equal(estadoLimite({ min: 1800, max: 2100 }, 2000), 'posible_exceso');
    assert.equal(estadoLimite({ min: 2000, max: 2500 }, 2000), 'excedido');
  });
});

describe('estimación de platos', () => {
  const rango = (min: number, max: number) => ({ min, max });
  const estimacion = esquemaEstimacionPlato.parse({
    es_comida: true,
    alimentos: [
      {
        nombre: 'Milanesa de carne',
        porcion: '1 milanesa mediana',
        gramos: rango(150, 200),
        ingredientes_probables: ['carne', 'pan rallado', 'huevo', 'aceite'],
        nutrientes: {
          energia: rango(350, 480),
          carbohidratos: rango(15, 25),
          azucares: rango(1, 2),
          proteinas: rango(30, 40),
          grasas_totales: rango(18, 28),
          grasas_saturadas: rango(4, 7),
          fibra: rango(1, 2),
          sodio: rango(500, 700),
        },
      },
      {
        nombre: 'Papas fritas',
        porcion: '1 porción',
        gramos: rango(120, 160),
        ingredientes_probables: ['papa', 'aceite', 'sal'],
        nutrientes: {
          energia: rango(380, 500),
          carbohidratos: rango(45, 60),
          azucares: rango(0, 1),
          proteinas: rango(4, 6),
          grasas_totales: rango(18, 26),
          grasas_saturadas: rango(2, 4),
          fibra: rango(4, 5),
          // Rango invertido: el esquema lo ordena.
          sodio: rango(500, 300),
        },
      },
    ],
    reemplazos: [
      { en_lugar_de: 'Papas fritas', sugerencia: 'Ensalada de hojas verdes', mejoras: ['menos_calorias', 'mas_fibra'], motivo: 'Menos fritura.' },
      { en_lugar_de: 'Papas fritas', sugerencia: 'Puré de calabaza sin sal', mejoras: ['menos_sodio', 'menos_calorias'], motivo: 'Menos sodio.' },
      { en_lugar_de: 'Milanesa de carne', sugerencia: 'Milanesa al horno con pan rallado integral', mejoras: ['menos_grasas_saturadas'], motivo: 'Sin fritura.' },
    ],
    confianza: 0.7,
    problemas: [],
  });

  const reglas = {
    ingredientesEvitados: [{ ingrediente: 'gluten', incluyeTrazas: true, patologias: ['celiaquia'], medicamentos: [] }],
    limitesDiarios: [{ nutriente: 'sodio', unidad: 'mg', maximo: 2000, patologias: ['hipertension'], medicamentos: [] }],
    rangosObjetivo: [],
    nutrientesVigilados: [{ nutriente: 'carbohidratos', patologias: ['diabetes_tipo_2'], medicamentos: [] }],
    advertencias: [],
  };

  it('suma el plato, cruza ingredientes probables y límites, y ordena los reemplazos por lo que vigila la persona', () => {
    const plato = personalizarPlato(estimacion, diccionario, reglas);
    assert.deepEqual(plato.total.sodio, { min: 800, max: 1200 });
    assert.deepEqual(plato.total.energia, { min: 730, max: 980 });

    const codigos = plato.alertas.map((a: { codigo: string }) => a.codigo);
    assert.deepEqual(codigos, ['probable_ingrediente_evitado', 'aporte_alto_limite_diario', 'estimacion_aproximada']);
    assert.match(plato.alertas[0].mensaje, /Milanesa de carne probablemente tiene gluten \(pan rallado\)/);
    assert.equal(plato.alertas[2].nivel, 'precaucion', 'con diabetes, la advertencia de insulina es precaución');
    assert.deepEqual(plato.alertas[2].patologias, ['diabetes_tipo_2']);
    assert.equal(plato.veredicto, 'precaucion');

    // El reemplazo con pan rallado se descarta (celiaquía); el que baja el sodio va primero.
    assert.deepEqual(
      plato.reemplazos.map((r: { sugerencia: string; relevante: boolean }) => [r.sugerencia, r.relevante]),
      [
        ['Puré de calabaza sin sal', true],
        ['Ensalada de hojas verdes', false],
      ],
    );
  });

  it('sin reglas: apto, con la advertencia informativa', () => {
    const sinReglas = { ingredientesEvitados: [], limitesDiarios: [], rangosObjetivo: [], nutrientesVigilados: [], advertencias: [] };
    const plato = personalizarPlato(estimacion, diccionario, sinReglas);
    assert.equal(plato.veredicto, 'apto');
    assert.deepEqual(plato.alertas.map((a: { codigo: string; nivel: string }) => [a.codigo, a.nivel]), [['estimacion_aproximada', 'info']]);
    assert.equal(plato.reemplazos.length, 3);
  });
});

describe('Open Food Facts', () => {
  const producto = {
    code: '2010000000069',
    product_name: 'Alfajor Prueba OFF',
    brands: 'Marca Prueba, Otra',
    quantity: '50 g',
    serving_size: '1 alfajor (50 g)',
    serving_quantity: '50',
    ingredients_text_es: 'Harina de trigo, azúcar. Puede contener trazas de maní.',
    allergens_tags: ['en:gluten', 'en:milk', 'en:mustard'],
    traces_tags: ['en:peanuts'],
    labels_tags: ['en:no-gluten'],
    countries_tags: ['en:argentina'],
    nutriments: { 'energy-kcal_100g': 440, sodium_100g: 0.18, 'saturated-fat_100g': '9,5', sugars_100g: -1 },
  };

  it('convierte unidades, alérgenos y marca; ignora valores inválidos; "gluten free" no es "Sin TACC"', () => {
    const resultado = convertirProductoOff(producto);
    assert.ok('fila' in resultado);
    assert.deepEqual(resultado.fila, {
      gtin: '2010000000069',
      nombre: 'Alfajor Prueba OFF',
      marca: 'Marca Prueba',
      es_liquido: false,
      porcion_cantidad: 50,
      porcion_descripcion: '1 alfajor (50 g)',
      ingredientes: 'Harina de trigo, azúcar. Puede contener trazas de maní.',
      alergenos: ['gluten', 'leche'],
      trazas: ['mani'],
      sin_tacc: false,
      nutrientes: { energia: 440, sodio: 180, grasas_saturadas: 9.5 },
      fuente_id: '2010000000069',
    });
  });

  it('bebidas, energía en kJ y logo "Sin TACC"', () => {
    const resultado = convertirProductoOff({
      code: '2010000000076',
      product_name: 'Agua saborizada',
      quantity: '500 ml',
      labels_tags: ['es:sin-tacc'],
      countries_tags: ['en:argentina'],
      nutriments: { energy_100g: 42 },
    });
    assert.ok('fila' in resultado);
    assert.equal(resultado.fila.es_liquido, true);
    assert.equal(resultado.fila.sin_tacc, true);
    assert.deepEqual(resultado.fila.nutrientes, { energia: 10 });
  });

  it('descarta códigos inválidos, productos de otros países y fichas sin datos', () => {
    assert.deepEqual(convertirProductoOff({ ...producto, code: '2010000000068' }), { descartado: 'codigo_invalido' });
    assert.deepEqual(convertirProductoOff({ ...producto, countries_tags: ['en:france'] }), { descartado: 'fuera_de_argentina' });
    assert.ok('fila' in convertirProductoOff({ ...producto, countries_tags: ['en:france'] }, false));
    assert.deepEqual(convertirProductoOff({ ...producto, product_name: ' ' }), { descartado: 'sin_nombre' });
    assert.deepEqual(convertirProductoOff({ code: producto.code, product_name: 'X', countries_tags: ['en:argentina'] }), {
      descartado: 'sin_datos',
    });
  });
});
