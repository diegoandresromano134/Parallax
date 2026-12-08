import type { ServicioBluetooth } from '../esquemas-biometria.js';
import {
  fahrenheitACelsius,
  kpaAMmHg,
  lbAKg,
  type MedicionEntrante,
  mmolAMgDl,
  redondearBiometrico,
  sinVacios,
  type TipoBiometrico,
  valorPlausible,
} from '../tipos-biometricos.js';
import {
  type Caracteristica,
  type ContextoGlucosa,
  decodificarComposicion,
  decodificarContextoGlucosa,
  decodificarFrecuencia,
  decodificarGlucosa,
  decodificarPeso,
  decodificarPresion,
  decodificarTemperatura,
  ErrorGatt,
  type FechaHoraEquipo,
  type MedicionComposicion,
  type ValorMedico,
} from './gatt.js';
import { instanteLocal, textoFechaHora } from './hora-local.js';

/**
 * De las notificaciones de un equipo Bluetooth a mediciones de Nexia.
 *
 * - Hora: la del reloj del equipo, en la zona de la persona; si el equipo no
 *   la informa, la de recepción en el teléfono. Una hora posterior a la
 *   recepción indica un reloj mal configurado: la lectura se descarta.
 * - Glucómetros: se descartan las mediciones con solución de control y las
 *   que el equipo marca con error (tira, muestra, sensor). Un resultado fuera
 *   del rango del equipo ("HI"/"LO") se guarda con su límite. El contexto
 *   (comida, carbohidratos, ejercicio, insulina) se une a su medición por
 *   número de secuencia.
 * - Balanzas y tensiómetros multiusuario: si el equipo informa el usuario,
 *   solo se toman las del usuario de la persona.
 * - Frecuencia cardíaca: una medición por minuto (promedio, mínimo y máximo).
 *
 * Cada medición tiene un identificador armado con el equipo, el tipo y la
 * hora (o la secuencia), así que reenviar las mismas lecturas no duplica.
 */

export interface EquipoLecturas {
  id: string;
  servicio: ServicioBluetooth;
  usuarioEquipo: number | null;
  ultimaSecuencia: number | null;
}

export interface Lectura {
  caracteristica: Caracteristica;
  datos: Uint8Array;
  recibidaEn: string;
}

export const MOTIVOS_DESCARTE_BLE = [
  'caracteristica_no_corresponde',
  'formato_invalido',
  'sin_valor',
  'solucion_control',
  'error_del_equipo',
  'otro_usuario',
  'hora_invalida',
  'fecha_antigua',
  'valor_fuera_de_rango',
  'sin_contacto',
  'contexto_sin_medicion',
  'medicion_incompleta',
] as const;

export type MotivoDescarteBle = (typeof MOTIVOS_DESCARTE_BLE)[number];

export interface ResultadoLecturas {
  mediciones: MedicionEntrante[];
  descartes: { indice: number; motivo: MotivoDescarteBle }[];
  /** Mayor número de secuencia recibido de un glucómetro (o el anterior). */
  ultimaSecuencia: number | null;
}

const CARACTERISTICAS_DEL_SERVICIO: Record<ServicioBluetooth, readonly Caracteristica[]> = {
  glucosa: ['2A18', '2A34'],
  balanza: ['2A9D'],
  // Las balanzas de composición corporal suelen exponer también el servicio de peso.
  composicion_corporal: ['2A9C', '2A9D'],
  presion_arterial: ['2A35'],
  termometro: ['2A1C'],
  frecuencia_cardiaca: ['2A37'],
};

/** Estados del glucómetro que invalidan el resultado. */
const ERRORES_GLUCOSA = new Set([
  'falla_del_sensor',
  'muestra_insuficiente',
  'error_de_insercion_de_tira',
  'tira_incorrecta',
  'lectura_interrumpida',
  'falla_general',
]);

const SOLUCION_CONTROL_TIPO = 0x0a;
const SOLUCION_CONTROL_LUGAR = 0x4;
/** Margen para relojes de equipos levemente adelantados respecto del teléfono. */
const MARGEN_RELOJ_MS = 10 * 60_000;
const MINIMO = Date.UTC(2000, 0, 1);
const USUARIO_DESCONOCIDO = 0xff;

