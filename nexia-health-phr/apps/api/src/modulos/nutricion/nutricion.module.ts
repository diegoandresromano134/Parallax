import { Module } from '@nestjs/common';
import { FacturacionModule } from '../facturacion/facturacion.module.js';
import { HistoriaClinicaModule } from '../historia-clinica/historia-clinica.module.js';
import { ComunidadService } from './comunidad.service.js';
import { DiarioController } from './diario.controller.js';
import { DiarioService } from './diario.service.js';
import { DiccionarioService } from './diccionario.service.js';
import { EscanerController } from './escaner.controller.js';
import { EscanerService } from './escaner.service.js';
import { ProductosController } from './productos.controller.js';
import { ProductosService } from './productos.service.js';

/**
 * Módulo D · Motor metabólico y nutricional: analizador de etiquetas
 * (azúcares ocultos, ingredientes a evitar, sellos de la Ley 27.642),
 * lectura de etiquetas y estimación de platos con IA, base nutricional
 * comunitaria con revisión por IA y diario nutricional.
 *
 * El proveedor de visión llega por VisionModule (global).
 */
@Module({
  imports: [HistoriaClinicaModule, FacturacionModule],
  controllers: [ProductosController, EscanerController, DiarioController],
  providers: [DiccionarioService, ProductosService, ComunidadService, EscanerService, DiarioService],
})
export class NutricionModule {}
