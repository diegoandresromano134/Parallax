import type { TipoConsentimiento } from '../../nucleo/base-de-datos/tipos-db.js';

export interface DocumentoLegal {
  titulo: string;
  /** 'AAAA-MM' o 'AAAA-MM-DD'. Publicar una versión nueva vuelve a pedir el consentimiento. */
  version: string;
  obligatorio: boolean;
}

/**
 * Versiones vigentes de los documentos que la persona acepta (Ley 25.326:
 * consentimiento libre, expreso e informado; los datos de salud son sensibles).
 * Los textos viven en el portal web, en /legales/<tipo>/<version>.
 */
export const DOCUMENTOS_LEGALES = {
  terminos: { titulo: 'Términos y condiciones', version: '2026-12', obligatorio: true },
  privacidad: { titulo: 'Política de privacidad', version: '2026-12', obligatorio: true },
  datos_salud: { titulo: 'Tratamiento de datos de salud', version: '2026-12', obligatorio: true },
  transferencia_internacional: {
    titulo: 'Alojamiento de los datos fuera de Argentina (AWS, São Paulo)',
    version: '2026-12',
    obligatorio: true,
  },
  procesamiento_ia: {
    titulo: 'Asistente con inteligencia artificial (datos desidentificados)',
    version: '2026-12',
    obligatorio: false,
  },
} as const satisfies Record<TipoConsentimiento, DocumentoLegal>;

export const TIPOS_CONSENTIMIENTO = Object.keys(DOCUMENTOS_LEGALES) as TipoConsentimiento[];

export const TIPOS_OBLIGATORIOS = TIPOS_CONSENTIMIENTO.filter((tipo) => DOCUMENTOS_LEGALES[tipo].obligatorio);