const TIPO_MUESTRA: Record<number, string> = {
  1: 'capilar',
  2: 'capilar',
  3: 'sangre_venosa',
  4: 'sangre_venosa',
  5: 'sangre_arterial',
  6: 'sangre_arterial',
  9: 'intersticial',
};
const LUGAR_GLUCOSA: Record<number, string> = { 1: 'dedo', 2: 'sitio_alternativo', 3: 'lobulo_oreja' };
const MOMENTO: Record<number, string> = {
  1: 'antes_comida',
  2: 'despues_comida',
  3: 'ayunas',
  4: 'general',
  5: 'al_acostarse',
};
const COMIDA: Record<number, string> = { 1: 'desayuno', 2: 'almuerzo', 3: 'cena', 4: 'colacion', 6: 'cena' };
const QUIEN_MIDIO: Record<number, string> = { 1: 'la_persona', 2: 'profesional', 3: 'laboratorio' };
const SALUD: Record<number, string> = {
  1: 'problemas_menores',
  2: 'problemas_mayores',
  3: 'menstruacion',
  4: 'estres',
  5: 'sin_problemas',
};
const INSULINA: Record<number, string> = {
  1: 'rapida',
  2: 'corta',
  3: 'intermedia',
  4: 'prolongada',
  5: 'premezcla',
};
const LUGAR_TEMPERATURA: Record<number, string> = {
  1: 'axila',
  2: 'cuerpo',
  3: 'oido',
  4: 'dedo',
  5: 'tracto_digestivo',
  6: 'boca',
  7: 'recto',
  8: 'pie',
  9: 'timpano',
};

const numero = (valor: ValorMedico | null): number | null => (typeof valor === 'number' ? valor : null);
const redondear = (valor: number | null | undefined, decimales: number) =>
  valor === null || valor === undefined ? undefined : Number(valor.toFixed(decimales));

