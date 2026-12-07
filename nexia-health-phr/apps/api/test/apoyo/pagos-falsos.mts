/**
 * Proveedor de pagos en memoria con la misma interfaz que el adaptador de
 * Mercado Pago. La prueba decide el estado de cada recurso y luego "notifica".
 * La firma real se prueba aparte (mercado-pago.test.mts).
 */
type Estado = 'aprobado' | 'rechazado' | 'pendiente' | 'reembolsado';

export class PagosFalsos {
  private contador = 0;
  readonly suscripciones = new Map<string, { id: string; referencia: string; estado: string; pedido: any }>();
  readonly cobros = new Map<string, { id: string; suscripcionId: string; estado: Estado; monto: string; moneda: string }>();
  readonly pagos = new Map<string, { id: string; referencia: string | null; estado: Estado }>();
  readonly preferencias: Array<{ id: string; pedido: any }> = [];
  readonly cancelaciones: string[] = [];

  async crearSuscripcion(pedido: any) {
    const id = `pre_${++this.contador}`;
    this.suscripciones.set(id, { id, referencia: pedido.referencia, estado: 'pendiente', pedido });
    return { id, urlPago: `https://pagos.prueba/suscripcion/${id}` };
  }

  async cancelarSuscripcion(id: string) {
    this.cancelaciones.push(id);
    const s = this.suscripciones.get(id);
    if (s) s.estado = 'cancelada';
  }

  async crearPagoUnico(pedido: any) {
    const id = `pref_${++this.contador}`;
    this.preferencias.push({ id, pedido });
    return { id, urlPago: `https://pagos.prueba/checkout/${id}` };
  }

  interpretarNotificacion({ cuerpo }: { cuerpo: any }) {
    if (cuerpo?.firma !== 'valida') return null;
    return { eventoId: cuerpo.id, tipo: cuerpo.tipo, tipoProveedor: cuerpo.tipo, recursoId: cuerpo.recursoId };
  }

  async obtenerSuscripcion(id: string) {
    const s = this.suscripciones.get(id);
    if (!s) throw new Error(`suscripción externa ${id} inexistente`);
    return { id, referencia: s.referencia, estado: s.estado };
  }

  async obtenerCobroSuscripcion(id: string) {
    const c = this.cobros.get(id);
    if (!c) throw new Error(`cobro ${id} inexistente`);
    return c;
  }

  async obtenerPago(id: string) {
    const p = this.pagos.get(id);
    if (!p) throw new Error(`pago ${id} inexistente`);
    return p;
  }
}
