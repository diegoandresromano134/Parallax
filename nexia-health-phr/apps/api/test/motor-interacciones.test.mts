/**
 * Motor de interacciones (función pura): interacciones por principio y por
 * clase, duplicidades, reglas medicamento-patología con condición,
 * excipientes, medicamentos fuera del vademécum, claves y confirmaciones.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANDIDATO,
  evaluarInteracciones,
  ordenarAlertas,
  sinConfirmar,
} from '../dist/modulos/medicacion/motor-interacciones.js';

const principio = (codigo: string, ...clases: string[]) => ({ codigo, nombre: codigo[0]!.toUpperCase() + codigo.slice(1), clases });

const item = (id: string, principios: ReturnType<typeof principio>[], extra: Record<string, unknown> = {}) => ({
  id,
  nombre: `Producto ${id}`,
  principios,
  excipientes: [] as string[] | null,
  enVademecum: true,
  confirmadas: [] as string[],
  ...extra,
});

const ibuprofeno = principio('ibuprofeno', 'aine');
const diclofenac = principio('diclofenac', 'aine');
const warfarina = principio('warfarina', 'antagonista_vitamina_k');
const metformina = principio('metformina');

const regla = (codigo: string, a: object, b: object, severidad: string) => ({
  codigo,
  a: { principio: null, clase: null, ...a },
  b: { principio: null, clase: null, ...b },
  severidad,
  efecto: `efecto ${codigo}`,
  recomendacion: `recomendación ${codigo}`,
  fuente: 'prueba',
});

const base = {
  interacciones: [
    regla('avk_aine', { clase: 'antagonista_vitamina_k' }, { clase: 'aine' }, 'grave'),
    regla('warfarina_ibuprofeno_leve', { principio: 'warfarina' }, { principio: 'ibuprofeno' }, 'leve'),
  ],
  interaccionesPatologia: [
    {
      codigo: 'metformina_erc',
      agente: { principio: 'metformina', clase: null },
      patologia: 'enfermedad_renal_cronica',
      condicion: null,
      severidad: 'moderada',
      efecto: 'e',
      recomendacion: 'r',
      fuente: 'prueba',
    },
    {
      codigo: 'metformina_erc_avanzada',
      agente: { principio: 'metformina', clase: null },
      patologia: 'enfermedad_renal_cronica',
      condicion: { parametro: 'estadio', minimo: 4 },
      severidad: 'contraindicada',
      efecto: 'e',
      recomendacion: 'r',
      fuente: 'prueba',
    },
  ],
  clasesDuplicidad: { aine: 'Antiinflamatorios no esteroideos (AINE)' },
  patologias: [] as { patologia: string; nombre: string; parametros: Record<string, unknown> }[],
  ingredientesEvitados: [] as { ingrediente: string; patologias: string[] }[],
};

describe('motor de interacciones', () => {
  it('por cada par informa la regla más severa, por clase o por principio y en cualquier orden', () => {
    const alertas = evaluarInteracciones({ ...base, items: [item('w', [warfarina]), item('i', [ibuprofeno])] });
    assert.equal(alertas.length, 1);
    assert.equal(alertas[0].tipo, 'interaccion');
    assert.equal(alertas[0].regla, 'avk_aine');
    assert.equal(alertas[0].severidad, 'grave');
    assert.deepEqual(alertas[0].tratamientos, ['w', 'i']);
    assert.deepEqual(alertas[0].principios, ['ibuprofeno', 'warfarina']);
    assert.equal(alertas[0].clave, 'interaccion:avk_aine:i:w', 'clave canónica: ids ordenados');

    const invertido = evaluarInteracciones({ ...base, items: [item('i', [ibuprofeno]), item('w', [warfarina])] });
    assert.equal(invertido[0].clave, alertas[0].clave);
  });

  it('duplicidad: el mismo principio es grave; dos de una clase con alerta, moderada; una sola por par', () => {
    const mismo = evaluarInteracciones({ ...base, items: [item('a', [ibuprofeno]), item('b', [ibuprofeno])] });
    assert.deepEqual(
      mismo.map((a: any) => [a.tipo, a.severidad, a.clave]),
      [['duplicidad', 'grave', 'duplicidad:principio:ibuprofeno:a:b']],
    );

    const clase = evaluarInteracciones({ ...base, items: [item('a', [ibuprofeno]), item('b', [diclofenac])] });
    assert.deepEqual(
      clase.map((a: any) => [a.tipo, a.severidad, a.principios]),
      [['duplicidad', 'moderada', ['diclofenac', 'ibuprofeno']]],
    );

    const sinAlerta = evaluarInteracciones({ ...base, clasesDuplicidad: {}, items: [item('a', [ibuprofeno]), item('b', [diclofenac])] });
    assert.deepEqual(sinAlerta, []);
  });

  it('medicamento-patología: la regla más severa que cumple la condición del toggle', () => {
    const erc = (estadio?: number) => ({
      patologia: 'enfermedad_renal_cronica',
      nombre: 'Enfermedad renal crónica',
      parametros: estadio === undefined ? {} : { estadio },
    });
    const evaluar = (estadio?: number) =>
      evaluarInteracciones({ ...base, patologias: [erc(estadio)], items: [item('m', [metformina])] }).map((a: any) => [
        a.regla,
        a.severidad,
        a.patologia,
      ]);
    assert.deepEqual(evaluar(3), [['metformina_erc', 'moderada', 'enfermedad_renal_cronica']]);
    assert.deepEqual(evaluar(4), [['metformina_erc_avanzada', 'contraindicada', 'enfermedad_renal_cronica']]);
    assert.deepEqual(evaluar(), [['metformina_erc', 'moderada', 'enfermedad_renal_cronica']], 'sin el parámetro no aplica la condición');
  });

  it('excipientes: un ingrediente a evitar es grave; sin datos, informativa; sin restricciones, nada', () => {
    const celiaquia = { ...base, ingredientesEvitados: [{ ingrediente: 'gluten', patologias: ['celiaquia'] }] };
    const conGluten = evaluarInteracciones({ ...celiaquia, items: [item('d', [diclofenac], { excipientes: ['gluten'] })] });
    assert.deepEqual(
      conGluten.map((a: any) => [a.tipo, a.severidad, a.ingrediente, a.patologia, a.clave]),
      [['excipiente', 'grave', 'gluten', 'celiaquia', 'excipiente:gluten:d']],
    );
    const sinDatos = evaluarInteracciones({ ...celiaquia, items: [item('g', [ibuprofeno], { excipientes: null })] });
    assert.deepEqual(sinDatos.map((a: any) => [a.tipo, a.severidad]), [['excipientes_sin_datos', 'informativa']]);
    assert.deepEqual(evaluarInteracciones({ ...base, items: [item('g', [ibuprofeno], { excipientes: null })] }), []);
  });

  it('un medicamento con nombre libre no se puede validar', () => {
    const alertas = evaluarInteracciones({
      ...base,
      items: [item('w', [warfarina]), item('x', [], { enVademecum: false, excipientes: null, nombre: 'Yuyo' })],
    });
    assert.deepEqual(alertas.map((a: any) => [a.tipo, a.severidad, a.titulo]), [['sin_validar', 'informativa', 'Yuyo: fuera del vademécum']]);
  });

  it('con perspectiva: solo lo que involucra al candidato, con claves relativas y sus confirmaciones', () => {
    const items = [
      item('w', [warfarina]),
      item('d', [diclofenac]),
      item(CANDIDATO, [ibuprofeno], { confirmadas: ['interaccion:avk_aine:w'] }),
    ];
    const alertas = evaluarInteracciones({ ...base, items }, { perspectiva: CANDIDATO });
    assert.deepEqual(
      alertas.map((a: any) => [a.clave, a.severidad, a.confirmada, a.tratamientos]),
      [
        ['interaccion:avk_aine:w', 'grave', true, ['w']],
        ['duplicidad:clase:aine:d', 'moderada', false, ['d']],
      ],
      'la interacción warfarina-diclofenac ya existente no se repite',
    );
    assert.deepEqual(sinConfirmar(alertas), []);
    assert.deepEqual(sinConfirmar(evaluarInteracciones({ ...base, items: items.map((i) => ({ ...i, confirmadas: [] })) }, { perspectiva: CANDIDATO })), [
      'interaccion:avk_aine:w',
    ]);
  });

  it('la confirmación guardada con un tratamiento se reconoce en el listado general', () => {
    // El tratamiento "i" se registró aceptando su interacción con "w" (clave relativa a "i").
    const alertas = evaluarInteracciones({
      ...base,
      items: [item('w', [warfarina]), item('i', [ibuprofeno], { confirmadas: ['interaccion:avk_aine:w'] })],
    });
    assert.equal(alertas[0].confirmada, true);
    assert.deepEqual(sinConfirmar(alertas), []);
  });

  it('orden: de la más severa a la menos, estable', () => {
    const alerta = (clave: string, severidad: string, titulo = 't') => ({ clave, severidad, titulo }) as any;
    assert.deepEqual(
      ordenarAlertas([alerta('b', 'leve'), alerta('a', 'contraindicada'), alerta('c', 'informativa'), alerta('d', 'leve', 'a')]).map(
        (a: any) => a.clave,
      ),
      ['a', 'd', 'b', 'c'],
    );
  });
});