export function interpretarLecturas(equipo: EquipoLecturas, lecturas: readonly Lectura[], zonaHoraria: string): ResultadoLecturas {
  const resultado: ResultadoLecturas = { mediciones: [], descartes: [], ultimaSecuencia: equipo.ultimaSecuencia };
  const descartar = (indice: number, motivo: MotivoDescarteBle) => resultado.descartes.push({ indice, motivo });

  const agregar = (
    indice: number,
    tipo: TipoBiometrico,
    datos: Omit<MedicionEntrante, 'tipo' | 'zonaHoraria' | 'dispositivoId' | 'fuente' | 'valorSecundario' | 'medidoHasta'> &
      Partial<Pick<MedicionEntrante, 'valorSecundario' | 'medidoHasta'>>,
  ) => {
    const valor = redondearBiometrico(tipo, datos.valor);
    const secundario = datos.valorSecundario === undefined || datos.valorSecundario === null ? null : redondearBiometrico(tipo, datos.valorSecundario);
    if (!valorPlausible(tipo, valor, secundario)) {
      descartar(indice, 'valor_fuera_de_rango');
      return;
    }
    resultado.mediciones.push({
      tipo,
      medidoEn: datos.medidoEn,
      medidoHasta: datos.medidoHasta ?? null,
      zonaHoraria,
      valor,
      valorSecundario: secundario,
      origenId: datos.origenId,
      dispositivoId: equipo.id,
      fuente: {},
      detalle: datos.detalle,
    });
  };

  /** Instante de la medición, o el motivo para descartarla. */
  const hora = (fecha: FechaHoraEquipo | null, recibidaEn: Date, desfaseMinutos = 0): Date | MotivoDescarteBle => {
    if (!fecha) return recibidaEn;
    const instante = instanteLocal(fecha, zonaHoraria, desfaseMinutos);
    if (instante.getTime() < MINIMO) return 'fecha_antigua';
    if (instante.getTime() > recibidaEn.getTime() + MARGEN_RELOJ_MS) return 'hora_invalida';
    return instante;
  };

  const usuarioDeLaPersona = (usuario: number | null) =>
    equipo.usuarioEquipo === null || usuario === null || (usuario !== USUARIO_DESCONOCIDO && usuario === equipo.usuarioEquipo);

  // Primero los contextos de glucosa, para unirlos a su medición.
  const contextos = new Map<number, { contexto: ContextoGlucosa; indice: number }>();
  const decodificadas: { indice: number; lectura: Lectura; recibidaEn: Date }[] = [];
  for (const [indice, lectura] of lecturas.entries()) {
    if (!CARACTERISTICAS_DEL_SERVICIO[equipo.servicio].includes(lectura.caracteristica)) {
      descartar(indice, 'caracteristica_no_corresponde');
      continue;
    }
    if (lectura.caracteristica === '2A34') {
      try {
        const contexto = decodificarContextoGlucosa(lectura.datos);
        contextos.set(contexto.secuencia, { contexto, indice });
      } catch (error) {
        if (!(error instanceof ErrorGatt)) throw error;
        descartar(indice, 'formato_invalido');
      }
      continue;
    }
    decodificadas.push({ indice, lectura, recibidaEn: new Date(lectura.recibidaEn) });
  }

  const usados = new Set<number>();
  let composicionPendiente: { medicion: MedicionComposicion; indice: number } | null = null;
  const minutos = new Map<number, { suma: number; n: number; minimo: number; maximo: number; indice: number }>();

  for (const { indice, lectura, recibidaEn } of decodificadas) {
    try {
      switch (lectura.caracteristica) {
        case '2A18': {
          const m = decodificarGlucosa(lectura.datos);
          resultado.ultimaSecuencia = Math.max(resultado.ultimaSecuencia ?? -1, m.secuencia);
          const ctx = contextos.get(m.secuencia);
          if (ctx) usados.add(m.secuencia);
          if (m.estado.some((e) => ERRORES_GLUCOSA.has(e))) {
            descartar(indice, 'error_del_equipo');
            break;
          }
          if (m.tipoMuestra === SOLUCION_CONTROL_TIPO || m.lugar === SOLUCION_CONTROL_LUGAR) {
            descartar(indice, 'solucion_control');
            break;
          }
          const concentracion = numero(m.concentracion);
          if (concentracion === null) {
            descartar(indice, 'sin_valor');
            break;
          }
          if (m.estado.includes('falla_de_hora')) {
            descartar(indice, 'hora_invalida');
            break;
          }
          const instante = hora(m.fechaBase, recibidaEn, m.desfaseMinutos);
          if (typeof instante === 'string') {
            descartar(indice, instante);
            break;
          }
          // kg/L → mg/dL (× 100 000); mol/L → mmol/L (× 1000) → mg/dL.
          const mgDl = m.unidad === 'kg/L' ? concentracion * 100_000 : mmolAMgDl(concentracion * 1000);
          agregar(indice, 'glucemia', {
            medidoEn: instante,
            valor: mgDl,
            origenId: `${equipo.id}:glucosa:${m.secuencia}:${m.fechaBase ? textoFechaHora(m.fechaBase) : 'sin_hora'}`,
            detalle: sinVacios({
              secuencia: m.secuencia,
              muestra: m.tipoMuestra === null ? undefined : TIPO_MUESTRA[m.tipoMuestra],
              lugar: m.lugar === null ? undefined : LUGAR_GLUCOSA[m.lugar],
              limiteDelEquipo: m.estado.includes('resultado_mayor_al_rango')
                ? 'mayor_que'
                : m.estado.includes('resultado_menor_al_rango')
                  ? 'menor_que'
                  : undefined,
              avisos: avisosGlucosa(m.estado),
              ...(ctx ? detalleContexto(ctx.contexto) : {}),
            }),
          });
          break;
        }

        case '2A9D': {
          const m = decodificarPeso(lectura.datos);
          if (!usuarioDeLaPersona(m.usuario)) {
            descartar(indice, 'otro_usuario');
            break;
          }
          if (m.peso === null) {
            descartar(indice, 'sin_valor');
            break;
          }
          const instante = hora(m.fecha, recibidaEn);
          if (typeof instante === 'string') {
            descartar(indice, instante);
            break;
          }
          const altura = m.altura === null ? undefined : m.imperial ? m.altura * 0.0254 : m.altura;
          const clave = `${equipo.id}:%s:${instante.toISOString()}`;
          agregar(indice, 'peso', {
            medidoEn: instante,
            valor: m.imperial ? lbAKg(m.peso) : m.peso,
            origenId: clave.replace('%s', 'peso'),
            detalle: sinVacios({ alturaM: redondear(altura, 3) }),
          });
          if (m.imc !== null) {
            agregar(indice, 'imc', { medidoEn: instante, valor: m.imc, origenId: clave.replace('%s', 'imc'), detalle: {} });
          }
          break;
        }

        case '2A9C': {
          let m = decodificarComposicion(lectura.datos);
          let primero = indice;
          if (composicionPendiente) {
            m = unirPaquetes(composicionPendiente.medicion, m);
            primero = composicionPendiente.indice;
            composicionPendiente = null;
          }
          if (m.continua) {
            composicionPendiente = { medicion: m, indice: primero };
            break;
          }
          if (!usuarioDeLaPersona(m.usuario)) {
            descartar(primero, 'otro_usuario');
            break;
          }
          if (m.grasaPorcentaje === null) {
            descartar(primero, 'sin_valor');
            break;
          }
          const instante = hora(m.fecha, recibidaEn);
          if (typeof instante === 'string') {
            descartar(primero, instante);
            break;
          }
          const masa = (valor: number | null) => (valor === null ? null : m.imperial ? lbAKg(valor) : valor);
          const altura = m.altura === null ? undefined : m.imperial ? m.altura * 0.0254 : m.altura;
          const clave = (tipo: string) => `${equipo.id}:composicion:${tipo}:${instante.toISOString()}`;
          agregar(primero, 'grasa_corporal', {
            medidoEn: instante,
            valor: m.grasaPorcentaje,
            origenId: clave('grasa'),
            detalle: sinVacios({
              metabolismoBasalKj: m.metabolismoBasalKj,
              musculoPorcentaje: m.musculoPorcentaje,
              masaMagraBlandaKg: redondear(masa(m.masaMagraBlanda), 2),
              aguaCorporalKg: redondear(masa(m.aguaCorporal), 2),
              impedanciaOhm: m.impedanciaOhm,
              alturaM: redondear(altura, 3),
            }),
          });
          const adicionales: [TipoBiometrico, number | null][] = [
            ['peso', masa(m.peso)],
            ['masa_muscular', masa(m.masaMuscular)],
            ['masa_magra', masa(m.masaLibreDeGrasa)],
          ];
          for (const [tipo, valor] of adicionales) {
            if (valor !== null) agregar(primero, tipo, { medidoEn: instante, valor, origenId: clave(tipo), detalle: {} });
          }
          break;
        }

        case '2A35': {
          const m = decodificarPresion(lectura.datos);
          if (!usuarioDeLaPersona(m.usuario)) {
            descartar(indice, 'otro_usuario');
            break;
          }
          const [sistolica, diastolica] = [numero(m.sistolica), numero(m.diastolica)];
          if (sistolica === null || diastolica === null) {
            descartar(indice, 'sin_valor');
            break;
          }
          const instante = hora(m.fecha, recibidaEn);
          if (typeof instante === 'string') {
            descartar(indice, instante);
            break;
          }
          const mmHg = (valor: number) => (m.kpa ? kpaAMmHg(valor) : valor);
          const media = numero(m.media);
          const pulso = numero(m.pulso);
          agregar(indice, 'presion_arterial', {
            medidoEn: instante,
            valor: mmHg(sistolica),
            valorSecundario: mmHg(diastolica),
            origenId: `${equipo.id}:presion:${instante.toISOString()}`,
            detalle: sinVacios({
              presionMedia: media === null ? undefined : Math.round(mmHg(media)),
              pulso: pulso === null ? undefined : Math.round(pulso),
              avisos: m.avisos.length > 0 ? m.avisos : undefined,
            }),
          });
          break;
        }

        case '2A1C': {
          const m = decodificarTemperatura(lectura.datos);
          const valor = numero(m.valor);
          if (valor === null) {
            descartar(indice, 'sin_valor');
            break;
          }
          const instante = hora(m.fecha, recibidaEn);
          if (typeof instante === 'string') {
            descartar(indice, instante);
            break;
          }
          agregar(indice, 'temperatura', {
            medidoEn: instante,
            valor: m.fahrenheit ? fahrenheitACelsius(valor) : valor,
            origenId: `${equipo.id}:temperatura:${instante.toISOString()}`,
            detalle: sinVacios({ lugar: m.lugar === null ? undefined : LUGAR_TEMPERATURA[m.lugar] }),
          });
          break;
        }

        case '2A37': {
          const m = decodificarFrecuencia(lectura.datos);
          if (m.contacto === false) {
            descartar(indice, 'sin_contacto');
            break;
          }
          if (m.lpm < 20 || m.lpm > 300) {
            descartar(indice, 'valor_fuera_de_rango');
            break;
          }
          const minuto = Math.floor(recibidaEn.getTime() / 60_000) * 60_000;
          const acumulado = minutos.get(minuto) ?? { suma: 0, n: 0, minimo: Infinity, maximo: -Infinity, indice };
          acumulado.suma += m.lpm;
          acumulado.n += 1;
          acumulado.minimo = Math.min(acumulado.minimo, m.lpm);
          acumulado.maximo = Math.max(acumulado.maximo, m.lpm);
          minutos.set(minuto, acumulado);
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof ErrorGatt)) throw error;
      descartar(indice, 'formato_invalido');
    }
  }

  if (composicionPendiente) {
    descartar(composicionPendiente.indice, 'medicion_incompleta');
  }
  for (const [secuencia, { indice }] of contextos) {
    if (!usados.has(secuencia)) descartar(indice, 'contexto_sin_medicion');
  }
  for (const [minuto, { suma, n, minimo, maximo, indice }] of [...minutos].sort(([a], [b]) => a - b)) {
    const inicio = new Date(minuto);
    agregar(indice, 'frecuencia_cardiaca', {
      medidoEn: inicio,
      medidoHasta: new Date(minuto + 60_000),
      valor: suma / n,
      origenId: `${equipo.id}:frecuencia:${inicio.toISOString()}`,
      detalle: { minimo, maximo, muestras: n },
    });
  }

  resultado.descartes.sort((a, b) => a.indice - b.indice);
  return resultado;
}

