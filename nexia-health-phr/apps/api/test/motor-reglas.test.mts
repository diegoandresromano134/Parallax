/**
 * Motor de reglas (función pura): combinación hacia lo más restrictivo,
 * condiciones, parámetros, conflictos y huella estable.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluarReglas, huella, leerReglas } from '../dist/modulos/historia-clinica/motor-reglas.js';

const glucemia = (minimo: string, maximo: string) => ({
  tipo: 'rango_objetivo',
  medida: 'glucemia',
  unidad: 'mg/dL',
  minimo: { parametro: minimo },
  maximo: { parametro: maximo },
});

describe('motor de reglas', () => {
  it('sin toggles activos no hay restricciones', () => {
    assert.deepEqual(evaluarReglas([]), {
      ingredientesEvitados: [],
      limitesDiarios: [],
      rangosObjetivo: [],
      nutrientesVigilados: [],
      advertencias: [],
    });
  });

  it('las condiciones `si` y las trazas dependen de los parámetros', () => {
    const reglas = leerReglas('celiaquia', [
      { tipo: 'evitar_ingrediente', ingrediente: 'gluten', trazas: { parametro: 'evitar_trazas' } },
      { tipo: 'evitar_ingrediente', ingrediente: 'lactosa', si: 'intolerancia_lactosa_asociada' },
    ]);
    const sinTrazas = evaluarReglas([
      { patologia: 'celiaquia', reglas, parametros: { evitar_trazas: false, intolerancia_lactosa_asociada: false } },
    ]);
    assert.deepEqual(sinTrazas.ingredientesEvitados, [{ ingrediente: 'gluten', incluyeTrazas: false, patologias: ['celiaquia'] }]);

    const conLactosa = evaluarReglas([
      { patologia: 'celiaquia', reglas, parametros: { evitar_trazas: true, intolerancia_lactosa_asociada: true } },
    ]);
    assert.deepEqual(
      conLactosa.ingredientesEvitados.map((i: any) => [i.ingrediente, i.incluyeTrazas]),
      [['gluten', true], ['lactosa', false]],
    );
  });

  it('límites: gana el más bajo; un parámetro sin valor no genera límite', () => {
    const limite = (parametro: string) =>
      leerReglas('x', [{ tipo: 'limite_diario', nutriente: 'sodio', unidad: 'mg', maximo: { parametro } }]);
    const r = evaluarReglas([
      { patologia: 'hipertension', reglas: limite('sodio_max_mg_dia'), parametros: { sodio_max_mg_dia: 2000 } },
      { patologia: 'enfermedad_renal_cronica', reglas: limite('sodio'), parametros: { sodio: 1500 } },
      { patologia: 'otra', reglas: limite('ausente'), parametros: {} },
    ]);
    assert.deepEqual(r.limitesDiarios, [
      { nutriente: 'sodio', unidad: 'mg', maximo: 1500, patologias: ['enfermedad_renal_cronica', 'hipertension'] },
    ]);
  });

  it('rangos: intersección, y conflicto si queda vacía', () => {
    const reglas = leerReglas('diabetes', [glucemia('min', 'max')]);
    const compatible = evaluarReglas([
      { patologia: 'a', reglas, parametros: { min: 70, max: 180 } },
      { patologia: 'b', reglas, parametros: { min: 90, max: 150 } },
    ]);
    assert.deepEqual(compatible.rangosObjetivo, [
      { medida: 'glucemia', unidad: 'mg/dL', minimo: 90, maximo: 150, conflicto: false, patologias: ['a', 'b'] },
    ]);
    const incompatible = evaluarReglas([
      { patologia: 'a', reglas, parametros: { min: 70, max: 100 } },
      { patologia: 'b', reglas, parametros: { min: 120, max: 180 } },
    ]);
    assert.equal(incompatible.rangosObjetivo[0].conflicto, true);
  });

  it('una regla mal formada es un error, no se ignora', () => {
    assert.throws(() => leerReglas('x', [{ tipo: 'desconocida' }]), /Reglas inválidas en la patología x/);
    assert.throws(() => leerReglas('x', [{ tipo: 'vigilar', nutriente: 'sodio', extra: true }]));
  });

  it('la huella no depende del orden de entrada', () => {
    const vigilar = (nutriente: string) => leerReglas('x', [{ tipo: 'vigilar', nutriente }]);
    const a = evaluarReglas([
      { patologia: 'p1', reglas: vigilar('sodio'), parametros: {} },
      { patologia: 'p2', reglas: vigilar('azucares'), parametros: {} },
    ]);
    const b = evaluarReglas([
      { patologia: 'p2', reglas: vigilar('azucares'), parametros: {} },
      { patologia: 'p1', reglas: vigilar('sodio'), parametros: {} },
    ]);
    assert.equal(huella(a), huella(b));
    assert.match(huella(a), /^[0-9a-f]{64}$/);
  });
});
