import { Controller, Get } from '@nestjs/common';
import { Publico } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';

@Controller('planes')
export class PlanesController {
  constructor(private readonly db: ContextoDb) {}

  /** Catálogo público de planes vigentes (última versión activa de cada código). */
  @Publico()
  @Get()
  listar() {
    return this.db.sistema
      .selectFrom('facturacion.planes')
      .distinctOn('codigo')
      .select([
        'codigo',
        'version',
        'nombre',
        'descripcion',
        'precio_mensual as precioMensual',
        'moneda',
        'creditos_ia_mensuales as creditosIaMensuales',
        'max_cuentas_autonomas as maxCuentasAutonomas',
        'max_dependientes as maxDependientes',
        'almacenamiento_mb as almacenamientoMb',
        'dias_prueba as diasPrueba',
        'caracteristicas',
      ])
      .where('activo', '=', true)
      .where('publico', '=', true)
      .orderBy('codigo')
      .orderBy('version', 'desc')
      .execute();
  }
}