function avisosGlucosa(estado: string[]): string[] | undefined {
  const avisos = estado.filter((e) => ['bateria_baja', 'temperatura_alta', 'temperatura_baja'].includes(e));
  return avisos.length > 0 ? avisos : undefined;
}

function detalleContexto(c: ContextoGlucosa): Record<string, unknown> {
  const carbohidratos = c.carbohidratos ? numero(c.carbohidratos.cantidad) : null;
  const medicacion = c.medicacion ? numero(c.medicacion.cantidad) : null;
  return sinVacios({
    momento: c.comida === null ? undefined : MOMENTO[c.comida],
    comida: c.carbohidratos ? COMIDA[c.carbohidratos.comida] : undefined,
    // kg → g.
    carbohidratosG: carbohidratos === null ? undefined : redondear(carbohidratos * 1000, 1),
    quienMidio: c.quienMidio === null ? undefined : QUIEN_MIDIO[c.quienMidio],
    salud: c.salud === null ? undefined : SALUD[c.salud],
    ejercicio: c.ejercicio
      ? sinVacios({
          duracionMinutos: c.ejercicio.duracionSegundos === null ? undefined : Math.round(c.ejercicio.duracionSegundos / 60),
          intensidadPorcentaje: c.ejercicio.intensidadPorcentaje,
        })
      : undefined,
    // kg → mg; L → ml.
    insulina:
      c.medicacion && medicacion !== null && INSULINA[c.medicacion.tipo]
        ? c.medicacion.unidad === 'kg'
          ? { tipo: INSULINA[c.medicacion.tipo], cantidad: redondear(medicacion * 1e6, 1), unidad: 'mg' }
          : { tipo: INSULINA[c.medicacion.tipo], cantidad: redondear(medicacion * 1000, 2), unidad: 'ml' }
        : undefined,
    hba1cPorcentaje: c.hba1c === null ? undefined : (numero(c.hba1c) ?? undefined),
  });
}

/** Une los paquetes de una medición de composición corporal (cada uno trae sus campos). */
function unirPaquetes(anterior: MedicionComposicion, siguiente: MedicionComposicion): MedicionComposicion {
  const unido = { ...anterior };
  for (const [clave, valor] of Object.entries(siguiente) as [keyof MedicionComposicion, unknown][]) {
    if (valor !== null && (unido[clave] === null || clave === 'continua')) {
      (unido as Record<string, unknown>)[clave] = valor;
    }
  }
  return unido;
}
