import type { FechaHoraEquipo } from './gatt.js';

/**
 * Los equipos guardan la hora de su reloj, sin zona horaria. Se interpreta
 * en la zona de la persona (la del teléfono) y se pasa a un instante.
 */

const formatos = new Map<string, Intl.DateTimeFormat>();

function formato(zona: string): Intl.DateTimeFormat {
  let f = formatos.get(zona);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zona,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatos.set(zona, f);
  }
  return f;
}

/** Diferencia (ms) entre la hora local de la zona y UTC en un instante. */
function desfase(zona: string, instante: number): number {
  const partes = Object.fromEntries(formato(zona).formatToParts(new Date(instante)).map((p) => [p.type, p.value]));
  const comoUtc = Date.UTC(
    Number(partes['year']),
    Number(partes['month']) - 1,
    Number(partes['day']),
    Number(partes['hour']),
    Number(partes['minute']),
    Number(partes['second']),
  );
  return comoUtc - Math.floor(instante / 1000) * 1000;
}

/**
 * Instante de una fecha y hora local en una zona IANA. En los cambios de
 * hora, una hora repetida toma la primera ocurrencia y una inexistente queda
 * corrida una hora.
 */
export function instanteLocal(fecha: FechaHoraEquipo, zona: string, desfaseMinutos = 0): Date {
  const comoUtc =
    Date.UTC(fecha.anio, fecha.mes - 1, fecha.dia, fecha.hora, fecha.minuto, fecha.segundo) + desfaseMinutos * 60_000;
  const primero = comoUtc - desfase(zona, comoUtc);
  return new Date(comoUtc - desfase(zona, primero));
}

/** Fecha y hora del equipo como texto fijo (para armar identificadores). */
export function textoFechaHora(fecha: FechaHoraEquipo): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${fecha.anio}${dos(fecha.mes)}${dos(fecha.dia)}T${dos(fecha.hora)}${dos(fecha.minuto)}${dos(fecha.segundo)}`;
}
