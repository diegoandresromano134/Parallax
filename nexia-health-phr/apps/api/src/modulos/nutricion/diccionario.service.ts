import { Injectable } from '@nestjs/common';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { Diccionario } from './analizador-etiquetas.js';

/**
 * Diccionario de ingredientes en memoria (unos cientos de términos). Se
 * recarga cada 10 minutos: un término nuevo de la semilla llega a todas las
 * instancias sin reiniciarlas.
 */
@Injectable()
export class DiccionarioService {
  private static readonly VIGENCIA_MS = 10 * 60_000;
  private vigente: { diccionario: Diccionario; hasta: number } | null = null;
  private cargando: Promise<Diccionario> | null = null;

  constructor(private readonly db: ContextoDb) {}

  async obtener(): Promise<Diccionario> {
    if (this.vigente && this.vigente.hasta > Date.now()) {
      return this.vigente.diccionario;
    }
    this.cargando ??= this.cargar().finally(() => {
      this.cargando = null;
    });
    return this.cargando;
  }

  private async cargar(): Promise<Diccionario> {
    const terminos = await this.db.sistema
      .selectFrom('nutricion.terminos_ingrediente')
      .select(['termino', 'categoria', 'ingrediente', 'oculto'])
      .execute();
    const diccionario = new Diccionario(terminos);
    this.vigente = { diccionario, hasta: Date.now() + DiccionarioService.VIGENCIA_MS };
    return diccionario;
  }
}
