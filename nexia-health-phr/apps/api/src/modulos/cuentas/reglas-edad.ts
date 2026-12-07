/**
 * Edades que usa el dominio (Código Civil y Comercial, arts. 25 y 26).
 * La mayoría de edad para titular y co-administrador (18) la garantiza la base.
 */

/** Desde esta edad una persona puede tener cuenta propia (adolescente, art. 25). */
export const EDAD_MINIMA_CUENTA_PROPIA = 13;

/**
 * Desde esta edad el adolescente decide sobre el cuidado de su propio cuerpo
 * (art. 26). Si se emancipa antes, sus custodios conservan acceso de lectura
 * y escritura (sin datos reservados) hasta que la cumple.
 */
export const EDAD_AUTONOMIA_SANITARIA = 16;

const ZONA_ARGENTINA = 'America/Argentina/Buenos_Aires';

/** Fecha de hoy en Argentina, 'AAAA-MM-DD'. */
export function hoyEnArgentina(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_ARGENTINA }).format(ahora);
}

/** Edad cumplida a una fecha ('AAAA-MM-DD'; por defecto, hoy en Argentina). */
export function edadCumplida(fechaNacimiento: string, hoy = hoyEnArgentina()): number {
  const anios = Number(hoy.slice(0, 4)) - Number(fechaNacimiento.slice(0, 4));
  return hoy.slice(5) >= fechaNacimiento.slice(5) ? anios : anios - 1;
}

/**
 * Comienzo (hora argentina) del día en que se cumple una edad. Quien nació
 * un 29 de febrero la cumple el 1 de marzo en los años no bisiestos.
 */
export function inicioDelCumpleanios(fechaNacimiento: string, edad: number): Date {
  const anio = Number(fechaNacimiento.slice(0, 4)) + edad;
  let mesDia = fechaNacimiento.slice(5);
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  if (mesDia === '02-29' && !bisiesto) {
    mesDia = '03-01';
  }
  return new Date(`${anio}-${mesDia}T00:00:00-03:00`);
}
