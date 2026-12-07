import { z } from 'zod';
import type { TipoDocumento } from '../../nucleo/base-de-datos/tipos-db.js';

/** Documento tal como llega del cliente. Por ahora solo DNI argentino. */
export const esquemaDocumento = z.object({
  tipo: z.literal('dni'),
  numero: z
    .string()
    .transform((valor) => valor.replace(/[.\s-]/g, ''))
    .pipe(z.string().regex(/^[0-9]{7,8}$/, 'el DNI tiene 7 u 8 dígitos')),
});

export type DocumentoEntrada = z.infer<typeof esquemaDocumento>;

export interface DocumentoNormalizado {
  tipo: TipoDocumento;
  pais: string;
  numero: string;
  /** Entrada del índice ciego: incluye tipo y país para que no colisionen documentos distintos. */
  claveIndice: string;
}

export function normalizarDocumento(documento: DocumentoEntrada): DocumentoNormalizado {
  const numero = documento.numero.replace(/^0+/, '');
  return { tipo: documento.tipo, pais: 'AR', numero, claveIndice: `AR:${documento.tipo}:${numero}` };
}
