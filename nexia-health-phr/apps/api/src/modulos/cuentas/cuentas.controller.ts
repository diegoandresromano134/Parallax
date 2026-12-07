import { Controller, Get } from '@nestjs/common';
import { UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { CuentasRepositorio } from './cuentas.repositorio.js';

@Controller('cuentas')
export class CuentasController {
  constructor(
    private readonly db: ContextoDb,
    private readonly cuentas: CuentasRepositorio,
  ) {}

  /** Perfil del usuario autenticado, sus familias, rol y saldo de créditos. */
  @Get('yo')
  yo(@UsuarioActual() usuarioId: string) {
    return this.db.comoUsuario(usuarioId, (trx) => this.cuentas.obtenerPerfil(trx, usuarioId));
  }
}
