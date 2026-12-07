# Nexia Health PHR

Historia clínica electrónica personal (PHR) y asistente metabólico con IA, para familias.

- **Arquitectura, API y riesgos:** [docs/arquitectura.md](docs/arquitectura.md)
- **Decisiones de producto y pendientes:** [docs/decisiones.md](docs/decisiones.md)
- **API (NestJS + PostgreSQL):** [apps/api](apps/api)

## Puesta en marcha local

Requisitos: Node.js 22.12+, Docker y `psql`.

```bash
docker compose up -d                         # PostgreSQL 16
cd apps/api
cp .env.example .env                         # completar AUTH_* y las dos claves CIFRADO_CLAVE_*
npm install
npm run db:semillas:desarrollo               # migraciones + catálogo + planes demo
npm run start:dev                            # http://localhost:3000/monitoreo/listo
```

## Pruebas

Las dos suites crean bases efímeras y no tocan la de desarrollo.

```bash
cd apps/api
# SQL: invariantes, créditos, consentimientos, cobros y RLS
PGHOST=localhost PGUSER=postgres PGPASSWORD=nexia npm run db:pruebas
# e2e: la API compilada contra PostgreSQL, con un IdP y un proveedor de pagos falsos
PRUEBAS_DATABASE_URL=postgres://postgres:nexia@localhost:5432/postgres npm test
```

Tras cambiar una migración: `npm run db:migrar && npm run db:tipos` regenera los tipos de Kysely.

## Estado

| Módulo | Estado |
|---|---|
| A · Cuentas, nodos familiares, créditos de IA | Completo: registro, familias, invitaciones, emancipación, permisos, consentimientos, Mercado Pago |
| B · Historia clínica (toggles de cronicidad) | `perfil_cronicidad` completo y probado |
| C · Vademécum y adherencia | Pendiente |
| D · Motor metabólico y nutricional | Pendiente |
| E · IoT y biometría | Pendiente |
| F · OCR de laboratorios + LLM | Puerto LLM con desidentificación obligatoria; resto pendiente |
